// DeWEB adapter for Cerebr on X Layer: tape:// names, TapeSend endpoint IDs, site publishing plans,
// read-only site and hub status, and a TAP-11 service manifest for the Cerebr API.
//
// Sources (all public, CC0 / MIT):
//   TAP-10 DeWEB Access and Messaging Layers  https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md
//   TAP-11 TapeAPI Service Manifest           https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-11.md
//   TapeKit (kernel, gateway, site handbook)  https://github.com/TapeOutProtocol/TapeKit
//
// What this module does NOT do (see ECOSYSTEM.md): it never signs or sends a transaction (it only builds
// unsigned calldata for the circuit holder), it does not send or read TapeSend messages (X25519 +
// XChaCha20-Poly1305 sealing, TAP-10 §14-§15), and its status reads use one node, so they are an
// owner's checklist, not a TAP-10 compliant multi-operator read.

import {
  bytesToHex, concat, encodeFunctionData, getAddress, hashTypedData, isAddress, isHex, pad, parseAbi, recoverAddress,
  sha256, toHex, type Address, type Hex,
} from 'viem';

// ------------------------------------------------------------------ constants (read back on X Layer 2026-12-06)

export const XLAYER_CHAIN_ID = 196;
/** TAP-10 §2.1: X Layer's area code in onchain names. */
export const XLAYER_AREA = 2;
/** factory.cpuAt(275) = the Cerebr processor 0xB04E...93FF (factory.cpuCount() was 493 on 2026-12-06). */
export const CEREBR_CPU_NUMBER = 275n;
export const CEREBR_CIRCUITS: Address = '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF';
export const ERC1967_IMPL_SLOT: Hex = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
/** SiteRegistry constants (TapeKit SPEC Appendix B.5). */
export const CHUNK_MAX = 24_000;
export const MAX_FILE_CHUNKS = 350;
/** The official TapeKit Service Worker gateway. */
export const TAPEKIT_GATEWAY = 'tapekit.org';

/** TAP-10 Deployments, Base and X Layer column. Accepted implementations are what TAP-10 / TapeKit main list. */
export const DEWEB_XLAYER = {
  factory: '0x1f09DAeFA827f02CBb40967cc91b259763760761',
  opener: '0x536adD8F30f03b69f6fbF29d425A816A0dC50106',
  payments: '0x13b8AFa4Fd1b29B09D23A57A75ba8D3078d44858',
  siteRegistry: '0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6',
  domainBinding: '0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9',
  hub: '0xe61A9C7213a6Aa616C246a2B569e555B417b25ee',
  acceptedSiteRegistryImpl: ['0xa85c4143d1D4A77f54b8e4ecC9E6D1418Afea45f'],
  acceptedDomainBindingImpl: ['0x5eBF29b80789e548907C707530C3C7607C4347Df'],
  /** TAP-10 Deployments and TapeKit send/module/src/chain.js HUB_IMPLEMENTATIONS_BY_CHAIN[196]. */
  acceptedHubImpl: ['0xdCC57797089eBD9f26e686379A4323f353a3F9C6'],
} as const satisfies Record<string, Address | readonly Address[]>;

export const dewebAbi = parseAbi([
  // factory, opener, processor
  'function cpuCount() view returns (uint256)',
  'function cpuAt(uint256 i) view returns (address)',
  'function accountOf(address circuits, uint256 tokenId) view returns (address)',
  'function isOpened(address circuits, uint256 tokenId) view returns (bool)',
  'function FEE() view returns (uint256)',
  'function open(address circuits, uint256 tokenId) payable returns (address)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  // SiteRegistry (TapeKit SPEC B.5)
  'function fileInfo(address container, string path) view returns (uint32 size, string contentType, bytes32 sha256Hash, uint40 updatedAt, uint256 chunkCount)',
  'function read(address container, string path) view returns (bytes)',
  'function pathCount(address container) view returns (uint256)',
  'function fallbackPath(address container) view returns (string)',
  'function putFile(address container, string path, string contentType, bytes32 sha256Hash, bytes data)',
  'function appendChunk(address container, string path, uint256 expectIndex, bytes data)',
  'function removeFile(address container, string path)',
  'function setFallback(address container, string path)',
  'function setOperator(address container, address op, uint256 ttl)',
  // DomainBinding (TapeKit SPEC B.6)
  'function isLive(string name, address container) view returns (bool)',
  'function isContainerLive(address container) view returns (bool)',
  'function containerPaidUntil(address container) view returns (uint40)',
  'function monthlyFee() view returns (uint256)',
  'function bind(string name, address container, uint256 months) payable',
  // DeWEB hub (TAP-10 §13.7)
  'function isSealed() view returns (bool)',
  'function owner() view returns (address)',
]);

// ------------------------------------------------------------------ names (TAP-10 §3)

const ID_RE = /^[1-9][0-9]{0,17}$/;

function tokenIdOf(id: bigint | number | string): bigint {
  const s = String(id);
  if (!ID_RE.test(s) || BigInt(s) > 10n ** 18n) throw new Error(`bad circuit id: ${s}`);
  return BigInt(s);
}

/** Onchain name of a Cerebr circuit: `<#ID>.2.275.tape`. */
export const tapeName = (id: bigint | number | string): string => `${tokenIdOf(id)}.${XLAYER_AREA}.${CEREBR_CPU_NUMBER}.tape`;
/** Display label: `#<#ID>@2.275`. Display only (`#` is a URL fragment). */
export const displayLabel = (id: bigint | number | string): string => `#${tokenIdOf(id)}@${XLAYER_AREA}.${CEREBR_CPU_NUMBER}`;
/** `tape://<name>/<path>` (desktop shells; web pages use the `web+tape://` alias). */
export const tapeUrl = (id: bigint | number | string, path = ''): string => `tape://${tapeName(id)}/${path.replace(/^\/+/, '')}`;
/** Service Worker gateway URL, TAP-10 §3.3: `https://<#ID>-2-275.<gateway>/`. */
export function gatewayUrl(id: bigint | number | string, gateway: string = TAPEKIT_GATEWAY): string {
  if (!/^[a-z0-9.-]+$/i.test(gateway)) throw new Error('bad gateway domain');
  return `https://${tokenIdOf(id)}-${XLAYER_AREA}-${CEREBR_CPU_NUMBER}.${gateway}/`;
}

/** Parses an X Layer name (`1.2.275.tape`, `1.2.275`, `#1@2.275`, `tape://1.2.275.tape/...`). Null otherwise. */
export function parseTapeName(input: string): { tokenId: bigint; area: number; cpu: bigint } | null {
  const s = input.trim().replace(/^(?:web\+)?tape:\/\//, '').replace(/\/.*$/, '');
  const m = /^#?([1-9][0-9]*)(?:\.|@)([1-9][0-9]*)\.(0|[1-9][0-9]*)(?:\.tape)?$/.exec(s);
  if (!m || Number(m[2]) !== XLAYER_AREA || m[3].length > 10 || m[1].length > 19) return null;
  const tokenId = BigInt(m[1]);
  if (tokenId > 10n ** 18n || BigInt(m[3]) > 10n ** 9n) return null;
  return { tokenId, area: XLAYER_AREA, cpu: BigInt(m[3]) };
}

// ------------------------------------------------------------------ TapeSend endpoint IDs (TAP-10 §12.1)

/** `uint32(0) ‖ uint64(chainId) ‖ container` (32 bytes). Equals hub.endpointOf(container) on that chain. */
export function endpointId(chainId: number | bigint, container: Address): Hex {
  const c = BigInt(chainId);
  if (c <= 0n || c > 2n ** 53n - 1n) throw new Error('chainId must be in [1, 2^53 - 1]');
  if (!isAddress(container) || BigInt(container) === 0n) throw new Error('bad container address');
  return concat(['0x00000000', pad(toHex(c), { size: 8 }), container.toLowerCase() as Hex]);
}

export function parseEndpointId(id: Hex): { chainId: bigint; container: Address } {
  if (!isHex(id) || id.length !== 66) throw new Error('endpoint ID must be 32 bytes');
  if (id.slice(2, 10) !== '00000000') throw new Error('endpoint ID: top 4 bytes must be zero');
  const chainId = BigInt(`0x${id.slice(10, 26)}`);
  const container = getAddress(`0x${id.slice(26)}`);
  if (chainId === 0n || chainId > 2n ** 53n - 1n || BigInt(container) === 0n) throw new Error('endpoint ID out of range');
  return { chainId, container };
}

// ------------------------------------------------------------------ site files and the publishing plan

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript',
  css: 'text/css', json: 'application/json', txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon', woff2: 'font/woff2',
  woff: 'font/woff', wasm: 'application/wasm', webmanifest: 'application/manifest+json', xml: 'application/xml',
};

/** MIME type to declare for a site file (TapeKit handbook §5). Unknown extensions get application/octet-stream. */
export function contentTypeFor(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
  return TYPES[ext] ?? 'application/octet-stream';
}

/** TAP-10 §7.2 and TapeKit handbook §2: `/` separators, no `.`/`..` segments, no control characters, NFC. */
export function validSitePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.endsWith('/') || path.includes('//')) return false;
  if (/[\u0000-\u001f\u007f?#%]/.test(path) || path.normalize('NFC') !== path) return false;
  if (/^(?:sw\.js$|\.tape\/)/.test(path)) return false; // reserved by Service Worker gateways (TAP-10 §8.8)
  return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

export interface SiteFile {
  path: string;
  contentType: string;
  size: number;
  sha256: Hex;
  chunks: Uint8Array[];
}

export function siteFile(path: string, bytes: Uint8Array, contentType = contentTypeFor(path)): SiteFile {
  if (!validSitePath(path)) throw new Error(`invalid site path: ${path}`);
  if (bytes.length === 0) throw new Error(`empty file: ${path}`);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_MAX) chunks.push(bytes.subarray(i, i + CHUNK_MAX));
  if (chunks.length > MAX_FILE_CHUNKS) throw new Error(`${path} is larger than ${MAX_FILE_CHUNKS * CHUNK_MAX} bytes`);
  return { path, contentType, size: bytes.length, sha256: sha256(bytes), chunks };
}

export interface PlannedCall {
  to: Address;
  data: Hex;
  value: bigint;
  label: string;
}

/**
 * Unsigned calls that publish `files` as the site of `container` (TapeKit handbook §3B): one putFile per file
 * (first chunk), appendChunk for the rest, then setFallback. The holder (or an operator set with setOperator)
 * signs and sends them in order. Re-running a plan replaces each file whole (putFile replaces).
 */
export function dewebPlan(container: Address, files: SiteFile[], opts: { fallback?: string | null } = {}): PlannedCall[] {
  if (!isAddress(container)) throw new Error('bad container address');
  const to = DEWEB_XLAYER.siteRegistry;
  const seen = new Set<string>();
  const calls: PlannedCall[] = [];
  for (const f of files) {
    if (seen.has(f.path)) throw new Error(`duplicate path: ${f.path}`);
    seen.add(f.path);
    calls.push({
      to, value: 0n, label: `putFile ${f.path} (${f.size} bytes, chunk 1/${f.chunks.length})`,
      data: encodeFunctionData({ abi: dewebAbi, functionName: 'putFile', args: [container, f.path, f.contentType, f.sha256, bytesToHex(f.chunks[0])] }),
    });
    for (let i = 1; i < f.chunks.length; i++) {
      calls.push({
        to, value: 0n, label: `appendChunk ${f.path} (chunk ${i + 1}/${f.chunks.length})`,
        data: encodeFunctionData({ abi: dewebAbi, functionName: 'appendChunk', args: [container, f.path, BigInt(i), bytesToHex(f.chunks[i])] }),
      });
    }
  }
  const fallback = opts.fallback === undefined ? 'index.html' : opts.fallback;
  if (fallback !== null) {
    if (!seen.has(fallback)) throw new Error(`fallback ${fallback} is not in the plan`);
    calls.push({ to, value: 0n, label: `setFallback ${fallback}`, data: encodeFunctionData({ abi: dewebAbi, functionName: 'setFallback', args: [container, fallback] }) });
  }
  return calls;
}

/** opener.open(circuits, id) with msg.value = opener.FEE() (read it first; anyone may pay). */
export const openCall = (tokenId: bigint, fee: bigint): PlannedCall => ({
  to: DEWEB_XLAYER.opener, value: fee, label: `open container of #${tokenId}`,
  data: encodeFunctionData({ abi: dewebAbi, functionName: 'open', args: [CEREBR_CIRCUITS, tokenId] }),
});

/** DomainBinding.bind(name, container, months) with msg.value = months × monthlyFee() read at payment time (TAP-10 §6.3). */
export function bindCall(tokenId: bigint, container: Address, months: number, monthlyFee: bigint): PlannedCall {
  if (!Number.isInteger(months) || months < 1 || months > 120) throw new Error('months must be 1 to 120');
  const name = tapeName(tokenId);
  return {
    to: DEWEB_XLAYER.domainBinding, value: monthlyFee * BigInt(months), label: `bind ${name} for ${months} month(s)`,
    data: encodeFunctionData({ abi: dewebAbi, functionName: 'bind', args: [name, container, BigInt(months)] }),
  };
}

// ------------------------------------------------------------------ read-only status (one node)

/** The two reads this module makes. A viem PublicClient fits (cast it); tests pass a fake. */
export interface DewebReader {
  readContract(args: { address: Address; abi: typeof dewebAbi; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
  getStorageAt(args: { address: Address; slot: Hex }): Promise<Hex | undefined>;
}

const slotAddress = (word: Hex | undefined): Address | null => {
  if (!word || word === '0x' || BigInt(word) === 0n) return null;
  if (BigInt(word) >> 160n !== 0n) return null;
  return getAddress(`0x${pad(word, { size: 32 }).slice(-40)}`);
};
const inList = (a: Address | null, list: readonly Address[]) => a !== null && list.some((x) => x.toLowerCase() === a.toLowerCase());
const read = <T>(r: DewebReader, address: Address, functionName: string, args?: readonly unknown[]) =>
  r.readContract({ address, abi: dewebAbi, functionName, args }) as Promise<T>;
async function tryRead<T>(r: DewebReader, address: Address, functionName: string, args?: readonly unknown[]): Promise<T | null> {
  try { return await read<T>(r, address, functionName, args); } catch { return null; }
}

export type SiteStatus = 'ok' | 'unpaid' | 'not-opened' | 'no-such-cpu' | 'no-such-token' | 'store-changed';

export interface SiteReport {
  name: string;
  gateway: string;
  status: SiteStatus;
  container: Address | null;
  holder: Address | null;
  opened: boolean;
  activated: boolean;
  paths: bigint;
  fallback: string;
  hasIndex: boolean;
  hasTapeApiManifest: boolean;
}

/** TAP-10 §4.2 and §6.2 in order (without a blocklist), plus the file facts a site owner wants to see. */
export async function readSiteStatus(r: DewebReader, id: bigint | number | string): Promise<SiteReport> {
  const tokenId = tokenIdOf(id);
  const base: SiteReport = {
    name: tapeName(tokenId), gateway: gatewayUrl(tokenId), status: 'no-such-cpu', container: null, holder: null,
    opened: false, activated: false, paths: 0n, fallback: '', hasIndex: false, hasTapeApiManifest: false,
  };
  const [siteImpl, bindImpl] = await Promise.all([
    r.getStorageAt({ address: DEWEB_XLAYER.siteRegistry, slot: ERC1967_IMPL_SLOT }),
    r.getStorageAt({ address: DEWEB_XLAYER.domainBinding, slot: ERC1967_IMPL_SLOT }),
  ]);
  if (!inList(slotAddress(siteImpl), DEWEB_XLAYER.acceptedSiteRegistryImpl) || !inList(slotAddress(bindImpl), DEWEB_XLAYER.acceptedDomainBindingImpl)) {
    return { ...base, status: 'store-changed' };
  }
  const count = await read<bigint>(r, DEWEB_XLAYER.factory, 'cpuCount');
  if (CEREBR_CPU_NUMBER >= count) return base;
  const cpu = await tryRead<Address>(r, DEWEB_XLAYER.factory, 'cpuAt', [CEREBR_CPU_NUMBER]);
  if (!cpu || cpu.toLowerCase() !== CEREBR_CIRCUITS.toLowerCase()) return base;
  const container = await read<Address>(r, DEWEB_XLAYER.opener, 'accountOf', [cpu, tokenId]);
  const holder = await tryRead<Address>(r, cpu, 'ownerOf', [tokenId]);
  if (!holder) return { ...base, container, status: 'no-such-token' };
  const opened = await read<boolean>(r, DEWEB_XLAYER.opener, 'isOpened', [cpu, tokenId]);
  const [paths, fallback, index, manifest, live, cLive] = await Promise.all([
    read<bigint>(r, DEWEB_XLAYER.siteRegistry, 'pathCount', [container]),
    tryRead<string>(r, DEWEB_XLAYER.siteRegistry, 'fallbackPath', [container]),
    tryRead<readonly unknown[]>(r, DEWEB_XLAYER.siteRegistry, 'fileInfo', [container, 'index.html']),
    tryRead<readonly unknown[]>(r, DEWEB_XLAYER.siteRegistry, 'fileInfo', [container, TAPEAPI_PATH]),
    tryRead<boolean>(r, DEWEB_XLAYER.domainBinding, 'isLive', [base.name, container]),
    tryRead<boolean>(r, DEWEB_XLAYER.domainBinding, 'isContainerLive', [container]), // reverts on old implementations: false
  ]);
  const activated = live === true || cLive === true;
  const exists = (info: readonly unknown[] | null) => info !== null && BigInt(info[4] as bigint) > 0n;
  const status: SiteStatus = !opened ? 'not-opened' : activated ? 'ok' : 'unpaid';
  return { ...base, status, container, holder, opened, activated, paths, fallback: fallback ?? '', hasIndex: exists(index), hasTapeApiManifest: exists(manifest) };
}

export interface HubReport {
  implementation: Address | null;
  accepted: boolean;
  sealed: boolean;
  owner: Address | null;
  /** TAP-10 §13.8: a client must not send unless the hub is accepted. */
  status: 'accepted' | 'hub-changed';
}

export async function readHubStatus(r: DewebReader): Promise<HubReport> {
  const implementation = slotAddress(await r.getStorageAt({ address: DEWEB_XLAYER.hub, slot: ERC1967_IMPL_SLOT }));
  const sealed = (await tryRead<boolean>(r, DEWEB_XLAYER.hub, 'isSealed')) === true;
  const owner = await tryRead<Address>(r, DEWEB_XLAYER.hub, 'owner');
  const accepted = inList(implementation, DEWEB_XLAYER.acceptedHubImpl);
  return { implementation, accepted, sealed: sealed && (owner === null || BigInt(owner) === 0n), owner, status: accepted ? 'accepted' : 'hub-changed' };
}

// ------------------------------------------------------------------ TAP-11 service manifest and delegation

export const TAPEAPI_PATH = '.well-known/tapeapi.json';
export const MAX_DELEGATION_SECONDS = 31_622_400; // 366 days, TAP-11 §4.3
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** EIP-712 typed data the holder signs with eth_signTypedData_v4 (TAP-11 §4.1). */
export function delegationTypedData(p: { chainId?: number; container: Address; signer: Address; expires: number | bigint }) {
  return {
    domain: { name: 'TapeAPI', version: '1', chainId: p.chainId ?? XLAYER_CHAIN_ID, verifyingContract: DEWEB_XLAYER.hub },
    types: { Delegation: [{ name: 'container', type: 'address' }, { name: 'signer', type: 'address' }, { name: 'expires', type: 'uint64' }] },
    primaryType: 'Delegation',
    message: { container: p.container, signer: p.signer, expires: BigInt(p.expires) },
  } as const;
}

export const delegationDigest = (p: Parameters<typeof delegationTypedData>[0]): Hex => hashTypedData(delegationTypedData(p));

export type DelegationCheck = { ok: true; recovered: Address } | { ok: false; reason: string };

/**
 * TAP-11 §4.3 and §4.4 (ECDSA path only; EIP-1271 holders are not supported here). `holder` must be
 * ownerOf(#ID) read from the chain, never a value from the manifest.
 */
export async function verifyDelegation(p: {
  chainId?: number; container: Address; signer: Address; expires: number; sig: Hex; holder: Address; now: number;
}): Promise<DelegationCheck> {
  if (!Number.isSafeInteger(p.expires) || !(p.now < p.expires && p.expires <= p.now + MAX_DELEGATION_SECONDS)) {
    return { ok: false, reason: 'expires out of range (now < expires <= now + 366 days)' };
  }
  if (!isHex(p.sig) || p.sig.length !== 132) return { ok: false, reason: 'only 65-byte ECDSA signatures are supported' };
  const r = BigInt(p.sig.slice(0, 66));
  const s = BigInt(`0x${p.sig.slice(66, 130)}`);
  let v = Number.parseInt(p.sig.slice(130), 16);
  if (v === 0 || v === 1) v += 27;
  if (v !== 27 && v !== 28) return { ok: false, reason: 'bad v' };
  if (r < 1n || r >= SECP256K1_N || s < 1n || s > SECP256K1_N / 2n) return { ok: false, reason: 'r or s out of range (high s is rejected)' };
  const signature = `${p.sig.slice(0, 130)}${v.toString(16)}` as Hex;
  const recovered = await recoverAddress({ hash: delegationDigest(p), signature });
  if (recovered.toLowerCase() !== p.holder.toLowerCase()) return { ok: false, reason: `recovers to ${recovered}, not the holder` };
  return { ok: true, recovered };
}

export interface TapeApiMethod {
  name: string;
  priceBEM: string;
  params: Record<string, string>;
  returns: Record<string, string>;
  description?: string;
}

/** The free, read-only methods of the Cerebr API (services/src/api/server.ts). Paid x402 asks are not listed: TAP-11 prices only in BEM. */
export const CEREBR_API_METHODS: TapeApiMethod[] = [
  {
    name: 'ask', priceBEM: '0', params: { circuitId: 'string', bits: 'string' },
    returns: { circuitId: 'string', inputBits: 'string', outputBits: 'string', inputsHex: 'string', outputsHex: 'string' },
    description: 'GET /v1/ask/<circuitId>?bits=<pin 0 first>: runs eval() of a Cerebr circuit onchain (X Layer, eth_call) and returns the output bits.',
  },
  {
    name: 'models', priceBEM: '0', params: { circuitId: 'string' },
    returns: { circuitId: 'string', nIn: 'number', nOut: 'number', gates: 'number', owner: 'string', priceUsdtBaseUnits: 'string|null' },
    description: 'GET /v1/models/<circuitId>: the model card of a circuit (pins, gates, owner, oracle price in USDT base units).',
  },
  {
    name: 'health', priceBEM: '0', params: {}, returns: { ok: 'boolean', time: 'string' },
    description: 'GET /v1/health: service status.',
  },
];

export interface TapeApiManifest {
  tapeapi: '0.1';
  name?: string;
  circuits: string;
  tokenId: string;
  container: string;
  signer: string;
  delegation: { expires: number; sig: Hex };
  endpoints: { live: string[]; async: boolean };
  methods: TapeApiMethod[];
}

/** Builds a manifest for `.well-known/tapeapi.json` in the circuit container's site (TAP-11 §3) and validates it. */
export function buildTapeApiManifest(p: {
  tokenId: bigint | number | string; container: Address; signer: Address; expires: number; sig: Hex;
  live?: string[]; name?: string; methods?: TapeApiMethod[];
}): TapeApiManifest {
  const m: TapeApiManifest = {
    tapeapi: '0.1',
    ...(p.name !== undefined ? { name: p.name } : {}),
    circuits: CEREBR_CIRCUITS.toLowerCase(),
    tokenId: tokenIdOf(p.tokenId).toString(),
    container: p.container.toLowerCase(),
    signer: getAddress(p.signer),
    delegation: { expires: p.expires, sig: p.sig },
    endpoints: { live: p.live ?? ['https://cerebr.xyz/v1'], async: false },
    methods: p.methods ?? CEREBR_API_METHODS,
  };
  const errors = validateManifest(m);
  if (errors.length) throw new Error(`invalid manifest: ${errors.join('; ')}`);
  return m;
}

const ADDR_FORM = (s: unknown) => typeof s === 'string' && /^0x[0-9a-fA-F]{40}$/.test(s) && (s === s.toLowerCase() || s === getAddress(s));
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const cp = (s: string) => [...s].length;

/** TAP-11 §3 member rules on a parsed value (provider-side check; duplicate member detection needs the raw text). */
export function validateManifest(m: unknown): string[] {
  const e: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) { if (FORBIDDEN.has(k)) e.push(`forbidden member ${k}`); walk((v as Record<string, unknown>)[k]); }
  };
  walk(m);
  if (!m || typeof m !== 'object' || Array.isArray(m)) return ['top level must be an object'];
  const o = m as Record<string, unknown>;
  if (typeof o.tapeapi !== 'string' || !/^0\.[1-9][0-9]*$/.test(o.tapeapi)) e.push('tapeapi must match 0.<n>');
  if (o.name !== undefined && (typeof o.name !== 'string' || cp(o.name) > 64)) e.push('name: at most 64 code points');
  for (const k of ['circuits', 'container', 'signer']) if (!ADDR_FORM(o[k])) e.push(`${k} must be a lowercase or EIP-55 address`);
  if (typeof o.tokenId !== 'string' || !/^[1-9][0-9]*$/.test(o.tokenId)) e.push('tokenId must be decimal without leading zeros');
  const d = o.delegation as Record<string, unknown> | undefined;
  if (!d || typeof d !== 'object') e.push('delegation is required');
  else {
    if (typeof d.expires !== 'number' || !Number.isSafeInteger(d.expires) || d.expires <= 0) e.push('delegation.expires must be a positive integer');
    if (typeof d.sig !== 'string' || !/^0x(?:[0-9a-fA-F]{2}){65,1024}$/.test(d.sig)) e.push('delegation.sig must be 65 to 1024 bytes of hex');
  }
  const ep = o.endpoints as Record<string, unknown> | undefined;
  if (!ep || typeof ep !== 'object' || !Array.isArray(ep.live) || typeof ep.async !== 'boolean') e.push('endpoints must be { live: string[], async: boolean }');
  else {
    for (const u of ep.live) {
      let ok = false;
      try { const url = new URL(String(u)); ok = url.protocol === 'https:' && !url.search && !url.hash && !url.username && !url.password && !String(u).includes('?') && !String(u).includes('#'); } catch { ok = false; }
      if (!ok) e.push(`endpoints.live: ${String(u)} must be an absolute https URL without query, fragment or credentials`);
    }
    if (ep.live.length === 0 && ep.async !== true) e.push('endpoints: live must be non-empty or async true');
  }
  if (!Array.isArray(o.methods) || o.methods.length === 0) e.push('methods must be a non-empty array');
  else {
    const names = new Set<string>();
    let paid = false;
    for (const x of o.methods as Record<string, unknown>[]) {
      const n = x?.name;
      if (typeof n !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(n) || FORBIDDEN.has(n)) e.push(`bad method name ${String(n)}`);
      else if (names.has(n)) e.push(`duplicate method ${n}`);
      else names.add(n);
      if (typeof x?.priceBEM !== 'string' || !/^[0-9]+(\.[0-9]{1,8})?$/.test(x.priceBEM)) e.push(`${String(n)}: bad priceBEM`);
      else if (x.priceBEM !== '0') paid = true;
      for (const k of ['params', 'returns']) if (!x?.[k] || typeof x[k] !== 'object' || Array.isArray(x[k])) e.push(`${String(n)}: ${k} must be an object`);
      if (x?.description !== undefined && (typeof x.description !== 'string' || cp(x.description) > 256)) e.push(`${String(n)}: description at most 256 code points`);
    }
    const pay = o.payment as Record<string, unknown> | undefined;
    if (paid && (!pay || !ADDR_FORM(pay.escrow) || BigInt(pay.escrow as string) === 0n)) e.push('payment.escrow is required when a method has a price');
  }
  return e;
}

/** The exact bytes to publish (compact JSON, UTF-8, no BOM); at most 65,536 bytes (TAP-11 §3.1). */
export function manifestBytes(m: TapeApiManifest): Uint8Array {
  const b = new TextEncoder().encode(JSON.stringify(m));
  if (b.length > 65_536) throw new Error('manifest larger than 65,536 bytes');
  return b;
}

// ------------------------------------------------------------------ CLI (read-only; prints unsigned calls)
//
//   node services/src/shared/tapesend.ts status <circuitId> [--rpc URL]
//   node services/src/shared/tapesend.ts plan <dir> --circuit <id> [--exclude a,b] [--rpc URL] > plan.json
//   node services/src/shared/tapesend.ts delegation --circuit <id> --signer <addr> --expires <unix> [--rpc URL]
//   node services/src/shared/tapesend.ts manifest --circuit <id> --signer <addr> --expires <unix> --sig <hex> [--live URL]
//
// Steps and the owner's signing commands: scripts/deweb-deploy.md.

const json = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 2);

async function cli(argv: string[]): Promise<void> {
  const [cmd, ...rest] = argv;
  const flag = (k: string) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
  const need = (k: string) => { const v = flag(k); if (v === undefined) throw new Error(`--${k} is required`); return v; };
  const { makeClient, XLAYER_RPC } = await import('./chain.ts');
  const reader = () => makeClient(flag('rpc') ?? XLAYER_RPC) as unknown as DewebReader;
  const containerOf = async (id: bigint) => read<Address>(reader(), DEWEB_XLAYER.opener, 'accountOf', [CEREBR_CIRCUITS, id]);

  if (cmd === 'status') {
    const r = reader();
    console.log(json({ site: await readSiteStatus(r, rest[0] ?? ''), hub: await readHubStatus(r) }));
  } else if (cmd === 'plan') {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join, relative, sep } = await import('node:path');
    const dir = rest[0];
    if (!dir || dir.startsWith('--')) throw new Error('plan <dir> --circuit <id>');
    const id = tokenIdOf(need('circuit'));
    const exclude = (flag('exclude') ?? '').split(',').filter(Boolean);
    const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
    const files = walk(dir)
      .map((p) => ({ p, path: relative(dir, p).split(sep).join('/') }))
      .filter(({ path }) => !exclude.some((x) => path === x || path.startsWith(x.endsWith('/') ? x : `${x}/`)) && !path.endsWith('.map'))
      .map(({ p, path }) => siteFile(path, new Uint8Array(readFileSync(p))));
    const r = reader();
    const container = await containerOf(id);
    const [fee, monthlyFee, opened] = await Promise.all([
      read<bigint>(r, DEWEB_XLAYER.opener, 'FEE'),
      read<bigint>(r, DEWEB_XLAYER.domainBinding, 'monthlyFee'),
      read<boolean>(r, DEWEB_XLAYER.opener, 'isOpened', [CEREBR_CIRCUITS, id]),
    ]);
    const calls = [...(opened ? [] : [openCall(id, fee)]), ...dewebPlan(container, files), bindCall(id, container, Number(flag('months') ?? 1), monthlyFee)];
    console.log(json({
      name: tapeName(id), gateway: gatewayUrl(id), container, opened, openerFee: fee, monthlyFee,
      bytes: files.reduce((a, f) => a + f.size, 0),
      files: files.map(({ path, contentType, size, sha256: h, chunks }) => ({ path, contentType, size, sha256: h, chunks: chunks.length })),
      calls,
    }));
  } else if (cmd === 'delegation') {
    const id = tokenIdOf(need('circuit'));
    const container = await containerOf(id);
    const td = delegationTypedData({ container, signer: getAddress(need('signer')), expires: BigInt(need('expires')) });
    const eip712 = {
      types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], ...td.types },
      primaryType: td.primaryType, domain: td.domain, message: td.message,
    };
    console.log(json({ container, digest: delegationDigest(td.message), typedData: eip712 }));
  } else if (cmd === 'manifest') {
    const id = tokenIdOf(need('circuit'));
    const live = flag('live');
    const m = buildTapeApiManifest({
      tokenId: id, container: await containerOf(id), signer: getAddress(need('signer')), expires: Number(need('expires')),
      sig: need('sig') as Hex, name: 'Cerebr API', ...(live ? { live: [live] } : {}),
    });
    process.stdout.write(new TextDecoder().decode(manifestBytes(m)));
  } else {
    throw new Error('usage: tapesend.ts status <id> | plan <dir> --circuit <id> | delegation --circuit <id> --signer <a> --expires <t> | manifest ... --sig <hex>');
  }
}

if ((import.meta as { main?: boolean }).main) {
  cli(process.argv.slice(2)).catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
