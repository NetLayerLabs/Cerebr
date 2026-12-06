import { useMemo, useState } from 'react'
import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'
import { useCircuits, useNet } from '../../hooks/useCpu.ts'
import { errorMessage } from '../../lib/errors.ts'
import { shortAddr } from '../../lib/format.ts'
import { blockClock, claimTx, exactUsdt, fmtUsdt, readAsked, type Asked } from '../../lib/oracle.ts'
import { Seg, Stat } from '../ui.tsx'
import { useI18n } from '../../i18n/index.tsx'
import { useCircuitText } from '../../i18n/circuits.ts'
import { useModelStats } from './ModelList.tsx'
import { NotDeployed, mhref, sameAddr, useAccel, useUsdtWallet, useModelsTx } from './shared.tsx'

/** Scan windows in blocks (X Layer makes about one block per second). */
const WINDOWS = { h1: 3_600n, d1: 86_400n, d7: 604_800n } as const
type Win = keyof typeof WINDOWS

/** #models/earnings: the connected creator's earnings, per-circuit stats and recent callers. */
export function Earnings() {
  const { oracle } = useAccel()
  const { address } = useConnection()
  const { t } = useI18n()
  if (!oracle) return <NotDeployed what="CerebrOracle" />
  if (!address)
    return (
      <div className="card notice">
        <h2>{t('models.earn.connectTitle')}</h2>
        <p className="muted small">{t('models.earn.connect')}</p>
      </div>
    )
  return <Dashboard oracle={oracle} me={address} />
}

function Dashboard({ oracle, me }: { oracle: Address; me: Address }) {
  const { t } = useI18n()
  const ct = useCircuitText()
  const { circuits } = useCircuits()
  const stats = useModelStats()
  const w = useUsdtWallet(oracle)
  const { run: send, guard, busy } = useModelsTx()
  const mine = useMemo(() => (circuits ?? []).filter((c) => sameAddr(c.owner, me)), [circuits, me])
  const totals = useMemo(() => {
    let calls = 0n
    let revenue = 0n
    for (const c of mine) {
      const s = stats.data?.get(c.id.toString())
      if (s) (calls += s.calls, (revenue += s.revenue))
    }
    return { calls, revenue }
  }, [mine, stats.data])
  const earnings = w.data?.earnings

  return (
    <>
      <div className="stats models-stats">
        <Stat label={t('models.earn.claimable')} value={earnings !== undefined ? fmtUsdt(earnings) : '…'} unit="USDT" accent />
        <Stat label={t('models.earn.circuits')} value={mine.length} />
        <Stat label={t('models.earn.calls')} value={stats.data ? totals.calls.toLocaleString('en-US') : '…'} unit={t('models.earn.allTime')} />
        <Stat label={t('models.earn.revenue')} value={stats.data ? fmtUsdt(totals.revenue) : '…'} unit={t('models.earn.revenueUnit')} />
      </div>
      <div className="models-actions models-claim">
        <button className="btn primary" disabled={busy || !earnings} onClick={() => void guard(() => send(t('models.earn.claimTx', { amount: exactUsdt(earnings ?? 0n) }), claimTx(oracle)))}>
          {earnings ? t('models.earn.claim', { amount: exactUsdt(earnings) }) : t('models.earn.nothing')}
        </button>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>{t('models.earn.perCircuit')}</h2>
        </div>
        {mine.length === 0 ? (
          <p className="muted small">
            {t('models.earn.noCircuits')} <a href="#studio">{t('models.b.toStudio')}</a>
          </p>
        ) : (
          <div className="models-table-wrap">
            <table className="models-table">
              <thead>
                <tr>
                  <th>{t('models.earn.circuit')}</th>
                  <th>{t('models.card.price')}</th>
                  <th>{t('models.card.calls')}</th>
                  <th>{t('models.card.revenue')}</th>
                </tr>
              </thead>
              <tbody>
                {mine.map((c) => {
                  const s = stats.data?.get(c.id.toString())
                  return (
                    <tr key={c.id.toString()}>
                      <td>
                        <a href={mhref(c.id)}>
                          #{c.id.toString()} {ct.name(c.label.name)}
                        </a>
                      </td>
                      <td className="mono">{!s ? '…' : s.price === 0n ? t('models.free') : fmtUsdt(s.price)}</td>
                      <td className="mono">{s ? s.calls.toLocaleString('en-US') : '…'}</td>
                      <td className="mono">{s ? fmtUsdt(s.revenue) : '…'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <Activity oracle={oracle} me={me} />
    </>
  )
}

type Bucket = { start: number; calls: number; paid: bigint }

function Activity({ oracle, me }: { oracle: Address; me: Address }) {
  const { t } = useI18n()
  const { chainId, pc, explorerAddr } = useNet()
  const [win, setWin] = useState<Win>('h1')
  const q = useQuery({
    queryKey: ['cerebr', 'models', 'earn-asked', chainId, oracle, me, win],
    enabled: !!pc,
    staleTime: 60_000,
    queryFn: async () => {
      const r = await readAsked(pc!, oracle, { creator: me, lookback: WINDOWS[win] })
      const clock = await blockClock(pc!, r.from, r.to)
      return { ...r, clock }
    },
  })
  const hourly = win !== 'd7'
  const buckets = useMemo(() => (q.data ? bucketize(q.data.events, q.data.clock, q.data.from, q.data.to, hourly ? 3600 : 86_400) : []), [q.data, hourly])
  const callers = useMemo(() => topCallers(q.data?.events ?? []), [q.data])

  return (
    <section className="card">
      <div className="card-head">
        <h2>{t('models.earn.activity')}</h2>
        <Seg
          small
          value={win}
          onChange={setWin}
          options={[
            ['h1', t('models.earn.w.h1')],
            ['d1', t('models.earn.w.d1')],
            ['d7', t('models.earn.w.d7')],
          ]}
        />
      </div>
      <p className="tiny muted">{t('models.earn.scanNote')}</p>
      {q.isLoading ? (
        <div className="skeleton" style={{ height: 160 }} />
      ) : q.error ? (
        <p className="error small">{errorMessage(q.error)}</p>
      ) : (
        <div className="models-cols">
          <div className="models-col">
            <div className="tiny muted models-sub">{hourly ? t('models.earn.perHour') : t('models.earn.perDay')}</div>
            <Bars buckets={buckets} hourly={hourly} />
            <p className="tiny muted">{t('models.earn.inWindow', { n: q.data?.events.length ?? 0, amount: fmtUsdt(q.data?.events.reduce((a, e) => a + e.paid, 0n) ?? 0n) })}</p>
          </div>
          <div className="models-col">
            <div className="tiny muted models-sub">{t('models.earn.topCallers')}</div>
            {callers.length === 0 ? (
              <p className="muted small">{t('models.recent.none')}</p>
            ) : (
              <div className="models-table-wrap">
                <table className="models-table">
                  <thead>
                    <tr>
                      <th>{t('models.recent.caller')}</th>
                      <th>{t('models.card.calls')}</th>
                      <th>{t('models.recent.paid')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {callers.slice(0, 10).map((c) => (
                      <tr key={c.caller}>
                        <td>{explorerAddr(c.caller) ? <a className="mono" href={explorerAddr(c.caller)} target="_blank" rel="noreferrer">{shortAddr(c.caller)}</a> : <span className="mono">{shortAddr(c.caller)}</span>}</td>
                        <td className="mono">{c.calls}</td>
                        <td className="mono">{fmtUsdt(c.paid)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

function bucketize(events: Asked[], clock: (b: bigint) => number, from: bigint, to: bigint, size: number): Bucket[] {
  const t0 = Math.floor(clock(from) / size) * size
  const t1 = Math.floor(clock(to) / size) * size
  const n = Math.min(400, Math.max(1, (t1 - t0) / size + 1))
  const out: Bucket[] = Array.from({ length: n }, (_, i) => ({ start: t0 + i * size, calls: 0, paid: 0n }))
  for (const e of events) {
    const i = Math.min(n - 1, Math.max(0, Math.floor((clock(e.blockNumber) - t0) / size)))
    out[i].calls++
    out[i].paid += e.paid
  }
  return out
}

function topCallers(events: Asked[]) {
  const m = new Map<string, { caller: Address; calls: number; paid: bigint }>()
  for (const e of events) {
    const k = e.caller.toLowerCase()
    const r = m.get(k) ?? { caller: e.caller, calls: 0, paid: 0n }
    r.calls++
    r.paid += e.paid
    m.set(k, r)
  }
  return [...m.values()].sort((a, b) => b.calls - a.calls || (a.paid === b.paid ? 0 : a.paid > b.paid ? -1 : 1))
}

/** A plain SVG bar chart: one bar per bucket, the count above the tallest, start and end labels below. */
function Bars({ buckets, hourly }: { buckets: Bucket[]; hourly: boolean }) {
  const { t } = useI18n()
  const W = 320
  const H = 120
  const max = Math.max(1, ...buckets.map((b) => b.calls))
  const bw = W / Math.max(1, buckets.length)
  const label = (s: number) => new Date(s * 1000).toLocaleString(undefined, hourly ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' })
  return (
    <figure className="models-chart">
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={t('models.earn.chartAria', { n: buckets.reduce((a, b) => a + b.calls, 0) })} preserveAspectRatio="none">
        <line x1={0} x2={W} y1={H + 0.5} y2={H + 0.5} className="models-axis" />
        {buckets.map((b, i) => {
          const h = (b.calls / max) * (H - 14)
          return (
            <rect key={b.start} x={i * bw + bw * 0.12} width={Math.max(1, bw * 0.76)} y={H - h} height={h} className={b.calls ? 'models-bar' : 'models-bar empty'}>
              <title>{`${label(b.start)}: ${b.calls}`}</title>
            </rect>
          )
        })}
        <text x={2} y={10} className="models-tick">
          {max}
        </text>
      </svg>
      {buckets.length > 0 && (
        <figcaption className="models-ticks tiny muted mono">
          <span>{label(buckets[0].start)}</span>
          <span>{label(buckets[buckets.length - 1].start)}</span>
        </figcaption>
      )}
    </figure>
  )
}
