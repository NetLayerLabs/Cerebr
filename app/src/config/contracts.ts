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
  /** ArenaBounty: the "Beat the Bot" USDT prize for the first human win against the arena bot (src/arena/ArenaBounty.sol). */
  arenaBounty?: Address
  /** RoyaltySplitterFactory: splitters that share a model's oracle earnings with the circuits it REFs (src/royalty). */
  royaltyFactory?: Address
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
  // Accelerate contracts, deployed 2026-12-06 (Sourcify exact match, no admin). VITE_*_196 overrides them on a local fork.
  oracle: '0x3b8D605C242329ABfd2b5155179a823B17fb1109',
  bounty: '0x6725dC804cFdC5719984dB219D65236C69940B76',
  subscriptions: '0x0298006A7d900C677961276042167ab7208A368C',
  launcher: '0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1',
  guardFactory: '0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd',
  signalPlanId: 0n,
  keeperPlanId: 1n,
  guardPolicy: 39n, // 3-input AND, 2 REFs on #1, tx 0x9dd0e4f8…fd7f
  // Standout extras: not deployed on mainnet yet. Set them with VITE_*_196 on a local fork (scripts/accelerate-local.sh).
  // After the owner's DeployExtras run (scripts/accelerate-mainnet.md), paste the printed ACCEL_* values here.
  arenaBounty: undefined, // TODO(mainnet deploy): ACCEL_ARENA_BOUNTY
  royaltyFactory: '0x3E9240cF42aC096591e66572A3D65484a67d95C6',
}

/** Satellite contracts on `chainId` (X Layer mainnet only), with optional overrides. */
export function contractsConfigFor(chainId: number, override: Partial<Omit<ContractsConfig, 'chainId'>> = {}): ContractsConfig | undefined {
  if (chainId !== XLAYER_ID) return undefined
  const defined = Object.fromEntries(Object.entries(override).filter(([, v]) => v !== undefined))
  return { ...XLAYER_CONTRACTS, ...defined }
}
