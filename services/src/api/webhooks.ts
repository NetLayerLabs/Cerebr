// Webhook registrations, kept in one JSON file (atomic write via rename). Each hook gets a random secret,
// returned once at registration (and again only on an explicit rotate); deliveries carry
// x-cerebr-signature = hex HMAC-SHA256(secret, body).

import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isIP } from 'node:net';
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

export const MAX_HOOKS_PER_OWNER = 5;
export const MAX_FAILURES = 20;

export interface Webhook {
  id: string;
  owner: string; // lowercase address
  url: string;
  secret: string;
  createdAt: string;
  failures: number;
}

interface StoreFile {
  version: 1;
  lastSeq: string | null;
  hooks: Webhook[];
}

/** Reject anything but http(s) to a public host. Plain http and private hosts only with allowPrivate. */
export function validateWebhookUrl(raw: unknown, opts: { allowPrivate?: boolean } = {}): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return { ok: false, error: 'url must be a string up to 512 chars' };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, error: 'url is not a valid URL' };
  }
  if (u.username || u.password) return { ok: false, error: 'url must not carry credentials' };
  if (u.protocol !== 'https:' && !(opts.allowPrivate && u.protocol === 'http:')) return { ok: false, error: 'url must be https' };
  if (!opts.allowPrivate && isPrivateHost(u.hostname)) return { ok: false, error: 'url must point to a public host' };
  return { ok: true, url: u.toString() };
}

function ipv4Private(h: string): boolean {
  const [a, b, c] = h.split('.').map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 || // this network, private, loopback, multicast and reserved
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF protocol assignments, TEST-NET-1
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) // TEST-NET-3
  );
}

/** Eight 16-bit groups of an IPv6 address (embedded dotted IPv4 tail allowed), or null. */
export function ipv6Groups(h: string): number[] | null {
  let s = h;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    if (isIP(v4[1]) !== 4) return null;
    const [a, b, c, d] = v4[1].split('.').map(Number);
    s = `${s.slice(0, -v4[1].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parse = (x: string) => (x ? x.split(':').map((g) => parseInt(g, 16)) : []);
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  const out = [...head, ...Array(Math.max(0, fill)).fill(0), ...tail];
  return out.length === 8 && out.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? out : null;
}

function ipv6Private(h: string): boolean {
  const g = ipv6Groups(h);
  if (!g) return true; // unparseable: refuse
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (zero(0, 6)) return true; // ::, ::1 and the deprecated IPv4-compatible ::a.b.c.d
  if (zero(0, 5) && g[5] === 0xffff) return true; // IPv4-mapped ::ffff:a.b.c.d
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return true; // IPv4-translated ::ffff:0:a.b.c.d (::ffff:0:0:0/96)
  if (g[0] === 0x64 && g[1] === 0xff9b) return true; // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (g[0] === 0x100 && zero(1, 4)) return true; // discard-only 100::/64
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true; // Teredo, documentation
  if (g[0] === 0x2002) return true; // 6to4 can tunnel to any IPv4
  if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link local fe80::/10
  if ((g[0] & 0xffc0) === 0xfec0) return true; // site local fec0::/10
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

export function isPrivateHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').replace(/%.*$/, '').toLowerCase().replace(/\.$/, '');
  if (h === '' || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.home.arpa')) return true;
  const kind = isIP(h);
  if (kind === 4) return ipv4Private(h);
  if (kind === 6) return ipv6Private(h);
  return false;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A dns lookup for http.request that refuses private answers. The socket connects to exactly the address
 * checked here, so a rebinding DNS server cannot swap in a private address between check and connect.
 */
export function guardedLookup(hostname: string, options: LookupOptions | LookupCb, cb?: LookupCb): void {
  const callback = (typeof options === 'function' ? options : cb) as LookupCb;
  const opts = typeof options === 'function' ? {} : options;
  dnsLookup(hostname, { ...opts, all: true }, (err, addrs) => {
    if (err) return callback(err, '');
    const list = addrs as LookupAddress[];
    if (list.length === 0 || list.some((a) => isPrivateHost(a.address))) {
      return callback(Object.assign(new Error(`${hostname} resolves to a private address`), { code: 'EPRIVATE' }), '');
    }
    if (opts.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

/**
 * POST a webhook body and return the HTTP status (0 on a network error or a refused host). Without
 * allowPrivate only https to a public address is attempted, and the address is pinned by guardedLookup.
 * Redirects are never followed.
 */
export function deliverWebhook(url: string, body: string, headers: Record<string, string>, opts: { allowPrivate?: boolean; timeoutMs?: number } = {}): Promise<number> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return Promise.resolve(0);
  }
  const isHttps = u.protocol === 'https:';
  if (!isHttps && !(opts.allowPrivate && u.protocol === 'http:')) return Promise.resolve(0);
  if (!opts.allowPrivate && isPrivateHost(u.hostname)) return Promise.resolve(0);
  return new Promise((resolve) => {
    const req = (isHttps ? httpsRequest : httpRequest)(u, {
      method: 'POST',
      headers: { ...headers, 'content-length': Buffer.byteLength(body).toString() },
      lookup: opts.allowPrivate ? undefined : (guardedLookup as never),
      timeout: opts.timeoutMs ?? 5000,
    }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve(0));
    req.end(body);
  });
}

export function signBody(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export class WebhookStore {
  private data: StoreFile;
  readonly file: string;

  constructor(file: string) {
    this.file = file;
    this.data = WebhookStore.load(file);
  }

  private static load(file: string): StoreFile {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<StoreFile>;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.hooks)) {
        return { version: 1, lastSeq: typeof parsed.lastSeq === 'string' ? parsed.lastSeq : null, hooks: parsed.hooks };
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`webhook store ${file} is unreadable: ${(e as Error).message}`);
    }
    return { version: 1, lastSeq: null, hooks: [] };
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  list(owner?: string): Webhook[] {
    const o = owner?.toLowerCase();
    return this.data.hooks.filter((h) => !o || h.owner === o).map((h) => ({ ...h }));
  }

  /**
   * Register owner + url. A duplicate returns the existing hook with created false; the caller must not
   * show its secret again (use rotate for a new one).
   */
  add(owner: string, url: string, now: Date = new Date()): { hook: Webhook; created: boolean } {
    const o = owner.toLowerCase();
    const existing = this.data.hooks.find((h) => h.owner === o && h.url === url);
    if (existing) return { hook: { ...existing }, created: false };
    if (this.data.hooks.filter((h) => h.owner === o).length >= MAX_HOOKS_PER_OWNER) {
      throw new Error(`at most ${MAX_HOOKS_PER_OWNER} webhooks per address`);
    }
    const hook: Webhook = { id: randomBytes(8).toString('hex'), owner: o, url, secret: randomBytes(24).toString('hex'), createdAt: now.toISOString(), failures: 0 };
    this.data.hooks.push(hook);
    this.save();
    return { hook: { ...hook }, created: true };
  }

  /** Replace the secret of one of owner's hooks; returns the updated hook, or null if it is not theirs. */
  rotate(owner: string, id: string): Webhook | null {
    const o = owner.toLowerCase();
    const h = this.data.hooks.find((x) => x.owner === o && x.id === id);
    if (!h) return null;
    h.secret = randomBytes(24).toString('hex');
    this.save();
    return { ...h };
  }

  remove(owner: string, id: string): boolean {
    const o = owner.toLowerCase();
    const before = this.data.hooks.length;
    this.data.hooks = this.data.hooks.filter((h) => !(h.owner === o && h.id === id));
    if (this.data.hooks.length === before) return false;
    this.save();
    return true;
  }

  /** Record a delivery result; a hook that fails MAX_FAILURES times in a row is dropped. */
  recordDelivery(id: string, ok: boolean): void {
    const h = this.data.hooks.find((x) => x.id === id);
    if (!h) return;
    h.failures = ok ? 0 : h.failures + 1;
    if (h.failures >= MAX_FAILURES) this.data.hooks = this.data.hooks.filter((x) => x.id !== id);
    this.save();
  }

  get lastSeq(): bigint | null {
    return this.data.lastSeq === null ? null : BigInt(this.data.lastSeq);
  }

  setLastSeq(seq: bigint): void {
    this.data.lastSeq = seq.toString();
    this.save();
  }
}
