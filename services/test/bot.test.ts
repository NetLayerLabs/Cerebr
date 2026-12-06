import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, parseTrain, splitCommand, MAX_TRAIN_EXAMPLES, MAX_TRAIN_TEXT } from '../src/bot/commands.ts';
import { JoinTracker, TrainLimiter, handle, handleSpam, handleTrain } from '../src/bot/handlers.ts';
import { packBitsHex, parseBits, unpackBitsHex, parseCircuitId } from '../src/shared/bits.ts';
import type { ChainReader } from '../src/shared/reader.ts';

test('splitCommand handles @BotName and other bots', () => {
  assert.deepEqual(splitCommand('/ask 8 11001'), { cmd: 'ask', rest: '8 11001' });
  assert.deepEqual(splitCommand('/ASK@CerebrBot 8 1'), { cmd: 'ask', rest: '8 1' }, 'case-insensitive');
  assert.deepEqual(splitCommand('/ask@cerebrbot 8 1', 'CerebrBot'), { cmd: 'ask', rest: '8 1' });
  assert.equal(splitCommand('/ask@OtherBot 8 1', 'CerebrBot'), null);
  assert.equal(splitCommand('hello /ask 8 1'), null);
  assert.deepEqual(splitCommand('/help'), { cmd: 'help', rest: '' });
});

test('/ask parses id and bits in several spellings', () => {
  assert.deepEqual(parseCommand('/ask 8 1 1 0 0 1'), { kind: 'ask', circuitId: 8n, bits: [1, 1, 0, 0, 1] });
  assert.deepEqual(parseCommand('/ask #8 11001'), { kind: 'ask', circuitId: 8n, bits: [1, 1, 0, 0, 1] });
  assert.deepEqual(parseCommand('/ask 1 1,1'), { kind: 'ask', circuitId: 1n, bits: [1, 1] });
  assert.equal(parseCommand('/ask').kind, 'error');
  assert.equal(parseCommand('/ask 8').kind, 'error');
  assert.equal(parseCommand('/ask 0 1').kind, 'error');
  assert.equal(parseCommand('/ask -1 1').kind, 'error');
  assert.equal(parseCommand('/ask 0x08 1').kind, 'error');
  assert.equal(parseCommand('/ask 8 1 2 0').kind, 'error');
});

test('/risk, /spam, /help, unknown', () => {
  assert.deepEqual(parseCommand('/risk 0x1E4a5963aBFD975d8c9021ce480b42188849D41d'), { kind: 'risk', token: '0x1E4a5963aBFD975d8c9021ce480b42188849D41d' });
  assert.equal(parseCommand('/risk 0x1e4a5963abfd975d8c9021ce480b42188849d41d').kind, 'risk');
  assert.equal(parseCommand('/risk notanaddress').kind, 'error');
  assert.deepEqual(parseCommand('/spam FREE AIRDROP claim now'), { kind: 'spam', text: 'FREE AIRDROP claim now' });
  assert.equal(parseCommand('/spam').kind, 'error');
  assert.equal(parseCommand('/start').kind, 'help');
  assert.equal(parseCommand('/whatever').kind, 'none');
  assert.equal(parseCommand('just chatting').kind, 'none');
});

test('/train parsing', () => {
  assert.deepEqual(parseTrain('00:0 01:0 10:0 11:1'), { kind: 'train', examples: [{ x: [0, 0], y: 0 }, { x: [0, 1], y: 0 }, { x: [1, 0], y: 0 }, { x: [1, 1], y: 1 }] });
  assert.equal(parseTrain('').kind, 'error');
  assert.equal(parseTrain('00:0 1:1').kind, 'error', 'mixed widths');
  assert.equal(parseTrain('00:2').kind, 'error');
  assert.equal(parseTrain('0000000000000:1').kind, 'error', 'too wide');
  assert.equal(parseTrain(Array(MAX_TRAIN_EXAMPLES + 1).fill('0:0').join(' ')).kind, 'error');
  const huge = parseTrain(`00:0 ${' '.repeat(MAX_TRAIN_TEXT)}`);
  assert.equal(huge.kind, 'error', 'raw text is capped before tokenising');
  assert.match((huge as { message: string }).message, /characters/);
  assert.equal(parseTrain(Array(MAX_TRAIN_EXAMPLES).fill('111111111111:1').join(' ')).kind, 'train', 'the largest valid input still fits');
});

test('TrainLimiter: per-user and global sliding windows', () => {
  const l = new TrainLimiter(2, 3, 60_000);
  assert.equal(l.take(1, 0), true);
  assert.equal(l.take(1, 1000), true);
  assert.equal(l.take(1, 2000), 58, 'third run inside the window waits for the oldest to expire');
  assert.equal(l.take(2, 2000), true);
  assert.equal(typeof l.take(3, 3000), 'number', 'global cap across users');
  assert.equal(l.take(1, 60_001), true, 'the oldest run slid out of the window');
});

test('handle /train is rate limited per user', async () => {
  const deps = { reader: {} as ChainReader, trainLimiter: new TrainLimiter(1, 10, 60_000) };
  const cmd = parseTrain('00:0 01:0 10:0 11:1');
  assert.match((await handle(deps, cmd, { userId: 7, now: 0 }))!, /Trained/);
  assert.match((await handle(deps, cmd, { userId: 7, now: 1000 }))!, /Too many \/train requests, try again in 59s/);
  assert.match((await handle(deps, cmd, { userId: 8, now: 1000 }))!, /Trained/);
});

test('bits helpers pack LSB-first in pin order', () => {
  assert.deepEqual(parseBits('11001'), [1, 1, 0, 0, 1]);
  assert.equal(parseBits('12'), null);
  assert.equal(parseBits(''), null);
  assert.equal(packBitsHex([1, 1, 0, 0, 1]), '0x13');
  assert.equal(packBitsHex([1, 1]), '0x03');
  assert.equal(packBitsHex([0, 0, 0, 0, 0, 0, 0, 0, 1]), '0x0001');
  assert.equal(packBitsHex([]), '0x00');
  assert.deepEqual(unpackBitsHex('0x02', 2), [0, 1]);
  assert.deepEqual(unpackBitsHex('0x', 3), [0, 0, 0]);
  assert.equal(parseCircuitId('16'), 16n);
  assert.equal(parseCircuitId('1e3'), null);
});

test('handle /ask uses circuitInfo + eval and names #8 outputs', async () => {
  const calls: string[] = [];
  const reader = {
    circuitInfo: async () => ({ nIn: 5, nOut: 1, nState: 0, gateCount: 12 }),
    evalCircuit: async (_id: bigint, hex: string) => { calls.push(hex); return '0x01'; },
  } as unknown as ChainReader;
  const reply = await handle({ reader }, { kind: 'ask', circuitId: 8n, bits: [1, 1, 0, 0, 1] });
  assert.deepEqual(calls, ['0x13']);
  assert.match(reply!, /Circuit #8: Go \(1\)/);
  assert.match(reply!, /cerebr\.xyz\/#models\/8/);
  calls.length = 0;
  await handle({ reader }, { kind: 'ask', circuitId: 8n, bits: [1] });
  assert.deepEqual(calls, ['0x01'], 'short inputs are padded to nIn');
  const tooMany = await handle({ reader }, { kind: 'ask', circuitId: 8n, bits: [1, 1, 0, 0, 1, 1] });
  assert.match(tooMany!, /has 5 inputs/);
});

test('handle /ask reports reverts without leaking internals', async () => {
  const reader = { circuitInfo: async () => { throw new Error('execution reverted: no circuit'); } } as unknown as ChainReader;
  assert.match((await handle({ reader }, { kind: 'ask', circuitId: 999n, bits: [1] }))!, /no such circuit/);
});

test('spam and train replies', () => {
  assert.match(handleSpam('FREE AIRDROP!!!! claim at http://scam.xyz'), /SPAM/);
  assert.match(handleSpam('good morning everyone'), /OK/);
  const t = handleTrain([{ x: [0, 0], y: 0 }, { x: [0, 1], y: 0 }, { x: [1, 0], y: 0 }, { x: [1, 1], y: 1 }]);
  assert.match(t, /100%/);
  assert.match(t, /NAND gates/);
});

test('JoinTracker windows new members', () => {
  const j = new JoinTracker(1000);
  j.joined(1, 2, 0);
  assert.equal(j.isNew(1, 2, 500), true);
  assert.equal(j.isNew(1, 2, 1500), false);
  assert.equal(j.isNew(1, 3, 500), false);
});
