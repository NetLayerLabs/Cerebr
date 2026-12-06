// Proof of Decision (#tools/verify) and the brain scan (#tools/brain): app-side helpers around the SDK's
// '@cerebr/sdk/pod' module. Finding example transactions cheaply (X Layer's public RPC caps eth_getLogs at
// ~100 blocks), recent inference activity for the chip view, the REF graph and the chip floorplan, share
// URLs and SVG -> PNG. Pure (no React, no import.meta.env); svgToPng needs a browser.
import { parseEventLogs, type Abi, type Address, type Hex, type Log, type PublicClient } from 'viem'
import { scanNetlist } from '@cerebr/sdk/tapeout'
import { cerebrOracleAbi } from '@cerebr/sdk/accelerate'
import { cerebrAgentAbi } from '../../../sdk/src/neuro/agent.ts'
import { arenaAbi } from './arena.ts'
import { scanLogs } from './oracle.ts'
import { TAPEOUT, type ChainCircuit } from './cerebr.ts'

// ------------------------------------------------------------------ hashes, links, share

export const isTxHash = (s: string | null | undefined): s is Hex => !!s && /^0x[0-9a-fA-F]{64}$/.test(s.trim())

export const shortHash = (h: string) => (h.length > 14 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h)

/** The public, shareable verify URL (the app is served under /app on cerebr.xyz). */
export const verifyUrl = (hash: string, origin = 'https://cerebr.xyz') => `${origin}/app/?tx=${hash.toLowerCase()}#tools/verify`

/** An in-app link that opens the verify page on `hash` (a search change reloads the page, which is fine). */
export const verifyHref = (hash: string) => `?tx=${hash.toLowerCase()}#tools/verify`

/**
 * The tx hash in the current URL, if any: ?tx=0x…#tools/verify (the canonical share link), and also the hand-typed
 * forms #tools/verify?tx=0x… and #tools/verify/0x….
 */
export function txFromLocation(): Hex | undefined {
  if (typeof window === 'undefined') return undefined
  const hash = window.location.hash
  const q = hash.indexOf('?')
  const candidates = [
    new URLSearchParams(window.location.search).get('tx'),
    q >= 0 ? new URLSearchParams(hash.slice(q + 1)).get('tx') : null,
    hash.split('?')[0].split('/')[2] ?? null,
  ]
  const v = candidates.find((c) => isTxHash(c))
  return v ? (v.trim().toLowerCase() as Hex) : undefined
}

/** Writes (or clears) ?tx= in the address bar without reloading, keeping other params and the hash. */
export function setTxInLocation(hash: string | undefined) {
  if (typeof window === 'undefined') return
  const u = new URL(window.location.href)
  if (hash) u.searchParams.set('tx', hash.toLowerCase())
  else u.searchParams.delete('tx')
  window.history.replaceState(window.history.state, '', u.toString())
}

/** x.com compose intent with text and a URL. */
export const shareOnXUrl = (text: string, url: string) => `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`

/**
 * Renders an SVG string to a PNG blob of w x h pixels (browser only). The card uses system fonts, so the
 * PNG looks like the on-screen SVG without loading webfonts into the canvas.
 */
export async function svgToPng(svg: string, w = 1200, h = 630): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = new Image()
    img.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('svg'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas')
    ctx.drawImage(img, 0, 0, w, h)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('png'))), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Saves a blob under `name` (browser only). */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ------------------------------------------------------------------ example transactions

const ZERO_TX: Hex = '0x'

/** The tx of CerebrAgent's latest decision: latestDecision() names the block, one 1-block getLogs finds the tx. */
export async function latestAgentDecisionTx(pc: PublicClient, agent: Address): Promise<{ tx: Hex; blockNumber: bigint; seq: number; verdict: number } | undefined> {
  const r = (await pc.readContract({ address: agent, abi: cerebrAgentAbi, functionName: 'latestDecision' })) as { blockNumber: number; seq: number; verdict: number }
  if (!r || !r.seq) return undefined
  const b = BigInt(r.blockNumber)
  const logs = await pc.getContractEvents({ address: agent, abi: cerebrAgentAbi, eventName: 'Decision', fromBlock: b, toBlock: b })
  const l = logs.find((x) => Number((x.args as { seq?: bigint }).seq ?? 0n) === Number(r.seq)) ?? logs[logs.length - 1]
  if (!l?.transactionHash) return undefined
  return { tx: l.transactionHash, blockNumber: b, seq: Number(r.seq), verdict: Number(r.verdict) }
}

export type AgentExample = { tx: Hex; blockNumber: bigint; seq: number; verdict: number }

/**
 * Example decisions for the verify page: the latest one, the latest Go and the latest No-Go, from the
 * agent's 64-record ring buffer (no log scan), each turned into a tx with a 1-block getLogs on its seq.
 */
export async function agentExampleTxs(pc: PublicClient, agent: Address): Promise<{ latest?: AgentExample; go?: AgentExample; nogo?: AgentExample }> {
  const last = (await pc.readContract({ address: agent, abi: cerebrAgentAbi, functionName: 'latestDecision' })) as { seq: number }
  const n = Number(last?.seq ?? 0)
  if (!n) return {}
  const from = Math.max(1, n - 63)
  const ring = ((await pc.readContract({ address: agent, abi: cerebrAgentAbi, functionName: 'decisions', args: [BigInt(from), 64n] })) as readonly { seq: number; blockNumber: number; verdict: number }[])
    .filter((r) => Number(r.seq) > 0)
    .sort((a, b) => Number(b.seq) - Number(a.seq))
  const toTx = async (r: { seq: number; blockNumber: number; verdict: number } | undefined): Promise<AgentExample | undefined> => {
    if (!r) return undefined
    const b = BigInt(r.blockNumber)
    // The public RPC sometimes refuses a getLogs under load: one retry, then skip this example.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const logs = await pc.getContractEvents({ address: agent, abi: cerebrAgentAbi, eventName: 'Decision', args: { seq: BigInt(r.seq) }, fromBlock: b, toBlock: b })
        const h = logs[0]?.transactionHash
        return h ? { tx: h, blockNumber: b, seq: Number(r.seq), verdict: Number(r.verdict) } : undefined
      } catch {
        await new Promise((ok) => setTimeout(ok, 700))
      }
    }
    return undefined
  }
  // One at a time: the RPC serialises concurrent calls anyway, and the latest decision matters most.
  const latest = await toTx(ring[0])
  const go = Number(ring[0]?.verdict) === 1 ? latest : await toTx(ring.find((r) => Number(r.verdict) === 1))
  const nogo = Number(ring[0]?.verdict) === 0 ? latest : await toTx(ring.find((r) => Number(r.verdict) === 0))
  return { latest, go, nogo }
}

/**
 * Smallest block in [lo, hi] where pred(block) holds, given pred is monotone (false ... false true ... true).
 * A k-ary search: each round probes `k` blocks in parallel. X Layer's public RPC serialises concurrent
 * calls from one client, so the default is a plain binary search (k = 1, ~23 calls over 5M blocks).
 */
export async function firstBlockWhere(lo: bigint, hi: bigint, pred: (b: bigint) => Promise<boolean>, k = 1): Promise<bigint | undefined> {
  if (lo > hi || !(await pred(hi))) return undefined
  const K = BigInt(k)
  while (hi - lo > K) {
    const step = (hi - lo) / (K + 1n)
    const probes = Array.from({ length: k }, (_, i) => lo + step * BigInt(i + 1))
    const res = await Promise.all(probes.map(pred))
    const i = res.indexOf(true)
    if (i < 0) lo = probes[k - 1] + 1n
    else {
      hi = probes[i]
      if (i > 0) lo = probes[i - 1] + 1n
    }
  }
  const rest = Array.from({ length: Number(hi - lo) }, (_, i) => lo + BigInt(i))
  const res = await Promise.all(rest.map(pred))
  const i = res.indexOf(true)
  return i < 0 ? hi : rest[i]
}

type GameStateRaw = { player: Address; human: number; bot: number; moves: number; status: number }

/**
 * The tx of NeuralArena's latest bot move (an InferenceReceipt). Arena games are rare, so instead of
 * scanning millions of blocks 100 at a time this binary-searches historical state: the newest game with a
 * bot move, then the first block where that game reached its last even move count (each play() is a human
 * move plus the bot's reply), then one 1-block getLogs. About 25 eth_calls.
 */
export async function latestArenaReceiptTx(pc: PublicClient, arena: Address, arenaFrom: bigint): Promise<{ tx: Hex; blockNumber: bigint; gameId: bigint } | undefined> {
  const [count, latest] = await Promise.all([pc.readContract({ address: arena, abi: arenaAbi, functionName: 'gameCount' }) as Promise<bigint>, pc.getBlockNumber()])
  if (count === 0n) return undefined
  const ids: bigint[] = []
  for (let g = count; g >= 1n && ids.length < 40; g--) ids.push(g)
  const states: (GameStateRaw | undefined)[] = await pc
    .multicall({ allowFailure: true, multicallAddress: TAPEOUT.multicall3, contracts: ids.map((id) => ({ address: arena, abi: arenaAbi, functionName: 'gameState', args: [id] }) as const) })
    .then((rs) => rs.map((r) => (r.status === 'success' ? (r.result as GameStateRaw) : undefined)))
    .catch(() =>
      Promise.all(ids.map((id) => (pc.readContract({ address: arena, abi: arenaAbi, functionName: 'gameState', args: [id] }) as Promise<GameStateRaw>).catch(() => undefined))),
    )
  const k = states.findIndex((s) => !!s && s.moves >= 2)
  if (k < 0) return undefined
  const gameId = ids[k]
  const moves = states[k]!.moves
  const target = moves % 2 === 0 ? moves : moves - 1
  // The answer only changes when that game gets a new move: remember it per browser.
  const memoKey = `${arena.toLowerCase()}:${gameId}:${target}`
  const memo = readMemo(memoKey)
  if (memo) return memo
  const movesAt = async (b: bigint) => {
    try {
      const s = (await pc.readContract({ address: arena, abi: arenaAbi, functionName: 'gameState', args: [gameId], blockNumber: b })) as GameStateRaw
      return s.moves
    } catch {
      return 0
    }
  }
  const block = await firstBlockWhere(arenaFrom, latest, async (b) => (await movesAt(b)) >= target)
  if (block === undefined) return undefined
  const logs = await pc.getContractEvents({ address: arena, abi: arenaAbi, eventName: 'InferenceReceipt', args: { gameId }, fromBlock: block, toBlock: block })
  const l = logs[logs.length - 1]
  if (!l?.transactionHash) return undefined
  const out = { tx: l.transactionHash, blockNumber: block, gameId }
  writeMemo(memoKey, out)
  return out
}

const MEMO_KEY = 'cerebr.pod.arenaLatest'
type ArenaMemo = { tx: Hex; blockNumber: bigint; gameId: bigint }
/** Known answer on X Layer mainnet (game 10, the bot's winning move), so first visits skip the search until a newer game is played. */
const KNOWN: Record<string, ArenaMemo> = {
  '0xd984b3d13603ab51af02ddffaa1fd86be8c162bd:10:6': { tx: '0xad00729c42297c69caa620d1b8e079d784e4d0b9a1f576d4efc5d5869cc1d777', blockNumber: 72793593n, gameId: 10n },
}
function readMemo(key: string): ArenaMemo | undefined {
  if (KNOWN[key]) return KNOWN[key]
  try {
    const m = JSON.parse(globalThis.localStorage?.getItem(MEMO_KEY) ?? 'null') as { key: string; tx: Hex; blockNumber: string; gameId: string } | null
    return m && m.key === key ? { tx: m.tx, blockNumber: BigInt(m.blockNumber), gameId: BigInt(m.gameId) } : undefined
  } catch {
    return undefined
  }
}
function writeMemo(key: string, v: ArenaMemo) {
  try {
    globalThis.localStorage?.setItem(MEMO_KEY, JSON.stringify({ key, tx: v.tx, blockNumber: v.blockNumber.toString(), gameId: v.gameId.toString() }))
  } catch {
    /* private mode: no memo */
  }
}

/** The tx of the latest CerebrOracle Asked event in the last `lookback` blocks. */
export async function latestOracleAskTx(pc: PublicClient, oracle: Address, lookback = 2_000n): Promise<{ tx: Hex; blockNumber: bigint; circuitId: bigint } | undefined> {
  const to = await pc.getBlockNumber()
  const from = to > lookback ? to - lookback + 1n : 0n
  const logs = await scanLogs((a, b) => pc.getContractEvents({ address: oracle, abi: cerebrOracleAbi as Abi, eventName: 'Asked', fromBlock: a, toBlock: b }) as Promise<Log[]>, from, to)
  const l = logs.sort((x, y) => Number((x.blockNumber ?? 0n) - (y.blockNumber ?? 0n)) || (x.logIndex ?? 0) - (y.logIndex ?? 0)).pop() as
    | (Log & { args?: { circuitId?: bigint } })
    | undefined
  return l?.transactionHash ? { tx: l.transactionHash, blockNumber: l.blockNumber ?? 0n, circuitId: l.args?.circuitId ?? 0n } : undefined
}

// ------------------------------------------------------------------ live activity (brain scan)

export type ActivitySource = 'agent' | 'arena' | 'oracle'

/** One onchain inference: a circuit evaluated by the agent, the arena bot or a paid oracle ask. */
export type Activity = {
  source: ActivitySource
  circuitId: bigint
  blockNumber: bigint
  logIndex: number
  tx: Hex
  /** CerebrAgent only: the decision's verdict (0 No-Go, 1 Go, 2 Abstain) and seq. */
  verdict?: number
  seq?: number
}

export type ActivitySources = { agent?: Address; agentPolicy?: bigint; arena?: Address; arenaBot?: bigint; oracle?: Address }

export const activityKey = (a: Pick<Activity, 'tx' | 'logIndex'>) => `${a.tx}:${a.logIndex}`

/**
 * Inference events over [from, to] from the agent (Decision + InferenceReceipt), the arena
 * (InferenceReceipt) and the oracle (Asked, when deployed). Newest first. Windows of <= 100 blocks.
 */
export async function readActivity(pc: PublicClient, s: ActivitySources, from: bigint, to: bigint): Promise<Activity[]> {
  if (to < from) return []
  const jobs: Promise<Activity[]>[] = []
  const grab = (address: Address, abi: Abi, map: (l: Log & { eventName: string; args: Record<string, unknown> }) => Activity | undefined) =>
    scanLogs(async (a, b) => {
      const logs = await pc.getLogs({ address, fromBlock: a, toBlock: b })
      return parseEventLogs({ abi, logs, strict: false }) as unknown as (Log & { eventName: string; args: Record<string, unknown> })[]
    }, from, to).then((ls) => ls.map(map).filter((x): x is Activity => !!x))

  const base = (l: Log) => ({ blockNumber: l.blockNumber ?? 0n, logIndex: l.logIndex ?? 0, tx: (l.transactionHash ?? ZERO_TX) as Hex })

  if (s.agent) {
    const agentPolicy = s.agentPolicy
    jobs.push(
      grab(s.agent, cerebrAgentAbi as Abi, (l) => {
        if (l.eventName === 'Decision' && agentPolicy !== undefined)
          return { source: 'agent', circuitId: agentPolicy, verdict: Number(l.args.verdict ?? 2), seq: Number(l.args.seq ?? 0n), ...base(l) }
        return undefined
      }),
    )
  }
  if (s.arena) {
    jobs.push(
      grab(s.arena, arenaAbi as Abi, (l) =>
        l.eventName === 'InferenceReceipt' ? { source: 'arena', circuitId: (l.args.circuitId as bigint) ?? s.arenaBot ?? 0n, ...base(l) } : undefined,
      ),
    )
  }
  if (s.oracle) {
    jobs.push(grab(s.oracle, cerebrOracleAbi as Abi, (l) => (l.eventName === 'Asked' ? { source: 'oracle', circuitId: l.args.circuitId as bigint, ...base(l) } : undefined)))
  }
  const all = (await Promise.allSettled(jobs)).flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  return all.sort((a, b) => (a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber < b.blockNumber ? 1 : -1))
}

// ------------------------------------------------------------------ REF graph

export type RefEdge = { from: bigint; to: bigint }

const refCache = new Map<string, { local: bigint[]; external: number }>()

/** The circuits on `cpu` that circuit `c` REFs (distinct ids), and how many REFs point at other CPUs. Cached by id + netlist. */
export function refsOf(c: Pick<ChainCircuit, 'id' | 'nIn' | 'nOut' | 'netlist'>, cpu: Address): { local: bigint[]; external: number } {
  const key = `${cpu.toLowerCase()}:${c.id}:${c.netlist.length}:${c.netlist.slice(0, 66)}`
  const hit = refCache.get(key)
  if (hit) return hit
  let out = { local: [] as bigint[], external: 0 }
  try {
    const refs = scanNetlist(c.netlist, c.nIn, c.nOut).refs
    const local = new Set<bigint>()
    let external = 0
    for (const r of refs) {
      if (r.cpu.toLowerCase() === cpu.toLowerCase()) local.add(r.circuitId)
      else external++
    }
    out = { local: [...local].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), external }
  } catch {
    // an unparsable netlist simply has no wires
  }
  refCache.set(key, out)
  return out
}

/** Every REF wire on the CPU: `from` is the circuit that REFs, `to` the circuit it reuses. */
export function refEdges(circuits: Pick<ChainCircuit, 'id' | 'nIn' | 'nOut' | 'netlist'>[], cpu: Address): RefEdge[] {
  const ids = new Set(circuits.map((c) => c.id))
  const out: RefEdge[] = []
  for (const c of circuits) for (const to of refsOf(c, cpu).local) if (ids.has(to) && to !== c.id) out.push({ from: c.id, to })
  return out
}

// ------------------------------------------------------------------ chip floorplan

export type FloorBlock = { id: bigint; x: number; y: number; w: number; h: number; units: number }
export type Floorplan = { width: number; height: number; unit: number; blocks: FloorBlock[]; core: { x: number; y: number; w: number; h: number } }

/** Block side in grid units: grows with sqrt(gate count), 2 units for a one-gate circuit, 9 for the 590-gate arena bot. */
export const blockUnits = (gates: number) => Math.max(2, Math.min(10, 1 + Math.round(Math.sqrt(Math.max(1, gates)) / 3)))

/**
 * Packs the circuits as square die blocks around a reserved central core (where the agent's verdict sits):
 * a first-fit on a unit grid, biggest blocks first, so the result is dense and deterministic. Coordinates
 * are in SVG units of `unit` per grid cell, inside a margin of one cell.
 */
export function floorplan(nodes: { id: bigint; gates: number }[], opts: { cols?: number; unit?: number; core?: { w: number; h: number } } = {}): Floorplan {
  const cols = opts.cols ?? 30
  const unit = opts.unit ?? 22
  const coreW = Math.min(opts.core?.w ?? 12, cols - 2)
  const coreH = opts.core?.h ?? 6
  const sized = nodes.map((n) => ({ id: n.id, s: Math.min(blockUnits(n.gates), cols) }))
  const order = [...sized].sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1))
  const area = sized.reduce((a, n) => a + n.s * n.s, 0) + coreW * coreH

  /** First-fit with the core centred in a die of `rows` rows; returns the placement and the rows it really used. */
  const pack = (rows: number) => {
    const grid: boolean[][] = []
    const ensure = (r: number) => {
      while (grid.length <= r) grid.push(new Array(cols).fill(false))
    }
    ensure(rows - 1)
    const coreX = Math.floor((cols - coreW) / 2)
    const coreY = Math.floor((rows - coreH) / 2)
    for (let r = coreY; r < coreY + coreH; r++) for (let c = coreX; c < coreX + coreW; c++) grid[r][c] = true
    const free = (r: number, c: number, sz: number) => {
      ensure(r + sz - 1)
      for (let y = r; y < r + sz; y++) for (let x = c; x < c + sz; x++) if (grid[y][x]) return false
      return true
    }
    const placed: FloorBlock[] = []
    let used = coreY + coreH
    for (const n of order) {
      let done = false
      for (let r = 0; !done; r++) {
        for (let c = 0; c + n.s <= cols; c++) {
          if (!free(r, c, n.s)) continue
          for (let y = r; y < r + n.s; y++) for (let x = c; x < c + n.s; x++) grid[y][x] = true
          placed.push({ id: n.id, x: (c + 1) * unit, y: (r + 1) * unit, w: n.s * unit, h: n.s * unit, units: n.s })
          used = Math.max(used, r + n.s)
          done = true
          break
        }
      }
    }
    return { placed, used, coreX, coreY }
  }

  // Start roomy, then shrink the die while everything still fits inside it (no spill below the last row).
  let rows = Math.max(coreH + 2, Math.ceil((area * 1.3) / cols))
  let best = pack(rows)
  for (let i = 0; i < 6; i++) {
    const next = Math.max(coreH + 2, best.used < rows ? best.used : rows - 1)
    if (next >= rows) break
    const p = pack(next)
    if (p.used > next) break
    rows = next
    best = p
  }
  rows = Math.max(rows, best.used)
  best.placed.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    width: (cols + 2) * unit,
    height: (rows + 2) * unit,
    unit,
    blocks: best.placed,
    core: { x: (best.coreX + 1) * unit, y: (best.coreY + 1) * unit, w: coreW * unit, h: coreH * unit },
  }
}

/** A REF wire between two blocks as a smooth SVG path (centre to centre, bowed so parallel wires separate). */
export function wirePath(a: FloorBlock, b: FloorBlock, bow = 0.18): string {
  const ax = a.x + a.w / 2
  const ay = a.y + a.h / 2
  const bx = b.x + b.w / 2
  const by = b.y + b.h / 2
  const mx = (ax + bx) / 2
  const my = (ay + by) / 2
  const dx = bx - ax
  const dy = by - ay
  const cx = mx - dy * bow
  const cy = my + dx * bow
  const r = (n: number) => Math.round(n * 10) / 10
  return `M${r(ax)} ${r(ay)}Q${r(cx)} ${r(cy)} ${r(bx)} ${r(by)}`
}
