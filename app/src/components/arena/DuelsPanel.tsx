import { useEffect, useMemo, useRef, useState } from 'react'
import { BaseError, ContractFunctionRevertedError, type Address, type Hex, type PublicClient } from 'viem'
import { ELO_START, duelInputs, eloUpdate, isArenaShaped, playDuel, randomEval, type DuelEval, type DuelMove, type DuelOutcome } from '@cerebr/sdk/neuro'
import { circuitsAbi, packBits, unpackBits } from '@cerebr/sdk/tapeout'
import { useCircuits, useNet } from '../../hooks/useCpu.ts'
import { href } from '../../hooks/useRoute.ts'
import { Board } from './Board.tsx'
import { BOT, EMPTY, HUMAN, winLine } from '../../lib/arena.ts'
import { errorMessage } from '../../lib/errors.ts'
import { useI18n, type Key } from '../../i18n/index.tsx'

/**
 * #arena/duels: arena-shaped circuits (18 inputs, 9 outputs, no latches) play each other at tic-tac-toe.
 * Every onchain move is a read-only eth_call of eval() on the circuits contract (cached per input: the
 * circuits are pure functions), run in this browser with playDuel from the SDK. Nothing is sent onchain.
 * Ratings are Elo, kept in localStorage and recomputable from a deterministic round robin.
 */

/** A duel player: an onchain circuit, or a built-in baseline that runs locally. */
type Player = { id: string; circuitId?: bigint; local?: 'order' | 'random'; name: string }
/** One game: `a` played side A (cross), `b` side B (ring); `first` moved first. */
type Game = { a: string; b: string; first: 'A' | 'B'; moves: DuelMove[]; result: DuelOutcome }
type Rating = { elo: number; w: number; d: number; l: number }
type Board9 = number[]

/** Round robins stop at this many players (each pair plays two games, one per colour). */
const RR_CAP = 8
/** Animation step. */
const STEP_MS = 520
/** Centre, corners, edges (sdk/src/neuro/arena.ts ARENA_ORDER), used by the local baseline. */
const ORDER = [4, 0, 2, 6, 8, 1, 3, 5, 7]

const STORE = 'cerebr.arena.duels.v1'
type Stored = { ratings: Record<string, Rating>; rr?: number }
function loadStore(): Stored {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Stored
    return { ratings: v.ratings ?? {}, rr: v.rr }
  } catch {
    return { ratings: {} }
  }
}
function saveStore(s: Stored) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s))
  } catch {
    /* storage blocked: this session only */
  }
}

// ------------------------------------------------------------------ evaluators

/** The ARENA_ORDER heuristic: the first empty cell, centre, then corners, then edges. */
const orderEval: DuelEval = (input) => {
  const c = ORDER.find((i) => !((input >> (2 * i)) & 3))
  return c === undefined ? 0 : 1 << c
}

/** 18 bits -> the 3-byte eval input (pin 0 in the lowest bit). */
const toInput = (bits: number): Hex => packBits(Array.from({ length: 18 }, (_, i) => (bits >> i) & 1))
/** The eval output bytes -> 9 bits as a number (bit i = play cell i). */
const fromOutput = (out: Hex): number => unpackBits(out, 9).reduce<number>((v, b, i) => v | (b ? 1 << i : 0), 0)

const isRevert = (e: unknown) => e instanceof BaseError && !!e.walk((x) => x instanceof ContractFunctionRevertedError)

/**
 * eval() as a read-only eth_call, cached per (circuit, input). A revert is the circuit's own failure (playDuel
 * plays the CallFailed fallback, as the arena does); any other error (network, RPC) is kept in `fatal` so the
 * duel is abandoned instead of being scored on fallbacks.
 */
function onchainEval(pc: PublicClient, circuits: Address, id: bigint, cache: Map<string, Promise<number>>, fatal: { e?: unknown }): DuelEval {
  return (input) => {
    const k = `${id}:${input}`
    let p = cache.get(k)
    if (!p) {
      p = (pc.readContract({ address: circuits, abi: circuitsAbi, functionName: 'eval', args: [id, toInput(input)] }) as Promise<Hex>).then(fromOutput)
      cache.set(k, p)
      p.catch((e) => {
        if (!isRevert(e)) {
          cache.delete(k)
          fatal.e ??= e
        }
      })
    }
    return p
  }
}

/** Board after the first `n` moves (A = cross, B = ring). */
function boardAt(moves: DuelMove[], n: number): Board9 {
  const b: Board9 = Array(9).fill(EMPTY)
  for (const m of moves.slice(0, n)) b[m.cell] = m.player === 'A' ? HUMAN : BOT
  return b
}

/** The 18-bit input the mover of move `i` saw (own pieces on the even bits), as duelInputs builds it. */
function inputOf(moves: DuelMove[], i: number): number {
  const b = Array<number>(9).fill(0)
  for (const m of moves.slice(0, i)) b[m.cell] = m.player === 'A' ? 1 : 2
  return duelInputs(b, moves[i].player)
}

function elo(r: Record<string, Rating>, g: Game) {
  const ra = r[g.a] ?? { elo: ELO_START, w: 0, d: 0, l: 0 }
  const rb = r[g.b] ?? { elo: ELO_START, w: 0, d: 0, l: 0 }
  const score = g.result === 'A' ? 1 : g.result === 'draw' ? 0.5 : 0
  const { ra: na, rb: nb } = eloUpdate(ra.elo, rb.elo, score)
  r[g.a] = { elo: na, w: ra.w + (score === 1 ? 1 : 0), d: ra.d + (score === 0.5 ? 1 : 0), l: ra.l + (score === 0 ? 1 : 0) }
  r[g.b] = { elo: nb, w: rb.w + (score === 0 ? 1 : 0), d: rb.d + (score === 0.5 ? 1 : 0), l: rb.l + (score === 1 ? 1 : 0) }
}

// ------------------------------------------------------------------ component

export function DuelsPanel() {
  const { t } = useI18n()
  const { pc, cfg } = useNet()
  const { circuits, isLoading, error } = useCircuits()
  const cache = useRef(new Map<string, Promise<number>>())

  const shaped = useMemo(() => (circuits ?? []).filter((c) => c.nState === 0 && isArenaShaped(c.nIn, c.nOut)), [circuits])
  const players: Player[] = useMemo(
    () => [
      ...shaped.map((c) => ({ id: `c:${c.id}`, circuitId: c.id, name: `#${c.id} ${c.label.name}` })),
      { id: 'local:order', local: 'order' as const, name: t('arena.duels.baseOrder') },
      { id: 'local:random', local: 'random' as const, name: t('arena.duels.baseRandom') },
    ],
    [shaped, t],
  )
  const byId = (id: string) => players.find((p) => p.id === id)
  const nameOf = (id: string) => byId(id)?.name ?? id

  const [a, setA] = useState<string>('')
  const [b, setB] = useState<string>('')
  // Defaults once the circuit list is in (before that only the local baselines exist): the first onchain player
  // against the order heuristic, never the same player twice.
  useEffect(() => {
    if (isLoading) return
    const first = a || players[0]?.id || ''
    if (!a && first) setA(first)
    if (!b) {
      const other = players.find((p) => p.local === 'order' && p.id !== first) ?? players.find((p) => p.id !== first)
      if (other) setB(other.id)
    }
  }, [players, a, b, isLoading])

  const [store, setStore] = useState<Stored>(loadStore)
  const [games, setGames] = useState<Game[]>([])
  const [shown, setShown] = useState<number | undefined>()
  const [step, setStep] = useState(0)
  const [running, setRunning] = useState<{ done: number; total: number } | undefined>()
  const [err, setErr] = useState<string | undefined>()

  const evalFor = (p: Player, seed: number, fatal: { e?: unknown }): DuelEval =>
    p.local === 'order' ? orderEval : p.local === 'random' ? randomEval(seed) : onchainEval(pc!, cfg!.circuits, p.circuitId!, cache.current, fatal)

  /** Two games, one per colour (A moves first, then B moves first), with playDuel from the SDK. */
  async function match(pa: Player, pb: Player, seed: number): Promise<Game[]> {
    const fatal: { e?: unknown } = {}
    const r = await playDuel(evalFor(pa, seed, fatal), evalFor(pb, seed + 7919, fatal))
    if (fatal.e) throw fatal.e
    return r.games.map((g) => ({ a: pa.id, b: pb.id, first: g.first, moves: g.moves, result: g.result }))
  }

  async function runPair() {
    const pa = byId(a)
    const pb = byId(b)
    if (!pa || !pb || pa.id === pb.id || running) return
    setErr(undefined)
    setRunning({ done: 0, total: 2 })
    try {
      const gs = await match(pa, pb, games.length)
      const ratings = { ...store.ratings }
      for (const g of gs) elo(ratings, g)
      const next = { ...store, ratings }
      setStore(next)
      saveStore(next)
      setGames((old) => {
        const all = [...old, ...gs]
        setShown(all.length - 2)
        return all
      })
      setStep(0)
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setRunning(undefined)
    }
  }

  async function roundRobin() {
    if (running) return
    const list = players.slice(0, RR_CAP)
    const pairs: [Player, Player][] = []
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) pairs.push([list[i], list[j]])
    setErr(undefined)
    setRunning({ done: 0, total: pairs.length * 2 })
    try {
      const all: Game[] = []
      // Deterministic: fixed pair order, fixed seeds, ratings from a clean start.
      for (const [k, [pa, pb]] of pairs.entries()) {
        all.push(...(await match(pa, pb, 1000 + 2 * k)))
        setRunning({ done: all.length, total: pairs.length * 2 })
      }
      const ratings: Record<string, Rating> = {}
      for (const g of all) elo(ratings, g)
      const next = { ratings, rr: Date.now() }
      setStore(next)
      saveStore(next)
      setGames(all)
      setShown(all.length ? all.length - 1 : undefined)
      setStep(0)
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setRunning(undefined)
    }
  }

  function reset() {
    const next = { ratings: {} }
    setStore(next)
    saveStore(next)
    setGames([])
    setShown(undefined)
  }

  // Animate the shown game move by move.
  const game = shown !== undefined ? games[shown] : undefined
  useEffect(() => {
    if (!game || step >= game.moves.length) return
    const id = setTimeout(() => setStep((s) => s + 1), STEP_MS)
    return () => clearTimeout(id)
  }, [game, step])

  const cells = game ? boardAt(game.moves, step) : Array<number>(9).fill(EMPTY)
  const line = winLine(cells)?.line
  const last = game && step > 0 ? game.moves[step - 1].cell : undefined
  const board = useMemo(
    () =>
      Object.entries(store.ratings)
        .map(([id, r]) => ({ id, ...r }))
        .sort((x, y) => y.elo - x.elo),
    [store],
  )

  const onlyBot = shaped.length <= 1

  return (
    <>
      <section className="grid-2 arena-duels-grid">
        <div className="card arena-duel-setup">
          <div className="card-head">
            <h2>{t('arena.duels.setup')}</h2>
            <span className="pill">{t('arena.duels.shaped', { n: shaped.length })}</span>
          </div>
          {error ? (
            <p className="error small">{errorMessage(error)}</p>
          ) : isLoading ? (
            <div className="skeleton" style={{ height: 80 }} />
          ) : (
            <>
              {onlyBot && <p className="banner info small">{t('arena.duels.onlyBot')}</p>}
              <div className="arena-duel-pick">
                <label className="small">
                  <span>
                    <i className="arena-key human" /> {t('arena.duels.playerA')}
                  </span>
                  <select className="select" value={a} onChange={(e) => setA(e.target.value)}>
                    {players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.local ? ` (${t('arena.duels.local')})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="small">
                  <span>
                    <i className="arena-key bot" /> {t('arena.duels.playerB')}
                  </span>
                  <select className="select" value={b} onChange={(e) => setB(e.target.value)}>
                    {players.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.local ? ` (${t('arena.duels.local')})` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="btn-row">
                <button className="btn primary" disabled={!!running || !a || !b || a === b || !pc || !cfg} onClick={() => void runPair()}>
                  {t('arena.duels.play')}
                </button>
                <button className="btn" disabled={!!running || players.length < 2 || !pc || !cfg} onClick={() => void roundRobin()}>
                  {t('arena.duels.rr', { n: Math.min(players.length, RR_CAP) })}
                </button>
              </div>
              {a && b && a === b && <p className="tiny muted">{t('arena.duels.same')}</p>}
              {running && (
                <p className="small" aria-live="polite">
                  {t('arena.duels.running', { done: running.done, total: running.total })}
                </p>
              )}
              {err && <p className="error small">{err}</p>}
              <p className="tiny muted">{t('arena.duels.note')}</p>
            </>
          )}
        </div>

        <div className="card arena-duel-stage">
          <div className="card-head">
            <h2>{game ? t('arena.duels.gameN', { n: (shown ?? 0) + 1 }) : t('arena.board')}</h2>
            {game && step >= game.moves.length && (
              <span className={`pill arena-status ${game.result === 'draw' ? 's4' : 's2'}`}>
                {game.result === 'draw' ? t('arena.status.draw') : t('arena.duels.wins', { p: nameOf(game.result === 'A' ? game.a : game.b) })}
              </span>
            )}
          </div>
          {game && (
            <p className="small arena-duel-vs">
              <i className="arena-key human" /> {nameOf(game.a)} <span className="muted">{t('arena.duels.vs')}</span> <i className="arena-key bot" /> {nameOf(game.b)}
              <span className="tiny muted"> · {t('arena.duels.first', { p: nameOf(game.first === 'A' ? game.a : game.b) })}</span>
            </p>
          )}
          <div className="arena-stage">
            <Board cells={cells} win={line} hot={last} label={t('arena.boardAria')} />
            <div className="arena-side">
              {game ? (
                <>
                  <ol className="arena-duel-moves small">
                    {game.moves.map((m, i) => (
                      <MoveRow key={i} n={i + 1} m={m} input={inputOf(game.moves, i)} player={byId(m.player === 'A' ? game.a : game.b)} on={i < step} />
                    ))}
                  </ol>
                  <div className="btn-row">
                    <button className="btn small" onClick={() => setStep(0)}>
                      {t('arena.duels.replay')}
                    </button>
                    <button className="btn small" onClick={() => setStep(game.moves.length)}>
                      {t('arena.duels.skip')}
                    </button>
                  </div>
                </>
              ) : (
                <p className="small muted">{t('arena.duels.empty')}</p>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="grid-2 arena-duels-grid">
        <div className="card arena-duel-board">
          <div className="card-head">
            <h2>{t('arena.duels.lbTitle')}</h2>
            {board.length > 0 && (
              <button className="btn small" onClick={reset} disabled={!!running}>
                {t('arena.duels.reset')}
              </button>
            )}
          </div>
          {board.length === 0 ? (
            <div className="empty small">{t('arena.duels.lbEmpty')}</div>
          ) : (
            <div className="arena-table-wrap">
              <table className="arena-table">
                <thead>
                  <tr>
                    <th>{t('arena.duels.lbRank')}</th>
                    <th>{t('arena.duels.lbPlayer')}</th>
                    <th>{t('arena.duels.lbElo')}</th>
                    <th>{t('arena.duels.lbRecord')}</th>
                  </tr>
                </thead>
                <tbody>
                  {board.map((r, i) => (
                    <tr key={r.id}>
                      <td className="mono">{i + 1}</td>
                      <td>
                        {nameOf(r.id)}
                        {r.id.startsWith('local:') && <span className="tiny muted"> ({t('arena.duels.local')})</span>}
                      </td>
                      <td className="mono">{Math.round(r.elo)}</td>
                      <td className="mono">{t('arena.st.record', { w: r.w, d: r.d, l: r.l })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="tiny muted">{store.rr ? t('arena.duels.lbFromRr', { at: new Date(store.rr).toLocaleString() }) : t('arena.duels.lbNote')}</p>
        </div>

        <div className="card arena-duel-log">
          <div className="card-head">
            <h2>{t('arena.duels.logTitle')}</h2>
            {games.length > 0 && <span className="pill">{t('arena.rc.count', { n: games.length })}</span>}
          </div>
          {games.length === 0 ? (
            <div className="empty small">{t('arena.duels.logEmpty')}</div>
          ) : (
            <ul className="arena-bounty-list arena-duel-games">
              {games.map((g, i) => (
                <li key={i} className={i === shown ? 'on' : ''}>
                  <span className="mono">{i + 1}</span>
                  <span className="arena-duel-pair">
                    {nameOf(g.a)} <span className="muted">{t('arena.duels.vs')}</span> {nameOf(g.b)}
                  </span>
                  <span className={`arena-res ${g.result === 'draw' ? 's4' : 's2'}`}>{g.result === 'draw' ? t('arena.status.draw') : t('arena.duels.winnerShort', { side: g.result === 'A' ? t('arena.duels.playerA') : t('arena.duels.playerB') })}</span>
                  <button
                    className="btn small"
                    onClick={() => {
                      setShown(i)
                      setStep(0)
                    }}
                  >
                    {t('arena.duels.watch')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  )
}

/** One move: who played which cell, a fallback if the answer was illegal, and its replayable eval input. */
function MoveRow({ n, m, input: bits, player, on }: { n: number; m: DuelMove; input: number; player?: Player; on: boolean }) {
  const { t } = useI18n()
  const { pc, cfg } = useNet()
  const [check, setCheck] = useState<'busy' | 'ok' | 'bad' | undefined>()
  const input = toInput(bits)
  async function replay() {
    if (!pc || !cfg || player?.circuitId === undefined) return
    setCheck('busy')
    try {
      const out = (await pc.readContract({ address: cfg.circuits, abi: circuitsAbi, functionName: 'eval', args: [player.circuitId, input] })) as Hex
      setCheck(m.output !== undefined && fromOutput(out) === m.output ? 'ok' : 'bad')
    } catch {
      setCheck('bad')
    }
  }
  return (
    <li className={`arena-duel-move ${on ? 'on' : ''}`}>
      <span>
        <i className={`arena-key ${m.player === 'A' ? 'human' : 'bot'}`} /> {t('arena.duels.move', { n, c: m.cell })}
        {m.fallback ? <span className="tiny arena-duel-fb"> {t(`arena.fb.${m.fallback}` as Key)}</span> : null}
      </span>
      <span className="arena-duel-replay">
        <code className="tiny" title={t('arena.duels.inputTitle')}>
          {input}
        </code>
        {player?.circuitId !== undefined ? (
          <>
            <button className="chip" onClick={() => void replay()} disabled={check === 'busy'}>
              {check === 'busy' ? t('arena.rc.replaying') : t('arena.rc.replay')}
            </button>
            {check === 'ok' && <span className="tiny arena-duel-ok">{t('arena.rc.match')}</span>}
            {check === 'bad' && <span className="tiny error">{t('arena.rc.mismatch')}</span>}
            <a className="tiny" href={href('playground', player.circuitId)}>
              #{player.circuitId.toString()}
            </a>
          </>
        ) : (
          <span className="tiny muted">{t('arena.duels.local')}</span>
        )}
      </span>
    </li>
  )
}
