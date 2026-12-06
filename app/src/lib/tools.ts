// Pure logic behind the Tools tab (views/ToolsView.tsx, components/tools/*): the network composer
// (REF-only networks over circuits already on the CPU), the embed snippet, and the developer
// reference (CLI, bot, API). No React, no import.meta.env.

import { NetlistBuilder, type Netlist } from '@cerebr/sdk'
import type { Address } from 'viem'

/**
 * Circuit id of a taped-out risk scorer (sdk riskScorerCircuit). While undefined the Tools tab
 * simulates the scorer locally and says so; once set, the verdict comes from eval() onchain.
 */
export const RISK_CIRCUIT_ID: bigint | undefined = undefined

/** Same for the moderation neuron (sdk spamNeuronCircuit). */
export const SPAM_CIRCUIT_ID: bigint | undefined = undefined

/** Sub-pages of #tools, in pill order. '' is the hub. */
export const TOOL_PAGES = ['verify', 'brain', 'risk', 'spam', 'compose', 'policy', 'guard', 'launch', 'embed', 'dev'] as const
export type ToolPage = (typeof TOOL_PAGES)[number]
export const isToolPage = (s: string | undefined): s is ToolPage => !!s && (TOOL_PAGES as readonly string[]).includes(s)
export const toolHref = (page?: ToolPage) => (page ? `#tools/${page}` : '#tools')

// ------------------------------------------------------------------ composer

/** Where a block input (or a network output) is wired from. */
export type Wire = { kind: 'const'; v: 0 | 1 } | { kind: 'in'; i: number } | { kind: 'blk'; b: number; o: number }

/** One REF to a circuit already on the CPU. */
export type Block = { circuitId: bigint; nIn: number; nOut: number; ins: Wire[] }

export type Composition = { nIn: number; blocks: Block[]; outputs: Wire[] }

export const MAX_COMPOSE_INPUTS = 16

/** Stable string form of a wire, for <select> values: c0, c1, i3, b2.1 */
export function wireKey(w: Wire): string {
  return w.kind === 'const' ? `c${w.v}` : w.kind === 'in' ? `i${w.i}` : `b${w.b}.${w.o}`
}

export function parseWire(k: string): Wire {
  if (k === 'c0' || k === 'c1') return { kind: 'const', v: k === 'c1' ? 1 : 0 }
  const i = /^i(\d+)$/.exec(k)
  if (i) return { kind: 'in', i: Number(i[1]) }
  const b = /^b(\d+)\.(\d+)$/.exec(k)
  if (b) return { kind: 'blk', b: Number(b[1]), o: Number(b[2]) }
  throw new Error(`bad wire ${k}`)
}

/** Every source a pin of block `blockIndex` may read (outputs of earlier blocks only). */
export function sourcesFor(c: Composition, blockIndex: number): Wire[] {
  const out: Wire[] = [{ kind: 'const', v: 0 }, { kind: 'const', v: 1 }]
  for (let i = 0; i < c.nIn; i++) out.push({ kind: 'in', i })
  for (let b = 0; b < Math.min(blockIndex, c.blocks.length); b++) for (let o = 0; o < c.blocks[b].nOut; o++) out.push({ kind: 'blk', b, o })
  return out
}

/** Layer depth of each block: 1 + the deepest block it reads (inputs are depth 0). */
export function depths(c: Composition): number[] {
  const d: number[] = []
  c.blocks.forEach((blk, k) => {
    d[k] = 1 + Math.max(0, ...blk.ins.map((w) => (w.kind === 'blk' && w.b < k ? d[w.b] : 0)))
  })
  return d
}

/** Default wiring for a new block: the previous block's outputs, else the network inputs, in order. */
export function newBlock(c: Composition, circuitId: bigint, nIn: number, nOut: number): Block {
  const prev = c.blocks.length - 1
  const ins: Wire[] = Array.from({ length: nIn }, (_, p): Wire => {
    if (prev >= 0 && p < c.blocks[prev].nOut) return { kind: 'blk', b: prev, o: p }
    return c.nIn > 0 ? { kind: 'in', i: p % c.nIn } : { kind: 'const', v: 0 }
  })
  return { circuitId, nIn, nOut, ins }
}

export const outputsOfLast = (c: Composition): Wire[] => {
  const k = c.blocks.length - 1
  return k < 0 ? [] : Array.from({ length: c.blocks[k].nOut }, (_, o): Wire => ({ kind: 'blk', b: k, o }))
}

/** Remove block k, rewiring readers of it to const 0 and renumbering later blocks. */
export function removeBlock(c: Composition, k: number): Composition {
  const fix = (w: Wire): Wire => (w.kind !== 'blk' ? w : w.b === k ? { kind: 'const', v: 0 } : w.b > k ? { ...w, b: w.b - 1 } : w)
  const blocks = c.blocks.filter((_, i) => i !== k).map((b) => ({ ...b, ins: b.ins.map(fix) }))
  const next = { ...c, blocks }
  const outputs = c.outputs.filter((w) => !(w.kind === 'blk' && w.b === k)).map(fix)
  return { ...next, outputs: outputs.length ? outputs : outputsOfLast(next) }
}

/** Change the number of network inputs, rewiring pins that read a removed input to const 0. */
export function resizeInputs(c: Composition, nIn: number): Composition {
  const fix = (w: Wire): Wire => (w.kind === 'in' && w.i >= nIn ? { kind: 'const', v: 0 } : w)
  return { nIn, blocks: c.blocks.map((b) => ({ ...b, ins: b.ins.map(fix) })), outputs: c.outputs.map(fix) }
}

/**
 * Compile a composition to a netlist: one REF per block on `cpu`, outputs placed with the 'direct'
 * output mode. When the outputs are exactly the last block's outputs in order, the netlist is
 * REF-only and burns no transistors; otherwise TapeOut needs a NOT-NOT pair (2 NAND) per output.
 * Blocks that reach no output are pruned.
 */
export function composeNetlist(c: Composition, cpu: Address): Netlist {
  if (!c.blocks.length) throw new Error('add at least one circuit')
  if (!c.outputs.length) throw new Error('pick at least one output')
  const b = new NetlistBuilder(c.nIn)
  const outs: number[][] = []
  const sig = (w: Wire): number => {
    if (w.kind === 'const') return w.v
    if (w.kind === 'in') return b.input(w.i)
    const o = outs[w.b]?.[w.o]
    if (o === undefined) throw new Error(`block ${w.b + 1} output ${w.o} is not available here`)
    return o
  }
  for (const blk of c.blocks) outs.push(b.ref({ cpu, circuitId: blk.circuitId }, blk.ins.map(sig), blk.nOut))
  return b.build(c.outputs.map(sig), { mode: 'direct' })
}

/** Unique circuit ids a composition references. */
export const usedIds = (c: Composition): bigint[] => [...new Set(c.blocks.map((b) => b.circuitId.toString()))].map((s) => BigInt(s))

// ------------------------------------------------------------------ embed

export const WIDGET_SRC = 'https://cerebr.xyz/embed/cerebr-widget.js'
export type WidgetTheme = 'dark' | 'light'

/** Normalises a bit string ("1 1 0", "110", "1,1,0") to "110"; undefined if it has non-bits. */
export function cleanBits(s: string): string | undefined {
  const t = s.replace(/[\s,]/g, '')
  return /^[01]*$/.test(t) ? t : undefined
}

export type WidgetOptions = { circuit: string; inputs: string; theme: WidgetTheme; rpc?: string }

/** The one-line embed (data-rpc only when pointing at another RPC, e.g. a local fork). */
export function widgetSnippet(o: WidgetOptions, src = WIDGET_SRC): string {
  const rpc = o.rpc ? ` data-rpc="${o.rpc}"` : ''
  return `<script src="${src}" data-circuit="${o.circuit}" data-inputs="${o.inputs}" data-theme="${o.theme}"${rpc}></script>`
}

/** URL of the widget script shipped with this app (app/public/embed/cerebr-widget.js). */
export const localWidgetSrc = (base: string, origin: string) => new URL(`${base.replace(/\/?$/, '/')}embed/cerebr-widget.js`, origin).href

/** A self-contained preview page (iframe srcdoc) that runs the local copy of the widget. */
export function widgetPreviewDoc(o: WidgetOptions, src: string): string {
  const bg = o.theme === 'light' ? '#f5f4ef' : '#0a0b0d'
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:12px;background:${bg}}</style></head><body>${widgetSnippet(o, src)}</body></html>`
}

/** The demo page shipped with the widget. */
export const widgetDemoUrl = (base: string) => `${base.replace(/\/?$/, '/')}embed/demo.html`

export const LOCAL_RPC = 'http://127.0.0.1:8545'

// ------------------------------------------------------------------ developer reference

/** CLI commands (sdk/src/cli/cerebr.ts). The key is the i18n suffix of the description. */
export const CLI_COMMANDS: readonly { key: 'compile' | 'ask' | 'quote' | 'tapeout' | 'bnn'; cmd: string }[] = [
  { key: 'compile', cmd: 'node sdk/src/cli/cerebr.ts compile risk-scorer --verify' },
  { key: 'ask', cmd: 'node sdk/src/cli/cerebr.ts ask 8 11001' },
  { key: 'quote', cmd: 'node sdk/src/cli/cerebr.ts quote guard-policy-ref --okb-usd 50' },
  { key: 'tapeout', cmd: 'node sdk/src/cli/cerebr.ts tapeout spam-neuron' },
  { key: 'bnn', cmd: 'node sdk/src/cli/cerebr.ts bnn sdk/tools/example-bnn.json --verify' },
]

export const CLI_HELP = 'node sdk/src/cli/cerebr.ts --help'
export const BNN_EXPORT = 'python3 sdk/tools/export_bnn.py --demo model.json'

export const BOT_COMMANDS: readonly { key: 'ask' | 'risk' | 'spam' | 'train' | 'help'; cmd: string }[] = [
  { key: 'ask', cmd: '/ask 8 1 1 0 0 1' },
  { key: 'risk', cmd: '/risk 0x…token' },
  { key: 'spam', cmd: '/spam <text>' },
  { key: 'train', cmd: '/train 00:0 01:0 10:0 11:1' },
  { key: 'help', cmd: '/help' },
]

export const BOT_RUN = 'cd services && TELEGRAM_BOT_TOKEN=… RPC_URL=http://127.0.0.1:8545 npm run bot'
export const API_RUN = 'cd services && RPC_URL=http://127.0.0.1:8545 SUBSCRIPTIONS_ADDRESS=0x… SIGNAL_PLAN_ID=0 AUTH_SECRET=$(openssl rand -hex 32) npm run api'
/** Default API port (services/src/api/main.ts). */
export const API_BASE = 'http://127.0.0.1:8790'

export const API_ENDPOINTS: readonly { key: 'health' | 'ask' | 'x402' | 'model' | 'signal' | 'webhooks'; method: 'GET' | 'POST'; path: string }[] = [
  { key: 'health', method: 'GET', path: '/v1/health' },
  { key: 'ask', method: 'GET', path: '/v1/ask/:circuitId?bits=11001' },
  { key: 'x402', method: 'GET', path: '/v1/x402/ask/:circuitId?bits=11001' },
  { key: 'model', method: 'GET', path: '/v1/models/:circuitId' },
  { key: 'signal', method: 'GET', path: '/v1/signal' },
  { key: 'webhooks', method: 'POST', path: '/v1/webhooks' },
]

/** Wallet sign-in for /v1/signal and /v1/webhooks (services/src/api/auth.ts): a single-use nonce, then a bearer token. */
export const SIGNIN_STEPS: readonly string[] = [
  'GET /v1/auth/nonce?address=<your address>',
  'personal_sign the returned message (valid 5 minutes, single use)',
  'POST /v1/auth {"message","signature"} -> token',
  'Authorization: Bearer <token> (valid 1 hour)',
]

/** A tiny cerebr-bnn/1 model (XOR as two hidden neurons and an AND), for "Load example". */
export const EXAMPLE_BNN = {
  format: 'cerebr-bnn/1',
  name: 'xor-bnn',
  inputs: 2,
  layers: [
    { weights: [[1, 1], [-1, -1]], thresholds: [1, -1] },
    { weights: [[1, 1]], thresholds: [2] },
  ],
} as const

/** Bit string ("10110", first character = pin 0) to bits; trailing pins default to 0. */
export function bitsFromString(s: string, n: number): number[] {
  return Array.from({ length: n }, (_, i) => (s[i] === '1' ? 1 : 0))
}

export const bitsToString = (bits: ArrayLike<number>) => Array.from(bits, (b) => (b ? '1' : '0')).join('')

export async function copyText(s: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(s)
    return true
  } catch {
    return false
  }
}
