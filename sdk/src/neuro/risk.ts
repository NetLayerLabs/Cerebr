// Token risk scorer: six boolean onchain features feed one threshold neuron that answers
// "safe" (1) when at least 4 of the 6 hold, "risky" (0) otherwise. The neuron compiles to NAND like
// every other catalog circuit, so the verdict can be taped out and evaluated onchain with eval().
//
// deriveRiskFeatures() reads what it can with plain view calls (owner(), totalSupply(), balanceOf(),
// bytecode, the EIP-1967 slot). Anything it cannot establish is reported in `unknown` and never
// guessed; riskInputs() treats a missing feature as 0 (the conservative side).
//
// Runtime viem-free: the client is only used through its readContract / getBytecode / getStorageAt /
// getBlock methods, and the ABI fragments are plain JSON.

import type { Address, PublicClient } from 'viem';
import { thresholdNeuronCircuit, type NeuralCircuit } from './library.ts';

/** Input pins in eval() bit order (bit i of the 1-byte input, LSB-first). */
export const RISK_PINS = [
  { key: 'ownerRenounced', label: 'Owner renounced', description: 'owner() returns the zero address (or a dead address): nobody can change the contract settings.' },
  { key: 'notMintable', label: 'Fixed supply', description: 'No owner-only mint is detectable in the bytecode, and the token is not an upgradeable proxy.' },
  { key: 'lowConcentration', label: 'Low concentration', description: 'The largest known holder (owner, deployer or listed wallets, excluding the pool and burn addresses) holds less than 20% of supply.' },
  { key: 'liquidityOk', label: 'Liquidity', description: 'The trading pool holds a meaningful share of supply (default 5%), or reported liquidity meets the USD minimum.' },
  { key: 'ageOk', label: 'Age 7 days+', description: 'The token contract has existed for at least 7 days.' },
  { key: 'sourceVerified', label: 'Source verified', description: 'The contract source is verified on the block explorer.' },
] as const;

export type RiskPinKey = (typeof RISK_PINS)[number]['key'];

/** Safe when at least this many of the six features hold. */
export const RISK_THETA = 4;

/** Concentration limit: a single known holder at or above this share of supply is a red flag. */
export const RISK_MAX_HOLDER_BPS = 2000n;
/** Default minimum share of supply in the pool for liquidityOk (when no USD figure is given). */
export const RISK_MIN_POOL_BPS = 500n;
export const RISK_MIN_LIQUIDITY_USD = 10_000;
export const RISK_MIN_AGE_SECONDS = 7 * 24 * 3600;

export const riskScorerCircuit: NeuralCircuit = thresholdNeuronCircuit([1, 1, 1, 1, 1, 1], RISK_THETA, {
  id: 'risk-scorer',
  name: 'Token Risk Scorer',
  description: 'Six excitatory synapses (owner renounced, fixed supply, low concentration, liquidity, age, verified source), threshold 4: y = 1 means safe.',
  story: 'A due-diligence checklist that fits in a handful of NAND gates: four green lights out of six, or the neuron stays dark.',
  inputs: RISK_PINS.map((p) => p.key),
});

/** The eval() input value: bit i = RISK_PINS[i]. Missing features count as 0. */
export function riskInputs(f: Partial<Record<RiskPinKey, boolean>>): number {
  let x = 0;
  RISK_PINS.forEach((p, i) => {
    if (f[p.key] === true) x |= 1 << i;
  });
  return x;
}

/** Reference verdict for an input value (the neuron's answer on those input bits). */
export function riskVerdict(bits: number): 'safe' | 'risky' {
  let n = 0;
  for (let i = 0; i < RISK_PINS.length; i++) n += (bits >> i) & 1;
  return n >= RISK_THETA ? 'safe' : 'risky';
}

/** The pins as named booleans. */
export function explainRisk(bits: number): Record<RiskPinKey, boolean> {
  const out = {} as Record<RiskPinKey, boolean>;
  RISK_PINS.forEach((p, i) => { out[p.key] = ((bits >> i) & 1) === 1; });
  return out;
}

// ------------------------------------------------------------------ onchain feature derivation

const ownerAbi = [{ type: 'function', name: 'owner', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address' }] }] as const;
const getOwnerAbi = [{ type: 'function', name: 'getOwner', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address' }] }] as const;
const supplyAbi = [{ type: 'function', name: 'totalSupply', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] }] as const;
const balanceAbi = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] }] as const;

/** Mint-like selectors: mint(address,uint256), mint(uint256), mintTo(address,uint256), _mint is internal (not visible). */
export const MINT_SELECTORS = ['40c10f19', 'a0712d68', '449a52f8'] as const;

/** keccak256("eip1967.proxy.implementation") - 1 */
const EIP1967_IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const ZERO: Address = '0x0000000000000000000000000000000000000000';
const DEAD_ADDRESSES = new Set([ZERO, '0x000000000000000000000000000000000000dead']);

export interface RiskOptions {
  /** Wallets whose balances count toward concentration (e.g. top holders from an indexer). */
  holders?: Address[];
  /** Deployer address, if known (its balance counts toward concentration). */
  deployer?: Address;
  /** The token's main DEX pool: excluded from concentration, its balance drives liquidityOk. */
  pair?: Address;
  /** Pool liquidity in USD from an external source; overrides the pool-share rule when given. */
  liquidityUsd?: number;
  minLiquidityUsd?: number;
  /** Minimum share of supply in the pool, in basis points (default 500 = 5%). */
  minPoolBps?: bigint;
  /** Creation time (unix seconds) if known. */
  createdAt?: number;
  /** Creation block if known; its timestamp is read from the chain. */
  creationBlock?: bigint;
  /** Now (unix seconds); default: the latest block timestamp. */
  now?: number;
  /** Explorer verification status, if the caller looked it up. */
  sourceVerified?: boolean;
}

export interface RiskFeatures {
  features: Partial<Record<RiskPinKey, boolean>>;
  unknown: RiskPinKey[];
  notes: string[];
}

type Reader = Pick<PublicClient, 'readContract' | 'getBytecode' | 'getStorageAt' | 'getBlock'>;

async function tryRead<T>(f: () => Promise<T>): Promise<T | undefined> {
  try {
    return await f();
  } catch {
    return undefined;
  }
}

/** PUSH4 operands in runtime bytecode (where Solidity dispatchers keep function selectors). */
export function push4Selectors(code: string): Set<string> {
  const hex = code.replace(/^0x/, '').toLowerCase();
  const out = new Set<string>();
  for (let i = 0; i < hex.length; i += 2) {
    const op = parseInt(hex.slice(i, i + 2), 16);
    if (op === 0x63) out.add(hex.slice(i + 2, i + 10));
    if (op >= 0x60 && op <= 0x7f) i += (op - 0x5f) * 2; // skip PUSH data
  }
  return out;
}

/**
 * Best-effort onchain features for an ERC-20. Every feature it cannot establish from view calls (or
 * from facts passed in `opts`) is listed in `unknown` and left out of `features`.
 */
export async function deriveRiskFeatures(client: PublicClient | Reader, token: Address, opts: RiskOptions = {}): Promise<RiskFeatures> {
  const c = client as Reader;
  const features: Partial<Record<RiskPinKey, boolean>> = {};
  const notes: string[] = [];

  const code = await tryRead(() => c.getBytecode({ address: token }));
  if (!code || code === '0x') {
    notes.push('No contract code at this address.');
    return { features, unknown: RISK_PINS.map((p) => p.key), notes };
  }

  // ownerRenounced
  let owner = await tryRead(() => c.readContract({ address: token, abi: ownerAbi, functionName: 'owner' }));
  owner ??= await tryRead(() => c.readContract({ address: token, abi: getOwnerAbi, functionName: 'getOwner' }));
  if (owner !== undefined) {
    features.ownerRenounced = DEAD_ADDRESSES.has(owner.toLowerCase());
    notes.push(features.ownerRenounced ? 'owner() is the zero or dead address.' : `owner() is ${owner}.`);
  } else {
    notes.push('No owner() or getOwner(): ownership model unknown.');
  }

  // notMintable
  const implSlot = await tryRead(() => c.getStorageAt({ address: token, slot: EIP1967_IMPL_SLOT }));
  const isProxy = !!implSlot && BigInt(implSlot) !== 0n;
  const selectors = push4Selectors(code);
  const hasMint = MINT_SELECTORS.some((s) => selectors.has(s));
  if (isProxy) {
    notes.push('EIP-1967 proxy: the implementation can change, so supply is not provably fixed.');
    features.notMintable = false;
  } else if (!hasMint) {
    features.notMintable = true;
    notes.push('No public mint selector in the bytecode.');
  } else if (features.ownerRenounced === false) {
    features.notMintable = false;
    notes.push('A mint function exists and the owner is active.');
  } else {
    notes.push('A mint function exists; who may call it could not be determined.');
  }

  // lowConcentration and liquidityOk
  const supply = await tryRead(() => c.readContract({ address: token, abi: supplyAbi, functionName: 'totalSupply' }));
  const balance = (a: Address) => tryRead(() => c.readContract({ address: token, abi: balanceAbi, functionName: 'balanceOf', args: [a] }));
  if (supply === undefined || supply === 0n) {
    notes.push('totalSupply() unavailable or zero.');
  } else {
    const pair = opts.pair?.toLowerCase();
    const candidates = [...new Set([owner, opts.deployer, ...(opts.holders ?? [])]
      .filter((a): a is Address => !!a)
      .map((a) => a.toLowerCase() as Address))]
      .filter((a) => !DEAD_ADDRESSES.has(a) && a !== pair);
    let largest = -1n;
    let largestAt: Address | undefined;
    for (const a of candidates) {
      const b = await balance(a);
      if (b === undefined) continue;
      if (b > largest) { largest = b; largestAt = a; }
    }
    if (largest >= 0n) {
      const bps = (largest * 10_000n) / supply;
      features.lowConcentration = bps < RISK_MAX_HOLDER_BPS;
      notes.push(`Largest known holder ${largestAt} holds ${Number(bps) / 100}% of supply (${candidates.length} checked).`);
    } else {
      notes.push('No holder to check: pass holders or deployer for concentration.');
    }

    if (opts.liquidityUsd !== undefined) {
      const min = opts.minLiquidityUsd ?? RISK_MIN_LIQUIDITY_USD;
      features.liquidityOk = opts.liquidityUsd >= min;
      notes.push(`Reported liquidity $${opts.liquidityUsd} (minimum $${min}).`);
    } else if (opts.pair) {
      const b = await balance(opts.pair);
      if (b !== undefined) {
        const bps = (b * 10_000n) / supply;
        const min = opts.minPoolBps ?? RISK_MIN_POOL_BPS;
        features.liquidityOk = bps >= min;
        notes.push(`Pool holds ${Number(bps) / 100}% of supply (minimum ${Number(min) / 100}%).`);
      }
    }
  }
  if (features.liquidityOk === undefined && opts.liquidityUsd === undefined && !opts.pair) notes.push('No pool given: liquidity unknown.');

  // ageOk
  let created = opts.createdAt;
  if (created === undefined && opts.creationBlock !== undefined) {
    const blk = await tryRead(() => c.getBlock({ blockNumber: opts.creationBlock! }));
    if (blk) created = Number(blk.timestamp);
  }
  if (created !== undefined) {
    let now = opts.now;
    if (now === undefined) {
      const latest = await tryRead(() => c.getBlock());
      if (latest) now = Number(latest.timestamp);
    }
    if (now !== undefined) {
      const age = now - created;
      features.ageOk = age >= RISK_MIN_AGE_SECONDS;
      notes.push(`Age ${(age / 86400).toFixed(1)} days.`);
    }
  } else {
    notes.push('Creation time unknown: pass createdAt or creationBlock.');
  }

  // sourceVerified (explorer data; never inferred from chain state)
  if (opts.sourceVerified !== undefined) features.sourceVerified = opts.sourceVerified;
  else notes.push('Source verification not checked: pass sourceVerified from the explorer.');

  const unknown = RISK_PINS.map((p) => p.key).filter((k) => features[k] === undefined);
  return { features, unknown, notes };
}
