// Agent launcher + subscriptions helpers (components/tools/LaunchPanel.tsx): typed reads for
// AgentLauncher / PolicyAgent (src/launcher/*.sol) and CerebrSubscriptions (src/subs/*.sol), plus the
// useTx() params for every write. Pure: no React, no import.meta.env. ABIs from '@cerebr/sdk/accelerate'.
import type { Abi, Address, Hex, PublicClient } from 'viem'
import { circuitsAbi, packBits, unpackBits, type Bit } from '@cerebr/sdk/tapeout'
import { agentLauncherAbi, cerebrSubscriptionsAbi, erc20Abi, policyAgentAbi } from '@cerebr/sdk/accelerate'
import { TAPEOUT, type TxParams } from './cerebr.ts'

const L = agentLauncherAbi as Abi
const A = policyAgentAbi as Abi
const S = cerebrSubscriptionsAbi as Abi
const E = erc20Abi as Abi

// ---------------------------------------------------------------- circuits

export type EvalInfo = { nIn: number; nOut: number; nState: number; gateCount: number; owner?: Address; evalable: boolean }

/** circuitInfo (+ owner): a launcher policy must be eval-able, i.e. nState == 0. Throws for a missing id. */
export async function readEvalInfo(pc: PublicClient, circuits: Address, id: bigint): Promise<EvalInfo> {
  const [info, owner] = await Promise.all([
    pc.readContract({ address: circuits, abi: circuitsAbi, functionName: 'circuitInfo', args: [id] }) as Promise<readonly [number, number, number, number]>,
    (pc.readContract({ address: circuits, abi: circuitsAbi, functionName: 'ownerOf', args: [id] }) as Promise<Address>).catch(() => undefined),
  ])
  const [nIn, nOut, nState, gateCount] = info
  return { nIn, nOut, nState, gateCount, owner, evalable: nState === 0 && nOut > 0 }
}

/** eval(id, bits), read only: the verdict a PolicyAgent.act(bits) would record right now. */
export async function previewEval(pc: PublicClient, circuits: Address, id: bigint, bits: readonly number[], nOut: number): Promise<{ raw: Hex; out: Bit[] }> {
  const raw = (await pc.readContract({ address: circuits, abi: circuitsAbi, functionName: 'eval', args: [id, packBits(bits)] })) as Hex
  return { raw, out: unpackBits(raw, nOut) }
}

/** "1,0,1" style bit string (index 0 first) of an output byte string. */
export const bitString = (raw: Hex, n: number) => unpackBits(raw, n).join('')

// ---------------------------------------------------------------- launcher

export type LaunchedAgent = {
  agent: Address
  owner: Address
  policyCircuit: bigint
  name: string
  keeper?: Address
  decisions: bigint
  last?: { timestamp: bigint; blockNumber: bigint; inputs: Hex; verdict: Hex }
}

/** How many agentAt entries to scan for names (newest first). */
export const NAME_SCAN = 400

/**
 * The agents `owner` launched: agentsOf, then (one multicall each) keeper / policyCircuit / decisions per
 * agent, the last decision, and names from the newest NAME_SCAN agentAt entries.
 */
export async function readMyAgents(pc: PublicClient, launcher: Address, owner: Address): Promise<LaunchedAgent[]> {
  const [mine, count] = await Promise.all([
    pc.readContract({ address: launcher, abi: L, functionName: 'agentsOf', args: [owner] }) as Promise<readonly Address[]>,
    pc.readContract({ address: launcher, abi: L, functionName: 'agentCount' }) as Promise<bigint>,
  ])
  if (!mine.length) return []
  const mc = { allowFailure: true, multicallAddress: TAPEOUT.multicall3 } as const
  const lo = count > BigInt(NAME_SCAN) ? count - BigInt(NAME_SCAN) : 0n
  const idx: bigint[] = []
  for (let i = count - 1n; i >= lo && i >= 0n; i--) idx.push(i)
  const [base, entries] = await Promise.all([
    pc.multicall({
      ...mc,
      contracts: mine.flatMap((a) => [
        { address: a, abi: A, functionName: 'keeper' },
        { address: a, abi: A, functionName: 'policyCircuit' },
        { address: a, abi: A, functionName: 'decisions' },
      ]),
    }),
    idx.length ? pc.multicall({ ...mc, contracts: idx.map((i) => ({ address: launcher, abi: L, functionName: 'agentAt', args: [i] })) }) : Promise.resolve([]),
  ])
  const names = new Map<string, string>()
  for (const e of entries) {
    if (e.status !== 'success') continue
    const [agent, , , name] = e.result as readonly [Address, Address, bigint, string]
    names.set(agent.toLowerCase(), name)
  }
  const rows = mine.map((agent, i) => {
    const k = base[i * 3]
    const p = base[i * 3 + 1]
    const d = base[i * 3 + 2]
    return {
      agent,
      owner,
      keeper: k.status === 'success' ? (k.result as Address) : undefined,
      policyCircuit: p.status === 'success' ? (p.result as bigint) : 0n,
      decisions: d.status === 'success' ? (d.result as bigint) : 0n,
      name: names.get(agent.toLowerCase()) ?? '',
    } satisfies LaunchedAgent
  })
  const withLast = rows.filter((r) => r.decisions > 0n)
  const lasts = withLast.length
    ? await pc.multicall({ ...mc, contracts: withLast.map((r) => ({ address: r.agent, abi: A, functionName: 'decisionAt', args: [r.decisions - 1n] })) })
    : []
  const lastBy = new Map<string, LaunchedAgent['last']>()
  withLast.forEach((r, i) => {
    const x = lasts[i]
    if (x.status !== 'success') return
    const [timestamp, blockNumber, inputs, verdict] = x.result as readonly [bigint, bigint, Hex, Hex]
    lastBy.set(r.agent.toLowerCase(), { timestamp: BigInt(timestamp), blockNumber: BigInt(blockNumber), inputs, verdict })
  })
  return rows.map((r) => ({ ...r, last: lastBy.get(r.agent.toLowerCase()) })).reverse()
}

export const launchTx = (launcher: Address, policy: bigint, keeper: Address, name: string): TxParams => ({ address: launcher, abi: L, functionName: 'launch', args: [policy, keeper, name] })
export const actTx = (agent: Address, bits: readonly number[]): TxParams => ({ address: agent, abi: A, functionName: 'act', args: [packBits(bits)] })
export const setKeeperTx = (agent: Address, keeper: Address): TxParams => ({ address: agent, abi: A, functionName: 'setKeeper', args: [keeper] })

// ---------------------------------------------------------------- subscriptions

export type Plan = { id: bigint; payee: Address; pricePerPeriod: bigint; period: bigint; name: string; expiry?: bigint }

/** plan(id) and, when `who` is given, expiry(id, who). undefined if the plan does not exist. */
export async function readPlan(pc: PublicClient, subs: Address, id: bigint, who?: Address): Promise<Plan | undefined> {
  const [p, exp] = await Promise.all([
    (pc.readContract({ address: subs, abi: S, functionName: 'plan', args: [id] }) as Promise<readonly [Address, bigint, bigint | number, string]>).catch(() => undefined),
    who ? (pc.readContract({ address: subs, abi: S, functionName: 'expiry', args: [id, who] }) as Promise<bigint | number>) : Promise.resolve(undefined),
  ])
  if (!p) return undefined
  const [payee, pricePerPeriod, period, name] = p
  // plan() of an unknown id either reverts (caught above) or returns an all-zero payee.
  if (/^0x0{40}$/i.test(payee)) return undefined
  return { id, payee, pricePerPeriod, period: BigInt(period), name, expiry: exp === undefined ? undefined : BigInt(exp) }
}

export const subsEarnings = (pc: PublicClient, subs: Address, who: Address) => pc.readContract({ address: subs, abi: S, functionName: 'earnings', args: [who] }) as Promise<bigint>

export const allowance = (pc: PublicClient, token: Address, owner: Address, spender: Address) =>
  pc.readContract({ address: token, abi: E, functionName: 'allowance', args: [owner, spender] }) as Promise<bigint>
export const balanceOf = (pc: PublicClient, token: Address, who: Address) => pc.readContract({ address: token, abi: E, functionName: 'balanceOf', args: [who] }) as Promise<bigint>

export const approveTx = (token: Address, spender: Address, amount: bigint): TxParams => ({ address: token, abi: E, functionName: 'approve', args: [spender, amount] })
export const subscribeTx = (subs: Address, planId: bigint, periods: number): TxParams => ({ address: subs, abi: S, functionName: 'subscribe', args: [planId, periods] })
export const claimSubsTx = (subs: Address): TxParams => ({ address: subs, abi: S, functionName: 'claim', args: [] })

/** Period length as a rounded number of days (30-day "months" for the UI). */
export const periodDays = (period: bigint) => Math.round(Number(period) / 86_400)
