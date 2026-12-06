import { useEffect, useState, type ReactNode } from 'react'
import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import { isAddress, type Address } from 'viem'
import { useNet } from '../../hooks/useCpu.ts'
import { useInFlight, useTx } from '../../hooks/useTx.ts'
import { Addr, Pins, Row } from '../ui.tsx'
import { fmt, okb, parseAmount, shortAddr } from '../../lib/format.ts'
import {
  GUARD_PINS,
  USDT_DECIMALS,
  accel,
  bitsOfInputs,
  checkPolicy,
  clearCapsTx,
  createWalletTx,
  isAllowed,
  readHistory,
  readToken,
  readWallet,
  sameAddr,
  setAllowedTx,
  setCapsTx,
  setOperatorTx,
  setPolicyTx,
  simulateSpend,
  spendTx,
  transferTx,
  useGuardI18n,
  walletsOf,
  withdrawTx,
  type GuardKey,
  type PolicyCheck,
  type SpendCheck,
  type TokenState,
  type WalletState,
} from '../../lib/guard.ts'
import { clearPolicyDraft, readPolicyDraft, usePolicyI18n } from './PolicyTool.tsx'
import './guard.css'

/**
 * Wallet guardrail (#tools/guard): a GuardedWallet holds the funds, an operator (an AI agent's hot
 * key) may only spend what a taped-out policy circuit approves. The wallet feeds the policy three bits
 * (allowlisted, under the per-tx cap, under the daily cap) and transfers only when output bit0 is 1.
 * Every spend can be checked here first with a read-only eval(); nothing is sent until a button says so.
 */
export function GuardPanel() {
  const { t } = useGuardI18n()
  const { contracts, cfg, pc, chainId } = useNet()
  const a = accel(contracts)
  const { address } = useConnection()
  const [picked, setPicked] = useState<Address>()

  const wallets = useQuery({
    queryKey: ['cerebr', 'guard', 'wallets', chainId, a.guardFactory, address],
    enabled: !!pc && !!a.guardFactory && !!address,
    refetchInterval: 30_000,
    queryFn: () => walletsOf(pc!, a.guardFactory!, address!),
  })
  const list = wallets.data ?? []
  const current = picked && list.some((w) => sameAddr(w, picked)) ? picked : list[list.length - 1]

  if (!a.guardFactory || !cfg) return <NotDeployed what={t('guard.g.title')} />

  return (
    <div className="guard">
      <section className="card guard-intro">
        <div className="card-head">
          <h2>{t('guard.g.title')}</h2>
          <span className="pill on">{t('guard.noAdmin')}</span>
        </div>
        <p className="small muted guard-lede">{t('guard.g.lede')}</p>
        <ol className="guard-pins-key">
          {(['guard.pin.allowlistedLong', 'guard.pin.underPerTxLong', 'guard.pin.underDailyLong'] as const).map((k, i) => (
            <li key={k}>
              <span className="mono">{`x${i}`}</span> {t(k)}
            </li>
          ))}
        </ol>
        <p className="tiny muted">{t('guard.g.out')}</p>
      </section>

      <div className="guard-grid">
        <CreateWallet factory={a.guardFactory} token={a.usdt!} defaultPolicy={a.guardPolicy} onCreated={() => void wallets.refetch()} />

        <section className="card">
          <div className="card-head">
            <h2>{t('guard.mine.title')}</h2>
            {list.length > 0 && <span className="pill">{list.length}</span>}
          </div>
          {!address ? (
            <p className="empty small">{t('guard.connect')}</p>
          ) : wallets.isLoading ? (
            <p className="tiny muted">{t('guard.loading')}</p>
          ) : wallets.error ? (
            <p className="tiny error">{t('guard.readFail')}</p>
          ) : list.length === 0 ? (
            <p className="empty small">{t('guard.mine.none')}</p>
          ) : (
            <div className="guard-chips" role="tablist">
              {[...list].reverse().map((w) => (
                <button key={w} role="tab" aria-selected={sameAddr(w, current)} className={`guard-chip mono ${sameAddr(w, current) ? 'on' : ''}`} onClick={() => setPicked(w)}>
                  {shortAddr(w)}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {current && <ManageWallet key={current} wallet={current} circuits={cfg.circuits} usdt={a.usdt!} />}
    </div>
  )
}

/** The friendly card shown when a contract has no address on this network. */
export function NotDeployed({ what }: { what: string }) {
  const { t } = useGuardI18n()
  return (
    <section className="card guard-nd">
      <div className="card-head">
        <h2>{what}</h2>
        <span className="pill">{t('guard.nd.pill')}</span>
      </div>
      <p className="small muted">{t('guard.nd.body')}</p>
    </section>
  )
}

const usdt = (v: bigint | undefined) => (v === undefined ? '…' : fmt(v, 8, USDT_DECIMALS))
const parseUsdt = (v: string) => parseAmount(v, USDT_DECIMALS)
const asAddr = (v: string) => (isAddress(v.trim()) ? (v.trim() as Address) : undefined)
const asId = (v: string) => (/^\d{1,9}$/.test(v.trim()) && BigInt(v.trim()) > 0n ? BigInt(v.trim()) : undefined)

/** Live circuitInfo + 8-row truth table of a candidate policy circuit (read only). */
function usePolicyCheck(id: bigint | undefined) {
  const { pc, cfg, chainId } = useNet()
  return useQuery({
    queryKey: ['cerebr', 'guard', 'policy', chainId, cfg?.circuits, id?.toString()],
    enabled: !!pc && !!cfg && id !== undefined,
    staleTime: 60_000,
    retry: 0,
    queryFn: () => checkPolicy(pc!, cfg!.circuits, id!),
  })
}

function PolicyBadge({ id, q }: { id?: bigint; q: { data?: PolicyCheck; error: unknown; isLoading: boolean } }) {
  const { t } = useGuardI18n()
  if (id === undefined) return null
  if (q.isLoading) return <p className="tiny muted">{t('guard.policy.checking', { id })}</p>
  if (q.error || !q.data) return <p className="tiny error">{t('guard.policy.missing', { id })}</p>
  const p = q.data
  if (!p.ok) return <p className="tiny error">{t('guard.policy.bad', { id, nIn: p.nIn, nOut: p.nOut, nState: p.nState })}</p>
  return (
    <div className="guard-policy">
      <div className="guard-policy-head">
        <span className={`pill ${p.isAnd ? 'on' : ''}`}>{p.isAnd ? t('guard.policy.and') : t('guard.policy.custom')}</span>
        <span className="tiny muted mono">{t('guard.policy.gates', { n: p.gateCount })}</span>
      </div>
      {p.table && (
        <div className="guard-tt mono" aria-label={t('guard.policy.table')}>
          {p.table.map((v, r) => (
            <span key={r} className={v ? 'on' : ''} title={t('guard.policy.row', { bits: [0, 1, 2].map((i) => (r >> i) & 1).join(''), v })}>
              {[0, 1, 2].map((i) => (r >> i) & 1).join('')}→{v}
            </span>
          ))}
        </div>
      )}
      {!p.isAnd && <p className="tiny guard-warn">{t('guard.policy.customWarn')}</p>}
    </div>
  )
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="guard-field">
      <span className="tiny muted">{label}</span>
      {children}
      {hint}
    </label>
  )
}

function CreateWallet({ factory, token, defaultPolicy, onCreated }: { factory: Address; token: Address; defaultPolicy?: bigint; onCreated: () => void }) {
  const { t } = useGuardI18n()
  const { address } = useConnection()
  const { send, busy } = useTx()
  // A draft from #tools/policy (plain-words policy), applied once: read here, cleared after mount.
  const { t: tp } = usePolicyI18n()
  const [draft] = useState(readPolicyDraft)
  useEffect(() => {
    if (draft) clearPolicyDraft()
  }, [draft])
  const [operator, setOperator] = useState('')
  const [policy, setPolicy] = useState(draft?.policy ?? defaultPolicy?.toString() ?? '')
  const [perTx, setPerTx] = useState(draft?.perTx ?? '5')
  const [daily, setDaily] = useState(draft?.daily ?? '5')
  const op = asAddr(operator)
  const id = asId(policy)
  const pt = parseUsdt(perTx)
  const dc = parseUsdt(daily)
  const check = usePolicyCheck(id)
  const ready = !!op && id !== undefined && pt !== undefined && dc !== undefined && !!check.data?.ok && !!address
  const opIsMe = !!op && sameAddr(op, address)

  async function create() {
    if (!ready) return
    const r = await send(t('guard.create.tx'), createWalletTx(factory, op!, id!, token, pt!, dc!))
    if (r) onCreated()
  }

  return (
    <section className="card">
      <div className="card-head">
        <h2>{t('guard.create.title')}</h2>
      </div>
      <form
        className="guard-form"
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        {draft && <p className="tiny policy-draft">{tp('policy.draft.applied', { text: draft.text })}</p>}
        <Field label={t('guard.f.operator')} hint={<span className="tiny muted">{opIsMe ? t('guard.f.operatorMe') : t('guard.f.operatorHint')}</span>}>
          <span className="guard-inline">
            <input className="input" value={operator} onChange={(e) => setOperator(e.target.value)} placeholder="0x…" spellCheck={false} />
            {address && (
              <button type="button" className="btn small ghost" onClick={() => setOperator(address)}>
                {t('guard.f.useMine')}
              </button>
            )}
          </span>
          {operator && !op && <span className="tiny error">{t('guard.f.badAddr')}</span>}
        </Field>
        <Field label={t('guard.f.policy')} hint={<span className="tiny muted">{defaultPolicy ? t('guard.f.policyDefault', { id: defaultPolicy }) : t('guard.f.policyHint')}</span>}>
          <input className="input" inputMode="numeric" value={policy} onChange={(e) => setPolicy(e.target.value.replace(/\D/g, ''))} placeholder="#" />
        </Field>
        <PolicyBadge id={id} q={check} />
        <div className="guard-2">
          <Field label={t('guard.f.perTx')}>
            <input className="input" inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value.replace(',', '.'))} />
            {perTx && pt === undefined && <span className="tiny error">{t('guard.f.badAmount')}</span>}
          </Field>
          <Field label={t('guard.f.daily')}>
            <input className="input" inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value.replace(',', '.'))} />
            {daily && dc === undefined && <span className="tiny error">{t('guard.f.badAmount')}</span>}
          </Field>
        </div>
        {pt !== undefined && dc !== undefined && pt > dc && <p className="tiny guard-warn">{t('guard.f.capsWarn')}</p>}
        <p className="tiny muted">{t('guard.create.note')}</p>
        <button className="btn primary" type="submit" disabled={!ready || !!busy}>
          {address ? t('guard.create.btn') : t('guard.connect')}
        </button>
      </form>
    </section>
  )
}

function ManageWallet({ wallet, circuits, usdt: usdtAddr }: { wallet: Address; circuits: Address; usdt: Address }) {
  const { t } = useGuardI18n()
  const { pc, chainId, explorerAddr } = useNet()
  const { address } = useConnection()
  const w = useQuery({
    queryKey: ['cerebr', 'guard', 'wallet', chainId, wallet],
    enabled: !!pc,
    refetchInterval: 15_000,
    queryFn: () => readWallet(pc!, wallet),
  })
  const tok = useQuery({
    queryKey: ['cerebr', 'guard', 'token', chainId, wallet, usdtAddr],
    enabled: !!pc,
    refetchInterval: 15_000,
    queryFn: () => readToken(pc!, wallet, usdtAddr),
  })
  if (w.error) return <p className="banner warn small">{t('guard.readFail')}</p>
  if (!w.data) return <p className="tiny muted">{t('guard.loading')}</p>
  const s = w.data
  const k = tok.data
  const isOwner = sameAddr(s.owner, address)
  const isOperator = sameAddr(s.operator, address)

  return (
    <>
      <section className="guard-grid">
        <div className="card">
          <div className="card-head">
            <h2>{t('guard.w.title')}</h2>
            <span className="tiny muted">{isOwner ? t('guard.w.youOwner') : isOperator ? t('guard.w.youOperator') : t('guard.w.viewer')}</span>
          </div>
          <dl className="quote">
            <Row k={t('guard.w.address')} v={<Addr a={wallet} href={explorerAddr(wallet)} />} />
            <Row k={t('guard.w.owner')} v={<Addr a={s.owner} href={explorerAddr(s.owner)} />} />
            <Row k={t('guard.w.operator')} v={<Addr a={s.operator} href={explorerAddr(s.operator)} />} />
            <Row k={t('guard.w.policy')} v={<a href={`#playground/${s.policyCircuit}`}>#{s.policyCircuit.toString()}</a>} />
            <Row k={t('guard.w.perTx')} v={k && !k.capsSet ? '-' : `${usdt(k?.perTxCap)} USDT`} />
            <Row k={t('guard.w.daily')} v={k && !k.capsSet ? '-' : `${usdt(k?.dailyCap)} USDT`} />
            <Row k={t('guard.w.balance')} v={`${usdt(k?.balance)} ${k?.symbol ?? 'USDT'}`} strong />
            <Row k={t('guard.w.spentToday')} v={`${usdt(k?.spent24h)} / ${usdt(k?.dailyCap)}`} />
          </dl>
          {k && !k.capsSet && <p className="tiny guard-warn">{t('guard.w.noCaps')}</p>}
          {k && k.resetsAt > 0n && <p className="tiny muted guard-note">{t('guard.w.resetsAt', { at: new Date(Number(k.resetsAt) * 1000).toLocaleString() })}</p>}
          <p className="tiny muted guard-note">{t('guard.w.dayNote')}</p>
          <Fund wallet={wallet} token={usdtAddr} />
        </div>
        <Simulate w={s} circuits={circuits} token={usdtAddr} tok={k} canSpend={isOperator} />
      </section>

      {isOwner && <OwnerTools w={s} token={usdtAddr} tok={k} balance={k?.balance} />}

      <History wallet={wallet} />
    </>
  )
}

/** Moves USDT from the connected wallet into the guarded wallet (a plain ERC-20 transfer). */
function Fund({ wallet, token }: { wallet: Address; token: Address }) {
  const { t } = useGuardI18n()
  const { address } = useConnection()
  const { send, busy } = useTx()
  const [v, setV] = useState('')
  const amt = parseUsdt(v)
  return (
    <form
      className="guard-row"
      onSubmit={(e) => {
        e.preventDefault()
        if (amt) void send(t('guard.fund.tx', { amt: okb(amt, USDT_DECIMALS) }), transferTx(token, wallet, amt)).then((r) => r && setV(''))
      }}
    >
      <input className="input" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value.replace(',', '.'))} placeholder="USDT" aria-label={t('guard.fund.label')} />
      <button className="btn small" type="submit" disabled={!amt || !address || !!busy}>
        {t('guard.fund.btn')}
      </button>
    </form>
  )
}

/** The three pins and the policy's verdict for a hypothetical spend: read-only reads + eval(). */
function Simulate({ w, circuits, token, tok, canSpend }: { w: WalletState; circuits: Address; token: Address; tok?: TokenState; canSpend: boolean }) {
  const { t } = useGuardI18n()
  const { pc } = useNet()
  const { send, busy } = useTx()
  const { inFlight, guard } = useInFlight()
  const [to, setTo] = useState('')
  const [v, setV] = useState('')
  const [res, setRes] = useState<SpendCheck>()
  const [err, setErr] = useState<string>()
  const toA = asAddr(to)
  const amt = parseUsdt(v)
  useEffect(() => {
    setRes(undefined)
    setErr(undefined)
  }, [to, v, w.policyCircuit, tok?.perTxCap, tok?.dailyCap, tok?.capsSet])

  async function run() {
    if (!pc || !toA || amt === undefined) return
    setErr(undefined)
    try {
      setRes(await simulateSpend(pc, circuits, w, token, toA, amt))
    } catch {
      setErr(t('guard.sim.fail'))
    }
  }

  const labels = GUARD_PINS.map((p) => t(`guard.pin.${p}` as GuardKey))
  const bits = res ? GUARD_PINS.map((p) => (res.bits[p] ? 1 : 0)) : [0, 0, 0]

  return (
    <div className="card guard-sim">
      <div className="card-head">
        <h2>{t('guard.sim.title')}</h2>
        <span className="pill">{t('guard.sim.readOnly')}</span>
      </div>
      <p className="tiny muted">{t('guard.sim.lede')}</p>
      <form
        className="guard-form"
        onSubmit={(e) => {
          e.preventDefault()
          void guard(run)
        }}
      >
        <Field label={t('guard.sim.to')}>
          <input className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="0x…" spellCheck={false} />
          {to && !toA && <span className="tiny error">{t('guard.f.badAddr')}</span>}
        </Field>
        <Field label={t('guard.sim.amount')}>
          <input className="input" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value.replace(',', '.'))} placeholder="1.5" />
        </Field>
        <button className="btn small" type="submit" disabled={!toA || amt === undefined || inFlight}>
          {t('guard.sim.btn')}
        </button>
      </form>
      {err && <p className="tiny error">{err}</p>}
      <div className={`guard-sim-out ${res ? '' : 'idle'}`}>
        <Pins labels={labels} bits={bits} />
        <div className="guard-verdict-row">
          <span className="tiny muted mono">{res ? t('guard.sim.inputs', { hex: `0x0${res.inputs}`, bits: bits.join('') }) : t('guard.sim.idle')}</span>
          {res && (
            <span className={`guard-verdict ${res.approved === undefined ? 'unknown' : res.approved ? 'ok' : 'no'}`}>
              {res.approved === undefined ? t('guard.v.unknown') : res.approved ? t('guard.v.approve') : t('guard.v.block')}
            </span>
          )}
        </div>
        {res && <p className="tiny muted">{t('guard.sim.spent', { spent: usdt(res.spent24h), cap: usdt(tok?.dailyCap) })}</p>}
        {res && !res.capsSet && <p className="tiny guard-warn">{t('guard.sim.noCaps')}</p>}
      </div>
      {canSpend && res && toA && amt !== undefined && (
        <div className="guard-row">
          <button className="btn small primary" disabled={!!busy} onClick={() => void send(t('guard.spend.tx', { amt: okb(amt, USDT_DECIMALS) }), spendTx(w.address, token, toA, amt))}>
            {res.approved ? t('guard.spend.btn') : t('guard.spend.btnBlocked')}
          </button>
          <span className="tiny muted">{t('guard.spend.note')}</span>
        </div>
      )}
    </div>
  )
}

function OwnerTools({ w, token, tok, balance }: { w: WalletState; token: Address; tok?: TokenState; balance?: bigint }) {
  const { t } = useGuardI18n()
  const { pc, chainId } = useNet()
  const { send, busy } = useTx()
  const [allow, setAllow] = useState('')
  const [perTx, setPerTx] = useState('')
  const [daily, setDaily] = useState('')
  const [op, setOp] = useState('')
  const [policy, setPolicy] = useState('')
  const [wd, setWd] = useState('')
  const allowA = asAddr(allow)
  const allowed = useQuery({
    queryKey: ['cerebr', 'guard', 'allowed', chainId, w.address, allowA],
    enabled: !!pc && !!allowA,
    queryFn: () => isAllowed(pc!, w.address, allowA!),
  })
  const pt = parseUsdt(perTx)
  const dc = parseUsdt(daily)
  const opA = asAddr(op)
  const pid = asId(policy)
  const check = usePolicyCheck(pid)
  const wdAmt = parseUsdt(wd)
  const b = !!busy

  return (
    <section className="card guard-owner">
      <div className="card-head">
        <h2>{t('guard.o.title')}</h2>
        <span className="pill on">{t('guard.o.ownerOnly')}</span>
      </div>
      <div className="guard-owner-grid">
        <div className="guard-box">
          <h3>{t('guard.o.allow')}</h3>
          <input className="input" value={allow} onChange={(e) => setAllow(e.target.value)} placeholder="0x…" spellCheck={false} aria-label={t('guard.o.allow')} />
          <span className="tiny muted">
            {!allowA ? t('guard.o.allowHint') : allowed.data === undefined ? '…' : allowed.data ? t('guard.o.isAllowed') : t('guard.o.notAllowed')}
          </span>
          <div className="guard-row">
            <button className="btn small" disabled={!allowA || b || allowed.data === true} onClick={() => void send(t('guard.o.allowTx', { a: shortAddr(allowA) }), setAllowedTx(w.address, allowA!, true))}>
              {t('guard.o.add')}
            </button>
            <button className="btn small danger" disabled={!allowA || b || allowed.data === false} onClick={() => void send(t('guard.o.removeTx', { a: shortAddr(allowA) }), setAllowedTx(w.address, allowA!, false))}>
              {t('guard.o.remove')}
            </button>
          </div>
        </div>

        <div className="guard-box">
          <h3>{t('guard.o.caps')}</h3>
          <div className="guard-2">
            <input className="input" inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value.replace(',', '.'))} placeholder={tok?.capsSet ? usdt(tok.perTxCap) : '5'} aria-label={t('guard.f.perTx')} />
            <input className="input" inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value.replace(',', '.'))} placeholder={tok?.capsSet ? usdt(tok.dailyCap) : '5'} aria-label={t('guard.f.daily')} />
          </div>
          <span className="tiny muted">{t('guard.o.capsHint')}</span>
          <div className="guard-row">
            <button
              className="btn small"
              disabled={b || (pt === undefined && dc === undefined) || (!tok?.capsSet && (pt === undefined || dc === undefined))}
              onClick={() => void send(t('guard.o.capsTx'), setCapsTx(w.address, token, pt ?? tok?.perTxCap ?? 0n, dc ?? tok?.dailyCap ?? 0n))}
            >
              {t('guard.o.save')}
            </button>
            <button className="btn small danger" disabled={b || !tok?.capsSet} onClick={() => void send(t('guard.o.clearCapsTx'), clearCapsTx(w.address, token))}>
              {t('guard.o.clearCaps')}
            </button>
          </div>
        </div>

        <div className="guard-box">
          <h3>{t('guard.o.operator')}</h3>
          <input className="input" value={op} onChange={(e) => setOp(e.target.value)} placeholder={shortAddr(w.operator)} spellCheck={false} aria-label={t('guard.o.operator')} />
          <span className="tiny muted">{t('guard.o.operatorHint')}</span>
          <button className="btn small" disabled={!opA || b || sameAddr(opA, w.operator)} onClick={() => void send(t('guard.o.operatorTx'), setOperatorTx(w.address, opA!))}>
            {t('guard.o.save')}
          </button>
        </div>

        <div className="guard-box">
          <h3>{t('guard.o.policy')}</h3>
          <input className="input" inputMode="numeric" value={policy} onChange={(e) => setPolicy(e.target.value.replace(/\D/g, ''))} placeholder={`#${w.policyCircuit}`} aria-label={t('guard.o.policy')} />
          <PolicyBadge id={pid} q={check} />
          <button className="btn small" disabled={pid === undefined || !check.data?.ok || b || pid === w.policyCircuit} onClick={() => void send(t('guard.o.policyTx', { id: pid! }), setPolicyTx(w.address, pid!))}>
            {t('guard.o.save')}
          </button>
        </div>

        <div className="guard-box">
          <h3>{t('guard.o.withdraw')}</h3>
          <span className="guard-inline">
            <input className="input" inputMode="decimal" value={wd} onChange={(e) => setWd(e.target.value.replace(',', '.'))} placeholder="USDT" aria-label={t('guard.o.withdraw')} />
            <button type="button" className="btn small ghost" disabled={!balance} onClick={() => balance !== undefined && setWd(okb(balance, USDT_DECIMALS).replace(/,/g, ''))}>
              {t('guard.o.max')}
            </button>
          </span>
          <span className="tiny muted">{t('guard.o.withdrawHint')}</span>
          <button
            className="btn small"
            disabled={!wdAmt || b || (balance !== undefined && wdAmt > balance)}
            onClick={() => void send(t('guard.o.withdrawTx', { amt: okb(wdAmt!, USDT_DECIMALS) }), withdrawTx(w.address, token, wdAmt!)).then((r) => r && setWd(''))}
          >
            {t('guard.o.withdrawBtn')}
          </button>
        </div>
      </div>
    </section>
  )
}

const STEP = 1_000n
const MAX_DEPTH = 10_000n

/** Spent / Blocked events over the last `depth` blocks, scanned in 100-block windows. */
function History({ wallet }: { wallet: Address }) {
  const { t } = useGuardI18n()
  const { pc, chainId, explorerTx } = useNet()
  const [depth, setDepth] = useState(STEP)
  const q = useQuery({
    queryKey: ['cerebr', 'guard', 'history', chainId, wallet, depth.toString()],
    enabled: !!pc,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const head = await pc!.getBlockNumber()
      const from = head > depth ? head - depth + 1n : 0n
      return { head, from, rows: await readHistory(pc!, wallet, from, head) }
    },
  })
  const rows = q.data?.rows ?? []
  return (
    <section className="card guard-history">
      <div className="card-head">
        <h2>{t('guard.h.title')}</h2>
        <span className="tiny muted mono">{q.data ? t('guard.h.range', { from: q.data.from.toLocaleString('en-US'), to: q.data.head.toLocaleString('en-US') }) : '…'}</span>
      </div>
      {q.error ? (
        <p className="tiny error">{t('guard.h.fail')}</p>
      ) : q.isLoading ? (
        <p className="tiny muted">{t('guard.h.scanning', { n: depth.toLocaleString('en-US') })}</p>
      ) : rows.length === 0 ? (
        <p className="empty small">{t('guard.h.none', { n: depth.toLocaleString('en-US') })}</p>
      ) : (
        <ul className="guard-log">
          {rows.map((r) => {
            const bits = bitsOfInputs(r.inputs)
            const href = explorerTx(r.tx)
            return (
              <li key={`${r.tx}-${r.kind}-${r.to}-${r.amount}`} className={r.kind}>
                <span className={`guard-verdict ${r.kind === 'spent' ? 'ok' : 'no'}`}>{r.kind === 'spent' ? t('guard.h.spent') : t('guard.h.blocked')}</span>
                <span className="mono">{usdt(r.amount)}</span>
                <span className="mono guard-log-to">→ {shortAddr(r.to)}</span>
                <span className="mono tiny muted" title={t('guard.h.bitsTitle')}>
                  {bits.join('')}
                </span>
                {href ? (
                  <a className="mono tiny" href={href} target="_blank" rel="noreferrer">
                    #{r.blockNumber.toString()}
                  </a>
                ) : (
                  <span className="mono tiny">#{r.blockNumber.toString()}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <div className="guard-row">
        <button className="btn small ghost" disabled={q.isFetching || depth >= MAX_DEPTH} onClick={() => setDepth((d) => (d + STEP > MAX_DEPTH ? MAX_DEPTH : d + STEP))}>
          {t('guard.h.older')}
        </button>
        <button className="btn small ghost" disabled={q.isFetching} onClick={() => void q.refetch()}>
          {t('guard.h.refresh')}
        </button>
        <span className="tiny muted">{t('guard.h.note')}</span>
      </div>
    </section>
  )
}
