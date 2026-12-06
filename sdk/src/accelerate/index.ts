// Accelerate contracts: CerebrOracle (pay-per-inference, ask(id, inputs, maxPrice), price increases delayed
// by PRICE_DELAY), ModelBounty (bounties settled onchain: commit to a netlist hash before tape-out, reveal,
// challenge window, finalize), CerebrSubscriptions (USDT plans for the signal feed and the hosted keeper), AgentLauncher +
// PolicyAgent (launch your own circuit-driven agent) and GuardFactory + GuardedWallet (wallet guardrail).
// The ABIs below match out/<Contract>.sol/<Contract>.json exactly (internalType dropped); regenerate or diff
// after any change to src/{oracle,bounty,subs,launcher,guard}. None of these contracts is on mainnet yet:
// deploy them to a local anvil fork with script/DeployAccelerate.s.sol (LOCAL_FORK=1); the mainnet runbook is
// scripts/accelerate-mainnet.md.

import { encodeAbiParameters, keccak256, type Address, type Hex } from 'viem';
import { scanNetlist, unpackBits } from '../tapeout/encode.ts';
import { Logic } from '../neuro/logic.ts';
import type { Netlist, Signal } from '../neuro/netlist.ts';

/** X Layer USDT (6 decimals). */
export const XLAYER_USDT = '0x1E4a5963aBFD975d8c9021ce480b42188849D41d' as const;
export const USDT_DECIMALS = 6;

/** Addresses of a deployment (all optional: a missing one means "not deployed on this network yet"). */
export type AccelerateAddresses = {
  oracle?: Address;
  bounty?: Address;
  subscriptions?: Address;
  launcher?: Address;
  guardFactory?: Address;
  signalPlanId?: bigint;
  keeperPlanId?: bigint;
};

/** Oracle fee split used by script/DeployAccelerate.s.sol (10% to the protocol treasury). */
export const DEFAULT_PROTOCOL_BPS = 1000;

/** The (creator, protocol) shares of one paid ask, exactly as CerebrOracle.split computes them. */
export function splitPrice(price: bigint, protocolBps: number | bigint = DEFAULT_PROTOCOL_BPS): { creator: bigint; protocol: bigint } {
  const protocol = (price * BigInt(protocolBps)) / 10_000n;
  return { creator: price - protocol, protocol };
}

/** CerebrOracle.PRICE_DELAY: a price increase takes effect this many seconds after setPrice. */
export const ORACLE_PRICE_DELAY = 3600;

/** ModelBounty commitment: keccak256(abi.encode(bountyId, netlistHash, solver, salt)), committed BEFORE tape-out. */
export function bountyCommitment(bountyId: bigint, netlistHash: Hex, solver: Address, salt: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'uint256' }, { type: 'bytes32' }, { type: 'address' }, { type: 'bytes32' }],
      [bountyId, netlistHash, solver, salt],
    ),
  );
}

/** keccak256 of the exact netlist bytes that will be taped out (ModelBounty reads netlist(circuitId) at reveal). */
export const netlistHash = (netlist: Hex): Hex => keccak256(netlist);

/**
 * The refBound to commit with: the highest circuit id the netlist REFs on `circuits` (0 when it has no REF).
 * Throws when a REF targets another CPU, which ModelBounty.reveal rejects (ForeignRef).
 */
export function bountyRefBound(netlist: Hex, nIn: number, nOut: number, circuits: Address): bigint {
  let max = 0n;
  for (const r of scanNetlist(netlist, nIn, nOut).refs) {
    if (r.cpu.toLowerCase() !== circuits.toLowerCase()) throw new Error(`REF to another CPU (${r.cpu}) is not accepted by ModelBounty`);
    if (r.circuitId > max) max = r.circuitId;
  }
  return max;
}

/** ModelBounty eval gas model (see EVAL_BASE_GAS, EVAL_GAS_PER_GATE, MAX_REVEAL_GAS). */
export const BOUNTY_GAS = { evalBase: 50_000n, perGate: 2_500n, maxReveal: 30_000_000n } as const;
/** ModelBounty.CHALLENGE_WINDOW in seconds. */
export const BOUNTY_CHALLENGE_WINDOW = 3600;

/** caseCount * (EVAL_BASE_GAS + maxGates * EVAL_GAS_PER_GATE), as ModelBounty.revealEvalGas computes it. */
export const bountyEvalGas = (caseCount: number | bigint, maxGates: number | bigint): bigint =>
  BigInt(caseCount) * (BOUNTY_GAS.evalBase + BigInt(maxGates) * BOUNTY_GAS.perGate);

/** The largest maxGates a bounty with `caseCount` cases can post (0 when even one gate is too much). */
export function bountyMaxGatesFor(caseCount: number | bigint): number {
  const n = BigInt(caseCount);
  if (n === 0n) return 0;
  const per = BOUNTY_GAS.maxReveal / n;
  if (per <= BOUNTY_GAS.evalBase) return 0;
  return Number((per - BOUNTY_GAS.evalBase) / BOUNTY_GAS.perGate);
}

/** A bounty case as ModelBounty stores it: bit-packed input and expected output, pin 0 in the lowest bit. */
export type BountyCase = { input: Hex; expected: Hex };

/**
 * A case lookup circuit for a bounty: a circuit that only memorizes the listed cases and knows nothing else.
 * Each output is an OR of "input equals case k" terms over the cases where that output is 1 (or the NOT of
 * the same over the cases where it is 0, whichever is smaller), using only the input pins that differ between
 * cases. It passes every case, so if it fits `maxGates`, the poster's test cases do not force a general
 * solution: a solver (or the poster from a second wallet) can win with a memorizer. The gate count is an
 * upper bound on the cheapest memorizer, not the minimum; a smarter one can be smaller.
 */
export function bountyMemorizer(nIn: number, nOut: number, cases: readonly BountyCase[]): Netlist {
  const ins = cases.map((c) => unpackBits(c.input, nIn));
  const outs = cases.map((c) => unpackBits(c.expected, nOut));
  const varying = Array.from({ length: nIn }, (_, i) => i).filter((i) => ins.some((x) => x[i] !== ins[0]?.[i]));
  const L = new Logic(nIn);
  const term = (k: number): Signal => L.andN(varying.map((i) => (ins[k][i] ? L.input(i) : L.not(L.input(i)))));
  const outputs: Signal[] = [];
  for (let j = 0; j < nOut; j++) {
    const on: number[] = [];
    const off: number[] = [];
    outs.forEach((o, k) => (o[j] ? on : off).push(k));
    if (off.length === 0) outputs.push(L.ONE);
    else if (on.length === 0) outputs.push(L.ZERO);
    else if (on.length <= off.length) outputs.push(L.orN(on.map(term)));
    else outputs.push(L.not(L.orN(off.map(term))));
  }
  return L.b.build(outputs, { mode: 'direct' });
}

/**
 * The gate count of bountyMemorizer for these cases (TapeOut's gateCount: one per element), and whether the
 * cases list every possible input (then memorizing them IS a full solution, and the count is just a size hint).
 */
export function bountyMemorizerGates(nIn: number, nOut: number, cases: readonly BountyCase[]): { gates: number; exhaustive: boolean } {
  if (cases.length === 0) return { gates: 0, exhaustive: false };
  const distinct = new Set(cases.map((c) => unpackBits(c.input, nIn).join(''))).size;
  return { gates: bountyMemorizer(nIn, nOut, cases).counts.elements, exhaustive: nIn < 31 && distinct === 2 ** nIn };
}

/** ModelBounty.status values. */
export const BOUNTY_STATUS = ['open', 'provisional', 'paid', 'expired', 'refunded'] as const;

/**
 * GuardedWallet policy input byte: bit0 allowlisted, bit1 amount <= the token's perTxCap, bit2 the rolling 24-hour
 * spend (spent24h) + amount <= the token's dailyCap. A token without caps is always blocked.
 */
export const GUARD_BITS = { allowlisted: 1, underPerTx: 2, underDaily: 4 } as const;

/** Minimal ERC-20 (USDT) ABI. */
export const erc20Abi = [
  { type: 'function', name: 'approve', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'allowance', inputs: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'balanceOf', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'decimals', inputs: [], outputs: [{ name: '', type: 'uint8' }], stateMutability: 'view' },
  { type: 'function', name: 'symbol', inputs: [], outputs: [{ name: '', type: 'string' }], stateMutability: 'view' },
  { type: 'function', name: 'transfer', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'nonpayable' },
  { type: 'event', name: 'Transfer', inputs: [{ name: 'from', type: 'address', indexed: true }, { name: 'to', type: 'address', indexed: true }, { name: 'value', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'Approval', inputs: [{ name: 'owner', type: 'address', indexed: true }, { name: 'spender', type: 'address', indexed: true }, { name: 'value', type: 'uint256', indexed: false }], anonymous: false },
] as const;

/** MockUSDT (test/accelerate/mocks/MockUSDT.sol): a public mint, only on local forks with MOCK_USDT=1. */
export const mockUsdtAbi = [
  ...erc20Abi,
  { type: 'function', name: 'mint', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
] as const;

/** CerebrOracle (src/oracle/CerebrOracle.sol). */
export const cerebrOracleAbi = [
  { type: 'constructor', inputs: [{ name: 'circuits_', type: 'address' }, { name: 'usdt_', type: 'address' }, { name: 'treasury_', type: 'address' }, { name: 'protocolBps_', type: 'uint16' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'MAX_PRICE', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'MAX_PROTOCOL_BPS', inputs: [], outputs: [{ name: '', type: 'uint16' }], stateMutability: 'view' },
  { type: 'function', name: 'PRICE_DELAY', inputs: [], outputs: [{ name: '', type: 'uint64' }], stateMutability: 'view' },
  { type: 'function', name: 'ask', inputs: [{ name: 'circuitId', type: 'uint256' }, { name: 'inputs', type: 'bytes' }, { name: 'maxPrice', type: 'uint256' }], outputs: [{ name: 'output', type: 'bytes' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'askView', inputs: [{ name: 'circuitId', type: 'uint256' }, { name: 'inputs', type: 'bytes' }], outputs: [{ name: '', type: 'bytes' }], stateMutability: 'view' },
  { type: 'function', name: 'circuits', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'claim', inputs: [], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'credits', inputs: [{ name: 'user', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'deposit', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'earnings', inputs: [{ name: 'who', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'pendingPriceOf', inputs: [{ name: 'circuitId', type: 'uint256' }], outputs: [{ name: 'price', type: 'uint256' }, { name: 'effectiveAt', type: 'uint64' }], stateMutability: 'view' },
  { type: 'function', name: 'priceOf', inputs: [{ name: 'circuitId', type: 'uint256' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'protocolBps', inputs: [], outputs: [{ name: '', type: 'uint16' }], stateMutability: 'view' },
  { type: 'function', name: 'setPrice', inputs: [{ name: 'circuitId', type: 'uint256' }, { name: 'price', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'split', inputs: [{ name: 'price', type: 'uint256' }], outputs: [{ name: 'creatorShare', type: 'uint256' }, { name: 'protocolShare', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'stats', inputs: [{ name: 'circuitId', type: 'uint256' }], outputs: [{ name: 'calls', type: 'uint64' }, { name: 'revenue', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'treasury', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'usdt', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'withdrawCredits', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'event', name: 'Asked', inputs: [{ name: 'circuitId', type: 'uint256', indexed: true }, { name: 'caller', type: 'address', indexed: true }, { name: 'creator', type: 'address', indexed: true }, { name: 'inputs', type: 'bytes', indexed: false }, { name: 'output', type: 'bytes', indexed: false }, { name: 'paid', type: 'uint256', indexed: false }, { name: 'callIndex', type: 'uint64', indexed: false }], anonymous: false },
  { type: 'event', name: 'Claimed', inputs: [{ name: 'who', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'CreditsWithdrawn', inputs: [{ name: 'user', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'Deposited', inputs: [{ name: 'user', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'PriceIncreaseScheduled', inputs: [{ name: 'circuitId', type: 'uint256', indexed: true }, { name: 'owner', type: 'address', indexed: true }, { name: 'price', type: 'uint256', indexed: false }, { name: 'effectiveAt', type: 'uint64', indexed: false }], anonymous: false },
  { type: 'event', name: 'PriceSet', inputs: [{ name: 'circuitId', type: 'uint256', indexed: true }, { name: 'owner', type: 'address', indexed: true }, { name: 'price', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'error', name: 'BpsTooHigh', inputs: [] },
  { type: 'error', name: 'InsufficientCredits', inputs: [{ name: 'have', type: 'uint256' }, { name: 'need', type: 'uint256' }] },
  { type: 'error', name: 'NotCircuitOwner', inputs: [] },
  { type: 'error', name: 'NothingToClaim', inputs: [] },
  { type: 'error', name: 'PriceAboveMax', inputs: [{ name: 'price', type: 'uint256' }, { name: 'maxPrice', type: 'uint256' }] },
  { type: 'error', name: 'PriceTooHigh', inputs: [] },
  { type: 'error', name: 'ReentrancyGuardReentrantCall', inputs: [] },
  { type: 'error', name: 'SafeERC20FailedOperation', inputs: [{ name: 'token', type: 'address' }] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
  { type: 'error', name: 'ZeroAmount', inputs: [] },
] as const;

/** ModelBounty (src/bounty/ModelBounty.sol). */
export const modelBountyAbi = [
  { type: 'constructor', inputs: [{ name: 'circuits_', type: 'address' }, { name: 'usdt_', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'CHALLENGE_WINDOW', inputs: [], outputs: [{ name: '', type: 'uint64' }], stateMutability: 'view' },
  { type: 'function', name: 'EVAL_BASE_GAS', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'EVAL_GAS_PER_GATE', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'MAX_CASES', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'MAX_PINS', inputs: [], outputs: [{ name: '', type: 'uint32' }], stateMutability: 'view' },
  { type: 'function', name: 'MAX_REVEAL_GAS', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'bounty', inputs: [{ name: 'bountyId', type: 'uint256' }], outputs: [{ name: 'poster', type: 'address' }, { name: 'nIn', type: 'uint32' }, { name: 'nOut', type: 'uint32' }, { name: 'maxGates', type: 'uint32' }, { name: 'reward', type: 'uint256' }, { name: 'deadline', type: 'uint64' }, { name: 'solved', type: 'bool' }, { name: 'winner', type: 'address' }, { name: 'winningCircuit', type: 'uint256' }, { name: 'caseCount', type: 'uint256' }, { name: 'spec', type: 'string' }], stateMutability: 'view' },
  { type: 'function', name: 'bountyCount', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'caseAt', inputs: [{ name: 'bountyId', type: 'uint256' }, { name: 'i', type: 'uint256' }], outputs: [{ name: 'input', type: 'bytes' }, { name: 'expected', type: 'bytes' }], stateMutability: 'view' },
  { type: 'function', name: 'challenge', inputs: [{ name: 'bountyId', type: 'uint256' }], outputs: [{ name: 'winnerCommitBlock', type: 'uint64' }, { name: 'challengeEnds', type: 'uint64' }], stateMutability: 'view' },
  { type: 'function', name: 'check', inputs: [{ name: 'bountyId', type: 'uint256' }, { name: 'circuitId', type: 'uint256' }], outputs: [{ name: 'ok', type: 'bool' }, { name: 'firstFailingCase', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'circuits', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'claim', inputs: [{ name: 'to', type: 'address' }], outputs: [{ name: 'amount', type: 'uint256' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'claimable', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'commit', inputs: [{ name: 'bountyId', type: 'uint256' }, { name: 'commitment', type: 'bytes32' }, { name: 'refBound', type: 'uint64' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'commitmentOf', inputs: [{ name: 'bountyId', type: 'uint256' }, { name: 'netlistHash', type: 'bytes32' }, { name: 'solver', type: 'address' }, { name: 'salt', type: 'bytes32' }], outputs: [{ name: '', type: 'bytes32' }], stateMutability: 'pure' },
  { type: 'function', name: 'commits', inputs: [{ name: 'bountyId', type: 'uint256' }, { name: 'solver', type: 'address' }, { name: 'commitment', type: 'bytes32' }], outputs: [{ name: 'blockNumber', type: 'uint64' }, { name: 'refBound', type: 'uint64' }], stateMutability: 'view' },
  { type: 'function', name: 'finalize', inputs: [{ name: 'bountyId', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'isRefunded', inputs: [{ name: 'bountyId', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'netlistHashOf', inputs: [{ name: 'circuitId', type: 'uint256' }], outputs: [{ name: '', type: 'bytes32' }], stateMutability: 'view' },
  { type: 'function', name: 'post', inputs: [{ name: 'nIn', type: 'uint32' }, { name: 'nOut', type: 'uint32' }, { name: 'maxGates', type: 'uint32' }, { name: 'inputs', type: 'bytes[]' }, { name: 'expected', type: 'bytes[]' }, { name: 'reward', type: 'uint256' }, { name: 'deadline', type: 'uint64' }, { name: 'spec', type: 'string' }], outputs: [{ name: 'bountyId', type: 'uint256' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'refund', inputs: [{ name: 'bountyId', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'reveal', inputs: [{ name: 'bountyId', type: 'uint256' }, { name: 'circuitId', type: 'uint256' }, { name: 'salt', type: 'bytes32' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'revealEvalGas', inputs: [{ name: 'caseCount', type: 'uint256' }, { name: 'maxGates', type: 'uint256' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'pure' },
  { type: 'function', name: 'status', inputs: [{ name: 'bountyId', type: 'uint256' }], outputs: [{ name: '', type: 'uint8' }], stateMutability: 'view' },
  { type: 'function', name: 'usdt', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'event', name: 'Claimed', inputs: [{ name: 'account', type: 'address', indexed: true }, { name: 'to', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'Committed', inputs: [{ name: 'bountyId', type: 'uint256', indexed: true }, { name: 'solver', type: 'address', indexed: true }, { name: 'commitment', type: 'bytes32', indexed: false }, { name: 'refBound', type: 'uint64', indexed: false }], anonymous: false },
  { type: 'event', name: 'Posted', inputs: [{ name: 'bountyId', type: 'uint256', indexed: true }, { name: 'poster', type: 'address', indexed: true }, { name: 'reward', type: 'uint256', indexed: false }, { name: 'deadline', type: 'uint64', indexed: false }], anonymous: false },
  { type: 'event', name: 'Refunded', inputs: [{ name: 'bountyId', type: 'uint256', indexed: true }], anonymous: false },
  { type: 'event', name: 'Revealed', inputs: [{ name: 'bountyId', type: 'uint256', indexed: true }, { name: 'solver', type: 'address', indexed: true }, { name: 'circuitId', type: 'uint256', indexed: true }, { name: 'commitBlock', type: 'uint64', indexed: false }, { name: 'challengeEnds', type: 'uint64', indexed: false }, { name: 'replaced', type: 'address', indexed: false }], anonymous: false },
  { type: 'event', name: 'Solved', inputs: [{ name: 'bountyId', type: 'uint256', indexed: true }, { name: 'winner', type: 'address', indexed: true }, { name: 'circuitId', type: 'uint256', indexed: true }, { name: 'reward', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'error', name: 'AlreadyCommitted', inputs: [] },
  { type: 'error', name: 'BadCase', inputs: [{ name: 'index', type: 'uint256' }] },
  { type: 'error', name: 'BadCases', inputs: [] },
  { type: 'error', name: 'BadDeadline', inputs: [] },
  { type: 'error', name: 'BadMaxGates', inputs: [] },
  { type: 'error', name: 'BadNetlist', inputs: [] },
  { type: 'error', name: 'BadShape', inputs: [] },
  { type: 'error', name: 'ChallengeOpen', inputs: [{ name: 'challengeEnds', type: 'uint64' }] },
  { type: 'error', name: 'Closed', inputs: [] },
  { type: 'error', name: 'CommitTooFresh', inputs: [] },
  { type: 'error', name: 'ForeignRef', inputs: [{ name: 'cpu', type: 'address' }] },
  { type: 'error', name: 'NoCommit', inputs: [] },
  { type: 'error', name: 'NoWinner', inputs: [] },
  { type: 'error', name: 'NotCircuitOwner', inputs: [] },
  { type: 'error', name: 'NotClosed', inputs: [] },
  { type: 'error', name: 'NotEarlier', inputs: [{ name: 'commitBlock', type: 'uint64' }, { name: 'winnerCommitBlock', type: 'uint64' }] },
  { type: 'error', name: 'NotPoster', inputs: [] },
  { type: 'error', name: 'NothingToClaim', inputs: [] },
  { type: 'error', name: 'PosterCannotSolve', inputs: [] },
  { type: 'error', name: 'ReentrancyGuardReentrantCall', inputs: [] },
  { type: 'error', name: 'RefAfterCommit', inputs: [{ name: 'circuitId', type: 'uint256' }, { name: 'refBound', type: 'uint256' }] },
  { type: 'error', name: 'SafeERC20FailedOperation', inputs: [{ name: 'token', type: 'address' }] },
  { type: 'error', name: 'ShapeMismatch', inputs: [] },
  { type: 'error', name: 'TooCostly', inputs: [{ name: 'evalGas', type: 'uint256' }, { name: 'maxGas', type: 'uint256' }] },
  { type: 'error', name: 'TooManyGates', inputs: [{ name: 'gates', type: 'uint256' }, { name: 'maxGates', type: 'uint256' }] },
  { type: 'error', name: 'UnknownBounty', inputs: [] },
  { type: 'error', name: 'WrongAnswer', inputs: [{ name: 'caseIndex', type: 'uint256' }] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
  { type: 'error', name: 'ZeroReward', inputs: [] },
] as const;

/** CerebrSubscriptions (src/subs/CerebrSubscriptions.sol). */
export const cerebrSubscriptionsAbi = [
  { type: 'constructor', inputs: [{ name: 'usdt_', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'claim', inputs: [], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'createPlan', inputs: [{ name: 'payee', type: 'address' }, { name: 'pricePerPeriod', type: 'uint256' }, { name: 'period', type: 'uint64' }, { name: 'name', type: 'string' }], outputs: [{ name: 'planId', type: 'uint256' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'earnings', inputs: [{ name: 'payee', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'expiry', inputs: [{ name: 'planId', type: 'uint256' }, { name: 'user', type: 'address' }], outputs: [{ name: '', type: 'uint64' }], stateMutability: 'view' },
  { type: 'function', name: 'isActive', inputs: [{ name: 'planId', type: 'uint256' }, { name: 'user', type: 'address' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'plan', inputs: [{ name: 'planId', type: 'uint256' }], outputs: [{ name: 'payee', type: 'address' }, { name: 'pricePerPeriod', type: 'uint256' }, { name: 'period', type: 'uint64' }, { name: 'name', type: 'string' }], stateMutability: 'view' },
  { type: 'function', name: 'planCount', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'subscribe', inputs: [{ name: 'planId', type: 'uint256' }, { name: 'periods', type: 'uint32' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'usdt', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'event', name: 'Claimed', inputs: [{ name: 'payee', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'PlanCreated', inputs: [{ name: 'planId', type: 'uint256', indexed: true }, { name: 'payee', type: 'address', indexed: true }, { name: 'pricePerPeriod', type: 'uint256', indexed: false }, { name: 'period', type: 'uint64', indexed: false }, { name: 'name', type: 'string', indexed: false }], anonymous: false },
  { type: 'event', name: 'Subscribed', inputs: [{ name: 'planId', type: 'uint256', indexed: true }, { name: 'user', type: 'address', indexed: true }, { name: 'periods', type: 'uint32', indexed: false }, { name: 'expiry', type: 'uint64', indexed: false }], anonymous: false },
  { type: 'error', name: 'BadPeriod', inputs: [] },
  { type: 'error', name: 'ExpiryOverflow', inputs: [] },
  { type: 'error', name: 'NothingToClaim', inputs: [] },
  { type: 'error', name: 'ReentrancyGuardReentrantCall', inputs: [] },
  { type: 'error', name: 'SafeERC20FailedOperation', inputs: [{ name: 'token', type: 'address' }] },
  { type: 'error', name: 'UnknownPlan', inputs: [] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
  { type: 'error', name: 'ZeroPeriods', inputs: [] },
] as const;

/** PolicyAgent (src/launcher/PolicyAgent.sol). */
export const policyAgentAbi = [
  { type: 'constructor', inputs: [{ name: 'circuits_', type: 'address' }, { name: 'policyCircuit_', type: 'uint256' }, { name: 'owner_', type: 'address' }, { name: 'keeper_', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'act', inputs: [{ name: 'inputs', type: 'bytes' }], outputs: [{ name: 'verdict', type: 'bytes' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'circuits', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'decisionAt', inputs: [{ name: 'i', type: 'uint256' }], outputs: [{ name: 'timestamp', type: 'uint64' }, { name: 'blockNumber', type: 'uint64' }, { name: 'inputs', type: 'bytes' }, { name: 'verdict', type: 'bytes' }], stateMutability: 'view' },
  { type: 'function', name: 'decisions', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'keeper', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'owner', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'policyCircuit', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'setKeeper', inputs: [{ name: 'keeper_', type: 'address' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'event', name: 'Acted', inputs: [{ name: 'index', type: 'uint256', indexed: true }, { name: 'inputs', type: 'bytes', indexed: false }, { name: 'verdict', type: 'bytes', indexed: false }], anonymous: false },
  { type: 'event', name: 'KeeperSet', inputs: [{ name: 'keeper', type: 'address', indexed: true }], anonymous: false },
  { type: 'error', name: 'NotAuthorized', inputs: [] },
  { type: 'error', name: 'NotEvaluable', inputs: [] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
] as const;

/** AgentLauncher (src/launcher/AgentLauncher.sol). */
export const agentLauncherAbi = [
  { type: 'constructor', inputs: [{ name: 'circuits_', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'agentAt', inputs: [{ name: 'i', type: 'uint256' }], outputs: [{ name: 'agent', type: 'address' }, { name: 'owner', type: 'address' }, { name: 'policyCircuit', type: 'uint256' }, { name: 'name', type: 'string' }], stateMutability: 'view' },
  { type: 'function', name: 'agentCount', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'agentsOf', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ name: '', type: 'address[]' }], stateMutability: 'view' },
  { type: 'function', name: 'circuits', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'launch', inputs: [{ name: 'policyCircuit', type: 'uint256' }, { name: 'keeper', type: 'address' }, { name: 'name', type: 'string' }], outputs: [{ name: 'agent', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'event', name: 'Launched', inputs: [{ name: 'agent', type: 'address', indexed: true }, { name: 'owner', type: 'address', indexed: true }, { name: 'policyCircuit', type: 'uint256', indexed: true }, { name: 'name', type: 'string', indexed: false }], anonymous: false },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
] as const;

/** GuardedWallet (src/guard/GuardedWallet.sol). */
export const guardedWalletAbi = [
  { type: 'constructor', inputs: [{ name: 'circuits_', type: 'address' }, { name: 'owner_', type: 'address' }, { name: 'operator_', type: 'address' }, { name: 'policyCircuit_', type: 'uint256' }, { name: 'token_', type: 'address' }, { name: 'perTxCap_', type: 'uint256' }, { name: 'dailyCap_', type: 'uint256' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'BUCKET', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'BUCKETS', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'POLICY_GAS', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'POLICY_INPUTS', inputs: [], outputs: [{ name: '', type: 'uint32' }], stateMutability: 'view' },
  { type: 'function', name: 'allowed', inputs: [{ name: 'to', type: 'address' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'caps', inputs: [{ name: 'token', type: 'address' }], outputs: [{ name: 'perTxCap', type: 'uint256' }, { name: 'dailyCap', type: 'uint256' }, { name: 'set', type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'circuits', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'clearCaps', inputs: [{ name: 'token', type: 'address' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'operator', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'owner', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'policyCircuit', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'previewInputs', inputs: [{ name: 'token', type: 'address' }, { name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: 'bits', type: 'uint8' }], stateMutability: 'view' },
  { type: 'function', name: 'setAllowed', inputs: [{ name: 'to', type: 'address' }, { name: 'ok', type: 'bool' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'setCaps', inputs: [{ name: 'token', type: 'address' }, { name: 'perTxCap_', type: 'uint256' }, { name: 'dailyCap_', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'setOperator', inputs: [{ name: 'operator_', type: 'address' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'setPolicy', inputs: [{ name: 'circuitId', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'spend', inputs: [{ name: 'token', type: 'address' }, { name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: 'approved', type: 'bool' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'spent24h', inputs: [{ name: 'token', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'windowResetsAt', inputs: [{ name: 'token', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'withdraw', inputs: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'event', name: 'AllowedSet', inputs: [{ name: 'to', type: 'address', indexed: true }, { name: 'ok', type: 'bool', indexed: false }], anonymous: false },
  { type: 'event', name: 'Blocked', inputs: [{ name: 'token', type: 'address', indexed: true }, { name: 'to', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }, { name: 'inputs', type: 'bytes', indexed: false }, { name: 'verdict', type: 'bytes', indexed: false }], anonymous: false },
  { type: 'event', name: 'CapsCleared', inputs: [{ name: 'token', type: 'address', indexed: true }], anonymous: false },
  { type: 'event', name: 'CapsSet', inputs: [{ name: 'token', type: 'address', indexed: true }, { name: 'perTxCap', type: 'uint256', indexed: false }, { name: 'dailyCap', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'OperatorSet', inputs: [{ name: 'operator', type: 'address', indexed: true }], anonymous: false },
  { type: 'event', name: 'PolicySet', inputs: [{ name: 'circuitId', type: 'uint256', indexed: true }], anonymous: false },
  { type: 'event', name: 'Spent', inputs: [{ name: 'token', type: 'address', indexed: true }, { name: 'to', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }, { name: 'inputs', type: 'bytes', indexed: false }], anonymous: false },
  { type: 'event', name: 'Withdrawn', inputs: [{ name: 'token', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'error', name: 'BadPolicy', inputs: [] },
  { type: 'error', name: 'CapTooHigh', inputs: [] },
  { type: 'error', name: 'NotOperator', inputs: [] },
  { type: 'error', name: 'NotOwner', inputs: [] },
  { type: 'error', name: 'ReentrancyGuardReentrantCall', inputs: [] },
  { type: 'error', name: 'SafeERC20FailedOperation', inputs: [{ name: 'token', type: 'address' }] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
] as const;

/** GuardFactory (src/guard/GuardFactory.sol). */
export const guardFactoryAbi = [
  { type: 'constructor', inputs: [{ name: 'circuits_', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'circuits', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'create', inputs: [{ name: 'operator', type: 'address' }, { name: 'policyCircuit', type: 'uint256' }, { name: 'token', type: 'address' }, { name: 'perTxCap', type: 'uint256' }, { name: 'dailyCap', type: 'uint256' }], outputs: [{ name: 'wallet', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'walletsOf', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ name: '', type: 'address[]' }], stateMutability: 'view' },
  { type: 'event', name: 'Created', inputs: [{ name: 'wallet', type: 'address', indexed: true }, { name: 'owner', type: 'address', indexed: true }, { name: 'operator', type: 'address', indexed: true }], anonymous: false },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
] as const;


// Extras (script/DeployExtras.s.sol, not on mainnet yet): ArenaBounty ("Beat the Bot" prize) and the neuron
// royalty tree (RoyaltySplitterFactory + RoyaltySplitter, built on CerebrOracle without changing it). These ABIs
// match out/<Contract>.sol/<Contract>.json exactly (internalType dropped); regenerate after any change to
// src/arena/ArenaBounty.sol or src/royalty.

/** ArenaBounty (src/arena/ArenaBounty.sol): "Beat the Bot" USDT prize for the first eligible NeuralArena human win. */
export const arenaBountyAbi = [
  { type: 'constructor', inputs: [{ name: 'arena_', type: 'address' }, { name: 'usdt_', type: 'address' }, { name: 'firstEligibleGameId_', type: 'uint256' }, { name: 'expiresAt_', type: 'uint64' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'arena', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'canClaim', inputs: [{ name: 'gameId', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'claim', inputs: [{ name: 'gameId', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'closed', inputs: [], outputs: [{ name: '', type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'contributions', inputs: [{ name: 'funder', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'expiresAt', inputs: [], outputs: [{ name: '', type: 'uint64' }], stateMutability: 'view' },
  { type: 'function', name: 'firstEligibleGameId', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'fund', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'paid', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'pot', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'sweep', inputs: [{ name: 'to', type: 'address' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'totalContributed', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'usdt', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'winner', inputs: [], outputs: [{ name: '', type: 'address' }, { name: 'gameId', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'withdraw', inputs: [], outputs: [], stateMutability: 'nonpayable' },
  { type: 'event', name: 'Claimed', inputs: [{ name: 'winner', type: 'address', indexed: true }, { name: 'gameId', type: 'uint256', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'Funded', inputs: [{ name: 'funder', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'Withdrawn', inputs: [{ name: 'funder', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'error', name: 'BadExpiry', inputs: [] },
  { type: 'error', name: 'Closed', inputs: [] },
  { type: 'error', name: 'EmptyPot', inputs: [] },
  { type: 'error', name: 'Expired', inputs: [] },
  { type: 'error', name: 'GameAlreadyStarted', inputs: [{ name: 'firstEligibleGameId', type: 'uint256' }, { name: 'gameCount', type: 'uint256' }] },
  { type: 'error', name: 'IneligibleGame', inputs: [{ name: 'gameId', type: 'uint256' }, { name: 'firstEligibleGameId', type: 'uint256' }] },
  { type: 'error', name: 'NotExpired', inputs: [] },
  { type: 'error', name: 'NotHumanWin', inputs: [{ name: 'gameId', type: 'uint256' }, { name: 'status', type: 'uint8' }] },
  { type: 'error', name: 'NothingToWithdraw', inputs: [] },
  { type: 'error', name: 'ReentrancyGuardReentrantCall', inputs: [] },
  { type: 'error', name: 'SafeERC20FailedOperation', inputs: [{ name: 'token', type: 'address' }] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
  { type: 'error', name: 'ZeroAmount', inputs: [] },
] as const;

/** RoyaltySplitter (src/royalty/RoyaltySplitter.sol): owns a model circuit and shares its oracle earnings with the circuits it REFs. */
export const royaltySplitterAbi = [
  { type: 'constructor', inputs: [{ name: 'oracle_', type: 'address' }, { name: 'circuitId_', type: 'uint256' }, { name: 'manager_', type: 'address' }, { name: 'royaltyBps_', type: 'uint16' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'MAX_ROYALTY_BPS', inputs: [], outputs: [{ name: '', type: 'uint16' }], stateMutability: 'view' },
  { type: 'function', name: 'MAX_UPSTREAM', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'circuitId', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'circuits', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'distribute', inputs: [], outputs: [{ name: 'amount', type: 'uint256' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'manager', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'onERC721Received', inputs: [{ name: '', type: 'address' }, { name: '', type: 'address' }, { name: 'tokenId', type: 'uint256' }, { name: '', type: 'bytes' }], outputs: [{ name: '', type: 'bytes4' }], stateMutability: 'view' },
  { type: 'function', name: 'oracle', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'owed', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'pending', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'preview', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [{ name: 'each', type: 'uint256' }, { name: 'royalties', type: 'uint256' }, { name: 'toManager', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'release', inputs: [{ name: 'account', type: 'address' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'rescueCircuit', inputs: [{ name: 'id', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'royaltyBps', inputs: [], outputs: [{ name: '', type: 'uint16' }], stateMutability: 'view' },
  { type: 'function', name: 'setPrice', inputs: [{ name: 'price', type: 'uint256' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'totalDistributed', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'totalOwed', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'totalRoyalties', inputs: [], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { type: 'function', name: 'upstream', inputs: [], outputs: [{ name: '', type: 'uint256[]' }], stateMutability: 'view' },
  { type: 'function', name: 'usdt', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'withdraw', inputs: [], outputs: [], stateMutability: 'nonpayable' },
  { type: 'function', name: 'withdrawCircuit', inputs: [{ name: 'to', type: 'address' }], outputs: [], stateMutability: 'nonpayable' },
  { type: 'event', name: 'CircuitWithdrawn', inputs: [{ name: 'to', type: 'address', indexed: true }, { name: 'circuitId', type: 'uint256', indexed: true }], anonymous: false },
  { type: 'event', name: 'Distributed', inputs: [{ name: 'amount', type: 'uint256', indexed: false }, { name: 'royalties', type: 'uint256', indexed: false }, { name: 'toManager', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'PriceForwarded', inputs: [{ name: 'price', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'Released', inputs: [{ name: 'account', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'event', name: 'RoyaltyCredited', inputs: [{ name: 'upstreamId', type: 'uint256', indexed: true }, { name: 'owner', type: 'address', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }], anonymous: false },
  { type: 'error', name: 'BadNetlist', inputs: [] },
  { type: 'error', name: 'BpsTooHigh', inputs: [] },
  { type: 'error', name: 'NotManager', inputs: [] },
  { type: 'error', name: 'NothingOwed', inputs: [] },
  { type: 'error', name: 'ReentrancyGuardReentrantCall', inputs: [] },
  { type: 'error', name: 'SafeERC20FailedOperation', inputs: [{ name: 'token', type: 'address' }] },
  { type: 'error', name: 'TooManyUpstream', inputs: [] },
  { type: 'error', name: 'WrongToken', inputs: [] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
] as const;

/** RoyaltySplitterFactory (src/royalty/RoyaltySplitterFactory.sol). */
export const royaltySplitterFactoryAbi = [
  { type: 'constructor', inputs: [{ name: 'oracle_', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'circuits', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'create', inputs: [{ name: 'circuitId', type: 'uint256' }, { name: 'royaltyBps', type: 'uint16' }], outputs: [{ name: 'splitter', type: 'address' }], stateMutability: 'nonpayable' },
  { type: 'function', name: 'isSplitter', inputs: [{ name: 'splitter', type: 'address' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'view' },
  { type: 'function', name: 'oracle', inputs: [], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'function', name: 'splitterOf', inputs: [{ name: 'circuitId', type: 'uint256' }], outputs: [{ name: '', type: 'address' }], stateMutability: 'view' },
  { type: 'event', name: 'Created', inputs: [{ name: 'splitter', type: 'address', indexed: true }, { name: 'circuitId', type: 'uint256', indexed: true }, { name: 'manager', type: 'address', indexed: true }], anonymous: false },
  { type: 'error', name: 'NotCircuitOwner', inputs: [] },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
] as const;
