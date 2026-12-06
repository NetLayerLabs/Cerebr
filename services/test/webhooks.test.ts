import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MAX_FAILURES, MAX_HOOKS_PER_OWNER, WebhookStore, deliverWebhook, guardedLookup, ipv6Groups, isPrivateHost, signBody, validateWebhookUrl } from '../src/api/webhooks.ts';
import { pollOnce } from '../src/api/poller.ts';
import type { ChainReader, Decision } from '../src/shared/reader.ts';

const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

function tmp(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'cerebr-hooks-'));
  return { dir, file: join(dir, 'sub', 'webhooks.json') };
}

test('validateWebhookUrl', () => {
  assert.deepEqual(validateWebhookUrl('https://example.com/hook'), { ok: true, url: 'https://example.com/hook' });
  assert.equal(validateWebhookUrl('http://example.com/hook').ok, false);
  assert.equal(validateWebhookUrl('ftp://example.com').ok, false);
  assert.equal(validateWebhookUrl('https://user:pw@example.com').ok, false);
  assert.equal(validateWebhookUrl('https://127.0.0.1/x').ok, false);
  assert.equal(validateWebhookUrl('https://localhost/x').ok, false);
  assert.equal(validateWebhookUrl('https://[::1]/x').ok, false);
  assert.equal(validateWebhookUrl('https://192.168.1.4/x').ok, false);
  assert.equal(validateWebhookUrl('not a url').ok, false);
  assert.equal(validateWebhookUrl(42).ok, false);
  assert.equal(validateWebhookUrl(`https://example.com/${'a'.repeat(600)}`).ok, false);
  assert.equal(validateWebhookUrl('http://127.0.0.1:9000/x', { allowPrivate: true }).ok, true);
});

test('isPrivateHost', () => {
  for (const h of ['10.0.0.1', '172.16.0.1', '172.31.255.255', '169.254.169.254', '100.64.0.1', '0.0.0.0', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', 'svc.internal']) assert.equal(isPrivateHost(h), true, h);
  for (const h of ['8.8.8.8', '172.32.0.1', 'example.com', '2001:4860::8888']) assert.equal(isPrivateHost(h), false, h);
});

test('isPrivateHost: benchmarking, IETF, NAT64, site-local and other special ranges', () => {
  const blocked = [
    '198.18.0.1', '198.19.255.254', '192.0.0.8', '192.0.2.1', '198.51.100.1', '203.0.113.9', '224.0.0.1', '255.255.255.255',
    '64:ff9b::a9fe:a9fe', '64:ff9b::169.254.169.254', '64:ff9b:1::1', 'fec0::1', 'feff::1', 'febf::1', '::', '::1', '::127.0.0.1',
    '[::ffff:7f00:1]', '::ffff:10.0.0.1', 'ff02::1', '2001:db8::1', '2002:7f00:1::', '::ffff:0:7f00:1', '::ffff:0:10.0.0.1', '[::ffff:0:a9fe:a9fe]', '::ffff:0:808:808', '100::1', 'fe80::1%eth0', 'printer.local', 'router.home.arpa', 'localhost.',
  ];
  for (const h of blocked) assert.equal(isPrivateHost(h), true, h);
  for (const h of ['198.17.255.255', '198.20.0.1', '192.0.1.1', '1.1.1.1', '2606:4700::1111', '64:ff9a::1', 'fe00::1']) assert.equal(isPrivateHost(h), false, h);
  assert.deepEqual(ipv6Groups('64:ff9b::1.2.3.4'), [0x64, 0xff9b, 0, 0, 0, 0, 0x102, 0x304]);
  assert.equal(ipv6Groups('1::2::3'), null);
});

test('validateWebhookUrl normalises numeric IPv4 forms before the check', () => {
  assert.equal(validateWebhookUrl('https://2130706433/x').ok, false); // 127.0.0.1
  assert.equal(validateWebhookUrl('https://0x7f.1/x').ok, false);
  assert.equal(validateWebhookUrl('https://[64:ff9b::7f00:1]/x').ok, false);
  assert.equal(validateWebhookUrl('https://198.18.0.1/x').ok, false);
});

test('guardedLookup refuses a name that resolves to a private address (the address connected to)', async () => {
  const one = await new Promise<{ err: NodeJS.ErrnoException | null }>((r) => guardedLookup('localhost', {}, (err) => r({ err })));
  assert.equal(one.err?.code, 'EPRIVATE');
  const all = await new Promise<{ err: NodeJS.ErrnoException | null }>((r) => guardedLookup('localhost', { all: true }, (err) => r({ err })));
  assert.equal(all.err?.code, 'EPRIVATE');
  const cbOnly = await new Promise<{ err: NodeJS.ErrnoException | null }>((r) => guardedLookup('localhost', ((err: NodeJS.ErrnoException | null) => r({ err })) as never));
  assert.equal(cbOnly.err?.code, 'EPRIVATE');
});

test('deliverWebhook: https only, private hosts refused, private allowed only with allowPrivate', async () => {
  let got = '';
  const server = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      got = b;
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  try {
    assert.equal(await deliverWebhook(`http://127.0.0.1:${port}/h`, '{}', {}), 0, 'plain http refused');
    assert.equal(await deliverWebhook(`https://127.0.0.1:${port}/h`, '{}', {}), 0, 'private literal refused');
    assert.equal(await deliverWebhook(`https://localhost:${port}/h`, '{}', {}), 0, 'private name refused');
    assert.equal(await deliverWebhook('not a url', '{}', {}), 0);
    assert.equal(got, '');
    assert.equal(await deliverWebhook(`http://127.0.0.1:${port}/h`, '{"a":1}', { 'content-type': 'application/json' }, { allowPrivate: true }), 204);
    assert.equal(got, '{"a":1}');
  } finally {
    server.close();
  }
});

test('store: add, dedupe, list per owner, persist and reload', () => {
  const { dir, file } = tmp();
  try {
    const s = new WebhookStore(file);
    const a1 = s.add(A, 'https://a.example/1');
    assert.equal(a1.created, true);
    assert.match(a1.hook.secret, /^[0-9a-f]{48}$/);
    assert.equal(a1.hook.owner, A.toLowerCase());
    const again = s.add(A.toLowerCase(), 'https://a.example/1');
    assert.equal(again.created, false);
    assert.equal(again.hook.id, a1.hook.id);
    s.add(B, 'https://b.example/1');
    assert.equal(s.list(A).length, 1);
    assert.equal(s.list().length, 2);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const reloaded = new WebhookStore(file);
    assert.equal(reloaded.list().length, 2);
    assert.equal(reloaded.list(B)[0].url, 'https://b.example/1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('store: per-owner cap, remove only own hooks', () => {
  const { dir, file } = tmp();
  try {
    const s = new WebhookStore(file);
    const ids: string[] = [];
    for (let i = 0; i < MAX_HOOKS_PER_OWNER; i++) ids.push(s.add(A, `https://a.example/${i}`).hook.id);
    assert.throws(() => s.add(A, 'https://a.example/extra'), /at most/);
    assert.equal(s.remove(B, ids[0]), false);
    assert.equal(s.remove(A, ids[0]), true);
    assert.equal(s.list(A).length, MAX_HOOKS_PER_OWNER - 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('store: failures drop a hook, success resets the count, lastSeq persists', () => {
  const { dir, file } = tmp();
  try {
    const s = new WebhookStore(file);
    const { hook } = s.add(A, 'https://a.example/1');
    for (let i = 0; i < MAX_FAILURES - 1; i++) s.recordDelivery(hook.id, false);
    s.recordDelivery(hook.id, true);
    assert.equal(s.list()[0].failures, 0);
    for (let i = 0; i < MAX_FAILURES; i++) s.recordDelivery(hook.id, false);
    assert.equal(s.list().length, 0);
    assert.equal(s.lastSeq, null);
    s.setLastSeq(42n);
    assert.equal(new WebhookStore(file).lastSeq, 42n);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).lastSeq, '42');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('signBody is HMAC-SHA256 hex', () => {
  assert.equal(signBody('k', 'body'), createHmac('sha256', 'k').update('body').digest('hex'));
});

function decision(seq: bigint): Decision {
  return { seq, blockNumber: 100n + seq, timestamp: 1_790_000_000n, inputs: 0b00111, outputs: 1, basefee: 1n, ema: 1n, verdict: 1, reason: 0, viaBrainWallet: false };
}

test('pollOnce: first run only records, then delivers signed bodies to active subscribers', async () => {
  const { dir, file } = tmp();
  try {
    const store = new WebhookStore(file);
    const hA = store.add(A, 'http://127.0.0.1:1/a').hook;
    store.add(B, 'http://127.0.0.1:1/b');
    let current = decision(5n);
    const reader = {
      latestDecision: async () => current,
      isSubscribed: async (_p: bigint, u: string) => u.toLowerCase() === A.toLowerCase(),
    } as unknown as ChainReader;
    const sent: { url: string; body: string; sig: string }[] = [];
    const deliver = async (url: string, body: string, headers: Record<string, string>) => {
      sent.push({ url, body, sig: headers['x-cerebr-signature'] });
      return 200;
    };
    const o = { reader, store, agent: A as `0x${string}`, signalPlanId: 1n, allowPrivateWebhooks: true, intervalSec: 30, deliver };
    assert.equal(await pollOnce(o), 0);
    assert.equal(store.lastSeq, 5n);
    assert.equal(await pollOnce(o), 0); // same seq
    current = decision(6n);
    assert.equal(await pollOnce(o), 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, 'http://127.0.0.1:1/a');
    assert.equal(sent[0].sig, signBody(hA.secret, sent[0].body));
    const body = JSON.parse(sent[0].body);
    assert.equal(body.decision.seq, '6');
    assert.equal(body.decision.verdict, 'Go');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('store: rotate replaces the secret only for the owner', () => {
  const { dir, file } = tmp();
  try {
    const s = new WebhookStore(file);
    const { hook } = s.add(A, 'https://a.example/1');
    assert.equal(s.rotate(B, hook.id), null);
    const r = s.rotate(A, hook.id)!;
    assert.notEqual(r.secret, hook.secret);
    assert.equal(new WebhookStore(file).list(A)[0].secret, r.secret);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
