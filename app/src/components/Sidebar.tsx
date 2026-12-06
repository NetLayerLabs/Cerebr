import { useCallback, useEffect, useRef, useState, type FocusEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { href, type Route, type View } from '../hooks/useRoute.ts'
import { useT, type Key } from '../i18n/index.tsx'
import { BrandLockup } from './BrandLockup.tsx'
import { NavIcon, PanelIcon, type Glyph } from './NavIcons.tsx'
import { LanguageMenu, ThemeToggle } from './Preferences.tsx'
import { NetworkChip, WalletControl } from './Wallet.tsx'

/**
 * App navigation: a full-height sidebar that folds into an icon rail (desktop), and a top bar with a
 * burger that opens the same sidebar as a left drawer (<= 900px). Every entry is an existing hash route;
 * sub-pages (#tools/verify, #models/bounties, #arena/duels, ...) are entries of their own.
 */
/** The Tools hub (#tools) has no entry of its own: each tool is listed, and a tool page links back to the hub. */
type Item = { glyph: Exclude<Glyph, 'tools'>; view: View; arg?: string }
type Group = { label?: Key; items: Item[] }

const NAV: Group[] = [
  { items: [{ glyph: 'processor', view: 'processor' }] },
  {
    label: 'nav.g.build',
    items: [
      { glyph: 'studio', view: 'studio' },
      { glyph: 'train', view: 'train' },
      { glyph: 'compose', view: 'tools', arg: 'compose' },
      { glyph: 'policy', view: 'tools', arg: 'policy' },
    ],
  },
  {
    label: 'nav.g.run',
    items: [
      { glyph: 'playground', view: 'playground' },
      { glyph: 'models', view: 'models' },
      { glyph: 'arena', view: 'arena' },
      { glyph: 'duels', view: 'arena', arg: 'duels' },
    ],
  },
  {
    label: 'nav.g.prove',
    items: [
      { glyph: 'verify', view: 'tools', arg: 'verify' },
      { glyph: 'brain', view: 'tools', arg: 'brain' },
      { glyph: 'agent', view: 'agent' },
      { glyph: 'gallery', view: 'gallery' },
    ],
  },
  {
    label: 'nav.g.earn',
    items: [
      { glyph: 'bounties', view: 'models', arg: 'bounties' },
      { glyph: 'earnings', view: 'models', arg: 'earnings' },
      { glyph: 'guard', view: 'tools', arg: 'guard' },
      { glyph: 'launch', view: 'tools', arg: 'launch' },
    ],
  },
  {
    label: 'nav.g.dev',
    items: [
      { glyph: 'embed', view: 'tools', arg: 'embed' },
      { glyph: 'dev', view: 'tools', arg: 'dev' },
      { glyph: 'risk', view: 'tools', arg: 'risk' },
      { glyph: 'spam', view: 'tools', arg: 'spam' },
    ],
  },
]
const ITEMS = NAV.flatMap((g) => g.items)

/** The entry for a route: exact view + arg first (#tools/verify -> Verify), else the view's own entry (#models/5 -> Models). */
export function activeGlyph(r: Route): Glyph | undefined {
  return (ITEMS.find((i) => i.view === r.view && i.arg !== undefined && i.arg === r.arg) ?? ITEMS.find((i) => i.view === r.view && i.arg === undefined))?.glyph
}

const STORE = 'cerebr.sidebar'
const readCollapsed = () => {
  try {
    return localStorage.getItem(STORE) === 'collapsed'
  } catch {
    return false
  }
}

function useMedia(query: string) {
  const [on, setOn] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const update = () => setOn(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [query])
  return on
}

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'
const typing = (el: EventTarget | null) => el instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)

export function AppNav({ route }: { route: Route }) {
  const t = useT()
  const phone = useMedia('(max-width: 900px)')
  const wide = useMedia('(min-width: 1024px)')
  const [userCollapsed, setUserCollapsed] = useState(readCollapsed)
  const rail = !phone && (userCollapsed || !wide)
  const [drawer, setDrawer] = useState(false)
  const [tip, setTip] = useState<{ text: string; top: number; left: number } | null>(null)
  const aside = useRef<HTMLElement>(null)
  const nav = useRef<HTMLElement>(null)
  const burger = useRef<HTMLButtonElement>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const active = activeGlyph(route)

  const toggle = useCallback(() => {
    setUserCollapsed((c) => {
      try {
        localStorage.setItem(STORE, c ? 'open' : 'collapsed')
      } catch {
        /* storage blocked: the choice lasts for this page only */
      }
      return !c
    })
  }, [])

  // `[` toggles the sidebar (desktop widths), except while typing or with a modifier held.
  useEffect(() => {
    if (!wide || phone) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '[' || e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e.target)) return
      e.preventDefault()
      toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [wide, phone, toggle])

  // The drawer closes after navigation and when the screen grows past the phone layout.
  useEffect(() => setDrawer(false), [route.view, route.arg])
  useEffect(() => {
    if (!phone) setDrawer(false)
  }, [phone])
  useEffect(() => setTip(null), [rail, route.view, route.arg])

  // Drawer open: lock page scroll, move focus in, trap Tab, close on Esc; give focus back to the burger after.
  useEffect(() => {
    if (!drawer) return
    const root = document.documentElement
    const prev = root.style.overflow
    root.style.overflow = 'hidden'
    closeBtn.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawer(false)
        return
      }
      if (e.key !== 'Tab' || !aside.current) return
      const els = [...aside.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null)
      if (!els.length) return
      const first = els[0]
      const last = els[els.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !aside.current.contains(document.activeElement))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const btn = burger.current
    return () => {
      root.style.overflow = prev
      document.removeEventListener('keydown', onKey)
      btn?.focus({ preventScroll: true })
    }
  }, [drawer])

  // Keep the current entry visible inside the scrolling nav.
  useEffect(() => {
    const n = nav.current
    const on = n?.querySelector<HTMLElement>('a.on')
    if (!n || !on) return
    const top = on.offsetTop - n.offsetTop
    if (top < n.scrollTop || top + on.offsetHeight > n.scrollTop + n.clientHeight) n.scrollTop = Math.max(0, top - n.clientHeight / 3)
  }, [active, drawer])

  // Rail tooltips are fixed-position (the nav scrolls, so a tooltip inside it would be clipped).
  const showTip = (e: ReactMouseEvent<HTMLElement> | FocusEvent<HTMLElement>, text: string) => {
    if (!rail) return
    const r = e.currentTarget.getBoundingClientRect()
    setTip({ text, top: r.top + r.height / 2, left: r.right + 10 })
  }
  const hideTip = () => setTip(null)

  const asideCls = ['side', rail ? 'rail' : '', phone ? 'drawer' : '', drawer ? 'open' : ''].filter(Boolean).join(' ')

  return (
    <>
      {phone && (
        <header className="topbar">
          <a className="topbar-brand" href="/" title={t('hdr.home')}>
            <BrandLockup height={24} />
          </a>
          <div className="topbar-right">
            <WalletControl showBalance={false} />
            <button
              ref={burger}
              type="button"
              className={`burger ${drawer ? 'open' : ''}`}
              aria-label={drawer ? t('nav.closeMenu') : t('nav.openMenu')}
              aria-expanded={drawer}
              aria-controls="app-sidebar"
              onClick={() => setDrawer((d) => !d)}
            >
              <span />
              <span />
              <span />
            </button>
          </div>
        </header>
      )}
      {phone && <div className={`side-backdrop ${drawer ? 'show' : ''}`} aria-hidden onClick={() => setDrawer(false)} />}

      <aside
        id="app-sidebar"
        ref={aside}
        className={asideCls}
        aria-label={t('nav.aria')}
        inert={phone && !drawer ? true : undefined}
        {...(phone && drawer ? { role: 'dialog', 'aria-modal': true } : {})}
      >
        <div className="side-top">
          <a className="side-brand" href="/" title={t('hdr.home')} aria-label={t('hdr.home')}>
            {rail ? (
              <span className="side-mark">
                <BrandLockup height={26} />
              </span>
            ) : (
              <BrandLockup height={26} />
            )}
          </a>
          {phone ? (
            <button ref={closeBtn} type="button" className="side-btn" aria-label={t('nav.closeMenu')} title={t('nav.closeMenu')} onClick={() => setDrawer(false)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="square">
                <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
              </svg>
            </button>
          ) : wide ? (
            <button
              type="button"
              className="side-btn"
              aria-label={rail ? t('nav.expand') : t('nav.collapse')}
              aria-expanded={!rail}
              aria-controls="app-sidebar"
              title={`${rail ? t('nav.expand') : t('nav.collapse')}  [`}
              onClick={toggle}
            >
              <PanelIcon open={!rail} />
            </button>
          ) : null}
        </div>

        <nav className="side-nav" ref={nav} onScroll={hideTip}>
          {NAV.map((g, gi) => (
            <div key={g.label ?? gi} className="side-group">
              {g.label &&
                (rail ? (
                  <div className="side-rule" role="separator" aria-label={t(g.label)} />
                ) : (
                  <p className="side-label-g">
                    <span>{t(g.label)}</span>
                  </p>
                ))}
              <ul>
                {g.items.map((it) => {
                  const on = active === it.glyph
                  const label = t(`nav.${it.glyph}`)
                  return (
                    <li key={it.glyph}>
                      <a
                        href={href(it.view, it.arg)}
                        className={`side-item ${on ? 'on' : ''}`}
                        aria-current={on ? 'page' : undefined}
                        aria-label={rail ? label : undefined}
                        onMouseEnter={(e) => showTip(e, label)}
                        onMouseLeave={hideTip}
                        onFocus={(e) => showTip(e, label)}
                        onBlur={hideTip}
                        onClick={() => setDrawer(false)}
                      >
                        <NavIcon glyph={it.glyph} size={rail ? 18 : 16} />
                        <span className="side-text">{label}</span>
                      </a>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="side-foot">
          {rail ? (
            <>
              <NetworkChip compact />
              <WalletControl compact />
              <LanguageMenu />
              <ThemeToggle />
            </>
          ) : (
            <>
              <NetworkChip />
              <div className="side-foot-row">
                <LanguageMenu />
                <ThemeToggle />
              </div>
              {!phone && <WalletControl />}
            </>
          )}
        </div>

        {tip && (
          <span className="side-tip" role="tooltip" style={{ top: tip.top, left: tip.left }}>
            {tip.text}
          </span>
        )}
      </aside>
    </>
  )
}
