import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../src/cli/cerebr.ts', import.meta.url));
const EXAMPLE = fileURLToPath(new URL('../tools/example-bnn.json', import.meta.url));

function cerebr(...args: string[]) {
  const env = { ...process.env };
  delete env.PRIVATE_KEY;
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env, timeout: 60_000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('cli: help and list', () => {
  const h = cerebr('help');
  assert.equal(h.code, 0);
  assert.match(h.out, /compile <circuit>/);
  const l = cerebr('list', '--json');
  const ids = JSON.parse(l.out).circuits.map((c: { id: string }) => c.id);
  for (const id of ['and-neuron', 'threshold-neuron', 'risk-scorer', 'spam-neuron', 'guard-policy', 'guard-policy-ref']) assert.ok(ids.includes(id), id);
});

test('cli: compile reproduces the mainnet netlists of #8 and #5 (REF)', () => {
  const state = JSON.parse(readFileSync(new URL('../../launch/state.196.json', import.meta.url), 'utf8'));
  for (const id of ['threshold-neuron', 'xor-net-ref']) {
    const r = cerebr('compile', id, '--json', '--verify');
    assert.equal(r.code, 0, r.err);
    const j = JSON.parse(r.out);
    assert.equal(j.netlist, state.circuits[id].netlist, id);
    assert.equal(j.verified.ok, true);
  }
});

test('cli: compile guard-policy-ref is REF-only on the Cerebr processor', () => {
  const j = JSON.parse(cerebr('compile', 'guard-policy-ref', '--json', '--verify').out);
  assert.equal(j.nand, 0);
  assert.equal(j.ref, 2);
  assert.equal(j.verified.ok, true);
  assert.match(j.netlist, /^0x02b04eb79d1a5eecaabaaff7b77d7c27578ee693ff0000000000000001/);
});

test('cli: quote (offline reference fees, USDT conversion)', () => {
  const r = cerebr('quote', 'risk-scorer', '--json', '--okb-usd', '50');
  assert.equal(r.code, 0, r.err);
  const q = JSON.parse(r.out);
  assert.equal(q.live, false);
  assert.equal(q.tapeoutFeeOkb, '0.0013');
  assert.equal(Number(q.transistorsNeeded), q.nand);
  assert.ok(Number(q.totalUsdt) > 0.065);
  const ref = JSON.parse(cerebr('quote', 'guard-policy-ref', '--json').out);
  assert.equal(ref.transistorsNeeded, '0');
  assert.equal(ref.totalUsdt, undefined);
  const t = cerebr('quote', 'spam-neuron');
  assert.match(t.out, /sealed/);
});

test('cli: bnn compiles the example model', () => {
  const r = cerebr('bnn', EXAMPLE, '--json', '--verify');
  assert.equal(r.code, 0, r.err);
  const j = JSON.parse(r.out);
  assert.equal(j.nIn, 4);
  assert.equal(j.nOut, 2);
  assert.equal(j.verified.ok, true);
  assert.match(j.netlist, /^0x00/);
  assert.equal(JSON.parse(cerebr('compile', EXAMPLE, '--json').out).netlist, j.netlist);
});

test('cli: tapeout is a dry run unless --send --rpc --yes and PRIVATE_KEY', () => {
  const d = cerebr('tapeout', 'guard-policy-ref', '--json');
  assert.equal(d.code, 0, d.err);
  const j = JSON.parse(d.out);
  assert.equal(j.dryRun, true);
  assert.match(j.data, /^0x7bd3ac1d/); // tapeout(bytes,uint32,uint32)
  assert.match(cerebr('tapeout', 'guard-policy', '--send').err, /--rpc/);
  assert.match(cerebr('tapeout', 'guard-policy', '--send', '--rpc', 'http://127.0.0.1:1').err, /--yes/);
  assert.match(cerebr('tapeout', 'guard-policy', '--send', '--rpc', 'http://127.0.0.1:1', '--yes').err, /PRIVATE_KEY/);
});

test('cli: errors', () => {
  assert.equal(cerebr('compile', 'nope').code, 1);
  assert.equal(cerebr('frobnicate').code, 1);
  assert.match(cerebr('ask', 'x').err, /usage/);
});

test('cli: ask against X Layer (read-only)', { skip: process.env.CEREBR_ONLINE !== '1' && 'set CEREBR_ONLINE=1 to eval #8 over the public RPC' }, () => {
  const r = cerebr('ask', '8', '11100', '--json');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(r.out).outputs, [1]);
});
