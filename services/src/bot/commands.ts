// Pure parsing for the Telegram bot (no network, no sdk), so it is fully unit tested.

import { isAddress, type Address } from 'viem';
import { parseBits, parseCircuitId } from '../shared/bits.ts';

export type Command =
  | { kind: 'help' }
  | { kind: 'ask'; circuitId: bigint; bits: number[] }
  | { kind: 'risk'; token: Address }
  | { kind: 'spam'; text: string }
  | { kind: 'train'; examples: { x: number[]; y: 0 | 1 }[] }
  | { kind: 'error'; message: string }
  | { kind: 'none' };

export const HELP = [
  'Cerebr bot: neural circuits that run onchain on X Layer.',
  '',
  '/ask <circuitId> <bits>  evaluate a circuit, bits in pin order (pin 0 first). Example: /ask 8 1 1 0 0 1',
  '/risk <token address>  score an X Layer token as safe or risky',
  '/spam <text>  check a message with the spam neuron',
  '/train <pattern:label ...>  train a toy neuron. Example: /train 00:0 01:0 10:0 11:1',
  '/help  this message',
].join('\n');

export const MAX_TRAIN_EXAMPLES = 64;
export const MAX_TRAIN_INPUTS = 12;
/** 64 examples of 12 bits plus label and separator fit in 64 * 15 = 960 chars. */
export const MAX_TRAIN_TEXT = 1024;

/**
 * Split "/cmd@BotName args" into the command and its argument text. Returns null for non-commands and
 * for commands addressed to a different bot.
 */
export function splitCommand(text: string, botUsername?: string): { cmd: string; rest: string } | null {
  const m = /^\/([a-zA-Z0-9_]{1,32})(?:@([a-zA-Z0-9_]{1,64}))?(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  if (m[2] && botUsername && m[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  return { cmd: m[1].toLowerCase(), rest: (m[3] ?? '').trim() };
}

export function parseTrain(rest: string): Command {
  if (rest.length > MAX_TRAIN_TEXT) return { kind: 'error', message: `At most ${MAX_TRAIN_TEXT} characters of examples.` };
  const tokens = rest.split(/[\s,;]+/).filter(Boolean);
  if (tokens.length === 0) return { kind: 'error', message: 'Usage: /train 00:0 01:0 10:0 11:1 (pattern:label, pattern in pin order)' };
  if (tokens.length > MAX_TRAIN_EXAMPLES) return { kind: 'error', message: `At most ${MAX_TRAIN_EXAMPLES} examples.` };
  const examples: { x: number[]; y: 0 | 1 }[] = [];
  let width = -1;
  for (const t of tokens) {
    const m = /^([01]+)[:=]([01])$/.exec(t);
    if (!m) return { kind: 'error', message: `Bad example "${t.slice(0, 40)}": use pattern:label, e.g. 101:1` };
    const x = [...m[1]].map((c) => (c === '1' ? 1 : 0));
    if (x.length > MAX_TRAIN_INPUTS) return { kind: 'error', message: `At most ${MAX_TRAIN_INPUTS} inputs per pattern.` };
    if (width >= 0 && x.length !== width) return { kind: 'error', message: 'Every pattern must have the same number of bits.' };
    width = x.length;
    examples.push({ x, y: m[2] === '1' ? 1 : 0 });
  }
  return { kind: 'train', examples };
}

export function parseCommand(text: string, botUsername?: string): Command {
  const s = splitCommand(text, botUsername);
  if (!s) return { kind: 'none' };
  switch (s.cmd) {
    case 'start':
    case 'help':
      return { kind: 'help' };
    case 'ask': {
      const [idRaw, ...bitParts] = s.rest.split(/\s+/).filter(Boolean);
      const circuitId = parseCircuitId(idRaw);
      if (circuitId === null) return { kind: 'error', message: 'Usage: /ask <circuitId> <bits>, e.g. /ask 8 1 1 0 0 1' };
      const bits = bitParts.length ? parseBits(bitParts) : null;
      if (!bits) return { kind: 'error', message: 'Bits must be 0 or 1, in pin order (pin 0 first), e.g. /ask 8 11001' };
      return { kind: 'ask', circuitId, bits };
    }
    case 'risk': {
      const token = s.rest.split(/\s+/)[0] ?? '';
      if (!isAddress(token, { strict: false })) return { kind: 'error', message: 'Usage: /risk <token address on X Layer>' };
      return { kind: 'risk', token: token as Address };
    }
    case 'spam': {
      if (!s.rest) return { kind: 'error', message: 'Usage: /spam <message text>' };
      return { kind: 'spam', text: s.rest.slice(0, 4096) };
    }
    case 'train':
      return parseTrain(s.rest);
    default:
      return { kind: 'none' };
  }
}
