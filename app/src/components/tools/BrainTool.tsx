import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Address, PublicClient } from 'viem'
import { useCircuits, useNet, type CircuitRow } from '../../hooks/useCpu.ts'
import { useT, type Key } from '../../i18n/index.tsx'
import { cerebrAgentAbi } from '../../../../sdk/src/neuro/agent.ts'
import {
  activityKey,
  floorplan,
  latestArenaReceiptTx,
  readActivity,
  refsOf,
  shortHash,
  verifyHref,
  wirePath,
  type Activity,
  type ActivitySource,
  type ActivitySources,
  type FloorBlock,
} from '../../lib/pod.ts'
import { ToolCard } from './common.tsx'
import './pod.css'

const POLL_MS = 15_000
/** Blocks scanned on first load (5 windows of the RPC's 100-block cap). */
const SEED_BLOCKS = 500n
/** After a long sleep (background tab) at most this many blocks are caught up at once. */
const MAX_CATCHUP = 1_500n
const FEED_MAX = 40

type Pulse = { n: number; source: ActivitySource | 'replay' }
type AgentLatest = { seq: number; verdict: number; blockNumber: bigint; timestamp: number }

const VERDICT_KEY: Record<number, Key> = { 0: 'pod.brain.nogo', 1: 'pod.brain.go', 2: 'pod.brain.abstain' }
const verdictClass = (v: number | undefined) => (v === 1 ? 'go' : v === 0 ? 'nogo' : 'abstain')

async function readAgentLatest(pc: PublicClient, agent: Address): Promise<AgentLatest | null> {
  const r = (await pc.readContract({ address: agent, abi: cerebrAgentAbi, functionName: 'latestDecision' })) as { seq: number; verdict: number; blockNumber: number; timestamp: number }
  return r.seq ? { seq: Number(r.seq), verdict: Number(r.verdict), blockNumber: BigInt(r.blockNumber), timestamp: Number(r.timestamp) } : null
}

/**
 * Brain scan (#tools/brain): the whole Cerebr CPU as one chip. Every circuit is a die block sized by its
 * gate count, REF reuse is drawn as wires, and blocks pulse when the agent, the arena or the oracle
 * evaluates them (polled every 15 s). The agent's latest verdict sits in the core. Pure SVG + CSS.
 */
export function BrainTool() {
  const t = useT()
  const { pc, cfg, contracts, chainId, blockNumber } = useNet()
  const { circuits, isLoading, error } = useCircuits()
  const c = contracts as (typeof contracts & { oracle?: Address }) | undefined
  const sources: ActivitySources = useMemo(
    () => ({ agent: c?.agent, agentPolicy: c?.agentPolicy, arena: c?.arena, arenaBot: c?.arenaBot, oracle: c?.oracle }),
    [c?.agent, c?.agentPolicy, c?.arena, c?.arenaBot, c?.oracle],
  )

  // ---- layout: floorplan + REF wires (both pure, memoised on the circuit list)
  const byId = useMemo(() => new Map((circuits ?? []).map((x) => [x.id.toString(), x])), [circuits])
  const plan = useMemo(() => (circuits?.length ? floorplan(circuits.map((x) => ({ id: x.id, gates: x.gateCount }))) : undefined), [circuits])
  const blocks = useMemo(() => new Map((plan?.blocks ?? []).map((b) => [b.id.toString(), b])), [plan])
  const graph = useMemo(() => {
    const up = new Map<string, bigint[]>()
    const down = new Map<string, bigint[]>()
    const ext = new Map<string, number>()
    if (!circuits || !cfg) return { up, down, ext, edges: [] as { from: bigint; to: bigint }[] }
    const ids = new Set(circuits.map((x) => x.id.toString()))
    const edges: { from: bigint; to: bigint }[] = []
    for (const x of circuits) {
      const r = refsOf(x, cfg.circuits)
      const local = r.local.filter((id) => ids.has(id.toString()) && id !== x.id)
      up.set(x.id.toString(), local)
      if (r.external) ext.set(x.id.toString(), r.external)
      for (const to of local) {
        edges.push({ from: x.id, to })
        down.set(to.toString(), [...(down.get(to.toString()) ?? []), x.id])
      }
    }
    return { up, down, ext, edges }
  }, [circuits, cfg])

  // ---- pulses: a counter per block (a new count remounts the ring, which restarts its CSS animation)
  const [pulses, setPulses] = useState<Record<string, Pulse>>({})
  const [corePulse, setCorePulse] = useState(0)
  const [armPulse, setArmPulse] = useState<Record<string, number>>({})
  const timers = useRef<number[]>([])
  useEffect(() => () => timers.current.forEach((h) => clearTimeout(h)), [])
  const later = (ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms))
  }
  const graphRef = useRef(graph)
  graphRef.current = graph

  /** Lights a block, then (a REF evaluates its target) the circuits it REFs, one level per 260 ms. */
  const pulse = useCallback((id: bigint, source: Pulse['source']) => {
    const seen = new Set<string>()
    let level = [id]
    for (let depth = 0; depth < 5 && level.length; depth++) {
      const ids = level.filter((x) => !seen.has(x.toString()))
      ids.forEach((x) => seen.add(x.toString()))
      const go = () =>
        setPulses((p) => {
          const next = { ...p }
          for (const x of ids) next[x.toString()] = { n: (p[x.toString()]?.n ?? 0) + 1, source }
          return next
        })
      if (depth === 0) go()
      else later(depth * 260, go)
      level = ids.flatMap((x) => graphRef.current.up.get(x.toString()) ?? [])
    }
  }, [])

  // ---- the agent's latest verdict (core)
  const agentQ = useQuery({
    queryKey: ['pod', 'agent-latest', chainId, sources.agent],
    enabled: !!pc && !!sources.agent,
    refetchInterval: POLL_MS,
    queryFn: () => readAgentLatest(pc!, sources.agent!),
  })
  const agent = agentQ.data ?? undefined
  const lastSeq = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!agent) return
    if (lastSeq.current !== undefined && agent.seq !== lastSeq.current) {
      setCorePulse((n) => n + 1)
      if (sources.agentPolicy !== undefined) pulse(sources.agentPolicy, 'agent')
    }
    lastSeq.current = agent.seq
  }, [agent, pulse, sources.agentPolicy])

  // ---- the arena's latest bot move (for the replay; arena games are rare)
  const arenaQ = useQuery({
    queryKey: ['pod', 'arena-latest', chainId, sources.arena],
    enabled: !!pc && !!sources.arena && !!c?.arenaFrom,
    staleTime: 10 * 60_000,
    retry: 1,
    queryFn: async () => (await latestArenaReceiptTx(pc!, sources.arena!, c!.arenaFrom)) ?? null,
  })

  // ---- activity feed: seed the last SEED_BLOCKS, then poll new blocks every 15 s
  const [feed, setFeed] = useState<Activity[]>([])
  const [feedErr, setFeedErr] = useState(false)
  const cursor = useRef<bigint | undefined>(undefined)
  useEffect(() => {
    if (!pc) return
    let stop = false
    cursor.current = undefined
    setFeed([])
    const tick = async () => {
      try {
        const to = await pc.getBlockNumber()
        const seed = cursor.current === undefined
        let from = seed ? (to > SEED_BLOCKS ? to - SEED_BLOCKS + 1n : 0n) : cursor.current! + 1n
        if (to - from > MAX_CATCHUP) from = to - MAX_CATCHUP
        if (from > to) return
        const acts = await readActivity(pc, sources, from, to)
        if (stop) return
        cursor.current = to
        setFeedErr(false)
        if (!acts.length) return
        setFeed((prev) => {
          const have = new Set(prev.map(activityKey))
          const fresh = acts.filter((a) => !have.has(activityKey(a)))
          return [...fresh, ...prev].slice(0, FEED_MAX)
        })
        // light the newest ones, oldest first, so a burst plays in order
        ;[...acts].slice(0, 8).reverse().forEach((a, i) => later(i * 420, () => {
          pulse(a.circuitId, a.source)
          if (a.source === 'agent') setCorePulse((n) => n + 1)
          if (a.source === 'arena') setArmPulse((p) => ({ ...p, arena: (p.arena ?? 0) + 1 }))
        }))
      } catch {
        if (!stop) setFeedErr(true)
      }
    }
    void tick()
    const h = window.setInterval(() => void tick(), POLL_MS)
    return () => {
      stop = true
      clearInterval(h)
    }
  }, [pc, sources, pulse])

  // ---- replay: walks the latest known inferences, one per beat (for the demo video)
  const [replaying, setReplaying] = useState(false)
  const replay = () => {
    if (replaying) return
    const steps: { id: bigint; source: Pulse['source']; core?: boolean }[] = []
    const seen = new Set<string>()
    const push = (id: bigint, source: Pulse['source'], core = false) => {
      const k = `${source}:${id}`
      if (seen.has(k) && !core) return
      seen.add(k)
      steps.push({ id, source, core })
    }
    for (const a of [...feed].slice(0, 10).reverse()) push(a.circuitId, a.source, a.source === 'agent')
    if (arenaQ.data && sources.arenaBot !== undefined) push(sources.arenaBot, 'arena')
    if (agent && sources.agentPolicy !== undefined) push(sources.agentPolicy, 'agent', true)
    // circuits that others reuse most, so the REF wires light up too
    const hubs = [...graph.down.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 3)
    for (const [, users] of hubs) if (users[0] !== undefined) push(users[0], 'replay')
    if (!steps.length) return
    setReplaying(true)
    steps.forEach((s, i) =>
      later(i * 1100, () => {
        pulse(s.id, s.source)
        if (s.core) setCorePulse((n) => n + 1)
        if (s.source === 'arena') setArmPulse((p) => ({ ...p, arena: (p.arena ?? 0) + 1 }))
      }),
    )
    later(steps.length * 1100 + 600, () => setReplaying(false))
  }

  // ---- zoom + fullscreen
  const [zoom, setZoom] = useState(1)
  const wrap = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  const [fakeFull, setFakeFull] = useState(false)
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === wrap.current)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  useEffect(() => {
    if (!fakeFull) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setFakeFull(false)
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [fakeFull])
  const toggleFull = () => {
    if (full) return void document.exitFullscreen?.()
    if (fakeFull) return setFakeFull(false)
    const el = wrap.current
    if (el?.requestFullscreen) el.requestFullscreen().catch(() => setFakeFull(true))
    else setFakeFull(true)
  }

  // ---- selection
  const [sel, setSel] = useState<string | undefined>()
  const selRow = sel ? byId.get(sel) : undefined
  const lastSeen = useMemo(() => {
    const m = new Map<string, Activity>()
    for (const a of feed) if (!m.has(a.circuitId.toString())) m.set(a.circuitId.toString(), a)
    return m
  }, [feed])
  const warm = useMemo(() => new Set(feed.slice(0, 12).map((a) => a.circuitId.toString())), [feed])

  const name = (row?: CircuitRow) => row?.label.name ?? ''
  const agoBlocks = (b: bigint) => (blockNumber !== undefined && blockNumber >= b ? Number(blockNumber - b) : undefined)

  if (!cfg) return <ToolCard title={t('pod.brain.title')}><p className="muted">{t('pod.noNet')}</p></ToolCard>

  const verdict = agent?.verdict
  const policyBlock = sources.agentPolicy !== undefined ? blocks.get(sources.agentPolicy.toString()) : undefined
  const arenaBlock = sources.arenaBot !== undefined ? blocks.get(sources.arenaBot.toString()) : undefined

  return (
    <>
      <div ref={wrap} className={`card pod-brain ${full || fakeFull ? 'pod-full' : ''}`}>
        <div className="pod-brain-bar">
          <div className="pod-brain-title">
            <span className="pod-live" aria-hidden />
            <span className="mono tiny">{t('pod.brain.live')}</span>
            <span className="tiny muted">{t('pod.brain.stats', { n: circuits?.length ?? 0, w: graph.edges.length })}</span>
          </div>
          <div className="pod-brain-ctl">
            <button type="button" className="btn small ghost" onClick={replay} disabled={replaying || !plan}>
              {replaying ? t('pod.brain.replaying') : t('pod.brain.replay')}
            </button>
            <button type="button" className="btn small ghost" onClick={() => setZoom((z) => Math.max(1, +(z - 0.25).toFixed(2)))} disabled={zoom <= 1} aria-label={t('pod.brain.zoomOut')} title={t('pod.brain.zoomOut')}>
              −
            </button>
            <span className="mono tiny pod-zoom">{Math.round(zoom * 100)}%</span>
            <button type="button" className="btn small ghost" onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} disabled={zoom >= 3} aria-label={t('pod.brain.zoomIn')} title={t('pod.brain.zoomIn')}>
              +
            </button>
            <button type="button" className="btn small ghost" onClick={toggleFull} aria-pressed={full || fakeFull}>
              {full || fakeFull ? t('pod.brain.exitFull') : t('pod.brain.full')}
            </button>
          </div>
        </div>

        <div className="pod-stage">
          {!plan ? (
            <div className="pod-stage-empty muted small">{error ? t('pod.brain.readFail') : isLoading ? t('pod.brain.loading') : t('pod.brain.empty')}</div>
          ) : (
            <svg
              className="pod-chip"
              viewBox={`0 0 ${plan.width} ${plan.height + 44}`}
              style={{ width: `${zoom * 100}%` }}
              role="group"
              aria-label={t('pod.brain.aria', { n: circuits?.length ?? 0 })}
            >
              <defs>
                <pattern id="pod-grid" width={plan.unit} height={plan.unit} patternUnits="userSpaceOnUse">
                  <path d={`M${plan.unit} 0H0V${plan.unit}`} fill="none" className="pod-gridline" />
                </pattern>
                <linearGradient id="pod-sweep" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="currentColor" stopOpacity="0" />
                  <stop offset="0.5" stopColor="currentColor" stopOpacity="0.07" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>

              {/* package + die */}
              <rect x={2} y={2} width={plan.width - 4} height={plan.height - 4} rx={6} className="pod-pkg" />
              <rect x={plan.unit / 2} y={plan.unit / 2} width={plan.width - plan.unit} height={plan.height - plan.unit} rx={3} className="pod-die" />
              <rect x={plan.unit / 2} y={plan.unit / 2} width={plan.width - plan.unit} height={plan.height - plan.unit} fill="url(#pod-grid)" />
              {Array.from({ length: Math.floor(plan.width / (plan.unit * 2)) }, (_, i) => (
                <g key={i} className="pod-pad">
                  <rect x={plan.unit * (1.5 + i * 2)} y={-1} width={plan.unit * 0.6} height={plan.unit * 0.45} />
                  <rect x={plan.unit * (1.5 + i * 2)} y={plan.height - plan.unit * 0.45 + 1} width={plan.unit * 0.6} height={plan.unit * 0.45} />
                </g>
              ))}
              <rect className="pod-sweep" x={plan.unit / 2} y={plan.unit / 2} width={plan.width - plan.unit} height={plan.height / 3} fill="url(#pod-sweep)" />

              {/* REF wires: dashes flow from the reused circuit into the one that REFs it */}
              <g className="pod-wires">
                {graph.edges.map((e) => {
                  const a = blocks.get(e.to.toString())
                  const b = blocks.get(e.from.toString())
                  if (!a || !b) return null
                  const d = wirePath(a, b)
                  const pa = pulses[e.to.toString()]?.n ?? 0
                  const pb = pulses[e.from.toString()]?.n ?? 0
                  const hot = sel === e.to.toString() || sel === e.from.toString()
                  return (
                    <g key={`${e.from}-${e.to}`}>
                      <path d={d} className={`pod-wire ${hot ? 'sel' : ''}`} />
                      {pa + pb > 0 && <path key={`${pa}-${pb}`} d={d} className="pod-wire-hot" />}
                    </g>
                  )
                })}
                {/* bus from the core (the agent) to its policy circuit, and the arena port to the bot */}
                {policyBlock && <BusWire from={plan.core} to={policyBlock} n={corePulse} cls="core" />}
                {arenaBlock && (
                  <BusWire from={{ x: plan.unit / 2, y: arenaBlock.y + arenaBlock.h / 2 - 1, w: 2, h: 2 }} to={arenaBlock} n={armPulse.arena ?? 0} cls="arena" />
                )}
              </g>

              {/* circuits */}
              <g className="pod-blocks">
                {plan.blocks.map((b) => {
                  const id = b.id.toString()
                  const row = byId.get(id)
                  if (!row) return null
                  const p = pulses[id]
                  const ups = graph.up.get(id) ?? []
                  const kind = row.nState > 0 ? 'latch' : ups.length || graph.ext.has(id) ? 'ref' : 'nand'
                  const seen = lastSeen.get(id)
                  return (
                    <g
                      key={id}
                      className={`pod-block ${kind} ${warm.has(id) ? 'warm' : ''} ${sel === id ? 'sel' : ''}`}
                      onClick={() => setSel((s) => (s === id ? undefined : id))}
                      role="button"
                      tabIndex={0}
                      aria-label={t('pod.brain.blockAria', { id, name: name(row), g: row.gateCount })}
                      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSel((s) => (s === id ? undefined : id)))}
                    >
                      <title>
                        {`#${id} ${name(row)} · ${t('pod.brain.gates', { n: row.gateCount })}${ups.length ? ` · REF ${ups.map((u) => `#${u}`).join(' ')}` : ''}${seen ? ` · ${t('pod.brain.lastBlock', { b: seen.blockNumber.toString() })}` : ''}`}
                      </title>
                      <rect x={b.x + 2} y={b.y + 2} width={b.w - 4} height={b.h - 4} rx={2} className="pod-cell" />
                      {b.units >= 3 && <Cells b={b} gates={row.gateCount} />}
                      <text x={b.x + 7} y={b.y + 16} className="pod-id">{`#${id}`}</text>
                      {b.units >= 4 && (
                        <text x={b.x + 7} y={b.y + b.h - 9} className="pod-name">
                          {clip(name(row), Math.floor((b.w - 12) / 6.4))}
                        </text>
                      )}
                      {b.units >= 3 && (
                        <text x={b.x + b.w - 7} y={b.y + 16} className="pod-gates" textAnchor="end">
                          {row.gateCount}
                        </text>
                      )}
                      {p && p.n > 0 && <rect key={p.n} x={b.x + 2} y={b.y + 2} width={b.w - 4} height={b.h - 4} rx={2} className={`pod-ring ${p.source}`} />}
                    </g>
                  )
                })}
              </g>

              {/* core: the agent's latest verdict */}
              <g className={`pod-core ${verdictClass(verdict)}`}>
                <rect x={plan.core.x + 4} y={plan.core.y + 4} width={plan.core.w - 8} height={plan.core.h - 8} rx={4} className="pod-core-box" />
                {corePulse > 0 && <rect key={corePulse} x={plan.core.x + 4} y={plan.core.y + 4} width={plan.core.w - 8} height={plan.core.h - 8} rx={4} className="pod-core-ring" />}
                <text x={plan.core.x + plan.core.w / 2} y={plan.core.y + 30} textAnchor="middle" className="pod-core-k">
                  {t('pod.brain.core', { id: sources.agentPolicy?.toString() ?? '?' })}
                </text>
                <text x={plan.core.x + plan.core.w / 2} y={plan.core.y + plan.core.h / 2 + 14} textAnchor="middle" className="pod-core-v">
                  {verdict !== undefined ? t(VERDICT_KEY[verdict] ?? 'pod.brain.abstain') : agentQ.isLoading ? '…' : '·'}
                </text>
                <text x={plan.core.x + plan.core.w / 2} y={plan.core.y + plan.core.h - 18} textAnchor="middle" className="pod-core-s">
                  {agent ? t('pod.brain.coreSub', { seq: agent.seq, ago: ago(t, agent.timestamp) }) : ''}
                </text>
              </g>

              {/* datasheet strip */}
              <text x={plan.unit} y={plan.height + 26} className="pod-strip">
                {t('pod.brain.strip', { n: circuits?.length ?? 0, g: (circuits ?? []).reduce((s, x) => s + x.gateCount, 0), w: graph.edges.length })}
              </text>
            </svg>
          )}
        </div>

        <div className="pod-legend tiny">
          <span><i className="pod-sw nand" />{t('pod.brain.lg.nand')}</span>
          <span><i className="pod-sw ref" />{t('pod.brain.lg.ref')}</span>
          <span><i className="pod-sw latch" />{t('pod.brain.lg.latch')}</span>
          <span><i className="pod-sw wire" />{t('pod.brain.lg.wire')}</span>
          <span><i className="pod-sw agent" />{t('pod.brain.lg.agent')}</span>
          <span><i className="pod-sw arena" />{t('pod.brain.lg.arena')}</span>
          {sources.oracle && <span><i className="pod-sw oracle" />{t('pod.brain.lg.oracle')}</span>}
        </div>
      </div>

      <section className="grid-2 tools-split pod-brain-below">
        <ToolCard title={selRow ? `#${selRow.id} ${name(selRow)}` : t('pod.brain.selTitle')}>
          {!selRow ? (
            <p className="muted small">{t('pod.brain.selHint')}</p>
          ) : (
            <div className="pod-sel">
              <div className="pod-kv"><span className="muted">{t('pod.brain.kv.gates')}</span><span className="mono">{selRow.gateCount}</span></div>
              <div className="pod-kv"><span className="muted">{t('pod.brain.kv.pins')}</span><span className="mono">{selRow.nIn} → {selRow.nOut}</span></div>
              <div className="pod-kv">
                <span className="muted">{t('pod.brain.kv.refs')}</span>
                <span className="mono">{(graph.up.get(sel!) ?? []).map((u) => `#${u}`).join(' ') || t('pod.brain.none')}{graph.ext.get(sel!) ? ` ${t('pod.brain.ext', { n: graph.ext.get(sel!)! })}` : ''}</span>
              </div>
              <div className="pod-kv"><span className="muted">{t('pod.brain.kv.usedBy')}</span><span className="mono">{(graph.down.get(sel!) ?? []).map((u) => `#${u}`).join(' ') || t('pod.brain.none')}</span></div>
              <div className="pod-kv">
                <span className="muted">{t('pod.brain.kv.last')}</span>
                <span className="mono">{lastSeen.get(sel!) ? t('pod.brain.lastBlock', { b: lastSeen.get(sel!)!.blockNumber.toString() }) : t('pod.brain.notSeen')}</span>
              </div>
              <div className="tools-inline">
                <a className="btn small" href={`#playground/${selRow.id}`}>{t('pod.brain.openInference')}</a>
                <a className="btn small ghost" href={`#models/${selRow.id}`}>{t('pod.brain.openModel')}</a>
                <button type="button" className="btn small ghost" onClick={() => pulse(selRow.id, 'replay')}>{t('pod.brain.pulse')}</button>
              </div>
            </div>
          )}
        </ToolCard>

        <ToolCard title={t('pod.brain.feedTitle')} aside={<span className="tiny muted">{t('pod.brain.poll')}</span>}>
          {feedErr && <p className="tiny tools-warn">{t('pod.brain.feedFail')}</p>}
          {feed.length === 0 ? (
            <p className="muted small">
              {t('pod.brain.feedEmpty', { n: SEED_BLOCKS.toString() })}
              {agent ? ` ${t('pod.brain.feedAgent', { seq: agent.seq, b: agent.blockNumber.toString() })}` : ''}
            </p>
          ) : (
            <ul className="pod-feed">
              {feed.slice(0, 12).map((a) => {
                const n = agoBlocks(a.blockNumber)
                return (
                  <li key={activityKey(a)}>
                    <span className={`pod-src ${a.source}`}>{t(`pod.src.${a.source}` as Key)}</span>
                    <button type="button" className="pod-feed-c mono" onClick={() => setSel(a.circuitId.toString())}>
                      #{a.circuitId.toString()} {clip(name(byId.get(a.circuitId.toString())), 22)}
                    </button>
                    {a.verdict !== undefined && <span className={`pod-v ${verdictClass(a.verdict)}`}>{t(VERDICT_KEY[a.verdict] ?? 'pod.brain.abstain')}</span>}
                    <span className="tiny muted mono">{n !== undefined ? t('pod.brain.blocksAgo', { n }) : a.blockNumber.toString()}</span>
                    <a className="tiny" href={verifyHref(a.tx)} title={a.tx}>{t('pod.brain.verify')} {shortHash(a.tx)}</a>
                  </li>
                )
              })}
            </ul>
          )}
        </ToolCard>
      </section>
    </>
  )
}

/** A few lit gate "cells" inside a block, so big circuits read as dense silicon. Deterministic per block. */
function Cells({ b, gates }: { b: FloorBlock; gates: number }) {
  const n = Math.min(b.units * b.units * 2, Math.max(4, Math.round(Math.sqrt(gates) * 2)))
  const pad = 8
  const top = 22
  const w = b.w - pad * 2
  const h = b.h - top - (b.units >= 4 ? 22 : 8)
  if (w <= 0 || h <= 0) return null
  const cols = Math.max(2, Math.round(Math.sqrt((n * w) / h)))
  const rows = Math.max(1, Math.ceil(n / cols))
  const cw = w / cols
  const ch = h / rows
  const s = Math.max(1.5, Math.min(cw, ch) * 0.42)
  const out = []
  for (let i = 0; i < n; i++) {
    const cx = b.x + pad + (i % cols) * cw + cw / 2
    const cy = b.y + top + Math.floor(i / cols) * ch + ch / 2
    out.push(<rect key={i} x={cx - s / 2} y={cy - s / 2} width={s} height={s} className="pod-gate" style={{ animationDelay: `${((i * 37) % 23) / 10}s` }} />)
  }
  return <g>{out}</g>
}

function BusWire({ from, to, n, cls }: { from: { x: number; y: number; w: number; h: number }; to: FloorBlock; n: number; cls: string }) {
  const d = wirePath({ id: 0n, units: 0, ...from }, to, 0.08)
  return (
    <g>
      <path d={d} className={`pod-bus ${cls}`} />
      {n > 0 && <path key={n} d={d} className={`pod-bus-hot ${cls}`} />}
    </g>
  )
}

const clip = (s: string, n: number) => (n <= 1 ? '' : s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s)

function ago(t: ReturnType<typeof useT>, ts: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts))
  if (s < 60) return t('pod.ago.s', { n: s })
  if (s < 3600) return t('pod.ago.m', { n: Math.floor(s / 60) })
  if (s < 86400) return t('pod.ago.h', { n: Math.floor(s / 3600) })
  return t('pod.ago.d', { n: Math.floor(s / 86400) })
}
