import { useState, type ReactNode } from 'react'
import { copyText } from '../../lib/tools.ts'
import { useT } from '../../i18n/index.tsx'

/** A copy-to-clipboard button for code, hex or snippets. */
export function CopyButton({ text, small = true }: { text: string; small?: boolean }) {
  const t = useT()
  const [done, setDone] = useState<boolean | undefined>()
  return (
    <button
      type="button"
      className={`btn ${small ? 'small' : ''} ghost tools-copy`}
      onClick={() =>
        void copyText(text).then((ok) => {
          setDone(ok)
          setTimeout(() => setDone(undefined), 1400)
        })
      }
    >
      {done === true ? t('tools.copied') : done === false ? t('tools.copyFail') : t('tools.copy')}
    </button>
  )
}

/** A one-line (or wrapped) code block with a copy button. */
export function Code({ text, wrap }: { text: string; wrap?: boolean }) {
  return (
    <div className={`tools-code ${wrap ? 'wrap' : ''}`}>
      <code className="mono">{text}</code>
      <CopyButton text={text} />
    </div>
  )
}

/** Section card used by every tool page. */
export function ToolCard({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`card tools-card ${className ?? ''}`}>
      <div className="card-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </div>
  )
}

/** A verdict badge: good (green) or bad (red). */
export function Verdict({ good, label }: { good: boolean; label: string }) {
  return <span className={`tools-verdict ${good ? 'good' : 'bad'}`}>{label}</span>
}
