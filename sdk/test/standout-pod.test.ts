import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeEventTopics, parseAbi, toHex, type Abi, type Address, type Hex } from 'viem';
import { andNeuron, programFor } from '../src/neuro/library.ts';
import { encodeBoard, getArenaCircuit } from '../src/neuro/arena.ts';
import { evalPacked, type Program } from '../src/neuro/sim.ts';
import { cerebrOracleAbi, guardedWalletAbi, policyAgentAbi } from '../src/accelerate/index.ts';
import {
  POD_KNOWN, POD_PROCESSOR, bitsString, decodeDecisionTx, isTxHash, outputMatches, podCardSvg, podShareText, replayClaim, resolveClaimCircuits,
  verifyTx, type DecisionClaim, type PodClient, type PodLog, type PodTrust,
} from '../src/pod/index.ts';
import * as root from '../src/index.ts';

const extra = parseAbi([
  'event InferenceReceipt(uint256 indexed id, address indexed circuits, uint256 indexed circuitId, bytes inputs, bytes outputs, uint256 gasUsed, uint8 fallbackReason)',
  'event Decision(uint256 indexed seq, address indexed caller, uint8 indexed verdict, uint256 blockNumber, uint256 basefee, uint256 ema, uint256 blocksSinceGo, uint8 inputs, uint8 outputs, bool viaBrainWallet)',
  'event Moved(uint256 indexed gameId, address indexed player, uint8 cell, bool isBot)',
  'event GameOver(uint256 indexed gameId, address indexed player, uint8 result)',
]);

const ORACLE = '0x00000000000000000000000000000000000000a1' as Address;
const PAGENT = '0x00000000000000000000000000000000000000a2' as Address;
const WALLET = '0x00000000000000000000000000000000000000a3' as Address;
const OTHER_AGENT = '0x00000000000000000000000000000000000000a4' as Address;
const USER = '0x00000000000000000000000000000000000000b0' as Address;
const LAUNCHER = '0x00000000000000000000000000000000000000c1' as Address;
const FACTORY = '0x00000000000000000000000000000000000000c2' as Address;
const ATTACKER = '0x000000000000000000000000000000000000dead' as Address; // emits look-alike events AND answers eval()
/** The trusted set the tests run with (arena / agent / processor keep their mainnet defaults). */
const TRUST: PodTrust = { oracle: ORACLE, launcher: LAUNCHER, guardFactory: FACTORY };
const TX = `0x${'ab'.repeat(32)}` as Hex;
const BLOCK = 1000n;

let logIndex = 0;
function log(address: Address, abi: Abi, eventName: string, args: Record<string, unknown>): PodLog {
  const ev = abi.find((x) => x.type === 'event' && x.name === eventName) as Extract<Abi[number], { type: 'event' }>;
  const topics = encodeEventTopics({ abi: [ev], eventName, args } as never) as [Hex, ...Hex[]];
  const nonIndexed = ev.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(nonIndexed, nonIndexed.map((i) => args[i.name!]));
  return { address, topics, data, blockNumber: BLOCK, logIndex: logIndex++, transactionHash: TX };
}

// Local stand-ins for the circuits contract: #1 AND, #16 the arena bot, #8 a 5-input Go/No-Go stand-in (AND of bits 0..2).
const AND: Program = programFor(andNeuron);
const BOT: Program = getArenaCircuit().program;
const hex = (b: Uint8Array): Hex => toHex(b);
const bytes = (h: Hex) => Uint8Array.from(Buffer.from(h.slice(2), 'hex'));
function evalLocal(id: bigint, inputs: Hex): Hex {
  if (id === 1n || id === 39n) return hex(evalPacked(AND, bytes(inputs)));
  if (id === 16n) return hex(evalPacked(BOT, bytes(inputs)));
  if (id === 8n) return (bytes(inputs)[0] & 7) === 7 ? '0x01' : '0x00';
  throw new Error('execution reverted: unknown circuit');
}

function mockClient(logs: PodLog[], opts: { noHistory?: boolean; policy?: bigint; attackerOut?: Hex } = {}) {
  const calls: { fn: string; address: string; block?: bigint }[] = [];
  const lcEq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const client = {
    async readContract(a: { address: Address; functionName: string; args?: unknown[]; blockNumber?: bigint }) {
      calls.push({ fn: a.functionName, address: a.address.toLowerCase(), block: a.blockNumber });
      if (opts.noHistory && a.blockNumber !== undefined && a.blockNumber < 2000n) throw new Error('missing trie node');
      // an attacker contract happily answers every call with whatever it logged
      if (lcEq(a.address, ATTACKER)) {
        if (a.functionName === 'eval') return opts.attackerOut ?? '0x01';
        if (a.functionName === 'owner') return USER;
        if (a.functionName === 'policyCircuit') return 1n;
        if (a.functionName === 'circuits') return ATTACKER;
      }
      if (a.functionName === 'eval') {
        if (!lcEq(a.address, POD_PROCESSOR)) throw new Error(`eval on ${a.address}`);
        return evalLocal(a.args![0] as bigint, a.args![1] as Hex);
      }
      if (a.functionName === 'owner' && (lcEq(a.address, PAGENT) || lcEq(a.address, WALLET))) return USER;
      if (a.functionName === 'agentsOf' && lcEq(a.address, LAUNCHER)) return lcEq(a.args![0] as string, USER) ? [PAGENT] : [];
      if (a.functionName === 'walletsOf' && lcEq(a.address, FACTORY)) return lcEq(a.args![0] as string, USER) ? [WALLET] : [];
      if (a.functionName === 'policyCircuit' && (lcEq(a.address, PAGENT) || lcEq(a.address, WALLET))) return opts.policy ?? 1n;
      throw new Error(`unexpected ${a.functionName} on ${a.address}`);
    },
    async getBlockNumber() { return 2500n; },
    async getTransactionReceipt() { return { logs, blockNumber: BLOCK, status: 'success' }; },
  };
  return { client: client as unknown as PodClient, calls };
}

const boardIn = hex(encodeBoard([2, 0, 0, 0, 0, 0, 0, 0, 0])); // human in a corner
const botOut = hex(evalPacked(BOT, bytes(boardIn)));

function allLogs(): PodLog[] {
  logIndex = 0;
  return [
    log(ORACLE, cerebrOracleAbi as Abi, 'Asked', { circuitId: 1n, caller: USER, creator: USER, inputs: '0x03', output: '0x01', paid: 10_000n, callIndex: 4n }),
    log(PAGENT, policyAgentAbi as Abi, 'Acted', { index: 0n, inputs: '0x03', verdict: '0x01' }),
    log(POD_KNOWN.agent, extra, 'InferenceReceipt', { id: 77n, circuits: POD_PROCESSOR, circuitId: 8n, inputs: '0x07', outputs: '0x01', gasUsed: 30_000n, fallbackReason: 0 }),
    log(POD_KNOWN.agent, extra, 'Decision', { seq: 77n, caller: USER, verdict: 1, blockNumber: BLOCK, basefee: 1n, ema: 1n, blocksSinceGo: 5n, inputs: 7, outputs: 1, viaBrainWallet: false }),
    log(POD_KNOWN.arena, extra, 'Moved', { gameId: 5n, player: USER, cell: 0, isBot: false }),
    log(POD_KNOWN.arena, extra, 'InferenceReceipt', { id: 5n, circuits: POD_PROCESSOR, circuitId: 16n, inputs: boardIn, outputs: botOut, gasUsed: 400_000n, fallbackReason: 0 }),
    log(POD_KNOWN.arena, extra, 'Moved', { gameId: 5n, player: USER, cell: 4, isBot: true }),
    log(WALLET, guardedWalletAbi as Abi, 'Spent', { token: USER, to: USER, amount: 1_000_000n, inputs: '0x03' }),
    log(WALLET, guardedWalletAbi as Abi, 'Blocked', { token: USER, to: USER, amount: 9_000_000n, inputs: '0x01', verdict: '0x00' }),
  ];
}

test('pod: decodes every recognized event, in log order', () => {
  const claims = decodeDecisionTx(allLogs(), TRUST);
  assert.deepEqual(claims.map((c) => c.kind), ['oracle', 'policyAgent', 'agent', 'arena', 'guardSpent', 'guardBlocked']);
  const [oracle, pagent, agent, arena, spent, blocked] = claims;
  assert.equal(oracle.circuitId, 1n);
  assert.equal(oracle.inputs, '0x03');
  assert.equal(oracle.output, '0x01');
  assert.equal(oracle.meta.paid, '10000');
  assert.equal(pagent.circuitId, null);
  assert.equal(agent.circuitId, 8n);
  assert.equal(agent.meta.verdict, 'Go');
  assert.equal(agent.meta.seq, '77');
  assert.equal(arena.circuitId, 16n);
  assert.equal(arena.meta.gameId, '5');
  assert.equal(arena.meta.botCell, '4');
  assert.equal(spent.match, 'approve');
  assert.equal(spent.output, '0x01');
  assert.equal(blocked.output, '0x00');
  assert.deepEqual(claims.map((c) => c.trust), ['trusted', 'unchecked', 'trusted', 'trusted', 'unchecked', 'unchecked']);
  for (const c of claims) {
    assert.equal(c.circuits, POD_PROCESSOR);
    assert.equal(c.blockNumber, BLOCK);
    assert.equal(c.txHash, TX);
  }
});

test('pod: an unknown contract emitting Decision + InferenceReceipt is an untrusted receipt with no verdict', () => {
  logIndex = 0;
  const logs = [
    log(OTHER_AGENT, extra, 'InferenceReceipt', { id: 1n, circuits: POD_PROCESSOR, circuitId: 8n, inputs: '0x07', outputs: '0x', gasUsed: 1n, fallbackReason: 1 }),
    log(OTHER_AGENT, extra, 'Decision', { seq: 1n, caller: USER, verdict: 1, blockNumber: BLOCK, basefee: 1n, ema: 1n, blocksSinceGo: 0n, inputs: 7, outputs: 0, viaBrainWallet: false }),
    log(ORACLE, extra, 'InferenceReceipt', { id: 2n, circuits: POD_PROCESSOR, circuitId: 1n, inputs: '0x03', outputs: '0x01', gasUsed: 1n, fallbackReason: 0 }),
    log(POD_KNOWN.agent, extra, 'InferenceReceipt', { id: 3n, circuits: POD_PROCESSOR, circuitId: 8n, inputs: '0x07', outputs: '0x', gasUsed: 1n, fallbackReason: 1 }),
  ];
  const [a, r, real] = decodeDecisionTx(logs, TRUST);
  assert.equal(a.kind, 'receipt');
  assert.equal(a.trust, 'untrusted');
  assert.equal(a.meta.verdict, undefined, 'a verdict is read only from the real agent');
  assert.equal(r.kind, 'receipt');
  assert.equal(r.trust, 'untrusted', 'a receipt from the oracle address is not an Asked claim');
  assert.equal(real.kind, 'agent');
  assert.equal(real.trust, 'trusted');
  assert.equal(real.fallback, 'CallFailed');
  assert.equal(decodeDecisionTx([]).length, 0);
});

test('pod: resolve checks the registries, reads policyCircuit() at the claim block, then every replay matches', async () => {
  const logs = allLogs();
  const { client, calls } = mockClient(logs);
  const claims = await resolveClaimCircuits(client, decodeDecisionTx(logs, TRUST), TRUST);
  assert.ok(claims.every((c) => c.circuitId !== null));
  assert.ok(claims.every((c) => c.trust === 'trusted'));
  assert.ok(calls.filter((c) => c.fn === 'policyCircuit').every((c) => c.block === BLOCK));
  assert.ok(!calls.some((c) => c.fn === 'circuits'), 'the circuits contract is never read from an emitter');
  assert.equal(calls.filter((c) => c.fn === 'walletsOf').length, 1, 'one registry lookup per emitter');
  for (const c of claims) {
    const r = await replayClaim(client, c);
    assert.equal(r.matches, true, c.kind);
    assert.equal(r.status, 'verified', c.kind);
    assert.equal(r.atBlock, BLOCK);
    assert.ok(!r.usedLatest);
  }
});

test('pod: a tampered output does not match; replay falls back to latest without history; reverts are reported', async () => {
  const logs = allLogs();
  const { client } = mockClient(logs);
  const [oracle] = decodeDecisionTx(logs, TRUST);
  const forged: DecisionClaim = { ...oracle, output: '0x00' };
  const r = await replayClaim(client, forged);
  assert.equal(r.matches, false);
  assert.equal(r.status, 'mismatch');
  assert.equal(r.recomputed, '0x01');

  const nh = mockClient(logs, { noHistory: true }).client;
  const r2 = await replayClaim(nh, oracle);
  assert.equal(r2.matches, true);
  assert.equal(r2.usedLatest, true);
  assert.equal(r2.atBlock, 2500n);

  const r3 = await replayClaim(client, { ...oracle, circuitId: 999n });
  assert.equal(r3.reverted, true);
  assert.equal(r3.matches, false);
  assert.equal(r3.status, 'unverifiable');
  // a revert is never a match, even when the contract logged an empty output
  const r4 = await replayClaim(client, { ...oracle, circuitId: 999n, output: '0x' });
  assert.equal(r4.matches, false);
  assert.equal(r4.status, 'unverifiable');

  assert.equal((await replayClaim(client, { ...oracle, circuitId: null })).status, 'unverifiable');
  await assert.rejects(replayClaim(client, { ...oracle, trust: 'unchecked' }), /resolveClaimCircuits/);
});

test('pod: approve claims need only output bit0', () => {
  assert.equal(outputMatches({ output: '0x01', match: 'approve' }, '0x03'), true);
  assert.equal(outputMatches({ output: '0x01', match: 'approve' }, '0x02'), false);
  assert.equal(outputMatches({ output: '0x01', match: 'approve' }, '0x'), false);
  assert.equal(outputMatches({ output: '0xAB', match: 'exact' }, '0xab'), true);
});

test('pod: verifyTx end to end', async () => {
  const logs = allLogs();
  const v = await verifyTx(mockClient(logs).client, TX, TRUST);
  assert.equal(v.items.length, 6);
  assert.equal(v.allMatch, true);
  // the same logs with the mainnet trust set: the stand-in oracle, agent and wallet are not trusted
  const strict = await verifyTx(mockClient(logs).client, TX);
  assert.equal(strict.allMatch, false);
  assert.deepEqual(strict.items.map((i) => i.result.status), ['untrusted', 'untrusted', 'verified', 'verified', 'untrusted', 'untrusted']);
  assert.equal(v.status, 'success');
  const none = await verifyTx(mockClient([]).client, TX);
  assert.equal(none.allMatch, false);
  assert.equal(isTxHash(TX), true);
  assert.equal(isTxHash('0x12'), false);
});

test('pod: share card SVG', () => {
  const [, , , arena] = decodeDecisionTx(allLogs(), TRUST);
  const svg = podCardSvg(arena, { matches: true, atBlock: BLOCK, recomputed: arena.output }, { circuitName: 'Arena Bot', nIn: 18, nOut: 9, gates: 590 });
  assert.match(svg, /^<svg[^>]+width="1200" height="630"/);
  assert.match(svg, /Verified onchain/);
  assert.match(svg, /#d4ff3f/);
  assert.match(svg, /#16 Arena Bot/);
  assert.match(svg, /590 gates/);
  assert.match(svg, /cerebr\.xyz/);
  assert.match(svg, /0xababab…ababab/);
  assert.ok(svg.includes(bitsString(arena.inputs, 18)));
  assert.ok(!svg.includes('\u2014'), 'no em dash');
  const bad = podCardSvg(arena, { matches: false, atBlock: BLOCK, recomputed: '0x00' }, { lang: 'zh' });
  assert.match(bad, /结果不一致/);
  assert.match(podCardSvg(arena, { matches: true, atBlock: BLOCK, recomputed: '0x' }, { lang: 'zh' }), /已在链上验证/);
  const evil = podCardSvg(arena, { matches: true, atBlock: BLOCK, recomputed: '0x' }, { circuitName: '<script>' });
  assert.ok(!evil.includes('<script>'));
  assert.match(podShareText(arena, { matches: true }, 'https://cerebr.xyz/app/#tools/verify'), /Verified onchain.*#16/);
});

// ---- adversarial: forged claims from attacker contracts (ported from the review PoC)

test('pod attack: a forged arena "HumanWon" from an attacker contract is an untrusted receipt, never replayed', async () => {
  logIndex = 0;
  const fakeOut = '0x0100' as Hex;
  const logs = [
    log(ATTACKER, extra, 'Moved', { gameId: 999n, player: USER, cell: 0, isBot: true }),
    log(ATTACKER, extra, 'GameOver', { gameId: 999n, player: USER, result: 2 }),
    log(ATTACKER, extra, 'InferenceReceipt', { id: 999n, circuits: ATTACKER, circuitId: 16n, inputs: '0x000000', outputs: fakeOut, gasUsed: 1n, fallbackReason: 0 }),
  ];
  const { client, calls } = mockClient(logs, { attackerOut: fakeOut });
  const [c] = await resolveClaimCircuits(client, decodeDecisionTx(logs, TRUST), TRUST);
  assert.equal(c.kind, 'receipt');
  assert.equal(c.trust, 'untrusted');
  assert.equal(c.meta.result, undefined, 'GameOver is read only from the real arena');
  assert.equal(c.meta.botCell, undefined);
  assert.equal(c.circuits, POD_PROCESSOR, 'the logged circuits address is never used');
  assert.equal(c.meta.loggedCircuits?.toLowerCase(), ATTACKER);
  const r = await replayClaim(client, c);
  assert.equal(r.matches, false);
  assert.equal(r.status, 'untrusted');
  assert.ok(!calls.some((x) => x.address === ATTACKER), 'the attacker contract is never called');
  const svg = podCardSvg(c, r);
  assert.doesNotMatch(svg, /Verified onchain/);
  assert.match(svg, /Unverified source/);
  assert.match(podCardSvg(c, { ...r, matches: true }, { lang: 'zh' }), /来源未验证/, 'a forced match still cannot turn an untrusted claim green');
  assert.match(podShareText(c, r), /Unverified source/);
  const v = await verifyTx(client, TX, TRUST);
  assert.equal(v.allMatch, false);
});

test('pod attack: a GameOver forged next to a real arena receipt does not add a result', () => {
  logIndex = 0;
  const logs = [
    log(ATTACKER, extra, 'GameOver', { gameId: 5n, player: USER, result: 2 }),
    log(POD_KNOWN.arena, extra, 'InferenceReceipt', { id: 5n, circuits: POD_PROCESSOR, circuitId: 16n, inputs: boardIn, outputs: botOut, gasUsed: 1n, fallbackReason: 0 }),
  ];
  const [c] = decodeDecisionTx(logs, TRUST);
  assert.equal(c.kind, 'arena');
  assert.equal(c.trust, 'trusted');
  assert.equal(c.meta.result, undefined);
});

test('pod attack: a trusted receipt that logs another circuits address is still replayed on the processor', async () => {
  logIndex = 0;
  const logs = [log(POD_KNOWN.arena, extra, 'InferenceReceipt', { id: 5n, circuits: ATTACKER, circuitId: 16n, inputs: boardIn, outputs: '0x0100', gasUsed: 1n, fallbackReason: 0 })];
  const { client, calls } = mockClient(logs, { attackerOut: '0x0100' });
  const [c] = await resolveClaimCircuits(client, decodeDecisionTx(logs, TRUST), TRUST);
  const r = await replayClaim(client, c);
  assert.equal(r.status, botOut === '0x0100' ? 'verified' : 'mismatch');
  assert.ok(calls.filter((x) => x.fn === 'eval').every((x) => x.address === POD_PROCESSOR.toLowerCase()));
  // a caller-supplied processor wins over every default; nothing else is ever used
  const seen: string[] = [];
  const spy = { readContract: async (a: { address: string }) => { seen.push(a.address); return botOut; }, getBlockNumber: async () => 1n };
  const custom = '0x00000000000000000000000000000000000000f1' as Address;
  await replayClaim(spy as never, c, { processor: custom });
  assert.deepEqual(seen, [custom]);
});

test('pod attack: the real processor reverting on an empty logged output is unverifiable, not a match', async () => {
  logIndex = 0;
  const logs = [log(POD_KNOWN.agent, extra, 'InferenceReceipt', { id: 1n, circuits: POD_PROCESSOR, circuitId: 16n, inputs: '0xff', outputs: '0x', gasUsed: 1n, fallbackReason: 0 })];
  const [c] = decodeDecisionTx(logs, TRUST);
  const client = { readContract: async () => { throw new Error('revert: bad input length'); }, getBlockNumber: async () => 2n };
  const r = await replayClaim(client as never, c);
  assert.equal(r.matches, false);
  assert.equal(r.status, 'unverifiable');
  assert.equal(r.reverted, true);
  assert.match(podCardSvg(c, r), /Not verifiable/);
  assert.doesNotMatch(podCardSvg(c, r), /Verified onchain/);
});

test('pod attack: Acted / Spent / Blocked / Asked from contracts outside the registries are untrusted', async () => {
  logIndex = 0;
  const logs = [
    log(ATTACKER, policyAgentAbi as Abi, 'Acted', { index: 0n, inputs: '0x03', verdict: '0x01' }),
    log(ATTACKER, guardedWalletAbi as Abi, 'Spent', { token: USER, to: USER, amount: 1n, inputs: '0x03' }),
    log(ATTACKER, guardedWalletAbi as Abi, 'Blocked', { token: USER, to: USER, amount: 1n, inputs: '0x01', verdict: '0x00' }),
    log(ATTACKER, cerebrOracleAbi as Abi, 'Asked', { circuitId: 1n, caller: USER, creator: USER, inputs: '0x03', output: '0x01', paid: 1n, callIndex: 0n }),
  ];
  const { client, calls } = mockClient(logs);
  const claims = await resolveClaimCircuits(client, decodeDecisionTx(logs, TRUST), TRUST);
  assert.deepEqual(claims.map((c) => c.kind), ['policyAgent', 'guardSpent', 'guardBlocked', 'oracle']);
  assert.ok(claims.every((c) => c.trust === 'untrusted'));
  assert.ok(claims.slice(0, 3).every((c) => c.circuitId === null), 'policyCircuit() is never read from an untrusted emitter');
  assert.ok(!calls.some((x) => x.address === ATTACKER && x.fn !== 'owner'), 'only owner() is asked, to look the emitter up in its registry');
  for (const c of claims) assert.equal((await replayClaim(client, c)).status, 'untrusted');
  assert.ok(!calls.some((x) => x.fn === 'eval'));
});

test('pod attack: a registry that lists another address for the same owner does not vouch for the emitter', async () => {
  logIndex = 0;
  // owner() of the attacker returns USER, whose real agent/wallet are PAGENT / WALLET: not the attacker
  const logs = [log(ATTACKER, policyAgentAbi as Abi, 'Acted', { index: 0n, inputs: '0x03', verdict: '0x01' })];
  const { client, calls } = mockClient(logs);
  const [c] = await resolveClaimCircuits(client, decodeDecisionTx(logs, TRUST), TRUST);
  assert.equal(c.trust, 'untrusted');
  assert.ok(calls.some((x) => x.fn === 'agentsOf' && x.address === LAUNCHER.toLowerCase()));
});

test('pod: trust options left undefined fall back to the mainnet contracts', () => {
  logIndex = 0;
  const logs = [log(POD_KNOWN.oracle, cerebrOracleAbi as Abi, 'Asked', { circuitId: 1n, caller: USER, creator: USER, inputs: '0x03', output: '0x01', paid: 1n, callIndex: 0n })];
  assert.equal(decodeDecisionTx(logs, { oracle: undefined, arena: undefined }).at(0)?.trust, 'trusted');
  assert.equal(decodeDecisionTx(logs, { oracle: ORACLE }).at(0)?.trust, 'untrusted');
  assert.equal(POD_KNOWN.oracle, '0x3b8D605C242329ABfd2b5155179a823B17fb1109');
  assert.equal(POD_KNOWN.launcher, '0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1');
  assert.equal(POD_KNOWN.guardFactory, '0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd');
});

test('pod: bit strings are pin 0 first', () => {
  assert.equal(bitsString('0x13', 5), '11001');
  assert.equal(bitsString('0x0100', 9), '100000000');
  assert.equal(bitsString('0x'), '');
});

test('pod: exported from the root as a namespace', () => {
  assert.equal(typeof root.pod.decodeDecisionTx, 'function');
  assert.equal(typeof root.pod.verifyTx, 'function');
});
