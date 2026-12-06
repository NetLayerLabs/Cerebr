import { useCallback, useMemo, useState } from 'react'
import { useConnection, useGasPrice } from 'wagmi'
import { formatUnits, type Address } from 'viem'
import { encodeHex, fromHex, prepare, type Program } from '@cerebr/sdk'
import { POLICY_EXAMPLES, XLAYER_POLICY_REFS, parsePolicy, policyCircuitFor, type PolicyCircuit, type PolicyRefTargets, type PolicySpec } from '@cerebr/sdk/neuro'
import { scanNetlist, tapeoutGas } from '@cerebr/sdk/tapeout'
import { useCircuits, useCpu, useNet, type CircuitRow } from '../../hooks/useCpu.ts'
import { useTx } from '../../hooks/useTx.ts'
import { useI18n, type Params } from '../../i18n/index.tsx'
import { en as policyEn } from '../../i18n/ns/policy.en.ts'
import { zh as policyZh } from '../../i18n/ns/policy.zh.ts'
import { compileDesign, findTapedOut, tapedOutId, tapeoutTx, type CircuitLabel, type Design } from '../../lib/cerebr.ts'
import { toolHref } from '../../lib/tools.ts'
import { fmt } from '../../lib/format.ts'
import { USDT_DECIMALS } from '../../lib/guard.ts'
import { Row } from '../ui.tsx'
import { TruthTable } from '../TruthTable.tsx'
import { TapeoutFlow } from '../TapeoutFlow.tsx'
import { Code, ToolCard } from './common.tsx'
import './policy.css'

// ---------------------------------------------------------------- i18n

export type PolicyKey = keyof typeof policyEn
const fill = (s: string, p?: Params) => (p ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in p ? String(p[k]) : m)) : s)

/**
 * t() for the 'policy' namespace. Reads the namespace files directly, so the page (and the guard
 * panel's draft note) render whether or not dict.ts has registered the namespace yet.
 */
export function usePolicyI18n() {
  const { lang } = useI18n()
  const t = useCallback((k: PolicyKey, p?: Params) => fill((lang === 'zh' ? policyZh[k] : undefined) ?? policyEn[k], p), [lang])
  return { t, lang }
}

// ---------------------------------------------------------------- draft hand-off to #tools/guard

/** sessionStorage key read once by GuardPanel's create form. */
export const POLICY_DRAFT_KEY = 'cerebr.policyDraft'

/** What PolicyTool hands to the guard form: USDT amounts as decimal strings, the policy circuit id. */
export type PolicyDraft = { v: 1; text: string; perTx: string; daily: string; policy?: string; allowlistOnly: boolean }

const DECIMAL = /^\d{1,40}(\.\d{1,6})?$/

export function writePolicyDraft(d: PolicyDraft) {
  try {
    sessionStorage.setItem(POLICY_DRAFT_KEY, JSON.stringify(d))
  } catch {
    // storage blocked (private mode): the guard form simply opens with its defaults
  }
}

/** The pending draft, validated, or undefined. Does not clear it (call clearPolicyDraft once applied). */
export function readPolicyDraft(): PolicyDraft | undefined {
  try {
    const raw = sessionStorage.getItem(POLICY_DRAFT_KEY)
    if (!raw) return undefined
    const d = JSON.parse(raw) as Partial<PolicyDraft> | null
    if (!d || d.v !== 1 || typeof d.text !== 'string' || typeof d.perTx !== 'string' || typeof d.daily !== 'string') return undefined
    if (!DECIMAL.test(d.perTx) || !DECIMAL.test(d.daily)) return undefined
    const policy = typeof d.policy === 'string' && /^\d{1,9}$/.test(d.policy) ? d.policy : undefined
    return { v: 1, text: d.text.slice(0, 200), perTx: d.perTx, daily: d.daily, policy, allowlistOnly: !!d.allowlistOnly }
  } catch {
    return undefined
  }
}

export function clearPolicyDraft() {
  try {
    sessionStorage.removeItem(POLICY_DRAFT_KEY)
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------- policy -> wallet

/** A cap the guard form treats as "no limit": 1,000,000,000 USDT (well inside GuardedWallet's uint128 caps). */
const NO_LIMIT = 1_000_000_000n * 10n ** BigInt(USDT_DECIMALS)

/**
 * Caps for the guard form (raw USDT units). A check the policy does not use is ignored by its circuit,
 * so its cap never decides; it is still set to a non-binding value so the same caps also work with the
 * plain 3-input AND policy (an unused per-tx cap takes the daily cap, which already bounds every spend).
 */
export function draftCaps(spec: PolicySpec): { perTx: bigint; daily: bigint } {
  return { perTx: spec.perTxCap ?? spec.dailyCap ?? NO_LIMIT, daily: spec.dailyCap ?? NO_LIMIT }
}

/**
 * With draftCaps, every all-checks policy that includes the allowlist behaves exactly like the plain
 * 3-input AND (unused bits are always 1), so the configured guard policy circuit can be reused as is.
 */
export const matchesAnd3 = (c: PolicyCircuit) => c.op === 'and' && c.usedBits.includes(0)

const LABEL: CircuitLabel = { name: 'Plain-words Policy', inputs: ['allowlisted', 'underPerTx', 'underDaily'], outputs: ['y'] }
const PIN_NAMES = ['x0', 'x1', 'x2']
const usdtInput = (v: bigint) => formatUnits(v, USDT_DECIMALS)

function formula(c: PolicyCircuit): string {
  return `y = ${c.usedBits.length ? c.usedBits.map((i) => PIN_NAMES[i]).join(c.op === 'and' ? ' ∧ ' : ' ∨ ') : '1'}`
}

// ---------------------------------------------------------------- component

/**
 * Plain-words policy (#tools/policy): type a wallet rule, get the guardrail circuit, its gate cost
 * and truth table, then tape it out (REF-only: a chain of the taped-out AND or OR neurons, no
 * transistors) or hand it to the wallet guardrail form. Template parser (sdk parsePolicy), no LLM.
 */
export function PolicyTool() {
  const { t, lang } = usePolicyI18n()
  const { cfg, contracts } = useNet()
  const [text, setText] = useState<string>(POLICY_EXAMPLES[0] ?? '')
  const parsed = useMemo(() => (text.trim() ? parsePolicy(text, { lang }) : undefined), [text, lang])
  const spec = parsed?.ok ? parsed.policy : undefined
  const circuit = useMemo(() => (spec ? policyCircuitFor(spec) : undefined), [spec])

  return (
    <div className="policy">
      <ToolCard title={t('policy.input')}>
        <p className="small muted policy-lede">{t('policy.lede')}</p>
        <textarea
          className="input tools-textarea policy-text"
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 400))}
          aria-label={t('policy.input')}
          placeholder={t('policy.placeholder')}
          spellCheck={false}
          rows={2}
        />
        <div className="tools-inline policy-chips">
          <span className="tiny muted">{t('policy.examples')}</span>
          {POLICY_EXAMPLES.map((ex) => (
            <button key={ex} type="button" className={`chip ${ex === text ? 'on' : ''}`} onClick={() => setText(ex)}>
              {ex}
            </button>
          ))}
          {text && (
            <button type="button" className="chip" onClick={() => setText('')}>
              {t('policy.clear')}
            </button>
          )}
        </div>
      </ToolCard>

      {!parsed ? (
        <div className="card tools-empty small muted">{t('policy.empty')}</div>
      ) : !parsed.ok ? (
        <section className="card policy-err">
          <p className="small error">{t('policy.err.title')}</p>
          <p className="small">{parsed.error}</p>
          {parsed.suggestions.length > 0 && (
            <>
              <div className="tools-sub">{t('policy.err.try')}</div>
              <div className="tools-inline policy-chips">
                {parsed.suggestions.map((s) => (
                  <button key={s} type="button" className="chip" onClick={() => setText(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </>
          )}
        </section>
      ) : (
        <>
          <section className="grid-2 tools-split">
            <ToolCard title={t('policy.read')}>
              <ul className="tools-notes small policy-lines">
                {parsed.explanation.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            </ToolCard>
            <BitsCard circuit={circuit!} />
          </section>
          {!cfg ? (
            <div className="card tools-empty small muted">{t('policy.noCpu')}</div>
          ) : (
            <CircuitCards
              key={`${circuit!.id}:${parsed.weakensAllowlist}`}
              circuit={circuit!}
              spec={parsed.policy}
              text={text}
              cpuAddr={cfg.circuits}
              configured={contracts?.guardPolicy}
              weakensAllowlist={parsed.weakensAllowlist}
            />
          )}
        </>
      )}
    </div>
  )
}

function BitsCard({ circuit }: { circuit: PolicyCircuit }) {
  const { t } = usePolicyI18n()
  const keys = ['policy.bit.0', 'policy.bit.1', 'policy.bit.2'] as const
  return (
    <ToolCard title={t('policy.bits.title')} aside={<span className="pill mono">{formula(circuit)}</span>}>
      <p className="tiny muted">{t('policy.bits.lede')}</p>
      <ul className="tools-pins">
        {keys.map((k, i) => {
          const used = circuit.usedBits.includes(i)
          return (
            <li key={k} className={`tools-pin policy-bit ${used ? 'used' : 'ignored'}`}>
              <span className="mono policy-pin">{PIN_NAMES[i]}</span>
              <span className="tools-pin-text small">{t(k)}</span>
              <span className={`pill ${used ? 'on' : ''}`}>{used ? t('policy.bit.checked') : t('policy.bit.ignored')}</span>
            </li>
          )
        })}
      </ul>
    </ToolCard>
  )
}

function CircuitCards({
  circuit,
  spec,
  text,
  cpuAddr,
  configured,
  weakensAllowlist,
}: {
  circuit: PolicyCircuit
  spec: PolicySpec
  text: string
  cpuAddr: Address
  configured?: bigint
  weakensAllowlist: boolean
}) {
  const { t } = usePolicyI18n()
  // An OR that lets non-allowlisted recipients through needs an explicit yes before tape-out or wallet creation.
  const [accepted, setAccepted] = useState(false)
  const blocked = weakensAllowlist && !accepted
  const { chainId } = useNet()
  const { cpu } = useCpu()
  const { circuits, index, isLoading } = useCircuits()
  const { isConnected } = useConnection()
  const { data: gasPrice } = useGasPrice({ chainId })
  const { send, busy } = useTx()
  const [made, setMade] = useState<bigint>()

  // REF targets: the catalog AND / OR neurons on this CPU (#1 / #2 on X Layer). On the X Layer
  // processor itself (mainnet or a fork) the known ids are used while the circuit list loads.
  const targets: PolicyRefTargets | undefined = useMemo(() => {
    const find = (id: string) => (circuits ?? []).find((c: CircuitRow) => c.label.catalogId === id && c.nIn === 2 && c.nOut === 1 && c.nState === 0)?.id
    const xlayer = cpuAddr.toLowerCase() === XLAYER_POLICY_REFS.and.cpu.toLowerCase()
    const and = find('and-neuron') ?? (xlayer ? XLAYER_POLICY_REFS.and.circuitId : undefined)
    const or = find('or-neuron') ?? (xlayer ? XLAYER_POLICY_REFS.or.circuitId : undefined)
    if (and === undefined || or === undefined) return undefined
    return { and: { cpu: cpuAddr, circuitId: BigInt(and) }, or: { cpu: cpuAddr, circuitId: BigInt(or) } }
  }, [circuits, cpuAddr])

  // REF-only build (0 NAND), when its gate circuit exists here.
  const ref = useMemo(() => {
    if (!targets || !circuit.refVariant) return undefined
    const n = circuit.netlistFor(targets)
    if (!n.refOnly) return undefined
    const gate = circuit.op === 'and' ? targets.and.circuitId : targets.or.circuitId
    return { ...n, stats: scanNetlist(n.hex, 3, 1), gate }
  }, [targets, circuit])

  // Plain NAND fallback through the Studio's tape-out flow: the same function as one threshold neuron.
  const design: Design = useMemo(
    () => ({ kind: 'neuron', weights: [0, 1, 2].map((i) => (circuit.usedBits.includes(i) ? 1 : 0)), theta: circuit.op === 'and' ? circuit.usedBits.length : 1 }),
    [circuit],
  )
  const plain = useMemo(() => compileDesign(design, { mode: 'direct', cpu: cpuAddr, index }), [design, cpuAddr, index])

  // Truth table: the SDK's plain build, checked row by row against the policy's own reference.
  const program: Program = useMemo(() => prepare(fromHex(encodeHex(circuit.build({ mode: 'direct' }))), 3, 1), [circuit])

  const refExisting = ref && index ? findTapedOut(index, ref.netlist, ref.hex) : undefined
  const sdkPlain = useMemo(() => circuit.netlistFor(null), [circuit])
  const plainExisting = index ? (findTapedOut(index, sdkPlain.netlist, sdkPlain.hex) ?? plain.existing) : undefined
  const reuse = matchesAnd3(circuit) ? configured : undefined
  const existing = made ?? refExisting ?? plainExisting ?? reuse
  const viaConfig = existing !== undefined && made === undefined && refExisting === undefined && plainExisting === undefined

  const fee = cpu?.fees.tapeoutFee
  const gas = ref ? tapeoutGas(ref.stats) : undefined
  const gasCost = gas !== undefined && gasPrice !== undefined ? gas * gasPrice : undefined
  const caps = draftCaps(spec)

  async function tapeRef() {
    if (!ref || fee === undefined || blocked) return
    const r = await send(t('policy.act.txLabel'), tapeoutTx(cpuAddr, ref.hex, 3, 1, fee))
    if (r) setMade(tapedOutId(r, cpuAddr))
  }

  function toGuard() {
    if (blocked) return
    writePolicyDraft({ v: 1, text: text.trim(), perTx: usdtInput(caps.perTx), daily: usdtInput(caps.daily), policy: existing?.toString(), allowlistOnly: spec.allowlistOnly })
    location.hash = toolHref('guard')
  }

  return (
    <>
      <section className="grid-2 tools-split">
        <ToolCard title={t('policy.circuit.title')} aside={ref ? <span className="pill on">{t('policy.circuit.refOnly')}</span> : !isLoading ? <span className="pill">{t('policy.circuit.nand')}</span> : undefined}>
          <dl className="quote">
            {ref && <Row k={t('policy.q.refs')} v={t('policy.q.refsV', { n: ref.stats.refs.length, id: ref.gate.toString() })} />}
            {ref && <Row k={t('policy.q.burn')} v={`${Number(ref.stats.burn.nand)} NAND`} strong />}
            <Row k={t('policy.q.nand')} v={circuit.gates.plain.nand} />
            {ref && <Row k={t('policy.q.fee')} v={fee !== undefined ? `${fmt(fee, 6)} OKB` : '-'} />}
            {ref && <Row k={t('policy.q.gas')} v={gas !== undefined ? `${gas.toLocaleString('en-US')} gas · ${gasCost !== undefined ? `${fmt(gasCost, 4)} OKB` : '-'}` : '-'} />}
            {ref && <Row k={t('policy.q.total')} v={fee !== undefined && gasCost !== undefined ? `${fmt(fee + gasCost, 6)} OKB` : '-'} strong />}
          </dl>
          {isLoading && <p className="tiny muted">{t('policy.q.loading')}</p>}
          {ref && <Code text={ref.hex} wrap />}
        </ToolCard>

        <ToolCard title={t('policy.act.title')}>
          {weakensAllowlist && (
            <div className="policy-weak">
              <p className="small tools-warn">{t('policy.weak.warn')}</p>
              <label className="small policy-weak-check">
                <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /> {t('policy.weak.confirm')}
              </label>
              {!accepted && <p className="tiny muted">{t('policy.weak.needed')}</p>}
            </div>
          )}
          {existing !== undefined ? (
            <p className="small ok">
              {viaConfig ? t('policy.act.configured', { id: existing.toString() }) : made !== undefined ? t('policy.act.made', { id: existing.toString() }) : t('policy.act.existing', { id: existing.toString() })}{' '}
              <a href={`#playground/${existing}`}>{t('policy.act.open')}</a>
            </p>
          ) : ref ? (
            <>
              <p className="tiny muted">{t('policy.act.refNote')}</p>
              <div className="btn-row">
                <button type="button" className="btn primary" disabled={!isConnected || !!busy || fee === undefined || blocked} onClick={() => void tapeRef()}>
                  {busy ? t('policy.act.taping') : t('policy.act.tape')}
                </button>
              </div>
              {!isConnected && <p className="tiny muted">{t('policy.act.connect')}</p>}
            </>
          ) : !isLoading && cpu ? (
            <>
              <p className="tiny tools-warn">{t('policy.act.nandNote')}</p>
              {!blocked && <TapeoutFlow c={plain} cpu={cpu} design={design} mode="direct" label={LABEL} />}
            </>
          ) : (
            <p className="tiny muted">{t('policy.q.loading')}</p>
          )}

          <div className="policy-guard">
            <button type="button" className="btn" onClick={toGuard} disabled={blocked}>
              {t('policy.act.guard')}
            </button>
            <p className="tiny muted">{existing !== undefined ? t('policy.act.guardNote') : t('policy.act.guardNoCircuit')}</p>
            {spec.allowlistOnly && <p className="tiny muted">{t('policy.act.allowlistNote')}</p>}
          </div>
        </ToolCard>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>{t('policy.truth')}</h2>
          <span className="small muted">{t('policy.sim')}</span>
        </div>
        <TruthTable program={program} inputs={PIN_NAMES} outputs={['y']} reference={circuit.reference} />
      </section>
    </>
  )
}
