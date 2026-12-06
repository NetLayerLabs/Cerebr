import { useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useConnection, useGasPrice } from 'wagmi'
import { encodeHex, evalBits, fromHex, prepare, type Program } from '@cerebr/sdk'
import { evalGas, scanNetlist, tapeoutGas } from '@cerebr/sdk/tapeout'
import { useCircuits, useCpu, useNet, type CircuitRow } from '../../hooks/useCpu.ts'
import { useTx } from '../../hooks/useTx.ts'
import { useT } from '../../i18n/index.tsx'
import { useCircuitText } from '../../i18n/circuits.ts'
import { errorMessage } from '../../lib/errors.ts'
import { fmt } from '../../lib/format.ts'
import { findTapedOut, flatGates, loadProgram, tapedOutId, tapeoutTx } from '../../lib/cerebr.ts'
import {
  MAX_COMPOSE_INPUTS,
  bitsToString,
  composeNetlist,
  depths,
  newBlock,
  outputsOfLast,
  parseWire,
  removeBlock,
  resizeInputs,
  sourcesFor,
  usedIds,
  wireKey,
  type Composition,
  type Wire,
} from '../../lib/tools.ts'
import { Pins, Row } from '../ui.tsx'
import { TruthTable } from '../TruthTable.tsx'
import { Code, ToolCard } from './common.tsx'

const EMPTY: Composition = { nIn: 2, blocks: [], outputs: [] }
function WireSelect({ value, sources, onChange, label, text }: { value: Wire; sources: Wire[]; onChange: (w: Wire) => void; label: string; text: (w: Wire) => string }) {
  return (
    <select className="select tools-wire" aria-label={label} value={wireKey(value)} onChange={(e) => onChange(parseWire(e.target.value))}>
      {sources.map((s) => (
        <option key={wireKey(s)} value={wireKey(s)}>
          {text(s)}
        </option>
      ))}
    </select>
  )
}

const sameWires = (a: Wire[], b: Wire[]) => a.length === b.length && a.every((w, i) => wireKey(w) === wireKey(b[i]))

/**
 * Visual network composer: stack circuits that are already on the CPU as REF blocks, wire each
 * block's pins to network inputs or earlier blocks, and get a REF-only netlist (no transistors).
 */
export function ComposeTool() {
  const t = useT()
  const ct = useCircuitText()
  const { cfg, pc, chainId } = useNet()
  const { cpu } = useCpu()
  const { circuits, index, isLoading } = useCircuits()
  const { isConnected } = useConnection()
  const { data: gasPrice } = useGasPrice({ chainId })
  const { send, busy } = useTx()
  const [comp, setComp] = useState<Composition>(EMPTY)
  const [x, setX] = useState<number[]>([0, 0])
  const [pick, setPick] = useState('')
  const [made, setMade] = useState<bigint>()
  const cache = useRef(new Map<string, Promise<Program>>())

  // Only combinational circuits can be evaluated (eval() reverts on latches), so only those are offered.
  const usable = useMemo(() => (circuits ?? []).filter((c) => c.nState === 0 && c.nIn <= 255 && c.nOut <= 255), [circuits])
  const byId = useMemo(() => new Map((circuits ?? []).map((c) => [c.id.toString(), c])), [circuits])
  const byCatalog = (id: string) => usable.find((c) => c.label.catalogId === id)

  const update = (next: Composition) => {
    // Outputs follow the last block until the user picks them by hand.
    const auto = sameWires(comp.outputs, outputsOfLast(comp))
    setComp(auto ? { ...next, outputs: outputsOfLast(next) } : next)
    setMade(undefined)
  }
  const setInputs = (n: number) => {
    const nIn = Math.max(1, Math.min(MAX_COMPOSE_INPUTS, n || 1))
    setComp((c) => resizeInputs(c, nIn))
    setX((v) => Array.from({ length: nIn }, (_, i) => v[i] ?? 0))
    setMade(undefined)
  }
  const add = (row: CircuitRow) => update({ ...comp, blocks: [...comp.blocks, newBlock(comp, row.id, row.nIn, row.nOut)] })
  const setPin = (k: number, p: number, w: Wire) =>
    update({ ...comp, blocks: comp.blocks.map((b, i) => (i === k ? { ...b, ins: b.ins.map((v, j) => (j === p ? w : v)) } : b)) })
  const setOut = (i: number, w: Wire) => {
    setComp({ ...comp, outputs: comp.outputs.map((v, j) => (j === i ? w : v)) })
    setMade(undefined)
  }

  const preset = (kind: 'xor' | 'and3') => {
    const and = byCatalog('and-neuron')
    const or = byCatalog('or-neuron')
    const nand = byCatalog('nand-neuron')
    if (kind === 'xor' && and && or && nand) {
      const blk = (r: CircuitRow, ins: Wire[]) => ({ circuitId: r.id, nIn: r.nIn, nOut: r.nOut, ins })
      const c: Composition = {
        nIn: 2,
        blocks: [
          blk(or, [{ kind: 'in', i: 0 }, { kind: 'in', i: 1 }]),
          blk(nand, [{ kind: 'in', i: 0 }, { kind: 'in', i: 1 }]),
          blk(and, [{ kind: 'blk', b: 0, o: 0 }, { kind: 'blk', b: 1, o: 0 }]),
        ],
        outputs: [{ kind: 'blk', b: 2, o: 0 }],
      }
      setComp(c)
      setX([1, 0])
    } else if (kind === 'and3' && and) {
      const blk = (ins: Wire[]) => ({ circuitId: and.id, nIn: and.nIn, nOut: and.nOut, ins })
      setComp({
        nIn: 3,
        blocks: [blk([{ kind: 'in', i: 0 }, { kind: 'in', i: 1 }]), blk([{ kind: 'blk', b: 0, o: 0 }, { kind: 'in', i: 2 }])],
        outputs: [{ kind: 'blk', b: 1, o: 0 }],
      })
      setX([1, 1, 1])
    }
    setMade(undefined)
  }

  const compiled = useMemo(() => {
    if (!cfg || !comp.blocks.length) return undefined
    try {
      const nl = composeNetlist(comp, cfg.circuits)
      const hex = encodeHex(nl)
      return { nl, hex, stats: scanNetlist(hex, nl.nIn, nl.nOut) }
    } catch (e) {
      return { error: errorMessage(e) }
    }
  }, [comp, cfg])

  const ids = usedIds(comp)
  const progs = useQuery({
    queryKey: ['tools', 'compose-progs', cfg?.circuits, ids.join(',')],
    enabled: !!pc && !!cfg && ids.length > 0,
    staleTime: Infinity,
    queryFn: async () => {
      const m = new Map<string, Program>()
      await Promise.all(ids.map(async (id) => m.set(id.toString(), await loadProgram(pc!, cfg!.circuits, id, cache.current, byId.get(id.toString())))))
      return m
    },
  })

  const sim = useMemo(() => {
    if (!compiled || 'error' in compiled || !progs.data) return undefined
    try {
      const m = progs.data
      const prog = prepare(fromHex(compiled.hex), compiled.nl.nIn, compiled.nl.nOut, (_cpu, id) => {
        const p = m.get(id.toString())
        if (!p) throw new Error(`circuit #${id} not loaded`)
        return p
      })
      return { prog, flat: flatGates(prog) }
    } catch (e) {
      return { error: errorMessage(e) }
    }
  }, [compiled, progs.data])

  const ok = compiled && !('error' in compiled) ? compiled : undefined
  const existing = ok && index ? findTapedOut(index, ok.nl, ok.hex) : undefined
  const burnNand = ok ? Number(ok.stats.burn.nand) : 0
  const burnLatch = ok ? Number(ok.stats.burn.latch) : 0
  const gas = ok ? tapeoutGas(ok.stats) : undefined
  const gasCost = gas !== undefined && gasPrice !== undefined ? gas * gasPrice : undefined
  const fee = cpu?.fees.tapeoutFee
  const out = sim?.prog ? evalBits(sim.prog, x) : undefined
  const dep = depths(comp)

  const tapeout = async () => {
    if (!ok || !cfg || fee === undefined) return
    const r = await send(t('tools.compose.txLabel'), tapeoutTx(cfg.circuits, ok.hex, ok.nl.nIn, ok.nl.nOut, fee))
    if (r) setMade(tapedOutId(r, cfg.circuits))
  }

  const name = (id: bigint) => {
    const r = byId.get(id.toString())
    return r ? ct.name(r.label.name) : t('tools.compose.circuitN', { id: id.toString() })
  }
  const wireText = (w: Wire) =>
    w.kind === 'const' ? t('tools.compose.const', { v: w.v }) : w.kind === 'in' ? `x${w.i}` : t('tools.compose.blockOut', { b: w.b + 1, o: w.o })

  return (
    <>
      <section className="grid-2 tools-split">
        <div className="stack">
          <ToolCard title={t('tools.compose.netTitle')}>
            <p className="small muted">{t('tools.compose.lede')}</p>
            <div className="tools-inline">
              <label className="small tools-inline">
                {t('tools.compose.inputs')}
                <input className="chip-input" type="number" min={1} max={MAX_COMPOSE_INPUTS} value={comp.nIn} onChange={(e) => setInputs(Number(e.target.value))} />
              </label>
              <span className="tiny muted">{t('tools.compose.presets')}</span>
              <button type="button" className="chip" disabled={!byCatalog('and-neuron') || !byCatalog('or-neuron') || !byCatalog('nand-neuron')} onClick={() => preset('xor')}>
                {t('tools.compose.presetXor')}
              </button>
              <button type="button" className="chip" disabled={!byCatalog('and-neuron')} onClick={() => preset('and3')}>
                {t('tools.compose.presetAnd3')}
              </button>
              {comp.blocks.length > 0 && (
                <button type="button" className="chip" onClick={() => (setComp({ ...EMPTY, nIn: comp.nIn }), setMade(undefined))}>
                  {t('tools.clear')}
                </button>
              )}
            </div>
            <div className="tools-inline tools-add">
              <select className="select" value={pick} onChange={(e) => setPick(e.target.value)} disabled={isLoading || !usable.length} aria-label={t('tools.compose.pick')}>
                <option value="">{isLoading ? t('tools.loading') : t('tools.compose.pick')}</option>
                {usable.map((c) => (
                  <option key={c.id.toString()} value={c.id.toString()}>
                    {t('tools.compose.option', { id: c.id.toString(), name: ct.name(c.label.name), i: c.nIn, o: c.nOut, g: c.gateCount })}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn small primary"
                disabled={!pick}
                onClick={() => {
                  const r = byId.get(pick)
                  if (r) add(r)
                }}
              >
                {t('tools.compose.add')}
              </button>
            </div>
          </ToolCard>

          {comp.blocks.length === 0 ? (
            <div className="card tools-empty small muted">{t('tools.compose.empty')}</div>
          ) : (
            comp.blocks.map((b, k) => {
              const row = byId.get(b.circuitId.toString())
              const pinNames = row ? ct.pins(row.label.inputs) : b.ins.map((_, p) => `x${p}`)
              const sources = sourcesFor(comp, k)
              return (
                <div key={k} className="card tools-block">
                  <div className="tools-block-head">
                    <span className="badge ref-badge">{t('tools.compose.layer', { n: dep[k] })}</span>
                    <span className="small">
                      {t('tools.compose.blockN', { n: k + 1 })} · <a href={`#playground/${b.circuitId}`}>#{b.circuitId.toString()}</a> {name(b.circuitId)}
                    </span>
                    <span className="tiny muted mono">
                      {b.nIn}→{b.nOut}
                    </span>
                    <button type="button" className="icon-btn tiny tools-x" aria-label={t('tools.compose.remove')} title={t('tools.compose.remove')} onClick={() => update(removeBlock(comp, k))}>
                      ✕
                    </button>
                  </div>
                  <table className="tools-wires">
                    <tbody>
                      {b.ins.map((w, p) => (
                        <tr key={p}>
                          <td className="mono small">{pinNames[p] ?? `x${p}`}</td>
                          <td className="tools-arrow" aria-hidden>
                            ←
                          </td>
                          <td>
                            <WireSelect text={wireText} value={w} sources={sources} onChange={(v) => setPin(k, p, v)} label={t('tools.compose.pinFrom', { pin: pinNames[p] ?? `x${p}` })} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            })
          )}

          {comp.blocks.length > 0 && (
            <ToolCard
              title={t('tools.compose.outputs')}
              aside={
                <button type="button" className="btn small ghost" onClick={() => (setComp({ ...comp, outputs: outputsOfLast(comp) }), setMade(undefined))}>
                  {t('tools.compose.useLast')}
                </button>
              }
            >
              <table className="tools-wires">
                <tbody>
                  {comp.outputs.map((w, i) => (
                    <tr key={i}>
                      <td className="mono small">y{i}</td>
                      <td className="tools-arrow" aria-hidden>
                        ←
                      </td>
                      <td>
                        <WireSelect text={wireText} value={w} sources={sourcesFor(comp, comp.blocks.length)} onChange={(v) => setOut(i, v)} label={t('tools.compose.outFrom', { i })} />
                      </td>
                      <td>
                        {comp.outputs.length > 1 && (
                          <button type="button" className="icon-btn tiny" aria-label={t('tools.compose.remove')} onClick={() => setComp({ ...comp, outputs: comp.outputs.filter((_, j) => j !== i) })}>
                            ✕
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="btn-row">
                <button type="button" className="btn small" onClick={() => setComp({ ...comp, outputs: [...comp.outputs, comp.outputs[comp.outputs.length - 1] ?? { kind: 'const', v: 0 }] })}>
                  {t('tools.compose.addOut')}
                </button>
              </div>
              {ok && burnNand > 0 && <p className="tiny muted">{t('tools.compose.refOnlyHint')}</p>}
            </ToolCard>
          )}
        </div>

        <div className="stack">
          <ToolCard title={t('tools.compose.quote')} aside={ok && burnNand === 0 && burnLatch === 0 ? <span className="pill on">{t('tools.compose.refOnly')}</span> : undefined}>
            {!compiled ? (
              <p className="small muted">{t('tools.compose.quoteEmpty')}</p>
            ) : 'error' in compiled ? (
              <div className="error small">{compiled.error}</div>
            ) : (
              <>
                <dl className="quote">
                  <Row k={t('tools.compose.refs')} v={ok!.stats.refs.length} />
                  <Row k={t('tools.compose.burn')} v={`${burnNand} NAND${burnLatch ? ` + ${burnLatch} LATCH` : ''}`} strong={burnNand + burnLatch === 0} />
                  <Row k={t('tools.compose.flat')} v={sim?.flat !== undefined ? sim.flat : progs.isLoading ? '…' : '-'} />
                  <Row k={t('tools.compose.fee')} v={fee !== undefined ? `${fmt(fee, 6)} OKB` : '-'} />
                  <Row k={t('tools.compose.gas')} v={gas !== undefined ? `${gas.toLocaleString('en-US')} gas · ${gasCost !== undefined ? `${fmt(gasCost, 4)} OKB` : '-'}` : '-'} />
                  <Row k={t('tools.compose.total')} v={fee !== undefined && gasCost !== undefined ? `${fmt(fee + gasCost, 6)} OKB` : '-'} strong />
                  {sim?.flat !== undefined && <Row k={t('tools.compose.evalGas')} v={evalGas(sim.flat).toLocaleString('en-US')} />}
                </dl>
                {burnNand + burnLatch > 0 && <p className="tiny tools-warn">{t('tools.compose.sealed', { n: burnNand + burnLatch })}</p>}
                {existing !== undefined && (
                  <p className="small ok">
                    {t('tools.compose.exists', { id: existing.toString() })} <a href={`#playground/${existing}`}>{t('tools.compose.openIt')}</a>
                  </p>
                )}
                {made !== undefined && (
                  <p className="small ok">
                    {t('tools.compose.made', { id: made.toString() })} <a href={`#playground/${made}`}>{t('tools.compose.openIt')}</a>
                  </p>
                )}
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn primary"
                    disabled={!isConnected || !!busy || burnNand + burnLatch > 0 || existing !== undefined || made !== undefined || fee === undefined}
                    onClick={() => void tapeout()}
                  >
                    {busy ? t('tools.compose.taping') : t('tools.compose.tapeout')}
                  </button>
                </div>
                <p className="tiny muted">{!isConnected ? t('tools.compose.connect') : t('tools.compose.studioNote')}</p>
                <div className="tools-sub">{t('tools.compose.netlist', { n: (ok!.hex.length - 2) / 2 })}</div>
                <Code text={ok!.hex} wrap />
              </>
            )}
          </ToolCard>

          <ToolCard title={t('tools.compose.simTitle')} aside={<span className="pill">{t('tools.simLocal')}</span>}>
            <div className="tools-sub">{t('tools.compose.inputsRow')}</div>
            <Pins labels={Array.from({ length: comp.nIn }, (_, i) => `x${i}`)} bits={x} onToggle={(i) => setX((v) => v.map((b, j) => (j === i ? (b ? 0 : 1) : b)))} />
            <div className="tools-sub">{t('tools.compose.outputsRow')}</div>
            {out ? (
              <>
                <Pins kind="out" labels={out.map((_, i) => `y${i}`)} bits={out} />
                <p className="tiny muted mono">
                  {bitsToString(x)} → {bitsToString(out)}
                </p>
              </>
            ) : progs.error ? (
              <div className="error small">{errorMessage(progs.error)}</div>
            ) : sim?.error ? (
              <div className="error small">{sim.error}</div>
            ) : (
              <p className="small muted">{comp.blocks.length ? t('tools.loading') : t('tools.compose.quoteEmpty')}</p>
            )}
          </ToolCard>
        </div>
      </section>
      {sim?.prog && comp.nIn <= 8 && (
        <section className="card">
          <div className="card-head">
            <h2>{t('tools.compose.truth')}</h2>
            <span className="small muted">{t('tools.simLocal')}</span>
          </div>
          <TruthTable program={sim.prog} inputs={Array.from({ length: comp.nIn }, (_, i) => `x${i}`)} outputs={Array.from({ length: sim.prog.nOut }, (_, i) => `y${i}`)} />
        </section>
      )}
    </>
  )
}
