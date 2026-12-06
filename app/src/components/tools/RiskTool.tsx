import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isAddress, type Address } from 'viem'
import { RISK_PINS, deriveRiskFeatures, riskInputs, riskScorerCircuit, riskVerdict, type RiskPinKey } from '@cerebr/sdk/neuro'
import { bitsOf, evalBits, programFor } from '@cerebr/sdk'
import { circuitsAbi, packBits, unpackBits } from '@cerebr/sdk/tapeout'
import { useNet } from '../../hooks/useCpu.ts'
import { useT, type Key } from '../../i18n/index.tsx'
import { errorMessage } from '../../lib/errors.ts'
import { RISK_CIRCUIT_ID, bitsToString, toolHref } from '../../lib/tools.ts'
import { neuronArg } from '../../lib/drop.ts'
import { Row } from '../ui.tsx'
import { ToolCard, Verdict } from './common.tsx'

type Derived = Awaited<ReturnType<typeof deriveRiskFeatures>>
type Pin = (typeof RISK_PINS)[number]

/** Token risk scorer: onchain features (best effort) -> 6 pins -> the risk neuron's verdict. */
export function RiskTool() {
  const t = useT()
  const { pc, cfg } = useNet()
  const [token, setToken] = useState('')
  const [pair, setPair] = useState('')
  const [block, setBlock] = useState('')
  const [verified, setVerified] = useState<'' | 'yes' | 'no'>('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const [derived, setDerived] = useState<Derived>()
  const [manual, setManual] = useState<Partial<Record<RiskPinKey, boolean>>>({})

  const pinText = (p: Pin) => t(`tools.risk.pin.${p.key}` as Key) || p.label
  const pinDesc = (p: Pin) => t(`tools.risk.pinD.${p.key}` as Key) || p.description

  const scan = async () => {
    if (!pc || !isAddress(token.trim())) return
    setBusy(true)
    setErr(undefined)
    try {
      const blockN = /^\d+$/.test(block.trim()) ? BigInt(block.trim()) : undefined
      const r = await deriveRiskFeatures(pc, token.trim() as Address, {
        pair: isAddress(pair.trim()) ? (pair.trim() as Address) : undefined,
        creationBlock: blockN,
        sourceVerified: verified === '' ? undefined : verified === 'yes',
      })
      setDerived(r)
      setManual({})
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // Known pins come from the chain; unknown ones (or all of them, before a scan) from the toggles.
  const known = derived?.features ?? {}
  const value = (k: RiskPinKey): boolean => known[k] ?? manual[k] ?? false
  const isKnown = (k: RiskPinKey) => known[k] !== undefined
  const input = riskInputs(Object.fromEntries(RISK_PINS.map((p) => [p.key, value(p.key)])) as Record<RiskPinKey, boolean>)

  const compiled = useMemo(() => {
    const nl = riskScorerCircuit.build({ mode: 'direct' })
    return { nl, prog: programFor(riskScorerCircuit, { mode: 'direct' }) }
  }, [])
  const local = evalBits(compiled.prog, bitsOf(input, RISK_PINS.length))[0]
  const reference = riskVerdict(input)

  const onchain = useQuery({
    queryKey: ['tools', 'risk-eval', cfg?.circuits, RISK_CIRCUIT_ID?.toString(), input],
    enabled: RISK_CIRCUIT_ID !== undefined && !!pc && !!cfg,
    queryFn: async () => {
      const out = await pc!.readContract({ address: cfg!.circuits, abi: circuitsAbi, functionName: 'eval', args: [RISK_CIRCUIT_ID!, packBits(bitsOf(input, RISK_PINS.length))] })
      return unpackBits(out, 1)[0]
    },
  })
  const y = RISK_CIRCUIT_ID !== undefined && onchain.data !== undefined ? onchain.data : local
  const safe = y === 1
  const tokenOk = isAddress(token.trim())

  return (
    <section className="grid-2 tools-split">
      <div className="stack">
        <ToolCard title={t('tools.risk.scanTitle')}>
          <p className="small muted">{t('tools.risk.scanLede')}</p>
          <form
            className="tools-form"
            onSubmit={(e) => {
              e.preventDefault()
              void scan()
            }}
          >
            <label className="tools-label">
              <span className="small">{t('tools.risk.token')}</span>
              <input className="input" value={token} onChange={(e) => setToken(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" />
            </label>
            <details className="tools-more">
              <summary className="small">{t('tools.risk.more')}</summary>
              <label className="tools-label">
                <span className="small">{t('tools.risk.pair')}</span>
                <input className="input" value={pair} onChange={(e) => setPair(e.target.value)} placeholder="0x…" spellCheck={false} />
              </label>
              <label className="tools-label">
                <span className="small">{t('tools.risk.block')}</span>
                <input className="input" value={block} onChange={(e) => setBlock(e.target.value)} inputMode="numeric" placeholder="12345678" />
              </label>
              <label className="tools-label">
                <span className="small">{t('tools.risk.verified')}</span>
                <select className="select" value={verified} onChange={(e) => setVerified(e.target.value as '' | 'yes' | 'no')}>
                  <option value="">{t('tools.risk.verifiedUnknown')}</option>
                  <option value="yes">{t('tools.yes')}</option>
                  <option value="no">{t('tools.no')}</option>
                </select>
              </label>
            </details>
            <div className="btn-row">
              <button className="btn primary" type="submit" disabled={!tokenOk || busy || !pc}>
                {busy ? t('tools.risk.scanning') : t('tools.risk.scan')}
              </button>
              {derived && (
                <button
                  className="btn ghost"
                  type="button"
                  onClick={() => {
                    setDerived(undefined)
                    setManual({})
                  }}
                >
                  {t('tools.risk.reset')}
                </button>
              )}
            </div>
            {token.trim() !== '' && !tokenOk && <div className="error small">{t('tools.risk.badAddr')}</div>}
            {err && <div className="error small">{err}</div>}
          </form>
        </ToolCard>

        <ToolCard title={t('tools.risk.pins')} aside={<span className="pill">{derived ? t('tools.risk.fromChain') : t('tools.risk.manual')}</span>}>
          <ul className="tools-pins">
            {RISK_PINS.map((p, i) => {
              const k = p.key
              const on = value(k)
              const fixed = isKnown(k)
              return (
                <li key={k} className={`tools-pin ${on ? 'on' : ''}`}>
                  <span className="pin-led" aria-hidden />
                  <div className="tools-pin-text">
                    <div className="small">
                      <span className="mono tools-faint">{t('tools.bit', { i })}</span> {pinText(p)}
                    </div>
                    <div className="tiny muted">{pinDesc(p)}</div>
                  </div>
                  {fixed ? (
                    <span className={`pill ${on ? 'on' : 'bad'}`}>{on ? t('tools.yes') : t('tools.no')}</span>
                  ) : (
                    <button
                      type="button"
                      className={`chip ${on ? 'on' : ''}`}
                      aria-pressed={on}
                      title={derived ? t('tools.risk.unknownHint') : undefined}
                      onClick={() => setManual((m) => ({ ...m, [k]: !on }))}
                    >
                      {derived ? `${t('tools.risk.unknown')} · ` : ''}
                      {on ? t('tools.yes') : t('tools.no')}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          {derived && derived.unknown.length > 0 && <p className="tiny muted">{t('tools.risk.unknownNote', { n: derived.unknown.length })}</p>}
        </ToolCard>
      </div>

      <div className="stack">
        <ToolCard
          title={t('tools.risk.verdict')}
          aside={<span className={`pill ${RISK_CIRCUIT_ID !== undefined ? 'on' : ''}`}>{RISK_CIRCUIT_ID !== undefined ? t('tools.onchainEval', { id: RISK_CIRCUIT_ID.toString() }) : t('tools.simLocal')}</span>}
        >
          <div className="tools-verdict-row">
            <Verdict good={safe} label={safe ? t('tools.risk.safe') : t('tools.risk.risky')} />
            <span className="small muted">{t('tools.risk.rule')}</span>
          </div>
          <dl className="quote">
            <Row k={t('tools.inputBits')} v={bitsToString(bitsOf(input, RISK_PINS.length))} />
            <Row k={t('tools.inputValue')} v={`${input} (0x${input.toString(16).padStart(2, '0')})`} />
            <Row k={t('tools.output')} v={`y = ${y}`} />
            <Row k={t('tools.gates')} v={`${compiled.nl.counts.nand} NAND`} />
            <Row k={t('tools.reference')} v={reference === (safe ? 'safe' : 'risky') ? t('tools.matches') : t('tools.mismatch')} />
          </dl>
          {RISK_CIRCUIT_ID !== undefined && onchain.error && <div className="error small">{errorMessage(onchain.error)}</div>}
          {RISK_CIRCUIT_ID === undefined && <p className="tiny muted">{t('tools.risk.simNote')}</p>}
          <div className="btn-row">
            <a className="btn small" href={`#studio/${neuronArg(riskScorerCircuit.layers![0][0])}`}>
              {t('tools.risk.openStudio')}
            </a>
            <a className="btn small ghost" href={toolHref('embed')}>
              {t('tools.risk.embed')}
            </a>
          </div>
        </ToolCard>
        {derived && derived.notes.length > 0 && (
          <ToolCard title={t('tools.risk.notes')}>
            <ul className="tools-notes small muted">
              {derived.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
            <p className="tiny muted">{t('tools.risk.disclaimer')}</p>
          </ToolCard>
        )}
      </div>
    </section>
  )
}
