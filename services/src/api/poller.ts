// Background poller: watches CerebrAgent.latestDecision and POSTs each new decision to every webhook
// whose owner still has an active signal subscription. Deliveries are signed with the hook's secret.
// Delivery resolves the host once, refuses private answers and connects to exactly that address, so a
// rebinding DNS server cannot point a hook at an internal service (see deliverWebhook).

import type { Address } from 'viem';
import type { ChainReader } from '../shared/reader.ts';
import { decisionJson } from './server.ts';
import { deliverWebhook, signBody, type WebhookStore } from './webhooks.ts';

export interface PollerOptions {
  reader: ChainReader;
  store: WebhookStore;
  agent: Address;
  signalPlanId?: bigint;
  allowPrivateWebhooks?: boolean;
  intervalSec: number;
  /** POST body to url and return the HTTP status (0 on failure). Defaults to deliverWebhook; tests inject one. */
  deliver?: (url: string, body: string, headers: Record<string, string>) => Promise<number>;
  log?: (msg: string, data?: Record<string, unknown>) => void;
}

/** One poll: returns the number of deliveries attempted. Exported for tests and the fork e2e. */
export async function pollOnce(o: PollerOptions): Promise<number> {
  const log = o.log ?? (() => {});
  const d = await o.reader.latestDecision();
  if (!d) return 0;
  const last = o.store.lastSeq;
  if (last !== null && d.seq <= last) return 0;
  const first = last === null; // on the first run, only remember where we are; do not replay history
  o.store.setLastSeq(d.seq);
  if (first) return 0;
  const body = JSON.stringify({ type: 'cerebr.signal', decision: decisionJson(d, o.agent) });
  const deliver = o.deliver ?? ((url: string, b: string, h: Record<string, string>) => deliverWebhook(url, b, h, { allowPrivate: o.allowPrivateWebhooks, timeoutMs: 5000 }));
  let attempts = 0;
  for (const hook of o.store.list()) {
    if (o.reader.isSubscribed && o.signalPlanId !== undefined) {
      let active = false;
      try {
        active = await o.reader.isSubscribed(o.signalPlanId, hook.owner as Address);
      } catch {
        continue; // retry on the next decision rather than drop
      }
      if (!active) continue;
    } else {
      continue; // no subscriptions contract: nothing is delivered
    }
    attempts++;
    let ok = false;
    try {
      const status = await deliver(hook.url, body, { 'content-type': 'application/json', 'x-cerebr-signature': signBody(hook.secret, body), 'x-cerebr-seq': d.seq.toString() });
      ok = status >= 200 && status < 300;
    } catch {
      ok = false;
    }
    o.store.recordDelivery(hook.id, ok);
    log(ok ? 'webhook.delivered' : 'webhook.failed', { id: hook.id, seq: d.seq.toString() });
  }
  return attempts;
}

export function startPoller(o: PollerOptions): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const tick = async () => {
    try {
      await pollOnce(o);
    } catch (e) {
      o.log?.('poller.error', { error: (e as Error).message });
    }
    if (!stopped) timer = setTimeout(tick, o.intervalSec * 1000);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
