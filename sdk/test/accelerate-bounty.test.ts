import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bountyCommitment, bountyEvalGas, bountyMaxGatesFor, bountyMemorizer, bountyMemorizerGates, bountyRefBound, netlistHash,
  cerebrOracleAbi, modelBountyAbi, type BountyCase,
} from '../src/accelerate/index.ts';
import { evalBits, programOf } from '../src/neuro/sim.ts';
import { packBits, unpackBits } from '../src/tapeout/encode.ts';

const CEREBR = '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF' as const;
// Circuit #5 on the Cerebr processor (read from X Layer): REF #2, REF #3, REF #1.
const NETLIST_5 =
  '0x02b04eb79d1a5eecaabaaff7b77d7c27578ee693ff0000000000000002020100000200000302b04eb79d1a5eecaabaaff7b77d7c27578ee693ff0000000000000003020100000200000302b04eb79d1a5eecaabaaff7b77d7c27578ee693ff00000000000000010201000004000005' as const;

test('bounty: commitment = keccak256(abi.encode(bountyId, netlistHash, solver, salt)) (matches cast)', () => {
  const c = bountyCommitment(
    7n,
    `0x${'11'.repeat(32)}`,
    '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    `0x${'22'.repeat(32)}`,
  );
  assert.equal(c, '0x0f312718bf7435d605a28ab8eb2da2853299f9b5cd3167fe2367593a21352651');
});

test('bounty: refBound is the highest REF id on the processor; other CPUs are refused', () => {
  assert.equal(bountyRefBound(NETLIST_5, 2, 1, CEREBR), 3n);
  assert.equal(bountyRefBound('0x0000000300000200000004000004', 2, 1, CEREBR), 0n); // #1 AND: NAND only
  assert.throws(() => bountyRefBound(NETLIST_5, 2, 1, '0x000000000000000000000000000000000000dEaD'), /another CPU/);
  assert.equal(netlistHash('0x00'), '0xbc36789e7a1e281436464229828f817d6612f7b477d66591ff96a9e064bcc98a');
});

test('bounty: eval gas budget mirrors ModelBounty.post', () => {
  assert.equal(bountyEvalGas(4, 2980), 4n * (50_000n + 2980n * 2_500n));
  assert.equal(bountyMaxGatesFor(4), 2980);
  assert.equal(bountyMaxGatesFor(256), 26);
  assert.ok(bountyEvalGas(256, 26) <= 30_000_000n && bountyEvalGas(256, 27) > 30_000_000n);
  assert.equal(bountyMaxGatesFor(0), 0);
});

test('abi: ask takes maxPrice; post takes maxGates; commit takes refBound', () => {
  const ask = cerebrOracleAbi.find((x) => x.type === 'function' && x.name === 'ask');
  assert.deepEqual(ask && 'inputs' in ask ? ask.inputs.map((i) => i.name) : [], ['circuitId', 'inputs', 'maxPrice']);
  const post = modelBountyAbi.find((x) => x.type === 'function' && x.name === 'post');
  assert.deepEqual(post && 'inputs' in post ? post.inputs.map((i) => i.name) : [], ['nIn', 'nOut', 'maxGates', 'inputs', 'expected', 'reward', 'deadline', 'spec']);
  const commit = modelBountyAbi.find((x) => x.type === 'function' && x.name === 'commit');
  assert.deepEqual(commit && 'inputs' in commit ? commit.inputs.map((i) => i.name) : [], ['bountyId', 'commitment', 'refBound']);
});

test('abi: claim(to) pulls rewards and refunds; the refs-revealed check is gone', () => {
  const claim = modelBountyAbi.find((x) => x.type === 'function' && x.name === 'claim');
  assert.deepEqual(claim && 'inputs' in claim ? claim.inputs.map((i) => i.name) : [], ['to']);
  assert.ok(modelBountyAbi.some((x) => x.type === 'function' && x.name === 'claimable'));
  assert.ok(modelBountyAbi.some((x) => x.type === 'error' && x.name === 'PosterCannotSolve'));
  const names = modelBountyAbi.map((x) => ('name' in x ? (x.name as string) : ''));
  assert.ok(!names.includes('RefsRevealedCircuit') && !names.includes('revealed'));
});

/** Deterministic pseudo-random cases (xorshift), nIn-bit inputs and nOut-bit outputs. */
function randomCases(nIn: number, nOut: number, n: number, seed: number): BountyCase[] {
  let x = seed >>> 0 || 1;
  const bit = () => ((x ^= x << 13), (x ^= x >>> 17), (x ^= x << 5), (x >>> 0) & 1);
  const seen = new Set<string>();
  const out: BountyCase[] = [];
  while (out.length < n) {
    const i = Array.from({ length: nIn }, bit);
    if (seen.has(i.join(''))) continue;
    seen.add(i.join(''));
    out.push({ input: packBits(i), expected: packBits(Array.from({ length: nOut }, bit)) });
  }
  return out;
}

test('bounty memorizer: passes every listed case, and its size says whether the cases force a general solution', () => {
  for (const [nIn, nOut, n, seed] of [[2, 1, 4, 1], [8, 2, 20, 7], [16, 3, 40, 9], [40, 1, 12, 3]] as const) {
    const cases = randomCases(nIn, nOut, n, seed);
    const nl = bountyMemorizer(nIn, nOut, cases);
    const prog = programOf(nl);
    for (const c of cases) assert.deepEqual(evalBits(prog, unpackBits(c.input, nIn)), unpackBits(c.expected, nOut), `${nIn}x${nOut}`);
    assert.equal(bountyMemorizerGates(nIn, nOut, cases).gates, nl.counts.elements);
  }
  // The AND truth table lists every input: memorizing it is solving it.
  const and: BountyCase[] = [0, 1, 2, 3].map((x) => ({ input: packBits([x & 1, x >> 1]), expected: packBits([x === 3 ? 1 : 0]) }));
  const m = bountyMemorizerGates(2, 1, and);
  assert.equal(m.exhaustive, true);
  assert.ok(m.gates <= 4, `AND memorizer is ${m.gates} gates`);
  // 40 random 16-bit cases: a lookup needs far more than a small budget, so maxGates 50 would be safe from it.
  const big = bountyMemorizerGates(16, 1, randomCases(16, 1, 40, 5));
  assert.equal(big.exhaustive, false);
  assert.ok(big.gates > 50, `16-bit memorizer is ${big.gates} gates`);
  assert.deepEqual(bountyMemorizerGates(4, 1, []), { gates: 0, exhaustive: false });
  // Constant outputs cost nothing beyond the output gate.
  const ones = randomCases(6, 1, 5, 2).map((c) => ({ ...c, expected: '0x01' as const }));
  assert.ok(bountyMemorizerGates(6, 1, ones).gates <= 1);
});
