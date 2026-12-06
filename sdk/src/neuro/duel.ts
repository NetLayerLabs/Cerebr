// Model duels: two arena-shaped circuits (18 inputs, 9 outputs) play tic-tac-toe against each other,
// with exactly the encoding and fallback rules NeuralArena.sol uses for its bot (see arena.ts):
//   input 2i   = cell i holds a piece of the player TO MOVE       (the arena's "bot" bit)
//   input 2i+1 = cell i holds a piece of the opponent            (the arena's "human" bit)
//   output     = one-hot move, bit i = play cell i
// An answer the arena would not play (the eval throws, zero or several bits, a bit above 8, an occupied
// cell) is replaced by the first empty cell in ARENA_ORDER, and the reason is recorded, as BotFallback does.
// A duel is two games so neither circuit keeps the first-move advantage: A moves first, then B does.

import { ARENA_N_IN, ARENA_N_OUT, ARENA_ORDER, LINES, getArenaCircuit, referencePolicy } from './arena.ts';
import { evalBits, type Program } from './sim.ts';

/** One circuit's move function: 18 packed input bits (bit 2i own piece, bit 2i+1 opponent piece) -> 9 output bits. */
export type DuelEval = (inputs18bits: number) => Promise<number> | number;

export type DuelSide = 'A' | 'B';
export type DuelOutcome = DuelSide | 'draw';
/** Why a move was replaced (names match INeuralArena.Fallback). */
export type DuelFallback = 'CallFailed' | 'NotOneHot' | 'Occupied';

export interface DuelMove {
  player: DuelSide;
  cell: number;
  /** Set when the circuit's own answer could not be played and the ARENA_ORDER fallback was used. */
  fallback?: DuelFallback;
  /** The raw 9-bit answer (undefined when the eval threw). */
  output?: number;
  /** 0 = the game where A moves first, 1 = the game where B moves first. */
  game: number;
}

export interface DuelGame {
  first: DuelSide;
  moves: DuelMove[];
  result: DuelOutcome;
  /** Final board: 0 empty, 'A' or 'B' as 1 / 2 (1 = A, 2 = B). */
  board: number[];
  /** The winning line, when there is one. */
  line?: readonly [number, number, number];
}

export interface DuelResult {
  /** Both games' moves in play order (each tagged with its game index). */
  moves: DuelMove[];
  /** Overall result over the games played: the side with more points, or a draw. */
  result: DuelOutcome;
  games: DuelGame[];
  /** Points for A (win 1, draw 0.5) and the most it could have scored. */
  scoreA: number;
  maxScore: number;
  /** scoreA / maxScore, ready for eloUpdate. */
  score: number;
}

export interface DuelOptions {
  /** 'both' (default): A first, then B first. 'A' or 'B': one game with that side first. */
  games?: 'both' | DuelSide;
  /** Called after every move (for spectators: animate, then resolve). */
  onMove?: (move: DuelMove, board: readonly number[]) => void | Promise<void>;
}

export const isArenaShaped = (nIn: number, nOut: number): boolean => nIn === ARENA_N_IN && nOut === ARENA_N_OUT;

const SIDE_CODE: Record<DuelSide, number> = { A: 1, B: 2 };

/** Board (1 = A, 2 = B) -> the 18 input bits as seen by `side` (own pieces on the even bits). */
export function duelInputs(board: readonly number[], side: DuelSide): number {
  const me = SIDE_CODE[side];
  let v = 0;
  for (let i = 0; i < 9; i++) {
    if (board[i] === 0) continue;
    v |= board[i] === me ? 1 << (2 * i) : 1 << (2 * i + 1);
  }
  return v;
}

/** The cell the arena plays for a raw answer, and the fallback reason when it is not the circuit's own. */
export function resolveMove(board: readonly number[], output: number | undefined): { cell: number; fallback?: DuelFallback } {
  const first = () => ARENA_ORDER.find((c) => board[c] === 0) ?? -1;
  if (output === undefined || !Number.isInteger(output) || output < 0) return { cell: first(), fallback: 'CallFailed' };
  const v = output;
  if (v === 0 || (v & (v - 1)) !== 0 || v > 0x1ff) return { cell: first(), fallback: 'NotOneHot' };
  const cell = 31 - Math.clz32(v);
  if (board[cell] !== 0) return { cell: first(), fallback: 'Occupied' };
  return { cell };
}

function lineWinner(board: readonly number[]): { code: number; line?: readonly [number, number, number] } {
  for (const l of LINES) {
    const [a, b, c] = l;
    if (board[a] !== 0 && board[a] === board[b] && board[a] === board[c]) return { code: board[a], line: l };
  }
  return { code: 0 };
}

/** Play one game; `first` moves first. */
export async function playGame(evalA: DuelEval, evalB: DuelEval, first: DuelSide, game = 0, onMove?: DuelOptions['onMove']): Promise<DuelGame> {
  const board = Array<number>(9).fill(0);
  const moves: DuelMove[] = [];
  let side = first;
  for (let ply = 0; ply < 9; ply++) {
    let output: number | undefined;
    try {
      output = Number(await (side === 'A' ? evalA : evalB)(duelInputs(board, side)));
    } catch {
      output = undefined;
    }
    const { cell, fallback } = resolveMove(board, output);
    board[cell] = SIDE_CODE[side];
    const move: DuelMove = { player: side, cell, game, ...(output !== undefined ? { output } : {}), ...(fallback ? { fallback } : {}) };
    moves.push(move);
    if (onMove) await onMove(move, board.slice());
    const w = lineWinner(board);
    if (w.code) return { first, moves, result: w.code === 1 ? 'A' : 'B', board, line: w.line };
    side = side === 'A' ? 'B' : 'A';
  }
  return { first, moves, result: 'draw', board };
}

/** Duel two arena-shaped circuits: by default two games, A first then B first. */
export async function playDuel(evalA: DuelEval, evalB: DuelEval, opts: DuelOptions = {}): Promise<DuelResult> {
  const order: DuelSide[] = opts.games === 'A' ? ['A'] : opts.games === 'B' ? ['B'] : ['A', 'B'];
  const games: DuelGame[] = [];
  for (const [i, first] of order.entries()) games.push(await playGame(evalA, evalB, first, i, opts.onMove));
  const scoreA = games.reduce((s, g) => s + (g.result === 'A' ? 1 : g.result === 'draw' ? 0.5 : 0), 0);
  const maxScore = games.length;
  const result: DuelOutcome = scoreA * 2 > maxScore ? 'A' : scoreA * 2 < maxScore ? 'B' : 'draw';
  return { moves: games.flatMap((g) => g.moves), result, games, scoreA, maxScore, score: scoreA / maxScore };
}

/** Elo update. `score` is A's result (1 win, 0.5 draw, 0 loss, or a fraction over several games). */
export function eloUpdate(ra: number, rb: number, score: number, k = 24): { ra: number; rb: number; expectedA: number } {
  const expectedA = 1 / (1 + 10 ** ((rb - ra) / 400));
  const d = k * (score - expectedA);
  return { ra: ra + d, rb: rb - d, expectedA };
}

export const ELO_START = 1200;

// ------------------------------------------------------------------------------- ready-made players

/** A move function from a simulator program of any arena-shaped circuit (e.g. one decoded from netlist(id)). */
export function evalFromProgram(prog: Program): DuelEval {
  if (!isArenaShaped(prog.nIn, prog.nOut)) throw new Error(`circuit is ${prog.nIn} in / ${prog.nOut} out, a duel needs 18 / 9`);
  return (x) => {
    const bits = Array.from({ length: ARENA_N_IN }, (_, i) => (x >> i) & 1);
    return evalBits(prog, bits).reduce((v, b, i) => v | (b ? 1 << i : 0), 0);
  };
}

/**
 * A move function from a packed eval (e.g. `(inputs) => circuits.eval(id, inputs)` over eth_call):
 * the 18 bits go in as 3 bytes LSB-first, the 9-bit answer comes back as 2 bytes.
 */
export function evalFromPacked(evalPacked: (inputs: Uint8Array) => Promise<Uint8Array | ArrayLike<number>> | Uint8Array | ArrayLike<number>): DuelEval {
  return async (x) => {
    const out = await evalPacked(Uint8Array.from([x & 255, (x >> 8) & 255, (x >> 16) & 255]));
    return ((out[0] ?? 0) | ((out[1] ?? 0) << 8)) >>> 0;
  };
}

/** Cerebr's own Arena bot (the 590-gate circuit #16), simulated locally. */
export function arenaBotEval(): DuelEval {
  return evalFromProgram(getArenaCircuit().program);
}

/** The reference policy (same moves as the bot, no gates): handy as a baseline in tests. */
export const referenceEval: DuelEval = (x) => {
  const board = Array.from({ length: 9 }, (_, i) => ((x >> (2 * i)) & 1 ? 1 : (x >> (2 * i + 1)) & 1 ? 2 : 0));
  const c = referencePolicy(board);
  return c < 0 ? 0 : 1 << c;
};

/** A seeded random legal player (deterministic for a seed). */
export function randomEval(seed = 1): DuelEval {
  let s = seed >>> 0 || 1;
  return (x) => {
    const empty = [...Array(9).keys()].filter((i) => !((x >> (2 * i)) & 3));
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return empty.length ? 1 << empty[s % empty.length] : 0;
  };
}
