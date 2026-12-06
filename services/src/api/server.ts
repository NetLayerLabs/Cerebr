// Cerebr HTTP API (node:http, no framework). Read-only toward the chain.
//   GET  /v1/health
//   GET  /v1/ask/:circuitId?bits=11001      free eval() passthrough
//   GET  /v1/models/:circuitId             model card: pins, gates, owner, oracle price and stats
//   GET  /v1/auth/nonce?address=0x...       single-use nonce and the sign-in message to sign (see auth.ts)
//   POST /v1/auth {"message","signature"}   exchange the signed message for a 1 hour bearer token
//   GET  /v1/signal                         latest CerebrAgent decision (subscribers only)
//   POST /v1/webhooks {"url": "https://..."} register a webhook (subscribers only); secret returned once
//   POST /v1/webhooks/:id/rotate            new secret for one of your webhooks, returned once
//   GET  /v1/webhooks                       list your webhooks (subscribers only, secrets hidden)
//   DELETE /v1/webhooks/:id                 remove one of your webhooks (subscribers only)
//   GET  /v1/x402/ask/:circuitId?bits=      paid verdict for agents: HTTP 402 until paid (see x402.ts)

import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import type { Address } from 'viem';
import { FALLBACK_NAMES, VERDICT_NAMES, explainInputs } from '../../../sdk/src/neuro/agent.ts';
import { bitString, packBitsHex, parseBits, parseCircuitId, unpackBitsHex } from '../shared/bits.ts';
import { modelUrl } from '../shared/chain.ts';
import { revertReason, type ChainReader, type Decision } from '../shared/reader.ts';
import { AUTH_CHAIN_ID, AuthService, authenticate } from './auth.ts';
import { ipv6Groups } from './webhooks.ts';
import { validateWebhookUrl, type WebhookStore } from './webhooks.ts';
import { x402FromEnvSafe, type X402Service } from './x402.ts';

export interface ApiOptions {
  reader: ChainReader;
  store: WebhookStore;
  agent: Address;
  signalPlanId?: bigint;
  allowPrivateWebhooks?: boolean;
  /** Requests per minute per client IP (default 120). */
  rateLimit?: number;
  /** Sign-in nonces and tokens. Defaults to domain authDomain with a random per-process secret. */
  auth?: AuthService;
  /** The SIWE domain when `auth` is not given (default cerebr.xyz). */
  authDomain?: string;
  /** Honour X-Forwarded-For, but only from a loopback peer (a reverse proxy on the same host). */
  trustProxy?: boolean;
  /**
   * x402 pay-per-inference. undefined: built from env (X402_PAY_TO etc.; a malformed value disables it with a
   * logged warning; process.env is only read, never changed); null: disabled (503).
   */
  x402?: X402Service | null;
  now?: () => number;
}

const MAX_BODY = 4096;
const RATE_WINDOW_MS = 60_000;
const MAX_TRACKED_CLIENTS = 50_000;

function isLoopback(ip: string): boolean {
  const v = ip.replace(/^::ffff:/i, '');
  return isIP(v) === 4 ? v.startsWith('127.') : v === '::1';
}

/** Rate-limit key: IPv4 as is, IPv6 by its /64 (one host usually holds a whole /64). */
export function rateKey(ip: string): string {
  const v = ip.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1');
  if (isIP(v) !== 6) return v;
  const g = ipv6Groups(v.replace(/%.*$/, ''));
  return g ? `${g.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64` : v;
}

/**
 * The client address for rate limiting. X-Forwarded-For is honoured only with trustProxy and only when
 * the socket peer is loopback (nginx on the same host); then its last entry is the address nginx saw.
 */
export function clientIp(req: Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } }, trustProxy = false): string {
  const peer = req.socket.remoteAddress ?? 'unknown';
  if (!trustProxy || !isLoopback(peer)) return peer;
  const raw = req.headers['x-forwarded-for'];
  const xff = (Array.isArray(raw) ? raw.join(',') : raw ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const last = xff[xff.length - 1];
  return last && isIP(last) ? last : peer;
}

export function decisionJson(d: Decision, agent: Address) {
  const pins = explainInputs(d.inputs);
  return {
    agent,
    seq: d.seq.toString(),
    blockNumber: d.blockNumber.toString(),
    timestamp: Number(d.timestamp),
    time: new Date(Number(d.timestamp) * 1000).toISOString(),
    verdict: VERDICT_NAMES[d.verdict] ?? `unknown(${d.verdict})`,
    fallback: FALLBACK_NAMES[d.reason] ?? `unknown(${d.reason})`,
    inputs: d.inputs,
    outputs: d.outputs,
    pins: { calm: pins.calm, active: pins.active, rested: pins.rested, spike: pins.spike, refractory: pins.refractory },
    basefeeWei: d.basefee.toString(),
    emaWei: d.ema.toString(),
    viaBrainWallet: d.viaBrainWallet,
    replay: `CerebrAgent(${agent}).replay(${d.seq})`,
  };
}

function send(res: ServerResponse, code: number, body: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, authorization, payment-signature, x-payment',
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    ...extra,
  });
  res.end(JSON.stringify(body, null, 2));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('body is not JSON'), { status: 400 });
  }
}

export function createApi(opts: ApiOptions): Server {
  const now = opts.now ?? Date.now;
  const limit = opts.rateLimit ?? 120;
  const authSvc = opts.auth ?? new AuthService({ domain: opts.authDomain ?? 'cerebr.xyz', secret: randomBytes(32) });
  // Map order is insertion order and a key is re-inserted when its window restarts, so the oldest
  // windows come first: expiry walks from the front and stops at the first live one.
  const hits = new Map<string, { windowStart: number; count: number }>();
  const x402 = opts.x402 === undefined ? x402FromEnvSafe(process.env) : opts.x402;

  function rateLimited(req: IncomingMessage): boolean {
    const key = rateKey(clientIp(req, opts.trustProxy));
    const t = now();
    for (const [k, v] of hits) {
      if (t - v.windowStart < RATE_WINDOW_MS) break;
      hits.delete(k);
    }
    const h = hits.get(key);
    if (!h || t - h.windowStart >= RATE_WINDOW_MS) {
      hits.delete(key);
      while (hits.size >= MAX_TRACKED_CLIENTS) hits.delete(hits.keys().next().value as string);
      hits.set(key, { windowStart: t, count: 1 });
      return false;
    }
    h.count++;
    return h.count > limit;
  }

  async function auth(req: IncomingMessage) {
    const r = opts.reader;
    const planId = opts.signalPlanId;
    return authenticate(req.headers, {
      auth: authSvc,
      isActive: r.isSubscribed && planId !== undefined ? (addr) => r.isSubscribed!(planId, addr) : undefined,
      now: now(),
    });
  }

  const signIn = { nonce: 'GET /v1/auth/nonce?address=<your address>', exchange: 'POST /v1/auth {"message","signature"}', then: 'Authorization: Bearer <token>' };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    const method = req.method ?? 'GET';
    if (method === 'OPTIONS') return send(res, 204, null);
    if (rateLimited(req)) return send(res, 429, { error: 'rate limited, try again in a minute' });
    if (parts[0] !== 'v1') return send(res, 404, { error: 'not found', docs: 'see services/README.md' });

    const route = parts[1];
    if (route === 'health' && method === 'GET') {
      return send(res, 200, { ok: true, time: new Date(now()).toISOString(), auth: { domain: authSvc.domain, chainId: AUTH_CHAIN_ID, ...signIn }, oracle: !!opts.reader.priceOf, subscriptions: !!opts.reader.isSubscribed && opts.signalPlanId !== undefined, x402: x402 ? { route: '/v1/x402/ask/:circuitId?bits=', schemes: x402.requirements().map((q) => q.scheme), priceUsdtBaseUnits: x402.price.toString() } : null });
    }

    if (route === 'auth' && parts[2] === 'nonce' && method === 'GET') {
      const r = authSvc.issueNonce(url.searchParams.get('address') ?? '', now());
      if (!r.ok) return send(res, r.status, { error: r.error });
      return send(res, 200, { nonce: r.nonce, message: r.message, issuedAt: r.issuedAt, expirationTime: r.expirationTime, next: signIn.exchange });
    }

    if (route === 'auth' && !parts[2] && method === 'POST') {
      let body: unknown;
      try {
        body = await readJson(req);
      } catch (e) {
        return send(res, (e as { status?: number }).status ?? 400, { error: (e as Error).message });
      }
      const r = await authSvc.exchange(body, (a) => opts.reader.verifyMessage(a), now());
      if (!r.ok) return send(res, r.status, { error: r.error, ...signIn });
      return send(res, 200, { token: r.token, tokenType: 'Bearer', address: r.address, expiresAt: r.expiresAt });
    }

    if (route === 'ask' && method === 'GET') {
      const id = parseCircuitId(parts[2]);
      if (id === null) return send(res, 400, { error: 'circuitId must be a positive integer' });
      const bits = parseBits(url.searchParams.get('bits') ?? '');
      if (!bits) return send(res, 400, { error: 'bits must be a string of 0 and 1 in pin order, pin 0 first (e.g. ?bits=11001)' });
      try {
        const info = await opts.reader.circuitInfo(id);
        if (bits.length > info.nIn) return send(res, 400, { error: `circuit #${id} has ${info.nIn} inputs, got ${bits.length} bits` });
        if (info.nState > 0) return send(res, 422, { error: 'this circuit has latches, so eval is not available' });
        const padded = [...bits, ...Array(info.nIn - bits.length).fill(0)]; // missing pins are 0, like the bot
        const inputsHex = packBitsHex(padded);
        const outputsHex = await opts.reader.evalCircuit(id, inputsHex);
        const out = unpackBitsHex(outputsHex, info.nOut);
        return send(res, 200, { circuitId: id.toString(), nIn: info.nIn, nOut: info.nOut, inputBits: bitString(padded), inputsHex, outputsHex, outputBits: bitString(out), model: modelUrl(id) });
      } catch (e) {
        return send(res, 422, { error: revertReason(e) });
      }
    }

    if (route === 'models' && method === 'GET') {
      const id = parseCircuitId(parts[2]);
      if (id === null) return send(res, 400, { error: 'circuitId must be a positive integer' });
      let info;
      try {
        info = await opts.reader.circuitInfo(id);
      } catch (e) {
        return send(res, 404, { error: revertReason(e) });
      }
      const owner = await opts.reader.ownerOf(id);
      let price: string | null = null;
      let stats: { calls: string; revenue: string } | null = null;
      if (opts.reader.priceOf && opts.reader.oracleStats) {
        try {
          price = (await opts.reader.priceOf(id)).toString();
          const s = await opts.reader.oracleStats(id);
          stats = { calls: s.calls.toString(), revenue: s.revenue.toString() };
        } catch {
          // oracle unreachable: card without pricing
        }
      }
      return send(res, 200, {
        circuitId: id.toString(), nIn: info.nIn, nOut: info.nOut, nState: info.nState, gates: info.gateCount,
        evaluable: info.nState === 0, owner, priceUsdtBaseUnits: price, usdtDecimals: 6, stats, page: modelUrl(id),
      });
    }

    if (route === 'signal' && method === 'GET') {
      const a = await auth(req);
      if (!a.ok) return send(res, a.status, { error: a.error, ...signIn });
      const d = await opts.reader.latestDecision();
      if (!d) return send(res, 404, { error: 'the agent has not recorded a decision yet' });
      return send(res, 200, decisionJson(d, opts.agent));
    }

    if (route === 'webhooks') {
      const a = await auth(req);
      if (!a.ok) return send(res, a.status, { error: a.error, ...signIn });
      if (method === 'POST' && !parts[2]) {
        let body: unknown;
        try {
          body = await readJson(req);
        } catch (e) {
          return send(res, (e as { status?: number }).status ?? 400, { error: (e as Error).message });
        }
        const v = validateWebhookUrl((body as { url?: unknown } | null)?.url, { allowPrivate: opts.allowPrivateWebhooks });
        if (!v.ok) return send(res, 400, { error: v.error });
        try {
          const { hook, created } = opts.store.add(a.address, v.url);
          if (!created) {
            // never show a secret twice: a lost secret is replaced only by an explicit rotate
            return send(res, 409, { error: 'this url is already registered for your address', id: hook.id, rotate: `POST /v1/webhooks/${hook.id}/rotate` });
          }
          return send(res, 201, { id: hook.id, url: hook.url, secret: hook.secret, note: 'deliveries carry x-cerebr-signature = hex HMAC-SHA256(secret, raw body)' });
        } catch (e) {
          return send(res, 409, { error: (e as Error).message });
        }
      }
      if (method === 'POST' && parts[2] && parts[3] === 'rotate' && !parts[4]) {
        const hook = opts.store.rotate(a.address, parts[2]);
        if (!hook) return send(res, 404, { error: 'no such webhook for this address' });
        return send(res, 200, { id: hook.id, url: hook.url, secret: hook.secret, note: 'the old secret stops working now' });
      }
      if (method === 'GET' && !parts[2]) {
        return send(res, 200, { webhooks: opts.store.list(a.address).map(({ secret: _s, ...h }) => h) });
      }
      if (method === 'DELETE' && parts[2] && !parts[3]) {
        return opts.store.remove(a.address, parts[2]) ? send(res, 200, { removed: parts[2] }) : send(res, 404, { error: 'no such webhook for this address' });
      }
      return send(res, 405, { error: 'method not allowed' });
    }

    if (route === 'x402' && parts[2] === 'ask' && !parts[4] && method === 'GET') {
      if (!x402) return send(res, 503, { error: 'x402 payments are not configured on this server (X402_PAY_TO unset)' });
      const r = await x402.ask(opts.reader, { circuitId: parts[3], bits: url.searchParams.get('bits'), headers: req.headers, path: url.pathname + url.search });
      return send(res, r.status, r.body, r.headers);
    }

    return send(res, 404, { error: 'not found', routes: ['/v1/health', '/v1/auth/nonce?address=', '/v1/auth', '/v1/ask/:circuitId?bits=', '/v1/models/:circuitId', '/v1/signal', '/v1/webhooks', '/v1/x402/ask/:circuitId?bits='] });
  }

  return createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) send(res, 500, { error: 'internal error' });
      console.error(JSON.stringify({ level: 'error', msg: 'api.unhandled', error: String((e as Error)?.message ?? e) }));
    });
  });
}
