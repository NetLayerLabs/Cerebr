import { test } from 'node:test';
import assert from 'node:assert/strict';
import { programFor, verifyCircuit } from '../src/neuro/library.ts';
import { bitsOf, evalBits } from '../src/neuro/sim.ts';
import { SPAM_PINS, spamFeatures, spamNeuronCircuit, spamVerdict } from '../src/neuro/moderation.ts';

test('moderation: the spam neuron matches its reference on all 64 inputs', () => {
  const v = verifyCircuit(spamNeuronCircuit, { mode: 'direct' });
  assert.ok(v.ok);
  const prog = programFor(spamNeuronCircuit, { mode: 'direct' });
  for (let x = 0; x < 64; x++) {
    assert.equal(evalBits(prog, bitsOf(x, 6))[0] === 1 ? 'spam' : 'ok', spamVerdict(x), `x=${x}`);
  }
  assert.deepEqual(spamNeuronCircuit.inputs, SPAM_PINS.map((p) => p.key));
});

const SPAM: [string, { newMember?: boolean }?][] = [
  ['FREE AIRDROP!!! Claim your 500 USDT now at https://cerebr-bonus.xyz'],
  ['Giveaway is live, connect your wallet at claim-okb.site to receive rewards'],
  ['DM me for a guaranteed profit signal, double your OKB in 24h, wa.me/15551234567'],
  ['@alice @bob @carol @dave check this airdrop now'],
  ['🚀🚀🚀🚀 100x gem presale is live t.me/moonpump', { newMember: true }],
  ['免费空投！点击领取 https://okx-airdrop.top 连接钱包即可'],
  ['私信我，带你稳赚翻倍，加群 t.me/vipgroup'],
  ['BUY NOW BEFORE IT MOONS http://pump.link', { newMember: true }],
];

const HAM: [string, { newMember?: boolean }?][] = [
  ['gm everyone, how is the new circuit coming along?'],
  ['How do I claim the Genesis Drop NAND?'],
  ['The docs are at https://cerebr.xyz, see the TapeOut section'],
  ['I taped out circuit #17 with 5 NAND, the truth table matches'],
  ['这个电路的门数是多少？我想在 X Layer 上试一下', { newMember: true }],
  ['谢谢分享，晚上我再看看源码'],
  ['Does eval() revert for circuits with latches?', { newMember: true }],
  ['Nice work @alice'],
];

test('moderation: realistic spam is flagged', () => {
  for (const [text, opts] of SPAM) {
    const f = spamFeatures(text, opts);
    assert.equal(spamVerdict(f.bits), 'spam', `${text} -> ${JSON.stringify(f.features)}`);
  }
});

test('moderation: realistic chat (English and Chinese) passes', () => {
  for (const [text, opts] of HAM) {
    const f = spamFeatures(text, opts);
    assert.equal(spamVerdict(f.bits), 'ok', `${text} -> ${JSON.stringify(f.features)}`);
  }
});

test('moderation: individual features', () => {
  const f = spamFeatures('HELLO WORLD THIS IS LOUD', { newMember: true }).features;
  assert.equal(f.mostlyCaps, true);
  assert.equal(f.newMember, true);
  assert.equal(f.hasLink, false);
  assert.equal(spamFeatures('see www.example.com').features.hasLink, true);
  assert.equal(spamFeatures('soooooo good').features.repeatedChars, true);
  assert.equal(spamFeatures('@a1c @b2d @c3e hi').features.mentionsMany, true);
  assert.equal(spamFeatures('email me at a@b.com').features.mentionsMany, false);
  assert.equal(spamFeatures('空投').features.hasScamWords, true);
  const { bits, features } = spamFeatures('airdrop https://x.io');
  assert.equal(bits, 0b11);
  assert.equal(features.hasScamWords && features.hasLink, true);
});
