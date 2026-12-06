import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Address, Hex } from 'viem'
import { bitsString, decodeDecisionTx, podCardSvg, replayClaim, resolveClaimCircuits, type ClaimKind, type DecisionClaim, type PodTrust, type ReplayResult } from '@cerebr/sdk/pod'
import { useCircuits, useNet } from '../../hooks/useCpu.ts'
import { useI18n, useT, type Key } from '../../i18n/index.tsx'
import { errorMessage } from '../../lib/errors.ts'
import { svgDataUri } from '../../lib/dieShot.ts'
import {
  agentExampleTxs,
  downloadBlob,
  isTxHash,
  latestArenaReceiptTx,
  latestOracleAskTx,
  setTxInLocation,
  shareOnXUrl,
  shortHash,
  svgToPng,
  txFromLocation,
  verifyUrl,
} from '../../lib/pod.ts'
import { CopyButton, ToolCard } from './common.tsx'
import './pod.css'

type Checked = { claim: DecisionClaim; result?: ReplayResult; error?: string }

/** What each recognised event is, in plain words. */
const KIND_KEYS: Record<ClaimKind, Key> = {
  oracle: 'pod.kind.oracle',
  policyAgent: 'pod.kind.policyAgent',
  agent: 'pod.kind.agent',
  arena: 'pod.kind.arena',
  receipt: 'pod.kind.receipt',
  guardSpent: 'pod.kind.guardSpent',
  guardBlocked: 'pod.kind.guardBlocked',
}

/** The SDK's English verdict / arena result names (claim.meta) to i18n keys. */
const META_KEYS: Record<string, Key> = {
  Go: 'pod.brain.go',
  'No-Go': 'pod.brain.nogo',
  Abstain: 'pod.brain.abstain',
  HumanWon: 'pod.meta.humanWon',
  BotWon: 'pod.meta.botWon',
  Draw: 'pod.meta.draw',
  Active: 'pod.meta.active',
}

/**
 * Proof of Decision (#tools/verify, or ?tx=0x…#tools/verify): paste any transaction, the page decodes every
 * Cerebr decision in its receipt, re-runs the circuit's eval() at that block and shows whether the recorded
 * output matches. A shareable card (PNG or a post on X) carries the verify link.
 *
 * Only events from known Cerebr contracts count (the trust set comes from useNet().contracts and the CPU's
 * circuits address); anything else is an "Unverified source": no seal, no share card.
 */
export function VerifyTool({ arg: _arg }: { arg?: string }) {
  const t = useT()
  const { pc, cfg, contracts, chainId, explorerTx } = useNet()
  const { circuits } = useCircuits()
  const c = contracts as (typeof contracts & { oracle?: Address }) | undefined
  const [input, setInput] = useState(() => txFromLocation() ?? '')
  const [hash, setHash] = useState<Hex | undefined>(() => txFromLocation())

  // Back / forward or an in-app verify link: follow ?tx= in the address bar.
  useEffect(() => {
    const on = () => {
      const h = txFromLocation()
      if (h) {
        setHash(h)
        setInput(h)
      }
    }
    window.addEventListener('popstate', on)
    window.addEventListener('hashchange', on)
    return () => {
      window.removeEventListener('popstate', on)
      window.removeEventListener('hashchange', on)
    }
  }, [])

  const run = (h: string) => {
    const v = h.trim().toLowerCase()
    if (!isTxHash(v)) return
    setInput(v)
    setHash(v as Hex)
    setTxInLocation(v)
  }

  // Who may emit a verifiable claim; eval() is only ever replayed on `processor`.
  const trust = useMemo<PodTrust | undefined>(
    () =>
      cfg
        ? { processor: cfg.circuits, arena: c?.arena, agent: c?.agent, oracle: c?.oracle, launcher: c?.launcher, guardFactory: c?.guardFactory }
        : undefined,
    [cfg, c?.arena, c?.agent, c?.oracle, c?.launcher, c?.guardFactory],
  )

  const q = useQuery({
    queryKey: ['pod', 'verify', chainId, hash, trust],
    enabled: !!pc && !!trust && !!hash,
    staleTime: Infinity,
    retry: 1,
    queryFn: async () => {
      const receipt = await pc!.getTransactionReceipt({ hash: hash! })
      const decoded = decodeDecisionTx(receipt.logs, trust)
      const claims = await resolveClaimCircuits(pc!, decoded, trust)
      const checked: Checked[] = await Promise.all(
        claims.map(async (claim) => {
          try {
            return { claim, result: await replayClaim(pc!, claim, trust) }
          } catch (e) {
            return { claim, error: errorMessage(e) }
          }
        }),
      )
      return { receipt, checked }
    },
  })

  // ---- one-click examples (no log scans: ring buffer + state binary search, see lib/pod.ts)
  const agentEx = useQuery({
    queryKey: ['pod', 'ex-agent', chainId, c?.agent],
    enabled: !!pc && !!c?.agent,
    staleTime: 60_000,
    retry: 1,
    queryFn: () => agentExampleTxs(pc!, c!.agent),
    retryDelay: 1500,
  })
  const arenaEx = useQuery({
    queryKey: ['pod', 'arena-latest', chainId, c?.arena],
    enabled: !!pc && !!c?.arena && !!c?.arenaFrom,
    staleTime: 10 * 60_000,
    retry: 1,
    queryFn: async () => (await latestArenaReceiptTx(pc!, c!.arena, c!.arenaFrom)) ?? null,
  })
  const oracleEx = useQuery({
    queryKey: ['pod', 'ex-oracle', chainId, c?.oracle],
    enabled: !!pc && !!c?.oracle,
    staleTime: 60_000,
    retry: 0,
    queryFn: async () => (await latestOracleAskTx(pc!, c!.oracle!)) ?? null,
  })
  const examples = useMemo(() => {
    const out: { key: string; label: string; tx: Hex }[] = []
    const a = agentEx.data
    if (a?.latest) out.push({ key: 'agent', label: t('pod.ex.agent', { seq: a.latest.seq }), tx: a.latest.tx })
    const other = a?.latest?.verdict === 1 ? a?.nogo : a?.go
    if (other && other.tx !== a?.latest?.tx) out.push({ key: 'agent2', label: t(other.verdict === 1 ? 'pod.ex.agentGo' : 'pod.ex.agentNoGo', { seq: other.seq }), tx: other.tx })
    if (arenaEx.data) out.push({ key: 'arena', label: t('pod.ex.arena', { g: arenaEx.data.gameId.toString() }), tx: arenaEx.data.tx })
    if (oracleEx.data) out.push({ key: 'oracle', label: t('pod.ex.oracle', { id: oracleEx.data.circuitId.toString() }), tx: oracleEx.data.tx })
    return out.slice(0, 4)
  }, [agentEx.data, arenaEx.data, oracleEx.data, t])
  const exLoading = agentEx.isLoading || arenaEx.isLoading

  const rowOf = (id: bigint | null) => (id === null ? undefined : circuits?.find((x) => x.id === id))
  const nameOf = (id: bigint | null) => rowOf(id)?.label.name ?? (id === null ? '?' : t('pod.circuitN', { id: id.toString() }))

  if (!cfg) return <ToolCard title={t('pod.v.title')}><p className="muted">{t('pod.noNet')}</p></ToolCard>

  const bad = input.trim() !== '' && !isTxHash(input)
  const data = q.data
  // the share card: a verified claim first, else a trusted mismatch; never an untrusted or unverifiable one
  const firstOk = data?.checked.find((x) => x.result?.status === 'verified') ?? data?.checked.find((x) => x.result?.status === 'mismatch')
  const trustedN = data?.checked.filter((x) => x.claim.trust === 'trusted').length ?? 0
  const untrustedN = (data?.checked.length ?? 0) - trustedN

  return (
    <>
      <ToolCard title={t('pod.v.title')} aside={<span className="tiny muted">{t('pod.v.aside')}</span>}>
        <form
          className="pod-form"
          onSubmit={(e) => {
            e.preventDefault()
            run(input)
          }}
        >
          <input
            className="input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              const v = e.clipboardData.getData('text').trim()
              if (isTxHash(v)) {
                e.preventDefault()
                run(v)
              }
            }}
            placeholder={t('pod.v.placeholder')}
            spellCheck={false}
            autoComplete="off"
            aria-label={t('pod.v.placeholder')}
            aria-invalid={bad}
          />
          <button type="submit" className="btn primary" disabled={!isTxHash(input) || q.isFetching}>
            {q.isFetching ? t('pod.v.checking') : t('pod.v.verify')}
          </button>
        </form>
        {bad && <p className="tiny tools-warn">{t('pod.v.badHash')}</p>}
        <div className="pod-examples">
          <span className="tiny muted">{t('pod.ex.title')}</span>
          {examples.map((x) => (
            <button key={x.key} type="button" className="btn small ghost" onClick={() => run(x.tx)} title={x.tx}>
              {x.label}
            </button>
          ))}
          {exLoading && <span className="tiny muted">{t('pod.ex.loading')}</span>}
          {!exLoading && examples.length === 0 && <span className="tiny muted">{t('pod.ex.none')}</span>}
        </div>
      </ToolCard>

      {hash && (
        <div className="pod-claims">
          {q.isLoading && (
            <div className="card">
              <span className="pod-badge wait">{t('pod.v.replaying')}</span>
            </div>
          )}
          {q.error && (
            <div className="card">
              <p className="pod-err small">{/could not be found|not found/i.test(String((q.error as Error)?.message)) ? t('pod.v.notFound') : errorMessage(q.error)}</p>
            </div>
          )}
          {data && (
            <div className="card pod-claim">
              <div className="pod-kv">
                <span className="muted">{t('pod.v.tx')}</span>
                <span className="mono">
                  {explorerTx(hash) ? (
                    <a href={explorerTx(hash)} target="_blank" rel="noreferrer">
                      {shortHash(hash)}
                    </a>
                  ) : (
                    shortHash(hash)
                  )}{' '}
                  · {t('pod.v.block', { b: data.receipt.blockNumber.toString() })} · {data.receipt.status === 'success' ? t('pod.v.txOk') : t('pod.v.txReverted')}
                </span>
              </div>
              <div className="pod-kv">
                <span className="muted">{t('pod.v.found')}</span>
                <span>{trustedN ? t('pod.v.foundN', { n: trustedN }) : t('pod.v.none')}</span>
              </div>
              {untrustedN > 0 && <p className="small tools-warn">{t('pod.v.untrustedN', { n: untrustedN })}</p>}
              {trustedN === 0 && <p className="small muted">{t('pod.v.noneHint')}</p>}
            </div>
          )}
          {data?.checked.map((x, i) => (
            <ClaimCard key={`${x.claim.logIndex}-${i}`} x={x} nIn={rowOf(x.claim.circuitId)?.nIn} nOut={rowOf(x.claim.circuitId)?.nOut} name={nameOf(x.claim.circuitId)} />
          ))}
          {data && firstOk && (
            <ShareCard
              hash={hash}
              x={firstOk}
              name={nameOf(firstOk.claim.circuitId)}
              nIn={rowOf(firstOk.claim.circuitId)?.nIn}
              nOut={rowOf(firstOk.claim.circuitId)?.nOut}
              gates={rowOf(firstOk.claim.circuitId)?.gateCount}
            />
          )}
        </div>
      )}

      <ToolCard title={t('pod.how.title')} className="pod-how">
        <ol className="pod-steps">
          <li>{t('pod.how.1')}</li>
          <li>{t('pod.how.2')}</li>
          <li>{t('pod.how.3')}</li>
          <li>{t('pod.how.4')}</li>
        </ol>
        <p className="tiny muted" style={{ marginTop: 10 }}>{t('pod.how.note')}</p>
      </ToolCard>
    </>
  )
}

function Bits({ s, out }: { s: string; out?: boolean }) {
  return (
    <span className="pod-bits">
      {s.split('').map((b, i) => (
        <span key={i} className={`pod-bit ${out ? 'out' : ''} ${b === '1' ? 'on' : ''}`}>
          {b}
        </span>
      ))}
    </span>
  )
}

function ClaimCard({ x, name, nIn, nOut }: { x: Checked; name: string; nIn?: number; nOut?: number }) {
  const t = useT()
  const { claim, result, error } = x
  const id = claim.circuitId?.toString()
  const status = claim.trust !== 'trusted' ? 'untrusted' : result?.status
  const ok = status === 'verified' && result?.matches === true
  const m = claim.meta
  const metaWord = (v: string) => (META_KEYS[v] ? t(META_KEYS[v]) : v)
  return (
    <div className="card pod-claim">
      <div className="pod-seal">
        {status === 'untrusted' ? (
          <span className="pod-badge warn">
            <span className="pod-tick" aria-hidden>
              !
            </span>
            {t('pod.v.untrusted')}
          </span>
        ) : status === 'unverifiable' ? (
          <span className="pod-badge warn">{t('pod.v.unverifiable')}</span>
        ) : result ? (
          <span className={`pod-badge ${ok ? 'ok' : 'bad'}`}>
            <span className="pod-tick" aria-hidden>
              {ok ? '✓' : '✗'}
            </span>
            {ok ? t('pod.v.verified') : t('pod.v.mismatch')}
          </span>
        ) : (
          <span className="pod-badge bad">{t('pod.v.replayFail')}</span>
        )}
        <span className="pod-kind">{t(KIND_KEYS[claim.kind] ?? 'pod.kind.receipt')}</span>
      </div>
      {status === 'untrusted' && <p className="small tools-warn">{t('pod.v.untrustedNote', { addr: claim.contract })}</p>}
      {status === 'unverifiable' && <p className="small tools-warn">{t('pod.v.unverifiableNote')}</p>}
      <div>
        <div className="pod-kv">
          <span className="muted">{t('pod.v.circuit')}</span>
          <span>{id ? <a href={`#playground/${id}`}>#{id} {name}</a> : <span className="muted">{t('pod.v.noCircuit')}</span>}</span>
        </div>
        <div className="pod-kv">
          <span className="muted">{t('pod.v.inputs')}</span>
          <Bits s={bitsString(claim.inputs, nIn)} />
        </div>
        <div className="pod-kv">
          <span className="muted">{t('pod.v.output')}</span>
          <span>
            <Bits s={bitsString(claim.output, claim.match === 'approve' ? 1 : nOut)} out />
            {claim.match === 'approve' && <span className="tiny muted"> {t('pod.v.approveNote')}</span>}
          </span>
        </div>
        {result && status !== 'untrusted' && (!ok || claim.match === 'approve') && (
          <div className="pod-kv">
            <span className="muted">{t('pod.v.recomputed')}</span>
            {result.reverted ? <span className="small pod-err">{t('pod.v.reverted')}</span> : <Bits s={bitsString(result.recomputed, nOut)} out />}
          </div>
        )}
        {m.verdict && (
          <div className="pod-kv">
            <span className="muted">{t('pod.v.verdict')}</span>
            <span className={`pod-v ${m.verdict === 'Go' ? 'go' : m.verdict === 'No-Go' ? 'nogo' : 'abstain'}`}>{metaWord(m.verdict)}</span>
          </div>
        )}
        {(m.botCell !== undefined || m.result !== undefined) && (
          <div className="pod-kv">
            <span className="muted">{t('pod.v.game', { g: m.gameId ?? '?' })}</span>
            <span className="small">
              {m.botCell !== undefined ? t('pod.v.botCell', { c: m.botCell }) : ''}
              {m.botCell !== undefined && m.result !== undefined ? ' · ' : ''}
              {m.result !== undefined ? metaWord(m.result) : ''}
            </span>
          </div>
        )}
        {claim.fallback && (
          <div className="pod-kv">
            <span className="muted">{t('pod.v.fallback')}</span>
            <span className="small">{t('pod.v.fallbackNote', { r: claim.fallback })}</span>
          </div>
        )}
        <div className="pod-kv">
          <span className="muted">{t('pod.v.where')}</span>
          <span className="mono small">
            {t('pod.v.block', { b: claim.blockNumber.toString() })} · {t('pod.v.log', { n: claim.logIndex })}
            {result && status !== 'untrusted' ? ` · ${result.usedLatest ? t('pod.v.atLatest', { b: result.atBlock.toString() }) : t('pod.v.atSame')}` : ''}
          </span>
        </div>
        {m.policyAtLatest && <p className="tiny muted">{t('pod.v.policyAtLatest')}</p>}
        {error && <p className="tiny pod-err">{error}</p>}
      </div>
      {id && (
        <div className="tools-inline">
          <a className="btn small" href={`#playground/${id}`}>
            {t('pod.v.why')}
          </a>
          <a className="btn small ghost" href={`#models/${id}`}>
            {t('pod.v.model')}
          </a>
        </div>
      )}
    </div>
  )
}

function ShareCard({ hash, x, name, nIn, nOut, gates }: { hash: Hex; x: Checked; name: string; nIn?: number; nOut?: number; gates?: number }) {
  const { t, lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const svg = useMemo(() => {
    if (!x.result || x.claim.trust !== 'trusted') return undefined
    try {
      return podCardSvg(x.claim, x.result, { txHash: hash, circuitName: name, nIn, nOut, gates, lang })
    } catch {
      return undefined
    }
  }, [x, hash, name, nIn, nOut, gates, lang])
  const url = verifyUrl(hash)
  const ok = x.claim.trust === 'trusted' && x.result?.status === 'verified'
  const text = t(ok ? 'pod.share.text' : 'pod.share.textBad', {
    id: x.claim.circuitId?.toString() ?? '?',
    name,
    out: bitsString(x.claim.output, x.claim.match === 'approve' ? 1 : nOut),
    ins: bitsString(x.claim.inputs, nIn),
  })
  const png = async () => {
    if (!svg) return
    setBusy(true)
    setErr(undefined)
    try {
      downloadBlob(await svgToPng(svg), `cerebr-pod-${hash.slice(2, 10)}.png`)
    } catch {
      setErr(t('pod.share.pngFail'))
    } finally {
      setBusy(false)
    }
  }
  if (!svg) return null
  return (
    <ToolCard title={t('pod.share.title')} aside={<span className="tiny muted">1200 × 630</span>}>
      <img className="pod-card-img" src={svgDataUri(svg)} alt={text} />
      <div className="pod-share">
        <button type="button" className="btn small primary" onClick={() => void png()} disabled={busy}>
          {busy ? t('pod.share.rendering') : t('pod.share.png')}
        </button>
        <button type="button" className="btn small ghost" onClick={() => downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `cerebr-pod-${hash.slice(2, 10)}.svg`)}>
          {t('pod.share.svg')}
        </button>
        <a className="btn small" href={shareOnXUrl(text, url)} target="_blank" rel="noreferrer">
          {t('pod.share.x')}
        </a>
        <CopyButton text={url} />
      </div>
      {err && <p className="tiny pod-err">{err}</p>}
      <p className="tiny muted">{t('pod.share.hint')}</p>
    </ToolCard>
  )
}
