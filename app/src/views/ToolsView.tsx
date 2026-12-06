import { useI18n } from '../i18n/index.tsx'
import { isToolPage, toolHref, TOOL_PAGES, type ToolPage } from '../lib/tools.ts'
import { RiskTool } from '../components/tools/RiskTool.tsx'
import { SpamTool } from '../components/tools/SpamTool.tsx'
import { ComposeTool } from '../components/tools/ComposeTool.tsx'
import { EmbedTool } from '../components/tools/EmbedTool.tsx'
import { DevTool } from '../components/tools/DevTool.tsx'
import { GuardPanel } from '../components/tools/GuardPanel.tsx'
import { LaunchPanel } from '../components/tools/LaunchPanel.tsx'
import { VerifyTool } from '../components/tools/VerifyTool.tsx'
import { BrainTool } from '../components/tools/BrainTool.tsx'
import { PolicyTool } from '../components/tools/PolicyTool.tsx'
import './tools.css'

/** Hub card glyphs (plain text, so they inherit the theme colours). */
const GLYPH: Record<ToolPage, string> = {
  verify: '✓',
  brain: '▦',
  risk: '◈',
  spam: '⊘',
  compose: '⧉',
  policy: '¶',
  guard: '⛨',
  launch: '↗',
  embed: '</>',
  dev: '$_',
}

/**
 * Tools tab: #tools is the hub, #tools/<page> one tool. Every tool has its own sidebar entry
 * (components/Sidebar.tsx); a tool page links back to the hub.
 */
export function ToolsView({ arg }: { arg?: string }) {
  const { t, rich } = useI18n()
  const page = isToolPage(arg) ? arg : undefined

  return (
    <>
      <section className={`hero tools-hero ${page ? 'sub' : ''}`}>
        <h1>{rich(page ? `tools.${page}.h1` : 'tools.title', { em: (c) => <span className="grad">{c}</span> })}</h1>
        <p className="muted">{rich(page ? `tools.${page}.lede1` : 'tools.lede')}</p>
      </section>

      {page && (
        <p className="tools-back">
          <a href={toolHref()}>← {t('tools.nav.all')}</a>
        </p>
      )}

      {page === 'verify' ? (
        <VerifyTool arg={arg} />
      ) : page === 'brain' ? (
        <BrainTool />
      ) : page === 'policy' ? (
        <PolicyTool />
      ) : page === 'risk' ? (
        <RiskTool />
      ) : page === 'spam' ? (
        <SpamTool />
      ) : page === 'compose' ? (
        <ComposeTool />
      ) : page === 'embed' ? (
        <EmbedTool />
      ) : page === 'dev' ? (
        <DevTool />
      ) : page === 'guard' ? (
        <GuardPanel />
      ) : page === 'launch' ? (
        <LaunchPanel />
      ) : (
        <section className="tools-hub">
          {TOOL_PAGES.map((p) => (
            <a key={p} className="card tools-tile" href={toolHref(p)}>
              <span className="tools-glyph mono" aria-hidden>
                {GLYPH[p]}
              </span>
              <span className="tools-tile-title">{t(`tools.nav.${p}`)}</span>
              <span className="small muted">{t(`tools.hub.${p}`)}</span>
              <span className="tiny tools-tile-go">{t('tools.open')}</span>
            </a>
          ))}
        </section>
      )}
    </>
  )
}
