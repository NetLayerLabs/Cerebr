import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { programFor, verifyCircuit } from '../src/neuro/library.ts';
import { evalBits } from '../src/neuro/sim.ts';
import { bnnForward, bnnToCircuit, parseBnn, type BnnModel } from '../src/neuro/bnn.ts';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomModel(r: () => number, nIn: number, widths: number[]): BnnModel {
  let prev = nIn;
  const layers = widths.map((w) => {
    const weights = Array.from({ length: w }, () => Array.from({ length: prev }, () => Math.floor(r() * 3) - 1));
    const thresholds = weights.map((row) => {
      const lo = row.reduce((a, x) => a + Math.min(0, x), 0);
      const hi = row.reduce((a, x) => a + Math.max(0, x), 0);
      return lo + Math.floor(r() * (hi - lo + 2));
    });
    prev = w;
    return { weights, thresholds };
  });
  return { format: 'cerebr-bnn/1', inputs: nIn, layers };
}

test('bnn: example model parses, compiles and verifies', () => {
  const m = parseBnn(readFileSync(new URL('../tools/example-bnn.json', import.meta.url), 'utf8'));
  assert.equal(m.name, 'example-bnn');
  const c = bnnToCircuit(m);
  assert.equal(c.id, 'bnn-example-bnn');
  assert.deepEqual(c.outputs, ['y0', 'y1']);
  assert.ok(verifyCircuit(c, { mode: 'direct' }).ok);
  assert.deepEqual(bnnForward(m, [1, 1, 0, 0]), [0, 1]);
  assert.deepEqual(bnnForward(m, [1, 1, 1, 1]), [1, 1]);
  assert.deepEqual(bnnForward(m, [0, 0, 0, 0]), [0, 0]);
});

test('bnn: compiled netlist == bnnForward on random networks and inputs', () => {
  const r = rng(42);
  for (let t = 0; t < 25; t++) {
    const nIn = 2 + Math.floor(r() * 9);
    const widths = Array.from({ length: 1 + Math.floor(r() * 3) }, () => 1 + Math.floor(r() * 4));
    const m = randomModel(r, nIn, widths);
    const c = bnnToCircuit(parseBnn(JSON.stringify(m)));
    for (const mode of ['direct', 'buffered'] as const) {
      const prog = programFor(c, { mode });
      for (let k = 0; k < 40; k++) {
        const x = Array.from({ length: nIn }, () => (r() < 0.5 ? 1 : 0));
        assert.deepEqual(evalBits(prog, x), bnnForward(m, x), `model ${t} ${mode} x=${x.join('')}`);
      }
    }
    if (nIn <= 8) assert.ok(verifyCircuit(c, { mode: 'direct' }).ok, `model ${t} exhaustive`);
  }
});

test('bnn: parseBnn rejects malformed models', () => {
  const ok = { format: 'cerebr-bnn/1', inputs: 2, layers: [{ weights: [[1, 1]], thresholds: [2] }] };
  assert.doesNotThrow(() => parseBnn(ok));
  const bad: unknown[] = [
    'not json',
    null,
    { ...ok, format: 'onnx' },
    { ...ok, inputs: 0 },
    { ...ok, inputs: 2.5 },
    { ...ok, layers: [] },
    { ...ok, layers: [{ weights: [[1, 2]], thresholds: [2] }] },
    { ...ok, layers: [{ weights: [[1]], thresholds: [1] }] },
    { ...ok, layers: [{ weights: [[1, 1]], thresholds: [] }] },
    { ...ok, layers: [{ weights: [[1, 1]], thresholds: [1.5] }] },
    { ...ok, layers: [{ weights: [[1, 1]], thresholds: [1] }, { weights: [[1, 1]], thresholds: [1] }] },
    { ...ok, name: 7 },
  ];
  for (const b of bad) assert.throws(() => parseBnn(b), /cerebr-bnn/, JSON.stringify(b));
});

test('bnn: bnnForward checks the input width', () => {
  const m = parseBnn({ format: 'cerebr-bnn/1', inputs: 2, layers: [{ weights: [[1, -1]], thresholds: [1] }] });
  assert.throws(() => bnnForward(m, [1]));
  assert.deepEqual(bnnForward(m, [1, 0]), [1]);
  assert.deepEqual(bnnForward(m, [1, 1]), [0]);
});
