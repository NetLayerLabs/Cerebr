import { useState } from 'react'
import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import type { Address } from 'viem'
import { useNet } from '../../hooks/useCpu.ts'
import { useInFlight, useTx } from '../../hooks/useTx.ts'
import { href } from '../../hooks/useRoute.ts'
import { Row } from '../ui.tsx'
import { STATUS, arenaAbi, findGames, type GameState } from '../../lib/arena.ts'
import { FUNDERS_LOOKBACK, claimTx, fundTx, isEligible, readBountyState, readFunders, shareOnX, withdrawTx } from '../../lib/arenaBounty.ts'
import { approveSteps, exactUsdt, fmtUsdt, parseUsdt, readAllowance, readWallet } from '../../lib/oracle.ts'
import { XLAYER_USDT } from '../../config/contracts.ts'
import { errorMessage } from '../../lib/errors.ts'
import { shortAddr } from '../../lib/format.ts'
import { useI18n, type Key } from '../../i18n/index.tsx'

const fmtDate = (s: bigint) => new Date(Number(s) * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const nowSec = () => BigInt(Math.floor(Date.now() / 1000))
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

/**
 * #arena/bounty: the Beat the Bot prize (ArenaBounty). A USDT pot for the first human win against the arena's
 * 590-gate network, paid by the contract to the game's player. Reads are live; writes go through useTx.
 */
export function BountyPanel() {
  const { t, rich } = useI18n()
  const { contracts, pc, chainId, explorerAddr } = useNet()
  const { address } = useConnection()
  const c = (contracts ?? {}) as { arena?: Address; arenaBot?: bigint; usdt?: Address; arenaBounty?: Address }
  const bounty = c.arenaBounty || undefined
  const arena = c.arena
  const usdt = c.usdt || XLAYER_USDT

  const state = useQuery({
    queryKey: ['cerebr', 'arenaBounty', 'state', chainId, bounty, address],
    enabled: !!pc && !!bounty,
    refetchInterval: 15_000,
    queryFn: () => readBountyState(pc!, bounty!, address),
  })
  const s = state.data
  const expired = !!s && s.expiresAt > 0n && nowSec() >= s.expiresAt

  const share = shareOnX(
    t('arena.bounty.shareText', { pot: s ? fmtUsdt(s.pot) : '?', bot: c.arenaBot ?? 16n }),
    `${window.location.origin}${window.location.pathname}${href('arena', 'bounty')}`,
  )

  return (
    <>
      {s?.closed && s.winner && (
        <div className="arena-over won arena-bounty-winner" role="status">
          <div className="arena-over-h">{t('arena.bounty.wonH')}</div>
          <p className="small">{t('arena.bounty.wonBody', { p: shortAddr(s.winner.player), id: s.winner.gameId, amount: fmtUsdt(s.paid) })}</p>
          <p className="small">
            <a href={href('arena', s.winner.gameId)}>{t('arena.bounty.wonOpen', { id: s.winner.gameId })}</a>
          </p>
        </div>
      )}

      <section className="grid-2 arena-bounty-grid">
        <div className="card arena-pot">
          <div className="card-head">
            <h2>{t('arena.bounty.potTitle')}</h2>
            {bounty && s && (
              <span className={`pill arena-status ${s.closed ? 's2' : expired ? 's3' : 's1'}`}>
                {t(s.closed ? 'arena.bounty.stClosed' : expired ? 'arena.bounty.stExpired' : 'arena.bounty.stOpen')}
              </span>
            )}
          </div>
          {!bounty ? (
            <div className="arena-nd">
              <p className="small">
                <b>{t('arena.nd.title')}</b>
              </p>
              <p className="muted small">{t('arena.nd.body')}</p>
            </div>
          ) : state.error ? (
            <p className="error small">{errorMessage(state.error)}</p>
          ) : (
            <>
              <div className="arena-pot-amount mono" aria-live="polite">
                {s ? fmtUsdt(s.closed ? s.paid : s.pot) : '…'} <span className="arena-pot-unit">USDT</span>
              </div>
              <dl className="quote">
                <Row k={t('arena.bounty.eligible')} v={s ? (s.firstEligible > 0n ? t('arena.bounty.eligibleV', { id: s.firstEligible }) : '-') : '…'} />
                <Row k={t('arena.bounty.expires')} v={s ? (s.expiresAt > 0n ? fmtDate(s.expiresAt) : '-') : '…'} />
                <Row
                  k={t('arena.bounty.contract')}
                  v={
                    explorerAddr(bounty) ? (
                      <a className="mono" href={explorerAddr(bounty)} target="_blank" rel="noreferrer">
                        {shortAddr(bounty)}
                      </a>
                    ) : (
                      <span className="mono">{shortAddr(bounty)}</span>
                    )
                  }
                />
              </dl>
            </>
          )}
          <div className="btn-row arena-pot-actions">
            <a className="btn primary" href={href('arena')}>
              {t('arena.bounty.play')}
            </a>
            <a className="btn" href={share} target="_blank" rel="noreferrer">
              {t('arena.bounty.share')}
            </a>
          </div>
          <p className="tiny muted">{t('arena.bounty.disclose')}</p>
        </div>

        <div className="card arena-rules">
          <div className="card-head">
            <h2>{t('arena.bounty.rulesTitle')}</h2>
          </div>
          <ol className="arena-how-list small">
            <li>{rich('arena.bounty.rule1', { bot: String(c.arenaBot ?? 16n) })}</li>
            <li>{rich('arena.bounty.rule2', { id: s && s.firstEligible > 0n ? s.firstEligible.toString() : '?' })}</li>
            <li>{rich('arena.bounty.rule3')}</li>
            <li>{rich('arena.bounty.rule4')}</li>
            <li>{rich('arena.bounty.rule5')}</li>
          </ol>
        </div>
      </section>

      {bounty && arena && s && (
        <section className="grid-2 arena-bounty-grid">
          <ClaimCard bounty={bounty} arena={arena} firstEligible={s.firstEligible} closed={s.closed} expired={expired} empty={s.pot === 0n} />
          <FundCard bounty={bounty} usdt={usdt} closed={s.closed} expired={expired} mine={s.mine} expiresAt={s.expiresAt} />
        </section>
      )}
    </>
  )
}

/** Claim: the connected wallet's eligible human wins (from the last 200 games), or any game id. */
function ClaimCard(props: { bounty: Address; arena: Address; firstEligible: bigint; closed: boolean; expired: boolean; empty: boolean }) {
  const { bounty, arena, firstEligible, closed, expired, empty } = props
  const { t } = useI18n()
  const { pc, chainId } = useNet()
  const { address } = useConnection()
  const { send, busy } = useTx()
  const { inFlight, guard } = useInFlight()
  const [input, setInput] = useState('')
  const id = /^\d+$/.test(input.trim()) && input.trim() !== '0' ? BigInt(input.trim()) : undefined

  const mine = useQuery({
    queryKey: ['cerebr', 'arenaBounty', 'wins', chainId, arena, address, firstEligible.toString()],
    enabled: !!pc && !!address,
    refetchInterval: 30_000,
    queryFn: async () => (await findGames(pc!, arena, address!)).filter((g) => isEligible(g, firstEligible)),
  })

  const game = useQuery({
    queryKey: ['cerebr', 'arenaBounty', 'game', chainId, arena, id?.toString()],
    enabled: !!pc && id !== undefined,
    queryFn: () => pc!.readContract({ address: arena, abi: arenaAbi, functionName: 'gameState', args: [id!] }) as Promise<GameState>,
  })
  const g = game.data
  const verdict: Key | undefined = !g
    ? undefined
    : g.status === STATUS.None
      ? 'arena.bounty.chkNone'
      : g.status !== STATUS.HumanWon
        ? 'arena.bounty.chkNotWon'
        : firstEligible === 0n || id! < firstEligible
          ? 'arena.bounty.chkTooEarly'
          : 'arena.bounty.chkOk'

  const claim = (gameId: bigint) => guard(() => send(t('arena.bounty.claimTx', { id: gameId }), claimTx(bounty, gameId)))
  const off = closed || expired || empty || !!busy || inFlight

  return (
    <div className="card arena-claim">
      <div className="card-head">
        <h2>{t('arena.bounty.claimTitle')}</h2>
      </div>
      <p className="small muted arena-bounty-lede">{t('arena.bounty.claimLede')}</p>
      {!closed && !expired && <p className="tiny" style={{ color: 'var(--amber)' }}>{t('arena.bounty.claimHurry')}</p>}
      {closed ? (
        <p className="small">{t('arena.bounty.claimClosed')}</p>
      ) : expired ? (
        <p className="small">{t('arena.bounty.claimExpired')}</p>
      ) : !address ? (
        <p className="small muted">{t('arena.st.youConnect')}</p>
      ) : mine.isLoading ? (
        <div className="skeleton" style={{ height: 40 }} />
      ) : mine.data?.length ? (
        <ul className="arena-bounty-list">
          {mine.data.map((r) => (
            <li key={r.id.toString()}>
              <span className="mono">#{r.id.toString()}</span>
              <span className="arena-res s2">{t('arena.status.won')}</span>
              <button className="btn small primary" disabled={off} onClick={() => void claim(r.id)}>
                {t('arena.bounty.claim')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{t('arena.bounty.noWins')}</p>
      )}

      <form
        className="arena-bounty-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (id !== undefined && verdict === 'arena.bounty.chkOk') void claim(id)
        }}
      >
        <label className="small">
          {t('arena.bounty.byId')}
          <input className="input mono" inputMode="numeric" value={input} onChange={(e) => setInput(e.target.value)} placeholder={firstEligible > 0n ? firstEligible.toString() : '1'} spellCheck={false} />
        </label>
        {empty && !closed && <p className="tiny muted">{t('arena.bounty.claimEmpty')}</p>}
        {id !== undefined && (
          <p className="tiny" aria-live="polite">
            {game.isFetching ? '…' : game.error ? errorMessage(game.error) : verdict ? t(verdict, { id, first: firstEligible, p: g ? shortAddr(g.player) : '' }) : ''}
          </p>
        )}
        <button className="btn small primary" type="submit" disabled={off || id === undefined || verdict !== 'arena.bounty.chkOk'}>
          {t('arena.bounty.claimId')}
        </button>
      </form>
    </div>
  )
}

/** Add to the pot (approve when short, then fund), the wallet's own contribution and the withdrawal after expiry. */
function FundCard({ bounty, usdt, closed, expired, mine, expiresAt }: { bounty: Address; usdt: Address; closed: boolean; expired: boolean; mine: bigint; expiresAt: bigint }) {
  const { t } = useI18n()
  const { pc, chainId } = useNet()
  const { address } = useConnection()
  const { send, busy } = useTx()
  const { inFlight, guard } = useInFlight()
  const [amount, setAmount] = useState('')
  const value = parseUsdt(amount)
  const bad = amount.trim() !== '' && (value === undefined || value === 0n)

  const wallet = useQuery({
    queryKey: ['cerebr', 'arenaBounty', 'wallet', chainId, usdt, bounty, address],
    enabled: !!pc && !!address,
    refetchInterval: 15_000,
    queryFn: () => readWallet(pc!, undefined, usdt, address!, bounty),
  })
  const funders = useQuery({
    queryKey: ['cerebr', 'arenaBounty', 'funders', chainId, bounty],
    enabled: !!pc,
    staleTime: 60_000,
    queryFn: () => readFunders(pc!, bounty),
  })

  async function fund() {
    if (!value || !address || !pc) return
    for (const step of approveSteps(usdt, bounty, await readAllowance(pc, usdt, address, bounty), value)) {
      const amt = (step.args as readonly [Address, bigint])[1]
      if (!(await send(t('arena.bounty.approveTx', { amount: exactUsdt(amt) }), step, { refresh: false }))) return
    }
    if (await send(t('arena.bounty.fundTx', { amount: exactUsdt(value) }), fundTx(bounty, value))) {
      setAmount('')
      void funders.refetch()
    }
  }

  const w = wallet.data
  const off = !!busy || inFlight
  return (
    <div className="card arena-fund">
      <div className="card-head">
        <h2>{t('arena.bounty.fundTitle')}</h2>
      </div>
      <p className="small muted arena-bounty-lede">{t('arena.bounty.fundLede')}</p>
      {address && (
        <dl className="quote">
          <Row k={t('arena.bounty.balance')} v={w ? `${fmtUsdt(w.balance)} ${w.symbol}` : '…'} />
          <Row k={t('arena.bounty.yours')} v={`${fmtUsdt(mine)} USDT`} strong />
        </dl>
      )}
      {!closed && !expired && (
        <form
          className="arena-bounty-form"
          onSubmit={(e) => {
            e.preventDefault()
            void guard(fund)
          }}
        >
          <label className="small">
            {t('arena.bounty.amount')}
            <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} placeholder="5.00" spellCheck={false} />
          </label>
          {bad && <span className="tiny error">{t('arena.bounty.badAmount')}</span>}
          <button className="btn small primary" type="submit" disabled={off || !address || !value || (!!w && value > w.balance)}>
            {w && value && w.allowance < value ? t('arena.bounty.approveFund') : t('arena.bounty.fund')}
          </button>
        </form>
      )}
      {!closed && mine > 0n && (
        <div className="arena-bounty-withdraw">
          <p className="tiny muted">{expired ? t('arena.bounty.wdReady') : t('arena.bounty.wdLater', { at: expiresAt > 0n ? fmtDate(expiresAt) : '-' })}</p>
          <button className="btn small" disabled={off || !expired} onClick={() => void guard(() => send(t('arena.bounty.withdrawTx', { amount: exactUsdt(mine) }), withdrawTx(bounty)))}>
            {t('arena.bounty.withdraw', { amount: fmtUsdt(mine) })}
          </button>
        </div>
      )}

      <h3 className="arena-bounty-h3">{t('arena.bounty.funders')}</h3>
      {funders.isLoading ? (
        <div className="skeleton" style={{ height: 40 }} />
      ) : funders.error ? (
        <p className="tiny error">{errorMessage(funders.error)}</p>
      ) : !funders.data?.funders.length ? (
        <p className="tiny muted">{t('arena.bounty.noFunders', { n: FUNDERS_LOOKBACK.toLocaleString('en-US') })}</p>
      ) : (
        <ul className="arena-bounty-list">
          {funders.data.funders.map((f) => (
            <li key={f.funder}>
              <span className="mono">{shortAddr(f.funder)}</span>
              {same(f.funder, address) && <span className="tiny muted">{t('arena.bounty.you')}</span>}
              <span className="mono">{fmtUsdt(f.total)} USDT</span>
            </li>
          ))}
        </ul>
      )}
      <p className="tiny muted">{t('arena.bounty.fundersNote', { n: FUNDERS_LOOKBACK.toLocaleString('en-US') })}</p>
    </div>
  )
}
