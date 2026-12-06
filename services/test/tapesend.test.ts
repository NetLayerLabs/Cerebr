import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFunctionData, sha256, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  CHUNK_MAX, DEWEB_XLAYER, ERC1967_IMPL_SLOT, bindCall, buildTapeApiManifest, contentTypeFor, delegationDigest,
  delegationTypedData, dewebAbi, dewebPlan, displayLabel, endpointId, gatewayUrl, manifestBytes, parseEndpointId,
  parseTapeName, readHubStatus, readSiteStatus, siteFile, tapeName, tapeUrl, validSitePath, validateManifest,
  verifyDelegation, type DewebReader,
} from '../src/shared/tapesend.ts';

// Vectors from TapeOutProtocol/TAPs assets/tap-11/delegation.json and mainnet-11-1013.json (CC0).
const HOLDER: Address = '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A';
const V = {
  container: '0x86DDaEF00401E3F10418398D67D7189fc458eA95' as Address,
  signer: '0x1563915e194D8CfBA1943570603F7606A3115508' as Address,
  expires: 1791592000,
  digest: '0xb6c9879471c2f82db4bb634a7ede3637872c77f75cf2746e30032e00a6b1be41' as Hex,
  sig: '0x994dcf9eb17d5a15516f6950754a02396ea980d5cda5d234218421432af87f4b3046e4061758dc5d04a31224c2bd152e45429d9c119a21a20659a3e84092567c1c' as Hex,
};
const NOW = V.expires - 30 * 86400;

test('tape:// names for Cerebr circuits (TAP-10 §3, processor number 275, area code 2)', () => {
  assert.equal(tapeName(1n), '1.2.275.tape');
  assert.equal(displayLabel(38), '#38@2.275');
  assert.equal(tapeUrl(5, '/app'), 'tape://5.2.275.tape/app');
  assert.equal(gatewayUrl(16), 'https://16-2-275.tapekit.org/');
  assert.equal(gatewayUrl(16, 'gw.example'), 'https://16-2-275.gw.example/');
  for (const s of ['16.2.275.tape', '16.2.275', '#16@2.275', 'tape://16.2.275.tape/app', 'web+tape://16.2.275.tape/']) {
    assert.deepEqual(parseTapeName(s), { tokenId: 16n, area: 2, cpu: 275n }, s);
  }
  for (const s of ['016.2.275', '16.3.275', '16.275.tape', '0.2.275', '16.2.0275']) assert.equal(parseTapeName(s), null, s);
  assert.throws(() => tapeName('0'));
  assert.throws(() => tapeName('01'));
});

test('endpoint ID = uint32(0) ‖ uint64(chainId) ‖ container (matches hub.endpointOf on X Layer)', () => {
  // hub.endpointOf(0x2A44...D36C) on X Layer, read 2026-12-06
  const id = endpointId(196, '0x2A44cFe7e4E515e32452f42079323944621AD36C');
  assert.equal(id, '0x0000000000000000000000c42a44cfe7e4e515e32452f42079323944621ad36c');
  assert.deepEqual(parseEndpointId(id), { chainId: 196n, container: '0x2A44cFe7e4E515e32452f42079323944621AD36C' });
  assert.throws(() => endpointId(0, '0x2A44cFe7e4E515e32452f42079323944621AD36C'));
  assert.throws(() => endpointId(196, '0x0000000000000000000000000000000000000000'));
  assert.throws(() => parseEndpointId('0x0000000100000000000000c42a44cfe7e4e515e32452f42079323944621ad36c'));
});

test('TAP-11 delegation digests match the published vectors', () => {
  const w = { container: '0x0000000000000000000000000000000000000002' as Address, signer: '0x0000000000000000000000000000000000000003' as Address, expires: 1790000000 };
  assert.equal(delegationDigest({ ...w, chainId: 56 }), '0xf0ef7315ef455303fb4a7d8a301ca84f25e9fbd0641e931cdb01e7f7e8bcaa9a');
  assert.equal(delegationDigest({ ...w, chainId: 8453 }), '0x741c7e6412012f5134d127404641a4eb294c77e30a7b19104aece30efe1be9b9');
  assert.equal(delegationDigest({ ...w, chainId: 196 }), '0xf4f57ad38c3efd363cbd271e3fc9fa7a54a1302db7f6adcc202a53f8a7cd529a');
  assert.equal(delegationDigest({ ...V, chainId: 56 }), V.digest);
  assert.equal(delegationDigest(w), delegationDigest({ ...w, chainId: 196 }), 'X Layer is the default chain');
  const td = delegationTypedData(w);
  assert.equal(td.domain.verifyingContract, DEWEB_XLAYER.hub);
  assert.equal(td.domain.name, 'TapeAPI');
});

test('TAP-11 delegation verification: valid, wrong chain, edited expiry, high s, v normalisation, expiry bounds', async () => {
  const base = { ...V, chainId: 56, holder: HOLDER, now: NOW };
  assert.deepEqual(await verifyDelegation(base), { ok: true, recovered: HOLDER });
  assert.equal((await verifyDelegation({ ...base, chainId: 196 })).ok, false);
  assert.equal((await verifyDelegation({ ...base, expires: V.expires + 1 })).ok, false);
  const highS = '0x994dcf9eb17d5a15516f6950754a02396ea980d5cda5d234218421432af87f4bcfb91bf9e8a723a2fb5ceddb3d42ead0756c3f4a9dae7e99b978baa48fa3eac51b' as Hex;
  const r = await verifyDelegation({ ...base, sig: highS });
  assert.equal(r.ok, false);
  assert.match((r as { reason: string }).reason, /high s/);
  const v01 = `${V.sig.slice(0, 130)}01` as Hex;
  assert.deepEqual(await verifyDelegation({ ...base, sig: v01 }), { ok: true, recovered: HOLDER });
  assert.equal((await verifyDelegation({ ...base, sig: `${V.sig.slice(0, 130)}05` as Hex })).ok, false);
  assert.equal((await verifyDelegation({ ...base, holder: '0x000000000000000000000000000000000000dEaD' })).ok, false);
  // bounds from the vectors: now = 1790000000
  const at = (expires: number) => verifyDelegation({ ...base, expires, now: 1790000000 }).then((x) => x.ok || !(x as { reason: string }).reason.startsWith('expires'));
  assert.equal(await at(1790000000), false);
  assert.equal(await at(1790000001), true);
  assert.equal(await at(1821622400), true);
  assert.equal(await at(1821622401), false);
});

test('TAP-11: the live 11.1013.tape delegation recovers to its holder', async () => {
  const r = await verifyDelegation({
    chainId: 56, container: '0x1b2a657bcba9d3229f57ac2f4fcbee2aa756aae8', signer: '0xaB70dEe8e1CEabb1D10eDFeBcbe0c313c53cf154',
    expires: 1798190813, holder: '0x086bFB1908B1DF8C0c4412f28E4DD22Bdd52d715', now: 1790761393,
    sig: '0xbbe9687017afdab21225b5b227c166c8da1ae5a0d9e6d93d9b908d567a01e57a370e1678e916395eafb24bc7536b8114243c9f61388110395ad83f656efee34a1c',
  });
  assert.deepEqual(r, { ok: true, recovered: '0x086bFB1908B1DF8C0c4412f28E4DD22Bdd52d715' });
});

test('Cerebr API manifest: signed by a holder key, builds, validates and verifies', async () => {
  const holder = privateKeyToAccount('0x1111111111111111111111111111111111111111111111111111111111111111');
  assert.equal(holder.address, HOLDER);
  const container: Address = '0x2A44cFe7e4E515e32452f42079323944621AD36C';
  const signer: Address = '0x1563915e194D8CfBA1943570603F7606A3115508';
  const expires = NOW + 90 * 86400;
  const sig = await holder.signTypedData(delegationTypedData({ container, signer, expires }));
  const m = buildTapeApiManifest({ tokenId: 1n, container, signer, expires, sig, name: 'Cerebr API' });
  assert.equal(m.tapeapi, '0.1');
  assert.equal(m.circuits, '0xb04eb79d1a5eecaabaaff7b77d7c27578ee693ff');
  assert.deepEqual(m.endpoints, { live: ['https://cerebr.xyz/v1'], async: false });
  assert.deepEqual(m.methods.map((x) => x.name), ['ask', 'models', 'health']);
  assert.ok(m.methods.every((x) => x.priceBEM === '0'));
  assert.deepEqual(validateManifest(m), []);
  const bytes = manifestBytes(m);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), m);
  assert.notEqual(bytes[0], 0xef, 'no byte order mark');
  const v = await verifyDelegation({ container: m.container as Address, signer: m.signer as Address, expires: m.delegation.expires, sig: m.delegation.sig, holder: HOLDER, now: NOW });
  assert.equal(v.ok, true);
});

test('validateManifest rejects what TAP-11 §3 forbids', () => {
  const ok = {
    tapeapi: '0.1', circuits: '0xb04eb79d1a5eecaabaaff7b77d7c27578ee693ff', tokenId: '1', container: '0x2a44cfe7e4e515e32452f42079323944621ad36c',
    signer: '0x1563915e194D8CfBA1943570603F7606A3115508', delegation: { expires: 1, sig: V.sig },
    endpoints: { live: ['https://cerebr.xyz/v1'], async: false }, methods: [{ name: 'ask', priceBEM: '0', params: {}, returns: {} }],
  };
  assert.deepEqual(validateManifest(ok), []);
  const bad = (patch: Record<string, unknown>) => validateManifest({ ...ok, ...patch }).length > 0;
  assert.ok(bad({ tapeapi: '1.0' }));
  assert.ok(bad({ tokenId: '01' }));
  assert.ok(bad({ signer: '0x1563915e194d8cfba1943570603F7606A3115508' }), 'mixed case that is not EIP-55');
  assert.ok(bad({ endpoints: { live: ['http://cerebr.xyz/v1'], async: false } }));
  assert.ok(bad({ endpoints: { live: ['https://cerebr.xyz/v1?x=1'], async: false } }));
  assert.ok(bad({ endpoints: { live: [], async: false } }));
  assert.ok(bad({ methods: [] }));
  assert.ok(bad({ methods: [{ name: 'ask', priceBEM: '0', params: {}, returns: {} }, { name: 'ask', priceBEM: '0', params: {}, returns: {} }] }));
  assert.ok(bad({ methods: [{ name: 'ask', priceBEM: '1', params: {}, returns: {} }] }), 'a price needs payment.escrow');
  assert.ok(bad({ delegation: { expires: 1, sig: '0x1234' } }));
  assert.ok(validateManifest(JSON.parse('{"__proto__":1}')).length > 0 || validateManifest({ ...ok, extra: JSON.parse('{"__proto__":{}}') }).length > 0);
  assert.deepEqual(validateManifest({ ...ok, unknownMember: { x: 1 } }), [], 'unknown members are ignored');
});

test('site files: paths, content types, chunking and hashes', () => {
  assert.ok(validSitePath('index.html'));
  assert.ok(validSitePath('assets/App-1.js'));
  assert.ok(validSitePath('.well-known/tapeapi.json'));
  for (const p of ['', '/index.html', 'a//b', 'a/./b', '../x', 'a/', 'sw.js', '.tape/status', 'a\u0001b', 'café.html', 'a?b']) assert.equal(validSitePath(p), false, p);
  assert.equal(contentTypeFor('index.html'), 'text/html; charset=utf-8');
  assert.equal(contentTypeFor('assets/x.JS'), 'text/javascript');
  assert.equal(contentTypeFor('brand/icon.png'), 'image/png');
  assert.equal(contentTypeFor('LICENSE'), 'application/octet-stream');
  const f = siteFile('abc.txt', new TextEncoder().encode('abc'));
  assert.equal(f.sha256, '0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const big = new Uint8Array(CHUNK_MAX * 2 + 7).map((_, i) => i & 0xff);
  const g = siteFile('big.js', big);
  assert.deepEqual(g.chunks.map((c) => c.length), [CHUNK_MAX, CHUNK_MAX, 7]);
  assert.equal(g.sha256, sha256(big));
  assert.throws(() => siteFile('empty.js', new Uint8Array()));
  assert.throws(() => siteFile('huge.bin', new Uint8Array(CHUNK_MAX * 350 + 1)));
});

test('dewebPlan: putFile, appendChunk with expectIndex 1..n, then setFallback', () => {
  const container: Address = '0x2A44cFe7e4E515e32452f42079323944621AD36C';
  const html = siteFile('index.html', new TextEncoder().encode('<!doctype html><p>hi'));
  const js = siteFile('assets/a.js', new Uint8Array(CHUNK_MAX + 1).fill(97));
  const calls = dewebPlan(container, [html, js]);
  assert.equal(calls.length, 4);
  assert.ok(calls.every((c) => c.to === DEWEB_XLAYER.siteRegistry && c.value === 0n));
  const d = calls.map((c) => decodeFunctionData({ abi: dewebAbi, data: c.data }));
  assert.equal(d[0].functionName, 'putFile');
  assert.deepEqual(d[0].args, [container, 'index.html', 'text/html; charset=utf-8', html.sha256, `0x${Buffer.from(html.chunks[0]).toString('hex')}`]);
  assert.equal(d[1].functionName, 'putFile');
  assert.equal((d[1].args as readonly unknown[])[3], js.sha256, 'the whole-file hash goes with the first chunk');
  assert.equal(d[2].functionName, 'appendChunk');
  assert.deepEqual((d[2].args as readonly unknown[]).slice(0, 3), [container, 'assets/a.js', 1n]);
  assert.deepEqual(d[3], { functionName: 'setFallback', args: [container, 'index.html'] });
  assert.equal(dewebPlan(container, [js], { fallback: null }).length, 2);
  assert.throws(() => dewebPlan(container, [js]), /fallback/);
  assert.throws(() => dewebPlan(container, [html, html]), /duplicate/);
});

test('bindCall pays months × monthlyFee for the onchain name', () => {
  const container: Address = '0x2A44cFe7e4E515e32452f42079323944621AD36C';
  const c = bindCall(1n, container, 12, 5n);
  assert.equal(c.to, DEWEB_XLAYER.domainBinding);
  assert.equal(c.value, 60n);
  assert.deepEqual(decodeFunctionData({ abi: dewebAbi, data: c.data }), { functionName: 'bind', args: ['1.2.275.tape', container, 12n] });
  assert.equal(bindCall(1n, container, 1, 0n).value, 0n, 'X Layer monthlyFee() read 0 on 2026-12-06');
  assert.throws(() => bindCall(1n, container, 0, 0n));
  assert.throws(() => bindCall(1n, container, 121, 0n));
});

// ------------------------------------------------------------------ status reads with a fake chain

const word = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}` as Hex;
const CONTAINER: Address = '0x2A44cFe7e4E515e32452f42079323944621AD36C';
const HOLDER_ADDR: Address = '0xc742AdA2872a042dD36D2E706907b4036968960C';

function fakeChain(over: Partial<Record<string, unknown>> = {}, slots: Partial<Record<string, Hex>> = {}): DewebReader {
  const state: Record<string, unknown> = {
    cpuCount: 493n, cpuAt: '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF', accountOf: CONTAINER, ownerOf: HOLDER_ADDR, isOpened: true,
    pathCount: 24n, fallbackPath: 'index.html', fileInfo: [100, 'text/html; charset=utf-8', `0x${'11'.repeat(32)}`, 1, 1n],
    isLive: false, isContainerLive: true, isSealed: false, owner: '0x571d447f4f24688eC35Ccf07f1D6993655F6aF15', ...over,
  };
  const impl: Record<string, Hex> = {
    [DEWEB_XLAYER.siteRegistry.toLowerCase()]: word(DEWEB_XLAYER.acceptedSiteRegistryImpl[0]),
    [DEWEB_XLAYER.domainBinding.toLowerCase()]: word(DEWEB_XLAYER.acceptedDomainBindingImpl[0]),
    [DEWEB_XLAYER.hub.toLowerCase()]: word(DEWEB_XLAYER.acceptedHubImpl[0]),
    ...Object.fromEntries(Object.entries(slots).map(([k, v]) => [k.toLowerCase(), v as Hex])),
  };
  return {
    async readContract({ functionName }) {
      const v = state[functionName];
      if (v instanceof Error) throw v;
      return v;
    },
    async getStorageAt({ address, slot }) {
      assert.equal(slot, ERC1967_IMPL_SLOT);
      return impl[address.toLowerCase()];
    },
  };
}

test('readSiteStatus follows TAP-10 §6.2 order', async () => {
  const ok = await readSiteStatus(fakeChain(), 1n);
  assert.equal(ok.status, 'ok');
  assert.equal(ok.name, '1.2.275.tape');
  assert.equal(ok.container, CONTAINER);
  assert.equal(ok.hasIndex, true);
  assert.equal(ok.fallback, 'index.html');
  assert.equal((await readSiteStatus(fakeChain({}, { [DEWEB_XLAYER.siteRegistry]: word('0x000000000000000000000000000000000000dEaD') }), 1n)).status, 'store-changed');
  assert.equal((await readSiteStatus(fakeChain({ cpuCount: 275n }), 1n)).status, 'no-such-cpu');
  assert.equal((await readSiteStatus(fakeChain({ cpuAt: '0x000000000000000000000000000000000000dEaD' }), 1n)).status, 'no-such-cpu');
  assert.equal((await readSiteStatus(fakeChain({ ownerOf: new Error('ERC721NonexistentToken') }), 99n)).status, 'no-such-token');
  assert.equal((await readSiteStatus(fakeChain({ isOpened: false }), 1n)).status, 'not-opened');
  assert.equal((await readSiteStatus(fakeChain({ isContainerLive: false }), 1n)).status, 'unpaid');
  assert.equal((await readSiteStatus(fakeChain({ isContainerLive: new Error('revert') }), 1n)).status, 'unpaid', 'a revert counts as false');
  assert.equal((await readSiteStatus(fakeChain({ isContainerLive: false, isLive: true }), 1n)).status, 'ok');
  assert.equal((await readSiteStatus(fakeChain({ fileInfo: [0, '', `0x${'00'.repeat(32)}`, 0, 0n] }), 1n)).hasIndex, false);
});

test('readHubStatus: an implementation not listed in TAP-10 is hub-changed', async () => {
  const accepted = await readHubStatus(fakeChain());
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.sealed, false);
  // the X Layer hub slot read on 2026-12-06
  const now = await readHubStatus(fakeChain({}, { [DEWEB_XLAYER.hub]: word('0xf6b86f44bD039bACc8D3670971D556202d579261') }));
  assert.equal(now.status, 'hub-changed');
  assert.equal(now.implementation, '0xf6b86f44bD039bACc8D3670971D556202d579261');
});
