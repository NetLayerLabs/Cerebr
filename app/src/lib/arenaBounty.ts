// ArenaBounty (src/arena/ArenaBounty.sol): the "Beat the Bot" prize. Anyone adds USDT to one pot; the first
// game won by a human against the NeuralArena bot, started at or after firstEligibleGameId, takes the whole pot
// (claim(gameId) pays gameState(gameId).player, whoever sends it). One winner, then the contract is closed.
// If nobody wins before expiresAt, each funder withdraws exactly what it put in. No admin keys.
// Pure (no React, no import.meta.env). Owned by the Arena tab (components/arena/BountyPanel.tsx).
import type { Abi, Address, Hex, PublicClient } from 'viem'
import { TAPEOUT, type TxParams } from './cerebr.ts'
import { STATUS, type GameRow } from './arena.ts'
import { scanLogs } from './oracle.ts'
import { arenaBountyAbi } from '@cerebr/sdk/accelerate'

/** ArenaBounty's ABI, generated from out/ (sdk/src/accelerate). Re-exported so the Arena tab has one import. */
export { arenaBountyAbi }

const abi = arenaBountyAbi as Abi


export type BountyState = {
  /** The prize a winner would get now (0 once claimed). */
  pot: bigint
  /** What the winner was paid (0 while unclaimed). */
  paid: bigint
  closed: boolean
  winner?: { player: Address; gameId: bigint }
  /** Games with an id at or above this one count (0 when the read failed: then nothing is shown as eligible). */
  firstEligible: bigint
  /** Unix seconds after which unclaimed funds can be withdrawn by their funders (0 when unknown). */
  expiresAt: bigint
  /** The connected wallet's own contribution (0 without a wallet or when the read failed). */
  mine: bigint
}

const ZERO = '0x0000000000000000000000000000000000000000'

/** Every view of the bounty in one multicall. Reads that fail come back as zero values, never as an error. */
export async function readBountyState(pc: PublicClient, bounty: Address, me?: Address): Promise<BountyState> {
  const calls = [
    { address: bounty, abi, functionName: 'pot' },
    { address: bounty, abi, functionName: 'closed' },
    { address: bounty, abi, functionName: 'winner' },
    { address: bounty, abi, functionName: 'firstEligibleGameId' },
    { address: bounty, abi, functionName: 'expiresAt' },
    { address: bounty, abi, functionName: 'paid' },
    ...(me ? [{ address: bounty, abi, functionName: 'contributions', args: [me] }] : []),
  ]
  const r = await pc.multicall({ allowFailure: true, multicallAddress: TAPEOUT.multicall3, contracts: calls })
  if (r[0].status !== 'success') throw r[0].error
  const ok = <T,>(i: number, fb: T): T => (r[i]?.status === 'success' ? (r[i].result as T) : fb)
  const w = ok<readonly [Address, bigint] | undefined>(2, undefined)
  return {
    pot: ok<bigint>(0, 0n),
    paid: ok<bigint>(5, 0n),
    closed: ok<boolean>(1, false),
    winner: w && w[0] !== ZERO ? { player: w[0], gameId: w[1] } : undefined,
    firstEligible: ok<bigint>(3, 0n),
    expiresAt: BigInt(ok<bigint | number>(4, 0n)),
    mine: me ? ok<bigint>(6, 0n) : 0n,
  }
}

/** A game counts for the prize when a human won it and it started at or after firstEligibleGameId. */
export const isEligible = (row: Pick<GameRow, 'id' | 'status'>, firstEligible: bigint) =>
  firstEligible > 0n && row.id >= firstEligible && row.status === STATUS.HumanWon

export type Funding = { funder: Address; amount: bigint; block: bigint; tx: Hex }

/** How far back the funders list looks (X Layer's public RPC caps eth_getLogs at 100 blocks a call). */
export const FUNDERS_LOOKBACK = 20_000n

/** Funded events of the last `lookback` blocks, summed per funder, largest first. */
export async function readFunders(pc: PublicClient, bounty: Address, lookback = FUNDERS_LOOKBACK): Promise<{ funders: { funder: Address; total: bigint; last: Hex }[]; from: bigint }> {
  const to = await pc.getBlockNumber()
  const from = to > lookback ? to - lookback + 1n : 0n
  const get = async (a: bigint, b: bigint): Promise<Funding[]> => {
    const logs = await pc.getContractEvents({ address: bounty, abi: arenaBountyAbi, eventName: 'Funded', fromBlock: a, toBlock: b, strict: true })
    return logs.map((l) => ({ funder: l.args.funder as Address, amount: l.args.amount as bigint, block: l.blockNumber, tx: l.transactionHash }))
  }
  const events = await scanLogs(get, from, to)
  const by = new Map<string, { funder: Address; total: bigint; last: Hex }>()
  for (const e of events) {
    const k = e.funder.toLowerCase()
    const cur = by.get(k)
    by.set(k, { funder: e.funder, total: (cur?.total ?? 0n) + e.amount, last: e.tx })
  }
  return { funders: [...by.values()].sort((a, b) => (a.total === b.total ? 0 : a.total > b.total ? -1 : 1)), from }
}

// ------------------------------------------------------------------ writes (TxParams for useTx().send)

export const fundTx = (bounty: Address, amount: bigint): TxParams => ({ address: bounty, abi, functionName: 'fund', args: [amount] })
export const claimTx = (bounty: Address, gameId: bigint): TxParams => ({ address: bounty, abi, functionName: 'claim', args: [gameId] })
export const withdrawTx = (bounty: Address): TxParams => ({ address: bounty, abi, functionName: 'withdraw', args: [] })

/** The share-on-X intent URL. */
export const shareOnX = (text: string, url: string) => `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
