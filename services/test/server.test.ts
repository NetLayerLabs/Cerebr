import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { verifyMessage } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { clientIp, createApi, rateKey, type ApiOptions } from '../src/api/server.ts';
import { WebhookStore } from '../src/api/webhooks.ts';
import type { ChainReader } from '../src/shared/reader.ts';

const account = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const AGENT = '0x3d736c6419dCa667a351907578b68717Cd6e3340';

const reader: ChainReader = {
  circuitInfo: async (id) => {
    if (id === 404n) throw new Error('execution reverted with the following reason:\nno circuit');
    if (id === 16n) return { nIn: 16, nOut: 8, nState: 0, gateCount: 40 };
    return id === 9n ? { nIn: 2, nOut: 1, nState: 1, gateCount: 4 } : { nIn: 5, nOut: 1, nState: 0, gateCount: 12 };
  },
  // a wide circuit insists on full-width inputs (2 bytes for 16 pins), like the contract
  evalCircuit: async (id, hex) => (id === 16n ? (hex.length === 6 ? '0x2a' : (() => { throw new Error('execution reverted with the following reason:\nbad input length'); })()) : hex === '0x13' ? '0x01' : '0x00'),
  ownerOf: async () => account.address,
  priceOf: async () => 250_000n,
  oracleStats: async () => ({ calls: 3n, revenue: 750_000n }),
  isSubscribed: async (_p, u) => u.toLowerCase() === account.address.toLowerCase(),
  latestDecision: async () => ({ seq: 7n, blockNumber: 1000n, timestamp: 1_790_000_000n, inputs: 0b00111, outputs: 1, basefee: 1n, ema: 1n, verdict: 1, reason: 0, viaBrainWallet: false }),
  verifyMessage: (a) => verifyMessage(a),
};

async function withServer(fn: (base: string) => Promise<void>, extra: Partial<ApiOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cerebr-api-'));
  const server = createApi({ reader, store: new WebhookStore(join(dir, 'w.json')), agent: AGENT, signalPlanId: 1n, ...extra });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await fn(base);
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('health, ask, models', async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/v1/health`)).status, 200);
    const ask = await (await fetch(`${base}/v1/ask/8?bits=11001`)).json() as any;
    assert.equal(ask.inputsHex, '0x13');
    assert.equal(ask.outputBits, '1');
    assert.equal((await fetch(`${base}/v1/ask/8?bits=2`)).status, 400);
    assert.equal((await fetch(`${base}/v1/ask/8?bits=111111`)).status, 400);
    assert.equal((await fetch(`${base}/v1/ask/9?bits=1`)).status, 422);
    assert.equal((await fetch(`${base}/v1/ask/abc?bits=1`)).status, 400);
    const card = await (await fetch(`${base}/v1/models/8`)).json() as any;
    assert.equal(card.gates, 12);
    assert.equal(card.priceUsdtBaseUnits, '250000');
    assert.deepEqual(card.stats, { calls: '3', revenue: '750000' });
    const wide = await (await fetch(`${base}/v1/ask/16?bits=1`)).json() as any;
    assert.equal(wide.inputsHex, '0x0100', 'short inputs are padded to nIn');
    assert.equal(wide.inputBits, '1000000000000000');
    assert.equal(wide.outputBits, '01010100');
    const missing = await fetch(`${base}/v1/models/404`);
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as any).error, 'no such circuit');
    assert.equal((await fetch(`${base}/nope`)).status, 404);
  });
});

async function signIn(base: string, acct = account): Promise<string> {
  const n = await (await fetch(`${base}/v1/auth/nonce?address=${acct.address}`)).json() as any;
  const signature = await acct.signMessage({ message: n.message });
  const r = await fetch(`${base}/v1/auth`, { method: 'POST', body: JSON.stringify({ message: n.message, signature }) });
  assert.equal(r.status, 200);
  const body = await r.json() as any;
  assert.equal(body.tokenType, 'Bearer');
  return body.token;
}

test('sign-in: nonce, exchange, and a signature cannot be exchanged twice', async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/v1/auth/nonce`)).status, 400);
    const n = await (await fetch(`${base}/v1/auth/nonce?address=${account.address}`)).json() as any;
    assert.match(n.message, /Chain ID: 196/);
    const signature = await account.signMessage({ message: n.message });
    const body = JSON.stringify({ message: n.message, signature });
    assert.equal((await fetch(`${base}/v1/auth`, { method: 'POST', body })).status, 200);
    const again = await fetch(`${base}/v1/auth`, { method: 'POST', body });
    assert.equal(again.status, 401);
    assert.match(((await again.json()) as any).error, /used or expired nonce/);
  });
});

test('signal and webhooks require a bearer token for a subscribed address', async () => {
  await withServer(async (base) => {
    const unauth = await fetch(`${base}/v1/signal`);
    assert.equal(unauth.status, 401);
    assert.match(((await unauth.json()) as any).nonce, /auth\/nonce/);
    assert.equal((await fetch(`${base}/v1/signal`, { headers: { authorization: 'Bearer cbr1.x.y' } })).status, 401);
    const headers = { authorization: `Bearer ${await signIn(base)}` };
    const signal = await (await fetch(`${base}/v1/signal`, { headers })).json() as any;
    assert.equal(signal.seq, '7');
    assert.equal(signal.verdict, 'Go');
    assert.equal(signal.pins.calm, true);

    const other = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
    assert.equal((await fetch(`${base}/v1/signal`, { headers: { authorization: `Bearer ${await signIn(base, other)}` } })).status, 402);

    const bad = await fetch(`${base}/v1/webhooks`, { method: 'POST', headers, body: JSON.stringify({ url: 'http://10.0.0.1/x' }) });
    assert.equal(bad.status, 400);
    const ok = await fetch(`${base}/v1/webhooks`, { method: 'POST', headers, body: JSON.stringify({ url: 'https://example.com/hook' }) });
    assert.equal(ok.status, 201);
    const hook = await ok.json() as any;
    assert.match(hook.secret, /^[0-9a-f]{48}$/);

    const dup = await fetch(`${base}/v1/webhooks`, { method: 'POST', headers, body: JSON.stringify({ url: 'https://example.com/hook' }) });
    assert.equal(dup.status, 409);
    const dupBody = await dup.json() as any;
    assert.equal(dupBody.secret, undefined, 'a duplicate never returns the secret');
    assert.equal(dupBody.id, hook.id);

    const rotated = await fetch(`${base}/v1/webhooks/${hook.id}/rotate`, { method: 'POST', headers });
    assert.equal(rotated.status, 200);
    const rb = await rotated.json() as any;
    assert.match(rb.secret, /^[0-9a-f]{48}$/);
    assert.notEqual(rb.secret, hook.secret);
    assert.equal((await fetch(`${base}/v1/webhooks/nope/rotate`, { method: 'POST', headers })).status, 404);

    const list = await (await fetch(`${base}/v1/webhooks`, { headers })).json() as any;
    assert.equal(list.webhooks.length, 1);
    assert.equal(list.webhooks[0].secret, undefined);
    assert.equal((await fetch(`${base}/v1/webhooks/${hook.id}`, { method: 'DELETE', headers })).status, 200);
    assert.equal((await fetch(`${base}/v1/webhooks`, { method: 'POST', headers, body: 'x'.repeat(5000) })).status, 413);
  });
});

test('bearer tokens expire after an hour', async () => {
  let t = Date.now();
  await withServer(async (base) => {
    const headers = { authorization: `Bearer ${await signIn(base)}` };
    assert.equal((await fetch(`${base}/v1/signal`, { headers })).status, 200);
    t += 60 * 60 * 1000 + 1;
    assert.equal((await fetch(`${base}/v1/signal`, { headers })).status, 401);
  }, { now: () => t });
});

test('clientIp honours X-Forwarded-For only with trustProxy and a loopback peer', () => {
  const req = (peer: string, xff?: string) => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: peer } });
  assert.equal(clientIp(req('127.0.0.1', '9.9.9.9'), false), '127.0.0.1');
  assert.equal(clientIp(req('127.0.0.1', '1.2.3.4, 9.9.9.9'), true), '9.9.9.9', 'last hop is the one nginx added');
  assert.equal(clientIp(req('::ffff:127.0.0.1', '9.9.9.9'), true), '9.9.9.9');
  assert.equal(clientIp(req('::1', '2001:db8::1'), true), '2001:db8::1');
  assert.equal(clientIp(req('203.0.113.5', '9.9.9.9'), true), '203.0.113.5', 'a remote peer cannot spoof');
  assert.equal(clientIp(req('127.0.0.1', 'not-an-ip'), true), '127.0.0.1');
  assert.equal(clientIp(req('127.0.0.1'), true), '127.0.0.1');
  assert.equal(rateKey('2001:db8:1:2:3:4:5:6'), rateKey('2001:db8:1:2:ffff::1'), 'IPv6 is limited per /64');
  assert.equal(rateKey('::ffff:9.9.9.9'), '9.9.9.9');
});

test('rate limit: per client behind a trusted proxy, windows expire per client', async () => {
  let t = 1_000_000;
  const get = (base: string, ip: string) => fetch(`${base}/v1/health`, { headers: { 'x-forwarded-for': ip } }).then((r) => r.status);
  await withServer(async (base) => {
    assert.equal(await get(base, '1.1.1.1'), 200);
    assert.equal(await get(base, '1.1.1.1'), 200);
    assert.equal(await get(base, '1.1.1.1'), 429);
    assert.equal(await get(base, '2.2.2.2'), 200, 'another client behind the same proxy has its own budget');
    t += 30_000;
    assert.equal(await get(base, '1.1.1.1'), 429, 'still inside the window');
    t += 30_001;
    assert.equal(await get(base, '1.1.1.1'), 200, 'window expired');
  }, { rateLimit: 2, trustProxy: true, now: () => t });
  await withServer(async (base) => {
    assert.equal(await get(base, '1.1.1.1'), 200);
    assert.equal(await get(base, '2.2.2.2'), 200);
    assert.equal(await get(base, '3.3.3.3'), 429, 'without TRUST_PROXY the header is ignored');
  }, { rateLimit: 2, now: () => t });
});
