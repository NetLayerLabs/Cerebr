import { useMemo, useState } from 'react'
import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'
import { useCircuits, useNet, type CircuitRow } from '../../hooks/useCpu.ts'
import { shortAddr } from '../../lib/format.ts'
import { exactUsdt, fmtUsdt } from '../../lib/oracle.ts'
import {
  MAX_ROYALTY_BPS,
  MAX_UPSTREAM,
  createSplitterTx,
  distributeTx,
  fmtBps,
  readSplitter,
  readSplitters,
  royaltyFactoryOf,
  splitPreview,
  splitterOfCircuit,
  transferToSplitterTx,
  upstreamOf,
  withdrawCircuitTx,
  withdrawRoyaltyTx,
  type SplitterInfo,
} from '../../lib/royalty.ts'
import { Addr, Row } from '../ui.tsx'
import { useI18n, type Params } from '../../i18n/index.tsx'
import { useCircuitText } from '../../i18n/circuits.ts'
import type { en as royaltyEn } from '../../i18n/ns/royalty.en.ts'
import { mhref, modelsError, sameAddr, useModelsTx } from './shared.tsx'

/**
 * t() for 'royalty.*' keys, typed against this namespace's own file so it compiles whether or not
 * dict.ts has registered the namespace yet (translate falls back to the key when it is missing).
 */
export type RoyaltyKey = keyof typeof royaltyEn
export function useRt() {
  const { t } = useI18n()
  return t as unknown as (key: RoyaltyKey, params?: Params) => string
}

/** The royalty factory configured for this network (undefined until deployed). */
export function useRoyaltyFactory() {
  const { contracts } = useNet()
  return royaltyFactoryOf(contracts)
}

/** This circuit's splitter (if any) and its state. Shared by ModelPage (price routing) and RoyaltyPanel. */
export function useRoyalty(circuitId: bigint) {
  const { chainId, cfg, pc } = useNet()
  const { address } = useConnection()
  const factory = useRoyaltyFactory()
  return useQuery({
    queryKey: ['cerebr', 'royalty', 'splitter', chainId, factory, cfg?.circuits, circuitId.toString(), address],
    enabled: !!pc && !!cfg && !!factory,
    refetchInterval: 20_000,
    queryFn: async (): Promise<SplitterInfo | null> => {
      const s = await splitterOfCircuit(pc!, factory!, circuitId)
      return s ? readSplitter(pc!, s, cfg!.circuits, address) : null
    },
  })
}

/** splitterOf for every circuit (for the "Upstream royalties" badge on model cards). Empty without a factory. */
export function useRoyaltySplitters() {
  const { chainId, pc } = useNet()
  const { circuits } = useCircuits()
  const factory = useRoyaltyFactory()
  const ids = circuits?.map((c) => c.id)
  return useQuery({
    queryKey: ['cerebr', 'royalty', 'splitters', chainId, factory, ids?.join(',')],
    enabled: !!pc && !!factory && !!ids?.length,
    staleTime: 30_000,
    queryFn: () => readSplitters(pc!, factory!, ids!),
  })
}

/** #models/<id>: the neuron royalty tree for one model (upstream REFs, splitter state, enable / distribute / withdraw). */
export function RoyaltyPanel({ circuitId }: { circuitId: bigint }) {
  const { circuits } = useCircuits()
  const c = useMemo(() => circuits?.find((x) => x.id === circuitId), [circuits, circuitId])
  if (!c) return null
  return <Panel c={c} all={circuits ?? []} />
}

function Panel({ c, all }: { c: CircuitRow; all: CircuitRow[] }) {
  const rt = useRt()
  const { t } = useI18n()
  const { address } = useConnection()
  const { cfg, chain } = useNet()
  const factory = useRoyaltyFactory()
  const q = useRoyalty(c.id)
  const info = q.data ?? undefined
  const circuitsAddr = cfg?.circuits
  const parsed = useMemo(() => (circuitsAddr ? upstreamOf(c, circuitsAddr) : { ids: [], foreign: 0 }), [c, circuitsAddr])
  const downstream = useMemo(() => {
    if (!circuitsAddr) return []
    return all.filter((x) => x.id !== c.id && upstreamOf(x, circuitsAddr).ids.includes(c.id))
  }, [all, c.id, circuitsAddr])
  const ownerOf = useMemo(() => new Map(all.map((x) => [x.id.toString(), x.owner])), [all])
  const ct = useCircuitText()
  const name = (id: bigint) => {
    const n = all.find((x) => x.id === id)?.label.name
    return n ? ct.name(n) : ''
  }

  const state = !info ? 'off' : info.holdsCircuit ? 'active' : sameAddr(info.manager, c.owner) ? 'waiting' : 'off'
  const upstreamIds = info ? info.upstream.map((u) => u.id) : parsed.ids
  const owedOf = new Map((info?.upstream ?? []).map((u) => [u.id.toString(), u]))
  const perCall = info ? splitPreview(1_000_000n, info.royaltyBps, info.upstream.length).each : undefined

  return (
    <div className="card">
      <div className="card-head">
        <h2>{rt('royalty.title')}</h2>
        {factory && <span className={`pill ${state === 'active' ? 'on' : ''}`}>{rt(`royalty.state.${state}`)}</span>}
      </div>
      <p className="muted small">{rt('royalty.intro')}</p>
      {!factory && <p className="tiny muted">{rt('royalty.nd', { chain: chain?.name ?? t('models.nd.thisNetwork') })}</p>}

      <div className="tiny muted models-sub">{rt('royalty.up.title')}</div>
      {parsed.error && <p className="tiny error">{rt('royalty.up.parseError', { msg: parsed.error })}</p>}
      {upstreamIds.length === 0 ? (
        <p className="small muted">{rt('royalty.up.none')}</p>
      ) : (
        <div className="models-table-wrap">
          <table className="models-table">
            <thead>
              <tr>
                <th>{rt('royalty.up.circuit')}</th>
                <th>{rt('royalty.up.owner')}</th>
                {info && <th>{rt('royalty.up.share')}</th>}
                {info && <th>{rt('royalty.up.owed')}</th>}
              </tr>
            </thead>
            <tbody>
              {upstreamIds.map((id) => {
                const row = owedOf.get(id.toString())
                const owner = row?.owner ?? ownerOf.get(id.toString())
                return (
                  <tr key={id.toString()}>
                    <td>
                      <a className="mono" href={mhref(id)}>
                        #{id.toString()}
                      </a>{' '}
                      <span className="tiny muted">{name(id)}</span>
                    </td>
                    <td className="mono">{!owner ? '…' : sameAddr(owner, address) ? <b className="you">{t('models.you')}</b> : shortAddr(owner)}</td>
                    {info && <td className="mono">{perCall !== undefined ? rt('royalty.up.perUsdt', { amount: fmtUsdt(perCall) }) : '…'}</td>}
                    {info && <td className="mono">{fmtUsdt(row?.owed ?? 0n)}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {parsed.foreign > 0 && <p className="tiny muted">{rt('royalty.up.foreign', { n: parsed.foreign })}</p>}

      <div className="tiny muted models-sub">{rt('royalty.down.title')}</div>
      {downstream.length === 0 ? (
        <p className="small muted">{rt('royalty.down.none')}</p>
      ) : (
        <p className="small">
          {downstream.map((x, i) => (
            <span key={x.id.toString()}>
              {i > 0 && ', '}
              <a className="mono" href={mhref(x.id)}>
                #{x.id.toString()}
              </a>
            </span>
          ))}
        </p>
      )}

      {factory && q.isLoading && <div className="skeleton" style={{ height: 80 }} />}
      {factory && q.error && <p className="error small">{modelsError(q.error)}</p>}
      {factory && info && <SplitterView c={c} info={info} />}
      {factory && q.data !== undefined && (!info || (!info.holdsCircuit && !sameAddr(info.manager, address))) &&
        (sameAddr(c.owner, address) ? (
          <Enable c={c} factory={factory} upstream={parsed.ids.length} replaces={info?.address} />
        ) : (
          !info && <p className="tiny muted">{rt('royalty.enable.notOwner')}</p>
        ))}
    </div>
  )
}

/** A splitter exists: its state, Distribute / Withdraw, and the manager's step 2 or take-back. */
function SplitterView({ c, info }: { c: CircuitRow; info: SplitterInfo }) {
  const rt = useRt()
  const { t } = useI18n()
  const { address } = useConnection()
  const { cfg, explorerAddr } = useNet()
  const { run: send, guard, busy } = useModelsTx()
  const isManager = sameAddr(info.manager, address)
  const ownsCircuit = sameAddr(c.owner, address)

  return (
    <>
      <dl className="quote models-facts">
        <Row k={rt('royalty.s.address')} v={<Addr a={info.address} href={explorerAddr(info.address)} />} />
        <Row k={rt('royalty.s.manager')} v={isManager ? t('models.you') : <Addr a={info.manager} href={explorerAddr(info.manager)} />} />
        <Row k={rt('royalty.s.bps')} v={rt('royalty.s.bpsV', { pct: fmtBps(info.royaltyBps), n: info.upstream.length })} />
        <Row k={rt('royalty.s.holds')} v={info.holdsCircuit ? rt('royalty.s.yes') : rt('royalty.s.no')} />
        <Row k={rt('royalty.s.pending')} v={`${fmtUsdt(info.pending)} USDT`} />
        <Row k={rt('royalty.s.managerOwed')} v={`${fmtUsdt(info.managerOwed)} USDT`} />
        {address && <Row k={rt('royalty.s.mine')} v={`${fmtUsdt(info.mine)} USDT`} strong />}
      </dl>
      <div className="models-actions">
        <button className="btn small" disabled={busy || !address || info.pending === 0n} onClick={() => void guard(() => send(rt('royalty.distributeTx', { id: c.id }), distributeTx(info.address)))}>
          {rt('royalty.distribute')}
        </button>
        <button className="btn small primary" disabled={busy || !address || info.mine === 0n} onClick={() => void guard(() => send(rt('royalty.withdrawTx', { id: c.id }), withdrawRoyaltyTx(info.address)))}>
          {rt('royalty.withdraw', { amount: exactUsdt(info.mine) })}
        </button>
      </div>
      <p className="tiny muted">{rt('royalty.distributeNote')}</p>
      <p className="tiny muted">{rt('royalty.voluntary')}</p>

      {!info.holdsCircuit && isManager && (
        <div className="models-receipt">
          <div className="small">
            <b>{rt('royalty.step2.title')}</b>
          </div>
          <p className="tiny muted">{rt('royalty.step2.body', { addr: shortAddr(info.address), id: c.id })}</p>
          {ownsCircuit && cfg ? (
            <>
              <p className="tiny models-pending" role="note">
                {rt('royalty.enable.warn')}
              </p>
              <div className="models-actions">
                <button className="btn small primary" disabled={busy} onClick={() => void guard(() => send(rt('royalty.step2.tx', { id: c.id }), transferToSplitterTx(cfg.circuits, address!, info.address, c.id)))}>
                  {rt('royalty.step2.btn', { id: c.id })}
                </button>
              </div>
            </>
          ) : (
            <p className="tiny muted">{rt('royalty.step2.otherOwner')}</p>
          )}
        </div>
      )}

      {info.holdsCircuit && isManager && (
        <div className="models-receipt">
          <div className="small">
            <b>{rt('royalty.back.title')}</b>
          </div>
          <p className="tiny muted">{rt('royalty.back.body')}</p>
          <div className="models-actions">
            <button className="btn small ghost" disabled={busy} onClick={() => void guard(() => send(rt('royalty.back.tx', { id: c.id }), withdrawCircuitTx(info.address, address!)))}>
              {rt('royalty.back.btn', { id: c.id })}
            </button>
          </div>
        </div>
      )}
    </>
  )
}

/** No splitter and the connected wallet owns the circuit: pick a share, create the splitter (step 1). */
function Enable({ c, factory, upstream, replaces }: { c: CircuitRow; factory: Address; upstream: number; replaces?: Address }) {
  const rt = useRt()
  const { run: send, guard, busy } = useModelsTx()
  const [pct, setPct] = useState('10')
  const max = fmtBps(MAX_ROYALTY_BPS)
  const n = Number(pct)
  const bps = pct.trim() !== '' && Number.isFinite(n) ? Math.round(n * 100) : NaN
  const ok = Number.isInteger(bps) && bps >= 1 && bps <= MAX_ROYALTY_BPS
  const preview = ok ? splitPreview(1_000_000n, bps, upstream) : undefined

  return (
    <div className="models-receipt">
      <div className="small">
        <b>{rt('royalty.enable.title')}</b>
      </div>
      {replaces && <p className="tiny muted">{rt('royalty.enable.replaces', { addr: shortAddr(replaces) })}</p>}
      <p className="tiny muted">{rt('royalty.enable.lede')}</p>
      <ol className="tiny muted">
        <li>{rt('royalty.enable.step1')}</li>
        <li>{rt('royalty.enable.step2')}</li>
      </ol>
      <p className="tiny models-pending" role="note">
        {rt('royalty.enable.warn')}
      </p>
      {upstream === 0 ? (
        <p className="tiny muted">{rt('royalty.enable.noUpstream')}</p>
      ) : upstream > MAX_UPSTREAM ? (
        <p className="tiny error">{rt('royalty.enable.tooMany', { n: upstream, max: MAX_UPSTREAM })}</p>
      ) : (
        <form
          className="models-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!ok) return
            void guard(() => send(rt('royalty.enable.createTx', { id: c.id }), createSplitterTx(factory, c.id, bps)))
          }}
        >
          <label className="models-label">
            {rt('royalty.enable.bps', { max })}
            <input className="input" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value.replace(',', '.'))} placeholder="10" spellCheck={false} />
          </label>
          {!ok && pct.trim() !== '' && <span className="tiny error">{rt('royalty.enable.badBps', { max })}</span>}
          {preview && <p className="tiny muted">{rt('royalty.enable.preview', { each: fmtUsdt(preview.each), n: upstream, rest: fmtUsdt(preview.manager) })}</p>}
          <div className="models-actions">
            <button className="btn small primary" type="submit" disabled={busy || !ok}>
              {rt('royalty.enable.create')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
