// Entry point: node src/api/main.ts. Env: RPC_URL, PORT, HOST, SUBSCRIPTIONS_ADDRESS, SIGNAL_PLAN_ID,
// ORACLE_ADDRESS, CIRCUITS_ADDRESS, AGENT_ADDRESS, WEBHOOK_STORE, POLL_SEC, ALLOW_PRIVATE_WEBHOOKS,
// AUTH_DOMAIN (the sign-in domain, default cerebr.xyz), AUTH_SECRET (hex, at least 32 bytes, signs bearer
// tokens; random per process when unset), TRUST_PROXY=1 (honour X-Forwarded-For from a loopback proxy).
// No private key is read unless RELAYER_KEY is set (x402 exact settlement); otherwise the API only makes eth_call reads.
// x402: X402_PAY_TO, X402_PRICE, X402_MAX_TX_AGE_SEC, X402_NONCE_TTL_SEC, X402_NONCE_SECRET, X402_STORE,
// X402_PUBLIC_URL, RELAYER_KEY (see x402.ts). A malformed value disables x402 with a warning.

import { randomBytes } from 'node:crypto';
import { CEREBR_AGENT, CIRCUITS, XLAYER_RPC, makeClient, optAddress, optBigint } from '../shared/chain.ts';
import { viemReader } from '../shared/reader.ts';
import { AuthService } from './auth.ts';
import { startPoller } from './poller.ts';
import { createApi } from './server.ts';
import { WebhookStore } from './webhooks.ts';
import { x402FromEnvSafe } from './x402.ts';

const env = process.env;
const log = (msg: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...data }));

const rpcUrl = env.RPC_URL || XLAYER_RPC;
const circuits = optAddress(env, 'CIRCUITS_ADDRESS', CIRCUITS)!;
const agent = optAddress(env, 'AGENT_ADDRESS', CEREBR_AGENT)!;
const oracle = optAddress(env, 'ORACLE_ADDRESS');
const subscriptions = optAddress(env, 'SUBSCRIPTIONS_ADDRESS');
const signalPlanId = optBigint(env, 'SIGNAL_PLAN_ID');
const allowPrivateWebhooks = env.ALLOW_PRIVATE_WEBHOOKS === '1';
const port = Number(env.PORT || 8790);
const host = env.HOST || '127.0.0.1';
const trustProxy = env.TRUST_PROXY === '1';
const authDomain = env.AUTH_DOMAIN || 'cerebr.xyz';
const authSecretHex = env.AUTH_SECRET ?? '';
delete env.AUTH_SECRET;
if (authSecretHex && !/^(0x)?([0-9a-fA-F]{2}){32,}$/.test(authSecretHex)) throw new Error('AUTH_SECRET must be hex, at least 32 bytes');
const authSecret = authSecretHex ? Buffer.from(authSecretHex.replace(/^0x/, ''), 'hex') : randomBytes(32);
const pollSec = Math.max(5, Number(env.POLL_SEC || 30));

const reader = viemReader(makeClient(rpcUrl), { circuits, agent, oracle, subscriptions });
const store = new WebhookStore(env.WEBHOOK_STORE || './data/webhooks.json');
const auth = new AuthService({ domain: authDomain, secret: authSecret });
const x402 = x402FromEnvSafe(env, (msg, data) => log(msg, { level: 'warn', ...data }));
// The entry point owns the process: once x402 holds the relayer key, drop it from the environment.
delete env.RELAYER_KEY;
delete env.X402_NONCE_SECRET;
const server = createApi({ reader, store, agent, signalPlanId, allowPrivateWebhooks, auth, trustProxy, x402 });
if (!authSecretHex) log('api.auth_secret_random', { note: 'AUTH_SECRET unset: tokens stop working when the process restarts' });
server.listen(port, host, () => log('api.listening', { host, port, rpcUrl, authDomain, trustProxy, oracle: oracle ?? null, subscriptions: subscriptions ?? null, signalPlanId: signalPlanId?.toString() ?? null, x402: x402 ? { payTo: x402.payTo, schemes: x402.requirements().map((q) => q.scheme) } : null }));
const stop = startPoller({ reader, store, agent, signalPlanId, allowPrivateWebhooks, intervalSec: pollSec, log });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    stop();
    server.close(() => process.exit(0));
  });
}
