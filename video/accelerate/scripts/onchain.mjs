// Reads every transaction and figure the film quotes back from X Layer mainnet (chain 196) over the
// public RPC into data/onchain.json: hash, block, UTC time, from, to, status, decoded events, explorer
// link; plus live state (agent stats, circuits, owners, Accelerate contract state) with the block read.
// Read-only: eth_call, eth_getTransactionReceipt, eth_getBlockByNumber, eth_getLogs.
//   node scripts/onchain.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env-lite.mjs";

const RPC = "https://rpc.xlayer.tech";
const EXP = "https://www.okx.com/web3/explorer/xlayer/";
const A = {
  processor: "0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF",
  transistors: "0x84b5a5c6fE305319458113b87c09a2A241427D2D",
  agent: "0x3d736c6419dCa667a351907578b68717Cd6e3340",
  oracle: "0x3b8D605C242329ABfd2b5155179a823B17fb1109",
  bounty: "0x6725dC804cFdC5719984dB219D65236C69940B76",
  subscriptions: "0x0298006A7d900C677961276042167ab7208A368C",
  launcher: "0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1",
  guardFactory: "0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd",
  royaltyFactory: "0x3E9240cF42aC096591e66572A3D65484a67d95C6",
  deployer: "0x77365B43967851c7c0a9cC4120af9cA7A024a492",
  treasury: "0xc742AdA2872a042dD36D2E706907b4036968960C",
};
const TEAM = [A.treasury, A.deployer, "0xCd0a2370F2dC12c1802707B7d9aB3fec891E3c02"].map((x) => x.toLowerCase()); // creator, Accelerate deployer, disclosed team test wallet

const TXS = [
  ["createCPU", "0x3295efc1ceec4aba0f918f89e5316fd62f1f705abdc52d483715e4fcada86815", "October: the Cerebr processor created through the TapeOut factory"],
  ["firstDecision", "0xb738dac247760db5bad17709b019a953384132cf5e9c558698a69e7925e2c4ed", "October: CerebrAgent's first autonomous decision (Go)"],
  ["oracleDeploy", "0x0e82009bb40f4eda2703f0c510aa93865996ec5d7ff436c63d7a39c7cfc4dadd", "Accelerate: CerebrOracle deployed (pay per inference, 10% protocol share)"],
  ["bountyDeploy", "0x9d11f2d27898357cb3da81b242de52f1fc42a95ccb6e288e3959ab91b827de97", "Accelerate: ModelBounty deployed"],
  ["subsDeploy", "0xc1aa0167ec45aa730c0a5ff36d5deaec2158b6e4f000469d008c90815d0d8da6", "Accelerate: CerebrSubscriptions deployed"],
  ["launcherDeploy", "0xc66a4588fbd1ca8075b69b64dfda000f12fa17865203f83426d1f32fc19960bd", "Accelerate: AgentLauncher deployed"],
  ["guardFactoryDeploy", "0x17f5843d190945e7d595dd89a3318eb8de761852771fdc900fb2206eddc581fd", "Accelerate: GuardFactory deployed"],
  ["plan0", "0x3fb8fbe2ef5e64b9ab55dcf5c1a29ef31f1c1a785f00b22a4debf19b0d2ab4a8", "Accelerate: plan 0, Cerebr signal feed"],
  ["plan1", "0xbc82ce0a7e0fa2d990817551bf92fb0e716b196a2e4d364e4c55ed37e3a327c2", "Accelerate: plan 1, hosted keeper"],
  ["policy39", "0x9dd0e4f8ede3919627a67b3ba50810252c8b754cb5b2515deb8d425ca313fd7f", "Accelerate: guard policy circuit #39 taped out (REF-only 3-input AND)"],
  ["royaltyDeploy", "0x3e3f3e8546e77c274a4f4251cc4fa0eaa81ce5a8c5948611781ac8b416d63f71", "Accelerate: RoyaltySplitterFactory deployed"],
  ["agentGo", "0x89c543dfd7efc849c7fbc213d8bd7a1087f308a363d851f9586bc10475748b77", "CerebrAgent decision: Go (cold open, replayed in Proof of Decision)"],
  ["agentNoGo", "0xd92891ab83b8e4992a4ed1d27436b15b8dee9fef9b205a990f93507e6d96b28d", "CerebrAgent decision: No-Go, the next one"],
  ["guardCreate", "0xa40c4034abcde5187674154e1638dcb491332a9a9f3969403786fb18fa4c241f", "GuardFactory.create: GuardedWallet under policy #39"],
  ["guardAllow", "0x73aa97857ffe4500de8c4790adb9a3e23f1230354f181b136e99d633a6f5a4ab", "GuardedWallet.setAllowed(treasury, true)"],
  ["guardFund", "0xcd93ab86c6470c410472f03f3c294087aeedb9ab49eeed83db594cebe3fbb908", "fund GuardedWallet with 3 USDT"],
  ["spendOk", "0xc756ea686f15e1c7fccd19c05d4a7aa55405b9aa0404322dabbd61b0f03c8bf5", "Allowed spend: 1 USDT to the allowlisted treasury"],
  ["spendBlocked", "0xeda469ea906d8d1d82bba0f6891abf157f4d6b9d7402334b01c397e4b34687a4", "Blocked spend: 1 USDT to 0xdEaD, nothing moved"],
  ["dewebOpen", "0x91d7f0b7edeb8aa9c8f9c71f5ed38306c4c84b0590e72b4dd088597182c59e0d", "DeWEB: open the site container of circuit #39"],
  ["dewebFallback", "0xc04195e57d6cfc4cbd51a0b84f153b0788354712dcb5b6e5d21692d36bee6bab", "DeWEB: setFallback index.html"],
  ["deweb", "0x8a2acb732afaaa355fb605332e0bbc681a1615206eed05454018a5abdf3bd919", "DeWEB: bind 39.2.275.tape for 12 months"],
  ["askApprove", "0x70822aed69f68c6d95385f99ed0e792e2e38f8c6b182a8a8f496ae7658a1f746", "USDT approve for CerebrOracle (demo agent)"],
  ["askDeposit", "0x744dc8e872c18bdaae2db25ea9caed013e2533210f78cc6838f888740c3f94fe", "CerebrOracle deposit 0.1 USDT credits"],
  ["ask", "0x135edb0fb22bbf1f388c8255a5fb24008e8d5ab06be7929c734652bf3f7b244b", "Paid ask: 0.01 USDT to circuit #39, inputs 0x07, answer 0x01"],
  ["setPrice39", "0x8579103d58ba7d9d32481ef9bff50804df5bad105ab1ab635fd0b8df59406d8c", "CerebrOracle.setPrice(39, 0.01 USDT), scheduled"],
];

const TOPIC = {
  tapedOut: "0xc11215e417669c143c8a07aeb778034c0a0a85ebdf305d64a629b19a7a9ce031",
  planCreated: "0xd8154e7938101b59ce86caacb7ec16bb528e0d067cd63d2f35d7de9d3249bb2d",
  decision: "0x700c2375f9d43c7d9251ae199231cf8d4a2356c5fffe45d60644fb8d2b911a1a",
};
const VERDICT = ["No-Go", "Go", "Abstain"];

const rpc = async (method, params) => {
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j = await r.json();
      if (j.result !== undefined && j.result !== null) return j.result;
    } catch {}
    await new Promise((res) => setTimeout(res, 700 * (i + 1)));
  }
  throw new Error(`${method} failed`);
};
const call = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);
const word = (hex, i) => BigInt("0x" + hex.slice(2 + 64 * i, 2 + 64 * (i + 1)));
const pad = (n) => BigInt(n).toString(16).padStart(64, "0");
const addr = (w) => "0x" + w.toString(16).padStart(40, "0");
const iso = (t) => new Date(Number(t) * 1000).toISOString();
const str = (hex, offWord) => { const b = Buffer.from(hex.slice(2), "hex"); const off = Number(word(hex, offWord)); const len = Number(BigInt("0x" + b.subarray(off, off + 32).toString("hex"))); return b.subarray(off + 32, off + 32 + len).toString("utf8"); };

const head = parseInt(await rpc("eth_blockNumber", []), 16);
const out = { readAt: new Date().toISOString(), rpc: RPC, chainId: 196, latestBlock: head, addresses: A, txs: {}, state: {} };

for (const [key, hash, what] of TXS) {
  const rc = await rpc("eth_getTransactionReceipt", [hash]);
  const blk = await rpc("eth_getBlockByNumber", [rc.blockNumber, false]);
  const events = [];
  for (const l of rc.logs) {
    if (l.topics[0] === TOPIC.tapedOut) events.push({ event: "TapedOut", circuitId: Number(BigInt(l.topics[1])), author: addr(BigInt(l.topics[2])), gateCount: Number(word(l.data, 0)), nState: Number(word(l.data, 1)) });
    if (l.topics[0] === TOPIC.planCreated) events.push({ event: "PlanCreated", planId: Number(BigInt(l.topics[1])), payee: addr(BigInt(l.topics[2])), priceUSDT: Number(word(l.data, 0)) / 1e6, periodDays: Number(word(l.data, 1)) / 86400, name: str(l.data, 2) });
    if (l.topics[0] === TOPIC.decision && l.address.toLowerCase() === A.agent.toLowerCase()) events.push({ event: "Decision", seq: Number(BigInt(l.topics[1])), verdict: VERDICT[Number(BigInt(l.topics[3]))], blockNumber: Number(word(l.data, 0)), basefeeWei: word(l.data, 1).toString(), inputs: "0x" + Number(word(l.data, 4)).toString(16).padStart(2, "0"), outputs: "0x" + Number(word(l.data, 5)).toString(16).padStart(2, "0") });
  }
  out.txs[key] = {
    what, hash, blockNumber: parseInt(rc.blockNumber, 16), timestampISO: iso(parseInt(blk.timestamp, 16)),
    from: rc.from, to: rc.to, contractAddress: rc.contractAddress, status: rc.status === "0x1" ? "success" : "reverted", events, explorer: EXP + "tx/" + hash,
  };
  console.log(key.padEnd(20), out.txs[key].timestampISO, out.txs[key].status, rc.contractAddress ?? "", events.map((e) => e.event + (e.verdict ? ":" + e.verdict : "") + (e.circuitId ? ":#" + e.circuitId : "")).join(" "));
}

// Live state.
const s = out.state;
s.block = head;
s.circuitsNextId = Number(BigInt(await call(A.processor, "0x61b8ce8c"))); // nextId()
s.transistorsMinted = Number(BigInt(await call(A.transistors, "0x4f02c420"))); // minted()
const st = await call(A.agent, "0xd80528ae"); // stats()
s.agent = { decisions: Number(word(st, 0)), go: Number(word(st, 1)), noGo: Number(word(st, 2)), abstain: Number(word(st, 3)), lastActBlock: Number(word(st, 5)), policyCircuit: 8 };
s.circuits = [];
for (let id = 1; id <= s.circuitsNextId; id++) {
  const owner = addr(word(await call(A.processor, "0x6352211e" + pad(id)), 0));
  const info = await call(A.processor, "0x084d60f1" + pad(id));
  s.circuits.push({ id, owner, nIn: Number(word(info, 0)), nOut: Number(word(info, 1)), nState: Number(word(info, 2)), gateCount: Number(word(info, 3)), team: TEAM.includes(owner.toLowerCase()) });
}
const outside = s.circuits.filter((c) => !c.team);
s.outsideCircuits = { count: outside.length, ids: outside.map((c) => c.id), distinctOwners: new Set(outside.map((c) => c.owner.toLowerCase())).size, note: "owned now by wallets other than the creator, the Accelerate deployer and the disclosed team test wallet 0xCd0a…3c02" };
s.oracle = { treasury: addr(word(await call(A.oracle, "0x61d027b3"), 0)), protocolBps: Number(word(await call(A.oracle, "0x94967005"), 0)), priceDelaySeconds: Number(word(await call(A.oracle, "0x0f3c40ea"), 0)) };
s.bounty = { bountyCount: Number(word(await call(A.bounty, "0x3e362c96"), 0)), challengeWindowSeconds: Number(word(await call(A.bounty, "0xd62aad29"), 0)) };
s.subscriptions = { planCount: Number(word(await call(A.subscriptions, "0x382d39bb"), 0)) };

// Every event any Accelerate contract has emitted since the deploy (100-block windows: the RPC's limit).
const from = out.txs.oracleDeploy.blockNumber;
const ranges = []; for (let b = from; b <= head; b += 100) ranges.push([b, Math.min(b + 99, head)]);
const logs = []; let k = 0;
const accel = [A.oracle, A.bounty, A.subscriptions, A.launcher, A.guardFactory, A.royaltyFactory];
await Promise.all(Array.from({ length: 8 }, async () => { while (k < ranges.length) { const [a, b] = ranges[k++]; logs.push(...(await rpc("eth_getLogs", [{ address: accel, fromBlock: "0x" + a.toString(16), toBlock: "0x" + b.toString(16) }]))); } }));
const byContract = Object.fromEntries(Object.entries(A).filter(([, v]) => accel.includes(v)).map(([n, v]) => [n, logs.filter((l) => l.address.toLowerCase() === v.toLowerCase()).length]));
s.accelerateActivity = { fromBlock: from, toBlock: head, eventsByContract: byContract, txs: [...new Set(logs.map((l) => l.transactionHash))] };

// Sourcify verification of every Accelerate contract (public API, read-only).
s.sourcify = {};
for (const [name, a] of Object.entries(A).filter(([, v]) => accel.includes(v))) {
  try { const j = await (await fetch(`https://sourcify.dev/server/v2/contract/196/${a}`)).json(); s.sourcify[name] = { match: j.match, creationMatch: j.creationMatch, runtimeMatch: j.runtimeMatch, verifiedAt: j.verifiedAt }; } catch (e) { s.sourcify[name] = { error: String(e) }; }
}
console.log("sourcify", JSON.stringify(s.sourcify));
console.log(JSON.stringify({ agent: s.agent, nextId: s.circuitsNextId, minted: s.transistorsMinted, outside: s.outsideCircuits, oracle: s.oracle, bounty: s.bounty, subs: s.subscriptions, activity: s.accelerateActivity.eventsByContract }, null, 1));
mkdirSync(join(ROOT, "data"), { recursive: true });
writeFileSync(join(ROOT, "data/onchain.json"), JSON.stringify(out, null, 1) + "\n");
console.log("wrote data/onchain.json at block", head);
