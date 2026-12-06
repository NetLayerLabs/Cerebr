// Neuron royalty tree (src/royalty/RoyaltySplitter.sol + RoyaltySplitterFactory.sol): a model owner moves the
// circuit NFT into its own RoyaltySplitter, CerebrOracle then pays creator earnings to the splitter, and the
// splitter shares royaltyBps of every amount it claims equally among the circuits the model REFs (upstream).
// Pure (no React, no import.meta.env). Owned by the Models tab (components/models/RoyaltyPanel.tsx).
import { zeroAddress, type Abi, type Address, type PublicClient } from 'viem'
import { royaltySplitterAbi, royaltySplitterFactoryAbi } from '@cerebr/sdk/accelerate'
import { circuitsAbi, scanNetlist } from '@cerebr/sdk/tapeout'
import { TAPEOUT, type ChainCircuit, type TxParams } from './cerebr.ts'

/** The most a splitter can share upstream (RoyaltySplitterFactory.create rejects more). */
export const MAX_ROYALTY_BPS = 5000
/** The most distinct upstream circuits a splitter accepts (RoyaltySplitter.MAX_UPSTREAM). */
export const MAX_UPSTREAM = 32
export const BPS = 10_000

// Generated from out/ (sdk/src/accelerate).
export const splitterAbi = royaltySplitterAbi as Abi
export const factoryAbi = royaltySplitterFactoryAbi as Abi
const C = circuitsAbi as Abi

/** The royalty factory on this network, read defensively (undefined until it is deployed and configured). */
export function royaltyFactoryOf(contracts: unknown): Address | undefined {
  const a = (contracts as { royaltyFactory?: Address } | undefined)?.royaltyFactory
  return a && a !== zeroAddress ? a : undefined
}

/** Distinct circuit ids `c` REFs on the CPU at `circuits` (upstream), plus REFs into other CPUs (never paid). */
export type Upstream = { ids: bigint[]; foreign: number; error?: string }
export function upstreamOf(c: Pick<ChainCircuit, 'netlist' | 'nIn' | 'nOut' | 'id'>, circuits: Address): Upstream {
  try {
    const refs = scanNetlist(c.netlist, c.nIn, c.nOut).refs
    const ids = new Set<bigint>()
    let foreign = 0
    for (const r of refs) {
      if (r.cpu.toLowerCase() === circuits.toLowerCase()) {
        if (r.circuitId !== c.id) ids.add(r.circuitId)
      } else foreign++
    }
    return { ids: [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), foreign }
  } catch (e) {
    return { ids: [], foreign: 0, error: e instanceof Error ? e.message : String(e) }
  }
}

/** splitterOf for every id, one multicall. Ids without a splitter are left out. */
export async function readSplitters(pc: PublicClient, factory: Address, ids: bigint[]): Promise<Map<string, Address>> {
  const out = new Map<string, Address>()
  if (!ids.length) return out
  const res = await pc.multicall({
    allowFailure: true,
    multicallAddress: TAPEOUT.multicall3,
    contracts: ids.map((id) => ({ address: factory, abi: factoryAbi, functionName: 'splitterOf', args: [id] })),
  })
  ids.forEach((id, i) => {
    const r = res[i]
    if (r.status === 'success' && r.result && r.result !== zeroAddress) out.set(id.toString(), r.result as Address)
  })
  return out
}

export type UpstreamRow = { id: bigint; owner?: Address; owed: bigint }
export type SplitterInfo = {
  address: Address
  manager: Address
  circuitId: bigint
  royaltyBps: number
  /** Upstream as the splitter recorded it at creation, with each circuit's owner now and what that owner is owed. */
  upstream: UpstreamRow[]
  /** True while the splitter holds the circuit NFT (only then does the oracle pay it). */
  holdsCircuit: boolean
  /** USDT waiting for distribute(): unclaimed oracle earnings plus USDT sent to the splitter (RoyaltySplitter.pending). */
  pending: bigint
  managerOwed: bigint
  /** What the connected wallet can withdraw. */
  mine: bigint
}

/** Everything the royalty panel shows for one splitter, in two multicalls. */
export async function readSplitter(pc: PublicClient, splitter: Address, circuits: Address, user?: Address): Promise<SplitterInfo> {
  const s = { address: splitter, abi: splitterAbi } as const
  const head = await pc.multicall({
    allowFailure: false,
    multicallAddress: TAPEOUT.multicall3,
    contracts: [
      { ...s, functionName: 'manager', args: [] },
      { ...s, functionName: 'circuitId', args: [] },
      { ...s, functionName: 'royaltyBps', args: [] },
      { ...s, functionName: 'upstream', args: [] },
    ],
  })
  const [manager, circuitId, bps, ids] = head as unknown as [Address, bigint, number | bigint, readonly bigint[]]
  const owners = await pc.multicall({
    allowFailure: true,
    multicallAddress: TAPEOUT.multicall3,
    contracts: [
      { address: circuits, abi: C, functionName: 'ownerOf', args: [circuitId] },
      ...ids.map((id) => ({ address: circuits, abi: C, functionName: 'ownerOf', args: [id] })),
    ],
  })
  const ownerAt = (i: number) => (owners[i]?.status === 'success' ? (owners[i].result as Address) : undefined)
  const upOwners = ids.map((_, i) => ownerAt(i + 1))
  const who = [manager, ...(user ? [user] : []), ...upOwners.filter((a): a is Address => !!a)]
  const owedRes = await pc.multicall({
    allowFailure: true,
    multicallAddress: TAPEOUT.multicall3,
    contracts: [
      { ...s, functionName: 'pending', args: [] },
      ...who.map((a) => ({ ...s, functionName: 'owed', args: [a] })),
    ],
  })
  const base = 1
  const big = (i: number) => (owedRes[i]?.status === 'success' ? (owedRes[i].result as bigint) : 0n)
  const owedOf = new Map<string, bigint>()
  who.forEach((a, i) => owedOf.set(a.toLowerCase(), big(base + i)))
  return {
    address: splitter,
    manager,
    circuitId,
    royaltyBps: Number(bps),
    upstream: ids.map((id, i) => ({ id, owner: upOwners[i], owed: upOwners[i] ? (owedOf.get(upOwners[i]!.toLowerCase()) ?? 0n) : 0n })),
    holdsCircuit: ownerAt(0)?.toLowerCase() === splitter.toLowerCase(),
    pending: big(0),
    managerOwed: owedOf.get(manager.toLowerCase()) ?? 0n,
    mine: user ? (owedOf.get(user.toLowerCase()) ?? 0n) : 0n,
  }
}

/** How `amount` splits: each upstream circuit's share and the manager's rest (rounding dust stays with the manager). */
export function splitPreview(amount: bigint, bps: number, upstreamCount: number): { each: bigint; manager: bigint } {
  if (upstreamCount === 0 || bps === 0) return { each: 0n, manager: amount }
  const pool = (amount * BigInt(bps)) / BigInt(BPS)
  const each = pool / BigInt(upstreamCount)
  return { each, manager: amount - each * BigInt(upstreamCount) }
}

/** "12.5%" from basis points. */
export const fmtBps = (bps: number) => `${Number((bps / 100).toFixed(2))}%`

// ------------------------------------------------------------------ writes (TxParams for useTx().send)

export const createSplitterTx = (factory: Address, circuitId: bigint, bps: number): TxParams => ({ address: factory, abi: factoryAbi, functionName: 'create', args: [circuitId, bps] })
/** Step 2: move the circuit NFT into the splitter (safeTransferFrom, which the splitter accepts only for its own circuit). */
export const transferToSplitterTx = (circuits: Address, from: Address, splitter: Address, circuitId: bigint): TxParams => ({
  address: circuits,
  abi: C,
  functionName: 'safeTransferFrom',
  args: [from, splitter, circuitId],
})
export const distributeTx = (splitter: Address): TxParams => ({ address: splitter, abi: splitterAbi, functionName: 'distribute', args: [] })
export const withdrawRoyaltyTx = (splitter: Address): TxParams => ({ address: splitter, abi: splitterAbi, functionName: 'withdraw', args: [] })
/** The manager sets the oracle price through the splitter (it forwards to CerebrOracle.setPrice for its circuit). */
export const splitterSetPriceTx = (splitter: Address, price: bigint): TxParams => ({ address: splitter, abi: splitterAbi, functionName: 'setPrice', args: [price] })
/**
 * The manager takes the circuit NFT back to `to` (a plain transferFrom, so a contract wallet without onERC721Received
 * still receives it). New royalties stop and the oracle pays the new owner directly; earnings the oracle already
 * credited to the splitter stay shared by distribute().
 */
export const withdrawCircuitTx = (splitter: Address, to: Address): TxParams => ({ address: splitter, abi: splitterAbi, functionName: 'withdrawCircuit', args: [to] })

/** The splitter registered for `circuitId` (a fresh read, e.g. right after create()). */
export async function splitterOfCircuit(pc: PublicClient, factory: Address, circuitId: bigint): Promise<Address | undefined> {
  const a = (await pc.readContract({ address: factory, abi: factoryAbi, functionName: 'splitterOf', args: [circuitId] })) as Address
  return a && a !== zeroAddress ? a : undefined
}
