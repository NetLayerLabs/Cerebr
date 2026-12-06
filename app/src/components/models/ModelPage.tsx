import { useMemo, useState } from 'react'
import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import type { Address, Hex } from 'viem'
import type { Program } from '@cerebr/sdk'
import { circuitsAbi, packBits, unpackBits } from '@cerebr/sdk/tapeout'
import { useCircuits, useNet, type CircuitRow } from '../../hooks/useCpu.ts'
import { useDebounced } from '../../hooks/useDebounced.ts'
import { href } from '../../hooks/useRoute.ts'
import { loadProgram } from '../../lib/cerebr.ts'
import { shortAddr } from '../../lib/format.ts'
import { askTx, askView, exactUsdt, fmtUsdt, parseUsdt, readAsked, setPriceTx, type PendingPrice } from '../../lib/oracle.ts'
import { splitterSetPriceTx } from '../../lib/royalty.ts'
import { Addr, Pins, Row } from '../ui.tsx'
import { TruthTable } from '../TruthTable.tsx'
import { useI18n } from '../../i18n/index.tsx'
import { useCircuitText } from '../../i18n/circuits.ts'
import { CreditsPanel } from './CreditsPanel.tsx'
import { useModelStats } from './ModelList.tsx'
import { RoyaltyPanel, useRoyalty, useRt } from './RoyaltyPanel.tsx'
import { NotDeployed, TxLink, askedOutput, mhref, sameAddr, useAccel, useUsdtWallet, useModelsTx, modelsError } from './shared.tsx'

const programCache = new Map<string, Promise<Program>>()
const fmtWhen = (s: bigint) => new Date(Number(s) * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
/** Truth tables are shown for up to 6 inputs (64 rows). */
const TT_MAX_IN = 6

/** #models/<circuitId>: one model card. */
export function ModelPage({ id }: { id: string }) {
  const { circuits, isLoading } = useCircuits()
  const { t } = useI18n()
  const c = useMemo(() => circuits?.find((x) => x.id.toString() === id), [circuits, id])
  if (isLoading) return <div className="skeleton" style={{ height: 360 }} />
  if (!c)
    return (
      <div className="card notice">
        <h2>{t('models.page.notFound', { id })}</h2>
        <p className="muted small">
          <a href={mhref()}>{t('models.page.back')}</a>
        </p>
      </div>
    )
  return <Model key={c.id.toString()} c={c} />
}

function Model({ c }: { c: CircuitRow }) {
  const { t } = useI18n()
  const ct = useCircuitText()
  const { address } = useConnection()
  const { chainId, cfg, pc, explorerAddr } = useNet()
  const { oracle, usdt } = useAccel()
  const stats = useModelStats()
  const s = stats.data?.get(c.id.toString())
  const mine = sameAddr(c.owner, address)
  const rt = useRt()
  const royalty = useRoyalty(c.id)
  // The circuit is held by its royalty splitter: the creator row names it, and its manager sets the price through it.
  const splitter = royalty.data && royalty.data.holdsCircuit && sameAddr(royalty.data.address, c.owner) ? royalty.data : undefined
  const viaSplitter = !!splitter && sameAddr(splitter.manager, address)
  const prog = useQuery({
    queryKey: ['cerebr', 'models', 'program', chainId, cfg?.circuits, c.id.toString()],
    enabled: !!pc && !!cfg && c.nState === 0 && c.nIn <= TT_MAX_IN,
    staleTime: Infinity,
    queryFn: () => loadProgram(pc!, cfg!.circuits, c.id, programCache, c),
  })

  return (
    <>
      <div className="models-back small">
        <a href={mhref()}>{t('models.page.back')}</a>
      </div>
      <section className="card models-head">
        <div className="models-card-top">
          <span className="mono muted">#{c.id.toString()}</span>
          <h2 className="models-title">{ct.name(c.label.name)}</h2>
          {c.nState > 0 && <span className="badge latch-badge">{t('models.card.stateful')}</span>}
        </div>
        {c.label.description && <p className="muted">{ct.description(c.label.description)}</p>}
        <dl className="quote models-facts">
          <Row k={t('models.card.io')} v={`${c.nIn} → ${c.nOut}`} />
          <Row k={t('models.card.gates')} v={c.gateCount.toLocaleString('en-US')} />
          <Row k={t('models.page.inputs')} v={ct.pins(c.label.inputs).join(', ')} />
          <Row k={t('models.page.outputs')} v={ct.pins(c.label.outputs).join(', ')} />
          <Row
            k={t('models.card.creator')}
            v={
              mine ? (
                t('models.you')
              ) : splitter ? (
                <>
                  <Addr a={c.owner} href={explorerAddr(c.owner)} /> <span className="tiny muted">{rt('royalty.creatorSplitter', { who: viaSplitter ? t('models.you') : shortAddr(splitter.manager) })}</span>
                </>
              ) : (
                <Addr a={c.owner} href={explorerAddr(c.owner)} />
              )
            }
          />
          {oracle && <Row k={t('models.card.price')} v={!s ? '…' : s.price === 0n ? t('models.free') : `${exactUsdt(s.price)} USDT`} strong />}
          {oracle && s?.pending && <Row k={t('models.price.pendingK')} v={t('models.price.pendingV', { price: exactUsdt(s.pending.price), at: fmtWhen(s.pending.effectiveAt) })} />}
          {oracle && <Row k={t('models.card.calls')} v={s ? s.calls.toLocaleString('en-US') : '…'} />}
          {oracle && <Row k={t('models.card.revenue')} v={s ? `${fmtUsdt(s.revenue)} USDT` : '…'} />}
        </dl>
        <div className="models-actions">
          <a className="btn small" href={href('playground', c.id)}>
            {t('models.page.openInference')}
          </a>
        </div>
      </section>

      <div className="models-cols">
        <div className="models-col">
          <AskPanel c={c} price={s?.price} pending={s?.pending} />
          <RoyaltyPanel circuitId={c.id} />
          {c.nState === 0 && c.nIn <= TT_MAX_IN && (
            <div className="card">
              <div className="card-head">
                <h2>{t('models.page.truthTable')}</h2>
              </div>
              {prog.data ? (
                <TruthTable program={prog.data} inputs={ct.pins(c.label.inputs)} outputs={ct.pins(c.label.outputs)} />
              ) : prog.error ? (
                <p className="error small">{modelsError(prog.error)}</p>
              ) : (
                <div className="skeleton" style={{ height: 120 }} />
              )}
            </div>
          )}
        </div>
        <div className="models-col">
          {oracle && usdt ? <CreditsPanel oracle={oracle} usdt={usdt} /> : <NotDeployed what="CerebrOracle" />}
          {oracle && (mine || viaSplitter) && <SetPrice c={c} oracle={oracle} current={s?.price} pending={s?.pending} splitter={viaSplitter ? splitter!.address : undefined} />}
        </div>
      </div>
      {oracle && <RecentAsks c={c} oracle={oracle} />}
    </>
  )
}

/** Free preview (askView, or eval directly when there is no oracle) and the paid ask from credits. */
function AskPanel({ c, price, pending }: { c: CircuitRow; price?: bigint; pending?: PendingPrice }) {
  const { t } = useI18n()
  const ct = useCircuitText()
  const { chainId, cfg, pc } = useNet()
  const { oracle } = useAccel()
  const { address } = useConnection()
  const w = useUsdtWallet(oracle)
  const { run: send, guard, busy } = useModelsTx()
  const [bits, setBits] = useState<number[]>(() => Array(c.nIn).fill(0))
  const [paid, setPaid] = useState<{ output: Hex; hash: Hex; inputs: string } | undefined>()
  const key = useDebounced(bits.join(''), 180)
  const stateful = c.nState > 0
  const preview = useQuery({
    queryKey: ['cerebr', 'models', 'preview', chainId, oracle, cfg?.circuits, c.id.toString(), key],
    enabled: !!pc && !!cfg && !stateful,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<Hex> => {
      const inputs = packBits(key.split('').map(Number))
      if (oracle) return askView(pc!, oracle, c.id, inputs)
      return (await pc!.readContract({ address: cfg!.circuits, abi: circuitsAbi, functionName: 'eval', args: [c.id, inputs] })) as Hex
    },
  })
  const short = price !== undefined && price > 0n && !!w.data && w.data.credits < price

  async function ask() {
    if (!oracle || price === undefined) return
    const inputs = packBits(bits)
    // maxPrice = the price on screen: if it went up meanwhile, the ask reverts (PriceAboveMax) and costs nothing.
    const r = await send(t('models.ask.tx', { id: c.id }), askTx(oracle, c.id, inputs, price))
    const output = r ? askedOutput(r) : undefined
    if (r && output) setPaid({ output, hash: r.transactionHash, inputs: bits.join('') })
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2>{t('models.ask.title')}</h2>
        {price !== undefined && <span className="pill">{price === 0n ? t('models.free') : `${exactUsdt(price)} USDT`}</span>}
      </div>
      {stateful ? (
        <p className="muted small">{t('models.ask.stateful')}</p>
      ) : (
        <>
          <div className="tiny muted models-sub">{t('models.ask.inputs')}</div>
          <Pins labels={ct.pins(c.label.inputs)} bits={bits} onToggle={(i) => setBits((b) => b.map((v, j) => (j === i ? 1 - v : v)))} />
          <div className="tiny muted models-sub">{oracle ? t('models.ask.previewOracle') : t('models.ask.previewEval')}</div>
          {preview.error ? (
            <p className="error small">{modelsError(preview.error)}</p>
          ) : (
            <Pins labels={ct.pins(c.label.outputs)} bits={preview.data ? unpackBits(preview.data, c.nOut) : []} kind="out" />
          )}
          <p className="tiny muted mono models-calldata">
            {oracle ? 'askView' : 'eval'}({c.id.toString()}, {packBits(bits)}) → {preview.data ?? '…'}
          </p>
          {oracle && (
            <div className="models-paid">
              <button className="btn small primary" disabled={busy || !address || short || price === undefined} onClick={() => void guard(ask)}>
                {price ? t('models.ask.paid', { price: exactUsdt(price) }) : t('models.ask.paidFree')}
              </button>
              {!address ? <span className="tiny muted">{t('models.connect')}</span> : short ? <span className="tiny error">{t('models.ask.short')}</span> : <span className="tiny muted">{t('models.ask.paidNote')}</span>}
            </div>
          )}
          {oracle && pending && (
            <p className="tiny models-pending" role="note">
              {t('models.ask.pending', { price: exactUsdt(pending.price), at: fmtWhen(pending.effectiveAt) })}
            </p>
          )}
          {paid && (
            <div className="models-receipt">
              <div className="tiny muted">{t('models.ask.receipt', { inputs: paid.inputs })}</div>
              <Pins labels={ct.pins(c.label.outputs)} bits={unpackBits(paid.output, c.nOut)} kind="out" />
              <div className="tiny">
                <TxLink hash={paid.hash} label={t('models.ask.viewTx')} />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** The owner's price form. When the circuit is held by a royalty splitter, its manager sets the price through the splitter. */
function SetPrice({ c, oracle, current, pending, splitter }: { c: CircuitRow; oracle: Address; current?: bigint; pending?: PendingPrice; splitter?: Address }) {
  const { t } = useI18n()
  const rt = useRt()
  const { run: send, guard, busy } = useModelsTx()
  const [value, setValue] = useState('')
  const price = parseUsdt(value)
  const bad = value.trim() !== '' && price === undefined
  const raise = price !== undefined && current !== undefined && price > current
  return (
    <div className="card">
      <div className="card-head">
        <h2>{splitter ? rt('royalty.price.title') : t('models.price.title')}</h2>
        <span className="pill on">{t('models.you')}</span>
      </div>
      <form
        className="models-form"
        onSubmit={async (e) => {
          e.preventDefault()
          if (price === undefined) return
          const tx = splitter ? splitterSetPriceTx(splitter, price) : setPriceTx(oracle, c.id, price)
          const label = splitter ? rt('royalty.price.tx', { id: c.id, price: exactUsdt(price) }) : t('models.price.tx', { id: c.id, price: exactUsdt(price) })
          if (await guard(() => send(label, tx))) setValue('')
        }}
      >
        <label className="models-label">
          {t('models.price.label')}
          <input className="input" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(',', '.'))} placeholder={current !== undefined ? exactUsdt(current) : '0.10'} spellCheck={false} />
        </label>
        {bad && <span className="tiny error">{t('models.badAmount')}</span>}
        <p className="tiny muted">{splitter ? rt('royalty.price.note') : t('models.price.note')}</p>
        <p className={`tiny ${raise ? '' : 'muted'}`}>{raise ? t('models.price.raiseNote') : t('models.price.delayNote')}</p>
        {pending && <p className="tiny models-pending">{t('models.price.pendingV', { price: exactUsdt(pending.price), at: fmtWhen(pending.effectiveAt) })}</p>}
        <div className="models-actions">
          <button className="btn small primary" type="submit" disabled={busy || price === undefined || price === current}>
            {price === 0n ? t('models.price.saveFree') : t('models.price.save')}
          </button>
        </div>
      </form>
    </div>
  )
}

const LOOKBACKS = [3_600n, 21_600n, 86_400n] as const

/** The last Asked events for this circuit (newest first) from a chunked scan of recent blocks. */
function RecentAsks({ c, oracle }: { c: CircuitRow; oracle: Address }) {
  const { t } = useI18n()
  const ct = useCircuitText()
  const { chainId, pc, explorerAddr } = useNet()
  const [step, setStep] = useState(0)
  const lookback = LOOKBACKS[step]
  const q = useQuery({
    queryKey: ['cerebr', 'models', 'asked', chainId, oracle, c.id.toString(), lookback.toString()],
    enabled: !!pc,
    staleTime: 30_000,
    queryFn: () => readAsked(pc!, oracle, { circuitId: c.id, lookback }),
  })
  const list = q.data ? [...q.data.events].reverse().slice(0, 20) : []
  return (
    <div className="card models-recent">
      <div className="card-head">
        <h2>{t('models.recent.title')}</h2>
        <span className="tiny muted">{t('models.recent.window', { n: lookback.toLocaleString() })}</span>
      </div>
      {q.isLoading ? (
        <div className="skeleton" style={{ height: 80 }} />
      ) : q.error ? (
        <p className="error small">{modelsError(q.error)}</p>
      ) : list.length === 0 ? (
        <p className="muted small">{t('models.recent.none')}</p>
      ) : (
        <div className="models-table-wrap">
          <table className="models-table">
            <thead>
              <tr>
                <th>{t('models.recent.block')}</th>
                <th>{t('models.recent.caller')}</th>
                <th>{t('models.recent.in')}</th>
                <th>{t('models.recent.out')}</th>
                <th>{t('models.recent.paid')}</th>
                <th>{t('models.recent.tx')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={`${e.txHash}-${e.callIndex}`}>
                  <td className="mono">{e.blockNumber.toString()}</td>
                  <td>{explorerAddr(e.caller) ? <a className="mono" href={explorerAddr(e.caller)} target="_blank" rel="noreferrer">{shortAddr(e.caller)}</a> : <span className="mono">{shortAddr(e.caller)}</span>}</td>
                  <td className="mono" title={ct.pins(c.label.inputs).join(', ')}>{unpackBits(e.inputs, c.nIn).join('')}</td>
                  <td className="mono" title={ct.pins(c.label.outputs).join(', ')}>{unpackBits(e.output, c.nOut).join('')}</td>
                  <td className="mono">{fmtUsdt(e.paid)}</td>
                  <td>
                    <TxLink hash={e.txHash} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {step < LOOKBACKS.length - 1 && !q.isLoading && (
        <div className="models-actions">
          <button className="btn small ghost" onClick={() => setStep((s) => s + 1)}>
            {t('models.recent.more', { n: LOOKBACKS[step + 1].toLocaleString() })}
          </button>
        </div>
      )}
    </div>
  )
}
