import { useMemo, useState } from 'react'
import { useCircuits } from '../../hooks/useCpu.ts'
import { useDebounced } from '../../hooks/useDebounced.ts'
import { useT } from '../../i18n/index.tsx'
import { useCircuitText } from '../../i18n/circuits.ts'
import { LOCAL_RPC, cleanBits, localWidgetSrc, widgetDemoUrl, widgetPreviewDoc, widgetSnippet, type WidgetTheme } from '../../lib/tools.ts'
import { Seg } from '../ui.tsx'
import { Code, ToolCard } from './common.tsx'

/** Widget code generator: one <script> tag that shows a circuit's live verdict on any site. */
export function EmbedTool() {
  const t = useT()
  const ct = useCircuitText()
  const { circuits } = useCircuits()
  const [circuit, setCircuit] = useState('8')
  const [inputs, setInputs] = useState('11001')
  const [theme, setTheme] = useState<WidgetTheme>('dark')
  const [fork, setFork] = useState(false)

  const id = /^[1-9]\d{0,9}$/.test(circuit.trim()) ? circuit.trim() : undefined
  const bits = cleanBits(inputs)
  const row = id ? circuits?.find((c) => c.id.toString() === id) : undefined
  const tooMany = row && bits !== undefined && bits.length > row.nIn
  const valid = id !== undefined && bits !== undefined && !tooMany && !(row && row.nState > 0)
  const opts = { circuit: id ?? '', inputs: bits ?? '', theme, rpc: fork ? LOCAL_RPC : undefined }
  const snippet = widgetSnippet(opts)
  const debounced = useDebounced(opts, 400)
  const base = import.meta.env.BASE_URL
  const doc = useMemo(() => widgetPreviewDoc(debounced, localWidgetSrc(base, window.location.origin)), [debounced, base])

  return (
    <section className="grid-2 tools-split">
      <div className="stack">
        <ToolCard title={t('tools.embed.title')}>
          <p className="small muted">{t('tools.embed.lede')}</p>
          <div className="tools-form">
            <label className="tools-label">
              <span className="small">{t('tools.embed.circuit')}</span>
              <input className="input" value={circuit} onChange={(e) => setCircuit(e.target.value)} inputMode="numeric" list="tools-embed-circuits" />
              <datalist id="tools-embed-circuits">
                {(circuits ?? [])
                  .filter((c) => c.nState === 0)
                  .map((c) => (
                    <option key={c.id.toString()} value={c.id.toString()}>
                      {ct.name(c.label.name)}
                    </option>
                  ))}
              </datalist>
            </label>
            {row && (
              <p className="tiny muted">
                {t('tools.embed.about', { name: ct.name(row.label.name), i: row.nIn, o: row.nOut, g: row.gateCount })}
              </p>
            )}
            <label className="tools-label">
              <span className="small">{t('tools.embed.inputs')}</span>
              <input className="input" value={inputs} onChange={(e) => setInputs(e.target.value)} placeholder="11001" spellCheck={false} />
            </label>
            <div className="tools-inline">
              <span className="small">{t('tools.embed.theme')}</span>
              <Seg
                small
                value={theme}
                onChange={setTheme}
                options={[
                  ['dark', t('tools.embed.dark')],
                  ['light', t('tools.embed.light')],
                ]}
              />
            </div>
            <label className="small tools-check">
              <input type="checkbox" checked={fork} onChange={(e) => setFork(e.target.checked)} /> {t('tools.embed.fork')}
            </label>
            {id === undefined && <div className="error small">{t('tools.embed.badId')}</div>}
            {bits === undefined && <div className="error small">{t('tools.embed.badBits')}</div>}
            {tooMany && <div className="error small">{t('tools.embed.tooMany', { n: row!.nIn })}</div>}
            {row && row.nState > 0 && <div className="error small">{t('tools.embed.latch')}</div>}
          </div>
        </ToolCard>
        <ToolCard title={t('tools.embed.code')}>
          <Code text={snippet} wrap />
          <p className="tiny muted">{t('tools.embed.codeNote')}</p>
        </ToolCard>
      </div>
      <div className="stack">
        <ToolCard
          title={t('tools.embed.preview')}
          aside={
            <a className="btn small ghost" href={widgetDemoUrl(base)} target="_blank" rel="noreferrer">
              {t('tools.embed.demo')}
            </a>
          }
        >
          {valid ? (
            <iframe className={`tools-preview ${theme}`} title={t('tools.embed.preview')} sandbox="allow-scripts" srcDoc={doc} />
          ) : (
            <p className="small muted">{t('tools.embed.fix')}</p>
          )}
          <p className="tiny muted">{t('tools.embed.previewNote')}</p>
        </ToolCard>
      </div>
    </section>
  )
}
