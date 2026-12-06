import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { encodeFunctionData, type Address, type Hex, type PublicClient } from 'viem'
import { bitsOf, run, truthTable as localTable, type Program } from '@cerebr/sdk'
import { circuitsAbi, packBits, unpackBits, type Bit } from '@cerebr/sdk/tapeout'
import { useCircuits, useNet, type CircuitRow } from '../hooks/useCpu.ts'
import { useDebounced } from '../hooks/useDebounced.ts'
import { href } from '../hooks/useRoute.ts'
import { loadProgram, TAPEOUT } from '../lib/cerebr.ts'
import { errorMessage } from '../lib/errors.ts'
import { DieShot } from '../components/DieShot.tsx'
import { Pins } from '../components/ui.tsx'
import { GateAnimation } from '../components/GateAnimation.tsx'
import { useI18n, type Key } from '../i18n/index.tsx'
import { useCircuitText } from '../i18n/circuits.ts'

const programCaches = new Map<string, Map<string, Promise<Program>>>()
const cacheFor = (chainId: number) => {
  const k = String(chainId)
  if (!programCaches.has(k)) programCaches.set(k, new Map())
  return programCaches.get(k)!
}

/**
 * An image input: pins named r<row>c<col>, row-major (bit = cols·row + col), as the catalog line
 * detector (3×3) and Train's pixel presets (3×3, 4×4) name them. Returns the grid size, else undefined.
 */
type Grid = { rows: number; cols: number }
function gridOf(labels: string[]): Grid | undefined {
  const m = /^r(\d+)c(\d+)$/.exec(labels[labels.length - 1] ?? '')
  if (!m) return undefined
  const rows = Number(m[1]) + 1
  const cols = Number(m[2]) + 1
  if (rows < 2 || cols < 2 || rows > 8 || cols > 8 || rows * cols !== labels.length) return undefined
  return labels.every((l, i) => l === `r${Math.floor(i / cols)}c${i % cols}`) ? { rows, cols } : undefined
}

/** Presets drawn for any grid size: the middle row, the middle column, the diagonal, a cross, an L. */
function gridPresets({ rows, cols }: Grid): [Key, number[]][] {
  const mr = Math.floor((rows - 1) / 2)
  const mc = Math.floor((cols - 1) / 2)
  const draw = (on: (r: number, c: number) => boolean) => Array.from({ length: rows * cols }, (_, i) => (on(Math.floor(i / cols), i % cols) ? 1 : 0))
  return [
    ['pg.grid.row', draw((r) => r === mr)],
    ['pg.grid.column', draw((_, c) => c === mc)],
    ['pg.grid.diagonal', draw((r, c) => r === c)],
    ['pg.grid.cross', draw((r, c) => r === mr || c === mc)],
    ['pg.grid.l', draw((r, c) => c === 0 || r === rows - 1)],
    ['pg.grid.clear', draw(() => false)],
  ]
}

export function PlaygroundView({ circuitId }: { circuitId?: string }) {
  const { circuits, isLoading } = useCircuits()
  const { t, rich } = useI18n()
  const selected = useMemo(() => {
    if (!circuits?.length) return undefined
    return (
      circuits.find((c) => c.id.toString() === circuitId) ??
      circuits.find((c) => c.label.catalogId === 'line-detector') ??
      circuits.find((c) => c.label.catalogId === 'xor-net') ??
      circuits[circuits.length - 1]
    )
  }, [circuits, circuitId])

  return (
    <>
      <section className="hero">
        <h1>{rich('pg.title', { em: (c) => <span className="grad">{c}</span> })}</h1>
        <p className="muted">{rich('pg.lede')}</p>
      </section>
      {isLoading ? (
        <div className="skeleton" style={{ height: 360 }} />
      ) : !selected ? (
        <div className="card notice">
          <h2>{t('pg.none')}</h2>
          <p className="muted">{rich('pg.noneBody', { a: (x) => <a href={href('studio')}>{x}</a> })}</p>
        </div>
      ) : (
        <Bench key={selected.id.toString()} c={selected} all={circuits!} />
      )}
    </>
  )
}

function Bench({ c, all }: { c: CircuitRow; all: CircuitRow[] }) {
  const { chainId, cfg, pc } = useNet()
  const prog = useQuery({
    queryKey: ['cerebr', 'program', chainId, cfg?.circuits, c.id.toString()],
    enabled: !!pc && !!cfg,
    staleTime: Infinity,
    queryFn: () => loadProgram(pc!, cfg!.circuits, c.id, cacheFor(chainId), c),
  })
  const [bits, setBits] = useState<number[]>(() => defaultInputs(c))
  const sequential = c.nState > 0
  const { t } = useI18n()
  const ct = useCircuitText()
  const toggle = (i: number) => setBits((b) => b.map((v, j) => (j === i ? (v ? 0 : 1) : v)))
  const grid = gridOf(c.label.inputs)

  return (
    <>
      <section className="grid-2 bench">
        <div className="card">
          <div className="card-head">
            <h2>{t('pg.circuit')}</h2>
            <select className="select" value={c.id.toString()} onChange={(e) => (window.location.hash = href('playground', e.target.value))}>
              {all.map((x) => (
                <option key={x.id.toString()} value={x.id.toString()}>
                  #{x.id.toString()} · {ct.name(x.label.name)}
                </option>
              ))}
            </select>
          </div>
          <div className="bench-top">
            <div className="bench-art">
              <DieShot netlist={c.netlist} nIn={c.nIn} nOut={c.nOut} title={ct.name(c.label.name)} subtitle={`CEREBR · #${c.id}`} circuitId={c.id} />
            </div>
            <div className="bench-info small">
              <b>{ct.name(c.label.name)}</b>
              {c.label.description && <p className="muted">{ct.description(c.label.description)}</p>}
              <p className="mono muted">
                {t(c.gateCount === 1 ? 'pg.specsOne' : 'pg.specs', { i: c.nIn, o: c.nOut, g: c.gateCount })}
                {c.nState ? t('pg.stateBits', { n: c.nState }) : ''}
              </p>
            </div>
          </div>
          <div className="tiny muted pins-head">{sequential ? t('pg.inputsSeq') : t('pg.inputsComb')}</div>
          {grid ? <PixelGrid grid={grid} bits={bits} onChange={setBits} /> : <Pins labels={ct.pins(c.label.inputs)} bits={bits} onToggle={toggle} />}
        </div>
        {sequential ? <Clocked c={c} prog={prog.data} inputs={bits} /> : <Evaluated c={c} prog={prog.data} inputs={bits} />}
      </section>
      {!sequential && c.nIn <= 10 && <Exhaustive c={c} prog={prog.data} />}
    </>
  )
}

function defaultInputs(c: CircuitRow): number[] {
  const grid = gridOf(c.label.inputs)
  if (grid) return gridPresets(grid)[0][1]
  return Array(c.nIn).fill(0).map((_, i) => (i === 0 ? 1 : 0))
}

function PixelGrid({ grid, bits, onChange }: { grid: Grid; bits: number[]; onChange: (b: number[]) => void }) {
  const { t } = useI18n()
  const { rows, cols } = grid
  const presets = useMemo(() => gridPresets(grid), [rows, cols]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="pixels-wrap">
      <div className="pixels" role="grid" aria-label={t('pg.gridAria', { r: rows, c: cols })} data-cols={cols} style={{ ['--cols' as string]: cols }}>
        {bits.map((b, i) => (
          <button
            key={i}
            className={`px ${b ? 'on' : ''}`}
            aria-pressed={!!b}
            aria-label={t('pg.pxAria', { r: Math.floor(i / cols), c: i % cols })}
            onClick={() => onChange(bits.map((v, j) => (j === i ? (v ? 0 : 1) : v)))}
          />
        ))}
      </div>
      <div className="chips">
        {presets.map(([l, p]) => (
          <button key={l} className="chip" onClick={() => onChange(p)}>
            {t(l)}
          </button>
        ))}
        <button className="chip" onClick={() => onChange(Array.from({ length: rows * cols }, () => (Math.random() < 0.45 ? 1 : 0)))}>
          {t('pg.grid.random')}
        </button>
      </div>
    </div>
  )
}

/** Gas a view call would use if sent as a transaction (eth_estimateGas, includes the 21k base). */
const viewGas = (pc: PublicClient, to: Address, data: Hex) => pc.estimateGas({ to, data } as Parameters<PublicClient["estimateGas"]>[0]).catch(() => undefined)

type OnchainResult = { outputs: Bit[]; ret: Hex; gas?: bigint; ms: number }

async function evalOnchain(pc: PublicClient, circuits: Address, id: bigint, inputs: number[], nOut: number): Promise<OnchainResult> {
  const args = [id, packBits(inputs)] as const
  const t0 = performance.now()
  const ret = await pc.readContract({ address: circuits, abi: circuitsAbi, functionName: 'eval', args })
  const ms = performance.now() - t0
  const gas = await viewGas(pc, circuits, encodeFunctionData({ abi: circuitsAbi, functionName: 'eval', args }))
  return { outputs: unpackBits(ret, nOut), ret, gas, ms }
}

function Evaluated({ c, prog, inputs }: { c: CircuitRow; prog?: Program; inputs: number[] }) {
  const { chainId, cfg, pc } = useNet()
  const key = useDebounced(inputs.join(''), 180)
  const q = useQuery({
    queryKey: ['cerebr', 'eval', chainId, cfg?.circuits, c.id.toString(), key],
    enabled: !!pc && !!cfg,
    staleTime: Infinity,
    queryFn: () => evalOnchain(pc!, cfg!.circuits, c.id, key.split('').map(Number), c.nOut),
  })
  const local = useMemo(() => (prog ? Array.from(run(prog, [], inputs).outputs) : undefined), [prog, inputs])
  const stale = key !== inputs.join('')
  const match = q.data && local && !stale ? q.data.outputs.every((v, i) => v === local[i]) : undefined
  const { t } = useI18n()
  const ct = useCircuitText()
  // ---- ANIMATION (owned by the Market + Animation engineer): the "Animate" toggle state.
  const [animate, setAnimate] = useState(false)
  // ---- /ANIMATION
  const [why, setWhy] = useState(false)
  const answered = !!q.data && !stale
  return (
    <div className="card result">
      <div className="card-head">
        <h2>{t('pg.result')}</h2>
        {match !== undefined && <span className={`pill ${match ? 'on' : 'bad'}`}>{match ? t('pg.match') : t('pg.mismatch')}</span>}
        {/* ---- ANIMATION: toggle */}
        <button className={`chip anim-toggle ${animate ? 'on' : ''}`} aria-pressed={animate} title={t('anim.toggleTitle')} onClick={() => setAnimate((a) => !a)}>
          {t('anim.toggle')}
        </button>
        {/* ---- /ANIMATION */}
        {answered && prog && (
          <button className={`chip anim-toggle ${why ? 'on' : ''}`} aria-pressed={why} aria-expanded={why} title={t('anim.why.title')} onClick={() => setWhy((w) => !w)}>
            {t('anim.why.toggle')}
          </button>
        )}
      </div>
      <Outputs c={c} bits={q.data?.outputs} />
      {/* ---- ANIMATION: components/GateAnimation.tsx */}
      {animate && <GateAnimation c={c} prog={prog} inputs={inputs} outputs={stale ? undefined : q.data?.outputs} />}
      {/* ---- /ANIMATION */}
      {why && answered && prog && <Why c={c} prog={prog} inputs={inputs} animate={animate} onAnimate={() => setAnimate(true)} />}
      <div className="compare">
        <div>
          <div className="tiny muted">{t('pg.onchainEval')}</div>
          {q.error ? (
            <div className="error small">{errorMessage(q.error)}</div>
          ) : (
            <Pins labels={ct.pins(c.label.outputs)} bits={q.data?.outputs ?? []} kind="out" compare={local} />
          )}
        </div>
        <div>
          <div className="tiny muted">{t('pg.localSim')}</div>
          <Pins labels={ct.pins(c.label.outputs)} bits={local ?? []} kind="out" />
        </div>
      </div>
      <dl className="quote">
        <div className="row">
          <dt>{t('pg.gasUsed')}</dt>
          <dd className="mono">{q.data?.gas !== undefined ? q.data.gas.toLocaleString('en-US') : q.isFetching ? '…' : '-'}</dd>
        </div>
        <div className="row">
          <dt>{t('pg.roundTrip')}</dt>
          <dd className="mono">{q.data ? `${q.data.ms.toFixed(0)} ms` : '…'}</dd>
        </div>
        <div className="row">
          <dt>{t('pg.calldata')}</dt>
          <dd className="mono">
            eval({c.id.toString()}, {packBits(inputs)}) → {q.data?.ret ?? '…'}
          </dd>
        </div>
      </dl>
      <p className="tiny muted">{t('pg.viewNote')}</p>
    </div>
  )
}

/** Per-gate rows up to this many elements; above it the "Why" view summarises by logic layer. */
const WHY_GATE_ROWS = 40

type WhyRow = { k: number; op: 'NAND' | 'LATCH' | 'REF'; ref?: bigint; ins: number[]; outs: number[]; level: number }

/**
 * "Why this answer?": which inputs were 1, which inputs decide the answer (flipping one alone changes
 * an output), and which gates fired (output 1), every signal from the SDK simulator on the same
 * netlist the onchain eval() ran. Small circuits list every gate; big ones get a per-layer summary.
 */
function Why({ c, prog, inputs, animate, onAnimate }: { c: CircuitRow; prog: Program; inputs: number[]; animate: boolean; onAnimate: () => void }) {
  const { t } = useI18n()
  const ct = useCircuitText()
  const pins = ct.pins(c.label.inputs)
  const res = useMemo(() => {
    try {
      const r0 = run(prog, [], inputs)
      const sig = r0.signals
      const base = Array.from(r0.outputs).join('')
      const level = new Int32Array(prog.nSignals)
      const owner = new Map<number, number>()
      const rows: WhyRow[] = []
      let p = 2 + prog.nIn
      prog.elements.forEach((pe, k) => {
        const el = pe.el
        if (el.op === 0) {
          level[p] = 1 + Math.max(level[el.a], level[el.b])
          owner.set(p, k)
          rows.push({ k, op: 'NAND', ins: [el.a, el.b], outs: [p], level: level[p++] })
        } else if (el.op === 1) {
          level[p] = 1
          owner.set(p, k)
          rows.push({ k, op: 'LATCH', ins: [], outs: [p], level: level[p++] })
        } else {
          const lv = 1 + Math.max(0, ...el.ins.map((x) => level[x]))
          const outs: number[] = []
          for (let i = 0; i < el.nOut; i++) (level[p] = lv, owner.set(p, k), outs.push(p++))
          rows.push({ k, op: 'REF', ref: 'circuitId' in el.target ? el.target.circuitId : undefined, ins: el.ins, outs, level: lv })
        }
      })
      // Sensitivity: flip each input alone and re-run the simulator (cheap: nIn runs of the netlist).
      const decisive = prog.nIn <= 64 ? inputs.map((_, i) => Array.from(run(prog, [], inputs.map((v, j) => (j === i ? (v ? 0 : 1) : v))).outputs).join('') !== base) : undefined
      const depth = Math.max(1, ...rows.map((r) => r.level))
      const layers = Array.from({ length: depth }, (_, i) => ({ level: i + 1, n: 0, fired: 0 }))
      for (const r of rows) {
        const L = layers[r.level - 1]
        L.n += r.outs.length
        L.fired += r.outs.filter((o) => sig[o]).length
      }
      return { sig, rows, owner, decisive, layers, depth }
    } catch {
      return undefined
    }
  }, [prog, inputs])
  if (!res) return <div className="banner info small">{t('anim.error')}</div>
  const { sig, rows, owner, decisive, layers, depth } = res
  const pin = (i: number) => pins[i] ?? `in${i}`
  const name = (s: number) => (s < 2 ? String(s) : s < 2 + prog.nIn ? pin(s - 2) : `g${owner.get(s) ?? s}`)
  const on = inputs.map((v, i) => (v ? i : -1)).filter((i) => i >= 0)
  const dec = decisive ? decisive.map((d, i) => (d ? i : -1)).filter((i) => i >= 0) : undefined
  const fired = rows.reduce((n, r) => n + r.outs.filter((o) => sig[o]).length, 0)
  const total = rows.reduce((n, r) => n + r.outs.length, 0)
  return (
    <div className="why" style={{ display: 'grid', gap: 10, margin: '12px 0' }}>
      <div>
        <div className="tiny muted pins-head">{t('anim.why.inputsOn')}</div>
        <div className="chips">
          {on.length ? (
            on.map((i) => (
              <span key={i} className="pill on">
                {pin(i)}
              </span>
            ))
          ) : (
            <span className="tiny muted">{t('anim.why.noneOn')}</span>
          )}
        </div>
      </div>
      {dec && (
        <div>
          <div className="tiny muted pins-head">{t('anim.why.decisive')}</div>
          <div className="chips">
            {dec.length ? (
              dec.map((i) => (
                <span key={i} className={`pill ${inputs[i] ? 'on' : ''}`}>
                  {pin(i)}={inputs[i]}
                </span>
              ))
            ) : (
              <span className="tiny muted">{t('anim.why.noDecisive')}</span>
            )}
          </div>
        </div>
      )}
      <div className="tiny muted pins-head">
        {rows.length <= WHY_GATE_ROWS ? t('anim.why.gates', { fired, n: total }) : t('anim.why.layers', { fired, n: total, d: depth })}
      </div>
      <div className="tt-scroll">
        {rows.length <= WHY_GATE_ROWS ? (
          <table className="tt">
            <thead>
              <tr>
                <th>{t('anim.why.th.gate')}</th>
                <th>{t('anim.why.th.op')}</th>
                <th>{t('anim.why.th.ins')}</th>
                <th>{t('anim.why.th.layer')}</th>
                <th className="out">{t('anim.why.th.out')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.k}>
                  <td>g{r.k}</td>
                  <td>{r.op === 'REF' ? t('anim.why.ref', { id: r.ref?.toString() ?? '?' }) : r.op}</td>
                  <td>{r.ins.map((x) => `${name(x)}=${sig[x]}`).join(', ') || '-'}</td>
                  <td>{r.level}</td>
                  <td className={r.outs.some((o) => sig[o]) ? 'one' : ''}>{r.outs.map((o) => sig[o]).join('')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="tt">
            <thead>
              <tr>
                <th>{t('anim.why.th.layer')}</th>
                <th>{t('anim.why.th.count')}</th>
                <th className="out">{t('anim.why.th.fired')}</th>
                <th>%</th>
              </tr>
            </thead>
            <tbody>
              {layers.map((L) => (
                <tr key={L.level}>
                  <td>{L.level}</td>
                  <td>{L.n}</td>
                  <td className={L.fired ? 'one' : ''}>{L.fired}</td>
                  <td>{L.n ? Math.round((100 * L.fired) / L.n) : 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="tiny muted">
        {t('anim.why.note')}{' '}
        {!animate && (
          <button className="chip" onClick={onAnimate}>
            {t('anim.why.animate')}
          </button>
        )}
      </p>
    </div>
  )
}

/** Named outputs, big: lit when 1 (e.g. horizontal / vertical / diagonal for the line detector). */
function Outputs({ c, bits }: { c: CircuitRow; bits?: number[] }) {
  const ct = useCircuitText()
  return (
    <div className="outputs">
      {c.label.outputs.map((l, i) => (
        <span key={i} className={`out-chip ${bits?.[i] ? 'on' : ''}`}>
          {ct.pin(l)}
        </span>
      ))}
    </div>
  )
}

type Tick = { t: number; inputs: number[]; state: number[]; outputs: number[]; local: number[]; next: number[] }

function Clocked({ c, prog, inputs }: { c: CircuitRow; prog?: Program; inputs: number[] }) {
  const { cfg, pc } = useNet()
  const [state, setState] = useState<number[]>(() => Array(c.nState).fill(0))
  const [ticks, setTicks] = useState<Tick[]>([])
  const [err, setErr] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [gas, setGas] = useState<bigint>()
  const { t } = useI18n()
  const last = ticks[0]
  // ---- ANIMATION (owned by the Market + Animation engineer): the "Animate" toggle for stateful circuits.
  const [animate, setAnimate] = useState(false)
  // ---- /ANIMATION

  async function clock() {
    if (!pc || !cfg || !prog) return
    setBusy(true)
    setErr(undefined)
    try {
      const args = [c.id, packBits(state), packBits(inputs)] as const
      const [ns, out] = await pc.readContract({ address: cfg.circuits, abi: circuitsAbi, functionName: 'step', args })
      viewGas(pc, cfg.circuits, encodeFunctionData({ abi: circuitsAbi, functionName: 'step', args })).then(setGas)
      const local = run(prog, state, inputs)
      const next = unpackBits(ns, c.nState)
      setTicks((ts) => [{ t: ts.length, inputs, state, outputs: unpackBits(out, c.nOut), local: Array.from(local.outputs), next }, ...ts].slice(0, 12))
      setState(next)
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    setTicks([])
  }, [c.id])

  const stateLabels = c.label.catalogId === 'spiking-neuron' ? ['p0', 'p1'] : Array.from({ length: c.nState }, (_, i) => `s${i}`)
  const allMatch = ticks.every((t) => t.outputs.every((v, i) => v === t.local[i]))
  return (
    <div className="card result">
      <div className="card-head">
        <h2>{t('pg.clocked')}</h2>
        {ticks.length > 0 && <span className={`pill ${allMatch ? 'on' : 'bad'}`}>{allMatch ? t('pg.match') : t('pg.mismatch')}</span>}
        {/* ---- ANIMATION: toggle */}
        <button className={`chip anim-toggle ${animate ? 'on' : ''}`} aria-pressed={animate} title={t('anim.toggleTitle')} onClick={() => setAnimate((a) => !a)}>
          {t('anim.toggle')}
        </button>
        {/* ---- /ANIMATION */}
      </div>
      <Outputs c={c} bits={last?.outputs} />
      {/* ---- ANIMATION: the last onchain step (its inputs, carried state and outputs), else the current state in the simulator */}
      {animate &&
        (last ? (
          <GateAnimation c={c} prog={prog} inputs={last.inputs} state={last.state} outputs={last.outputs} seq />
        ) : (
          <GateAnimation c={c} prog={prog} inputs={inputs} state={state} seq />
        ))}
      {/* ---- /ANIMATION */}
      <div className="tiny muted pins-head">{t('pg.stateCarried')}</div>
      <Pins labels={stateLabels} bits={state} kind="out" />
      <div className="btn-row">
        <button className="btn primary" disabled={busy || !prog} onClick={clock}>
          {busy ? t('pg.stepping') : t('pg.clock')}
        </button>
        <button
          className="btn ghost"
          onClick={() => {
            setState(Array(c.nState).fill(0))
            setTicks([])
          }}
        >
          {t('pg.reset')}
        </button>
      </div>
      {err && <div className="error small">{err}</div>}
      {ticks.length > 0 && (
        <table className="tt mono small trace">
          <thead>
            <tr>
              <th>t</th>
              <th>{t('pg.th.inputs')}</th>
              <th>{t('pg.th.state')}</th>
              <th>{t('pg.th.chain')}</th>
              <th>{t('pg.th.local')}</th>
            </tr>
          </thead>
          <tbody>
            {ticks.map((k) => (
              <tr key={k.t}>
                <td className="muted">{k.t}</td>
                <td>{k.inputs.join('')}</td>
                <td>{k.state.join('')}</td>
                <td className={`out ${k.outputs.some(Boolean) ? 'one' : ''}`}>{k.outputs.join('')}</td>
                <td>{k.local.join('')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="tiny muted">
        {t('pg.stepNote')}
        {gas !== undefined ? t('pg.lastStep', { gas: gas.toLocaleString('en-US') }) : ''}
      </p>
    </div>
  )
}

function Exhaustive({ c, prog }: { c: CircuitRow; prog?: Program }) {
  const { cfg, pc } = useNet()
  const [res, setRes] = useState<{ rows: number; ok: number; ms: number } | { error: string }>()
  const [busy, setBusy] = useState(false)
  const rows = 1 << c.nIn
  const { t } = useI18n()

  async function verify() {
    if (!pc || !cfg || !prog) return
    setBusy(true)
    setRes(undefined)
    const t0 = performance.now()
    try {
      const want = localTable(prog)
      let ok = 0
      // Chunked so each eth_call stays well under public RPC gas caps.
      for (let from = 0; from < rows; from += 64) {
        const ks = Array.from({ length: Math.min(64, rows - from) }, (_, i) => from + i)
        const out = await pc.multicall({
          allowFailure: false,
          multicallAddress: TAPEOUT.multicall3,
          contracts: ks.map((k) => ({ address: cfg.circuits, abi: circuitsAbi, functionName: 'eval', args: [c.id, packBits(bitsOf(k, c.nIn))] }) as const),
        })
        out.forEach((r, i) => {
          const got = unpackBits(r as Hex, c.nOut)
          if (got.every((v, j) => v === want[ks[i]][j])) ok++
        })
      }
      setRes({ rows, ok, ms: performance.now() - t0 })
    } catch (e) {
      setRes({ error: errorMessage(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card exhaustive">
      <div className="card-head">
        <h2>{t('pg.verify')}</h2>
        <button className="btn small" disabled={busy || !prog} onClick={verify}>
          {busy ? t('pg.evaluating') : t('pg.runAll', { n: rows })}
        </button>
      </div>
      <p className="small muted">{t('pg.verifyBody', { n: rows })}</p>
      {res && 'error' in res && <div className="error small">{res.error}</div>}
      {res && 'ok' in res && (
        <div className={res.ok === res.rows ? 'ok' : 'error'}>
          {res.ok === res.rows ? '✓' : '✕'} {t('pg.verifyRes', { ok: res.ok, rows: res.rows, s: (res.ms / 1000).toFixed(1) })}
        </div>
      )}
    </section>
  )
}
