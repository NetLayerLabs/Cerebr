// Moderation / anti-spam neuron: six boolean features of a chat message feed one threshold neuron.
//
//   spam = [ link + 2·scamWords + manyMentions + mostlyCaps + repeatedChars + newMember >= 3 ]
//
// Scam vocabulary alone (2) is not enough ("how do I claim my rewards?" is a question, not spam), and
// neither is a link from a new member (2). Scam words plus any other signal, or three weaker signals
// together, are. Feature extraction is plain string work (English and Chinese), so a Telegram bot or
// forum can run it and ask the taped-out circuit for the verdict.

import { thresholdNeuronCircuit, type NeuralCircuit } from './library.ts';

/** Input pins in eval() bit order (bit i, LSB-first). */
export const SPAM_PINS = [
  { key: 'hasLink', label: 'Link', description: 'Contains a URL, a t.me / wa.me invite or a bare domain.', weight: 1 },
  { key: 'hasScamWords', label: 'Scam words', description: 'Airdrop, claim, giveaway, DM me, wallet connect, double your..., and the Chinese equivalents.', weight: 2 },
  { key: 'mentionsMany', label: 'Mass mentions', description: 'Mentions three or more @users.', weight: 1 },
  { key: 'mostlyCaps', label: 'Shouting', description: 'At least 8 Latin letters outside links, and 70% or more of them upper case.', weight: 1 },
  { key: 'repeatedChars', label: 'Repeated characters', description: 'The same character (or emoji) four or more times in a row.', weight: 1 },
  { key: 'newMember', label: 'New member', description: 'Sender joined recently (supplied by the bot).', weight: 1 },
] as const;

export type SpamPinKey = (typeof SPAM_PINS)[number]['key'];

export const SPAM_THETA = 3;

export const spamNeuronCircuit: NeuralCircuit = thresholdNeuronCircuit(SPAM_PINS.map((p) => p.weight), SPAM_THETA, {
  id: 'spam-neuron',
  name: 'Spam Neuron',
  description: 'Six synapses (link +1, scam words +2, mass mentions +1, shouting +1, repeated characters +1, new member +1), threshold 3: y = 1 means spam.',
  story: 'A moderator that never sleeps and never takes bribes: one neuron, a few NAND gates, the same answer for everyone.',
  inputs: SPAM_PINS.map((p) => p.key),
});

const LINK_RE = /(https?:\/\/|www\.|\b(?:t\.me|wa\.me|discord\.gg|bit\.ly|tinyurl\.com)\/|\b[a-z0-9-]{2,}\.(?:com|xyz|io|net|org|app|link|site|top|vip|club|online|finance|gg|me|co|cc|ru|cn)\b)/i;

const LINK_G = new RegExp(LINK_RE.source, 'gi');

const SCAM_EN = [
  /\bair\s?drops?\b/i,
  /\bclaim(?:ing)?\b/i,
  /\bgive\s?aways?\b/i,
  /\bdm\s+(?:me|us)\b/i,
  /\b(?:pm|inbox)\s+me\b/i,
  /\bwallet\s*connect\b/i,
  /\bconnect\s+(?:your\s+)?wallet\b/i,
  /\bdouble\s+your\b/i,
  /\bguaranteed\s+(?:profit|returns?)\b/i,
  /\b(?:100|10|5)x\s+(?:gem|guaranteed|profit)\b/i,
  /\bfree\s+(?:crypto|tokens?|usdt|money|nft|mint)\b/i,
  /\bseed\s+phrase\b/i,
  /\bvalidate\s+(?:your\s+)?wallet\b/i,
  /\bpresale\s+(?:is\s+)?live\b/i,
  /\bsend\s+\d+(?:\.\d+)?\s*(?:usdt|okb|eth|btc)\b.*\b(?:back|receive|return)\b/i,
];

const SCAM_ZH = ['空投', '领取', '免费送', '免费领', '赠送', '私信', '私聊', '加我', '钱包连接', '连接钱包', '翻倍', '稳赚', '保本', '高收益', '助记词', '私钥', '加群', '拉群', '日赚', '躺赚', '返利'];

export interface SpamOptions {
  newMember?: boolean;
}

export interface SpamFeatures {
  bits: number;
  features: Record<SpamPinKey, boolean>;
}

/** Extract the six features of a message. bits = eval() input value (bit i = SPAM_PINS[i]). */
export function spamFeatures(text: string, opts: SpamOptions = {}): SpamFeatures {
  const t = String(text ?? '').normalize('NFKC');
  const letters = t.replace(/\S*(?:https?:\/\/|www\.)\S*/gi, ' ').replace(LINK_G, ' ').match(/[A-Za-z]/g) ?? [];
  const upper = letters.filter((ch) => ch >= 'A' && ch <= 'Z').length;
  const mentions = t.match(/(?:^|[^\w@])@[A-Za-z0-9_]{3,}/g) ?? [];
  const features: Record<SpamPinKey, boolean> = {
    hasLink: LINK_RE.test(t),
    hasScamWords: SCAM_EN.some((re) => re.test(t)) || SCAM_ZH.some((w) => t.includes(w)),
    mentionsMany: mentions.length >= 3,
    mostlyCaps: letters.length >= 8 && upper / letters.length >= 0.7,
    repeatedChars: /(\S)\1{3,}/u.test(t),
    newMember: opts.newMember === true,
  };
  let bits = 0;
  SPAM_PINS.forEach((p, i) => {
    if (features[p.key]) bits |= 1 << i;
  });
  return { bits, features };
}

/** Reference verdict for an input value (the neuron's answer on those input bits). */
export function spamVerdict(bits: number): 'spam' | 'ok' {
  let sum = 0;
  SPAM_PINS.forEach((p, i) => { sum += ((bits >> i) & 1) * p.weight; });
  return sum >= SPAM_THETA ? 'spam' : 'ok';
}
