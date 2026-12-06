import { useMemo, useState } from 'react'
import { bnnForward, bnnToCircuit, encodeHex, evalBits, parseBnn, programFor, bitsOf } from '@cerebr/sdk'
import { useT } from '../../i18n/index.tsx'
import { errorMessage } from '../../lib/errors.ts'
import { API_BASE, API_ENDPOINTS, API_RUN, BNN_EXPORT, BOT_COMMANDS, BOT_RUN, CLI_COMMANDS, CLI_HELP, EXAMPLE_BNN, SIGNIN_STEPS } from '../../lib/tools.ts'
import { Row } from '../ui.tsx'
import { Code, ToolCard } from './common.tsx'

/** Exhaustive up to this many inputs, sampled above. */
const EXHAUSTIVE_MAX = 12
const SAMPLES = 1024

/** The cerebr-txhash flow as shell steps (the nonce and the message to sign come from the 402 reply). */
const X402_STEPS = [
  `curl -i ${API_BASE}/v1/x402/ask/8?bits=11100`,
  '# pay USDT to payTo, sign accepts[].extra.sign.message (personal_sign) with the sending key',
  `curl -H "X-PAYMENT: $(printf '{"x402Version":2,"accepted":{"scheme":"cerebr-txhash","network":"eip155:196"},"payload":{"txHash":"0x…","nonce":"…","signature":"0x…"}}' | base64 | tr -d '\\n')" ${API_BASE}/v1/x402/ask/8?bits=11100`,
].join('\n')

/** The x402 pay-per-verdict notes (services/src/api/x402.ts), in reading order. */
const X402_LINES = ['tools.dev.x402.l1', 'tools.dev.x402.l2', 'tools.dev.x402.l3', 'tools.dev.x402.l7', 'tools.dev.x402.l4', 'tools.dev.x402.l5', 'tools.dev.x402.l6'] as const

/** Deterministic pseudo-random bits (xorshift32), so a re-render checks the same cases. */
function sampleBits(n: number, k: number): number[] {
  let s = (0x9e3779b9 ^ (k * 2654435761)) >>> 0 || 1
  return Array.from({ length: n }, () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    return s & 1
  })
}

function compileBnn(text: string) {
  const model = parseBnn(text)
  const circuit = bnnToCircuit(model)
  const nl = circuit.build({ mode: 'direct' })
  const prog = programFor(circuit, { mode: 'direct' })
  const exhaustive = model.inputs <= EXHAUSTIVE_MAX
  const cases = exhaustive ? 1 << model.inputs : SAMPLES
  let failures = 0
  for (let k = 0; k < cases; k++) {
    const x = exhaustive ? bitsOf(k, model.inputs) : sampleBits(model.inputs, k)
    const want = bnnForward(model, x)
    const got = evalBits(prog, x)
    if (got.some((v, i) => v !== want[i])) failures++
  }
  return { model, circuit, nl, hex: encodeHex(nl), exhaustive, cases, failures }
}

/** Developer page: CLI, BNN import, Telegram bot and HTTP API. */
export function DevTool() {
  const t = useT()
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState<string>()

  const result = useMemo(() => {
    if (!text.trim()) return undefined
    try {
      return { ok: compileBnn(text) }
    } catch (e) {
      return { error: errorMessage(e) }
    }
  }, [text])

  const onFile = async (f: File | undefined) => {
    if (!f) return
    setFileName(f.name)
    setText(await f.text())
  }

  return (
    <>
      <section className="grid-2 tools-split">
        <div className="stack">
          <ToolCard title={t('tools.dev.cliTitle')}>
            <p className="small muted">{t('tools.dev.cliLede')}</p>
            <ul className="tools-cmds">
              {CLI_COMMANDS.map((c) => (
                <li key={c.key}>
                  <div className="small">{t(`tools.dev.cli.${c.key}`)}</div>
                  <Code text={c.cmd} />
                </li>
              ))}
            </ul>
            <p className="tiny muted">{t('tools.dev.cliSafety')}</p>
            <Code text={CLI_HELP} />
          </ToolCard>

          <ToolCard title={t('tools.dev.botTitle')}>
            <p className="small muted">{t('tools.dev.botLede')}</p>
            <ul className="tools-cmds">
              {BOT_COMMANDS.map((c) => (
                <li key={c.key} className="tools-cmd-row">
                  <code className="mono small">{c.cmd}</code>
                  <span className="tiny muted">{t(`tools.dev.bot.${c.key}`)}</span>
                </li>
              ))}
            </ul>
            <div className="tools-sub">{t('tools.dev.botRun')}</div>
            <Code text={BOT_RUN} wrap />
            <p className="tiny muted">{t('tools.dev.botSteps')}</p>
            <p className="tiny muted">{t('tools.dev.botModeration')}</p>
          </ToolCard>
        </div>

        <div className="stack">
          <ToolCard title={t('tools.dev.bnnTitle')} aside={fileName ? <span className="pill">{fileName}</span> : undefined}>
            <p className="small muted">{t('tools.dev.bnnLede')}</p>
            <div className="tools-inline">
              <label className="btn small">
                {t('tools.dev.upload')}
                <input type="file" accept=".json,application/json" className="tools-file" onChange={(e) => void onFile(e.target.files?.[0])} />
              </label>
              <button
                type="button"
                className="btn small ghost"
                onClick={() => {
                  setFileName(undefined)
                  setText(JSON.stringify(EXAMPLE_BNN, null, 2))
                }}
              >
                {t('tools.dev.example')}
              </button>
              {text && (
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => {
                    setText('')
                    setFileName(undefined)
                  }}
                >
                  {t('tools.clear')}
                </button>
              )}
            </div>
            <textarea className="input tools-textarea mono" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('tools.dev.bnnPaste')} spellCheck={false} />
            {result?.error && <div className="error small">{result.error}</div>}
            {result?.ok && (
              <>
                <dl className="quote">
                  <Row k={t('tools.dev.bnnName')} v={result.ok.circuit.name} />
                  <Row k={t('tools.dev.bnnShape')} v={[result.ok.model.inputs, ...result.ok.model.layers.map((l) => l.weights.length)].join(' → ')} />
                  <Row k={t('tools.gates')} v={`${result.ok.nl.counts.nand} NAND${result.ok.nl.counts.latch ? ` + ${result.ok.nl.counts.latch} LATCH` : ''}`} />
                  <Row
                    k={result.ok.exhaustive ? t('tools.dev.verifiedAll') : t('tools.dev.verifiedSample')}
                    v={result.ok.failures === 0 ? t('tools.dev.allMatch', { n: result.ok.cases }) : t('tools.dev.someFail', { n: result.ok.failures, total: result.ok.cases })}
                    strong={result.ok.failures === 0}
                  />
                  <Row k={t('tools.dev.bytes')} v={(result.ok.hex.length - 2) / 2} />
                </dl>
                <p className="tiny tools-warn">{t('tools.dev.bnnSealed', { n: result.ok.nl.counts.nand })}</p>
                <div className="tools-sub">{t('tools.dev.netlist')}</div>
                <Code text={result.ok.hex} wrap />
              </>
            )}
            <div className="tools-sub">{t('tools.dev.export')}</div>
            <Code text={BNN_EXPORT} />
            <p className="tiny muted">{t('tools.dev.exportNote')}</p>
          </ToolCard>

          <ToolCard title={t('tools.dev.apiTitle')}>
            <p className="small muted">{t('tools.dev.apiLede')}</p>
            <ul className="tools-cmds">
              {API_ENDPOINTS.map((e) => (
                <li key={e.key} className="tools-cmd-row">
                  <code className="mono small">
                    <span className="tools-method">{e.method}</span> {e.path}
                  </code>
                  <span className="tiny muted">{t(`tools.dev.api.${e.key}`)}</span>
                </li>
              ))}
            </ul>
            <div className="tools-sub">{t('tools.dev.apiRun')}</div>
            <Code text={API_RUN} wrap />
            <Code text={`curl ${API_BASE}/v1/ask/8?bits=11001`} />
            <div className="tools-sub">{t('tools.dev.x402Title')}</div>
            {X402_LINES.map((k) => (
              <p key={k} className="tiny muted">
                {t(k)}
              </p>
            ))}
            <Code text={X402_STEPS} wrap />
            <div className="tools-sub">{t('tools.dev.apiAuth')}</div>
            <p className="tiny muted">{t('tools.dev.apiAuthBody')}</p>
            <Code text={SIGNIN_STEPS.join('\n')} wrap />
          </ToolCard>
        </div>
      </section>
    </>
  )
}
