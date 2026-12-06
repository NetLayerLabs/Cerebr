// The read-only chain views the bot and the API need, behind one interface so tests can fake them.

import type { Address, Hex, PublicClient } from 'viem';
import { cerebrAgentAbi } from '../../../sdk/src/neuro/agent.ts';
import { circuitsAbi, oracleReadAbi, subscriptionsReadAbi } from './abi.ts';

export interface CircuitInfo {
  nIn: number;
  nOut: number;
  nState: number;
  gateCount: number;
}

export interface Decision {
  seq: bigint;
  blockNumber: bigint;
  timestamp: bigint;
  inputs: number;
  outputs: number;
  basefee: bigint;
  ema: bigint;
  verdict: number;
  reason: number;
  viaBrainWallet: boolean;
}

export interface ChainReader {
  circuitInfo(id: bigint): Promise<CircuitInfo>;
  evalCircuit(id: bigint, inputs: Hex): Promise<Hex>;
  ownerOf(id: bigint): Promise<Address | null>;
  /** undefined when no oracle is configured. */
  priceOf?(id: bigint): Promise<bigint>;
  oracleStats?(id: bigint): Promise<{ calls: bigint; revenue: bigint }>;
  isSubscribed?(planId: bigint, user: Address): Promise<boolean>;
  latestDecision(): Promise<Decision | null>;
  verifyMessage(args: { address: Address; message: string; signature: Hex }): Promise<boolean>;
}

export function viemReader(client: PublicClient, cfg: { circuits: Address; agent: Address; oracle?: Address; subscriptions?: Address }): ChainReader {
  const r: ChainReader = {
    async circuitInfo(id) {
      const [nIn, nOut, nState, gateCount] = await client.readContract({ address: cfg.circuits, abi: circuitsAbi, functionName: 'circuitInfo', args: [id] });
      return { nIn, nOut, nState, gateCount };
    },
    evalCircuit: (id, inputs) => client.readContract({ address: cfg.circuits, abi: circuitsAbi, functionName: 'eval', args: [id, inputs] }),
    async ownerOf(id) {
      try {
        return await client.readContract({ address: cfg.circuits, abi: circuitsAbi, functionName: 'ownerOf', args: [id] });
      } catch {
        return null;
      }
    },
    async latestDecision() {
      try {
        const d = await client.readContract({ address: cfg.agent, abi: cerebrAgentAbi, functionName: 'latestDecision' });
        return {
          seq: BigInt(d.seq), blockNumber: BigInt(d.blockNumber), timestamp: BigInt(d.timestamp), inputs: d.inputs, outputs: d.outputs,
          basefee: d.basefee, ema: d.ema, verdict: d.verdict, reason: d.reason, viaBrainWallet: d.viaBrainWallet,
        };
      } catch {
        return null; // no decision recorded yet
      }
    },
    verifyMessage: (args) => client.verifyMessage(args),
  };
  if (cfg.oracle) {
    const oracle = cfg.oracle;
    r.priceOf = (id) => client.readContract({ address: oracle, abi: oracleReadAbi, functionName: 'priceOf', args: [id] });
    r.oracleStats = async (id) => {
      const [calls, revenue] = await client.readContract({ address: oracle, abi: oracleReadAbi, functionName: 'stats', args: [id] });
      return { calls, revenue };
    };
  }
  if (cfg.subscriptions) {
    const subs = cfg.subscriptions;
    r.isSubscribed = (planId, user) => client.readContract({ address: subs, abi: subscriptionsReadAbi, functionName: 'isActive', args: [planId, user] });
  }
  return r;
}

/** Turn a revert into a short user-facing reason. */
export function revertReason(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/no circuit/.test(msg)) return 'no such circuit';
  if (/has latch/.test(msg)) return 'this circuit has latches, so eval is not available (use step)';
  const m = /reverted with the following reason:\s*\n?(.+)/.exec(msg);
  if (m) return m[1].trim().slice(0, 160);
  return 'the RPC call failed';
}
