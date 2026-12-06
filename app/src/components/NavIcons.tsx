import type { ReactNode } from 'react'
import type { View } from '../hooks/useRoute.ts'

/** Sidebar entries that open a sub-page (#tools/<page>, #models/<page>, #arena/duels) and so need their own mark. */
export type SubGlyph = 'compose' | 'policy' | 'duels' | 'verify' | 'brain' | 'bounties' | 'earnings' | 'guard' | 'launch' | 'embed' | 'dev' | 'risk' | 'spam'
export type Glyph = View | SubGlyph

/**
 * Marks for the app sidebar: one 16px line glyph per entry, drawn on a 16-unit grid in the
 * chip / gate vocabulary (square caps, 1.4 stroke, currentColor). Fills use currentColor at low
 * opacity so they follow the theme and the active-tab colour.
 */
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'square', strokeLinejoin: 'miter' } as const

const GLYPHS: Record<Glyph, ReactNode> = {
  // Processor: a die with pins on all four sides
  processor: (
    <>
      <rect x="4" y="4" width="8" height="8" {...P} />
      <rect x="6.5" y="6.5" width="3" height="3" fill="currentColor" />
      <path d="M6 1.5V4M10 1.5V4M6 12v2.5M10 12v2.5M1.5 6H4M1.5 10H4M12 6h2.5M12 10h2.5" {...P} />
    </>
  ),
  // Circuit Studio: a NAND gate (AND body + output bubble)
  studio: (
    <>
      <path d="M1.5 5.5H4M1.5 10.5H4M4 2.5h4a5.5 5.5 0 0 1 0 11H4z" {...P} />
      <circle cx="14" cy="8" r="1.3" {...P} />
    </>
  ),
  // Train: a 3x3 pixel grid with the strokes being learned
  train: (
    <>
      <rect x="1.5" y="1.5" width="13" height="13" {...P} />
      <path d="M1.5 5.83h13M1.5 10.17h13M5.83 1.5v13M10.17 1.5v13" {...P} strokeWidth={0.8} opacity={0.55} />
      <path d="M2.6 6.9h2.5v2.2H2.6zM6.9 6.9h2.2v2.2H6.9zM10.9 6.9h2.5v2.2h-2.5z" fill="currentColor" />
    </>
  ),
  // Inference: a signal entering low and leaving as a clean pulse
  playground: (
    <>
      <path d="M1 11h3.5V4.5H9V11h2.5" {...P} />
      <path d="M11.5 8H15M13 5.8 15 8l-2 2.2" {...P} />
    </>
  ),
  // Arena: a tic-tac-toe board with the network's ring in the centre
  arena: (
    <>
      <path d="M5.83 1.5v13M10.17 1.5v13M1.5 5.83h13M1.5 10.17h13" {...P} />
      <circle cx="8" cy="8" r="1.25" {...P} strokeWidth={1.2} />
    </>
  ),
  // Gallery: two taped-out dies, stacked
  gallery: (
    <>
      <path d="M4.5 1.5h10v10" {...P} opacity={0.55} />
      <rect x="1.5" y="4.5" width="10" height="10" {...P} />
      <rect x="4.5" y="7.5" width="4" height="4" fill="currentColor" opacity={0.85} />
    </>
  ),
  // Agent: a neuron (soma + dendrites + axon) firing
  agent: (
    <>
      <circle cx="7" cy="8" r="2.6" {...P} />
      <path d="M5.2 6.1 2.2 3.1M5.2 9.9l-3 3M4.4 8H1.2M9.6 8h3.2" {...P} />
      <circle cx="14" cy="8" r="1.1" fill="currentColor" />
    </>
  ),
  // Models: a model card (datasheet page) with its ranking bars
  models: (
    <>
      <rect x="2.5" y="1.5" width="11" height="13" {...P} />
      <path d="M2.5 5h11" {...P} />
      <path d="M5 8h6M5 10.5h4M5 13h2" {...P} strokeWidth={0.8} opacity={0.55} />
      <rect x="4.5" y="2.6" width="2.5" height="1.3" fill="currentColor" />
    </>
  ),
  // Tools: a bench of three trim sliders, knobs at different settings
  tools: (
    <>
      <path d="M1.5 3.5h13M1.5 8h13M1.5 12.5h13" {...P} strokeWidth={0.8} opacity={0.55} />
      <rect x="9" y="2" width="3" height="3" fill="currentColor" />
      <rect x="3.5" y="6.5" width="3" height="3" {...P} />
      <rect x="10.5" y="11" width="3" height="3" fill="currentColor" />
    </>
  ),
  // Composer: two circuits wired in series (a REF chain)
  compose: (
    <>
      <rect x="1.5" y="4.5" width="5" height="7" {...P} />
      <rect x="9.5" y="4.5" width="5" height="7" {...P} />
      <path d="M6.5 8h3" {...P} />
      <rect x="11" y="6" width="2" height="4" fill="currentColor" opacity={0.85} />
    </>
  ),
  // Policy in words: lines of text that end in an AND gate
  policy: (
    <>
      <path d="M1.5 4h6M1.5 8h4M1.5 12h6" {...P} strokeWidth={1.1} opacity={0.6} />
      <path d="M9 4.5h2.5a3.5 3.5 0 0 1 0 7H9z" {...P} />
    </>
  ),
  // Duels: nought against cross, a rule between them
  duels: (
    <>
      <circle cx="4.25" cy="8" r="2.6" {...P} />
      <path d="M8 2v12" {...P} strokeWidth={0.8} opacity={0.55} />
      <path d="M10.2 5.4l4.3 5.2M14.5 5.4l-4.3 5.2" {...P} />
    </>
  ),
  // Verify: a receipt with a check mark
  verify: (
    <>
      <path d="M3 1.5h10v13l-2-1.2-1.5 1.2L8 13.3l-1.5 1.2L5 13.3l-2 1.2z" {...P} />
      <path d="M5.4 7.6l1.9 1.9 3.4-3.8" {...P} />
    </>
  ),
  // Brain scan: a viewfinder over a neuron, with the scan line
  brain: (
    <>
      <path d="M1.5 5V1.5H5M11 1.5h3.5V5M14.5 11v3.5H11M5 14.5H1.5V11" {...P} />
      <path d="M4 8h8" {...P} strokeWidth={0.8} opacity={0.55} />
      <rect x="6.5" y="6.5" width="3" height="3" fill="currentColor" />
    </>
  ),
  // Bounties: a prize cup
  bounties: (
    <>
      <path d="M4.5 1.5h7V5a3.5 3.5 0 0 1-7 0z" {...P} />
      <path d="M8 8.5v3.5M5 14.5h6M4.5 3H2v1.5A2 2 0 0 0 4 6.5M11.5 3H14v1.5a2 2 0 0 1-2 2" {...P} />
    </>
  ),
  // Earnings: rising bars on a baseline
  earnings: (
    <>
      <path d="M1.5 14.5h13" {...P} />
      <rect x="2.5" y="10" width="2.2" height="4.5" fill="currentColor" opacity={0.45} />
      <rect x="6.9" y="7" width="2.2" height="7.5" fill="currentColor" opacity={0.7} />
      <rect x="11.3" y="3" width="2.2" height="11.5" fill="currentColor" />
    </>
  ),
  // Wallet guard: a shield around a gate
  guard: (
    <>
      <path d="M8 1.5l5.5 2v4.2c0 3.3-2.3 5.6-5.5 6.8-3.2-1.2-5.5-3.5-5.5-6.8V3.5z" {...P} />
      <rect x="6.5" y="6.3" width="3" height="3" fill="currentColor" />
    </>
  ),
  // Agent launcher: an arrow leaving its box
  launch: (
    <>
      <path d="M12.5 9.5v5h-11V3.5h5" {...P} />
      <path d="M9 1.5h5.5V7M14.5 1.5 7.5 8.5" {...P} />
    </>
  ),
  // Widget: an embed tag
  embed: (
    <>
      <path d="M4.8 4.2 1.5 8l3.3 3.8M11.2 4.2 14.5 8l-3.3 3.8" {...P} />
      <path d="M9.2 2.5 6.8 13.5" {...P} strokeWidth={1.1} opacity={0.7} />
    </>
  ),
  // Developers: a terminal prompt
  dev: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" {...P} />
      <path d="M4 6.2 6.3 8 4 9.8M8 10.5h4" {...P} />
    </>
  ),
  // Token risk: a warning diamond
  risk: (
    <>
      <path d="M8 1.5 14.5 8 8 14.5 1.5 8z" {...P} />
      <path d="M8 5v3.6" {...P} />
      <rect x="7.3" y="10" width="1.4" height="1.4" fill="currentColor" />
    </>
  ),
  // Spam filter: a funnel
  spam: (
    <>
      <path d="M1.5 2.5h13l-5 6v5l-3 1.2V8.5z" {...P} />
      <path d="M4.5 5.2h7" {...P} strokeWidth={0.8} opacity={0.55} />
    </>
  ),
}

export function NavIcon({ glyph, size = 16 }: { glyph: Glyph; size?: number }) {
  return (
    <svg className="nav-ico" width={size} height={size} viewBox="0 0 16 16" aria-hidden focusable="false">
      {GLYPHS[glyph]}
    </svg>
  )
}

/** Sidebar toggle: a panel with its rail, chevron pointing where the sidebar will go. */
export function PanelIcon({ open }: { open: boolean }) {
  return (
    <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden focusable="false">
      <rect x="1.5" y="2.5" width="13" height="11" {...P} />
      <path d="M5.5 2.5v11" {...P} />
      <path d={open ? 'M10.8 5.8 8.8 8l2 2.2' : 'M9 5.8 11 8l-2 2.2'} {...P} />
    </svg>
  )
}
