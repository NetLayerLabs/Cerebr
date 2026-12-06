import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import { BaseError, ContractFunctionRevertedError, parseEventLogs, type Abi, type Address, type Hex, type PublicClient, type TransactionReceipt } from 'viem'
import { cerebrOracleAbi } from '@cerebr/sdk/accelerate'
import { useNet } from '../../hooks/useCpu.ts'
import { useInFlight, useTx, type TxParams } from '../../hooks/useTx.ts'
import { useToasts } from '../../hooks/useToasts.tsx'
import { errorMessage } from '../../lib/errors.ts'
import { accelOf, readWallet } from '../../lib/oracle.ts'
import { translate, useI18n, type Key } from '../../i18n/index.tsx'

/** Models tab sub-pages (hash arg of #models). A circuit id selects a model card page. */
export const SUBPAGES = ['list', 'bounties', 'earnings'] as const
export type SubPage = (typeof SUBPAGES)[number]

/** Hash link inside the Models tab (#models, #models/<arg>). Built here so it does not depend on VIEWS. */
export const mhref = (arg?: string | bigint) => (arg !== undefined ? `#models/${arg}` : '#models')

/** The accelerate contracts on this network (each one optional). */
export function useAccel() {
  const { contracts } = useNet()
  return accelOf(contracts)
}

/** Small pill row under the hero: Models · Bounties · Earnings (not more top-level tabs). */
export function SubNav({ on }: { on: SubPage | 'model' }) {
  const { t } = useI18n()
  const items: [SubPage, string, string][] = [
    ['list', t('models.nav.list'), mhref()],
    ['bounties', t('models.nav.bounties'), mhref('bounties')],
    ['earnings', t('models.nav.earnings'), mhref('earnings')],
  ]
  return (
    <nav className="models-subnav" aria-label={t('models.nav.aria')}>
      {items.map(([id, label, h]) => (
        <a key={id} href={h} className={`btn small ${on === id || (on === 'model' && id === 'list') ? 'on' : ''}`} aria-current={on === id ? 'page' : undefined}>
          {label}
        </a>
      ))}
    </nav>
  )
}

/** Shown in place of a sub-page whose contract has no address on this network. */
export function NotDeployed({ what }: { what: string }) {
  const { t } = useI18n()
  const { chain } = useNet()
  return (
    <div className="card models-nd">
      <h2>{t('models.nd.title')}</h2>
      <p className="muted small">{t('models.nd.body', { what, chain: chain?.name ?? t('models.nd.thisNetwork') })}</p>
    </div>
  )
}

/** The connected wallet's USDT balance and allowance to `spender`, plus oracle credits and earnings. */
export function useUsdtWallet(spender?: Address) {
  const { address } = useConnection()
  const { chainId, pc } = useNet()
  const { oracle, usdt } = useAccel()
  return useQuery({
    queryKey: ['cerebr', 'models', 'wallet', chainId, oracle, usdt, spender, address],
    enabled: !!pc && !!usdt && !!address,
    refetchInterval: 15_000,
    queryFn: () => readWallet(pc!, oracle, usdt!, address!, spender),
  })
}

/** The output bytes of the Asked event in a receipt (the paid ask's answer). */
export function askedOutput(receipt: TransactionReceipt): Hex | undefined {
  const logs = parseEventLogs({ abi: cerebrOracleAbi as Abi, logs: receipt.logs, eventName: 'Asked' }) as unknown as { args: { output?: Hex } }[]
  return logs[0]?.args.output
}

export const sameAddr = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

/** Explorer link for a tx hash, or plain mono text. */
export function TxLink({ hash, label }: { hash: Hex; label?: string }) {
  const { explorerTx } = useNet()
  const h = explorerTx(hash)
  const text = label ?? `${hash.slice(0, 10)}…`
  return h ? (
    <a className="mono" href={h} target="_blank" rel="noreferrer">
      {text}
    </a>
  ) : (
    <span className="mono">{text}</span>
  )
}

/** CerebrOracle / ModelBounty custom errors with a friendly message (models.err.<Name>). */
const MODEL_ERRORS = new Set([
  'ZeroAmount',
  'InsufficientCredits',
  'NothingToClaim',
  'PriceTooHigh',
  'BadShape',
  'BadCases',
  'BadCase',
  'ZeroReward',
  'BadDeadline',
  'UnknownBounty',
  'Closed',
  'NotClosed',
  'NoCommit',
  'CommitTooFresh',
  'BadReveal',
  'ShapeMismatch',
  'WrongAnswer',
  'NotPoster',
  'NotCircuitOwner',
  'PriceAboveMax',
  'AlreadyCommitted',
  'NotEarlier',
  'TooManyGates',
  'BadMaxGates',
  'TooCostly',
  'BadNetlist',
  'ForeignRef',
  'RefAfterCommit',
  'PosterCannotSolve',
  'NoWinner',
  'ChallengeOpen',
])

export function modelsError(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError)
    const name = r instanceof ContractFunctionRevertedError ? r.data?.errorName : undefined
    if (name && MODEL_ERRORS.has(name)) {
      const args = (r as ContractFunctionRevertedError).data?.args ?? []
      return translate(`models.err.${name}` as Key, { a: String(args[0] ?? ''), b: String(args[1] ?? '') })
    }
  }
  return errorMessage(e)
}

/**
 * useTx().send preceded by our own simulation, so CerebrOracle / ModelBounty reverts read as friendly
 * copy. `guard` locks a whole multi-step click (approve, then the call) against double clicks.
 */
export function useModelsTx() {
  const { send, busy } = useTx()
  const { inFlight, guard } = useInFlight()
  const { pc } = useNet()
  const { address } = useConnection()
  const { push } = useToasts()
  const run = async (label: string, params: TxParams, opts?: { refresh?: boolean }) => {
    if (address && pc) {
      try {
        await pc.simulateContract({ ...params, account: address } as Parameters<PublicClient['simulateContract']>[0])
      } catch (e) {
        push({ kind: 'error', title: label, body: modelsError(e) })
        return undefined
      }
    }
    return send(label, params, opts)
  }
  return { run, guard, busy: !!busy || inFlight }
}
