import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { pad, toHex, verifyMessage, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createApi } from '../src/api/server.ts';
import { WebhookStore } from '../src/api/webhooks.ts';
import {
  TXHASH_SCHEME, USDT0_DOMAIN, UsedPayments, X402Service, XLAYER_USDT, XLAYER_USDT0, decodePaymentHeader,
  transferWithAuthorizationTypes, txhashPaymentMessage, x402FromEnv, x402FromEnvSafe, type Authorization, type TxReceiptLite, type X402Chain,
} from '../src/api/x402.ts';
import type { ChainReader } from '../src/shared/reader.ts';

// anvil test accounts, never funded on mainnet
const payer = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const thief = privateKeyToAccount('0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a');
const PAY_TO: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const AGENT = '0x3d736c6419dCa667a351907578b68717Cd6e3340';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const NOW = 1_796_000_000_000;
const nowSec = NOW / 1000;

let evals = 0;
const reader: ChainReader = {
  circuitInfo: async (id) => {
    if (id === 404n) throw new Error('execution reverted with the following reason:\nno circuit');
    return id === 9n ? { nIn: 2, nOut: 1, nState: 1, gateCount: 4 } : { nIn: 5, nOut: 1, nState: 0, gateCount: 12 };
  },
  evalCircuit: async (id, hex) => {
    if (id === 77n) throw new Error('execution reverted with the following reason:\nrpc down');
    evals++;
    return hex === '0x13' ? '0x01' : '0x00';
  },
  ownerOf: async () => PAY_TO,
  latestDecision: async () => null,
  verifyMessage: (a) => verifyMessage(a),
};

const hash = (n: number) => pad(toHex(n), { size: 32 });
const topicAddr = (a: Address) => pad(a.toLowerCase() as Hex, { size: 32 });
function transferLog(token: Address, from: Address, to: Address, value: bigint) {
  return { address: token, topics: [TRANSFER, topicAddr(from), topicAddr(to)] as Hex[], data: pad(toHex(value), { size: 32 }) };
}

function fakeChain(over: Partial<X402Chain> = {}) {
  const receipts = new Map<string, TxReceiptLite>();
  const settled: { token: Address; auth: Authorization; signature: Hex }[] = [];
  const chain: X402Chain = {
    getReceipt: async (h) => receipts.get(h.toLowerCase()) ?? null,
    // block 1: two hours old; block 50: a minute before the nonce; everything else: mined right after it
    blockTimestamp: async (n) => (n === 1n ? BigInt(nowSec - 7200) : n === 50n ? BigInt(nowSec - 60) : BigInt(nowSec + 2)),
    authorizationUsed: async () => false,
    balanceOf: async () => 5_000_000n,
    ...over,
  };
  return { chain, receipts, settled };
}

async function withApi(svc: X402Service | null, fn: (base: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'cerebr-x402-'));
  const server = createApi({ reader, store: new WebhookStore(join(dir, 'w.json')), agent: AGENT, x402: svc, now: () => NOW });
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

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64');
const unb64 = (v: string | null) => JSON.parse(Buffer.from(v ?? '', 'base64').toString('utf8'));

type Signer = typeof payer;
/** The txhash client flow: GET without payment, read the nonce from the 402, sign the message, build X-PAYMENT. */
async function txPayment(url: string, txHash: Hex, signer: Signer = payer, over: Record<string, unknown> = {}) {
  const r = await fetch(url);
  assert.equal(r.status, 402);
  const body = await r.json() as any;
  const extra = body.accepts.find((a: any) => a.scheme === TXHASH_SCHEME).extra;
  const message = txhashPaymentMessage({ txHash, nonce: extra.nonce, path: extra.path, bits: extra.bits });
  assert.equal(message, extra.sign.message.replace('<tx hash>', txHash.toLowerCase()));
  const signature = await signer.signMessage({ message });
  const payload = { txHash, nonce: extra.nonce, signature, ...over };
  return { header: b64({ x402Version: 2, accepted: { scheme: TXHASH_SCHEME, network: 'eip155:196' }, payload }), payload, extra };
}
const xp = (header: string) => ({ headers: { 'x-payment': header } });

test('no payment: HTTP 402 with a standard x402 v2 PaymentRequired in body and header', async () => {
  const { chain } = fakeChain();
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  await withApi(svc, async (base) => {
    const r = await fetch(`${base}/v1/x402/ask/8?bits=11001`);
    assert.equal(r.status, 402);
    const body = await r.json() as any;
    assert.deepEqual(unb64(r.headers.get('payment-required')), body);
    assert.match(r.headers.get('access-control-expose-headers') ?? '', /PAYMENT-REQUIRED/);
    assert.equal(body.x402Version, 2);
    assert.equal(body.resource.url, 'https://cerebr.xyz/v1/x402/ask/8?bits=11001');
    // no relayer: only the fallback scheme, clearly labelled
    assert.deepEqual(body.accepts.map((a: any) => a.scheme), [TXHASH_SCHEME]);
    const a = body.accepts[0];
    assert.equal(a.network, 'eip155:196');
    assert.equal(a.asset, XLAYER_USDT);
    assert.equal(a.payTo, PAY_TO);
    assert.equal(a.amount, '10000');
    assert.equal(a.extra.standard, false);
    assert.equal(a.extra.security, 'best-effort');
    assert.match(a.extra.nonce, /^\d+\.[0-9a-f]{32}\.[0-9a-f]{64}$/);
    assert.equal(a.extra.path, '/v1/x402/ask/8');
    assert.equal(a.extra.bits, '11001');
    assert.equal(a.extra.nonceExpiresAt, nowSec + 600);
    assert.match(a.extra.sign.message, /Nonce: .*\nPath: \/v1\/x402\/ask\/8\nBits: 11001/);
    assert.match(body.extensions.cerebr.info.why, /no EIP-3009/);
    // every 402 carries a fresh nonce
    const again = await (await fetch(`${base}/v1/x402/ask/8?bits=11001`)).json() as any;
    assert.notEqual(again.accepts[0].extra.nonce, a.extra.nonce);
    assert.equal(evals, 0);
  });
});

test('the request is validated before any payment is asked for', async () => {
  const { chain } = fakeChain();
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  await withApi(svc, async (base) => {
    assert.equal((await fetch(`${base}/v1/x402/ask/abc?bits=1`)).status, 400);
    assert.equal((await fetch(`${base}/v1/x402/ask/8?bits=2`)).status, 400);
    assert.equal((await fetch(`${base}/v1/x402/ask/8?bits=111111`)).status, 400);
    assert.equal((await fetch(`${base}/v1/x402/ask/9?bits=1`)).status, 422);
    assert.equal((await fetch(`${base}/v1/x402/ask/404?bits=1`)).status, 404);
  });
  await withApi(null, async (base) => {
    assert.equal((await fetch(`${base}/v1/x402/ask/8?bits=1`)).status, 503);
    assert.equal(((await (await fetch(`${base}/v1/health`)).json()) as any).x402, null);
  });
});

test('cerebr-txhash: a signed USDT transfer pays for exactly one verdict', async () => {
  const { chain, receipts } = fakeChain();
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  const good = hash(0xaa);
  receipts.set(good, { status: 'success', blockNumber: 100n, logs: [transferLog(XLAYER_USDT, payer.address, PAY_TO, 10_000n)] });
  await withApi(svc, async (base) => {
    const url = `${base}/v1/x402/ask/8?bits=11001`;
    const before = evals;
    const p = await txPayment(url, good);
    const r = await fetch(url, xp(p.header));
    assert.equal(r.status, 200);
    const body = await r.json() as any;
    assert.equal(body.outputBits, '1');
    assert.equal(body.inputsHex, '0x13');
    assert.equal(body.payment.scheme, TXHASH_SCHEME);
    assert.equal(body.payment.payer, payer.address);
    const settle = unb64(r.headers.get('payment-response'));
    assert.deepEqual(settle, { success: true, transaction: good, network: 'eip155:196', payer: payer.address });
    assert.equal(r.headers.get('x-payment-response'), r.headers.get('payment-response'));
    assert.equal(evals, before + 1);

    // single use: the same proof again (standard header), and the same hash with a fresh nonce
    const again = await fetch(url, { headers: { 'payment-signature': p.header } });
    assert.equal(again.status, 402);
    assert.match(((await again.json()) as any).error, /already used/);
    const fresh = await txPayment(url, good);
    assert.match(((await (await fetch(url, xp(fresh.header))).json()) as any).error, /already used/);
    assert.equal(evals, before + 1);
  });
});

test('cerebr-txhash: a watcher cannot spend someone else\'s transfer (adversarial review PoC)', async () => {
  const { chain, receipts } = fakeChain();
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  const victimTx = hash(0x11);
  receipts.set(victimTx, { status: 'success', blockNumber: 100n, logs: [transferLog(XLAYER_USDT, payer.address, PAY_TO, 10_000n)] });
  await withApi(svc, async (base) => {
    const url = `${base}/v1/x402/ask/1?bits=11`;
    // the old exploit: replay the bare hash seen onchain
    const bare = await fetch(url, xp(victimTx));
    assert.equal(bare.status, 402);
    assert.match(((await bare.json()) as any).error, /nonce/);
    // with its own nonce and its own signature: the signer is not the transfer's sender
    const stolen = await txPayment(url, victimTx, thief);
    const t = await fetch(url, xp(stolen.header));
    assert.equal(t.status, 402);
    assert.match(((await t.json()) as any).error, /does not match the sender/);
    // a forged payload claiming the victim's signature from another request does not help either
    const v1 = await txPayment(url, victimTx);
    const swapped = await txPayment(url, victimTx, thief, { signature: v1.payload.signature });
    assert.match(((await (await fetch(url, xp(swapped.header))).json()) as any).error, /does not match the sender|bad signature/);
    // the victim still gets its verdict
    const mine = await txPayment(url, victimTx);
    assert.equal((await fetch(url, xp(mine.header))).status, 200);
  });
});

test('cerebr-txhash: the nonce is bound to path and bits, single use, short lived, and older transfers are refused', async () => {
  let now = NOW;
  const { chain, receipts } = fakeChain();
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => now), now: () => now });
  for (const n of [0x21, 0x22, 0x23, 0x24]) receipts.set(hash(n), { status: 'success', blockNumber: 100n, logs: [transferLog(XLAYER_USDT, payer.address, PAY_TO, 10_000n)] });
  receipts.set(hash(0x25), { status: 'success', blockNumber: 50n, logs: [transferLog(XLAYER_USDT, payer.address, PAY_TO, 10_000n)] });
  await withApi(svc, async (base) => {
    const url8 = `${base}/v1/x402/ask/8?bits=11001`;
    // a nonce issued for other bits or another circuit is refused
    const other = await txPayment(`${base}/v1/x402/ask/8?bits=00001`, hash(0x21));
    const signedFor8 = txhashPaymentMessage({ txHash: hash(0x21), nonce: other.extra.nonce, path: '/v1/x402/ask/8', bits: '11001' });
    const relabel = b64({ x402Version: 2, accepted: { scheme: TXHASH_SCHEME, network: 'eip155:196' }, payload: { txHash: hash(0x21), nonce: other.extra.nonce, signature: await payer.signMessage({ message: signedFor8 }) } });
    assert.match(((await (await fetch(url8, xp(relabel))).json()) as any).error, /not issued for this path and bits/);
    const c9 = await txPayment(`${base}/v1/x402/ask/7?bits=11001`, hash(0x21));
    assert.match(((await (await fetch(url8, xp(c9.header))).json()) as any).error, /not issued/);
    // a tampered nonce
    const t = await txPayment(url8, hash(0x21));
    const bad = t.extra.nonce.replace(/.$/, (c: string) => (c === '0' ? '1' : '0'));
    assert.match(((await (await fetch(url8, xp(b64({ x402Version: 2, accepted: { scheme: TXHASH_SCHEME }, payload: { ...t.payload, nonce: bad } })))).json()) as any).error, /not issued/);
    // missing signature
    assert.match(((await (await fetch(url8, xp(b64({ x402Version: 2, accepted: { scheme: TXHASH_SCHEME }, payload: { txHash: hash(0x21), nonce: t.extra.nonce } })))).json()) as any).error, /needs signature/);
    // single use: one nonce cannot buy two verdicts with two transfers
    const a = await txPayment(url8, hash(0x21));
    assert.equal((await fetch(url8, xp(a.header))).status, 200);
    const msg = txhashPaymentMessage({ txHash: hash(0x22), nonce: a.extra.nonce, path: a.extra.path, bits: a.extra.bits });
    const reuse = b64({ x402Version: 2, accepted: { scheme: TXHASH_SCHEME }, payload: { txHash: hash(0x22), nonce: a.extra.nonce, signature: await payer.signMessage({ message: msg }) } });
    assert.match(((await (await fetch(url8, xp(reuse))).json()) as any).error, /nonce was already used/);
    // a transfer mined before the nonce was issued is refused
    const old = await txPayment(url8, hash(0x25));
    assert.match(((await (await fetch(url8, xp(old.header))).json()) as any).error, /older than the payment nonce/);
    // expiry
    const late = await txPayment(url8, hash(0x23));
    now = NOW + 601_000;
    assert.match(((await (await fetch(url8, xp(late.header))).json()) as any).error, /nonce expired/);
    now = NOW;
    assert.equal((await fetch(url8, xp((await txPayment(url8, hash(0x23))).header))).status, 200);
  });
});

test('cerebr-txhash rejects wrong token, payee, amount, reverted, old and unknown transactions', async () => {
  const { chain, receipts } = fakeChain();
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  const other: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
  receipts.set(hash(1), { status: 'success', blockNumber: 100n, logs: [transferLog(XLAYER_USDT0, payer.address, PAY_TO, 10_000n)] });
  receipts.set(hash(2), { status: 'success', blockNumber: 100n, logs: [transferLog(XLAYER_USDT, payer.address, other, 10_000n)] });
  receipts.set(hash(3), { status: 'success', blockNumber: 100n, logs: [transferLog(XLAYER_USDT, payer.address, PAY_TO, 9_999n)] });
  receipts.set(hash(4), { status: 'reverted', blockNumber: 100n, logs: [] });
  receipts.set(hash(5), { status: 'success', blockNumber: 1n, logs: [transferLog(XLAYER_USDT, payer.address, PAY_TO, 10_000n)] });
  const cases: [Hex, RegExp][] = [
    [hash(1), /no USDT/], [hash(2), /no USDT/], [hash(3), /below the price/], [hash(4), /reverted/], [hash(5), /older than/], [hash(6), /not found/],
  ];
  await withApi(svc, async (base) => {
    const url = `${base}/v1/x402/ask/8?bits=11001`;
    for (const [h, re] of cases) {
      const r = await fetch(url, xp((await txPayment(url, h)).header));
      assert.equal(r.status, 402, h);
      assert.match(((await r.json()) as any).error, re);
    }
    // a rejected hash is not burned: once mined it works
    receipts.set(hash(6), { status: 'success', blockNumber: 100n, logs: [transferLog(XLAYER_USDT, payer.address, PAY_TO, 20_000n)] });
    assert.equal((await fetch(url, xp((await txPayment(url, hash(6))).header))).status, 200);
    assert.equal((await fetch(`${base}/v1/x402/ask/8?bits=1`, xp('not a payment'))).status, 402);
    const wrongNet = b64({ x402Version: 2, accepted: { scheme: TXHASH_SCHEME, network: 'eip155:1' }, payload: { txHash: hash(7) } });
    assert.match(((await (await fetch(`${base}/v1/x402/ask/8?bits=1`, xp(wrongNet))).json()) as any).error, /unsupported network/);
    // exact is refused without a relayer
    const exact = b64({ x402Version: 2, accepted: { scheme: 'exact', network: 'eip155:196' }, payload: {} });
    assert.match(((await (await fetch(`${base}/v1/x402/ask/8?bits=1`, xp(exact))).json()) as any).error, /not enabled/);
  });
});

test('cerebr-txhash: a failed eval does not consume the payment', async () => {
  const { chain, receipts } = fakeChain();
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  receipts.set(hash(9), { status: 'success', blockNumber: 100n, logs: [transferLog(XLAYER_USDT, payer.address, PAY_TO, 10_000n)] });
  await withApi(svc, async (base) => {
    const p77 = await txPayment(`${base}/v1/x402/ask/77?bits=1`, hash(9));
    assert.equal((await fetch(`${base}/v1/x402/ask/77?bits=1`, xp(p77.header))).status, 502);
    // the same nonce and hash still work (nothing was consumed)
    assert.equal(((await (await fetch(`${base}/v1/x402/ask/77?bits=1`, xp(p77.header))).json()) as any).error.includes('already used'), false);
    assert.equal((await fetch(`${base}/v1/x402/ask/8?bits=1`, xp((await txPayment(`${base}/v1/x402/ask/8?bits=1`, hash(9))).header))).status, 200);
  });
});

test('used payments survive a restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cerebr-x402-store-'));
  try {
    const file = join(dir, 'used.json');
    const a = new UsedPayments(file, () => NOW);
    assert.equal(a.reserve('tx:1'), true);
    assert.equal(a.reserve('tx:1'), false);
    a.commit('tx:1', NOW + 60_000);
    assert.equal(a.reserve('tx:2'), true);
    a.release('tx:2');
    const b = new UsedPayments(file, () => NOW);
    assert.equal(b.has('tx:1'), true);
    assert.equal(b.has('tx:2'), false);
    assert.equal(new UsedPayments(file, () => NOW + 120_000).has('tx:1'), false); // expired entries are dropped
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function signAuth(over: Partial<{ to: Address; value: bigint; validAfter: bigint; validBefore: bigint; nonce: Hex }> = {}) {
  const m = { from: payer.address, to: PAY_TO, value: 10_000n, validAfter: 0n, validBefore: BigInt(nowSec + 300), nonce: hash(0x1234), ...over };
  const signature = await payer.signTypedData({
    domain: { ...USDT0_DOMAIN, chainId: 196, verifyingContract: XLAYER_USDT0 },
    types: transferWithAuthorizationTypes, primaryType: 'TransferWithAuthorization', message: m,
  });
  const authorization = { from: m.from, to: m.to, value: m.value.toString(), validAfter: m.validAfter.toString(), validBefore: m.validBefore.toString(), nonce: m.nonce };
  return { signature, authorization };
}

const exactHeader = (payload: unknown) => b64({
  x402Version: 2,
  accepted: { scheme: 'exact', network: 'eip155:196', asset: XLAYER_USDT0, payTo: PAY_TO, amount: '10000' },
  payload,
});

test('exact (EIP-3009, USD₮0): offered only with a relayer, verified locally, settled once', async () => {
  const { chain, settled } = fakeChain({});
  chain.settleAuthorization = async (token, auth, signature) => {
    settled.push({ token, auth, signature });
    return hash(0xbeef);
  };
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  await withApi(svc, async (base) => {
    const req = await (await fetch(`${base}/v1/x402/ask/8?bits=11001`)).json() as any;
    assert.deepEqual(req.accepts.map((a: any) => a.scheme), ['exact', TXHASH_SCHEME]);
    assert.equal(req.accepts[0].asset, XLAYER_USDT0);
    assert.deepEqual([req.accepts[0].extra.name, req.accepts[0].extra.version], ['USD₮0', '1']);

    const ok = await signAuth();
    const r = await fetch(`${base}/v1/x402/ask/8?bits=11001`, { headers: { 'payment-signature': exactHeader(ok) } });
    assert.equal(r.status, 200);
    const body = await r.json() as any;
    assert.equal(body.outputBits, '1');
    assert.equal(body.payment.scheme, 'exact');
    assert.equal(unb64(r.headers.get('payment-response')).transaction, hash(0xbeef));
    assert.equal(settled.length, 1);
    assert.equal(settled[0].token, XLAYER_USDT0);
    assert.equal(settled[0].auth.from, payer.address);

    const replay = await fetch(`${base}/v1/x402/ask/8?bits=11001`, { headers: { 'payment-signature': exactHeader(ok) } });
    assert.equal(replay.status, 402);
    assert.equal(settled.length, 1);

    const bad: [unknown, RegExp][] = [
      [await signAuth({ nonce: hash(1), to: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' }), /must pay/],
      [await signAuth({ nonce: hash(2), value: 9_999n }), /below the price/],
      [await signAuth({ nonce: hash(3), validBefore: BigInt(nowSec + 10) }), /expires too soon/],
      [await signAuth({ nonce: hash(4), validAfter: BigInt(nowSec + 100) }), /not valid yet/],
      [{ ...(await signAuth({ nonce: hash(5) })), authorization: { ...(await signAuth({ nonce: hash(5) })).authorization, value: '20000' } }, /does not match/],
      [{ authorization: ok.authorization, signature: '0x1234' }, /65-byte/],
    ];
    for (const [payload, re] of bad) {
      const x = await fetch(`${base}/v1/x402/ask/8?bits=11001`, { headers: { 'x-payment': exactHeader(payload) } });
      assert.equal(x.status, 402);
      assert.match(((await x.json()) as any).error, re);
    }
    assert.equal(settled.length, 1);
  });
});

test('exact: onchain nonce, balance and settlement failures are refused without consuming the authorization', async () => {
  let used = true;
  let balance = 0n;
  let fail = true;
  const { chain } = fakeChain({ authorizationUsed: async () => used, balanceOf: async () => balance });
  chain.settleAuthorization = async () => {
    if (fail) throw new Error('execution reverted with the following reason:\nFiatTokenV2: invalid signature');
    return hash(0xcafe);
  };
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  const ok = await signAuth({ nonce: hash(0x77) });
  await withApi(svc, async (base) => {
    const go = () => fetch(`${base}/v1/x402/ask/8?bits=11001`, { headers: { 'payment-signature': exactHeader(ok) } });
    assert.match(((await (await go()).json()) as any).error, /already used onchain/);
    used = false;
    assert.match(((await (await go()).json()) as any).error, /insufficient/);
    balance = 10_000n;
    assert.match(((await (await go()).json()) as any).error, /settlement failed/);
    fail = false;
    assert.equal((await go()).status, 200);
  });
});

test('exact: concurrent authorizations from one payer cannot overspend, and settlements never overlap', async () => {
  let active = 0;
  let maxActive = 0;
  let n = 0;
  let balance = 15_000n; // enough for one 0.01 verdict, not two
  const { chain } = fakeChain({ balanceOf: async () => balance });
  chain.settleAuthorization = async (_t, auth) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 20));
    balance -= BigInt(auth.value);
    active--;
    return hash(0xd000 + n++);
  };
  const svc = new X402Service({ payTo: PAY_TO, chain, used: new UsedPayments(undefined, () => NOW), now: () => NOW });
  const a = await signAuth({ nonce: hash(0xa1) });
  const b = await signAuth({ nonce: hash(0xa2) });
  await withApi(svc, async (base) => {
    const url = `${base}/v1/x402/ask/8?bits=11001`;
    const rs = await Promise.all([a, b].map((x) => fetch(url, { headers: { 'payment-signature': exactHeader(x) } })));
    const codes = rs.map((r) => r.status).sort();
    assert.deepEqual(codes, [200, 402]);
    const refused = await rs.find((r) => r.status === 402)!.json() as any;
    assert.match(refused.error, /insufficient/);
    assert.equal(n, 1);
    // the reservation is released afterwards: a top-up makes the second one go through
    balance += 10_000n;
    assert.equal((await fetch(url, { headers: { 'payment-signature': exactHeader(rs[0].status === 402 ? a : b) } })).status, 200);
    // different payers settle one at a time through the queue
    balance = 1_000_000n;
    const c = await signAuth({ nonce: hash(0xa3) });
    const d = await signAuth({ nonce: hash(0xa4) });
    const e = await signAuth({ nonce: hash(0xa5) });
    const many = await Promise.all([c, d, e].map((x) => fetch(url, { headers: { 'payment-signature': exactHeader(x) } })));
    assert.deepEqual(many.map((r) => r.status), [200, 200, 200]);
    assert.equal(maxActive, 1);
  });
});

test('payment header decoding and env config', () => {
  assert.deepEqual((decodePaymentHeader(hash(1)) as any).payload, { txHash: hash(1) });
  assert.equal((decodePaymentHeader('{"x402Version":2}') as any).x402Version, 2);
  assert.equal(decodePaymentHeader(b64([1, 2])), null);
  assert.equal(decodePaymentHeader(''), null);
  assert.equal(x402FromEnv({}), null);
  const env: NodeJS.ProcessEnv = { X402_PAY_TO: PAY_TO, X402_PRICE: '25000', X402_STORE: join(tmpdir(), 'cerebr-x402-env-never-written.json'), RPC_URL: 'http://127.0.0.1:1' };
  const svc = x402FromEnv(env)!;
  assert.equal(svc.price, 25_000n);
  assert.equal(svc.exactEnabled, false);
  assert.equal(svc.nonceTtlSec, 600);
  const key = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
  const withKey: NodeJS.ProcessEnv = { ...env, RELAYER_KEY: key, X402_NONCE_SECRET: 'ab'.repeat(32), X402_NONCE_TTL_SEC: '120' };
  const k = x402FromEnv(withKey)!;
  assert.equal(k.exactEnabled, true);
  assert.equal(k.nonceTtlSec, 120);
  assert.equal(withKey.RELAYER_KEY, key); // x402FromEnv only reads the environment
  assert.throws(() => x402FromEnv({ X402_PAY_TO: 'nope' }));
  assert.throws(() => x402FromEnv({ X402_PAY_TO: PAY_TO, RELAYER_KEY: '0x12' }));
  assert.throws(() => x402FromEnv({ X402_PAY_TO: PAY_TO, X402_NONCE_SECRET: 'short' }));
  assert.throws(() => x402FromEnv({ X402_PAY_TO: PAY_TO, X402_PRICE: '0' }));
  // the safe variant disables x402 with a warning instead of throwing
  const warnings: string[] = [];
  assert.equal(x402FromEnvSafe({ X402_PAY_TO: PAY_TO, X402_MAX_TX_AGE_SEC: 'soon' }, (msg, d) => warnings.push(`${msg} ${d.error}`)), null);
  assert.match(warnings[0], /^x402\.disabled X402_MAX_TX_AGE_SEC/);
  assert.ok(x402FromEnvSafe(env, () => assert.fail('no warning expected')));
});

test('createApi never changes process.env and survives a malformed X402_* value', async () => {
  const saved = { ...process.env };
  const keys = ['X402_PAY_TO', 'RELAYER_KEY', 'X402_STORE', 'RPC_URL'] as const;
  const key = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
  const origWarn = console.warn;
  const warned: string[] = [];
  console.warn = (m: string) => warned.push(m);
  try {
    Object.assign(process.env, { X402_PAY_TO: PAY_TO, RELAYER_KEY: key, X402_STORE: join(tmpdir(), 'cerebr-x402-env-never-written.json'), RPC_URL: 'http://127.0.0.1:1' });
    await withApi(undefined as unknown as null, async (base) => {
      const h = await (await fetch(`${base}/v1/health`)).json() as any;
      assert.deepEqual(h.x402.schemes, ['exact', TXHASH_SCHEME]);
    });
    assert.equal(process.env.RELAYER_KEY, key);
    process.env.X402_PAY_TO = 'not-an-address';
    await withApi(undefined as unknown as null, async (base) => {
      assert.equal(((await (await fetch(`${base}/v1/health`)).json()) as any).x402, null);
      assert.equal((await fetch(`${base}/v1/x402/ask/8?bits=1`)).status, 503);
    });
    assert.ok(warned.some((w) => /x402\.disabled/.test(w)));
  } finally {
    console.warn = origWarn;
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
