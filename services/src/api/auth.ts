// Subscriber authentication for the paid signal feed, Sign-In with Ethereum (EIP-4361) style:
//   1. GET  /v1/auth/nonce?address=0x...  the server issues a single-use nonce and the exact message to sign
//      (domain, address, chain 196, nonce, issued-at, expiration at most 5 minutes later).
//   2. POST /v1/auth {"message","signature"}  the server checks every field and the nonce, verifies the
//      signature (EOA or ERC-1271), marks the nonce used and returns a short-lived bearer token bound to that
//      address.
//   3. Authorization: Bearer <token> on /v1/signal and /v1/webhooks. The subscription itself is checked
//      onchain with CerebrSubscriptions.isActive on every request, so a lapsed subscription stops at once.
// Nonces are stateless: nonce = issued-at (12 hex) + random (16 hex) + HMAC-SHA256(AUTH_SECRET, domain, address,
// issued-at, random) (32 hex). Issuing one stores nothing, so an unauthenticated flood of nonce requests cannot
// fill memory or deny sign-in to anyone. Only a nonce that comes back with a valid signature is remembered, in a
// used-set that forgets each entry once the nonce has expired anyway (MESSAGE_TTL_MS). The used-set is bounded
// (MAX_USED_NONCES): when it is full the oldest entry is dropped and every nonce issued at or before that entry
// is refused from then on, so a replay never succeeds; at worst a sign-in started before the flood has to fetch
// a new nonce. A failed exchange (bad signature, wrong field) does not burn the nonce. Nonces issued before the
// process started are refused too, since the used-set does not survive a restart.
// A signature is therefore good for one exchange only, and a token for TOKEN_TTL_MS; sharing either is
// bounded by those lifetimes. Tokens are HMAC-SHA256 signed with the server's AUTH_SECRET.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getAddress, isAddress, isHex, type Address, type Hex } from 'viem';
import { createSiweMessage, parseSiweMessage } from 'viem/siwe';

export const AUTH_CHAIN_ID = 196;
/** Longest allowed gap between a message's issued-at and its expiration, and a nonce's lifetime. */
export const MESSAGE_TTL_MS = 5 * 60 * 1000;
/** Clock skew tolerated for a client-built issued-at in the future. */
export const CLOCK_SKEW_MS = 60 * 1000;
export const TOKEN_TTL_MS = 60 * 60 * 1000;
/** Most used nonces remembered at once (each for at most MESSAGE_TTL_MS). */
export const MAX_USED_NONCES = 100_000;
export const AUTH_STATEMENT = 'Sign in to the Cerebr signal API.';
const TOKEN_PREFIX = 'cbr1';
const NONCE_PREFIX = 'cbrn1';
const NONCE_RE = /^([0-9a-f]{12})([0-9a-f]{16})([0-9a-f]{32})$/;

export type VerifyFn = (args: { address: Address; message: string; signature: Hex }) => Promise<boolean>;
export type IsActiveFn = (address: Address) => Promise<boolean>;

export type AuthResult =
  | { ok: true; address: Address }
  | { ok: false; status: 401 | 402 | 503; error: string };

type Headers = Record<string, string | string[] | undefined>;

function header(h: Headers, key: string): string | undefined {
  const v = h[key];
  return Array.isArray(v) ? v[0] : v;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** Issues nonces, exchanges signed messages for tokens and checks tokens. One per API process. */
export class AuthService {
  readonly domain: string;
  readonly uri: string;
  private readonly secret: Buffer;
  /** Nonces exchanged for a token, with when they expire. Insertion order is (roughly) issue order. */
  private readonly used = new Map<string, number>();
  /** Nonces issued at or before this time (ms) are refused: the used-set has forgotten some of them. */
  private floor = -1;

  /** `startedAt` (ms, default now): nonces issued before it are refused, as the used-set starts empty. */
  constructor(opts: { domain: string; secret: Buffer; uri?: string; startedAt?: number }) {
    if (opts.secret.length < 32) throw new Error('AUTH_SECRET must be at least 32 bytes');
    this.domain = opts.domain;
    this.uri = opts.uri ?? `https://${opts.domain}`;
    this.secret = opts.secret;
    this.floor = (opts.startedAt ?? Date.now()) - 1;
  }

  private sweep(now: number): void {
    // Entries are added in exchange order, and nonces are only accepted within MESSAGE_TTL_MS of issue, so
    // expiries are close to sorted; stop at the first live one.
    for (const [n, expires] of this.used) {
      if (expires > now) break;
      this.used.delete(n);
    }
  }

  /** How many used nonces are remembered right now. */
  get usedNonces(): number {
    return this.used.size;
  }

  private nonceMac(address: string, iat: string, rand: string): string {
    return createHmac('sha256', this.secret).update(`${NONCE_PREFIX}.${this.domain}.${address.toLowerCase()}.${iat}.${rand}`).digest('hex').slice(0, 32);
  }

  /** When a nonce was issued (ms), if this server issued it for `address`; otherwise null. */
  private nonceIssuedAt(nonce: string, address: string): number | null {
    const m = NONCE_RE.exec(nonce);
    if (!m) return null;
    const want = Buffer.from(this.nonceMac(address, m[1], m[2]), 'hex');
    const got = Buffer.from(m[3], 'hex');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    return parseInt(m[1], 16);
  }

  /** A fresh single-use nonce for `address`, plus the message the client should sign as is. Stores nothing. */
  issueNonce(address: string, now: number): { ok: true; nonce: string; message: string; issuedAt: string; expirationTime: string } | { ok: false; status: 400; error: string } {
    if (!isAddress(address, { strict: false })) return { ok: false, status: 400, error: 'address must be a 0x address' };
    const checksummed = getAddress(address);
    const iat = Math.max(0, Math.floor(now)).toString(16).padStart(12, '0');
    const rand = randomBytes(8).toString('hex');
    const nonce = `${iat}${rand}${this.nonceMac(checksummed, iat, rand)}`;
    const issuedAt = new Date(now);
    const expirationTime = new Date(now + MESSAGE_TTL_MS);
    const message = createSiweMessage({
      domain: this.domain, address: checksummed, statement: AUTH_STATEMENT, uri: this.uri, version: '1',
      chainId: AUTH_CHAIN_ID, nonce, issuedAt, expirationTime,
    });
    return { ok: true, nonce, message, issuedAt: issuedAt.toISOString(), expirationTime: expirationTime.toISOString() };
  }

  /**
   * Check a signed sign-in message and return a bearer token. The nonce is marked used only once the signature
   * is valid, so a signature can never be exchanged twice, and garbage cannot burn someone else's nonce.
   */
  async exchange(body: unknown, verify: VerifyFn, now: number): Promise<{ ok: true; token: string; address: Address; expiresAt: string } | { ok: false; status: 400 | 401; error: string }> {
    const { message, signature } = (body ?? {}) as { message?: unknown; signature?: unknown };
    if (typeof message !== 'string' || message.length === 0 || message.length > 2048) return { ok: false, status: 400, error: 'message must be the signed sign-in message' };
    if (typeof signature !== 'string' || !isHex(signature) || signature.length < 132 || signature.length > 4096) return { ok: false, status: 400, error: 'signature must be a hex signature' };
    let m: ReturnType<typeof parseSiweMessage>;
    try {
      m = parseSiweMessage(message);
    } catch {
      return { ok: false, status: 400, error: 'message is not a sign-in message' };
    }
    if (!m.nonce) return { ok: false, status: 401, error: 'message has no nonce' };
    if (!m.address) return { ok: false, status: 401, error: 'message has no address' };
    const nonceErr = 'unknown, used or expired nonce: get a new one from /v1/auth/nonce';
    this.sweep(now);
    const issued = this.nonceIssuedAt(m.nonce, m.address);
    if (issued === null) {
      // Tell a nonce minted for another address apart from garbage, for a clearer error.
      return { ok: false, status: 401, error: NONCE_RE.test(m.nonce) ? 'nonce was issued for another address, or not by this server' : nonceErr };
    }
    const nonceExpires = issued + MESSAGE_TTL_MS;
    if (nonceExpires <= now || issued > now + CLOCK_SKEW_MS || issued <= this.floor || this.used.has(m.nonce)) return { ok: false, status: 401, error: nonceErr };
    if (m.domain !== this.domain) return { ok: false, status: 401, error: `domain must be ${this.domain}` };
    if (m.chainId !== AUTH_CHAIN_ID) return { ok: false, status: 401, error: `chain id must be ${AUTH_CHAIN_ID}` };
    if (m.version !== '1') return { ok: false, status: 401, error: 'version must be 1' };
    if (!m.issuedAt || !m.expirationTime) return { ok: false, status: 401, error: 'message needs issued-at and expiration time' };
    const iat = m.issuedAt.getTime();
    const exp = m.expirationTime.getTime();
    if (!Number.isFinite(iat) || !Number.isFinite(exp)) return { ok: false, status: 401, error: 'bad issued-at or expiration time' };
    if (iat > now + CLOCK_SKEW_MS || iat < now - MESSAGE_TTL_MS) return { ok: false, status: 401, error: 'issued-at is not recent' };
    if (exp <= now) return { ok: false, status: 401, error: 'message has expired' };
    if (exp - iat > MESSAGE_TTL_MS) return { ok: false, status: 401, error: 'expiration time may be at most 5 minutes after issued-at' };
    if (m.notBefore && !(m.notBefore.getTime() <= now)) return { ok: false, status: 401, error: 'message is not valid yet' };
    let valid = false;
    try {
      valid = await verify({ address: m.address, message, signature: signature as Hex });
    } catch {
      valid = false; // a malformed signature verifies as false
    }
    if (!valid) return { ok: false, status: 401, error: 'bad signature' };
    // Re-check after the await: two exchanges of the same signature may have raced through verify.
    if (this.used.has(m.nonce) || issued <= this.floor) return { ok: false, status: 401, error: nonceErr };
    this.remember(m.nonce, nonceExpires, now);
    const address = getAddress(m.address);
    const expires = now + TOKEN_TTL_MS;
    return { ok: true, token: this.mint(address, expires), address, expiresAt: new Date(expires).toISOString() };
  }

  private remember(nonce: string, expires: number, now: number): void {
    this.sweep(now);
    while (this.used.size >= MAX_USED_NONCES) {
      const [oldest] = this.used.keys();
      const m = NONCE_RE.exec(oldest);
      if (m) this.floor = Math.max(this.floor, parseInt(m[1], 16));
      this.used.delete(oldest);
    }
    this.used.set(nonce, expires);
  }

  private mac(payload: string): Buffer {
    return createHmac('sha256', this.secret).update(`${TOKEN_PREFIX}.${this.domain}.${payload}`).digest();
  }

  mint(address: Address, expires: number): string {
    const payload = b64url(JSON.stringify({ a: address.toLowerCase(), exp: expires }));
    return `${TOKEN_PREFIX}.${payload}.${b64url(this.mac(payload))}`;
  }

  /** The address a token is bound to, or null when it is malformed, forged or expired. */
  check(token: string, now: number): Address | null {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || token.length > 512) return null;
    const [, payload, sig] = parts;
    const want = this.mac(payload);
    const got = Buffer.from(sig, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    try {
      const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { a?: unknown; exp?: unknown };
      if (typeof p.a !== 'string' || !isAddress(p.a, { strict: false }) || typeof p.exp !== 'number' || p.exp <= now) return null;
      return getAddress(p.a);
    } catch {
      return null;
    }
  }
}

/**
 * Check the bearer token, then the onchain subscription.
 * `isActive` undefined means the service has no subscriptions contract configured (503).
 */
export async function authenticate(
  headers: Headers,
  deps: { auth: AuthService; isActive?: IsActiveFn; now?: number },
): Promise<AuthResult> {
  const h = header(headers, 'authorization')?.trim();
  const m = h ? /^Bearer\s+(\S+)$/i.exec(h) : null;
  if (!m) return { ok: false, status: 401, error: 'missing bearer token: sign in with GET /v1/auth/nonce then POST /v1/auth' };
  const address = deps.auth.check(m[1], deps.now ?? Date.now());
  if (!address) return { ok: false, status: 401, error: 'invalid or expired token: sign in again' };
  if (!deps.isActive) return { ok: false, status: 503, error: 'subscriptions are not configured on this server' };
  let active = false;
  try {
    active = await deps.isActive(address);
  } catch {
    return { ok: false, status: 503, error: 'could not read the subscription onchain' };
  }
  if (!active) return { ok: false, status: 402, error: 'no active signal subscription for this address' };
  return { ok: true, address };
}
