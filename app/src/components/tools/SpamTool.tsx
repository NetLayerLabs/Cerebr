import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SPAM_PINS, spamFeatures, spamNeuronCircuit, spamVerdict } from '@cerebr/sdk/neuro'
import { bitsOf, evalBits, programFor } from '@cerebr/sdk'
import { circuitsAbi, packBits, unpackBits } from '@cerebr/sdk/tapeout'
import { useNet } from '../../hooks/useCpu.ts'
import { useDebounced } from '../../hooks/useDebounced.ts'
import { useT, type Key } from '../../i18n/index.tsx'
import { errorMessage } from '../../lib/errors.ts'
import { SPAM_CIRCUIT_ID, bitsToString, toolHref } from '../../lib/tools.ts'
import { Row } from '../ui.tsx'
import { ToolCard, Verdict } from './common.tsx'

type Pin = (typeof SPAM_PINS)[number]

/** Moderation tester: message text -> 6 features -> the spam neuron's verdict, live. */
export function SpamTool() {
  const t = useT()
  const { pc, cfg } = useNet()
  const [text, setText] = useState('')
  const [newMember, setNewMember] = useState(false)
  const samples = useMemo(() => [t('tools.spam.sample1'), t('tools.spam.sample2'), t('tools.spam.sample3')], [t])

  const { bits, features } = spamFeatures(text, { newMember })
  const prog = useMemo(() => programFor(spamNeuronCircuit, { mode: 'direct' }), [])
  const gates = useMemo(() => spamNeuronCircuit.build({ mode: 'direct' }).counts.nand, [])
  const local = evalBits(prog, bitsOf(bits, SPAM_PINS.length))[0]
  const debouncedBits = useDebounced(bits, 300)

  const onchain = useQuery({
    queryKey: ['tools', 'spam-eval', cfg?.circuits, SPAM_CIRCUIT_ID?.toString(), debouncedBits],
    enabled: SPAM_CIRCUIT_ID !== undefined && !!pc && !!cfg,
    queryFn: async () => {
      const out = await pc!.readContract({ address: cfg!.circuits, abi: circuitsAbi, functionName: 'eval', args: [SPAM_CIRCUIT_ID!, packBits(bitsOf(debouncedBits, SPAM_PINS.length))] })
      return unpackBits(out, 1)[0]
    },
  })
  const y = SPAM_CIRCUIT_ID !== undefined && onchain.data !== undefined ? onchain.data : local
  const spam = y === 1
  const pinText = (p: Pin) => t(`tools.spam.pin.${p.key}` as Key) || p.label
  const pinDesc = (p: Pin) => t(`tools.spam.pinD.${p.key}` as Key) || p.description

  return (
    <section className="grid-2 tools-split">
      <div className="stack">
        <ToolCard title={t('tools.spam.msgTitle')}>
          <p className="small muted">{t('tools.spam.lede')}</p>
          <textarea className="input tools-textarea" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('tools.spam.placeholder')} />
          <div className="tools-inline">
            <label className="small tools-check">
              <input type="checkbox" checked={newMember} onChange={(e) => setNewMember(e.target.checked)} /> {t('tools.spam.newMember')}
            </label>
          </div>
          <div className="tools-inline">
            <span className="tiny muted">{t('tools.spam.try')}</span>
            {samples.map((s, i) => (
              <button key={i} type="button" className="chip" onClick={() => setText(s)}>
                {t('tools.spam.sampleN', { n: i + 1 })}
              </button>
            ))}
            {text && (
              <button type="button" className="chip" onClick={() => setText('')}>
                {t('tools.clear')}
              </button>
            )}
          </div>
        </ToolCard>
        <ToolCard title={t('tools.spam.pins')}>
          <ul className="tools-pins">
            {SPAM_PINS.map((p, i) => {
              const on = features[p.key]
              return (
                <li key={p.key} className={`tools-pin ${on ? 'on' : ''}`}>
                  <span className="pin-led" aria-hidden />
                  <div className="tools-pin-text">
                    <div className="small">
                      <span className="mono tools-faint">{t('tools.bit', { i })}</span> {pinText(p)} <span className="mono tools-faint">{t('tools.spam.weight', { w: p.weight })}</span>
                    </div>
                    <div className="tiny muted">{pinDesc(p)}</div>
                  </div>
                  <span className={`pill ${on ? 'on' : ''}`}>{on ? t('tools.yes') : t('tools.no')}</span>
                </li>
              )
            })}
          </ul>
        </ToolCard>
      </div>
      <div className="stack">
        <ToolCard
          title={t('tools.spam.verdict')}
          aside={<span className={`pill ${SPAM_CIRCUIT_ID !== undefined ? 'on' : ''}`}>{SPAM_CIRCUIT_ID !== undefined ? t('tools.onchainEval', { id: SPAM_CIRCUIT_ID.toString() }) : t('tools.simLocal')}</span>}
        >
          <div className="tools-verdict-row">
            <Verdict good={!spam} label={spam ? t('tools.spam.spam') : t('tools.spam.ok')} />
            <span className="small muted">{t('tools.spam.rule')}</span>
          </div>
          <dl className="quote">
            <Row k={t('tools.inputBits')} v={bitsToString(bitsOf(bits, SPAM_PINS.length))} />
            <Row k={t('tools.inputValue')} v={`${bits} (0x${bits.toString(16).padStart(2, '0')})`} />
            <Row k={t('tools.output')} v={`y = ${y}`} />
            <Row k={t('tools.gates')} v={`${gates} NAND`} />
            <Row k={t('tools.reference')} v={spamVerdict(bits) === (spam ? 'spam' : 'ok') ? t('tools.matches') : t('tools.mismatch')} />
          </dl>
          {SPAM_CIRCUIT_ID !== undefined && onchain.error && <div className="error small">{errorMessage(onchain.error)}</div>}
          <p className="tiny muted">{t('tools.spam.privacy')}</p>
        </ToolCard>
        <ToolCard title={t('tools.spam.botTitle')}>
          <p className="small muted">{t('tools.spam.botLede')}</p>
          <div className="btn-row">
            <a className="btn small" href={toolHref('dev')}>
              {t('tools.spam.botLink')}
            </a>
          </div>
        </ToolCard>
      </div>
    </section>
  )
}
