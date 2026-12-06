import { test } from 'node:test';
import assert from 'node:assert/strict';
import { programFor, verifyCircuit } from '../src/neuro/library.ts';
import { OP } from '../src/neuro/netlist.ts';
import { bitsOf, evalBits, prepare, type Program } from '../src/neuro/sim.ts';
import { XLAYER_AND_CIRCUIT, guardPolicyNetlist } from '../src/neuro/guardPolicy.ts';
import {
  MAX_WALLET_CAP, POLICY_EXAMPLES, XLAYER_OR_CIRCUIT, describePolicy, formatUsdt, parsePolicy, parseUsdt, policyApproves,
  policyCircuitFor, policyWalletCaps, policyWeakensAllowlist, type PolicySpec,
} from '../src/neuro/policyWords.ts';
import * as neuro from '../src/neuro/index.ts';

const U = 1_000_000n;
const ok = (text: string, lang?: 'en' | 'zh') => {
  const r = parsePolicy(text, { lang });
  assert.ok(r.ok, `${text}: ${r.ok ? '' : r.error}`);
  return r;
};
const bad = (text: string) => {
  const r = parsePolicy(text);
  assert.equal(r.ok, false, text);
  return r as { ok: false; error: string; suggestions: string[] };
};

// The mainnet netlists of circuit #1 (AND) and #2 (OR), read with a read-only eth_call (netlist(id)).
const MAINNET_AND = Uint8Array.from(Buffer.from('0000000300000200000004000004', 'hex'));
const MAINNET_OR = Uint8Array.from(Buffer.from('000000020000020000000300000400000005000004', 'hex'));
const mainnetResolve = (cpu: string, id: bigint) => {
  assert.equal(cpu.toLowerCase(), XLAYER_AND_CIRCUIT.cpu.toLowerCase());
  if (id === 1n) return { netlist: MAINNET_AND, nIn: 2, nOut: 1 };
  if (id === 2n) return { netlist: MAINNET_OR, nIn: 2, nOut: 1 };
  throw new Error(`unexpected REF #${id}`);
};

test('policy words: every example parses', () => {
  assert.ok(POLICY_EXAMPLES.length >= 8);
  for (const e of POLICY_EXAMPLES) ok(e);
});

test('policy words: the spec phrases', () => {
  let r = ok('allow spends up to 5 USDT a day, only to my allowlist');
  assert.deepEqual(r.policy, { token: 'USDT', dailyCap: 5n * U, allowlistOnly: true, requireAll: true });
  r = ok('Max 2 USDT per transaction');
  assert.deepEqual(r.policy, { token: 'USDT', perTxCap: 2n * U, allowlistOnly: false, requireAll: true });
  r = ok('block everything over 10 USDT');
  assert.equal(r.policy.perTxCap, 10n * U);
  assert.equal(r.policy.dailyCap, undefined);
  r = ok('ONLY TO MY ALLOWLIST');
  assert.deepEqual(r.policy, { token: 'USDT', allowlistOnly: true, requireAll: true });
  r = ok('max 2 USDT per transaction and 10 USDT a day, any recipient');
  assert.deepEqual(r.policy, { token: 'USDT', perTxCap: 2n * U, dailyCap: 10n * U, allowlistOnly: false, requireAll: true });
  r = ok('at most $3 per 24 hours');
  assert.equal(r.policy.dailyCap, 3n * U);
  r = ok('daily limit 0.25 usdt');
  assert.equal(r.policy.dailyCap, 250_000n);
});

test('policy words: Chinese phrases', () => {
  let r = ok('每天最多 5 USDT');
  assert.equal(r.policy.dailyCap, 5n * U);
  r = ok('只转给白名单');
  assert.equal(r.policy.allowlistOnly, true);
  r = ok('每笔最多 2 USDT，每天最多 10 USDT，只转给白名单', 'zh');
  assert.deepEqual(r.policy, { token: 'USDT', perTxCap: 2n * U, dailyCap: 10n * U, allowlistOnly: true, requireAll: true });
  assert.ok(r.explanation.some((l) => l.includes('白名单')));
  assert.ok(r.explanation.every((l) => !/[a-z]{6,}/.test(l.replace(/USDT|bit\d|eval/g, ''))), 'zh explanation is Chinese');
  r = ok('超过 10 USDT 的都拦截，任何地址');
  assert.deepEqual(r.policy, { token: 'USDT', perTxCap: 10n * U, allowlistOnly: false, requireAll: true });
  r = ok('每天最多５ USDT'); // full-width digit
  assert.equal(r.policy.dailyCap, 5n * U);
});

test('policy words: OR rules', () => {
  const r = ok('allowlisted recipients or anything under 0.5 USDT');
  assert.deepEqual(r.policy, { token: 'USDT', perTxCap: 500_000n, allowlistOnly: true, requireAll: false });
  assert.ok(r.explanation.some((l) => l.includes('any one')));
  // a single condition is always "all"
  assert.equal(ok('either 5 USDT per transaction').policy.requireAll, true);
  // OR with the allowlist lets other recipients through: flagged, with a warning line
  assert.equal(r.weakensAllowlist, true);
  assert.ok(r.explanation.some((l) => l.startsWith('Warning')));
  const zh = ok('白名单地址或者每笔 1 USDT 以下', 'zh');
  assert.deepEqual(zh.policy, { token: 'USDT', perTxCap: U, allowlistOnly: true, requireAll: false });
  assert.equal(zh.weakensAllowlist, true);
  assert.ok(zh.explanation.some((l) => l.startsWith('警告')));
  // AND policies and OR without the allowlist do not weaken it
  assert.equal(ok('allow spends up to 5 USDT a day, only to my allowlist').weakensAllowlist, false);
  const capsOr = ok('max 2 USDT per transaction or 10 USDT a day');
  assert.deepEqual(capsOr.policy, { token: 'USDT', perTxCap: 2n * U, dailyCap: 10n * U, allowlistOnly: false, requireAll: false });
  assert.equal(capsOr.weakensAllowlist, false);
});

// Adversarial review (finding 4): "or" used to flip the whole policy to OR and was not a clause boundary,
// so "2 USDT per transaction or 10 USDT a day" read both amounts as daily and OR-ed the allowlist away.
test('policy words: "or" under a negation lists limits, every one applies (en + zh)', () => {
  const full = { token: 'USDT', perTxCap: 2n * U, dailyCap: 10n * U, allowlistOnly: true, requireAll: true } as const;
  for (const [text, lang] of [
    ['only to my allowlist, never more than 2 USDT per transaction or 10 USDT a day', 'en'],
    ['only to my allowlist, no more than 2 USDT per transaction or 10 USDT a day', 'en'],
    ['只转给白名单，每笔绝不超过 2 USDT 或每天 10 USDT', 'zh'],
    ['只转给白名单，每笔超过 2 USDT 或者每天超过 10 USDT 的都拦截', 'zh'],
  ] as const) {
    const r = ok(text, lang);
    assert.deepEqual(r.policy, full, text);
    assert.equal(r.weakensAllowlist, false, text);
    assert.equal(policyApproves(r.policy, 0b110), false, `${text}: a non-allowlisted recipient is blocked`);
  }
  assert.ok(ok('only to my allowlist, never more than 2 USDT per transaction or 10 USDT a day').explanation.some((l) => l.includes('every limit applies')));
  // "or" inside a clause is split before amounts are read, without a negation too
  const r = ok('block everything over 2 USDT per transaction or over 10 USDT a day');
  assert.equal(r.policy.perTxCap, 2n * U);
  assert.equal(r.policy.dailyCap, 10n * U);
  assert.equal(r.policy.requireAll, true);
});

test('policy words: "or" that does not join two checks keeps AND (en + zh)', () => {
  for (const [text, lang] of [
    ['only to my allowlist, max 1 USDT per transaction (for my bot or agent)', 'en'],
    ['only to my allowlist, max 1 USDT per transaction for my bot or agent', 'en'],
    ['只转给白名单，每笔最多 1 USDT（给我的机器人或智能体）', 'zh'],
  ] as const) {
    const r = ok(text, lang);
    assert.deepEqual(r.policy, { token: 'USDT', perTxCap: U, allowlistOnly: true, requireAll: true }, text);
    assert.equal(r.weakensAllowlist, false, text);
  }
});

test('policy words: the other review sentences never give a weaker policy than asked', () => {
  // "except 100 USDT to anyone" would loosen the allowlist: refused rather than guessed
  assert.match(bad('allow spends up to 5 USDT a day, only to my allowlist, except 100 USDT to anyone').error, /Pick one/);
  // "anyone outside my allowlist" is not "any recipient"
  assert.deepEqual(ok('do not send to anyone outside my allowlist').policy, { token: 'USDT', allowlistOnly: true, requireAll: true });
  assert.equal(ok('max 5 USDT per transaction, not 50').policy.perTxCap, 5n * U);
  assert.deepEqual(ok('allowlist only, max 5 USDT per day for 30 days').policy, { token: 'USDT', dailyCap: 5n * U, allowlistOnly: true, requireAll: true });
});

test('policy words: policyWeakensAllowlist', () => {
  for (const spec of ALL_SPECS) {
    const want = spec.allowlistOnly && !spec.requireAll && (spec.perTxCap !== undefined || spec.dailyCap !== undefined);
    assert.equal(policyWeakensAllowlist(spec), want);
    // when flagged, some input without the allowlist bit is approved
    if (want) assert.ok([0, 2, 4, 6].some((x) => policyApproves(spec, x)));
  }
});

test('policy words: refusals with suggestions', () => {
  for (const t of ['', 'any recipient', 'hello', '2 transactions a day']) {
    const r = bad(t);
    assert.ok(r.error.length > 0);
    assert.deepEqual(r.suggestions, POLICY_EXAMPLES);
  }
  assert.match(bad('max 5 OKB a day').error, /Only USDT/);
  assert.match(bad('10 USDT per week').error, /weeks/);
  assert.match(bad('0 USDT per transaction').error, /0 USDT/);
  assert.match(bad('1.1234567 USDT a day').error, /6 decimals/);
  assert.match(bad('only to my allowlist, any recipient').error, /Pick one/);
  assert.match(parsePolicy('每周 5 USDT', { lang: 'zh' }).ok ? '' : (parsePolicy('每周 5 USDT', { lang: 'zh' }) as { error: string }).error, /按周/);
});

test('policy words: stricter of two caps of the same kind; no-period amount reads as per transaction', () => {
  const r = ok('max 5 USDT a day, at most 3 USDT daily');
  assert.equal(r.policy.dailyCap, 3n * U);
  assert.ok(r.explanation.some((l) => l.includes('stricter')));
  const d = ok('up to 4 USDT');
  assert.equal(d.policy.perTxCap, 4n * U);
  assert.ok(d.explanation.some((l) => l.includes('per-transaction')));
});

test('policy words: amounts', () => {
  assert.equal(parseUsdt('5'), 5n * U);
  assert.equal(parseUsdt('0.000001'), 1n);
  assert.equal(formatUsdt(1_500_000n), '1.5');
  assert.equal(formatUsdt(5n * U), '5');
  assert.throws(() => parseUsdt('1.0000001'));
});

const ALL_SPECS: PolicySpec[] = [];
for (let mask = 1; mask < 8; mask++) for (const requireAll of [true, false]) {
  ALL_SPECS.push({
    token: 'USDT',
    allowlistOnly: (mask & 1) !== 0,
    ...(mask & 2 ? { perTxCap: 2n * U } : {}),
    ...(mask & 4 ? { dailyCap: 5n * U } : {}),
    requireAll,
  });
}

test('policy circuit: plain and REF builds match policyApproves for every spec and input', () => {
  for (const spec of ALL_SPECS) {
    const c = policyCircuitFor(spec);
    assert.ok(verifyCircuit(c).ok, c.id);
    assert.ok(c.refVariant, c.id);
    assert.ok(verifyCircuit(c.refVariant!).ok, c.refVariant!.id);
    const prog = programFor(c);
    for (let x = 0; x < 8; x++) {
      const want = policyApproves(spec, x) ? 1 : 0;
      assert.equal(evalBits(prog, bitsOf(x, 3))[0], want, `${c.id} x=${x}`);
      // unused checks are treated as satisfied: flipping an unused bit never changes the answer
      for (let b = 0; b < 3; b++) if (!c.usedBits.includes(b)) assert.equal(policyApproves(spec, x ^ (1 << b)), want === 1);
    }
    assert.equal(c.gates.ref!.nand, 0);
    assert.equal(c.gates.ref!.latch, 0);
    assert.equal(c.gates.ref!.ref, Math.max(1, c.usedBits.length - 1));
    assert.ok(c.gates.plain.nand > 0);
    assert.equal(c.gates.plain.ref, 0);
  }
});

test('policy circuit: netlistFor targets mainnet #1 / #2 and simulates against their real netlists', () => {
  for (const spec of ALL_SPECS) {
    const c = policyCircuitFor(spec);
    const n = c.netlistFor();
    assert.equal(n.refOnly, true);
    assert.equal(n.nIn, 3);
    assert.equal(n.nOut, 1);
    const want = c.op === 'and' ? XLAYER_AND_CIRCUIT : XLAYER_OR_CIRCUIT;
    for (const e of n.netlist.elements) {
      assert.equal(e.op, OP.REF);
      if (e.op === OP.REF) assert.deepEqual(e.target, want);
    }
    const prog: Program = prepare(Uint8Array.from(Buffer.from(n.hex.slice(2), 'hex')), 3, 1, mainnetResolve);
    for (let x = 0; x < 8; x++) assert.equal(evalBits(prog, bitsOf(x, 3))[0], policyApproves(spec, x) ? 1 : 0);
    const plain = c.netlistFor(null);
    assert.equal(plain.refOnly, false);
    assert.equal(plain.netlist.counts.ref, 0);
  }
});

test('policy circuit: the all-three AND is byte-identical to the guard policy REF netlist', () => {
  const c = policyCircuitFor({ token: 'USDT', allowlistOnly: true, perTxCap: U, dailyCap: 2n * U, requireAll: true });
  assert.equal(c.netlistFor().hex, guardPolicyNetlist(XLAYER_AND_CIRCUIT).hex);
});

test('policy circuit: wallet caps and description', () => {
  const spec = ok('allow spends up to 5 USDT a day, only to my allowlist').policy;
  assert.deepEqual(policyWalletCaps(spec), { perTxCap: MAX_WALLET_CAP, dailyCap: 5n * U });
  assert.ok(describePolicy(spec).length >= 2);
  const c = policyCircuitFor(spec);
  assert.deepEqual(c.usedBits, [0, 2]);
  assert.deepEqual(c.inputs, ['allowlisted', 'underPerTx', 'underDaily']);
  assert.match(c.description, /x0 AND x2/);
  for (const l of [...describePolicy(spec), ...describePolicy(spec, 'zh'), c.description]) assert.ok(!l.includes('\u2014'), 'no em dash');
});

test('policy words and duels are exported from the neuro index', () => {
  for (const name of ['parsePolicy', 'policyCircuitFor', 'POLICY_EXAMPLES', 'playDuel', 'eloUpdate', 'isArenaShaped']) {
    assert.ok(name in neuro, name);
  }
});
