import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, parseAbi } from 'viem';

const file = fileURLToPath(new URL('../../app/public/embed/cerebr-widget.js', import.meta.url));
const src = readFileSync(file, 'utf8');
const abi = parseAbi(['function eval(uint256 id, bytes inputs) view returns (bytes)', 'function circuitInfo(uint256 id) view returns (uint32, uint32, uint32, uint32)']);

interface W {
  encodeEval(id: string, bits: string): string;
  encodeInfo(id: string): string;
  decodeBytes(ret: string): string;
  decodeInfo(ret: string): { nIn: number; nOut: number; nState: number; gateCount: number };
  packBits(bits: string): string;
  unpackBits(hex: string, n: number): string;
  options(d: Record<string, string>): Record<string, unknown>;
}

function load(): W {
  const window: Record<string, unknown> = {};
  vm.runInNewContext(src, { window, BigInt, JSON, String, Number, parseInt }); // no document: no auto-mount
  return window.CerebrWidget as W;
}

test('widget is small and has no risky sinks', () => {
  assert.ok(statSync(file).size < 8192, `size ${statSync(file).size}`);
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|[=(;,]\s*eval\(|new Function|import\(/);
});

test('encodeEval matches viem for several ids and inputs', () => {
  const w = load();
  for (const [id, bits] of [['8', '11001'], ['1', '11'], ['16', ''], ['123456789012345678901234567890', '1'.repeat(70)], ['2', '0'.repeat(256) + '1']] as const) {
    const packed = Buffer.from(w.packBits(bits), 'hex');
    const expected = encodeFunctionData({ abi, functionName: 'eval', args: [BigInt(id), `0x${packed.toString('hex')}`] });
    assert.equal(w.encodeEval(id, bits), expected, `${id} ${bits}`);
  }
  assert.equal(w.encodeInfo('8'), encodeFunctionData({ abi, functionName: 'circuitInfo', args: [8n] }));
});

test('packBits is LSB-first in pin order', () => {
  const w = load();
  assert.equal(w.packBits('11001'), '13');
  assert.equal(w.packBits(''), '00');
  assert.equal(w.packBits('000000001'), '0001');
  assert.equal(w.unpackBits('02', 2), '01');
  assert.equal(w.unpackBits('', 2), '00');
});

test('decoders match viem encodings', () => {
  const w = load();
  for (const out of ['0x01', '0x', `0x${'ab'.repeat(40)}`] as `0x${string}`[]) {
    const ret = encodeAbiParameters([{ type: 'bytes' }], [out]);
    assert.equal(w.decodeBytes(ret), out.slice(2));
    assert.equal(decodeFunctionResult({ abi, functionName: 'eval', data: ret }), out);
  }
  const info = encodeAbiParameters([{ type: 'uint32' }, { type: 'uint32' }, { type: 'uint32' }, { type: 'uint32' }], [5, 1, 0, 12]);
  assert.deepEqual({ ...w.decodeInfo(info) }, { nIn: 5, nOut: 1, nState: 0, gateCount: 12 });
  assert.throws(() => w.decodeBytes('nothex'));
  assert.throws(() => w.decodeBytes('0x' + '00'.repeat(31) + '40'));
});

test('options validate untrusted attributes', () => {
  const w = load();
  const o = w.options({ circuit: '8', inputs: '1 1 0 0 1' });
  assert.equal(o.inputs, '11001');
  assert.deepEqual([...(o.labels as string[])], ['No-Go', 'Go']);
  assert.throws(() => w.options({ circuit: '8"><img src=x onerror=alert(1)>' }));
  assert.throws(() => w.options({ circuit: '8', inputs: '12' }));
  assert.throws(() => w.options({ circuit: '8', rpc: 'javascript:alert(1)' }));
  assert.throws(() => w.options({ circuit: '8', rpc: 'http://evil.example' }));
  assert.throws(() => w.options({ circuit: '8', circuits: '0x123' }));
  assert.equal(w.options({ circuit: '8', rpc: 'http://127.0.0.1:8545' }).rpc, 'http://127.0.0.1:8545');
});
