import { test } from 'node:test';
import assert from 'node:assert/strict';
import { programFor, verifyCircuit } from '../src/neuro/library.ts';
import { bitsOf, evalBits } from '../src/neuro/sim.ts';
import {
  RISK_PINS, deriveRiskFeatures, explainRisk, push4Selectors, riskInputs, riskScorerCircuit, riskVerdict,
} from '../src/neuro/risk.ts';

test('risk: the scorer circuit matches its reference on all 64 inputs and riskVerdict', () => {
  const v = verifyCircuit(riskScorerCircuit, { mode: 'direct' });
  assert.ok(v.ok);
  assert.equal(v.cases, 64);
  const prog = programFor(riskScorerCircuit, { mode: 'direct' });
  for (let x = 0; x < 64; x++) {
    const y = evalBits(prog, bitsOf(x, 6))[0];
    assert.equal(y === 1 ? 'safe' : 'risky', riskVerdict(x), `x=${x}`);
  }
  assert.ok(riskScorerCircuit.build({ mode: 'direct' }).counts.nand > 0);
});

test('risk: pins, inputs and verdict', () => {
  assert.deepEqual(RISK_PINS.map((p) => p.key), ['ownerRenounced', 'notMintable', 'lowConcentration', 'liquidityOk', 'ageOk', 'sourceVerified']);
  assert.deepEqual(riskScorerCircuit.inputs, RISK_PINS.map((p) => p.key));
  assert.equal(riskInputs({ ownerRenounced: true, sourceVerified: true }), 0b100001);
  assert.equal(riskInputs({}), 0);
  assert.equal(riskVerdict(0b001111), 'safe');
  assert.equal(riskVerdict(0b000111), 'risky');
  assert.equal(riskVerdict(0b111111), 'safe');
  assert.equal(explainRisk(0b10).notMintable, true);
});

test('risk: push4Selectors skips PUSH data', () => {
  // PUSH4 40c10f19, then PUSH2 6340 (data that looks like a PUSH4 opcode), then PUSH4 a9059cbb
  const s = push4Selectors('0x6340c10f1961634063a9059cbb');
  assert.ok(s.has('40c10f19'));
  assert.ok(s.has('a9059cbb'));
  assert.equal(s.size, 2);
});

const TOKEN = '0x00000000000000000000000000000000000000aa' as const;
const OWNER = '0x00000000000000000000000000000000000000b0' as const;
const PAIR = '0x00000000000000000000000000000000000000cc' as const;
const WHALE = '0x00000000000000000000000000000000000000dd' as const;

function mockClient(o: { code?: string; owner?: string | null; supply?: bigint; balances?: Record<string, bigint>; proxy?: boolean; now?: number }) {
  return {
    async getBytecode() { return (o.code ?? '0x6080') as `0x${string}`; },
    async getStorageAt() { return (o.proxy ? '0x' + '1'.padStart(64, '0') : '0x' + '0'.repeat(64)) as `0x${string}`; },
    async getBlock() { return { timestamp: BigInt(o.now ?? 1_800_000_000) }; },
    async readContract(a: { functionName: string; args?: readonly unknown[] }) {
      if (a.functionName === 'owner') { if (o.owner === null || o.owner === undefined) throw new Error('revert'); return o.owner; }
      if (a.functionName === 'getOwner') throw new Error('revert');
      if (a.functionName === 'totalSupply') return o.supply ?? 1_000_000n;
      if (a.functionName === 'balanceOf') return o.balances?.[String(a.args![0]).toLowerCase()] ?? 0n;
      throw new Error(`unexpected ${a.functionName}`);
    },
  } as unknown as Parameters<typeof deriveRiskFeatures>[0];
}

test('risk: deriveRiskFeatures on a renounced, fixed-supply token with a deep pool', async () => {
  const r = await deriveRiskFeatures(mockClient({
    owner: '0x0000000000000000000000000000000000000000',
    balances: { [PAIR]: 300_000n, [WHALE]: 50_000n },
  }), TOKEN, { pair: PAIR, holders: [WHALE], createdAt: 1_800_000_000 - 30 * 86400 });
  assert.equal(r.features.ownerRenounced, true);
  assert.equal(r.features.notMintable, true);
  assert.equal(r.features.lowConcentration, true);
  assert.equal(r.features.liquidityOk, true);
  assert.equal(r.features.ageOk, true);
  assert.deepEqual(r.unknown, ['sourceVerified']);
  assert.equal(riskVerdict(riskInputs(r.features)), 'safe');
});

test('risk: an owned, mintable, concentrated, fresh token is risky and nothing is guessed', async () => {
  const r = await deriveRiskFeatures(mockClient({
    code: '0x6340c10f19',
    owner: OWNER,
    balances: { [OWNER.toLowerCase()]: 600_000n },
  }), TOKEN, { createdAt: 1_800_000_000 - 3600 });
  assert.equal(r.features.ownerRenounced, false);
  assert.equal(r.features.notMintable, false);
  assert.equal(r.features.lowConcentration, false);
  assert.equal(r.features.ageOk, false);
  assert.ok(r.unknown.includes('liquidityOk'));
  assert.ok(r.unknown.includes('sourceVerified'));
  assert.equal(riskVerdict(riskInputs(r.features)), 'risky');
});

test('risk: proxy tokens are not fixed supply; no owner() leaves ownership unknown', async () => {
  const r = await deriveRiskFeatures(mockClient({ owner: null, proxy: true }), TOKEN);
  assert.equal(r.features.notMintable, false);
  assert.equal(r.features.ownerRenounced, undefined);
  assert.ok(r.unknown.includes('ownerRenounced'));
  assert.ok(r.unknown.includes('lowConcentration'));
  assert.ok(r.unknown.includes('ageOk'));
  const empty = await deriveRiskFeatures(mockClient({ code: '0x' }), TOKEN);
  assert.equal(empty.unknown.length, 6);
});
