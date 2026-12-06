// Wallet guardrail helpers (components/tools/GuardPanel.tsx): typed reads for GuardFactory /
// GuardedWallet (src/guard/*.sol), the policy-input encoding, a local "would this spend pass?"
// check against the policy circuit (read-only eval), and a chunked eth_getLogs scanner for the
// wallet's Spent / Blocked history (X Layer's public RPC caps eth_getLogs at ~100 blocks).
// Pure apart from useGuardI18n: no import.meta.env, ABIs from '@cerebr/sdk/accelerate'.
import { useCallback } from 'react'
import { getAbiItem, isAddress, zeroAddress, type Abi, type AbiEvent, type Address, type Hex, type Log, type PublicClient } from 'viem'
import { circuitsAbi, packBits, unpackBits, bitsOfInt, type Bit } from '@cerebr/sdk/tapeout'
import { XLAYER_USDT, erc20Abi, guardFactoryAbi, guardedWalletAbi } from '@cerebr/sdk/accelerate'
import { TAPEOUT, type TxParams } from './cerebr.ts'
import { useI18n, type Key, type Params } from '../i18n/index.tsx'
import { en as guardEn } from '../i18n/ns/guard.en.ts'
import { zh as guardZh } from '../i18n/ns/guard.zh.ts'

// ---------------------------------------------------------------- i18n

export type GuardKey = keyof typeof guardEn
const fill = (s: string, p?: Params) => (p ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in p ? String(p[k]) : m)) : s)

/**
 * t() for the 'guard' namespace, typed on guard.* keys. Reads the namespace files directly, so the
 * panels render correctly whether or not dict.ts has registered the namespace yet.
 */
export function useGuardI18n() {
  const { lang, t: base } = useI18n()
  const t = useCallback(
    (k: GuardKey, p?: Params) => {
      const s = (lang === 'zh' ? guardZh[k] : undefined) ?? guardEn[k]
      return s !== undefined ? fill(s, p) : base(k as unknown as Key, p)
    },
    [lang, base],
  )
  return { t, lang }
}

// ---------------------------------------------------------------- addresses

/**
 * The accelerate contracts as optional fields of useNet().contracts (the integration owner adds them
 * to ContractsConfig). Read loosely so this file compiles before and after that change.
 */
export type AccelContracts = {
  oracle?: Address
  bounty?: Address
  subscriptions?: Address
  launcher?: Address
  guardFactory?: Address
  usdt?: Address
  signalPlanId?: bigint
  keeperPlanId?: bigint
  /** Optional: a deployed 3-input AND policy circuit (REF-only on catalog #1) to prefill. */
  guardPolicy?: bigint
}

export function accel(contracts: unknown): AccelContracts {
  const c = (contracts ?? {}) as Record<string, unknown>
  const a = (k: string) => (typeof c[k] === 'string' && isAddress(c[k] as string) ? (c[k] as Address) : undefined)
  const n = (k: string) => (typeof c[k] === 'bigint' ? (c[k] as bigint) : typeof c[k] === 'number' ? BigInt(c[k] as number) : undefined)
  return {
    oracle: a('oracle'),
    bounty: a('bounty'),
    subscriptions: a('subscriptions'),
    launcher: a('launcher'),
    guardFactory: a('guardFactory'),
    usdt: a('usdt') ?? (contracts ? (XLAYER_USDT as Address) : undefined),
    signalPlanId: n('signalPlanId'),
    keeperPlanId: n('keeperPlanId'),
    guardPolicy: n('guardPolicy'),
  }
}

export const USDT_DECIMALS = 6
export const ZERO: Address = '0x0000000000000000000000000000000000000000'

export const sameAddr = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

// ---------------------------------------------------------------- policy

/** The three policy pins, LSB first (GuardedWallet's encoding). */
export const GUARD_PINS = ['allowlisted', 'underPerTx', 'underDaily'] as const
export type GuardPin = (typeof GUARD_PINS)[number]
export type GuardBits = Record<GuardPin, boolean>

/** bit0 = recipient allowlisted, bit1 = amount <= the token's perTxCap, bit2 = spent24h + amount <= the token's dailyCap. */
export const guardInputs = (b: GuardBits) => (b.allowlisted ? 1 : 0) | (b.underPerTx ? 2 : 0) | (b.underDaily ? 4 : 0)

export type PolicyCheck = {
  nIn: number
  nOut: number
  nState: number
  gateCount: number
  /** Output bit0 for inputs 0..7 (only when the circuit is a valid 3-in policy). */
  table?: Bit[]
  /** The policy approves exactly when all three pins are set (a 3-input AND). */
  isAnd?: boolean
  /** Usable as a GuardedWallet policy: 3 inputs, >= 1 output, no latches. */
  ok: boolean
}

/** circuitInfo + (when it fits) the full 8-row truth table of output bit0, one multicall. Read only. */
export async function checkPolicy(pc: PublicClient, circuits: Address, id: bigint): Promise<PolicyCheck> {
  const [nIn, nOut, nState, gateCount] = (await pc.readContract({ address: circuits, abi: circuitsAbi, functionName: 'circuitInfo', args: [id] })) as readonly [number, number, number, number]
  const ok = nIn === 3 && nOut >= 1 && nState === 0
  if (!ok) return { nIn, nOut, nState, gateCount, ok }
  const res = await pc.multicall({
    allowFailure: false,
    multicallAddress: TAPEOUT.multicall3,
    contracts: Array.from({ length: 8 }, (_, r) => ({ address: circuits, abi: circuitsAbi, functionName: 'eval', args: [id, packBits(bitsOfInt(r, 3))] }) as const),
  })
  const table = res.map((o) => unpackBits(o as Hex, 1)[0])
  const isAnd = table.every((v, r) => v === (r === 7 ? 1 : 0))
  return { nIn, nOut, nState, gateCount, table, isAnd, ok }
}

/** eval(policy, inputs) output bit0, read only. */
export async function evalPolicy(pc: PublicClient, circuits: Address, id: bigint, inputs: number): Promise<{ verdict: Hex; approved: boolean }> {
  const verdict = (await pc.readContract({ address: circuits, abi: circuitsAbi, functionName: 'eval', args: [id, packBits(bitsOfInt(inputs, 3))] })) as Hex
  return { verdict, approved: unpackBits(verdict, 1)[0] === 1 }
}

// ---------------------------------------------------------------- wallet state

const W = guardedWalletAbi as Abi

export type WalletState = {
  address: Address
  owner: Address
  operator: Address
  policyCircuit: bigint
}

export async function readWallet(pc: PublicClient, wallet: Address): Promise<WalletState> {
  const fns = ['owner', 'operator', 'policyCircuit'] as const
  const r = await pc.multicall({
    allowFailure: false,
    multicallAddress: TAPEOUT.multicall3,
    contracts: fns.map((functionName) => ({ address: wallet, abi: W, functionName })),
  })
  return { address: wallet, owner: r[0] as Address, operator: r[1] as Address, policyCircuit: r[2] as bigint }
}

/**
 * One token as the wallet sees it: symbol / decimals, the wallet's balance, the token's caps (capsSet false =
 * the token is blocked), the rolling 24-hour spend and when the oldest spend in the window drops out (0 = none).
 */
export type TokenState = {
  token: Address
  symbol: string
  decimals: number
  balance: bigint
  perTxCap: bigint
  dailyCap: bigint
  capsSet: boolean
  spent24h: bigint
  resetsAt: bigint
}

export async function readToken(pc: PublicClient, wallet: Address, token: Address): Promise<TokenState> {
  const E = erc20Abi as Abi
  const r = await pc.multicall({
    allowFailure: true,
    multicallAddress: TAPEOUT.multicall3,
    contracts: [
      { address: token, abi: E, functionName: 'symbol' },
      { address: token, abi: E, functionName: 'decimals' },
      { address: token, abi: E, functionName: 'balanceOf', args: [wallet] },
      { address: wallet, abi: W, functionName: 'caps', args: [token] },
      { address: wallet, abi: W, functionName: 'spent24h', args: [token] },
      { address: wallet, abi: W, functionName: 'windowResetsAt', args: [token] },
    ],
  })
  const v = <T,>(i: number, d: T): T => (r[i].status === 'success' ? (r[i].result as T) : d)
  const [perTxCap, dailyCap, capsSet] = v<readonly [bigint, bigint, boolean]>(3, [0n, 0n, false])
  return { token, symbol: v(0, '?'), decimals: Number(v(1, USDT_DECIMALS)), balance: v(2, 0n), perTxCap, dailyCap, capsSet, spent24h: v(4, 0n), resetsAt: v(5, 0n) }
}

export const isAllowed = (pc: PublicClient, wallet: Address, to: Address) => pc.readContract({ address: wallet, abi: W, functionName: 'allowed', args: [to] }) as Promise<boolean>

export const walletsOf = (pc: PublicClient, factory: Address, owner: Address) =>
  pc.readContract({ address: factory, abi: guardFactoryAbi as Abi, functionName: 'walletsOf', args: [owner] }) as Promise<readonly Address[]>

export type SpendCheck = { bits: GuardBits; inputs: number; verdict?: Hex; approved?: boolean; spent24h: bigint; capsSet: boolean }

/**
 * What GuardedWallet.spend would feed the policy right now (the wallet's own previewInputs), and the policy's
 * answer (eval, read only). Nothing is sent. The daily cap is a rolling 24-hour window, and a token without caps
 * is always blocked whatever the policy says.
 */
export async function simulateSpend(pc: PublicClient, circuits: Address, w: WalletState, token: Address, to: Address, amount: bigint): Promise<SpendCheck> {
  const [inputs, spent24h, caps] = await Promise.all([
    pc.readContract({ address: w.address, abi: W, functionName: 'previewInputs', args: [token, to, amount] }) as Promise<number>,
    pc.readContract({ address: w.address, abi: W, functionName: 'spent24h', args: [token] }) as Promise<bigint>,
    pc.readContract({ address: w.address, abi: W, functionName: 'caps', args: [token] }) as Promise<readonly [bigint, bigint, boolean]>,
  ])
  const n = Number(inputs)
  const bits: GuardBits = { allowlisted: (n & 1) === 1, underPerTx: (n & 2) === 2, underDaily: (n & 4) === 4 }
  const capsSet = caps[2]
  try {
    const { verdict, approved } = await evalPolicy(pc, circuits, w.policyCircuit, n)
    return { bits, inputs: n, verdict, approved: approved && capsSet && to.toLowerCase() !== zeroAddress, spent24h, capsSet }
  } catch {
    return { bits, inputs: n, spent24h, capsSet }
  }
}

// ---------------------------------------------------------------- writes (useTx params)

export const createWalletTx = (factory: Address, operator: Address, policy: bigint, token: Address, perTx: bigint, daily: bigint): TxParams => ({
  address: factory,
  abi: guardFactoryAbi as Abi,
  functionName: 'create',
  args: [operator, policy, token, perTx, daily],
})
export const setAllowedTx = (wallet: Address, to: Address, ok: boolean): TxParams => ({ address: wallet, abi: W, functionName: 'setAllowed', args: [to, ok] })
export const setCapsTx = (wallet: Address, token: Address, perTx: bigint, daily: bigint): TxParams => ({ address: wallet, abi: W, functionName: 'setCaps', args: [token, perTx, daily] })
export const clearCapsTx = (wallet: Address, token: Address): TxParams => ({ address: wallet, abi: W, functionName: 'clearCaps', args: [token] })
export const setPolicyTx = (wallet: Address, id: bigint): TxParams => ({ address: wallet, abi: W, functionName: 'setPolicy', args: [id] })
export const setOperatorTx = (wallet: Address, op: Address): TxParams => ({ address: wallet, abi: W, functionName: 'setOperator', args: [op] })
export const withdrawTx = (wallet: Address, token: Address, amount: bigint): TxParams => ({ address: wallet, abi: W, functionName: 'withdraw', args: [token, amount] })
export const spendTx = (wallet: Address, token: Address, to: Address, amount: bigint): TxParams => ({ address: wallet, abi: W, functionName: 'spend', args: [token, to, amount] })
export const transferTx = (token: Address, to: Address, amount: bigint): TxParams => ({ address: token, abi: erc20Abi as Abi, functionName: 'transfer', args: [to, amount] })

// ---------------------------------------------------------------- logs

/** X Layer's public RPC rejects eth_getLogs over more than ~100 blocks. */
export const LOG_SPAN = 100n

/** Inclusive [from, to] split into windows of at most `span` blocks, newest first. */
export function splitRange(from: bigint, to: bigint, span = LOG_SPAN): [bigint, bigint][] {
  const out: [bigint, bigint][] = []
  if (to < from || span <= 0n) return out
  for (let hi = to; hi >= from; hi -= span) {
    const lo = hi - span + 1n > from ? hi - span + 1n : from
    out.push([lo, hi])
    if (lo === from) break
  }
  return out
}

/** getLogs over [from, to] in LOG_SPAN windows, `parallel` at a time; newest first. */
export async function getLogsChunked(
  pc: PublicClient,
  p: { address: Address; events: readonly AbiEvent[]; fromBlock: bigint; toBlock: bigint; span?: bigint; parallel?: number },
): Promise<Log[]> {
  const windows = splitRange(p.fromBlock, p.toBlock, p.span)
  const par = p.parallel ?? 5
  const out: Log[] = []
  for (let i = 0; i < windows.length; i += par) {
    const batch = await Promise.all(windows.slice(i, i + par).map(([fromBlock, toBlock]) => pc.getLogs({ address: p.address, events: p.events, fromBlock, toBlock })))
    for (const logs of batch) out.push(...(logs as Log[]))
  }
  return out.sort((a, b) => Number((b.blockNumber ?? 0n) - (a.blockNumber ?? 0n)) || (b.logIndex ?? 0) - (a.logIndex ?? 0))
}

export type GuardEvent = {
  kind: 'spent' | 'blocked'
  token: Address
  to: Address
  amount: bigint
  inputs: Hex
  verdict?: Hex
  blockNumber: bigint
  tx: Hex
}

/** The two events, looked up lazily (the ABI module is filled in by the contracts owner). */
const guardEvents = () => ['Spent', 'Blocked'].map((name) => getAbiItem({ abi: W, name }) as AbiEvent).filter(Boolean)

/** Spent / Blocked events of a guarded wallet over [from, to], newest first. */
export async function readHistory(pc: PublicClient, wallet: Address, fromBlock: bigint, toBlock: bigint): Promise<GuardEvent[]> {
  const logs = await getLogsChunked(pc, { address: wallet, events: guardEvents(), fromBlock, toBlock })
  return logs.map((l) => {
    const x = l as Log & { eventName?: string; args?: Record<string, unknown> }
    const a = x.args ?? {}
    return {
      kind: x.eventName === 'Blocked' ? 'blocked' : 'spent',
      token: a.token as Address,
      to: a.to as Address,
      amount: (a.amount as bigint) ?? 0n,
      inputs: (a.inputs as Hex) ?? '0x',
      verdict: a.verdict as Hex | undefined,
      blockNumber: x.blockNumber ?? 0n,
      tx: (x.transactionHash ?? '0x') as Hex,
    }
  })
}

/** The bits of an inputs byte as [allowlisted, underPerTx, underDaily]. */
export const bitsOfInputs = (inputs: Hex) => unpackBits(inputs, 3)
