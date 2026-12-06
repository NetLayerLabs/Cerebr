// Binarized neural network import: a small JSON format (cerebr-bnn/1) for networks trained off
// chain (PyTorch exporter: sdk/tools/export_bnn.py), compiled to a NAND netlist.
//
// Semantics, layer by layer, with {0,1} activations:
//   y_j = [ Σ_i weights[j][i] · x_i >= thresholds[j] ]       weights in {-1, 0, +1}, thresholds integer
// The first layer reads the `inputs` input bits; each next layer reads the previous layer's outputs;
// the last layer's outputs are the circuit outputs. A ±1-activation BNN converts exactly: with
// a = 2x - 1, Σ w·a >= t  <=>  Σ w·x >= ceil((t + Σ w) / 2); the exporter does this folding.

import { Logic } from './logic.ts';
import { evalNetwork, network, type NeuronSpec } from './neuron.ts';
import type { NeuralCircuit } from './library.ts';

export interface BnnLayer {
  /** weights[j][i]: synapse from input i to neuron j, in {-1, 0, +1}. */
  weights: number[][];
  /** thresholds[j]: neuron j fires when its weighted sum is >= thresholds[j]. */
  thresholds: number[];
}

export interface BnnModel {
  format: 'cerebr-bnn/1';
  name?: string;
  inputs: number;
  layers: BnnLayer[];
}

export const BNN_FORMAT = 'cerebr-bnn/1';
export const BNN_LIMITS = { maxInputs: 1024, maxLayers: 16, maxWidth: 256 } as const;

function fail(msg: string): never {
  throw new Error(`cerebr-bnn: ${msg}`);
}

/** Validate unknown JSON (object or string) as a BnnModel. Throws with a precise message. */
export function parseBnn(json: unknown): BnnModel {
  let v = json;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch (e) {
      fail(`not JSON (${(e as Error).message})`);
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('expected an object');
  const o = v as Record<string, unknown>;
  if (o.format !== BNN_FORMAT) fail(`format must be "${BNN_FORMAT}"`);
  if (o.name !== undefined && typeof o.name !== 'string') fail('name must be a string');
  const nIn = o.inputs;
  if (!Number.isInteger(nIn) || (nIn as number) < 1 || (nIn as number) > BNN_LIMITS.maxInputs) fail(`inputs must be an integer in 1..${BNN_LIMITS.maxInputs}`);
  if (!Array.isArray(o.layers) || o.layers.length === 0) fail('layers must be a non-empty array');
  if (o.layers.length > BNN_LIMITS.maxLayers) fail(`at most ${BNN_LIMITS.maxLayers} layers`);
  let width = nIn as number;
  const layers: BnnLayer[] = o.layers.map((l: unknown, li: number) => {
    if (!l || typeof l !== 'object') fail(`layer ${li} must be an object`);
    const { weights, thresholds } = l as Record<string, unknown>;
    if (!Array.isArray(weights) || weights.length === 0) fail(`layer ${li}: weights must be a non-empty array`);
    if (weights.length > BNN_LIMITS.maxWidth) fail(`layer ${li}: at most ${BNN_LIMITS.maxWidth} neurons`);
    if (!Array.isArray(thresholds) || thresholds.length !== weights.length) fail(`layer ${li}: thresholds must have one entry per neuron (${weights.length})`);
    const w = weights.map((row: unknown, j: number) => {
      if (!Array.isArray(row) || row.length !== width) fail(`layer ${li} neuron ${j}: expected ${width} weights`);
      return row.map((x: unknown, i: number) => {
        if (x !== -1 && x !== 0 && x !== 1) fail(`layer ${li} neuron ${j} weight ${i}: must be -1, 0 or 1`);
        return x as number;
      });
    });
    const t = thresholds.map((x: unknown, j: number) => {
      if (!Number.isSafeInteger(x)) fail(`layer ${li} threshold ${j}: must be an integer`);
      return x as number;
    });
    width = w.length;
    return { weights: w, thresholds: t };
  });
  return { format: BNN_FORMAT, ...(o.name !== undefined ? { name: o.name as string } : {}), inputs: nIn as number, layers };
}

/** The model as the compiler's neuron layers. */
export function bnnLayers(m: BnnModel): NeuronSpec[][] {
  return m.layers.map((l, li) => l.weights.map((w, j) => ({ weights: w.slice(), theta: l.thresholds[j], name: `L${li}n${j}` })));
}

/** Plain JS forward pass (the reference model): bits[i] in {0,1}, returns the last layer's bits. */
export function bnnForward(m: BnnModel, bits: number[]): number[] {
  if (bits.length !== m.inputs) throw new Error(`cerebr-bnn: expected ${m.inputs} input bits, got ${bits.length}`);
  let x = bits.map((b) => (b ? 1 : 0));
  for (const l of m.layers) {
    x = l.weights.map((w, j) => {
      let s = 0;
      for (let i = 0; i < w.length; i++) s += w[i] * x[i];
      return s >= l.thresholds[j] ? 1 : 0;
    });
  }
  return x;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

/** Compile a BNN into a catalog-style NeuralCircuit (inline NAND network, no REF). */
export function bnnToCircuit(m: BnnModel): NeuralCircuit {
  const model = parseBnn(m);
  const layers = bnnLayers(model);
  const nOut = model.layers[model.layers.length - 1].weights.length;
  const shape = [model.inputs, ...model.layers.map((l) => l.weights.length)].join('-');
  return {
    id: `bnn-${model.name ? slug(model.name) || shape : shape}`,
    name: model.name ?? `BNN ${shape}`,
    description: `Binarized network imported from ${BNN_FORMAT}: layer widths ${shape}, weights in {-1,0,+1}.`,
    story: 'Trained off chain, binarized, and compiled to NAND gates: the same answers, now onchain.',
    inputs: Array.from({ length: model.inputs }, (_, i) => `x${i}`),
    outputs: Array.from({ length: nOut }, (_, i) => `y${i}`),
    kind: 'combinational',
    deps: [],
    layers,
    build: (opts) => {
      const c = new Logic(model.inputs);
      return c.b.build(network(c, c.inputs(), layers), opts);
    },
    reference: (x) => evalNetwork(layers, x),
  };
}
