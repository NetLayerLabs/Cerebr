import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { verifyMessage, type Address } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createSiweMessage } from 'viem/siwe';
import { AUTH_CHAIN_ID, AuthService, MAX_USED_NONCES, MESSAGE_TTL_MS, TOKEN_TTL_MS, authenticate } from '../src/api/auth.ts';

// anvil's public test keys (never funded on mainnet; do not use for anything real)
const account = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const other = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const verify = (a: { address: Address; message: string; signature: `0x${string}` }) => verifyMessage(a);
const NOON = Date.UTC(2026, 10, 2, 12, 0, 0);
const svc = () => new AuthService({ domain: 'cerebr.xyz', secret: randomBytes(32), startedAt: 0 });

async function signIn(s: AuthService, now = NOON) {
  const n = s.issueNonce(account.address, now);
  assert.equal(n.ok, true);
  const { message } = n as { message: string };
  const signature = await account.signMessage({ message });
  return { message, signature, nonce: (n as { nonce: string }).nonce };
}

test('issued message is EIP-4361 with domain, address, chain 196, nonce, 5 minute expiry', () => {
  const n = svc().issueNonce(account.address.toLowerCase(), NOON) as { ok: true; message: string; nonce: string; expirationTime: string };
  assert.equal(n.ok, true);
  assert.match(n.message, /^cerebr\.xyz wants you to sign in with your Ethereum account:\n0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266\n/);
  assert.match(n.message, new RegExp(`Chain ID: ${AUTH_CHAIN_ID}\n`));
  assert.match(n.message, new RegExp(`Nonce: ${n.nonce}\n`));
  assert.equal(new Date(n.expirationTime).getTime() - NOON, MESSAGE_TTL_MS);
  assert.equal((svc().issueNonce('nope', NOON) as { status: number }).status, 400);
});

test('a signed message exchanges for a token once; the nonce is single use', async () => {
  const s = svc();
  const { message, signature } = await signIn(s);
  const r = await s.exchange({ message, signature }, verify, NOON + 1000);
  assert.equal(r.ok, true);
  const { token, address, expiresAt } = r as { token: string; address: Address; expiresAt: string };
  assert.equal(address, account.address);
  assert.equal(new Date(expiresAt).getTime(), NOON + 1000 + TOKEN_TTL_MS);
  assert.equal(s.check(token, NOON + 2000), account.address);
  const replay = await s.exchange({ message, signature }, verify, NOON + 2000);
  assert.equal(replay.ok, false);
  assert.match((replay as { error: string }).error, /used or expired nonce/);
});

test('a failed exchange does not burn the nonce; only a valid signature uses it up', async () => {
  const s = svc();
  const { message } = await signIn(s);
  const wrong = await other.signMessage({ message });
  assert.equal((await s.exchange({ message, signature: wrong }, verify, NOON) as { error: string }).error, 'bad signature');
  assert.equal(s.usedNonces, 0);
  const right = await account.signMessage({ message });
  assert.equal((await s.exchange({ message, signature: right }, verify, NOON)).ok, true);
  assert.equal(s.usedNonces, 1);
  assert.equal((await s.exchange({ message, signature: right }, verify, NOON)).ok, false);
});

test('two concurrent exchanges of one signature: only one token', async () => {
  const s = svc();
  const { message, signature } = await signIn(s);
  const slow = async (a: Parameters<typeof verify>[0]) => { await new Promise((r) => setTimeout(r, 5)); return verify(a); };
  const rs = await Promise.all([s.exchange({ message, signature }, slow, NOON), s.exchange({ message, signature }, slow, NOON)]);
  assert.equal(rs.filter((r) => r.ok).length, 1);
});

test('nonces are bound to the address and the server secret, and cannot be made up', async () => {
  const s = svc();
  const n = s.issueNonce(other.address, NOON) as { nonce: string };
  const build = (nonce: string) => createSiweMessage({ domain: 'cerebr.xyz', address: account.address, uri: 'https://cerebr.xyz', version: '1', chainId: 196, nonce, issuedAt: new Date(NOON), expirationTime: new Date(NOON + 60_000) });
  // A nonce issued for another address.
  let message = build(n.nonce);
  let r = await s.exchange({ message, signature: await account.signMessage({ message }) }, verify, NOON);
  assert.match((r as { error: string }).error, /another address/);
  // A nonce from another server (another secret).
  message = build((svc().issueNonce(account.address, NOON) as { nonce: string }).nonce);
  r = await s.exchange({ message, signature: await account.signMessage({ message }) }, verify, NOON);
  assert.equal(r.ok, false);
  // A made-up nonce.
  message = build('abcdef0123456789');
  r = await s.exchange({ message, signature: await account.signMessage({ message }) }, verify, NOON);
  assert.match((r as { error: string }).error, /used or expired nonce/);
});

test('expired nonce and message are refused', async () => {
  const s = svc();
  const { message, signature } = await signIn(s);
  const r = await s.exchange({ message, signature }, verify, NOON + MESSAGE_TTL_MS + 1);
  assert.equal(r.ok, false);
});

test('client-built messages: wrong domain, chain, address, long expiry and missing expiry are refused', async () => {
  const cases: [string, (n: string) => Parameters<typeof createSiweMessage>[0], RegExp][] = [
    ['domain', (nonce) => ({ domain: 'evil.example', address: account.address, uri: 'https://evil.example', version: '1', chainId: 196, nonce, issuedAt: new Date(NOON), expirationTime: new Date(NOON + 60_000) }), /domain/],
    ['chain', (nonce) => ({ domain: 'cerebr.xyz', address: account.address, uri: 'https://cerebr.xyz', version: '1', chainId: 1, nonce, issuedAt: new Date(NOON), expirationTime: new Date(NOON + 60_000) }), /chain id/],
    ['address', (nonce) => ({ domain: 'cerebr.xyz', address: other.address, uri: 'https://cerebr.xyz', version: '1', chainId: 196, nonce, issuedAt: new Date(NOON), expirationTime: new Date(NOON + 60_000) }), /another address/],
    ['long', (nonce) => ({ domain: 'cerebr.xyz', address: account.address, uri: 'https://cerebr.xyz', version: '1', chainId: 196, nonce, issuedAt: new Date(NOON), expirationTime: new Date(NOON + MESSAGE_TTL_MS + 1000) }), /at most 5 minutes/],
    ['noexp', (nonce) => ({ domain: 'cerebr.xyz', address: account.address, uri: 'https://cerebr.xyz', version: '1', chainId: 196, nonce, issuedAt: new Date(NOON) }), /expiration/],
    ['old', (nonce) => ({ domain: 'cerebr.xyz', address: account.address, uri: 'https://cerebr.xyz', version: '1', chainId: 196, nonce, issuedAt: new Date(NOON - MESSAGE_TTL_MS - 1000), expirationTime: new Date(NOON + 1000) }), /not recent/],
  ];
  for (const [name, build, err] of cases) {
    const s = svc();
    const n = s.issueNonce(account.address, NOON) as { nonce: string };
    const message = createSiweMessage(build(n.nonce));
    const signer = name === 'address' ? other : account;
    const r = await s.exchange({ message, signature: await signer.signMessage({ message }) }, verify, NOON);
    assert.equal(r.ok, false, name);
    assert.match((r as { error: string }).error, err, name);
  }
});

test('a valid client-built message with a short expiry passes', async () => {
  const s = svc();
  const n = s.issueNonce(account.address, NOON) as { nonce: string };
  const message = createSiweMessage({ domain: 'cerebr.xyz', address: account.address, uri: 'https://cerebr.xyz', version: '1', chainId: 196, nonce: n.nonce, issuedAt: new Date(NOON), expirationTime: new Date(NOON + 120_000) });
  assert.equal((await s.exchange({ message, signature: await account.signMessage({ message }) }, verify, NOON + 5000)).ok, true);
});

test('malformed bodies are 400, verify throwing is 401', async () => {
  const s = svc();
  assert.equal((await s.exchange(null, verify, NOON) as { status: number }).status, 400);
  assert.equal((await s.exchange({ message: 'hi', signature: '0x00' }, verify, NOON) as { status: number }).status, 400);
  assert.equal((await s.exchange({ message: 'hi', signature: `0x${'11'.repeat(65)}` }, verify, NOON) as { status: number }).status, 401);
  const { message, signature } = await signIn(s);
  const r = await s.exchange({ message, signature }, async () => { throw new Error('boom'); }, NOON);
  assert.equal((r as { status: number }).status, 401);
});

test('a restart (same secret) refuses nonces issued before it, so a used nonce cannot be replayed', async () => {
  const secret = randomBytes(32);
  const before = new AuthService({ domain: 'cerebr.xyz', secret, startedAt: 0 });
  const { message, signature } = await signIn(before, NOON);
  assert.equal((await before.exchange({ message, signature }, verify, NOON)).ok, true);
  const after = new AuthService({ domain: 'cerebr.xyz', secret, startedAt: NOON + 1000 });
  assert.equal((await after.exchange({ message, signature }, verify, NOON + 2000)).ok, false);
  const again = await signIn(after, NOON + 2000);
  assert.equal((await after.exchange(again, verify, NOON + 2000)).ok, true);
});

test('tokens expire, cannot be forged and are bound to the server secret', () => {
  const s = svc();
  const token = s.mint(account.address, NOON + TOKEN_TTL_MS);
  assert.equal(s.check(token, NOON), account.address);
  assert.equal(s.check(token, NOON + TOKEN_TTL_MS), null, 'expired at exp');
  assert.equal(svc().check(token, NOON), null, 'another secret');
  const [p, , sig] = token.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ a: other.address.toLowerCase(), exp: NOON + TOKEN_TTL_MS })).toString('base64url');
  assert.equal(s.check(`${p}.${forgedPayload}.${sig}`, NOON), null);
  assert.equal(s.check('garbage', NOON), null);
  assert.throws(() => new AuthService({ domain: 'x', secret: randomBytes(16) }), /32 bytes/);
});

test('a flood of nonce requests stores nothing and cannot deny sign-in', async () => {
  const s = svc();
  for (let i = 0; i < 50_000; i++) assert.equal(s.issueNonce(other.address, NOON).ok, true);
  assert.equal(s.usedNonces, 0);
  const { message, signature } = await signIn(s);
  assert.equal((await s.exchange({ message, signature }, verify, NOON + 1000)).ok, true);
});

test('used nonces expire with the nonce; a full used-set never lets a replay through', async () => {
  const s = svc();
  const fake = async () => true; // the signature check is not what this test is about
  const first = await signIn(s, NOON);
  assert.equal((await s.exchange(first, fake, NOON)).ok, true);
  assert.equal(s.usedNonces, 1);
  // Past the nonce's lifetime the entry is swept on the next exchange, and the old message is refused as expired.
  const later = await signIn(s, NOON + MESSAGE_TTL_MS);
  assert.equal((await s.exchange(later, fake, NOON + MESSAGE_TTL_MS)).ok, true);
  assert.equal(s.usedNonces, 1);
  assert.equal((await s.exchange(first, fake, NOON + MESSAGE_TTL_MS)).ok, false);
  // Fill the used-set with nonces issued one millisecond apart, then one more: the oldest is dropped and its
  // replay is refused because everything issued at or before it is now refused.
  const t0 = NOON + 2 * MESSAGE_TTL_MS;
  const s2 = svc();
  const msgs: { message: string; signature: string }[] = [];
  for (let i = 0; i < MAX_USED_NONCES; i++) {
    const n = s2.issueNonce(account.address, t0 + i) as { message: string };
    msgs.push({ message: n.message, signature: `0x${'11'.repeat(65)}` });
  }
  for (const m of msgs) assert.equal((await s2.exchange(m, fake, t0 + MAX_USED_NONCES)).ok, true);
  assert.equal(s2.usedNonces, MAX_USED_NONCES);
  const extra = s2.issueNonce(account.address, t0 + MAX_USED_NONCES) as { message: string };
  assert.equal((await s2.exchange({ message: extra.message, signature: `0x${'11'.repeat(65)}` }, fake, t0 + MAX_USED_NONCES)).ok, true);
  assert.equal(s2.usedNonces, MAX_USED_NONCES);
  assert.equal((await s2.exchange(msgs[0], fake, t0 + MAX_USED_NONCES)).ok, false, 'evicted nonce replay');
  assert.equal((await s2.exchange(msgs[1], fake, t0 + MAX_USED_NONCES)).ok, false, 'remembered nonce replay');
  // A fresh nonce still works.
  const fresh = s2.issueNonce(account.address, t0 + MAX_USED_NONCES + 1) as { message: string };
  assert.equal((await s2.exchange({ message: fresh.message, signature: `0x${'11'.repeat(65)}` }, fake, t0 + MAX_USED_NONCES + 1)).ok, true);
});

test('authenticate: bearer token, then the onchain subscription', async () => {
  const s = svc();
  const token = s.mint(account.address, NOON + TOKEN_TTL_MS);
  const h = { authorization: `Bearer ${token}` };
  assert.deepEqual(await authenticate(h, { auth: s, isActive: async () => true, now: NOON }), { ok: true, address: account.address });
  assert.equal((await authenticate({}, { auth: s, isActive: async () => true, now: NOON }) as { status: number }).status, 401);
  assert.equal((await authenticate({ authorization: 'Basic abc' }, { auth: s, isActive: async () => true, now: NOON }) as { status: number }).status, 401);
  assert.equal((await authenticate(h, { auth: s, isActive: async () => true, now: NOON + TOKEN_TTL_MS + 1 }) as { status: number }).status, 401);
  assert.equal((await authenticate(h, { auth: s, isActive: async () => false, now: NOON }) as { status: number }).status, 402);
  assert.equal((await authenticate(h, { auth: s, now: NOON }) as { status: number }).status, 503);
  assert.equal((await authenticate(h, { auth: s, isActive: async () => { throw new Error('rpc down'); }, now: NOON }) as { status: number }).status, 503);
});
