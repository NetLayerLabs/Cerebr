// Policy in plain words: turn a sentence such as "allow spends up to 5 USDT a day, only to my allowlist"
// into a GuardedWallet policy (src/guard/GuardedWallet.sol) and the 3-input circuit that enforces it.
// Template grammar, no LLM: every phrase the parser understands is listed in POLICY_EXAMPLES, in English
// and Simplified Chinese.
//
// The wallet computes three bits per spend and calls the policy circuit with them:
//   bit0 = recipient is allowlisted, bit1 = amount <= perTxCap, bit2 = spent24h + amount <= dailyCap
// The cap VALUES live in the wallet (setCaps); the circuit decides which checks matter and how they combine.
// A check the sentence does not mention is ignored by the circuit (treated as satisfied).
//
// The circuit comes in two builds: plain NAND, and a REF-only build that composes the taped-out AND
// (circuit #1) or OR (circuit #2) neurons. REF burns no transistors, so the REF-only build can be taped out
// while the NAND supply is sealed.

import { Logic } from './logic.ts';
import { NetlistBuilder, encodeHex, type BuildOptions, type GateCounts, type Netlist, type RefSpec, type RefTarget, type Signal } from './netlist.ts';
import type { NeuralCircuit } from './library.ts';
import { XLAYER_AND_CIRCUIT } from './guardPolicy.ts';

export interface PolicySpec {
  token: 'USDT';
  /** Largest single spend, in USDT base units (6 decimals). Undefined: no per-transaction check. */
  perTxCap?: bigint;
  /** Largest rolling 24-hour total, in USDT base units. Undefined: no daily check. */
  dailyCap?: bigint;
  /** Only allowlisted recipients. */
  allowlistOnly: boolean;
  /** true: approve when every used check passes (AND). false: approve when any used check passes (OR). */
  requireAll: boolean;
}

export type PolicyLang = 'en' | 'zh';

export type ParsePolicyResult =
  | {
      ok: true;
      policy: PolicySpec;
      explanation: string[];
      /**
       * true when the policy combines the allowlist with another check by OR, so a recipient outside the
       * allowlist can still be paid when that other check passes. Callers should ask for an explicit
       * confirmation before taping out or creating a wallet with it (see policyWeakensAllowlist).
       */
      weakensAllowlist: boolean;
    }
  | { ok: false; error: string; suggestions: string[] };

/** Cerebr circuit #2 (OR Neuron, 2 in, 1 out) on the Cerebr processor, X Layer mainnet (checked with eval: 00->0, 01->1, 10->1, 11->1). */
export const XLAYER_OR_CIRCUIT: RefTarget = { cpu: XLAYER_AND_CIRCUIT.cpu, circuitId: 2n };

/** REF targets for the REF-only policy build. */
export interface PolicyRefTargets {
  and: RefTarget;
  or: RefTarget;
}

export const XLAYER_POLICY_REFS: PolicyRefTargets = { and: XLAYER_AND_CIRCUIT, or: XLAYER_OR_CIRCUIT };

export const USDT_UNIT = 1_000_000n;
/** GuardedWallet.setCaps rejects caps above uint128 max (CapTooHigh). */
export const MAX_WALLET_CAP = (1n << 128n) - 1n;

/** Sentences the parser understands (English first, then Chinese). */
export const POLICY_EXAMPLES: string[] = [
  'allow spends up to 5 USDT a day, only to my allowlist',
  'max 2 USDT per transaction and 10 USDT a day',
  'block everything over 10 USDT, any recipient',
  'only to my allowlist, max 1 USDT per transaction',
  'allowlisted recipients or anything under 0.5 USDT',
  '每天最多 5 USDT，只转给白名单',
  '每笔最多 2 USDT，每天最多 10 USDT',
  '超过 10 USDT 的都拦截，任何地址',
];

// ------------------------------------------------------------------------------------------ messages

const MSG = {
  en: {
    empty: 'Type a rule, for example one of the examples below.',
    noLimit: 'I could not find a limit in that sentence. Mention an amount in USDT or "only to my allowlist".',
    token: (t: string) => `Only USDT is supported for now (found "${t}").`,
    period: 'Only per-transaction and daily (24-hour) limits are supported, not weeks or months.',
    conflict: 'The sentence asks for both "only my allowlist" and "any recipient". Pick one.',
    zero: 'A limit of 0 USDT blocks every spend. Use an amount above 0.',
    decimals: 'USDT has 6 decimals: use at most 6 digits after the point.',
    tooBig: 'That amount is too large for the wallet.',
    perTx: (a: string) => `Each spend must be at most ${a} USDT (the wallet's per-transaction check, bit1).`,
    daily: (a: string) => `Spends in any rolling 24 hours must add up to at most ${a} USDT (the daily check, bit2).`,
    allow: 'Recipients must be on your allowlist (bit0).',
    any: 'Any recipient is accepted (the allowlist check is ignored).',
    and: 'A spend is approved only when every check above passes.',
    or: 'A spend is approved when any one of the checks above passes.',
    perTxAboveDaily: 'The per-transaction cap is above the daily cap, so the daily cap is the one that binds.',
    defaultTx: (a: string) => `"${a} USDT" has no period, so it is read as a per-transaction cap.`,
    stricter: (a: string) => `Two caps of the same kind were given; the stricter one (${a} USDT) is kept.`,
    weakens: 'Warning: with OR, a recipient outside your allowlist can still be paid whenever the other check passes. The allowlist alone does not protect this wallet.',
    orAsAnd: 'The "or" lists limits that must never be exceeded, so every limit applies (all checks must pass).',
  },
  zh: {
    empty: '请输入一条规则，例如下面的示例。',
    noLimit: '没有在这句话里找到限制。请写出 USDT 金额，或写“只转给白名单”。',
    token: (t: string) => `目前只支持 USDT（发现了“${t}”）。`,
    period: '只支持单笔限额和每日（24 小时）限额，不支持按周或按月。',
    conflict: '这句话同时要求“只转给白名单”和“任何地址”，请二选一。',
    zero: '0 USDT 的限额会拦截所有支出，请使用大于 0 的金额。',
    decimals: 'USDT 有 6 位小数，小数点后最多 6 位。',
    tooBig: '金额超出钱包允许的范围。',
    perTx: (a: string) => `每笔支出最多 ${a} USDT（钱包的单笔检查，bit1）。`,
    daily: (a: string) => `任意连续 24 小时内的支出合计最多 ${a} USDT（每日检查，bit2）。`,
    allow: '收款地址必须在你的白名单中（bit0）。',
    any: '任何收款地址都可以（忽略白名单检查）。',
    and: '只有以上每一项检查都通过，支出才会被批准。',
    or: '以上任意一项检查通过，支出就会被批准。',
    perTxAboveDaily: '单笔限额高于每日限额，因此实际起作用的是每日限额。',
    defaultTx: (a: string) => `“${a} USDT”没有写明周期，按单笔限额处理。`,
    stricter: (a: string) => `同类限额出现了两次，保留更严格的 ${a} USDT。`,
    weakens: '警告：使用“或”时，只要另一项检查通过，不在白名单中的地址也能收款。仅靠白名单不能保护这个钱包。',
    orAsAnd: '这里的“或”列出的是不能超过的限额，因此每个限额都生效（所有检查都必须通过）。',
  },
} as const;

// ------------------------------------------------------------------------------------------ amounts

/** USDT base units -> "5", "0.5", "1234.000001". */
export function formatUsdt(v: bigint): string {
  const whole = v / USDT_UNIT;
  const frac = (v % USDT_UNIT).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** "5" / "0.5" -> USDT base units. Throws on more than 6 decimals. */
export function parseUsdt(s: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s.trim());
  if (!m) throw new Error(`bad amount ${s}`);
  const frac = m[2] ?? '';
  if (frac.length > 6) throw new Error('decimals');
  return BigInt(m[1]) * USDT_UNIT + BigInt(frac.padEnd(6, '0') || '0');
}

// ------------------------------------------------------------------------------------------ parser

const RE = {
  allow: /allow[- ]?list|white[- ]?list|allowlisted|whitelisted|(approved|trusted|saved|known) (addresses|recipients|contacts)|白名单|白名單/,
  any: /\bany ?(one|body|recipient|address|wallet|destination)s?\b(?! (outside|not on|not in|off|beyond|except|but|else|other than))|\banywhere\b|\bno (recipient|address) (limit|restriction)s?\b|任何人|任意地址|任何地址|任何收款|任意收款|不限收款|所有地址/,
  // "or" as a word (English) or 或者 / 或是 / 或 (Chinese): the boundary between two alternatives
  or: /\bor\b|或者|或是|或/g,
  // a sentence that lists what must never happen ("never more than 2 USDT per transaction or 10 USDT a day")
  negation: /\b(never|not|no|don'?t|do not|cannot|can'?t|must not|mustn'?t|block|deny|reject|refuse|forbid|stop)\b|绝不|不要|不能|不许|不得|不可|禁止|拦截|拒绝|阻止|别|不/,
  day: /\bday\b|\bdaily\b|\bdays\b|\bper ?24|每天|每日|一天|日限|日上限|当天|天/,
  period: /\b(week|weekly|month|monthly|year|yearly|annual)\b|每周|每星期|每月|每年|一周|一个月/,
  token: /\b(okb|wokb|eth|weth|usdc|btc|wbtc|sol|bnb|dai)\b/,
  // a number that is a count or a time span, not an amount
  notAmount: /^\s*(h\b|hrs?\b|hours?\b|days?\b|times\b|transactions?\b|txs?\b|transfers?\b|spends?\b|payments?\b|次|笔|小时|天|个|日)/,
};

const AMOUNT = /(\$\s*)?(\d+(?:\.\d+)?)(\s*(?:usdt|usd|dollars?|bucks|美元|美金|刀|块|元|u\b))?/g;

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/(per |a |every |each |in |within |over )?(24 ?h(ours?|rs?)?\b|24-hours?|twenty[- ]four hours|24 ?小时|二十四小时)/g, ' per day ')
    .replace(/\s+/g, ' ')
    .trim();
}

const CLAUSE_SEP = /[,;!?\n()，。；！？、（）]|\.(?!\d)|\band\b|\bbut\b|\bplus\b|并且|而且|以及|但是|同时|并|且|和|但/;

/** Clauses split on punctuation and "and"-like words (not on "or"). */
function splitClauses(s: string): string[] {
  return s
    .split(CLAUSE_SEP)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** A clause further split on "or", so each alternative's amount is read with its own period. */
function splitOr(clause: string): string[] {
  return clause
    .split(RE.or)
    .map((c) => c.trim())
    .filter(Boolean);
}

type Amount = { v: bigint; daily: boolean; implicit: boolean };

/** The USDT amounts in one clause (no "or" inside), or an error key. */
function readAmounts(clause: string): Amount[] | 'decimals' | 'zero' | 'tooBig' {
  const out: Amount[] = [];
  for (const a of clause.matchAll(AMOUNT)) {
    const [whole, dollar, num, unit] = a;
    const after = clause.slice((a.index ?? 0) + whole.length);
    if (!dollar && !unit && RE.notAmount.test(after)) continue;
    // "2 usdt" right after a letter (e.g. "x2") is not an amount
    const before = clause[(a.index ?? 0) - 1];
    if (before && /[a-z0-9]/.test(before) && !dollar) continue;
    let v: bigint;
    try {
      v = parseUsdt(num);
    } catch {
      return 'decimals';
    }
    if (v === 0n) return 'zero';
    if (v > MAX_WALLET_CAP) return 'tooBig';
    const daily = RE.day.test(clause);
    const implicit =
      !daily &&
      !/transaction|\btx\b|transfer|payment|spend|single|each|every|over|above|more than|exceed|under|below|less than|anything|everything|每笔|单笔|一笔|每次|单次|超过|高于|大于|以下|以内|低于|少于|小于/.test(clause);
    out.push({ v, daily, implicit });
  }
  return out;
}

/** Does this text hold a check the parser recognizes (the allowlist, or a USDT amount)? */
function hasCheck(text: string): boolean {
  if (RE.allow.test(text)) return true;
  const a = readAmounts(text);
  return typeof a !== 'string' && a.length > 0;
}

/**
 * How the sentence's "or" words combine the checks. 'or' only when some "or" joins two recognized checks
 * (the text right before it and right after it, within the same clause, each hold one) and that pair is not
 * a list of limits under a negation ("never more than 2 USDT per transaction or 10 USDT a day" means both
 * caps apply). 'orAsAnd' marks that negated case; 'none' means no "or" joins two checks.
 */
function orMode(s: string): 'or' | 'orAsAnd' | 'none' {
  let mode: 'or' | 'orAsAnd' | 'none' = 'none';
  for (const clause of splitClauses(s)) {
    const parts = clause.split(RE.or);
    for (let i = 0; i + 1 < parts.length; i++) {
      const left = parts[i].trim();
      const right = parts[i + 1].trim();
      if (!left || !right || !hasCheck(left) || !hasCheck(right)) continue;
      const capsOnly = !RE.allow.test(left) && !RE.allow.test(right);
      if (capsOnly && RE.negation.test(clause)) {
        if (mode === 'none') mode = 'orAsAnd';
      } else mode = 'or';
    }
  }
  return mode;
}

/**
 * Parse a plain-words policy. Case-insensitive; English and Chinese phrases (see POLICY_EXAMPLES).
 * `lang` picks the language of the explanation, error and suggestions.
 */
export function parsePolicy(text: string, opts: { lang?: PolicyLang } = {}): ParsePolicyResult {
  const lang = opts.lang ?? 'en';
  const m = MSG[lang];
  const fail = (error: string): ParsePolicyResult => ({ ok: false, error, suggestions: POLICY_EXAMPLES.slice() });
  const s = normalize(text ?? '');
  if (!s) return fail(m.empty);

  const tok = RE.token.exec(s);
  if (tok) return fail(m.token(tok[1].toUpperCase()));
  if (RE.period.test(s)) return fail(m.period);

  const allow = RE.allow.test(s);
  const any = RE.any.test(s);
  if (allow && any) return fail(m.conflict);

  let perTx: bigint | undefined;
  let daily: bigint | undefined;
  const notes: string[] = [];
  for (const clause of splitClauses(s).flatMap(splitOr)) {
    const amounts = readAmounts(clause);
    if (typeof amounts === 'string') return fail(m[amounts]);
    for (const { v, daily: isDaily, implicit } of amounts) {
      if (isDaily) {
        if (daily !== undefined && daily !== v) notes.push(m.stricter(formatUsdt(v < daily ? v : daily)));
        daily = daily === undefined || v < daily ? v : daily;
      } else {
        if (implicit) notes.push(m.defaultTx(formatUsdt(v)));
        if (perTx !== undefined && perTx !== v) notes.push(m.stricter(formatUsdt(v < perTx ? v : perTx)));
        perTx = perTx === undefined || v < perTx ? v : perTx;
      }
    }
  }

  const mode = orMode(s);
  const used = (allow ? 1 : 0) + (perTx !== undefined ? 1 : 0) + (daily !== undefined ? 1 : 0);
  if (used === 0) return fail(m.noLimit);
  const policy: PolicySpec = {
    token: 'USDT',
    ...(perTx !== undefined ? { perTxCap: perTx } : {}),
    ...(daily !== undefined ? { dailyCap: daily } : {}),
    allowlistOnly: allow,
    requireAll: used < 2 || mode !== 'or',
  };
  if (used >= 2 && mode === 'orAsAnd') notes.push(m.orAsAnd);
  const weakensAllowlist = policyWeakensAllowlist(policy);
  if (weakensAllowlist) notes.unshift(m.weakens);
  return { ok: true, policy, explanation: [...describePolicy(policy, lang), ...notes], weakensAllowlist };
}

/**
 * true when the allowlist is OR-ed with another check: a recipient outside the allowlist is then paid
 * whenever the other check passes. Show a warning and ask for an explicit confirmation before using it.
 */
export function policyWeakensAllowlist(p: PolicySpec): boolean {
  return p.allowlistOnly && !p.requireAll && policyBits(p).length > 1;
}

/** The policy in plain words, one line per check plus the combining rule. */
export function describePolicy(p: PolicySpec, lang: PolicyLang = 'en'): string[] {
  const m = MSG[lang];
  const out: string[] = [];
  out.push(p.allowlistOnly ? m.allow : m.any);
  if (p.perTxCap !== undefined) out.push(m.perTx(formatUsdt(p.perTxCap)));
  if (p.dailyCap !== undefined) out.push(m.daily(formatUsdt(p.dailyCap)));
  if (policyBits(p).length > 1) out.push(p.requireAll ? m.and : m.or);
  if (p.perTxCap !== undefined && p.dailyCap !== undefined && p.perTxCap > p.dailyCap && p.requireAll) out.push(m.perTxAboveDaily);
  return out;
}

// ------------------------------------------------------------------------------------------ circuit

/** The GuardedWallet input bits the policy uses (0 allowlisted, 1 under per-tx cap, 2 under daily cap). */
export function policyBits(p: PolicySpec): number[] {
  const bits: number[] = [];
  if (p.allowlistOnly) bits.push(0);
  if (p.perTxCap !== undefined) bits.push(1);
  if (p.dailyCap !== undefined) bits.push(2);
  return bits;
}

/** What the policy answers for a 3-bit wallet input (bit0 allowlisted, bit1 under per-tx, bit2 under daily). */
export function policyApproves(p: PolicySpec, bits: number): boolean {
  const used = policyBits(p);
  if (used.length === 0) return true;
  const hit = used.map((b) => ((bits >> b) & 1) === 1);
  return p.requireAll ? hit.every(Boolean) : hit.some(Boolean);
}

/** The caps to pass to GuardedWallet.setCaps(USDT, perTx, daily). A check the policy ignores gets the maximum cap. */
export function policyWalletCaps(p: PolicySpec): { perTxCap: bigint; dailyCap: bigint } {
  return { perTxCap: p.perTxCap ?? MAX_WALLET_CAP, dailyCap: p.dailyCap ?? MAX_WALLET_CAP };
}

export interface PolicyNetlist {
  netlist: Netlist;
  hex: `0x${string}`;
  nIn: 3;
  nOut: 1;
  /** true when the netlist is REF-only (burns no NAND or LATCH). */
  refOnly: boolean;
}

/** A policy circuit: a catalog-style NeuralCircuit (the plain NAND build) plus its REF-only build and gate counts. */
export interface PolicyCircuit extends NeuralCircuit {
  spec: PolicySpec;
  usedBits: number[];
  op: 'and' | 'or';
  /** The REF-only build (placeholders 'and-neuron' / 'or-neuron'). Undefined when the policy uses no check. */
  refVariant?: NeuralCircuit;
  /** Gate counts of the plain build and of the REF-only build ('direct' output mode). */
  gates: { plain: GateCounts; ref?: GateCounts };
  /** The netlist to tape out with tapeout(hex, 3, 1). REF-only on the given targets (default: X Layer #1 / #2); pass null for plain NAND. */
  netlistFor(targets?: PolicyRefTargets | null, opts?: BuildOptions): PolicyNetlist;
}

function plainBuild(used: number[], op: 'and' | 'or', opts: BuildOptions = {}): Netlist {
  const c = new Logic(3);
  const lits = used.map((i) => c.input(i));
  const y = lits.length === 0 ? c.ONE : op === 'and' ? c.andN(lits) : c.orN(lits);
  return c.b.build([y], { ...opts, mode: opts.mode ?? 'direct' });
}

function refBuild(used: number[], target: RefSpec, opts: BuildOptions = {}): Netlist {
  const b = new NetlistBuilder(3);
  const x = used.map((i) => b.input(i));
  let y: Signal;
  if (x.length === 1) [y] = b.ref(target, [x[0], x[0]], 1); // AND(x, x) = OR(x, x) = x, still REF-only
  else {
    [y] = b.ref(target, [x[0], x[1]], 1);
    for (let k = 2; k < x.length; k++) [y] = b.ref(target, [y, x[k]], 1);
  }
  // The last REF's output is already the last signal: 'direct' adds no gate.
  return b.build([y], { ...opts, mode: opts.mode ?? 'direct' });
}

/** Build the 3-input policy circuit for a spec (bit order matches GuardedWallet). */
export function policyCircuitFor(spec: PolicySpec): PolicyCircuit {
  const used = policyBits(spec);
  const op: 'and' | 'or' = spec.requireAll || used.length < 2 ? 'and' : 'or';
  const dep = op === 'and' ? 'and-neuron' : 'or-neuron';
  const lines = describePolicy(spec, 'en');
  const sym = op === 'and' ? ' AND ' : ' OR ';
  const formula = used.length ? used.map((i) => `x${i}`).join(sym) : '1';
  const meta = {
    description: `Wallet guard policy: ${lines.join(' ')} y = ${formula}.`,
    story: 'Written in plain words, compiled to a circuit: the agent proposes, the circuit disposes.',
    inputs: ['allowlisted', 'underPerTx', 'underDaily'],
    outputs: ['y'],
    kind: 'combinational' as const,
    reference: (x: number[]) => [policyApproves(spec, (x[0] ? 1 : 0) | (x[1] ? 2 : 0) | (x[2] ? 4 : 0)) ? 1 : 0],
  };
  const key = `${op}-${used.join('') || 'none'}`;
  const refVariant: NeuralCircuit | undefined = used.length
    ? { id: `policy-ref-${key}`, name: 'Plain-words Policy (REF-composed)', ...meta, deps: [dep], build: (o) => refBuild(used, { placeholder: dep }, o) }
    : undefined;
  const plain = plainBuild(used, op);
  return {
    id: `policy-${key}`,
    name: 'Plain-words Policy',
    ...meta,
    deps: [],
    build: (o) => plainBuild(used, op, o),
    spec,
    usedBits: used,
    op,
    refVariant,
    gates: { plain: plain.counts, ref: refVariant?.build().counts },
    netlistFor(targets: PolicyRefTargets | null = XLAYER_POLICY_REFS, opts: BuildOptions = {}): PolicyNetlist {
      const netlist = targets && used.length ? refBuild(used, op === 'and' ? targets.and : targets.or, opts) : plainBuild(used, op, opts);
      return { netlist, hex: encodeHex(netlist), nIn: 3, nOut: 1, refOnly: netlist.counts.nand === 0 && netlist.counts.latch === 0 };
    },
  };
}
