import { useEffect, useMemo, useState } from 'react'
import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import { isAddress, keccak256, type Address, type Hex } from 'viem'
import { circuitsAbi, scanNetlist } from '@cerebr/sdk/tapeout'
import { useCircuits, useCpu, useNet } from '../../hooks/useCpu.ts'
import { useToasts } from '../../hooks/useToasts.tsx'
import { tapedOutId, tapeoutTx } from '../../lib/cerebr.ts'
import { okb } from '../../lib/format.ts'
import { approveSteps, exactUsdt, fmtUsdt, parseUsdt, readAllowance } from '../../lib/oracle.ts'
import {
  MAX_CASES,
  bitsToHex,
  bountyRefBound,
  checkSolution,
  claimBountyTx,
  clearCommit,
  commitTx,
  commitment,
  finalizeTx,
  hasWinner,
  hexToBits,
  isBits,
  loadCommit,
  maxGatesFor,
  memorizerGates,
  postTx,
  randomSalt,
  readBounties,
  readCases,
  readClaimable,
  readCommit,
  readNetlistHash,
  refundTx,
  revealTx,
  saveCommit,
  type Bounty,
  type Commit,
} from '../../lib/bounty.ts'
import { Addr, Row, Seg } from '../ui.tsx'
import { useI18n } from '../../i18n/index.tsx'
import { useCircuitText } from '../../i18n/circuits.ts'
import { NotDeployed, mhref, sameAddr, useAccel, useUsdtWallet, useModelsTx, modelsError } from './shared.tsx'

const nowSec = () => BigInt(Math.floor(Date.now() / 1000))

type Status = 'open' | 'provisional' | 'solved' | 'expired' | 'refunded'
/**
 * Reveals are accepted until the deadline (inclusive). A valid reveal makes a provisional winner, credited by
 * finalize() after the challenge window; with no winner the poster can refund after the deadline. Both credit
 * claimable(), withdrawn with claim(to).
 */
const statusOf = (b: Bounty): Status =>
  b.solved ? 'solved' : b.refunded ? 'refunded' : hasWinner(b) ? 'provisional' : b.deadline < nowSec() ? 'expired' : 'open'

function useBounties() {
  const { chainId, pc } = useNet()
  const { bounty } = useAccel()
  return useQuery({
    queryKey: ['cerebr', 'models', 'bounties', chainId, bounty],
    enabled: !!pc && !!bounty,
    refetchInterval: 20_000,
    queryFn: () => readBounties(pc!, bounty!),
  })
}

const fmtDate = (s: bigint) => new Date(Number(s) * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** #models/bounties: list, detail (cases, solve with commit-reveal, refund) and the post form. */
export function Bounties() {
  const { bounty, usdt } = useAccel()
  const { t } = useI18n()
  const [view, setView] = useState<'list' | 'post'>('list')
  const [selected, setSelected] = useState<string>()
  const q = useBounties()
  if (!bounty || !usdt) return <NotDeployed what="ModelBounty" />
  const b = q.data?.find((x) => x.id.toString() === selected)

  return (
    <>
      <p className="muted models-lede">{t('models.b.lede')}</p>
      <ClaimBar bounty={bounty} />
      <div className="models-toolbar">
        <Seg
          small
          value={view}
          onChange={(v) => {
            setView(v)
            setSelected(undefined)
          }}
          options={[
            ['list', t('models.b.tabList')],
            ['post', t('models.b.tabPost')],
          ]}
        />
      </div>
      {view === 'post' ? (
        <PostForm bounty={bounty} usdt={usdt} onPosted={() => setView('list')} />
      ) : b ? (
        <BountyDetail b={b} bounty={bounty} onBack={() => setSelected(undefined)} />
      ) : q.isLoading ? (
        <div className="skeleton" style={{ height: 200 }} />
      ) : q.error ? (
        <p className="error small">{modelsError(q.error)}</p>
      ) : !q.data?.length ? (
        <div className="empty">{t('models.b.none')}</div>
      ) : (
        <div className="models-grid">
          {q.data.map((x) => (
            <button key={x.id.toString()} className="models-card models-bounty" onClick={() => setSelected(x.id.toString())}>
              <div className="models-card-top">
                <span className="mono muted">#{x.id.toString()}</span>
                <span className="models-card-name">{fmtUsdt(x.reward)} USDT</span>
                <StatusPill s={statusOf(x)} />
              </div>
              <p className="models-card-desc small muted">{x.spec || t('models.b.noSpec')}</p>
              <dl className="models-kv">
                <div>
                  <dt>{t('models.card.io')}</dt>
                  <dd className="mono">
                    {x.nIn} → {x.nOut}
                  </dd>
                </div>
                <div>
                  <dt>{t('models.b.cases')}</dt>
                  <dd className="mono">{x.caseCount.toString()}</dd>
                </div>
                <div>
                  <dt>{t('models.b.maxGates')}</dt>
                  <dd className="mono">{x.maxGates.toLocaleString('en-US')}</dd>
                </div>
                <div>
                  <dt>{t('models.b.deadline')}</dt>
                  <dd className="mono">{fmtDate(x.deadline)}</dd>
                </div>
              </dl>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

/**
 * Rewards won and refunds are credited, not sent: the connected wallet claims them here, to itself or to another
 * address (useful when the token refuses transfers to the winner's address).
 */
function ClaimBar({ bounty }: { bounty: Address }) {
  const { t } = useI18n()
  const { address } = useConnection()
  const { chainId, pc } = useNet()
  const { run: send, guard, busy } = useModelsTx()
  const [to, setTo] = useState('')
  const q = useQuery({
    queryKey: ['cerebr', 'models', 'bountyClaimable', chainId, bounty, address],
    enabled: !!pc && !!address,
    refetchInterval: 20_000,
    queryFn: () => readClaimable(pc!, bounty, address!),
  })
  const amount = q.data ?? 0n
  if (!address || amount === 0n) return null
  const dest = to.trim()
  const badTo = dest !== '' && !isAddress(dest)
  const target = (dest === '' ? address : dest) as Address
  return (
    <section className="card models-claimbar">
      <div className="card-head">
        <h2>{t('models.b.claimTitle')}</h2>
        <span className="mono">{exactUsdt(amount)} USDT</span>
      </div>
      <p className="tiny muted">{t('models.b.claimNote')}</p>
      <div className="models-row">
        <label className="models-label">
          {t('models.b.claimTo')}
          <input className="input mono" value={to} onChange={(e) => setTo(e.target.value)} placeholder={address} spellCheck={false} />
        </label>
      </div>
      {badTo && <p className="tiny error">{t('models.b.claimBadTo')}</p>}
      <div className="models-actions">
        <button className="btn small primary" disabled={busy || badTo} onClick={() => void guard(() => send(t('models.b.claimTx', { amount: exactUsdt(amount) }), claimBountyTx(bounty, target)))}>
          {t('models.b.claim', { amount: exactUsdt(amount) })}
        </button>
      </div>
    </section>
  )
}

function StatusPill({ s }: { s: Status }) {
  const { t } = useI18n()
  return <span className={`pill ${s === 'open' || s === 'provisional' ? 'on' : s === 'expired' ? 'bad' : ''}`}>{t(`models.b.st.${s}`)}</span>
}

function BountyDetail({ b, bounty, onBack }: { b: Bounty; bounty: Address; onBack: () => void }) {
  const { t } = useI18n()
  const { address } = useConnection()
  const { chainId, pc, explorerAddr } = useNet()
  const { run: send, guard, busy } = useModelsTx()
  const status = statusOf(b)
  const cases = useQuery({
    queryKey: ['cerebr', 'models', 'cases', chainId, bounty, b.id.toString(), b.caseCount.toString()],
    enabled: !!pc,
    staleTime: Infinity,
    queryFn: () => readCases(pc!, bounty, b.id, b.caseCount),
  })
  const poster = sameAddr(b.poster, address)
  return (
    <>
      <div className="models-back small">
        <button className="link" onClick={onBack}>
          {t('models.b.back')}
        </button>
      </div>
      <div className="models-cols">
        <div className="models-col">
          <section className="card">
            <div className="card-head">
              <h2>{t('models.b.title', { id: b.id })}</h2>
              <StatusPill s={status} />
            </div>
            <p className="models-spec">{b.spec || t('models.b.noSpec')}</p>
            <dl className="quote">
              <Row k={t('models.b.reward')} v={`${exactUsdt(b.reward)} USDT`} strong />
              <Row k={t('models.card.io')} v={`${b.nIn} → ${b.nOut}`} />
              <Row k={t('models.b.cases')} v={b.caseCount.toString()} />
              <Row k={t('models.b.maxGates')} v={b.maxGates.toLocaleString('en-US')} />
              <Row k={t('models.b.deadline')} v={fmtDate(b.deadline)} />
              <Row k={t('models.b.poster')} v={poster ? t('models.you') : <Addr a={b.poster} href={explorerAddr(b.poster)} />} />
              {hasWinner(b) && <Row k={b.solved ? t('models.b.winner') : t('models.b.provisionalWinner')} v={sameAddr(b.winner, address) ? t('models.you') : <Addr a={b.winner} href={explorerAddr(b.winner)} />} />}
              {hasWinner(b) && <Row k={t('models.b.winning')} v={<a href={mhref(b.winningCircuit)}>#{b.winningCircuit.toString()}</a>} />}
              {status === 'provisional' && <Row k={t('models.b.challengeEnds')} v={fmtDate(b.challengeEnds)} />}
              {status === 'provisional' && <Row k={t('models.b.winnerCommit')} v={t('models.b.blockN', { block: b.winnerCommitBlock })} />}
            </dl>
            {status === 'provisional' && (
              <>
                <p className="tiny muted">{t('models.b.challengeNote')}</p>
                <div className="models-actions">
                  <button
                    className="btn small primary"
                    disabled={busy || b.challengeEnds >= nowSec() || !address}
                    onClick={() => void guard(() => send(t('models.b.finalizeTx', { id: b.id }), finalizeTx(bounty, b.id)))}
                  >
                    {b.challengeEnds >= nowSec() ? t('models.b.finalizeAt', { at: fmtDate(b.challengeEnds + 1n) }) : t('models.b.finalize', { amount: exactUsdt(b.reward) })}
                  </button>
                </div>
              </>
            )}
            {poster && status === 'expired' && (
              <div className="models-actions">
                <button className="btn small warn" disabled={busy} onClick={() => void guard(() => send(t('models.b.refundTx', { id: b.id }), refundTx(bounty, b.id)))}>
                  {t('models.b.refund', { amount: exactUsdt(b.reward) })}
                </button>
              </div>
            )}
          </section>
          <section className="card">
            <div className="card-head">
              <h2>{t('models.b.casesTitle')}</h2>
            </div>
            {cases.data ? (
              <div className="models-table-wrap models-cases">
                <table className="models-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>{t('models.b.input')}</th>
                      <th>{t('models.b.expected')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cases.data.map((c, i) => (
                      <tr key={i}>
                        <td className="mono muted">{i}</td>
                        <td className="mono">{hexToBits(c.input, b.nIn)}</td>
                        <td className="mono">{hexToBits(c.expected, b.nOut)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : cases.error ? (
              <p className="error small">{modelsError(cases.error)}</p>
            ) : (
              <div className="skeleton" style={{ height: 100 }} />
            )}
            <p className="tiny muted">{t('models.b.bitsNote')}</p>
          </section>
        </div>
        <div className="models-col">
          {status === 'open' || (status === 'provisional' && b.challengeEnds >= nowSec()) ? (
            poster ? (
              <section className="card">
                <p className="small muted">{t('models.b.posterCannotSolve')}</p>
              </section>
            ) : (
              <Solve b={b} bounty={bounty} />
            )
          ) : null}
        </div>
      </div>
    </>
  )
}

/**
 * Four steps: 1. commit to the netlist hash (salt kept in this browser), 2. tape the netlist out at least one
 * block later, 3. reveal (dry check first), 4. finalize after the challenge window.
 */
function Solve({ b, bounty }: { b: Bounty; bounty: Address }) {
  const { t } = useI18n()
  const ct = useCircuitText()
  const { address } = useConnection()
  const { chainId, cfg, pc, blockNumber } = useNet()
  const { circuits } = useCircuits()
  const { cpu } = useCpu()
  const { run: send, guard, busy } = useModelsTx()
  const { push } = useToasts()
  const [source, setSource] = useState<'new' | 'owned'>('new')
  const [hex, setHex] = useState('')
  const [pick, setPick] = useState('')
  const [dry, setDry] = useState<{ id: string; ok: boolean; first?: number; err?: string }>()
  const [saved, setSaved] = useState<Commit | undefined>(() => (address ? loadCommit(chainId, bounty, b.id, address) : undefined))
  const [unsaved, setUnsaved] = useState(false)
  useEffect(() => setSaved(address ? loadCommit(chainId, bounty, b.id, address) : undefined), [address, chainId, bounty, b.id])

  // The onchain commit is the source of truth for "committed in block N"; the salt and netlist only live here.
  const onchain = useQuery({
    queryKey: ['cerebr', 'models', 'commit', chainId, bounty, b.id.toString(), address, saved?.commitment],
    enabled: !!pc && !!address && !!saved,
    refetchInterval: 6_000,
    queryFn: () => readCommit(pc!, bounty, b.id, address!, saved!.commitment),
  })
  const commitBlock = onchain.data && onchain.data.block > 0n ? onchain.data.block : saved?.block ? BigInt(saved.block) : undefined
  const mine = useMemo(() => (circuits ?? []).filter((c) => sameAddr(c.owner, address)), [circuits, address])
  const fits = (c: (typeof mine)[number]) => c.nIn === b.nIn && c.nOut === b.nOut && c.nState === 0 && c.gateCount <= b.maxGates
  const chosen = mine.find((c) => c.id.toString() === pick)

  /** The pasted netlist, checked against the bounty pins and turned into (hash, refBound). */
  const pasted = useMemo(() => {
    const h = hex.trim().toLowerCase()
    if (!h) return undefined
    if (!/^0x([0-9a-f]{2})+$/.test(h)) return { error: t('models.b.nlBadHex') }
    if (!cfg) return undefined
    try {
      const stats = scanNetlist(h as Hex, b.nIn, b.nOut)
      const refBound = bountyRefBound(h as Hex, b.nIn, b.nOut, cfg.circuits)
      return { netlist: h as Hex, refBound, nand: stats.nand, latch: stats.latch, refs: stats.refs.length }
    } catch (e) {
      return { error: modelsError(e) }
    }
  }, [hex, b.nIn, b.nOut, cfg, t])
  const pastedOk = pasted && !('error' in pasted) ? pasted : undefined

  // After tape-out: the dry check runs on its own, so the reveal button only lights up for a passing circuit.
  const revealId = saved?.circuitId
  const check = useQuery({
    queryKey: ['cerebr', 'models', 'check', chainId, bounty, b.id.toString(), revealId],
    enabled: !!pc && !!revealId,
    staleTime: 30_000,
    queryFn: () => checkSolution(pc!, bounty, b.id, BigInt(revealId!)),
  })

  const now = nowSec()
  const iWin = hasWinner(b) && sameAddr(b.winner, address)
  const canTapeout = !!saved && !saved.circuitId && commitBlock !== undefined && blockNumber !== undefined && blockNumber > commitBlock
  const canReveal = !!saved && !!saved.circuitId && !saved.revealed && commitBlock !== undefined && blockNumber !== undefined && blockNumber > commitBlock && check.data?.ok === true
  /** With a provisional winner, only an earlier commit can still win. */
  const tooLate = hasWinner(b) && !iWin && commitBlock !== undefined && b.winnerCommitBlock > 0n && commitBlock >= b.winnerCommitBlock
  const lock = busy

  async function dryOwned() {
    if (!pc || !chosen) return
    try {
      const r = await checkSolution(pc, bounty, b.id, chosen.id)
      setDry({ id: pick, ok: r.ok, first: r.firstFailing })
    } catch (e) {
      setDry({ id: pick, ok: false, err: modelsError(e) })
    }
  }

  async function commit() {
    if (!address || !pc || !cfg) return
    let netlist: Hex
    let refBound: bigint
    let circuitId: string | undefined
    if (source === 'owned') {
      if (!chosen) return
      netlist = (await pc.readContract({ address: cfg.circuits, abi: circuitsAbi, functionName: 'netlist', args: [chosen.id] })) as Hex
      refBound = bountyRefBound(netlist, b.nIn, b.nOut, cfg.circuits)
      circuitId = chosen.id.toString()
    } else {
      if (!pastedOk) return
      netlist = pastedOk.netlist
      refBound = pastedOk.refBound
    }
    const salt = randomSalt()
    const netlistHash = keccak256(netlist)
    const cm = commitment(b.id, netlistHash, address, salt)
    const c: Commit = { netlist, netlistHash, salt, refBound: refBound.toString(), commitment: cm, circuitId }
    // Kept BEFORE the transaction: losing the salt after a commit would make the reveal impossible.
    const ok = saveCommit(chainId, bounty, b.id, address, c)
    setUnsaved(!ok)
    setSaved(c)
    const r = await send(t('models.b.commitTx', { id: b.id }), commitTx(bounty, b.id, cm, refBound))
    if (!r) {
      clearCommit(chainId, bounty, b.id, address)
      setSaved(undefined)
      return
    }
    const done = { ...c, block: r.blockNumber.toString() }
    saveCommit(chainId, bounty, b.id, address, done)
    setSaved(done)
    void onchain.refetch()
  }

  async function tapeout() {
    if (!address || !saved || !cfg || !cpu) return
    const r = await send(t('models.b.tapeoutTx', { id: b.id }), tapeoutTx(cfg.circuits, saved.netlist, b.nIn, b.nOut, cpu.fees.tapeoutFee))
    if (!r) return
    const id = tapedOutId(r, cfg.circuits)
    const done = { ...saved, circuitId: id.toString() }
    saveCommit(chainId, bounty, b.id, address, done)
    setSaved(done)
  }

  async function reveal() {
    if (!address || !saved?.circuitId) return
    // The contract recomputes the commitment from netlist(circuitId): make sure it is the committed netlist.
    if (pc && (await readNetlistHash(pc, bounty, BigInt(saved.circuitId))) !== saved.netlistHash) {
      push({ kind: 'error', title: t('models.b.revealTx', { id: b.id }), body: t('models.b.nlMismatch', { id: saved.circuitId }) })
      return
    }
    const r = await send(t('models.b.revealTx', { id: b.id }), revealTx(bounty, b.id, BigInt(saved.circuitId), saved.salt))
    if (r) {
      const done = { ...saved, revealed: true }
      saveCommit(chainId, bounty, b.id, address, done)
      setSaved(done)
      push({ kind: 'success', title: t('models.b.provisional', { amount: exactUsdt(b.reward) }) })
    }
  }

  if (!address)
    return (
      <div className="card">
        <div className="card-head">
          <h2>{t('models.b.solve')}</h2>
        </div>
        <p className="muted small">{t('models.connect')}</p>
      </div>
    )

  const step = !saved || commitBlock === undefined ? 1 : !saved.circuitId ? 2 : !saved.revealed && !iWin ? 3 : 4
  const cls = (n: number) => (step === n ? 'on' : step > n ? 'done' : '')
  return (
    <div className="card">
      <div className="card-head">
        <h2>{t('models.b.solve')}</h2>
        <span className="tiny muted">{t('models.b.stepOf', { n: step })}</span>
      </div>
      <ol className="models-steps">
        <li className={cls(1)}>{t('models.b.step1')}</li>
        <li className={cls(2)}>{t('models.b.step2')}</li>
        <li className={cls(3)}>{t('models.b.step3')}</li>
        <li className={cls(4)}>{t('models.b.step4')}</li>
      </ol>
      {saved ? (
        <div className="models-form">
          <p className="small">
            {commitBlock !== undefined ? t('models.b.committed', { hash: `${saved.netlistHash.slice(0, 10)}…`, block: commitBlock }) : t('models.b.committing')}
          </p>
          {unsaved && (
            <p className="models-banner tiny">
              {t('models.b.saltUnsaved')} <span className="mono models-salt">{saved.salt}</span>
            </p>
          )}
          {tooLate && <p className="models-banner tiny">{t('models.b.tooLate', { block: b.winnerCommitBlock })}</p>}
          {step === 2 && (
            <>
              <p className="tiny muted">{canTapeout ? t('models.b.tapeoutNote') : t('models.b.waitBlock')}</p>
              <div className="models-actions">
                <button className="btn small primary" disabled={lock || !canTapeout || !cpu} onClick={() => void guard(tapeout)}>
                  {cpu ? t('models.b.tapeout', { fee: okb(cpu.fees.tapeoutFee) }) : '…'}
                </button>
              </div>
            </>
          )}
          {step === 3 && (
            <>
              <p className={`small ${check.data?.ok ? 'ok' : check.data ? 'error' : ''}`}>
                {check.error
                  ? modelsError(check.error)
                  : !check.data
                    ? t('models.b.checking', { id: saved.circuitId! })
                    : check.data.ok
                      ? t('models.b.passes', { n: b.caseCount.toString() })
                      : t('models.b.fails', { i: check.data.firstFailing ?? 0 })}
              </p>
              {commitBlock !== undefined && blockNumber !== undefined && blockNumber <= commitBlock && <p className="tiny muted">{t('models.b.waitBlock')}</p>}
              <div className="models-actions">
                <button className="btn small primary" disabled={lock || !canReveal || tooLate} onClick={() => void guard(reveal)}>
                  {t('models.b.reveal', { id: saved.circuitId! })}
                </button>
              </div>
            </>
          )}
          {step === 4 && (
            <p className="small">
              {iWin
                ? b.challengeEnds > now
                  ? t('models.b.youProvisional', { at: fmtDate(b.challengeEnds) })
                  : t('models.b.youFinal')
                : t('models.b.replaced')}
            </p>
          )}
          <div className="models-actions">
            <button
              className="btn small ghost"
              disabled={lock}
              onClick={() => {
                clearCommit(chainId, bounty, b.id, address)
                setSaved(undefined)
              }}
            >
              {t('models.b.forget')}
            </button>
          </div>
          <p className="tiny muted">{t('models.b.saltNote')}</p>
        </div>
      ) : hasWinner(b) ? (
        <p className="small muted">{t('models.b.challengeOnly')}</p>
      ) : (
        <div className="models-form">
          <Seg
            small
            value={source}
            onChange={(v) => {
              setSource(v)
              setDry(undefined)
            }}
            options={[
              ['new', t('models.b.srcNew')],
              ['owned', t('models.b.srcOwned')],
            ]}
          />
          {source === 'new' ? (
            <>
              <label className="models-label">
                {t('models.b.nlLabel')}
                <textarea className="input models-textarea mono" rows={4} value={hex} onChange={(e) => setHex(e.target.value)} placeholder="0x00000002000003…" spellCheck={false} />
              </label>
              {pasted && 'error' in pasted && <p className="small error">{pasted.error}</p>}
              {pastedOk && (
                <p className="tiny muted">
                  {t('models.b.nlStats', { nand: pastedOk.nand, latch: pastedOk.latch, refs: pastedOk.refs, bound: pastedOk.refBound.toString() })}
                </p>
              )}
              <p className="tiny muted">
                {t('models.b.nlHelp')} <a href="#studio">{t('models.b.toStudio')}</a>
              </p>
            </>
          ) : (
            <>
              <label className="models-label">
                {t('models.b.yourCircuit')}
                <select className="select" value={pick} onChange={(e) => (setPick(e.target.value), setDry(undefined))}>
                  <option value="">{mine.length ? t('models.b.pick') : t('models.b.noCircuits')}</option>
                  {mine.map((c) => (
                    <option key={c.id.toString()} value={c.id.toString()} disabled={!fits(c)}>
                      #{c.id.toString()} {ct.name(c.label.name)} ({c.nIn}→{c.nOut}){fits(c) ? '' : ` · ${t('models.b.noFit')}`}
                    </option>
                  ))}
                </select>
              </label>
              {dry && dry.id === pick && (
                <p className={`small ${dry.ok ? 'ok' : 'error'}`}>{dry.err ?? (dry.ok ? t('models.b.passes', { n: b.caseCount.toString() }) : t('models.b.fails', { i: dry.first ?? 0 }))}</p>
              )}
              <p className="models-banner tiny">{t('models.b.ownedWarn')}</p>
            </>
          )}
          <div className="models-actions">
            {source === 'owned' && (
              <button className="btn small" disabled={lock || !chosen} onClick={() => void guard(dryOwned)}>
                {t('models.b.check')}
              </button>
            )}
            <button
              className="btn small primary"
              disabled={lock || (source === 'new' ? !pastedOk : !chosen || !(dry?.id === pick && dry.ok))}
              onClick={() => void guard(commit)}
            >
              {t('models.b.commit')}
            </button>
          </div>
          <p className="tiny muted">{t('models.b.commitNote')}</p>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ post

/** Truth-table editing is offered up to 6 inputs (64 rows); beyond that, cases are typed one per line. */
const TABLE_MAX_IN = 6

type Draft = { input: string; expected: string; on: boolean }

const tableRows = (nIn: number, nOut: number, prev: Draft[]): Draft[] =>
  Array.from({ length: 1 << nIn }, (_, k) => {
    const input = Array.from({ length: nIn }, (_, i) => String((k >> i) & 1)).join('')
    const old = prev.find((p) => p.input === input && p.expected.length === nOut)
    return old ?? { input, expected: '0'.repeat(nOut), on: true }
  })

function parseLines(text: string, nIn: number, nOut: number): { rows: Draft[]; bad: number[] } {
  const rows: Draft[] = []
  const bad: number[] = []
  text.split('\n').forEach((line, i) => {
    const s = line.trim()
    if (!s) return
    const [a, b] = s.split(/[\s:,>-]+/).filter(Boolean)
    if (a && b && isBits(a, nIn) && isBits(b, nOut)) rows.push({ input: a, expected: b, on: true })
    else bad.push(i + 1)
  })
  return { rows, bad }
}

const defaultDeadline = () => {
  const d = new Date(Date.now() + 7 * 86_400_000)
  d.setSeconds(0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function PostForm({ bounty, usdt, onPosted }: { bounty: Address; usdt: Address; onPosted: () => void }) {
  const { t } = useI18n()
  const { address } = useConnection()
  const { pc } = useNet()
  const w = useUsdtWallet(bounty)
  const { run: send, guard, busy } = useModelsTx()
  const [nIn, setNIn] = useState(2)
  const [nOut, setNOut] = useState(1)
  const [rows, setRows] = useState<Draft[]>(() => tableRows(2, 1, []))
  const [text, setText] = useState('')
  const [reward, setReward] = useState('')
  const [deadline, setDeadline] = useState(defaultDeadline)
  const [spec, setSpec] = useState('')
  const [maxGates, setMaxGates] = useState(100)
  const table = nIn <= TABLE_MAX_IN
  useEffect(() => {
    if (table) setRows((r) => tableRows(nIn, nOut, r))
  }, [nIn, nOut, table])

  const parsed = table ? { rows: rows.filter((r) => r.on), bad: [] as number[] } : parseLines(text, nIn, nOut)
  const cases = parsed.rows
  const amount = parseUsdt(reward)
  const when = deadline ? BigInt(Math.floor(new Date(deadline).getTime() / 1000)) : 0n
  const errors: string[] = []
  if (cases.length === 0) errors.push(t('models.post.errNoCases'))
  if (cases.length > MAX_CASES) errors.push(t('models.post.errTooMany', { max: MAX_CASES }))
  // Mirrors ModelBounty.post: caseCount * (50k + maxGates * 2.5k) eval gas must fit in 30M.
  const gateLimit = maxGatesFor(Math.max(1, cases.length))
  if (maxGates < 1) errors.push(t('models.post.errMaxGates'))
  else if (maxGates > gateLimit) errors.push(t('models.post.errGas', { max: gateLimit.toLocaleString('en-US'), n: cases.length }))
  if (parsed.bad.length) errors.push(t('models.post.errLines', { lines: parsed.bad.slice(0, 5).join(', ') }))
  if (reward.trim() && (amount === undefined || amount === 0n)) errors.push(t('models.badAmount'))
  if (when <= nowSec()) errors.push(t('models.post.errDeadline'))
  if (amount && w.data && amount > w.data.balance) errors.push(t('models.post.errBalance'))
  const ready = !!address && !!amount && errors.length === 0
  // A circuit that only memorizes the listed cases: if it fits maxGates, the cases do not force a real solution.
  const casesKey = cases.map((c) => `${c.input}:${c.expected}`).join(',')
  const memo = useMemo(() => {
    if (!casesKey) return undefined
    try {
      return memorizerGates(nIn, nOut, casesKey.split(',').map((x) => ({ input: x.split(':')[0], expected: x.split(':')[1] })))
    } catch {
      return undefined
    }
  }, [nIn, nOut, casesKey])
  const memoFits = !!memo && maxGates >= memo.gates

  async function post() {
    if (!ready || !amount || !w.data || !address || !pc) return
    // Approve only when the allowance is short (resetting to 0 first where the token needs it).
    for (const step of approveSteps(usdt, bounty, await readAllowance(pc, usdt, address, bounty), amount)) {
      const amt = (step.args as readonly [Address, bigint])[1]
      const ok = await send(t('models.post.approveTx', { amount: exactUsdt(amt) }), step, { refresh: false })
      if (!ok) return
    }
    const r = await send(
      t('models.post.tx', { amount: exactUsdt(amount) }),
      postTx(bounty, { nIn, nOut, maxGates, inputs: cases.map((c) => bitsToHex(c.input)), expected: cases.map((c) => bitsToHex(c.expected)), reward: amount, deadline: when, spec: spec.trim() }),
    )
    if (r) onPosted()
  }

  const toggleOut = (k: number, j: number) =>
    setRows((rs) => rs.map((r, i) => (i === k ? { ...r, expected: r.expected.split('').map((b, x) => (x === j ? (b === '1' ? '0' : '1') : b)).join('') } : r)))

  return (
    <div className="models-cols">
      <div className="models-col">
        <section className="card">
          <div className="card-head">
            <h2>{t('models.post.casesTitle')}</h2>
            <span className="tiny muted">{t('models.post.count', { n: cases.length, max: MAX_CASES })}</span>
          </div>
          <div className="models-row">
            <label className="models-label">
              {t('models.post.nIn')}
              <input className="input" type="number" min={1} max={64} value={nIn} onChange={(e) => setNIn(Math.max(1, Math.min(64, Number(e.target.value) || 1)))} />
            </label>
            <label className="models-label">
              {t('models.post.nOut')}
              <input className="input" type="number" min={1} max={32} value={nOut} onChange={(e) => setNOut(Math.max(1, Math.min(32, Number(e.target.value) || 1)))} />
            </label>
          </div>
          {table ? (
            <>
              <p className="tiny muted">{t('models.post.tableNote')}</p>
              <div className="models-table-wrap models-cases">
                <table className="models-table models-editor">
                  <thead>
                    <tr>
                      <th>{t('models.post.use')}</th>
                      <th>{t('models.b.input')}</th>
                      <th>{t('models.b.expected')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, k) => (
                      <tr key={r.input} className={r.on ? '' : 'off'}>
                        <td>
                          <input type="checkbox" checked={r.on} aria-label={t('models.post.use')} onChange={() => setRows((rs) => rs.map((x, i) => (i === k ? { ...x, on: !x.on } : x)))} />
                        </td>
                        <td className="mono">{r.input}</td>
                        <td>
                          <span className="models-bits">
                            {r.expected.split('').map((b, j) => (
                              <button key={j} type="button" className={`models-bit ${b === '1' ? 'one' : ''}`} onClick={() => toggleOut(k, j)} aria-label={`y${j}`}>
                                {b}
                              </button>
                            ))}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <label className="models-label">
              {t('models.post.lines')}
              <textarea className="input models-textarea" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={`${'0'.repeat(nIn)} ${'0'.repeat(nOut)}`} spellCheck={false} />
            </label>
          )}
          <p className="tiny muted">{t('models.b.bitsNote')}</p>
        </section>
      </div>
      <div className="models-col">
        <section className="card">
          <div className="card-head">
            <h2>{t('models.post.title')}</h2>
          </div>
          <form
            className="models-form"
            onSubmit={(e) => {
              e.preventDefault()
              void guard(post)
            }}
          >
            <label className="models-label">
              {t('models.post.spec')}
              <textarea className="input models-textarea" rows={3} value={spec} onChange={(e) => setSpec(e.target.value)} placeholder={t('models.post.specPh')} />
            </label>
            <label className="models-label">
              {t('models.post.reward')}
              <input className="input" inputMode="decimal" value={reward} onChange={(e) => setReward(e.target.value.replace(',', '.'))} placeholder="5.00" spellCheck={false} />
            </label>
            <label className="models-label">
              {t('models.post.maxGates')}
              <input className="input" type="number" min={1} max={gateLimit} value={maxGates} onChange={(e) => setMaxGates(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
              <span className="tiny muted">{t('models.post.maxGatesNote', { max: gateLimit.toLocaleString('en-US'), n: cases.length })}</span>
              {memo && memoFits && !memo.exhaustive && (
                <span className="tiny error">{t('models.post.memoWarn', { gates: memo.gates.toLocaleString('en-US') })}</span>
              )}
              {memo && memoFits && memo.exhaustive && <span className="tiny muted">{t('models.post.memoExhaustive', { gates: memo.gates.toLocaleString('en-US') })}</span>}
              {memo && !memoFits && <span className="tiny muted">{t('models.post.memoOk', { gates: memo.gates.toLocaleString('en-US') })}</span>}
            </label>
            <label className="models-label">
              {t('models.post.deadline')}
              <input className="input" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            </label>
            <dl className="quote">
              <Row k={t('models.credits.balance')} v={w.data ? `${fmtUsdt(w.data.balance)} ${w.data.symbol}` : address ? '…' : '-'} />
              <Row k={t('models.b.cases')} v={String(cases.length)} />
              <Row k={t('models.b.maxGates')} v={maxGates.toLocaleString('en-US')} />
              <Row k={t('models.b.reward')} v={amount ? `${exactUsdt(amount)} USDT` : '-'} strong />
            </dl>
            {errors.length > 0 && (reward.trim() || cases.length === 0) && (
              <ul className="models-errors tiny error">
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
            <div className="models-actions">
              <button className="btn small primary" type="submit" disabled={busy || !ready}>
                {w.data && amount && w.data.allowance < amount ? t('models.post.approvePost') : t('models.post.post')}
              </button>
            </div>
            {!address && <p className="tiny muted">{t('models.connect')}</p>}
            <p className="tiny muted">{t('models.post.note')}</p>
          </form>
        </section>
      </div>
    </div>
  )
}
