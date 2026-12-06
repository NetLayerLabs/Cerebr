// Read-only chain access. The services never sign or send transactions.

import { createPublicClient, http, isAddress, type Address, type PublicClient } from 'viem';
import { xLayer, xLayerFork } from '../../../sdk/src/tapeout/addresses.ts';

export const XLAYER_RPC = 'https://rpc.xlayer.tech';
export const CIRCUITS: Address = '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF';
export const CEREBR_AGENT: Address = '0x3d736c6419dCa667a351907578b68717Cd6e3340';
export const APP_URL = 'https://cerebr.xyz';

export function makeClient(rpcUrl: string): PublicClient {
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(rpcUrl);
  return createPublicClient({ chain: local ? xLayerFork(rpcUrl) : xLayer, transport: http(rpcUrl, { timeout: 15_000 }) }) as PublicClient;
}

export function optAddress(env: NodeJS.ProcessEnv, key: string, def?: Address): Address | undefined {
  const v = env[key];
  if (v === undefined || v === '') return def;
  if (!isAddress(v)) throw new Error(`${key} must be a 0x address`);
  return v;
}

export function optBigint(env: NodeJS.ProcessEnv, key: string): bigint | undefined {
  const v = env[key];
  if (v === undefined || v === '') return undefined;
  if (!/^[0-9]{1,78}$/.test(v)) throw new Error(`${key} must be a non-negative integer`);
  return BigInt(v);
}

export function modelUrl(circuitId: bigint): string {
  return `${APP_URL}/#models/${circuitId}`;
}
