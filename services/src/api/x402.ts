// x402 pay-per-inference for agents: GET /v1/x402/ask/:circuitId?bits=11001
//
// Without a valid payment the route answers HTTP 402 with a standard x402 v2 PaymentRequired object, in
// the body and base64-encoded in the PAYMENT-REQUIRED header. The client pays and repeats the request
// with the proof in PAYMENT-SIGNATURE (x402 v2) or X-PAYMENT (x402 v1 name); both are accepted. A paid
// request returns the verdict and a PAYMENT-RESPONSE (and X-PAYMENT-RESPONSE) settlement header.
//
// Research (read-only calls to X Layer, chain 196, 2026-12-06):
//   - USDT 0x1E4a5963aBFD975d8c9021ce480b42188849D41d ("Tether USD", 6 decimals) has EIP-2612 permit but
//     no EIP-3009: no transferWithAuthorization selector (0xe3ee160e / 0xcf092995) in its bytecode and
//     authorizationState() reverts. The x402 "exact" scheme cannot settle in this token.
//   - USD₮0 0x779Ded0c9e1022225f8E0630b35a9b54bE713736 (6 decimals) does implement EIP-3009 (both
//     transferWithAuthorization variants, receiveWithAuthorization, authorizationState). Its EIP-712
//     domain is name "USD₮0", version "1", chainId 196 (checked against DOMAIN_SEPARATOR()).
//   - Permit2 is deployed at the canonical 0x000000000022D473030F116dDEE9F6B43aC78BA3, but the x402
//     Permit2 proxy path needs a facilitator we could not confirm on chain 196, so it is not offered.
//
// So two schemes, each labelled in the 402 body:
//   1. "exact" (standard x402, EIP-3009) in USD₮0. Verified locally (EIP-712 signature recovery, payee,
//      amount, validity window, nonce unused, balance) and settled by this server's own relayer, which
//      broadcasts transferWithAuthorization and pays the gas. Offered ONLY when RELAYER_KEY is set.
//   2. "cerebr-txhash" (Cerebr fallback, not an x402 standard scheme, BEST-EFFORT) in USDT 0x1E4a: the
//      402 carries a server nonce (HMAC over issue time, randomness, path and bits; single use, short
//      expiry). The client transfers at least `amount` USDT to `payTo` itself, then sends X-PAYMENT with
//      the tx hash, the nonce and an EIP-191 personal_sign signature over (txHash, nonce, path, bits) by
//      the transfer's `from` address (txhashPaymentMessage). The server reads the receipt, recovers the
//      signer, requires a USDT Transfer from that signer to payTo of at least the price, mined no earlier
//      than the nonce was issued, and accepts each hash and each nonce once (persisted). Binding to the
//      sender stops a watcher from spending someone else's transfer seen onchain. It stays best-effort:
//      only EOA payers can sign, and a payer could still reuse an unrelated transfer it made to payTo
//      after the nonce was issued, so use a dedicated X402_PAY_TO that receives nothing else.
// The request is validated (circuit exists, bits fit, no latches) BEFORE any payment is asked for or
// taken, and a payment is only consumed once the verdict was computed.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { IncomingHttpHeaders } from 'node:http';
import {
  createWalletClient, getAddress, http, isAddress, nonceManager, parseAbi, recoverMessageAddress, recoverTypedDataAddress,
  type Address, type Hex, type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bitString, packBitsHex, parseBits, parseCircuitId, unpackBitsHex } from '../shared/bits.ts';
import { XLAYER_RPC, makeClient, modelUrl, optAddress, optBigint } from '../shared/chain.ts';
import { revertReason, type ChainReader } from '../shared/reader.ts';

export const X402_VERSION = 2;
export const X402_CHAIN_ID = 196;
export const X402_NETWORK = 'eip155:196';
export const XLAYER_USDT: Address = '0x1E4a5963aBFD975d8c9021ce480b42188849D41d';
export const XLAYER_USDT0: Address = '0x779Ded0c9e1022225f8E0630b35a9b54bE713736';
export const USDT0_DOMAIN = { name: 'USD₮0', version: '1' } as const;
export const TXHASH_SCHEME = 'cerebr-txhash';
export const DEFAULT_PRICE = 10_000n; // 0.01 USDT (6 decimals)
export const DEFAULT_MAX_TX_AGE_SEC = 3600;
export const EXACT_TIMEOUT_SEC = 300;
/** How long a cerebr-txhash nonce from a 402 stays valid (transfer, mine, retry). */
export const DEFAULT_NONCE_TTL_SEC = 600;
/** Clock tolerance between this server and block timestamps when comparing a transfer with its nonce. */
export const NONCE_SKEW_SEC = 5;
const TRANSFER_TOPIC: Hex = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const MAX_HEADER = 8192;

export const transferWithAuthorizationTypes = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

const eip3009Abi = parseAbi([
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
  'function balanceOf(address owner) view returns (uint256)',
]);

export interface Authorization {
  from: Address;
  to: Address;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: Hex;
}

export interface TxReceiptLite {
  status: 'success' | 'reverted';
  blockNumber: bigint;
  logs: readonly { address: Address; topics: readonly Hex[]; data: Hex }[];
}

/** The chain access the x402 route needs, behind one interface so tests can fake it. */
export interface X402Chain {
  /** null when the transaction is unknown or not mined yet. */
  getReceipt(hash: Hex): Promise<TxReceiptLite | null>;
  blockTimestamp(blockNumber: bigint): Promise<bigint>;
  authorizationUsed?(token: Address, authorizer: Address, nonce: Hex): Promise<boolean>;
  balanceOf?(token: Address, owner: Address): Promise<bigint>;
  /** Present only with RELAYER_KEY: broadcasts transferWithAuthorization, waits, returns the tx hash. */
  settleAuthorization?(token: Address, auth: Authorization, signature: Hex): Promise<Hex>;
}

/** Single-use payment keys (tx hashes, EIP-3009 nonces), optionally persisted to a JSON file. */
export class UsedPayments {
  private readonly keys = new Map<string, number>(); // key -> forget after (ms); 0 = pending reservation
  private readonly file?: string;
  private readonly now: () => number;

  constructor(file?: string, now: () => number = Date.now) {
    this.file = file;
    this.now = now;
    if (file && existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, number>;
      for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && v > now()) this.keys.set(k, v);
    }
  }

  has(key: string): boolean {
    const v = this.keys.get(key);
    return v !== undefined && (v === 0 || v > this.now());
  }

  /** Atomically claim a key for an in-flight request. false if it is used or in flight. */
  reserve(key: string): boolean {
    if (this.has(key)) return false;
    this.keys.set(key, 0);
    return true;
  }

  release(key: string): void {
    if (this.keys.get(key) === 0) this.keys.delete(key);
  }

  /** Mark a reserved key as spent until `forgetAfterMs` (after that the age checks reject it anyway). */
  commit(key: string, forgetAfterMs: number): void {
    this.keys.set(key, forgetAfterMs);
    this.persist();
  }

  private persist(): void {
    const t = this.now();
    for (const [k, v] of this.keys) if (v !== 0 && v <= t) this.keys.delete(k);
    if (!this.file) return;
    const out: Record<string, number> = {};
    for (const [k, v] of this.keys) if (v !== 0) out[k] = v;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}

export interface X402Options {
  payTo: Address;
  chain: X402Chain;
  used: UsedPayments;
  /** Price per verdict in base units of a 6-decimal USD token (default 10000 = 0.01). */
  price?: bigint;
  usdt?: Address;
  usdt0?: Address;
  /** How old a cerebr-txhash payment may be (default 3600 s). */
  maxTxAgeSec?: number;
  /** Origin used for resource.url in the 402 body (default https://cerebr.xyz). */
  publicUrl?: string;
  /** HMAC key for cerebr-txhash nonces (at least 32 bytes). Random per process when unset. */
  nonceSecret?: Uint8Array;
  /** How long a cerebr-txhash nonce stays valid (default 600 s). */
  nonceTtlSec?: number;
  now?: () => number;
}

export interface X402Reply {
  status: number;
  body: unknown;
  headers: Record<string, string>;
}

export interface PaymentRequirements {
  scheme: string;
  network: string;
  amount: string;
  asset: Address;
  payTo: Address;
  maxTimeoutSeconds: number;
  extra: Record<string, unknown>;
}

export const X402_EXPOSE_HEADERS = 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE';

const b64json = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const lower = (a: string) => a.toLowerCase();
const isHash = (v: unknown): v is Hex => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v);
const isUint = (v: unknown): v is string => typeof v === 'string' && /^[0-9]{1,78}$/.test(v);

/**
 * Decode a payment header: base64 JSON (standard), raw JSON, or a bare 0x tx hash. A bare hash decodes to a
 * cerebr-txhash payload without nonce or signature, which the route then refuses with a 402 that explains both.
 */
export function decodePaymentHeader(raw: string): Record<string, unknown> | null {
  const v = raw.trim();
  if (!v || v.length > MAX_HEADER) return null;
  if (isHash(v)) return { x402Version: X402_VERSION, accepted: { scheme: TXHASH_SCHEME, network: X402_NETWORK }, payload: { txHash: v } };
  try {
    const o = JSON.parse(v.startsWith('{') ? v : Buffer.from(v, 'base64').toString('utf8')) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The resource a cerebr-txhash nonce and signature are bound to. */
export interface TxhashBinding {
  /** Canonical route path without the query, e.g. /v1/x402/ask/8. */
  path: string;
  /** The input bits padded to the circuit's pin count, pin 0 first, e.g. 11001. */
  bits: string;
}

/**
 * The EIP-191 (personal_sign) message a cerebr-txhash payer signs with the key that sent the USDT
 * transfer. Clients build it with this helper (or copy the template from the 402 body) and sign it with
 * signMessage / personal_sign; the server recovers the signer and compares it with the transfer's from.
 */
export function txhashPaymentMessage(a: { txHash: string; nonce: string; path: string; bits: string }): string {
  return [
    'Cerebr x402 payment (cerebr-txhash)',
    `Network: ${X402_NETWORK}`,
    `Transaction: ${a.txHash.toLowerCase()}`,
    `Nonce: ${a.nonce}`,
    `Path: ${a.path}`,
    `Bits: ${a.bits}`,
  ].join('\n');
}

const NONCE_RE = /^([0-9]{1,12})\.([0-9a-f]{32})\.([0-9a-f]{64})$/;

function header(headers: IncomingHttpHeaders, name: string): string | undefined {
  const h = headers[name];
  return Array.isArray(h) ? h[0] : h;
}

export class X402Service {
  readonly payTo: Address;
  readonly price: bigint;
  readonly usdt: Address;
  readonly usdt0: Address;
  readonly maxTxAgeSec: number;
  private readonly chain: X402Chain;
  private readonly used: UsedPayments;
  private readonly publicUrl: string;
  private readonly now: () => number;
  private readonly nonceSecret: Uint8Array;
  readonly nonceTtlSec: number;
  /** exact: USD₮0 already promised by in-flight requests, per payer (lowercase address). */
  private readonly reserved = new Map<string, bigint>();
  /** exact: settlements run one at a time through this queue (one relayer, no nonce races). */
  private settleTail: Promise<unknown> = Promise.resolve();

  constructor(o: X402Options) {
    this.payTo = getAddress(o.payTo);
    this.price = o.price ?? DEFAULT_PRICE;
    if (this.price <= 0n) throw new Error('x402 price must be positive');
    this.usdt = getAddress(o.usdt ?? XLAYER_USDT);
    this.usdt0 = getAddress(o.usdt0 ?? XLAYER_USDT0);
    this.maxTxAgeSec = o.maxTxAgeSec ?? DEFAULT_MAX_TX_AGE_SEC;
    this.chain = o.chain;
    this.used = o.used;
    this.publicUrl = (o.publicUrl ?? 'https://cerebr.xyz').replace(/\/+$/, '');
    this.now = o.now ?? Date.now;
    this.nonceSecret = o.nonceSecret ?? randomBytes(32);
    if (this.nonceSecret.length < 32) throw new Error('x402 nonce secret must be at least 32 bytes');
    this.nonceTtlSec = o.nonceTtlSec ?? DEFAULT_NONCE_TTL_SEC;
    if (!Number.isInteger(this.nonceTtlSec) || this.nonceTtlSec < 30) throw new Error('x402 nonce ttl must be an integer of at least 30 seconds');
  }

  private nonceMac(iat: string, rnd: string, b: TxhashBinding): string {
    return createHmac('sha256', this.nonceSecret).update(`cerebr-x402-nonce|${iat}|${rnd}|${b.path}|${b.bits}`).digest('hex');
  }

  /** A fresh cerebr-txhash nonce bound to this path and these bits. Stateless until it is spent. */
  issueNonce(b: TxhashBinding): { nonce: string; issuedAt: number; expiresAt: number } {
    const iat = Math.floor(this.now() / 1000);
    const rnd = randomBytes(16).toString('hex');
    return { nonce: `${iat}.${rnd}.${this.nonceMac(String(iat), rnd, b)}`, issuedAt: iat, expiresAt: iat + this.nonceTtlSec };
  }

  /** Checks a nonce's MAC, binding and age. Does not mark it used. */
  checkNonce(nonce: unknown, b: TxhashBinding): { ok: true; key: string; issuedAt: number; expiresAt: number } | { ok: false; error: string } {
    const m = typeof nonce === 'string' ? NONCE_RE.exec(nonce) : null;
    if (!m) return { ok: false, error: 'cerebr-txhash payload needs the nonce from the 402 reply' };
    const [, iat, rnd, mac] = m;
    const want = Buffer.from(this.nonceMac(iat, rnd, b), 'hex');
    if (!timingSafeEqual(want, Buffer.from(mac, 'hex'))) return { ok: false, error: 'nonce was not issued for this path and bits' };
    const issuedAt = Number(iat);
    const nowSec = Math.floor(this.now() / 1000);
    if (issuedAt > nowSec + NONCE_SKEW_SEC) return { ok: false, error: 'nonce is from the future' };
    if (nowSec > issuedAt + this.nonceTtlSec) return { ok: false, error: 'nonce expired; request a new one (repeat the request without payment)' };
    return { ok: true, key: `nonce:${rnd}`, issuedAt, expiresAt: issuedAt + this.nonceTtlSec };
  }

  /** Runs settlements one after another, whatever the payer. */
  private serialSettle<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.settleTail.then(fn, fn);
    this.settleTail = run.catch(() => undefined);
    return run;
  }

  /** "exact" is offered only when this server can settle it (a relayer key is configured). */
  get exactEnabled(): boolean {
    return !!this.chain.settleAuthorization;
  }

  requirements(bind?: TxhashBinding): PaymentRequirements[] {
    const out: PaymentRequirements[] = [];
    if (this.exactEnabled) {
      out.push({
        scheme: 'exact', network: X402_NETWORK, amount: this.price.toString(), asset: this.usdt0, payTo: this.payTo,
        maxTimeoutSeconds: EXACT_TIMEOUT_SEC,
        extra: { ...USDT0_DOMAIN, decimals: 6, assetTransferMethod: 'eip3009', settlement: 'Cerebr relayer broadcasts transferWithAuthorization and pays the gas' },
      });
    }
    const n = bind ? this.issueNonce(bind) : undefined;
    out.push({
      scheme: TXHASH_SCHEME, network: X402_NETWORK, amount: this.price.toString(), asset: this.usdt, payTo: this.payTo,
      maxTimeoutSeconds: this.nonceTtlSec,
      extra: {
        name: 'Tether USD', decimals: 6, standard: false, security: 'best-effort',
        howTo: 'Transfer at least amount of asset to payTo on X Layer (chain 196) from an EOA, after receiving this reply. Then sign extra.sign.message (with <tx hash> replaced by the transfer hash) using personal_sign (EIP-191) with the key that sent the transfer, and repeat this request with X-PAYMENT: base64 JSON {"x402Version":2,"accepted":{"scheme":"cerebr-txhash","network":"eip155:196"},"payload":{"txHash","nonce","signature"}}. One transfer and one nonce buy one verdict.',
        ...(n && bind
          ? {
              nonce: n.nonce, nonceExpiresAt: n.expiresAt, path: bind.path, bits: bind.bits,
              sign: { method: 'personal_sign (EIP-191)', message: txhashPaymentMessage({ txHash: '<tx hash>', nonce: n.nonce, path: bind.path, bits: bind.bits }) },
            }
          : {}),
      },
    });
    return out;
  }

  paymentRequired(resourcePath: string, circuitId: bigint, error: string, bind?: TxhashBinding): X402Reply {
    const body = {
      x402Version: X402_VERSION,
      error,
      resource: { url: `${this.publicUrl}${resourcePath}`, description: `Cerebr verdict: eval() of circuit #${circuitId} on X Layer`, mimeType: 'application/json' },
      accepts: this.requirements(bind),
      extensions: {
        cerebr: {
          info: {
            schemes: [
              ...(this.exactEnabled ? ['exact: standard x402 EIP-3009 transferWithAuthorization in USD₮0, verified by this server and settled by its relayer'] : []),
              `${TXHASH_SCHEME}: Cerebr fallback (not an x402 standard scheme, best-effort): pay USDT yourself after this reply, then send the tx hash, this nonce and a personal_sign signature by the sender in X-PAYMENT`,
            ],
            why: 'X Layer USDT 0x1E4a5963aBFD975d8c9021ce480b42188849D41d has no EIP-3009 transferWithAuthorization, so the standard exact scheme can only use USD₮0',
            docs: 'https://github.com/NetLayerLabs/Cerebr/blob/main/services/README.md#x402-pay-per-inference',
          },
        },
      },
    };
    return { status: 402, body, headers: { 'payment-required': b64json(body), 'access-control-expose-headers': X402_EXPOSE_HEADERS } };
  }

  /** Handle GET /v1/x402/ask/:circuitId?bits= end to end. */
  async ask(reader: ChainReader, args: { circuitId: string | undefined; bits: string | null; headers: IncomingHttpHeaders; path: string }): Promise<X402Reply> {
    const plain = (status: number, body: unknown): X402Reply => ({ status, body, headers: { 'access-control-expose-headers': X402_EXPOSE_HEADERS } });
    const id = parseCircuitId(args.circuitId);
    if (id === null) return plain(400, { error: 'circuitId must be a positive integer' });
    const bits = parseBits(args.bits ?? '');
    if (!bits) return plain(400, { error: 'bits must be a string of 0 and 1 in pin order, pin 0 first (e.g. ?bits=11001)' });
    let info;
    try {
      info = await reader.circuitInfo(id);
    } catch (e) {
      return plain(404, { error: revertReason(e) });
    }
    if (bits.length > info.nIn) return plain(400, { error: `circuit #${id} has ${info.nIn} inputs, got ${bits.length} bits` });
    if (info.nState > 0) return plain(422, { error: 'this circuit has latches, so eval is not available' });
    const padded = [...bits, ...Array(info.nIn - bits.length).fill(0)];
    const inputsHex = packBitsHex(padded);
    const bind: TxhashBinding = { path: `/v1/x402/ask/${id}`, bits: bitString(padded) };
    const need = (error: string): X402Reply => this.paymentRequired(args.path, id, error, bind);

    const raw = header(args.headers, 'payment-signature') ?? header(args.headers, 'x-payment');
    if (!raw) return need('payment required: send PAYMENT-SIGNATURE or X-PAYMENT');
    const p = decodePaymentHeader(raw);
    if (!p) return need('invalid payment header: expected base64 JSON');
    const accepted = (p.accepted && typeof p.accepted === 'object' ? p.accepted : p) as Record<string, unknown>;
    const scheme = accepted.scheme;
    const network = accepted.network ?? X402_NETWORK;
    if (network !== X402_NETWORK) return need(`unsupported network ${String(network)}, expected ${X402_NETWORK}`);
    const payload = (p.payload && typeof p.payload === 'object' ? p.payload : {}) as Record<string, unknown>;

    const compute = async () => {
      const outputsHex = await reader.evalCircuit(id, inputsHex);
      const out = unpackBitsHex(outputsHex, info.nOut);
      return { circuitId: id.toString(), nIn: info.nIn, nOut: info.nOut, inputBits: bitString(padded), inputsHex, outputsHex, outputBits: bitString(out), model: modelUrl(id) };
    };
    const paid = (verdict: object, settlement: { transaction: Hex; payer: Address; scheme: string; asset: Address; amount: bigint }): X402Reply => {
      const resp = { success: true, transaction: settlement.transaction, network: X402_NETWORK, payer: settlement.payer };
      const enc = b64json(resp);
      return {
        status: 200,
        body: { ...verdict, payment: { scheme: settlement.scheme, network: X402_NETWORK, asset: settlement.asset, amount: settlement.amount.toString(), payer: settlement.payer, transaction: settlement.transaction } },
        headers: { 'payment-response': enc, 'x-payment-response': enc, 'access-control-expose-headers': X402_EXPOSE_HEADERS },
      };
    };

    if (scheme === TXHASH_SCHEME) {
      const { txHash, nonce, signature } = payload;
      if (!isHash(txHash)) return need('cerebr-txhash payload needs txHash (0x + 64 hex)');
      const n = this.checkNonce(nonce, bind);
      if (!n.ok) return need(n.error);
      if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
        return need('cerebr-txhash payload needs signature: personal_sign of extra.sign.message by the transfer sender (65 bytes)');
      }
      const key = `tx:${lower(txHash)}`;
      if (!this.used.reserve(key)) return need('this transaction was already used for a verdict');
      if (!this.used.reserve(n.key)) {
        this.used.release(key);
        return need('this nonce was already used; request a new one');
      }
      let committed = false;
      try {
        const v = await this.verifyTransfer(txHash, { ...bind, nonce: nonce as string, signature: signature as Hex, notBefore: n.issuedAt });
        if (!v.ok) return need(v.error);
        let verdict;
        try {
          verdict = await compute();
        } catch (e) {
          return plain(502, { error: `eval failed, your payment was not consumed, retry with the same hash and nonce: ${revertReason(e)}` });
        }
        this.used.commit(key, (Number(v.blockTimestamp) + this.maxTxAgeSec + 86_400) * 1000);
        this.used.commit(n.key, (n.expiresAt + NONCE_SKEW_SEC + 86_400) * 1000);
        committed = true;
        return paid(verdict, { transaction: txHash, payer: v.payer, scheme: TXHASH_SCHEME, asset: this.usdt, amount: v.amount });
      } finally {
        if (!committed) {
          this.used.release(key);
          this.used.release(n.key);
        }
      }
    }

    if (scheme === 'exact') {
      if (!this.exactEnabled) return need('the exact scheme is not enabled on this server (no relayer configured); use cerebr-txhash');
      if (accepted.asset !== undefined && (typeof accepted.asset !== 'string' || lower(accepted.asset) !== lower(this.usdt0))) {
        return need(`exact is only accepted in USD₮0 ${this.usdt0}`);
      }
      const v = await this.verifyAuthorization(payload);
      if (!v.ok) return need(v.error);
      const key = `auth:${lower(v.auth.from)}:${lower(v.auth.nonce)}`;
      if (!this.used.reserve(key)) return need('this authorization was already used');
      // Promise the amount before any await, so concurrent requests from one payer see each other.
      const payer = lower(v.auth.from);
      const value = BigInt(v.auth.value);
      const promised = (this.reserved.get(payer) ?? 0n) + value;
      this.reserved.set(payer, promised);
      let committed = false;
      try {
        if (this.chain.authorizationUsed && (await this.chain.authorizationUsed(this.usdt0, v.auth.from, v.auth.nonce))) {
          return need('authorization nonce already used onchain');
        }
        if (this.chain.balanceOf && (await this.chain.balanceOf(this.usdt0, v.auth.from)) < promised) {
          return need('insufficient USD₮0 balance (counting your payments still settling)');
        }
        let verdict;
        try {
          verdict = await compute();
        } catch (e) {
          return plain(502, { error: `eval failed, nothing was settled: ${revertReason(e)}` });
        }
        let tx: Hex;
        try {
          tx = await this.serialSettle(() => this.chain.settleAuthorization!(this.usdt0, v.auth, v.signature));
        } catch (e) {
          return need(`settlement failed: ${revertReason(e)}`);
        }
        this.used.commit(key, (Number(v.auth.validBefore) + 86_400) * 1000);
        committed = true;
        return paid(verdict, { transaction: tx, payer: v.auth.from, scheme: 'exact', asset: this.usdt0, amount: value });
      } finally {
        const left = (this.reserved.get(payer) ?? 0n) - value;
        if (left > 0n) this.reserved.set(payer, left);
        else this.reserved.delete(payer);
        if (!committed) this.used.release(key);
      }
    }

    return need(`unsupported scheme ${String(scheme)}`);
  }

  /**
   * cerebr-txhash: the signature over (txHash, nonce, path, bits) recovers an address, and the mined,
   * successful tx holds a USDT Transfer from that address to payTo of at least the price, in a block no
   * older than the nonce (and no older than maxTxAgeSec).
   */
  async verifyTransfer(
    txHash: Hex,
    proof: TxhashBinding & { nonce: string; signature: Hex; notBefore: number },
  ): Promise<{ ok: true; payer: Address; amount: bigint; blockTimestamp: bigint } | { ok: false; error: string }> {
    let signer: Address;
    try {
      signer = await recoverMessageAddress({ message: txhashPaymentMessage({ txHash, nonce: proof.nonce, path: proof.path, bits: proof.bits }), signature: proof.signature });
    } catch {
      return { ok: false, error: 'bad signature' };
    }
    let r: TxReceiptLite | null;
    try {
      r = await this.chain.getReceipt(txHash);
    } catch (e) {
      return { ok: false, error: `could not read the transaction: ${revertReason(e)}` };
    }
    if (!r) return { ok: false, error: 'transaction not found or not mined yet; wait for the receipt and retry' };
    if (r.status !== 'success') return { ok: false, error: 'transaction reverted' };
    const payTo = lower(this.payTo).slice(2);
    const from = lower(signer).slice(2);
    let best: bigint | null = null;
    let anyToPayTo = false;
    for (const log of r.logs) {
      if (lower(log.address) !== lower(this.usdt) || log.topics.length !== 3 || lower(log.topics[0]) !== TRANSFER_TOPIC) continue;
      if (lower(log.topics[2]).slice(26) !== payTo) continue;
      anyToPayTo = true;
      if (lower(log.topics[1]).slice(26) !== from) continue;
      const amount = log.data === '0x' ? 0n : BigInt(log.data);
      if (best === null || amount > best) best = amount;
    }
    if (!anyToPayTo) return { ok: false, error: `no USDT (${this.usdt}) transfer to ${this.payTo} in this transaction` };
    if (best === null) return { ok: false, error: 'the signature does not match the sender of the transfer (sign with the key that sent the USDT)' };
    if (best < this.price) return { ok: false, error: `transfer of ${best} is below the price ${this.price} (USDT base units)` };
    const ts = await this.chain.blockTimestamp(r.blockNumber);
    if (Number(ts) < Math.floor(this.now() / 1000) - this.maxTxAgeSec) return { ok: false, error: `transaction is older than ${this.maxTxAgeSec} seconds` };
    if (Number(ts) < proof.notBefore - NONCE_SKEW_SEC) return { ok: false, error: 'transaction is older than the payment nonce; pay after the 402 reply' };
    return { ok: true, payer: signer, amount: best, blockTimestamp: ts };
  }

  /** exact (EIP-3009): shape, payee, amount, validity window and the EIP-712 signature, all checked locally. */
  async verifyAuthorization(payload: Record<string, unknown>): Promise<{ ok: true; auth: Authorization; signature: Hex } | { ok: false; error: string }> {
    const a = payload.authorization as Record<string, unknown> | undefined;
    const sig = payload.signature;
    if (!a || typeof a !== 'object') return { ok: false, error: 'exact payload needs authorization' };
    if (typeof sig !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(sig)) return { ok: false, error: 'exact payload needs a 65-byte signature' };
    const { from, to, value, validAfter, validBefore, nonce } = a;
    if (typeof from !== 'string' || !isAddress(from) || typeof to !== 'string' || !isAddress(to)) return { ok: false, error: 'authorization from/to must be addresses' };
    if (!isUint(value) || !isUint(validAfter) || !isUint(validBefore) || !isHash(nonce)) return { ok: false, error: 'authorization value/validAfter/validBefore must be decimal strings and nonce 32 bytes' };
    if (lower(to) !== lower(this.payTo)) return { ok: false, error: `authorization must pay ${this.payTo}` };
    if (BigInt(value) < this.price) return { ok: false, error: `authorization value ${value} is below the price ${this.price}` };
    const nowSec = BigInt(Math.floor(this.now() / 1000));
    if (BigInt(validAfter) > nowSec) return { ok: false, error: 'authorization is not valid yet' };
    if (BigInt(validBefore) < nowSec + 30n) return { ok: false, error: 'authorization expires too soon (needs at least 30 seconds left)' };
    const auth: Authorization = { from: getAddress(from), to: getAddress(to), value, validAfter, validBefore, nonce };
    let signer: Address;
    try {
      signer = await recoverTypedDataAddress({
        domain: { ...USDT0_DOMAIN, chainId: X402_CHAIN_ID, verifyingContract: this.usdt0 },
        types: transferWithAuthorizationTypes,
        primaryType: 'TransferWithAuthorization',
        message: { from: auth.from, to: auth.to, value: BigInt(value), validAfter: BigInt(validAfter), validBefore: BigInt(validBefore), nonce },
        signature: sig as Hex,
      });
    } catch {
      return { ok: false, error: 'bad signature' };
    }
    if (lower(signer) !== lower(auth.from)) return { ok: false, error: 'signature does not match authorization.from (only EOA signatures are accepted)' };
    return { ok: true, auth, signature: sig as Hex };
  }
}

/** Real chain access. The relayer (settleAuthorization) exists only when a relayer key is given. */
export function viemX402Chain(client: PublicClient, opts: { rpcUrl: string; relayerKey?: Hex }): X402Chain {
  const chain: X402Chain = {
    async getReceipt(hash) {
      try {
        const r = await client.getTransactionReceipt({ hash });
        return { status: r.status, blockNumber: r.blockNumber, logs: r.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })) };
      } catch (e) {
        if ((e as Error).name === 'TransactionReceiptNotFoundError') return null;
        throw e;
      }
    },
    blockTimestamp: async (blockNumber) => (await client.getBlock({ blockNumber })).timestamp,
    authorizationUsed: (token, authorizer, nonce) => client.readContract({ address: token, abi: eip3009Abi, functionName: 'authorizationState', args: [authorizer, nonce] }),
    balanceOf: (token, owner) => client.readContract({ address: token, abi: eip3009Abi, functionName: 'balanceOf', args: [owner] }),
  };
  if (opts.relayerKey) {
    // nonceManager hands out relayer nonces locally; X402Service also queues settlements one at a time.
    const account = privateKeyToAccount(opts.relayerKey, { nonceManager });
    const wallet = createWalletClient({ account, chain: client.chain, transport: http(opts.rpcUrl, { timeout: 30_000 }) });
    chain.settleAuthorization = async (token, a, signature) => {
      const hash = await wallet.writeContract({
        address: token, abi: eip3009Abi, functionName: 'transferWithAuthorization', chain: client.chain, account,
        args: [a.from, a.to, BigInt(a.value), BigInt(a.validAfter), BigInt(a.validBefore), a.nonce, signature],
      });
      const r = await client.waitForTransactionReceipt({ hash, timeout: 60_000 });
      if (r.status !== 'success') throw new Error(`transferWithAuthorization reverted in ${hash}`);
      return hash;
    };
  }
  return chain;
}

/**
 * Build the service from env, or null when X402_PAY_TO is unset (the route then answers 503). Throws on a
 * malformed value; x402FromEnvSafe turns that into a warning. Never modifies `env`.
 * Env: X402_PAY_TO (required; use a dedicated address that receives nothing else), X402_PRICE (USDT base
 * units, default 10000 = 0.01 USDT), X402_MAX_TX_AGE_SEC (default 3600), X402_NONCE_TTL_SEC (default 600),
 * X402_NONCE_SECRET (hex, at least 32 bytes; random per process when unset), X402_STORE (default
 * ./data/x402-used.json), X402_PUBLIC_URL (default https://cerebr.xyz), RPC_URL, RELAYER_KEY (optional;
 * enables the exact scheme).
 */
export function x402FromEnv(env: NodeJS.ProcessEnv): X402Service | null {
  const relayerKey = env.RELAYER_KEY;
  const payTo = optAddress(env, 'X402_PAY_TO');
  if (!payTo) return null;
  if (relayerKey && !/^0x[0-9a-fA-F]{64}$/.test(relayerKey)) throw new Error('RELAYER_KEY must be a 0x-prefixed 32-byte hex key');
  const rpcUrl = env.RPC_URL || XLAYER_RPC;
  const int = (key: string, def: number, min: number) => {
    const v = env[key] ? Number(env[key]) : def;
    if (!Number.isInteger(v) || v < min) throw new Error(`${key} must be an integer of at least ${min}`);
    return v;
  };
  const maxAge = int('X402_MAX_TX_AGE_SEC', DEFAULT_MAX_TX_AGE_SEC, 60);
  const nonceTtl = int('X402_NONCE_TTL_SEC', DEFAULT_NONCE_TTL_SEC, 30);
  const secretHex = env.X402_NONCE_SECRET ?? '';
  if (secretHex && !/^(0x)?([0-9a-fA-F]{2}){32,}$/.test(secretHex)) throw new Error('X402_NONCE_SECRET must be hex, at least 32 bytes');
  const price = optBigint(env, 'X402_PRICE') ?? DEFAULT_PRICE;
  if (price <= 0n) throw new Error('X402_PRICE must be positive');
  return new X402Service({
    payTo,
    price,
    maxTxAgeSec: maxAge,
    nonceTtlSec: nonceTtl,
    nonceSecret: secretHex ? Buffer.from(secretHex.replace(/^0x/, ''), 'hex') : undefined,
    publicUrl: env.X402_PUBLIC_URL || undefined,
    chain: viemX402Chain(makeClient(rpcUrl), { rpcUrl, relayerKey: relayerKey as Hex | undefined }),
    used: new UsedPayments(env.X402_STORE || './data/x402-used.json'),
  });
}

/** x402FromEnv, but a malformed X402_* (or RELAYER_KEY) disables x402 with a logged warning instead of throwing. */
export function x402FromEnvSafe(
  env: NodeJS.ProcessEnv,
  warn: (msg: string, data: Record<string, unknown>) => void = (msg, data) => console.warn(JSON.stringify({ level: 'warn', msg, ...data })),
): X402Service | null {
  try {
    return x402FromEnv(env);
  } catch (e) {
    warn('x402.disabled', { error: (e as Error).message, note: 'fix the X402_* / RELAYER_KEY settings; the x402 route answers 503 until then' });
    return null;
  }
}
