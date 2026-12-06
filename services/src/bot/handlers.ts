// Turns a parsed command into a plain-text reply. Chain access goes through ChainReader (eval) and a
// viem client (token risk reads), both read-only, so the bot never holds a key.

import type { PublicClient } from 'viem';
import { RISK_PINS, deriveRiskFeatures, riskInputs, riskVerdict } from '../../../sdk/src/neuro/risk.ts';
import { SPAM_PINS, spamFeatures, spamVerdict } from '../../../sdk/src/neuro/moderation.ts';
import { compileTrained, trainNetwork } from '../../../sdk/src/neuro/train.ts';
import { bitString, packBitsHex, unpackBitsHex } from '../shared/bits.ts';
import { modelUrl } from '../shared/chain.ts';
import { revertReason, type ChainReader } from '../shared/reader.ts';
import { HELP, type Command } from './commands.ts';

export interface HandlerDeps {
  reader: ChainReader;
  /** For /risk. When absent, /risk answers that it is unavailable. */
  client?: Pick<PublicClient, 'readContract' | 'getBytecode' | 'getStorageAt' | 'getBlock'>;
  /** Limits /train, which runs on the bot's own CPU. When absent, /train is not limited (tests). */
  trainLimiter?: TrainLimiter;
}

/** Who sent the command, for per-user limits. */
export interface CommandContext {
  userId?: number;
  now?: number;
}

/**
 * Sliding-window limiter for /train: at most perUser runs per user and global runs overall in any
 * windowMs. Timestamps older than the window are dropped on every check, so memory stays bounded.
 */
export class TrainLimiter {
  private readonly users = new Map<number, number[]>();
  private all: number[] = [];
  readonly perUser: number;
  readonly global: number;
  readonly windowMs: number;
  private readonly maxUsers: number;
  constructor(perUser = 3, global = 30, windowMs = 60_000, maxUsers = 10_000) {
    this.perUser = perUser;
    this.global = global;
    this.windowMs = windowMs;
    this.maxUsers = maxUsers;
  }

  /** Record a run and return true, or return the seconds to wait. */
  take(userId: number, now = Date.now()): true | number {
    const since = now - this.windowMs;
    this.all = this.all.filter((t) => t > since);
    const mine = (this.users.get(userId) ?? []).filter((t) => t > since);
    const wait = (oldest: number) => Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
    if (mine.length >= this.perUser) return wait(mine[0]);
    if (this.all.length >= this.global) return wait(this.all[0]);
    mine.push(now);
    this.all.push(now);
    this.users.delete(userId);
    if (this.users.size >= this.maxUsers) {
      for (const [k, v] of this.users) if (v[v.length - 1] <= since) this.users.delete(k);
      while (this.users.size >= this.maxUsers) this.users.delete(this.users.keys().next().value as number);
    }
    this.users.set(userId, mine);
    return true;
  }
}

const NAMED_OUTPUTS: Record<string, [string, string]> = { '8': ['No-Go', 'Go'] };

export async function handleAsk(deps: HandlerDeps, circuitId: bigint, bits: number[]): Promise<string> {
  try {
    const info = await deps.reader.circuitInfo(circuitId);
    if (info.nState > 0) return `Circuit #${circuitId} has latches, so eval is not available.`;
    if (bits.length > info.nIn) return `Circuit #${circuitId} has ${info.nIn} inputs, you sent ${bits.length} bits.`;
    const padded = [...bits, ...Array(info.nIn - bits.length).fill(0)];
    const out = unpackBitsHex(await deps.reader.evalCircuit(circuitId, packBitsHex(padded)), info.nOut);
    const named = info.nOut === 1 ? NAMED_OUTPUTS[circuitId.toString()] : undefined;
    const verdict = named ? `${named[out[0]]} (${out[0]})` : bitString(out);
    return [
      `Circuit #${circuitId}: ${verdict}`,
      `inputs ${bitString(padded)} (pin 0 first), ${info.gateCount} gates, evaluated onchain with eval()`,
      `Model: ${modelUrl(circuitId)}`,
    ].join('\n');
  } catch (e) {
    return `Could not evaluate circuit #${circuitId}: ${revertReason(e)}.`;
  }
}

export async function handleRisk(deps: HandlerDeps, token: `0x${string}`): Promise<string> {
  if (!deps.client) return 'Token risk is not available on this bot.';
  try {
    const r = await deriveRiskFeatures(deps.client as PublicClient, token);
    const bits = riskInputs(r.features);
    const verdict = riskVerdict(bits);
    const lines = RISK_PINS.map((p) => {
      const v = r.features[p.key];
      return `${v === true ? '[yes]' : v === false ? '[no] ' : '[?]  '} ${p.label}`;
    });
    return [
      `Token ${token}: ${verdict.toUpperCase()} (${lines.filter((l) => l.startsWith('[yes]')).length} of ${RISK_PINS.length} checks pass, 4 needed)`,
      ...lines,
      r.unknown.length ? 'Unknown checks count as failed, never guessed.' : '',
      ...r.notes.slice(0, 4),
      'Not financial advice.',
    ].filter(Boolean).join('\n');
  } catch (e) {
    return `Could not score ${token}: ${revertReason(e)}.`;
  }
}

export function handleSpam(text: string, newMember = false): string {
  const f = spamFeatures(text, { newMember });
  const fired = SPAM_PINS.filter((p) => f.features[p.key]).map((p) => p.label);
  return `Spam neuron: ${spamVerdict(f.bits).toUpperCase()}. Fired: ${fired.length ? fired.join(', ') : 'nothing'}.`;
}

export function handleTrain(examples: { x: number[]; y: 0 | 1 }[]): string {
  const model = trainNetwork(examples, { budget: 2e6 });
  const compiled = compileTrained(model, { examples });
  const layers = model.layers.map((l) => l.map((s) => `w=[${s.weights.join(',')}] theta=${s.theta}`).join('; '));
  return [
    `Trained: ${Math.round(model.accuracy * 100)}% on ${examples.length} examples (${model.structure === 'single' ? 'one neuron' : `${model.hidden} hidden neurons`}).`,
    ...layers.map((l, i) => `layer ${i + 1}: ${l}`),
    `Compiles to ${compiled.gates} NAND gates. Tape it out at https://cerebr.xyz.`,
  ].join('\n');
}

export async function handle(deps: HandlerDeps, cmd: Command, ctx: CommandContext = {}): Promise<string | null> {
  switch (cmd.kind) {
    case 'help':
      return HELP;
    case 'error':
      return cmd.message;
    case 'ask':
      return handleAsk(deps, cmd.circuitId, cmd.bits);
    case 'risk':
      return handleRisk(deps, cmd.token);
    case 'spam':
      return handleSpam(cmd.text);
    case 'train':
      if (deps.trainLimiter) {
        // no sender (channel posts) counts as one shared user
        const r = deps.trainLimiter.take(ctx.userId ?? 0, ctx.now);
        if (r !== true) return `Too many /train requests, try again in ${r}s.`;
      }
      try {
        return handleTrain(cmd.examples);
      } catch (e) {
        return `Training failed: ${(e as Error).message.slice(0, 160)}`;
      }
    case 'none':
      return null;
  }
}

/** Remembers when members joined a group, so the spam neuron's newMember pin has real data. */
export class JoinTracker {
  private joins = new Map<string, number>();
  private readonly windowMs: number;
  private readonly max: number;
  constructor(windowMs = 24 * 3600 * 1000, max = 50_000) {
    this.windowMs = windowMs;
    this.max = max;
  }
  joined(chatId: number, userId: number, at = Date.now()): void {
    if (this.joins.size >= this.max) this.joins.clear();
    this.joins.set(`${chatId}:${userId}`, at);
  }
  isNew(chatId: number, userId: number, now = Date.now()): boolean {
    const t = this.joins.get(`${chatId}:${userId}`);
    return t !== undefined && now - t < this.windowMs;
  }
}
