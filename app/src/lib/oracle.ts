// CerebrOracle (src/oracle/CerebrOracle.sol): pay-per-inference reads, write params, USDT helpers and a
// chunked eth_getLogs scanner for its Asked events. Pure (no React, no import.meta.env). Owned by the
// Models tab (views/ModelsView.tsx); ABIs come from the SDK ('@cerebr/sdk/accelerate').
import type { Abi, Address, Hex, PublicClient } from 'viem'
import { cerebrOracleAbi, erc20Abi, XLAYER_USDT } from '@cerebr/sdk/accelerate'
import { TAPEOUT, type TxParams } from './cerebr.ts'
import { fmt, okb, parseAmount } from './format.ts'

/** USDT on X Layer has 6 decimals. */
export const USDT_DECIMALS = 6
export const fmtUsdt = (v: bigint | undefined, sig = 6) => fmt(v, sig, USDT_DECIMALS)
/** Every digit, for amounts a wallet is charged. */
export const exactUsdt = (v: bigint) => okb(v, USDT_DECIMALS)
export const parseUsdt = (s: string) => parseAmount(s, USDT_DECIMALS)

/**
 * The accelerate contracts on the current network. useNet().contracts gets these optional fields from the
 * integration owner; until then (or when one is not deployed) they read as undefined, never as an error.
 * USDT falls back to X Layer's USDT (the app runs on X Layer only).
 */
export type AccelNet = { oracle?: Address; bounty?: Address; usdt?: Address }
export function accelOf(contracts: unknown): AccelNet {
  const c = (contracts ?? {}) as Partial<Record<'oracle' | 'bounty' | 'usdt', Address>>
  return { oracle: c.oracle || undefined, bounty: c.bounty || undefined, usdt: c.usdt || (XLAYER_USDT as Address) }
}

const oracleAbi = cerebrOracleAbi as Abi
const tokenAbi = erc20Abi as Abi

// ------------------------------------------------------------------ reads

/** A scheduled price increase (CerebrOracle.pendingPriceOf): it applies at `effectiveAt` (unix seconds). */
export type PendingPrice = { price: bigint; effectiveAt: bigint }
export type ModelStats = { price: bigint; calls: bigint; revenue: bigint; pending?: PendingPrice }

/** priceOf + stats + pendingPriceOf for every id, one multicall. Failed reads come back as zeros. */
export async function readModelStats(pc: PublicClient, oracle: Address, ids: bigint[]): Promise<Map<string, ModelStats>> {
  const out = new Map<string, ModelStats>()
  if (!ids.length) return out
  const res = await pc.multicall({
    allowFailure: true,
    multicallAddress: TAPEOUT.multicall3,
    contracts: ids.flatMap((id) => [
      { address: oracle, abi: oracleAbi, functionName: 'priceOf', args: [id] },
      { address: oracle, abi: oracleAbi, functionName: 'stats', args: [id] },
      { address: oracle, abi: oracleAbi, functionName: 'pendingPriceOf', args: [id] },
    ]),
  })
  ids.forEach((id, i) => {
    const p = res[3 * i]
    const s = res[3 * i + 1]
    const q = res[3 * i + 2]
    const [calls, revenue] = s.status === 'success' ? (s.result as readonly [bigint, bigint]) : [0n, 0n]
    const [pp, at] = q.status === 'success' ? (q.result as readonly [bigint, bigint | number]) : [0n, 0n]
    const pending = BigInt(at) > 0n ? { price: pp, effectiveAt: BigInt(at) } : undefined
    out.set(id.toString(), { price: p.status === 'success' ? (p.result as bigint) : 0n, calls: BigInt(calls), revenue, pending })
  })
  return out
}

export type Wallet = { credits: bigint; balance: bigint; allowance: bigint; earnings: bigint; symbol: string }

/** The connected wallet's oracle credits, USDT balance, allowance to `spender` and creator earnings. */
export async function readWallet(pc: PublicClient, oracle: Address | undefined, usdt: Address, user: Address, spender?: Address): Promise<Wallet> {
  const to = spender ?? oracle
  const res = await pc.multicall({
    allowFailure: true,
    multicallAddress: TAPEOUT.multicall3,
    contracts: [
      { address: usdt, abi: tokenAbi, functionName: 'balanceOf', args: [user] },
      { address: usdt, abi: tokenAbi, functionName: 'allowance', args: [user, to ?? user] },
      { address: usdt, abi: tokenAbi, functionName: 'symbol', args: [] },
      ...(oracle
        ? [
            { address: oracle, abi: oracleAbi, functionName: 'credits', args: [user] },
            { address: oracle, abi: oracleAbi, functionName: 'earnings', args: [user] },
          ]
        : []),
    ],
  })
  const big = (i: number) => (res[i]?.status === 'success' ? (res[i].result as bigint) : 0n)
  return {
    balance: big(0),
    allowance: to ? big(1) : 0n,
    symbol: res[2]?.status === 'success' ? String(res[2].result) : 'USDT',
    credits: oracle ? big(3) : 0n,
    earnings: oracle ? big(4) : 0n,
  }
}

/** A fresh allowance read (right before approving, so a stale cached value never decides). */
export async function readAllowance(pc: PublicClient, usdt: Address, owner: Address, spender: Address): Promise<bigint> {
  return (await pc.readContract({ address: usdt, abi: tokenAbi, functionName: 'allowance', args: [owner, spender] })) as bigint
}

/** Free preview: the oracle's askView (a passthrough to eval). */
export async function askView(pc: PublicClient, oracle: Address, id: bigint, inputs: Hex): Promise<Hex> {
  return (await pc.readContract({ address: oracle, abi: oracleAbi, functionName: 'askView', args: [id, inputs] })) as Hex
}

// ------------------------------------------------------------------ writes (TxParams for useTx().send)

export const approveTx = (usdt: Address, spender: Address, amount: bigint): TxParams => ({ address: usdt, abi: tokenAbi, functionName: 'approve', args: [spender, amount] })

/**
 * The approvals to send before spending `amount`: none when the allowance already covers it, else one approve of
 * exactly `amount`. Some USDT deployments revert on a non-zero to non-zero approve, so for any token other than
 * X Layer USDT a non-zero allowance is first reset to 0. X Layer USDT (0x1E4a…D41d) was checked on a local fork on
 * 2026-11-04: approve(5) then approve(7) both succeed, so it needs no reset.
 */
export function approveSteps(usdt: Address, spender: Address, allowance: bigint, amount: bigint): TxParams[] {
  if (allowance >= amount) return []
  const reset = allowance > 0n && usdt.toLowerCase() !== XLAYER_USDT.toLowerCase()
  return reset ? [approveTx(usdt, spender, 0n), approveTx(usdt, spender, amount)] : [approveTx(usdt, spender, amount)]
}
export const depositTx = (oracle: Address, amount: bigint): TxParams => ({ address: oracle, abi: oracleAbi, functionName: 'deposit', args: [amount] })
export const withdrawCreditsTx = (oracle: Address, amount: bigint): TxParams => ({ address: oracle, abi: oracleAbi, functionName: 'withdrawCredits', args: [amount] })
/** ask(id, inputs, maxPrice): pass the price shown to the user, so a raise in front of the call reverts instead of charging more. */
export const askTx = (oracle: Address, id: bigint, inputs: Hex, maxPrice: bigint): TxParams => ({ address: oracle, abi: oracleAbi, functionName: 'ask', args: [id, inputs, maxPrice] })
export const setPriceTx = (oracle: Address, id: bigint, price: bigint): TxParams => ({ address: oracle, abi: oracleAbi, functionName: 'setPrice', args: [id, price] })
export const claimTx = (oracle: Address): TxParams => ({ address: oracle, abi: oracleAbi, functionName: 'claim', args: [] })

// ------------------------------------------------------------------ Asked events

export type Asked = {
  circuitId: bigint
  caller: Address
  creator: Address
  inputs: Hex
  output: Hex
  paid: bigint
  callIndex: bigint
  blockNumber: bigint
  txHash: Hex
}

/** X Layer's public RPC caps eth_getLogs at about 100 blocks (AGENT.md). */
export const LOG_WINDOW = 100n

/**
 * One eth_getLogs over [from, to]; when the RPC refuses (range too large, too many results), the range
 * is split in two and each half retried, down to single blocks.
 */
async function splitLogs<T>(get: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint, depth = 0): Promise<T[]> {
  try {
    return await get(from, to)
  } catch (e) {
    if (to <= from || depth > 16) throw e
    const mid = from + (to - from) / 2n
    const a = await splitLogs(get, from, mid, depth + 1)
    const b = await splitLogs(get, mid + 1n, to, depth + 1)
    return a.concat(b)
  }
}

/**
 * Logs over [from, to]: the whole range in one call first (a local anvil fork has no cap), then
 * LOG_WINDOW-block windows, `concurrency` at a time, each split further on refusal.
 */
export async function scanLogs<T>(get: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint, concurrency = 6): Promise<T[]> {
  if (to < from) return []
  try {
    return await get(from, to)
  } catch {
    /* capped RPC: fall through to windows */
  }
  const windows: [bigint, bigint][] = []
  for (let a = from; a <= to; a += LOG_WINDOW) windows.push([a, a + LOG_WINDOW - 1n > to ? to : a + LOG_WINDOW - 1n])
  const out: T[][] = new Array(windows.length)
  let next = 0
  const worker = async () => {
    while (next < windows.length) {
      const i = next++
      out[i] = await splitLogs(get, windows[i][0], windows[i][1])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, windows.length) }, worker))
  return out.flat()
}

/** Asked events of the last `lookback` blocks, optionally filtered by circuit id and / or creator. Oldest first. */
export async function readAsked(
  pc: PublicClient,
  oracle: Address,
  opts: { circuitId?: bigint; creator?: Address; lookback: bigint; latest?: bigint },
): Promise<{ events: Asked[]; from: bigint; to: bigint }> {
  const to = opts.latest ?? (await pc.getBlockNumber())
  const from = to > opts.lookback ? to - opts.lookback + 1n : 0n
  const args: Record<string, unknown> = {}
  if (opts.circuitId !== undefined) args.circuitId = opts.circuitId
  if (opts.creator) args.creator = opts.creator
  const get = async (a: bigint, b: bigint) => {
    const logs = await pc.getContractEvents({ address: oracle, abi: oracleAbi, eventName: 'Asked', args, fromBlock: a, toBlock: b, strict: true } as Parameters<PublicClient['getContractEvents']>[0])
    return (logs as unknown as { args: Record<string, unknown>; blockNumber: bigint; transactionHash: Hex }[]).map(
      (l): Asked => ({
        circuitId: l.args.circuitId as bigint,
        caller: l.args.caller as Address,
        creator: l.args.creator as Address,
        inputs: l.args.inputs as Hex,
        output: l.args.output as Hex,
        paid: l.args.paid as bigint,
        callIndex: BigInt(l.args.callIndex as bigint | number),
        blockNumber: l.blockNumber,
        txHash: l.transactionHash,
      }),
    )
  }
  const events = await scanLogs(get, from, to)
  events.sort((x, y) => (x.blockNumber === y.blockNumber ? 0 : x.blockNumber < y.blockNumber ? -1 : 1))
  return { events, from, to }
}

/**
 * Timestamps for block numbers in [from, to], linearly interpolated from the two ends (two RPC calls
 * instead of one per block). Good enough to bucket calls per day.
 */
export async function blockClock(pc: PublicClient, from: bigint, to: bigint): Promise<(b: bigint) => number> {
  const [a, b] = await Promise.all([pc.getBlock({ blockNumber: from }), pc.getBlock({ blockNumber: to })])
  const ta = Number(a.timestamp)
  const tb = Number(b.timestamp)
  const span = Number(to - from) || 1
  return (n: bigint) => ta + ((tb - ta) * Number(n - from)) / span
}
