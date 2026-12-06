// Proof of Decision (PoD): every Cerebr verdict is an eval() of a taped-out circuit, logged with its inputs
// and output. Paste any transaction, decode the decisions it made, re-run eval(circuitId, inputs) on the
// circuits contract at the same block, and compare. A match proves the logged verdict is exactly what the
// immutable circuit computes: no server, no model weights to trust.
//
// Trust: anyone can deploy a contract that emits look-alike events (and answers eval() itself), so a claim
// counts only when its emitter is a known Cerebr contract (PodTrust): the NeuralArena, the CerebrAgent, the
// CerebrOracle, a PolicyAgent found in the AgentLauncher registry or a GuardedWallet found in the GuardFactory
// registry. eval() is always replayed on the configured processor, never on an address from the log or the
// emitter, and a replay that reverts is "unverifiable", never a match. Anything else is "untrusted".
//
// Recognized events:
//   CerebrOracle  Asked(circuitId, caller, creator, inputs, output, paid, callIndex)
//   PolicyAgent   Acted(index, inputs, verdict)                     circuit = policyCircuit() (read at the block)
//   CerebrAgent   InferenceReceipt(seq, circuits, circuitId, ...)   + Decision(seq, ..., verdict, ...) for the verdict
//   NeuralArena   InferenceReceipt(gameId, circuits, circuitId, ...)  (same event shape as the agent's)
//   GuardedWallet Spent(token, to, amount, inputs)                  approved: output bit0 = 1
//                 Blocked(token, to, amount, inputs, verdict)      circuit = policyCircuit() (read at the block)
//
// The app imports this module as '@cerebr/sdk/pod'; the root exports it as the namespace `pod`.

import { parseAbi, parseEventLogs, type Address, type Hex, type Log, type PublicClient } from 'viem';
import { circuitsAbi } from '../tapeout/abi.ts';
import { agentLauncherAbi, cerebrOracleAbi, guardFactoryAbi, guardedWalletAbi, policyAgentAbi } from '../accelerate/index.ts';

/** Cerebr processor (circuits contract) on X Layer. */
export const POD_PROCESSOR: Address = '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF';
/** The trusted mainnet emitters (and the registries that vouch for user-launched agents and wallets). */
export const POD_KNOWN = {
  arena: '0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD' as Address,
  agent: '0x3d736c6419dCa667a351907578b68717Cd6e3340' as Address,
  oracle: '0x3b8D605C242329ABfd2b5155179a823B17fb1109' as Address,
  launcher: '0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1' as Address,
  guardFactory: '0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd' as Address,
};

/**
 * Where trust comes from. Every field defaults to the mainnet value (POD_PROCESSOR / POD_KNOWN); the app passes
 * its configured addresses. `processor` is the only contract eval() is ever replayed on.
 */
export interface PodTrust {
  processor?: Address;
  arena?: Address;
  agent?: Address;
  oracle?: Address;
  /** AgentLauncher: a PolicyAgent is trusted only if agentsOf(agent.owner()) lists it. */
  launcher?: Address;
  /** GuardFactory: a GuardedWallet is trusted only if walletsOf(wallet.owner()) lists it. */
  guardFactory?: Address;
}

/** 'unchecked': a PolicyAgent / GuardedWallet claim before resolveClaimCircuits looked it up in its registry. */
export type ClaimTrust = 'trusted' | 'untrusted' | 'unchecked';

/** 'verified' is the only outcome that counts as a match. */
export type ReplayStatus = 'verified' | 'mismatch' | 'unverifiable' | 'untrusted';

export type ClaimKind = 'oracle' | 'policyAgent' | 'agent' | 'arena' | 'receipt' | 'guardSpent' | 'guardBlocked';

/** English labels for each kind (the app translates its own). */
export const CLAIM_KIND_LABELS: Record<ClaimKind, string> = {
  oracle: 'Paid inference (CerebrOracle)',
  policyAgent: 'Agent decision (PolicyAgent)',
  agent: 'Cerebr Agent decision',
  arena: 'Arena bot move',
  receipt: 'Inference receipt',
  guardSpent: 'Guarded wallet: spend approved',
  guardBlocked: 'Guarded wallet: spend blocked',
};

export interface DecisionClaim {
  kind: ClaimKind;
  /** The contract that emitted the event. */
  contract: Address;
  /** Is the emitter a known Cerebr contract? Only 'trusted' claims are ever replayed. */
  trust: ClaimTrust;
  /** The configured processor eval() is replayed on (never read from the log or the emitter). */
  circuits: Address;
  /** null until resolveClaimCircuits reads policyCircuit() (trusted PolicyAgent, GuardedWallet only). */
  circuitId: bigint | null;
  /** Bit-packed eval() inputs, pin 0 in the lowest bit. */
  inputs: Hex;
  /** The logged output (for guardSpent: 0x01, the only part the event implies). */
  output: Hex;
  /** 'exact': the replay must equal output byte for byte. 'approve': output bit0 must be 1 (Spent logs no verdict). */
  match: 'exact' | 'approve';
  blockNumber: bigint;
  logIndex: number;
  txHash?: Hex;
  /** Receipt fallback reason when not 'None' (the contract overrode the circuit's answer; the output is still the circuit's). */
  fallback?: string;
  /** Event-specific details as display strings (gameId, seq, verdict, caller, paid, token, to, amount, ...). */
  meta: Record<string, string>;
}

export interface ReplayResult {
  recomputed: Hex;
  /** true only when status is 'verified'. */
  matches: boolean;
  status: ReplayStatus;
  /** The block whose state eval() ran against (the claim's block, or latest when the node has no history). */
  atBlock: bigint;
  /** true when the replay ran at latest because the historical call failed. */
  usedLatest?: boolean;
  /** true when eval() reverted (recomputed is then 0x; status 'unverifiable'). */
  reverted?: boolean;
}

export type PodClient = Pick<PublicClient, 'readContract' | 'getBlockNumber' | 'getTransactionReceipt'>;

// ------------------------------------------------------------------------------------------ decoding

const receiptAbi = parseAbi([
  'event InferenceReceipt(uint256 indexed id, address indexed circuits, uint256 indexed circuitId, bytes inputs, bytes outputs, uint256 gasUsed, uint8 fallbackReason)',
  'event Decision(uint256 indexed seq, address indexed caller, uint8 indexed verdict, uint256 blockNumber, uint256 basefee, uint256 ema, uint256 blocksSinceGo, uint8 inputs, uint8 outputs, bool viaBrainWallet)',
  'event Moved(uint256 indexed gameId, address indexed player, uint8 cell, bool isBot)',
  'event GameStarted(uint256 indexed gameId, address indexed player)',
  'event GameOver(uint256 indexed gameId, address indexed player, uint8 result)',
  'event BotFallback(uint256 indexed gameId, uint8 cell, uint8 reason)',
]);

const podAbi = [
  ...cerebrOracleAbi.filter((x) => x.type === 'event' && x.name === 'Asked'),
  ...policyAgentAbi.filter((x) => x.type === 'event' && x.name === 'Acted'),
  ...guardedWalletAbi.filter((x) => x.type === 'event' && (x.name === 'Spent' || x.name === 'Blocked')),
  ...receiptAbi,
] as const;

const ARENA_FALLBACK = ['None', 'CallFailed', 'BadReturn', 'NotOneHot', 'Occupied'] as const;
const AGENT_FALLBACK = ['None', 'CallFailed', 'BadReturn', 'BadOutput'] as const;
const AGENT_VERDICT = ['No-Go', 'Go', 'Abstain'] as const;
const ARENA_STATUS = ['None', 'Active', 'HumanWon', 'BotWon', 'Draw'] as const;

const lc = (a: string) => a.toLowerCase();

/** A log as found in a transaction receipt (viem's Log; only these fields are read). */
export type PodLog = Pick<Log, 'address' | 'topics' | 'data' | 'blockNumber' | 'logIndex' | 'transactionHash'>;

/** Kept for compatibility: decoding takes the same trusted addresses as everything else. */
export type DecodeOptions = PodTrust;

/** PodTrust with every default filled in (addresses lowercased for comparison). */
function trustOf(opts: PodTrust = {}) {
  return {
    processor: opts.processor ?? POD_PROCESSOR,
    arena: lc(opts.arena ?? POD_KNOWN.arena),
    agent: lc(opts.agent ?? POD_KNOWN.agent),
    oracle: lc(opts.oracle ?? POD_KNOWN.oracle),
    launcher: opts.launcher ?? POD_KNOWN.launcher,
    guardFactory: opts.guardFactory ?? POD_KNOWN.guardFactory,
  };
}

/**
 * Decode every replayable decision in a transaction's logs, in log order. Receipts are labelled by emitter:
 * only the configured arena gives 'arena' claims (with its Moved bot cell and GameOver result) and only the
 * configured agent gives 'agent' claims (with its Decision verdict); any other emitter gives an untrusted
 * 'receipt'. An Asked event is trusted only from the configured oracle. PolicyAgent and GuardedWallet claims
 * come out 'unchecked' until resolveClaimCircuits looks them up in their registry.
 */
export function decodeDecisionTx(logs: readonly PodLog[], opts: DecodeOptions = {}): DecisionClaim[] {
  const { processor, arena, agent, oracle } = trustOf(opts);
  const parsed = parseEventLogs({ abi: podAbi, logs: logs as Log[] });

  // verdicts, bot moves and results, read only from the trusted agent / arena
  const decisions = new Map<string, { verdict: number; caller: string; brain: boolean }>();
  const moves = new Map<string, number>();
  const over = new Map<string, number>();
  for (const l of parsed) {
    const at = lc(l.address);
    if (l.eventName === 'Decision' && at === agent) decisions.set(String(l.args.seq), { verdict: Number(l.args.verdict), caller: l.args.caller, brain: l.args.viaBrainWallet });
    if (l.eventName === 'Moved' && l.args.isBot && at === arena) moves.set(String(l.args.gameId), Number(l.args.cell));
    if (l.eventName === 'GameOver' && at === arena) over.set(String(l.args.gameId), Number(l.args.result));
  }

  const claims: DecisionClaim[] = [];
  for (const l of parsed) {
    const base = {
      contract: l.address as Address,
      blockNumber: l.blockNumber ?? 0n,
      logIndex: l.logIndex ?? 0,
      ...(l.transactionHash ? { txHash: l.transactionHash } : {}),
    };
    const at = lc(l.address);
    switch (l.eventName) {
      case 'Asked':
        claims.push({
          ...base, kind: 'oracle', trust: at === oracle ? 'trusted' : 'untrusted', circuits: processor, circuitId: l.args.circuitId, inputs: l.args.inputs, output: l.args.output, match: 'exact',
          meta: { caller: l.args.caller, creator: l.args.creator, paid: l.args.paid.toString(), callIndex: l.args.callIndex.toString() },
        });
        break;
      case 'Acted':
        claims.push({ ...base, kind: 'policyAgent', trust: 'unchecked', circuits: processor, circuitId: null, inputs: l.args.inputs, output: l.args.verdict, match: 'exact', meta: { index: l.args.index.toString() } });
        break;
      case 'Spent':
        claims.push({
          ...base, kind: 'guardSpent', trust: 'unchecked', circuits: processor, circuitId: null, inputs: l.args.inputs, output: '0x01', match: 'approve',
          meta: { token: l.args.token, to: l.args.to, amount: l.args.amount.toString() },
        });
        break;
      case 'Blocked':
        claims.push({
          ...base, kind: 'guardBlocked', trust: 'unchecked', circuits: processor, circuitId: null, inputs: l.args.inputs, output: l.args.verdict, match: 'exact',
          meta: { token: l.args.token, to: l.args.to, amount: l.args.amount.toString() },
        });
        break;
      case 'InferenceReceipt': {
        const isArena = at === arena;
        const isAgent = at === agent && !isArena;
        const kind: ClaimKind = isArena ? 'arena' : isAgent ? 'agent' : 'receipt';
        const r = Number(l.args.fallbackReason);
        const names: readonly string[] = isAgent ? AGENT_FALLBACK : ARENA_FALLBACK;
        const meta: Record<string, string> = { [isAgent ? 'seq' : isArena ? 'gameId' : 'id']: l.args.id.toString(), gasUsed: l.args.gasUsed.toString() };
        if (isAgent) {
          const d = decisions.get(String(l.args.id));
          if (d) Object.assign(meta, { verdict: AGENT_VERDICT[d.verdict] ?? String(d.verdict), caller: d.caller, viaBrainWallet: String(d.brain) });
        }
        if (isArena) {
          const cell = moves.get(String(l.args.id));
          if (cell !== undefined) meta.botCell = String(cell);
          const res = over.get(String(l.args.id));
          if (res !== undefined) meta.result = ARENA_STATUS[res] ?? String(res);
        }
        // the circuits address in the log is display-only: the replay always runs on the configured processor
        if (lc(l.args.circuits) !== lc(processor)) meta.loggedCircuits = l.args.circuits;
        claims.push({
          ...base, kind, trust: isArena || isAgent ? 'trusted' : 'untrusted', circuits: processor, circuitId: l.args.circuitId, inputs: l.args.inputs, output: l.args.outputs, match: 'exact',
          ...(r !== 0 ? { fallback: names[r] ?? String(r) } : {}),
          meta,
        });
        break;
      }
      default:
        break;
    }
  }
  return claims;
}

/**
 * Settle trust for PolicyAgent / GuardedWallet claims and fill in their circuit id. A PolicyAgent is trusted only
 * if AgentLauncher.agentsOf(agent.owner()) lists it; a GuardedWallet only if GuardFactory.walletsOf(wallet.owner())
 * lists it (owner() is immutable in both, and only the registry can add an entry). policyCircuit() is then read
 * from the trusted emitter at the claim's block (latest if the node has no history). Untrusted emitters are
 * never asked for anything else, and no claim's circuits contract is ever read from an emitter.
 */
export async function resolveClaimCircuits(client: Pick<PublicClient, 'readContract'>, claims: readonly DecisionClaim[], opts: PodTrust = {}): Promise<DecisionClaim[]> {
  const t = trustOf(opts);
  type Rc = Parameters<typeof client.readContract>[0];
  const call = async <T>(p: { address: Address; abi: unknown; functionName: string; args?: readonly unknown[]; blockNumber?: bigint }): Promise<T | undefined> => {
    try {
      return (await client.readContract({ args: [], ...p } as unknown as Rc)) as T;
    } catch {
      return undefined;
    }
  };
  // one registry lookup per emitter, shared by every claim it made in this tx
  const verdicts = new Map<string, Promise<boolean>>();
  const isRegistered = (c: DecisionClaim): Promise<boolean> => {
    const isAgent = c.kind === 'policyAgent';
    const key = `${isAgent ? 'a' : 'w'}:${lc(c.contract)}`;
    let v = verdicts.get(key);
    if (!v) {
      v = (async () => {
        const owner = await call<Address>({ address: c.contract, abi: isAgent ? policyAgentAbi : guardedWalletAbi, functionName: 'owner' });
        if (!owner) return false;
        const list = isAgent
          ? await call<readonly Address[]>({ address: t.launcher, abi: agentLauncherAbi, functionName: 'agentsOf', args: [owner] })
          : await call<readonly Address[]>({ address: t.guardFactory, abi: guardFactoryAbi, functionName: 'walletsOf', args: [owner] });
        return !!list?.some((a) => lc(a) === lc(c.contract));
      })();
      verdicts.set(key, v);
    }
    return v;
  };
  return Promise.all(claims.map(async (c): Promise<DecisionClaim> => {
    const base = { ...c, circuits: t.processor };
    if (c.kind !== 'policyAgent' && c.kind !== 'guardSpent' && c.kind !== 'guardBlocked') return base;
    if (c.trust === 'untrusted' || !(await isRegistered(c))) return { ...base, trust: 'untrusted', circuitId: null };
    const abi = c.kind === 'policyAgent' ? policyAgentAbi : guardedWalletAbi;
    const atBlock = await call<bigint>({ address: c.contract, abi, functionName: 'policyCircuit', blockNumber: c.blockNumber });
    const circuitId = atBlock ?? (await call<bigint>({ address: c.contract, abi, functionName: 'policyCircuit' })) ?? null;
    return { ...base, trust: 'trusted', circuitId, ...(atBlock === undefined && circuitId !== null ? { meta: { ...c.meta, policyAtLatest: 'true' } } : {}) };
  }));
}

// ------------------------------------------------------------------------------------------ replay

/** Does a recomputed output satisfy the claim? */
export function outputMatches(claim: Pick<DecisionClaim, 'output' | 'match'>, recomputed: Hex): boolean {
  if (claim.match === 'approve') return recomputed.length >= 4 && (parseInt(recomputed.slice(2, 4), 16) & 1) === 1;
  return lc(recomputed) === lc(claim.output);
}

/**
 * Re-run eval(circuitId, inputs) on the trusted processor at the claim's block (falls back to latest) and compare
 * with the logged output. Untrusted claims are not replayed at all ('untrusted'); a claim without a circuit id or
 * whose eval() reverts is 'unverifiable', never a match.
 */
export async function replayClaim(client: Pick<PublicClient, 'readContract' | 'getBlockNumber'>, claim: DecisionClaim, opts: Pick<PodTrust, 'processor'> = {}): Promise<ReplayResult> {
  if (claim.trust === 'unchecked') throw new Error('claim trust is unchecked; call resolveClaimCircuits first');
  if (claim.trust !== 'trusted') return { recomputed: '0x', matches: false, status: 'untrusted', atBlock: claim.blockNumber };
  if (claim.circuitId === null) return { recomputed: '0x', matches: false, status: 'unverifiable', atBlock: claim.blockNumber };
  const processor = opts.processor ?? POD_PROCESSOR;
  const call = (blockNumber?: bigint) =>
    client.readContract({ address: processor, abi: circuitsAbi, functionName: 'eval', args: [claim.circuitId!, claim.inputs], ...(blockNumber !== undefined ? { blockNumber } : {}) }) as Promise<Hex>;
  const judged = (recomputed: Hex) => {
    const matches = outputMatches(claim, recomputed);
    return { recomputed, matches, status: (matches ? 'verified' : 'mismatch') as ReplayStatus };
  };
  try {
    return { ...judged(await call(claim.blockNumber)), atBlock: claim.blockNumber };
  } catch {
    const atBlock = await client.getBlockNumber();
    try {
      return { ...judged(await call(atBlock)), atBlock, usedLatest: true };
    } catch {
      // eval() reverts: nothing was recomputed, so nothing is proven (even if the contract logged no output)
      return { recomputed: '0x', matches: false, status: 'unverifiable', atBlock, usedLatest: true, reverted: true };
    }
  }
}

export interface VerifiedTx {
  txHash: Hex;
  blockNumber: bigint;
  /** 'success' or 'reverted' (a reverted tx emits no logs, so it has no claims). */
  status: string;
  items: { claim: DecisionClaim; result: ReplayResult }[];
  /** true when the tx has at least one claim and every claim is trusted and verified. */
  allMatch: boolean;
}

/** Fetch a receipt, decode its decisions, settle trust, resolve circuit ids and replay each trusted one. */
export async function verifyTx(client: PodClient, hash: Hex, opts: PodTrust = {}): Promise<VerifiedTx> {
  const receipt = await client.getTransactionReceipt({ hash });
  const claims = await resolveClaimCircuits(client, decodeDecisionTx(receipt.logs, opts), opts);
  const items = await Promise.all(claims.map(async (claim) => ({ claim, result: await replayClaim(client, claim, opts) })));
  return { txHash: hash, blockNumber: receipt.blockNumber, status: receipt.status, items, allMatch: items.length > 0 && items.every((i) => i.result.matches) };
}

/** Is this a 32-byte transaction hash? */
export const isTxHash = (s: string): s is Hex => /^0x[0-9a-fA-F]{64}$/.test(s.trim());

// ------------------------------------------------------------------------------------------ card

/** Bits of a packed value, pin 0 first ("11001" is 0x13). `n` trims to the pin count. */
export function bitsString(hex: Hex, n?: number): string {
  const bytes = hex.slice(2).match(/../g)?.map((b) => parseInt(b, 16)) ?? [];
  const total = n ?? bytes.length * 8;
  let s = '';
  for (let i = 0; i < total; i++) s += ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1;
  return s;
}

export const shortHash = (h: string): string => (h.length > 14 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h);

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface PodCardOptions {
  /** Defaults to claim.txHash. */
  txHash?: string;
  /** e.g. "Arena Bot". */
  circuitName?: string;
  /** Pin counts, to trim the bit strings. */
  nIn?: number;
  nOut?: number;
  /** Gate count to show. */
  gates?: number;
  lang?: 'en' | 'zh';
  /** Footer site, default cerebr.xyz. */
  site?: string;
  /** Network label, default X Layer. */
  network?: string;
}

const CARD_TEXT = {
  en: {
    pod: 'PROOF OF DECISION', ok: 'Verified onchain', bad: 'Does not match', untrusted: 'Unverified source', unverifiable: 'Not verifiable', circuit: 'Circuit', inputs: 'Inputs', output: 'Output',
    tx: 'Transaction', replay: (b: string, net: string) => `eval() replayed at block ${b} on ${net}`, gates: (g: number) => `${g} gates`,
    kinds: CLAIM_KIND_LABELS,
  },
  zh: {
    pod: '决策证明', ok: '已在链上验证', bad: '结果不一致', untrusted: '来源未验证', unverifiable: '无法验证', circuit: '电路', inputs: '输入', output: '输出',
    tx: '交易', replay: (b: string, net: string) => `已在 ${net} 区块 ${b} 重放 eval()`, gates: (g: number) => `${g} 个门`,
    kinds: {
      oracle: '付费推理（CerebrOracle）', policyAgent: '智能体决策（PolicyAgent）', agent: 'Cerebr 智能体决策', arena: '竞技场机器人落子',
      receipt: '推理回执', guardSpent: '守护钱包：支出已批准', guardBlocked: '守护钱包：支出已拦截',
    } as Record<ClaimKind, string>,
  },
} as const;

/** A 1200x630 shareable SVG card for a replayed claim, in Cerebr style (near-black, lime #d4ff3f). */
/** The card's outcome: a green seal needs a trusted emitter and a verified replay. */
function cardStatus(claim: Pick<DecisionClaim, 'trust'>, result: Pick<ReplayResult, 'matches'> & { status?: ReplayStatus }): ReplayStatus {
  if (claim.trust !== 'trusted' || result.status === 'untrusted') return 'untrusted';
  if (result.status === 'unverifiable') return 'unverifiable';
  return result.matches && (result.status === undefined || result.status === 'verified') ? 'verified' : 'mismatch';
}

export function podCardSvg(claim: DecisionClaim, result: Pick<ReplayResult, 'matches' | 'atBlock' | 'recomputed'> & { status?: ReplayStatus }, opts: PodCardOptions = {}): string {
  const T = CARD_TEXT[opts.lang ?? 'en'];
  const lime = '#d4ff3f';
  const status = cardStatus(claim, result);
  const ok = status === 'verified';
  const accent = ok ? lime : status === 'mismatch' ? '#ff5c5c' : '#ff9a4a';
  const headline = ok ? T.ok : status === 'mismatch' ? T.bad : status === 'untrusted' ? T.untrusted : T.unverifiable;
  const tx = opts.txHash ?? claim.txHash ?? '';
  const id = claim.circuitId === null ? '?' : claim.circuitId.toString();
  const name = opts.circuitName ? ` ${opts.circuitName}` : '';
  const clip = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n)}…` : s || '0');
  const inBits = clip(bitsString(claim.inputs, opts.nIn));
  const outBits = clip(bitsString(claim.match === 'approve' ? result.recomputed : claim.output, opts.nOut));
  const sans = "font-family=\"Inter, 'Helvetica Neue', Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif\"";
  const mono = "font-family=\"'JetBrains Mono', 'SFMono-Regular', Menlo, Consolas, monospace\"";
  // decorative traces: a few right-angle wires ending in pads
  const traces = [
    'M 820 80 H 980 V 180 H 1120', 'M 860 140 H 940 V 260 H 1140', 'M 900 330 H 1010 V 420 H 1150',
    'M 780 470 H 960 V 540 H 1130', 'M 1040 90 V 300', 'M 1080 200 V 500',
  ];
  const pads = [[1120, 180], [1140, 260], [1150, 420], [1130, 540], [1040, 300], [1080, 500]];
  const row = (y: number, label: string, value: string, mono_ = true) =>
    `<text x="80" y="${y}" ${sans} font-size="22" fill="#8a8f98" letter-spacing="2">${esc(label.toUpperCase())}</text>` +
    `<text x="80" y="${y + 40}" ${mono_ ? mono : sans} font-size="34" fill="#f2f2f2">${esc(value)}</text>`;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">',
    '<rect width="1200" height="630" fill="#0a0a0b"/>',
    `<g stroke="${lime}" stroke-opacity="0.18" stroke-width="3" fill="none">${traces.map((d) => `<path d="${d}"/>`).join('')}</g>`,
    `<g fill="${lime}" fill-opacity="0.35">${pads.map(([x, y]) => `<rect x="${x - 7}" y="${y - 7}" width="14" height="14"/>`).join('')}</g>`,
    `<rect x="40" y="40" width="1120" height="550" rx="24" fill="none" stroke="#24262b" stroke-width="2"/>`,
    `<text x="80" y="110" ${sans} font-size="30" font-weight="800" fill="${lime}" letter-spacing="6">CEREBR</text>`,
    `<text x="260" y="110" ${sans} font-size="22" fill="#8a8f98" letter-spacing="3">${esc(T.pod)}</text>`,
    `<circle cx="104" cy="186" r="24" fill="${accent}"/>`,
    ok
      ? '<path d="M 92 187 L 101 196 L 117 177" stroke="#0a0a0b" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
      : '<path d="M 94 176 L 114 196 M 114 176 L 94 196" stroke="#0a0a0b" stroke-width="6" fill="none" stroke-linecap="round"/>',
    `<text x="148" y="204" ${sans} font-size="58" font-weight="800" fill="${accent}">${esc(headline)}</text>`,
    `<text x="80" y="262" ${sans} font-size="26" fill="#c8ccd2">${esc(T.kinds[claim.kind])}${claim.fallback ? esc(` (${claim.fallback})`) : ''}</text>`,
    row(320, T.circuit, `#${id}${name}${opts.gates !== undefined ? `  ·  ${T.gates(opts.gates)}` : ''}`, false),
    row(410, T.inputs, inBits),
    `<text x="80" y="500" ${sans} font-size="22" fill="#8a8f98" letter-spacing="2">${esc(T.output.toUpperCase())}</text>`,
    `<text x="80" y="540" ${mono} font-size="34" fill="${accent}">${esc(outBits)}</text>`,
    `<text x="560" y="500" ${sans} font-size="22" fill="#8a8f98" letter-spacing="2">${esc(T.tx.toUpperCase())}</text>`,
    `<text x="560" y="540" ${mono} font-size="30" fill="#f2f2f2">${esc(shortHash(tx) || '-')}</text>`,
    `<text x="80" y="578" ${sans} font-size="18" fill="#6b7078">${esc(T.replay(result.atBlock.toString(), opts.network ?? 'X Layer'))}</text>`,
    `<text x="1120" y="578" ${sans} font-size="22" font-weight="700" fill="${lime}" text-anchor="end">${esc(opts.site ?? 'cerebr.xyz')}</text>`,
    '</svg>',
  ].join('');
}

/** A short post for X / Telegram to go with the card. */
export function podShareText(claim: DecisionClaim, result: Pick<ReplayResult, 'matches'> & { status?: ReplayStatus }, url?: string): string {
  const id = claim.circuitId === null ? '?' : claim.circuitId.toString();
  const status = cardStatus(claim, result);
  const head = status === 'verified'
    ? `Verified onchain: I replayed a Cerebr decision (circuit #${id}) and got the exact same answer.`
    : status === 'untrusted'
      ? 'Unverified source: this event was not emitted by a known Cerebr contract, so it proves nothing.'
      : status === 'unverifiable'
        ? `I could not replay a Cerebr decision (circuit #${id}): eval() did not return an answer.`
        : `I replayed a Cerebr decision (circuit #${id}) and it did not match.`;
  return [head, 'Trustless AI: every verdict is a NAND circuit anyone can re-run.', url].filter(Boolean).join(' ');
}
