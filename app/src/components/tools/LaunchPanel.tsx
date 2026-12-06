import { useEffect, useState } from 'react'
import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import { isAddress, type Address } from 'viem'
import { useNet } from '../../hooks/useCpu.ts'
import { useInFlight, useTx } from '../../hooks/useTx.ts'
import { Addr, Pins, Row } from '../ui.tsx'
import { fmt, okb, shortAddr } from '../../lib/format.ts'
import { USDT_DECIMALS, accel, sameAddr, useGuardI18n } from '../../lib/guard.ts'
import {
  actTx,
  allowance,
  balanceOf,
  bitString,
  claimSubsTx,
  launchTx,
  periodDays,
  previewEval,
  readEvalInfo,
  readMyAgents,
  readPlan,
  setKeeperTx,
  subsEarnings,
  subscribeTx,
  type LaunchedAgent,
  type Plan,
} from '../../lib/launcher.ts'
import { approveSteps } from '../../lib/oracle.ts'
import { NotDeployed } from './GuardPanel.tsx'
import './guard.css'

/**
 * Agent launcher + subscriptions (#tools/launch).
 * (a) AgentLauncher deploys a PolicyAgent: an onchain agent whose every decision is eval() of a taped-out
 *     circuit, called by its owner or keeper and recorded onchain.
 * (b) CerebrSubscriptions: the paid signal feed and the hosted keeper, paid in USDT per period.
 */
export function LaunchPanel() {
  const { t } = useGuardI18n()
  const { contracts, cfg } = useNet()
  const a = accel(contracts)
  return (
    <div className="guard">
      {a.launcher && cfg ? <Launcher launcher={a.launcher} circuits={cfg.circuits} keeperPlan={a.keeperPlanId} /> : <NotDeployed what={t('guard.l.title')} />}
      {a.subscriptions && a.usdt ? <Subscriptions subs={a.subscriptions} usdt={a.usdt} signal={a.signalPlanId} keeper={a.keeperPlanId} /> : <NotDeployed what={t('guard.s.title')} />}
    </div>
  )
}

const asAddr = (v: string) => (isAddress(v.trim()) ? (v.trim() as Address) : undefined)
const asId = (v: string) => (/^\d{1,9}$/.test(v.trim()) && BigInt(v.trim()) > 0n ? BigInt(v.trim()) : undefined)
const usdt = (v: bigint | undefined) => (v === undefined ? '…' : fmt(v, 8, USDT_DECIMALS))
const NAME_MAX = 48

function useEvalInfo(id: bigint | undefined) {
  const { pc, cfg, chainId } = useNet()
  return useQuery({
    queryKey: ['cerebr', 'launch', 'info', chainId, cfg?.circuits, id?.toString()],
    enabled: !!pc && !!cfg && id !== undefined,
    staleTime: 60_000,
    retry: 0,
    queryFn: () => readEvalInfo(pc!, cfg!.circuits, id!),
  })
}

// ---------------------------------------------------------------- (a) launcher

function Launcher({ launcher, circuits, keeperPlan }: { launcher: Address; circuits: Address; keeperPlan?: bigint }) {
  const { t } = useGuardI18n()
  const { pc, chainId } = useNet()
  const { address } = useConnection()
  const { send, busy } = useTx()
  const [policy, setPolicy] = useState('8')
  const [keeper, setKeeper] = useState('')
  const [name, setName] = useState('')
  const id = asId(policy)
  const info = useEvalInfo(id)
  const keeperA = keeper.trim() === '' ? address : asAddr(keeper)
  const ready = !!address && id !== undefined && !!info.data?.evalable && !!keeperA && name.trim().length > 0 && name.length <= NAME_MAX

  const mine = useQuery({
    queryKey: ['cerebr', 'launch', 'mine', chainId, launcher, address],
    enabled: !!pc && !!address,
    refetchInterval: 30_000,
    queryFn: () => readMyAgents(pc!, launcher, address!),
  })

  async function launch() {
    if (!ready) return
    const r = await send(t('guard.l.tx', { name: name.trim() }), launchTx(launcher, id!, keeperA!, name.trim()))
    if (r) {
      setName('')
      void mine.refetch()
    }
  }

  return (
    <>
      <section className="guard-grid">
        <div className="card">
          <div className="card-head">
            <h2>{t('guard.l.title')}</h2>
            <span className="pill on">{t('guard.noAdmin')}</span>
          </div>
          <p className="small muted guard-lede">{t('guard.l.lede')}</p>
          <form
            className="guard-form"
            onSubmit={(e) => {
              e.preventDefault()
              void launch()
            }}
          >
            <label className="guard-field">
              <span className="tiny muted">{t('guard.l.policy')}</span>
              <input className="input" inputMode="numeric" value={policy} onChange={(e) => setPolicy(e.target.value.replace(/\D/g, ''))} placeholder="#" />
              {id !== undefined &&
                (info.isLoading ? (
                  <span className="tiny muted">{t('guard.policy.checking', { id })}</span>
                ) : info.error || !info.data ? (
                  <span className="tiny error">{t('guard.policy.missing', { id })}</span>
                ) : info.data.evalable ? (
                  <span className="tiny guard-okline">{t('guard.l.evalOk', { nIn: info.data.nIn, nOut: info.data.nOut, g: info.data.gateCount })}</span>
                ) : (
                  <span className="tiny error">{t('guard.l.evalBad', { nState: info.data.nState })}</span>
                ))}
            </label>
            <label className="guard-field">
              <span className="tiny muted">{t('guard.l.keeper')}</span>
              <input className="input" value={keeper} onChange={(e) => setKeeper(e.target.value)} placeholder={address ? shortAddr(address) : '0x…'} spellCheck={false} />
              {keeper && !asAddr(keeper) && <span className="tiny error">{t('guard.f.badAddr')}</span>}
              <span className="tiny muted">{keeperPlan !== undefined ? t('guard.l.keeperHosted', { id: keeperPlan }) : t('guard.l.keeperSelf')}</span>
            </label>
            <label className="guard-field">
              <span className="tiny muted">{t('guard.l.name')}</span>
              <input className="input" value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder={t('guard.l.namePh')} />
            </label>
            <button className="btn primary" type="submit" disabled={!ready || !!busy}>
              {address ? t('guard.l.btn') : t('guard.connect')}
            </button>
          </form>
        </div>

        <div className="card">
          <div className="card-head">
            <h2>{t('guard.l.mine')}</h2>
            {mine.data && mine.data.length > 0 && <span className="pill">{mine.data.length}</span>}
          </div>
          {!address ? (
            <p className="empty small">{t('guard.connect')}</p>
          ) : mine.isLoading ? (
            <p className="tiny muted">{t('guard.loading')}</p>
          ) : mine.error ? (
            <p className="tiny error">{t('guard.readFail')}</p>
          ) : !mine.data?.length ? (
            <p className="empty small">{t('guard.l.none')}</p>
          ) : (
            <ul className="guard-agents">
              {mine.data.map((ag) => (
                <AgentRow key={ag.agent} ag={ag} circuits={circuits} />
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  )
}

function AgentRow({ ag, circuits }: { ag: LaunchedAgent; circuits: Address }) {
  const { t } = useGuardI18n()
  const { explorerAddr } = useNet()
  const [open, setOpen] = useState(false)
  const info = useEvalInfo(ag.policyCircuit > 0n ? ag.policyCircuit : undefined)
  const nOut = info.data?.nOut ?? 1
  const age = ag.last ? Math.max(0, Math.floor(Date.now() / 1000) - Number(ag.last.timestamp)) : undefined
  return (
    <li className="guard-agent">
      <div className="guard-agent-head">
        <strong>{ag.name || t('guard.l.unnamed')}</strong>
        <Addr a={ag.agent} href={explorerAddr(ag.agent)} />
      </div>
      <dl className="quote">
        <Row k={t('guard.l.policyRow')} v={<a href={`#playground/${ag.policyCircuit}`}>#{ag.policyCircuit.toString()}</a>} />
        <Row k={t('guard.l.keeperRow')} v={ag.keeper ? <Addr a={ag.keeper} href={explorerAddr(ag.keeper)} /> : '…'} />
        <Row k={t('guard.l.decisions')} v={ag.decisions.toLocaleString('en-US')} />
        <Row
          k={t('guard.l.last')}
          v={ag.last ? t('guard.l.lastVal', { bits: bitString(ag.last.verdict, nOut), age: ageText(t, age!) }) : t('guard.l.never')}
          strong={!!ag.last}
        />
      </dl>
      <div className="guard-row">
        <button className="btn small" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? t('guard.l.close') : t('guard.l.actNow')}
        </button>
      </div>
      {open && info.data && <ActForm ag={ag} circuits={circuits} nIn={info.data.nIn} nOut={info.data.nOut} />}
    </li>
  )
}

type TFn = ReturnType<typeof useGuardI18n>['t']
const ageText = (t: TFn, s: number) => (s < 60 ? t('guard.ago.s', { n: s }) : s < 3600 ? t('guard.ago.m', { n: Math.floor(s / 60) }) : s < 86_400 ? t('guard.ago.h', { n: Math.floor(s / 3600) }) : t('guard.ago.d', { n: Math.floor(s / 86_400) }))

/** Toggle the input pins, preview eval() for free, then send act() (owner or keeper only). */
function ActForm({ ag, circuits, nIn, nOut }: { ag: LaunchedAgent; circuits: Address; nIn: number; nOut: number }) {
  const { t } = useGuardI18n()
  const { pc, chainId } = useNet()
  const { address } = useConnection()
  const { send, busy } = useTx()
  const { inFlight, guard } = useInFlight()
  const [bits, setBits] = useState<number[]>(() => Array(nIn).fill(0))
  const [keeper, setKeeper] = useState('')
  useEffect(() => setBits(Array(nIn).fill(0)), [nIn])
  const preview = useQuery({
    queryKey: ['cerebr', 'launch', 'preview', chainId, circuits, ag.policyCircuit.toString(), bits.join('')],
    enabled: !!pc && nIn <= 64,
    staleTime: 60_000,
    retry: 0,
    queryFn: () => previewEval(pc!, circuits, ag.policyCircuit, bits, nOut),
  })
  const isOwner = sameAddr(ag.owner, address)
  const may = isOwner || sameAddr(ag.keeper, address)
  const keeperA = asAddr(keeper)
  const labels = Array.from({ length: nIn }, (_, i) => `x${i}`)
  const outLabels = Array.from({ length: nOut }, (_, i) => `y${i}`)

  return (
    <div className="guard-act">
      <span className="tiny muted">{t('guard.act.lede')}</span>
      <Pins labels={labels} bits={bits} onToggle={(i) => setBits((b) => b.map((v, j) => (j === i ? 1 - v : v)))} />
      <div className="guard-verdict-row">
        <span className="tiny muted">{t('guard.act.preview')}</span>
        {preview.data ? <Pins labels={outLabels} bits={preview.data.out} kind="out" /> : <span className="tiny muted">{preview.error ? t('guard.act.previewFail') : '…'}</span>}
      </div>
      <div className="guard-row">
        <button className="btn small primary" disabled={!may || !!busy || inFlight} onClick={() => void guard(() => send(t('guard.act.tx', { name: ag.name || shortAddr(ag.agent) }), actTx(ag.agent, bits)))}>
          {t('guard.act.btn')}
        </button>
        {!may && <span className="tiny muted">{t('guard.act.notAllowed')}</span>}
      </div>
      {isOwner && (
        <div className="guard-row">
          <input className="input" value={keeper} onChange={(e) => setKeeper(e.target.value)} placeholder={t('guard.act.keeperPh')} spellCheck={false} aria-label={t('guard.l.keeperRow')} />
          <button className="btn small" disabled={!keeperA || !!busy || sameAddr(keeperA, ag.keeper)} onClick={() => void send(t('guard.act.keeperTx'), setKeeperTx(ag.agent, keeperA!)).then((r) => r && setKeeper(''))}>
            {t('guard.act.setKeeper')}
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- (b) subscriptions

function Subscriptions({ subs, usdt: token, signal, keeper }: { subs: Address; usdt: Address; signal?: bigint; keeper?: bigint }) {
  const { t } = useGuardI18n()
  const { pc, chainId } = useNet()
  const { address } = useConnection()
  const { send, busy } = useTx()
  const plans = [
    { key: 'signal' as const, id: signal },
    { key: 'keeper' as const, id: keeper },
  ]
  const earnings = useQuery({
    queryKey: ['cerebr', 'subs', 'earnings', chainId, subs, address],
    enabled: !!pc && !!address,
    refetchInterval: 30_000,
    queryFn: () => subsEarnings(pc!, subs, address!),
  })
  return (
    <section className="card guard-subs">
      <div className="card-head">
        <h2>{t('guard.s.title')}</h2>
        <span className="pill">USDT</span>
      </div>
      <p className="small muted guard-lede">{t('guard.s.lede')}</p>
      <div className="guard-grid">
        {plans.map((p) =>
          p.id === undefined ? (
            <div key={p.key} className="guard-box">
              <h3>{p.key === 'signal' ? t('guard.s.signal') : t('guard.s.keeper')}</h3>
              <p className="tiny muted">{t('guard.s.noPlan')}</p>
            </div>
          ) : (
            <PlanBox key={p.key} kind={p.key} id={p.id} subs={subs} token={token} />
          ),
        )}
      </div>
      {address && earnings.data !== undefined && earnings.data > 0n && (
        <div className="guard-row guard-earn">
          <span className="small">{t('guard.s.earnings', { amt: usdt(earnings.data) })}</span>
          <button className="btn small primary" disabled={!!busy} onClick={() => void send(t('guard.s.claimTx', { amt: usdt(earnings.data) }), claimSubsTx(subs))}>
            {t('guard.s.claim')}
          </button>
        </div>
      )}
      <p className="tiny muted guard-note">
        {t('guard.s.api')} <a href="#tools/dev">{t('guard.s.apiLink')}</a>
      </p>
    </section>
  )
}

const MAX_PERIODS = 24

function PlanBox({ kind, id, subs, token }: { kind: 'signal' | 'keeper'; id: bigint; subs: Address; token: Address }) {
  const { t, lang } = useGuardI18n()
  const { pc, chainId, explorerAddr } = useNet()
  const { address } = useConnection()
  const { send, busy } = useTx()
  const { inFlight, guard } = useInFlight()
  const [n, setN] = useState(1)
  const q = useQuery({
    queryKey: ['cerebr', 'subs', 'plan', chainId, subs, id.toString(), address],
    enabled: !!pc,
    refetchInterval: 30_000,
    queryFn: async () => {
      const plan = await readPlan(pc!, subs, id, address)
      const [bal, allow] = address ? await Promise.all([balanceOf(pc!, token, address), allowance(pc!, token, address, subs)]) : [undefined, undefined]
      return { plan, bal, allow }
    },
  })
  const title = kind === 'signal' ? t('guard.s.signal') : t('guard.s.keeper')
  if (q.isLoading) return <div className="guard-box"><h3>{title}</h3><p className="tiny muted">{t('guard.loading')}</p></div>
  if (q.error || !q.data?.plan) return <div className="guard-box"><h3>{title}</h3><p className="tiny error">{t('guard.s.planMissing', { id })}</p></div>
  const { plan, bal, allow } = q.data as { plan: Plan; bal?: bigint; allow?: bigint }
  const total = plan.pricePerPeriod * BigInt(n)
  const now = BigInt(Math.floor(Date.now() / 1000))
  const active = plan.expiry !== undefined && plan.expiry > now
  const short = bal !== undefined && bal < total
  const needApprove = allow !== undefined && allow < total
  const days = periodDays(plan.period)
  const until = plan.expiry && plan.expiry > 0n ? new Date(Number(plan.expiry) * 1000).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) : undefined

  async function subscribe() {
    if (!pc || !address) return
    // Approve only when the allowance is short (a fresh read, resetting to 0 first where the token needs it).
    for (const step of approveSteps(token, subs, await allowance(pc, token, address, subs), total)) {
      const amt = (step.args as readonly [Address, bigint])[1]
      const ok = await send(t('guard.s.approveTx', { amt: okb(amt, USDT_DECIMALS) }), step, { refresh: false })
      if (!ok) return
    }
    await send(t('guard.s.subTx', { name: plan.name || title, n }), subscribeTx(subs, id, n))
  }

  return (
    <div className="guard-box">
      <div className="guard-agent-head">
        <h3>{title}</h3>
        <span className={`pill ${active ? 'on' : ''}`}>{active ? t('guard.s.active') : t('guard.s.inactive')}</span>
      </div>
      <dl className="quote">
        <Row k={t('guard.s.plan')} v={`#${id} ${plan.name}`} />
        <Row k={t('guard.s.price')} v={t('guard.s.priceVal', { amt: usdt(plan.pricePerPeriod), d: days })} strong />
        <Row k={t('guard.s.payee')} v={<Addr a={plan.payee} href={explorerAddr(plan.payee)} />} />
        {address && <Row k={t('guard.s.expiry')} v={active && until ? t('guard.s.until', { at: until }) : until ? t('guard.s.expired', { at: until }) : t('guard.s.never')} />}
        {address && <Row k={t('guard.s.balance')} v={`${usdt(bal)} USDT`} />}
      </dl>
      <div className="guard-row">
        <label className="guard-periods">
          <span className="tiny muted">{t('guard.s.periods', { d: days })}</span>
          <input className="input" type="number" min={1} max={MAX_PERIODS} value={n} onChange={(e) => setN(Math.min(MAX_PERIODS, Math.max(1, Math.floor(Number(e.target.value) || 1))))} />
        </label>
        <button className="btn small primary" disabled={!address || short || !!busy || inFlight} onClick={() => void guard(subscribe)}>
          {needApprove ? t('guard.s.approveSub', { amt: usdt(total) }) : active ? t('guard.s.extend', { amt: usdt(total) }) : t('guard.s.sub', { amt: usdt(total) })}
        </button>
      </div>
      {short && <p className="tiny error">{t('guard.s.short')}</p>}
      {!address && <p className="tiny muted">{t('guard.connect')}</p>}
      <p className="tiny muted">{active ? t('guard.s.extendNote') : t('guard.s.note')}</p>
    </div>
  )
}
