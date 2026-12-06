// ModelBounty (src/bounty/ModelBounty.sol): model bounties settled onchain. A solver commits to the hash of a
// netlist BEFORE taping it out, tapes it out, reveals, and finalize() credits the reward after a challenge window in
// which an earlier commit can take over; the winner (or a refunded poster) withdraws with claim(to). Reads, write params, the commitment hash and the per-browser salt memory. Pure (no React, no import.meta.env).
// Owned by the Models tab (views/ModelsView.tsx); the ABI comes from the SDK ('@cerebr/sdk/accelerate').
import { toHex, zeroAddress, type Abi, type Address, type Hex, type PublicClient } from 'viem'
import { BOUNTY_CHALLENGE_WINDOW, bountyCommitment, bountyMaxGatesFor, bountyMemorizerGates, bountyRefBound, modelBountyAbi } from '@cerebr/sdk/accelerate'
import { packBits, unpackBits } from '@cerebr/sdk/tapeout'
import { TAPEOUT, type TxParams } from './cerebr.ts'

const abi = modelBountyAbi as Abi

/** The contract's limits: 1..256 test cases per bounty, and a gate budget that keeps every reveal under 30M gas. */
export const MAX_CASES = 256
export const maxGatesFor = bountyMaxGatesFor
export const CHALLENGE_WINDOW = BigInt(BOUNTY_CHALLENGE_WINDOW)
export { bountyRefBound }

export type Bounty = {
  id: bigint
  poster: Address
  nIn: number
  nOut: number
  /** Largest flattened gate count a solution may have. */
  maxGates: number
  reward: bigint
  deadline: bigint
  /** Settled (finalize credited the reward to the winner, who claims it). */
  solved: boolean
  /** The provisional winner before finalize, the final one after (zero address when none). */
  winner: Address
  winningCircuit: bigint
  caseCount: bigint
  spec: string
  /** From isRefunded (false when the call is not available). */
  refunded: boolean
  /** The provisional winner's commit block and when its challenge window closes (0 when none). */
  winnerCommitBlock: bigint
  challengeEnds: bigint
}

export type Case = { input: Hex; expected: Hex }

type BountyTuple = readonly [Address, number, number, number, bigint, bigint, boolean, Address, bigint, bigint, string]

const toBounty = (id: bigint, r: BountyTuple): Bounty => ({
  id,
  poster: r[0],
  nIn: Number(r[1]),
  nOut: Number(r[2]),
  maxGates: Number(r[3]),
  reward: r[4],
  deadline: BigInt(r[5]),
  solved: r[6],
  winner: r[7],
  winningCircuit: r[8],
  caseCount: r[9],
  spec: r[10],
  refunded: false,
  winnerCommitBlock: 0n,
  challengeEnds: 0n,
})

export const hasWinner = (b: Bounty) => b.winner !== zeroAddress

/**
 * Every bounty, newest first. Ids are read for 0..bountyCount (one past the count) and empty slots
 * (poster = zero address) dropped, so this works whether the contract numbers bounties from 0 or from 1.
 */
export async function readBounties(pc: PublicClient, bounty: Address): Promise<Bounty[]> {
  const count = (await pc.readContract({ address: bounty, abi, functionName: 'bountyCount' })) as bigint
  if (count === 0n) return []
  const ids = Array.from({ length: Number(count) + 1 }, (_, i) => BigInt(i))
  const res = await pc.multicall({
    allowFailure: true,
    multicallAddress: TAPEOUT.multicall3,
    contracts: ids.map((id) => ({ address: bounty, abi, functionName: 'bounty', args: [id] })),
  })
  const out: Bounty[] = []
  res.forEach((r, i) => {
    if (r.status !== 'success') return
    const b = toBounty(ids[i], r.result as BountyTuple)
    if (b.poster !== zeroAddress) out.push(b)
  })
  // Refund state is only needed for expired bounties without a winner; the challenge window only with a winner.
  const now = BigInt(Math.floor(Date.now() / 1000))
  const closed = out.filter((b) => !b.solved && !hasWinner(b) && b.deadline < now)
  const won = out.filter((b) => !b.solved && hasWinner(b))
  if (closed.length || won.length) {
    const res2 = await pc.multicall({
      allowFailure: true,
      multicallAddress: TAPEOUT.multicall3,
      contracts: [
        ...closed.map((b) => ({ address: bounty, abi, functionName: 'isRefunded', args: [b.id] })),
        ...won.map((b) => ({ address: bounty, abi, functionName: 'challenge', args: [b.id] })),
      ],
    })
    closed.forEach((b, i) => (b.refunded = res2[i].status === 'success' && res2[i].result === true))
    won.forEach((b, i) => {
      const r = res2[closed.length + i]
      if (r.status !== 'success') return
      const [cb, ends] = r.result as readonly [bigint | number, bigint | number]
      b.winnerCommitBlock = BigInt(cb)
      b.challengeEnds = BigInt(ends)
    })
  }
  return out.reverse()
}

/** The block of the solver's onchain commit for `commitment` (0 = none) and its refBound. */
export async function readCommit(pc: PublicClient, bounty: Address, id: bigint, solver: Address, commitment: Hex): Promise<{ block: bigint; refBound: bigint }> {
  const [b, r] = (await pc.readContract({ address: bounty, abi, functionName: 'commits', args: [id, solver, commitment] })) as readonly [bigint | number, bigint | number]
  return { block: BigInt(b), refBound: BigInt(r) }
}

/** keccak256(netlist(circuitId)) as the contract computes it at reveal. */
export async function readNetlistHash(pc: PublicClient, bounty: Address, circuitId: bigint): Promise<Hex> {
  return (await pc.readContract({ address: bounty, abi, functionName: 'netlistHashOf', args: [circuitId] })) as Hex
}

/** All test cases of a bounty, one multicall. */
export async function readCases(pc: PublicClient, bounty: Address, id: bigint, count: bigint): Promise<Case[]> {
  if (count === 0n) return []
  const res = await pc.multicall({
    allowFailure: false,
    multicallAddress: TAPEOUT.multicall3,
    contracts: Array.from({ length: Number(count) }, (_, i) => ({ address: bounty, abi, functionName: 'caseAt', args: [id, BigInt(i)] })),
  })
  return res.map((r) => {
    const [input, expected] = r as readonly [Hex, Hex]
    return { input, expected }
  })
}

/** USDT credited to `account` (rewards won and refunds), withdrawn with claim(to). */
export async function readClaimable(pc: PublicClient, bounty: Address, account: Address): Promise<bigint> {
  return (await pc.readContract({ address: bounty, abi, functionName: 'claimable', args: [account] })) as bigint
}

/** Dry run of the reveal check: ok, else the index of the first failing case. */
export async function checkSolution(pc: PublicClient, bounty: Address, id: bigint, circuitId: bigint): Promise<{ ok: boolean; firstFailing?: number }> {
  const [ok, first] = (await pc.readContract({ address: bounty, abi, functionName: 'check', args: [id, circuitId] })) as readonly [boolean, bigint]
  return ok ? { ok } : { ok, firstFailing: Number(first) }
}

// ------------------------------------------------------------------ cases as bit strings

/** "10110" (char i = bit i, LSB first, as the rest of the app writes pins) to packed bytes. */
export const bitsToHex = (s: string): Hex => packBits(s.split('').map((c) => (c === '1' ? 1 : 0)))
export const hexToBits = (h: Hex, n: number): string => unpackBits(h, n).join('')
export const isBits = (s: string, n: number) => s.length === n && /^[01]*$/.test(s)

/**
 * Size of a circuit that only memorizes these cases (bit strings, pin 0 first), from the SDK compiler. When it fits
 * maxGates, a solver can win without a general solution; `exhaustive` means the cases list every input, so
 * memorizing them is solving them.
 */
export const memorizerGates = (nIn: number, nOut: number, cases: readonly { input: string; expected: string }[]) =>
  bountyMemorizerGates(nIn, nOut, cases.map((c) => ({ input: bitsToHex(c.input), expected: bitsToHex(c.expected) })))

// ------------------------------------------------------------------ writes

export function postTx(bounty: Address, p: { nIn: number; nOut: number; maxGates: number; inputs: Hex[]; expected: Hex[]; reward: bigint; deadline: bigint; spec: string }): TxParams {
  return { address: bounty, abi, functionName: 'post', args: [p.nIn, p.nOut, p.maxGates, p.inputs, p.expected, p.reward, p.deadline, p.spec] }
}
export const commitTx = (bounty: Address, id: bigint, commitment: Hex, refBound: bigint): TxParams => ({ address: bounty, abi, functionName: 'commit', args: [id, commitment, refBound] })
export const revealTx = (bounty: Address, id: bigint, circuitId: bigint, salt: Hex): TxParams => ({ address: bounty, abi, functionName: 'reveal', args: [id, circuitId, salt] })
export const finalizeTx = (bounty: Address, id: bigint): TxParams => ({ address: bounty, abi, functionName: 'finalize', args: [id] })
export const refundTx = (bounty: Address, id: bigint): TxParams => ({ address: bounty, abi, functionName: 'refund', args: [id] })
export const claimBountyTx = (bounty: Address, to: Address): TxParams => ({ address: bounty, abi, functionName: 'claim', args: [to] })

/** keccak256(abi.encode(bountyId, netlistHash, solver, salt)), as ModelBounty.reveal recomputes it. */
export const commitment = (id: bigint, netlistHash: Hex, solver: Address, salt: Hex): Hex => bountyCommitment(id, netlistHash, solver, salt)

export function randomSalt(): Hex {
  const b = new Uint8Array(32)
  crypto.getRandomValues(b)
  return toHex(b)
}

// ------------------------------------------------------------------ salt memory (this browser only)

/**
 * What a solver needs to tape out and reveal later, kept in localStorage until the bounty is paid. `netlist` is
 * the exact hex that will be taped out (new circuit), or the netlist of an owned circuit (`circuitId` set at once).
 */
export type Commit = { netlist: Hex; netlistHash: Hex; salt: Hex; refBound: string; commitment: Hex; block?: string; circuitId?: string; revealed?: boolean }

const saltKey = (chainId: number, bounty: Address, id: bigint, solver: Address) => `cerebr.bounty2.${chainId}.${bounty.toLowerCase()}.${id}.${solver.toLowerCase()}`

export function loadCommit(chainId: number, bounty: Address, id: bigint, solver: Address): Commit | undefined {
  try {
    const raw = localStorage.getItem(saltKey(chainId, bounty, id, solver))
    if (!raw) return undefined
    const c = JSON.parse(raw) as Commit
    return typeof c?.salt === 'string' && typeof c?.netlist === 'string' && typeof c?.commitment === 'string' ? c : undefined
  } catch {
    return undefined
  }
}

/** Returns false when storage is blocked (the caller then shows the salt so it can be copied). */
export function saveCommit(chainId: number, bounty: Address, id: bigint, solver: Address, c: Commit): boolean {
  try {
    localStorage.setItem(saltKey(chainId, bounty, id, solver), JSON.stringify(c))
    return true
  } catch {
    return false
  }
}

export function clearCommit(chainId: number, bounty: Address, id: bigint, solver: Address) {
  try {
    localStorage.removeItem(saltKey(chainId, bounty, id, solver))
  } catch {
    /* ignore */
  }
}
