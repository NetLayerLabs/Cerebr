import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { andNeuron, programFor, verifyCircuit } from '../src/neuro/library.ts';
import { encode, OP } from '../src/neuro/netlist.ts';
import { bitsOf, evalBits, prepare } from '../src/neuro/sim.ts';
import {
  XLAYER_AND_CIRCUIT, guardPolicyApproves, guardPolicyCircuit, guardPolicyInputs, guardPolicyNetlist, guardPolicyRefCircuit,
} from '../src/neuro/guardPolicy.ts';

test('guard: truth table of both variants (approve only when all three checks pass)', () => {
  for (const c of [guardPolicyCircuit, guardPolicyRefCircuit]) {
    assert.ok(verifyCircuit(c, { mode: 'direct' }).ok, c.id);
    const prog = programFor(c, { mode: 'direct' });
    for (let x = 0; x < 8; x++) {
      assert.equal(evalBits(prog, bitsOf(x, 3))[0], x === 7 ? 1 : 0, `${c.id} x=${x}`);
      assert.equal(guardPolicyApproves(x), x === 7);
    }
  }
});

test('guard: the REF variant is REF-only (no transistors), the plain one is NAND only', () => {
  const ref = guardPolicyRefCircuit.build();
  assert.equal(ref.counts.nand, 0);
  assert.equal(ref.counts.latch, 0);
  assert.equal(ref.counts.ref, 2);
  const plain = guardPolicyCircuit.build({ mode: 'direct' });
  assert.equal(plain.counts.ref, 0);
  assert.equal(plain.counts.nand, 4);
});

test('guard: guardPolicyNetlist(XLAYER_AND_CIRCUIT) targets circuit #1 and simulates against the mainnet AND bytes', () => {
  const { netlist, hex, nIn, nOut } = guardPolicyNetlist(XLAYER_AND_CIRCUIT);
  assert.equal(nIn, 3);
  assert.equal(nOut, 1);
  assert.equal(netlist.counts.nand, 0);
  for (const e of netlist.elements) {
    assert.equal(e.op, OP.REF);
    if (e.op === OP.REF) assert.deepEqual(e.target, XLAYER_AND_CIRCUIT);
  }
  // The mainnet AND (#1) netlist, from launch/state.196.json.
  const state = JSON.parse(readFileSync(new URL('../../launch/state.196.json', import.meta.url), 'utf8'));
  const andEntry = state.circuits['and-neuron'] as { circuitId: string; netlist: string };
  assert.equal(andEntry.circuitId, '1');
  const andBytes = Buffer.from(andEntry.netlist.slice(2), 'hex');
  const prog = prepare(Buffer.from(hex.slice(2), 'hex'), 3, 1, (cpu, id) => {
    assert.equal(cpu.toLowerCase(), XLAYER_AND_CIRCUIT.cpu.toLowerCase());
    assert.equal(id, 1n);
    return { netlist: andBytes, nIn: 2, nOut: 1 };
  });
  for (let x = 0; x < 8; x++) assert.equal(evalBits(prog, bitsOf(x, 3))[0], x === 7 ? 1 : 0);
  assert.equal(andEntry.netlist, `0x${Buffer.from(encode(andNeuron.build({ mode: 'direct' }))).toString('hex')}`);
  // Without a target: the plain NAND variant.
  assert.equal(guardPolicyNetlist().netlist.counts.ref, 0);
});

test('guard: guardPolicyInputs bit order', () => {
  assert.equal(guardPolicyInputs({ allowlisted: true, underPerTx: false, underDaily: false }), 1);
  assert.equal(guardPolicyInputs({ allowlisted: false, underPerTx: true, underDaily: false }), 2);
  assert.equal(guardPolicyInputs({ allowlisted: false, underPerTx: false, underDaily: true }), 4);
  assert.equal(guardPolicyInputs({ allowlisted: true, underPerTx: true, underDaily: true }), 7);
});
