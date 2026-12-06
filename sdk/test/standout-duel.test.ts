import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_ORDER, getArenaCircuit } from '../src/neuro/arena.ts';
import { evalPacked } from '../src/neuro/sim.ts';
import {
  arenaBotEval, duelInputs, eloUpdate, evalFromPacked, evalFromProgram, isArenaShaped, playDuel, playGame, randomEval, referenceEval, resolveMove,
  type DuelEval,
} from '../src/neuro/duel.ts';

test('duel: the arena shape', () => {
  assert.equal(isArenaShaped(18, 9), true);
  assert.equal(isArenaShaped(18, 8), false);
  assert.equal(isArenaShaped(5, 1), false);
});

test('duel: inputs are seen from the mover (own pieces on even bits)', () => {
  const board = [1, 2, 0, 0, 0, 0, 0, 0, 0]; // A on cell 0, B on cell 1
  assert.equal(duelInputs(board, 'A'), 0b0010_01); // A: own cell 0 -> bit0, opponent cell 1 -> bit3
  assert.equal(duelInputs(board, 'B'), 0b0001_10); // B: own cell 1 -> bit2, opponent cell 0 -> bit1
});

test('duel: arena fallback rules (CallFailed, NotOneHot, Occupied)', () => {
  const empty = Array(9).fill(0);
  assert.deepEqual(resolveMove(empty, 1 << 2), { cell: 2 });
  assert.deepEqual(resolveMove(empty, 0), { cell: ARENA_ORDER[0], fallback: 'NotOneHot' });
  assert.deepEqual(resolveMove(empty, 0b11), { cell: 4, fallback: 'NotOneHot' });
  assert.deepEqual(resolveMove(empty, 1 << 9), { cell: 4, fallback: 'NotOneHot' });
  assert.deepEqual(resolveMove(empty, undefined), { cell: 4, fallback: 'CallFailed' });
  const b = [0, 0, 0, 0, 1, 0, 0, 0, 0];
  assert.deepEqual(resolveMove(b, 1 << 4), { cell: 0, fallback: 'Occupied' });
});

test('duel: the bot against itself draws both games', async () => {
  const bot = arenaBotEval();
  const r = await playDuel(bot, bot);
  assert.equal(r.games.length, 2);
  assert.equal(r.games[0].first, 'A');
  assert.equal(r.games[1].first, 'B');
  for (const g of r.games) assert.equal(g.result, 'draw');
  assert.equal(r.result, 'draw');
  assert.equal(r.scoreA, 1);
  assert.equal(r.score, 0.5);
  assert.equal(r.moves.length, 18);
  assert.ok(r.moves.every((m) => !m.fallback));
});

test('duel: the compiled bot plays exactly like the reference policy', async () => {
  const bot = arenaBotEval();
  for (let x = 0; x < 2000; x++) {
    // random legal boards from the mover's view
    const v = (x * 2654435761) >>> 0;
    let bits = 0;
    for (let i = 0; i < 9; i++) {
      const c = ((v >>> (3 * i)) & 7) % 3;
      if (c) bits |= 1 << (2 * i + c - 1);
    }
    assert.equal(await bot(bits), await referenceEval(bits), `board ${bits}`);
  }
});

test('duel: the bot never loses to a random player, with either colour', async () => {
  const bot = arenaBotEval();
  for (let seed = 1; seed <= 60; seed++) {
    const r = await playDuel(bot, randomEval(seed));
    for (const g of r.games) assert.notEqual(g.result, 'B', `seed ${seed}, ${g.first} first: ${g.moves.map((m) => m.cell).join(',')}`);
    assert.ok(r.scoreA >= 1);
  }
});

test('duel: a broken circuit falls back and loses; winner and line are reported', async () => {
  const broken: DuelEval = () => 0;
  const r = await playDuel(arenaBotEval(), broken);
  assert.equal(r.result, 'A');
  for (const g of r.games) {
    assert.equal(g.result, 'A');
    assert.ok(g.line);
    assert.ok(g.moves.filter((m) => m.player === 'B').every((m) => m.fallback === 'NotOneHot'));
  }
  const thrower: DuelEval = () => { throw new Error('reverted'); };
  const g = await playGame(thrower, arenaBotEval(), 'A');
  assert.equal(g.moves[0].fallback, 'CallFailed');
  assert.equal(g.moves[0].cell, 4);
});

test('duel: onMove sees every move and the board after it; single-game option', async () => {
  const seen: number[] = [];
  const r = await playDuel(arenaBotEval(), randomEval(7), { games: 'B', onMove: (m, board) => { seen.push(m.cell); assert.notEqual(board[m.cell], 0); } });
  assert.equal(r.games.length, 1);
  assert.equal(r.games[0].first, 'B');
  assert.equal(r.maxScore, 1);
  assert.deepEqual(seen, r.moves.map((m) => m.cell));
});

test('duel: packed and program players agree (eval() byte convention)', async () => {
  const { program } = getArenaCircuit();
  const packed = evalFromPacked((inputs) => evalPacked(program, inputs));
  const prog = evalFromProgram(program);
  for (const x of [0, 1 << 8, (1 << 0) | (1 << 3), 0b10_01_00_00_10]) assert.equal(await packed(x), await prog(x));
  assert.throws(() => evalFromProgram({ ...program, nOut: 1 }), /18 \/ 9/);
});

test('duel: Elo', () => {
  const a = eloUpdate(1200, 1200, 1);
  assert.equal(a.expectedA, 0.5);
  assert.equal(a.ra, 1212);
  assert.equal(a.rb, 1188);
  const d = eloUpdate(1400, 1200, 0.5, 32);
  assert.ok(d.ra < 1400 && d.rb > 1200);
  assert.ok(Math.abs(d.ra + d.rb - 2600) < 1e-9);
});
