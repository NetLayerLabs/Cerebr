// Pure addresses of the contracts around the Cerebr CPU (no import.meta.env), so Node scripts can
// import this file too. The CPU itself (circuits / transistors / scope) lives in cpu.ts; env.ts
// applies VITE_* overrides and exposes `contractsFor` to the app (read it through useNet().contracts).
import type { Address } from 'viem'
import { XLAYER_DROPS, XLAYER_MARKET } from '@cerebr/sdk/tapeout'
import { XLAYER_ID } from './chains.ts'

/** Cerebr's satellite contracts on one chain. Every number they hold is read live, never cached here. */
export type ContractsConfig = {
  chainId: number
  /** TapeOut's ownerless drops (airdrop) contract, deployed by Cerebr. */
  drops: Address
  /** The Genesis Drop on `drops` (400 NAND, 16 per claim, one claim per address). */
  genesisDropId: bigint
  /** TapeOut's circuit marketplace (UUPS proxy). Approval-based listings, 1% fee snapshotted per listing. */
  market: Address
  /** First block worth scanning for marketplace events. */
  marketFrom: bigint
  /** NeuralArena: tic-tac-toe against a taped-out neural network (human moves first). */
  arena: Address
  /** NeuralArena's deploy block (first block worth scanning for its events). */
  arenaFrom: bigint
  /** The arena bot's circuit id on the Cerebr CPU. */
  arenaBot: bigint
  /** CerebrAgent: an autonomous agent whose policy is a taped-out neuron (AGENT.md). Read-only in the app. */
  agent: Address
  /** The agent's policy circuit id on the Cerebr CPU (#8, the Go/No-Go Neuron). */
  agentPolicy: bigint
  /** The policy circuit's TapeOut ERC-6551 account ("brain wallet"), fixed at deployment. */
  agentBrain: Address
  /** The keeper daemon's hot wallet (calls act() every 10 minutes; act() is permissionless). */
  agentKeeper: Address
  /** USDT on X Layer (6 decimals): the unit of every price in the Models and Tools tabs. */
  usdt: Address
  /** CerebrOracle: pay-per-inference in USDT (src/oracle). Undefined until deployed. */
  oracle?: Address
  /** ModelBounty: USDT bounties settled by eval() against test cases (src/bounty). */
  bounty?: Address
  /** CerebrSubscriptions: USDT plans (paid signal feed, hosted keeper) (src/subs). */
  subscriptions?: Address
  /** AgentLauncher: deploys a PolicyAgent driven by your own policy circuit (src/launcher). */
  launcher?: Address
  /** GuardFactory: creates GuardedWallets whose spends a policy circuit approves (src/guard). */
  guardFactory?: Address
  /** The CerebrSubscriptions plan id of the paid signal feed. */
  signalPlanId?: bigint
  /** The CerebrSubscriptions plan id of the hosted keeper. */
  keeperPlanId?: bigint
  /** A taped-out 3-input AND policy circuit (REF-only, sdk guardPolicyNetlist) prefilled in the guard panel. */
  guardPolicy?: bigint
}

/** USDT on X Layer (6 decimals). */
export const XLAYER_USDT: Address = '0x1E4a5963aBFD975d8c9021ce480b42188849D41d'

export const XLAYER_CONTRACTS: ContractsConfig = {
  chainId: XLAYER_ID,
  drops: XLAYER_DROPS ?? '0xf037a5543f19619a2291009ae1542b71d50ff9b9',
  genesisDropId: 1n,
  market: XLAYER_MARKET.circuitMarket,
  marketFrom: XLAYER_MARKET.circuitMarketFrom,
  arena: '0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD',
  arenaFrom: 72515972n,
  arenaBot: 16n,
  agent: '0x3d736c6419dCa667a351907578b68717Cd6e3340',
  agentPolicy: 8n,
  agentBrain: '0x550500EF28b4Ebe39a7431E2A86A45f97F6db141',
  agentKeeper: '0x09a00521Ff00407f81963FcE5D4D20917289902A',
  usdt: XLAYER_USDT,
  // Not deployed on mainnet yet: set them with VITE_*_196 (see app/.env.local.example) on a local fork.
  // After the owner's mainnet deploy (scripts/accelerate-mainnet.md), paste the printed ACCEL_* values here.
  oracle: undefined, // TODO(mainnet deploy): ACCEL_ORACLE
  bounty: undefined, // TODO(mainnet deploy): ACCEL_BOUNTY
  subscriptions: undefined, // TODO(mainnet deploy): ACCEL_SUBSCRIPTIONS
  launcher: undefined, // TODO(mainnet deploy): ACCEL_LAUNCHER
  guardFactory: undefined, // TODO(mainnet deploy): ACCEL_GUARD_FACTORY
  signalPlanId: undefined, // TODO(mainnet deploy): ACCEL_SIGNAL_PLAN_ID as a bigint (0n on a fresh deploy)
  keeperPlanId: undefined, // TODO(mainnet deploy): ACCEL_KEEPER_PLAN_ID as a bigint (1n on a fresh deploy)
  guardPolicy: undefined, // TODO(mainnet deploy): the circuit id of the REF-only guard policy tape-out
}

/** Satellite contracts on `chainId` (X Layer mainnet only), with optional overrides. */
export function contractsConfigFor(chainId: number, override: Partial<Omit<ContractsConfig, 'chainId'>> = {}): ContractsConfig | undefined {
  if (chainId !== XLAYER_ID) return undefined
  const defined = Object.fromEntries(Object.entries(override).filter(([, v]) => v !== undefined))
  return { ...XLAYER_CONTRACTS, ...defined }
}
