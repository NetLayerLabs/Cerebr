# Cerebr

**A neural processor, taped out onchain.**

Cerebr is a TapeOut processor on X Layer mainnet, plus a compiler that turns neurons into real NAND netlists. We tape those neurons out as circuits on our own processor. Anyone can run them onchain for free with `eval()`, wire them into deeper networks with `REF`, train and tape out their own from the browser, play a game against one, and watch an autonomous agent that uses one as its brain.

[**Live app: cerebr.xyz**](https://cerebr.xyz) · [**Accelerate demo (2:46)**](https://www.youtube.com/watch?v=ddlFGDK2Z_c) · [Genesis demo (2:52)](https://www.youtube.com/watch?v=6Az-4wL00uU) · [Processor on OKX Explorer](https://www.okx.com/web3/explorer/xlayer/address/0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF) · [Submission](SUBMISSION.md) · [TapeOut integration spec](TAPEOUT.md) · [Agent](AGENT.md) · [Arena](ARENA.md) · [Internal review](AUDIT.md)

[![Watch the Cerebr Accelerate demo film (2:46)](media/accelerate-demo-thumbnail.jpg)](https://www.youtube.com/watch?v=ddlFGDK2Z_c)

*Watch the 2:46 Accelerate demo film on YouTube. Every transaction in it is real and on X Layer mainnet; the sources are in [video/accelerate/README.md](video/accelerate/README.md). The October Genesis film (2:52) is [here](https://www.youtube.com/watch?v=6Az-4wL00uU).*

Built by NetLayer Labs for the IGNIX X Layer **TapeOut Genesis Transistor** hackathon.

## What's new: X Layer TapeOut Accelerate (Nov to Dec 2026)

**Cerebr is an existing project, and only what we built during the event is submitted for judging.** The Accelerate rules say existing projects may enter if substantial new development is completed during the event and the additions are clearly described. This section is that description. Most of this README (from [At a glance](#at-a-glance) down) describes the build submitted to the IGNIX TapeOut Genesis hackathon on 2026-10-08 (last commit of that build: [`47f5744`](https://github.com/NetLayerLabs/Cerebr/commit/47f5744)). It is kept as the baseline, and nothing in it is claimed as new work.

In October, Cerebr was a neural compiler, a processor and a 7-tab dApp: you could compile a neuron to NAND, tape it out, run it for free, play the arena bot and watch one agent decide. For Accelerate we turned it into a product people pay for: a USDT economy around every circuit, wallets an AI agent cannot drain, tools for everyday problems, a way for anyone to verify any decision, and an API that agents can pay per call.

**The event build in numbers.** Measured with `git diff --shortstat 47f5744 066bb0f` and read onchain.

| | Genesis (2026-10-08) | Accelerate (2026-12-06) | Added during the event |
|---|---|---|---|
| Contracts live on X Layer mainnet | 3 (CerebrScope, NeuralArena, CerebrAgent) | 9 | **6 new contracts** (CerebrOracle, ModelBounty, CerebrSubscriptions, AgentLauncher, GuardFactory, RoyaltySplitterFactory), plus 3 contracts users deploy through them (PolicyAgent, GuardedWallet, RoyaltySplitter) |
| Circuits on the processor | 17 | 39 | 22: guard policy #39 and #18 (our team test wallet) are ours; #19 to #38 are owned by 16 other wallets |
| Ways to earn | none | 5 | paid inference with a creator dashboard, model bounties, subscriptions, royalties, x402 pay per call |
| Code | baseline | +26,972 lines in 157 files | 128 new files: 1,661 lines of Solidity, 2,349 lines of SDK, 4,738 lines of services, 12,082 lines of app |
| Tests | 43 Foundry, 90 SDK, 0 services | 162 Foundry, 163 SDK, 73 services | **+265 tests**, all passing |
| App | 7 tabs | 21 pages in a grouped sidebar | 14 new pages, a new navigation, mobile drawer, English and Chinese |
| Off-chain services | the keeper | keeper, Telegram bot, signal and inference API, x402 endpoint, embeddable widget | 4 new services |

**Dates.** The Accelerate work was written between 2026-11-02 and 2026-12-06 on a local branch and published to this repository in the commits from [`94207ba`](https://github.com/NetLayerLabs/Cerebr/commit/94207ba) to [`066bb0f`](https://github.com/NetLayerLabs/Cerebr/commit/066bb0f), which is why their commit dates are all 2026-12-06. The contracts were deployed on 2026-12-06; their deploy transactions and Sourcify records carry that date.

**Cerebr now also lives on DeWEB.** The whole dApp is published onchain as `39.2.275.tape`: open [39-2-275.tapekit.org/app](https://39-2-275.tapekit.org/app) (TapeKit's gateway reads every file from X Layer and checks it against its SHA-256). Published 2026-12-06 in 102 transactions, from opening circuit #39's container ([0x91d7…9e0d](https://www.okx.com/web3/explorer/xlayer/tx/0x91d7f0b7edeb8aa9c8f9c71f5ed38306c4c84b0590e72b4dd088597182c59e0d)) to binding the name ([0x8a2a…d919](https://www.okx.com/web3/explorer/xlayer/tx/0x8a2acb732afaaa355fb605332e0bbc681a1615206eed05454018a5abdf3bd919)).

Full interfaces, security notes and a test guide for each feature: [ACCELERATE.md](ACCELERATE.md). How Cerebr uses DeWEB, TapeSend, TapeKit, TapeCode and FabX: [ECOSYSTEM.md](ECOSYSTEM.md).

Everything new, grouped by what it is for (app routes are under [`cerebr.xyz/app/`](https://cerebr.xyz/app/)):

**Make money**

- **Pay per inference** (`CerebrOracle`, `#models/<id>`): a creator sets a USDT price per circuit; callers deposit credits and call `ask(circuitId, inputs, maxPrice)`. The creator earns 90%, the treasury 10%. Price increases wait one hour, and `askView` is a free preview.
- **Model bounties** (`ModelBounty`, `#models/bounties`): post a USDT reward with test cases and a gate budget. Solvers commit to a netlist hash before tape-out, then reveal; the contract runs `eval()` on every case and pays after a one-hour challenge window. No judge, and the poster cannot solve its own bounty.
- **Subscriptions and the signal feed** (`CerebrSubscriptions`, `#tools/launch`, `services/api`): plan 0 is the paid signal feed (5 USDT per 30 days, with signed webhooks), plan 1 the hosted keeper (10 USDT per 30 days).
- **Agent launcher** (`AgentLauncher`, `#tools/launch`): deploy your own `PolicyAgent` driven by any latch-free circuit, with your own keeper.
- **Creator dashboard** (`#models/earnings`): claimable USDT with a Claim button, calls and revenue per circuit, a chart over time, top callers.
- **Royalty tree** (`RoyaltySplitterFactory`, Royalty tree panel on `#models/<id>`): a model's owner can opt in to share up to 50% of its oracle earnings with the circuits its netlist REFs, and splitters chain further up the tree. Royalties are voluntary: the owner can take the circuit back at any time, and only earnings already credited stay shared. CerebrOracle is unchanged. *Live on mainnet.*

**Real problems**

- **Token risk scorer** (`#tools/risk`): six onchain features into a threshold neuron; features the chain cannot prove stay "unknown" and are never guessed.
- **Wallet guardrail** (`GuardFactory`, `#tools/guard`): a wallet whose operator (an AI agent key) can only spend what a 3-input policy circuit approves: allowlisted recipient, per-transaction cap and a rolling 24-hour cap, per token. It fails closed. The default policy is circuit #39 (REF-only, 0 NAND).
- **Policy in plain words** (`#tools/policy`): type "allow spends up to 5 USDT a day, only to my allowlist" in English or Chinese (templates, no LLM) and get the REF-only circuit, its truth table and a prefilled guarded wallet. A rule whose OR weakens the allowlist is flagged and needs a confirm before tape-out or wallet creation.
- **Spam neuron** (`#tools/spam`, Telegram bot): six text features into one neuron that answers spam or ok.
- **Proof of Decision** (`#tools/verify`): paste any transaction hash; the page decodes every Cerebr decision in it (agent, arena, oracle, policy agent, guarded wallet), re-runs `eval()` on the Cerebr processor at that block and shows "Verified onchain" or a mismatch, with a share card. A claim counts only from known Cerebr contracts (NeuralArena, CerebrAgent, CerebrOracle, a PolicyAgent in the AgentLauncher registry, a GuardedWallet in the GuardFactory registry); anything else shows "Unverified source" with no share card, and a replay that reverts is "Not verifiable", never a match.

**Lower the barrier**

- **Models and Tools**: every circuit as a model card (gates, pins, creator, price, calls, revenue, truth table, Ask panel), and every tool one tap away.
- **New navigation**: the dApp's two rows of tabs are replaced by a sidebar grouped by what you want to do (Build, Run, Prove, Earn, Developers), which collapses to an icon rail, plus a drawer on phones. All 21 pages are one click away, and every old link still works.
- **"Why this answer?"** (`#playground/<id>`): which inputs were 1, which inputs decided the answer and which gates fired, with the gate animation.
- **Cost quote** (Studio and Train): NAND, LATCH and REF counts, fee, gas and the OKB total before any tape-out.
- **Visual composer** (`#tools/compose`): wire existing circuits together with REF, simulate, see the cost.
- **Brain scan** (`#tools/brain`): the whole processor as one animated chip; blocks pulse when the agent, the arena or the oracle calls them.
- **Embeddable widget** (`#tools/embed`, `app/public/embed/`): one `<script>` tag shows a circuit's live verdict on any website.
- **Telegram bot** (`services/bot`): `/ask`, `/risk`, `/spam`, `/train`, `/help` and optional group moderation.

**Developers**

- **`cerebr` CLI** (`sdk/src/cli/cerebr.ts`, `#tools/dev`): `compile`, `quote`, `ask`, `tapeout`, `bnn`.
- **BNN import** (`sdk/src/neuro/bnn.ts`, `sdk/tools/export_bnn.py`): compile a binarized network exported from PyTorch to NAND, checked on every case.
- **Signal and inference API** (`services/api`): free `ask` and model cards, the paid `/v1/signal` feed for subscribers with wallet sign-in (EIP-4361) and signed webhooks.
- **x402 pay per inference** (`GET /v1/x402/ask/:circuitId?bits=`, live at [cerebr.xyz/v1](https://cerebr.xyz/v1/health)): HTTP 402 with a standard x402 v2 `PaymentRequired` until paid, then the verdict. Two ways to pay 0.01: the standard x402 `exact` scheme in USD₮0 (the agent signs an EIP-3009 authorization and our relayer settles it and pays the gas), or a Cerebr fallback in legacy USDT (the payer transfers from an EOA and signs the transfer hash with a single-use nonce from the 402 reply). Try it: `curl -i 'https://cerebr.xyz/v1/x402/ask/8?bits=11100'`.

**Arena**

- **Model duels** (`#arena/duels`): two tic-tac-toe circuits play two games, one per colour; every move is a free `eval()` read, with an Elo leaderboard and round robin.

**Live on X Layer mainnet** (deployed 2026-12-06 from [`0x7736…a492`](https://www.okx.com/web3/explorer/xlayer/address/0x77365B43967851c7c0a9cC4120af9cA7A024a492), a fresh deployer with no powers; all Sourcify exact match; no admin, no upgrade path; treasury [`0xc742…960C`](https://www.okx.com/web3/explorer/xlayer/address/0xc742AdA2872a042dD36D2E706907b4036968960C))

| Contract | Address |
|---|---|
| CerebrOracle (pay per inference, 10% protocol share) | [`0x3b8D605C242329ABfd2b5155179a823B17fb1109`](https://www.okx.com/web3/explorer/xlayer/address/0x3b8D605C242329ABfd2b5155179a823B17fb1109) |
| ModelBounty | [`0x6725dC804cFdC5719984dB219D65236C69940B76`](https://www.okx.com/web3/explorer/xlayer/address/0x6725dC804cFdC5719984dB219D65236C69940B76) |
| CerebrSubscriptions (plan 0 signal feed 5 USDT / 30 days, plan 1 hosted keeper 10 USDT / 30 days) | [`0x0298006A7d900C677961276042167ab7208A368C`](https://www.okx.com/web3/explorer/xlayer/address/0x0298006A7d900C677961276042167ab7208A368C) |
| AgentLauncher | [`0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1`](https://www.okx.com/web3/explorer/xlayer/address/0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1) |
| GuardFactory | [`0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd`](https://www.okx.com/web3/explorer/xlayer/address/0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd) |
| Guard policy circuit **#39** (3-input AND, 2 REFs on #1, no transistors) | tape-out [0x9dd0…fd7f](https://www.okx.com/web3/explorer/xlayer/tx/0x9dd0e4f8ede3919627a67b3ba50810252c8b754cb5b2515deb8d425ca313fd7f) |
| RoyaltySplitterFactory | [`0x3E9240cF42aC096591e66572A3D65484a67d95C6`](https://www.okx.com/web3/explorer/xlayer/address/0x3E9240cF42aC096591e66572A3D65484a67d95C6) |
| First paid inference (CerebrOracle) | Circuit #39 priced at 0.01 USDT per ask; a separate agent wallet paid one ask [0x135e…244b](https://www.okx.com/web3/explorer/xlayer/tx/0x135edb0fb22bbf1f388c8255a5fb24008e8d5ab06be7929c734652bf3f7b244b): the circuit answered onchain, the creator was credited 0.009 USDT and the treasury 0.001 USDT |
| First guarded wallet (policy #39, 1 USDT per tx, 5 per day; its operator is a separate agent key) | [`0xC64Fb666f3B1bED6Cd39A21FA6E4163b98d83c36`](https://www.okx.com/web3/explorer/xlayer/address/0xC64Fb666f3B1bED6Cd39A21FA6E4163b98d83c36): spend to the allowlisted treasury **allowed** [0xc756…8bf5](https://www.okx.com/web3/explorer/xlayer/tx/0xc756ea686f15e1c7fccd19c05d4a7aa55405b9aa0404322dabbd61b0f03c8bf5); spend to a non-allowlisted address **blocked, nothing moved** [0xeda4…87a4](https://www.okx.com/web3/explorer/xlayer/tx/0xeda469ea906d8d1d82bba0f6891abf157f4d6b9d7402334b01c397e4b34687a4). Both verify in [Proof of Decision](https://cerebr.xyz/app#tools/verify) |
| First x402 payments on [cerebr.xyz/v1](https://cerebr.xyz/v1/health) (2026-12-06, 0.01 each to the dedicated `payTo` [`0xaecc…DC1a`](https://www.okx.com/web3/explorer/xlayer/address/0xaeccA9bF7a8C9Ad047b9d2Cc1ebde21aC785DC1a)) | **USD₮0, standard `exact`:** the demo agent signed an EIP-3009 authorization and spent no gas; our relayer [`0x79bE…2FDe`](https://www.okx.com/web3/explorer/xlayer/address/0x79bE82B404c267E7a7313617cb1D535a1B642FDe) settled it [0x87f6…4270](https://www.okx.com/web3/explorer/xlayer/tx/0x87f60566d667a6f8ababbc4d7ca42da01e06c999b87bb514e7bd2c4d89c34270) and the API returned circuit #8's verdict. **Legacy USDT, `cerebr-txhash`:** transfer [0x4bf6…b7e2](https://www.okx.com/web3/explorer/xlayer/tx/0x4bf6da5669af8d2fa546a7ef476c6816c48204b17dff0d6650f31f35d688b7e2) bought circuit #39's verdict. Replaying either proof returns 402 |

**Revenue model**

1. 10% of every paid ask through CerebrOracle goes to the treasury; the creator keeps 90%.
2. The two USDT subscription plans (signal feed 5 USDT, hosted keeper 10 USDT per 30 days) pay the treasury.
3. x402 per-verdict payments on the Cerebr API go to its `payTo`. Bounties and royalties carry no Cerebr fee.

**Which USDT (known limit).** X Layer has two dollar tokens named USDT. **USD₮0** ([`0x779D…3736`](https://www.okx.com/web3/explorer/xlayer/address/0x779Ded0c9e1022225f8E0630b35a9b54bE713736), about 158.6M supply on 2026-12-06) is by far the most used, and it is what OKX Wallet shows as "USDT". **Legacy USDT** ([`0x1E4a…D41d`](https://www.okx.com/web3/explorer/xlayer/address/0x1E4a5963aBFD975d8c9021ce480b42188849D41d), about 3.0M) is the older token. Where each part of Cerebr stands:

| Part | Token |
|---|---|
| x402 API on cerebr.xyz/v1 | **USD₮0** (standard `exact`) and legacy USDT (fallback) |
| GuardedWallet | any ERC-20, set per wallet (`GuardFactory.create`, more tokens with `setCaps`), so USD₮0 works today |
| CerebrOracle, CerebrSubscriptions, ModelBounty, RoyaltySplitter | legacy USDT only: the token is `immutable` and the contracts have no admin, so it cannot be switched |

To pay the oracle, a subscription or a bounty from OKX Wallet today, swap into legacy USDT by pasting `0x1E4a5963aBFD975d8c9021ce480b42188849D41d` as the token (choosing "USDT" in the list gives USD₮0). Next step: deploy USD₮0 instances of those four contracts and point the app at them, so the token most people hold works everywhere.

**Tests at time of writing:** 162 Foundry tests (contracts, plus fork suites against the real TapeOut contracts), 163 SDK tests and 73 services tests, all passing. Since the October submission the processor has grown from 17 to **39 circuits** (read live: `nextId()` = 39; #18 is owned by our team test wallet, #19 to #38 by other wallets, #39 is the guard policy), and all 1,000,000 transistors are minted (`minted()` = 1,000,000), so new circuits that burn NAND buy it from existing holders and REF-only circuits need none.

## At a glance

| | |
|---|---|
| **Network** | X Layer mainnet (chain 196), live since 2026-10-05 |
| **Processor** | Cerebr (CRBR), created through the TapeOut factory: 1,000,000 transistors at 0.00001 OKB |
| **Circuits taped out** | **39** at time of writing (17 at the October submission), from a 1-NAND inhibitory neuron to a 590-NAND, 7-layer tic-tac-toe network. #17 is the first taped out by a wallet outside the Cerebr team |
| **Our contracts on mainnet** | October: CerebrScope (lens and onchain names), NeuralArena (game), CerebrAgent (autonomous agent), all with verified source (Sourcify exact match), no admin and no payable functions. December (Accelerate): CerebrOracle, ModelBounty, CerebrSubscriptions, AgentLauncher and GuardFactory, Sourcify exact match, no admin ([What's new](#whats-new-x-layer-tapeout-accelerate-nov-to-dec-2026)) |
| **TapeOut features used** | factory, transistors (NAND and LATCH), circuits, `REF`, `eval`, `step`, native brain wallets, the drops contract and the circuit marketplace |
| **Autonomous agent** | Live. A keeper on our VPS calls the agent every 10 minutes; circuit #8 decides each time |
| **App** | Landing page plus a 7-view dApp (since Accelerate: 21 pages in a grouped sidebar, including Models and Tools), all data read live from X Layer, in English and 简体中文, dark and light themes, desktop and mobile wallets |
| **Tests** | October: 90 SDK tests, 43 Foundry unit and fuzz tests plus fork suites against the real TapeOut contracts, end-to-end runs of every feature on a mainnet fork. At time of writing: 161 Foundry, 152 SDK and 69 services tests |

## Contents

- [What's new: X Layer TapeOut Accelerate](#whats-new-x-layer-tapeout-accelerate-nov-to-dec-2026)
- [The idea in one minute](#the-idea-in-one-minute)
- [Live on X Layer mainnet](#live-on-x-layer-mainnet)
- [Why Cerebr](#why-cerebr)
- [Product tour](#product-tour)
- [How it works](#how-it-works)
- [Cerebr Agent: a neuron that acts onchain](#cerebr-agent-a-neuron-that-acts-onchain)
- [NeuralArena: play a neural network](#neuralarena-play-a-neural-network)
- [The circuit catalog](#the-circuit-catalog)
- [Architecture](#architecture)
- [Asset issuance](#asset-issuance)
- [Design and user experience](#design-and-user-experience)
- [Verification and security](#verification-and-security)
- [Build log](#build-log)
- [Quickstart](#quickstart)
- [Using the SDK](#using-the-sdk)
- [Repository layout](#repository-layout)
- [Documentation](#documentation)
- [Risks](#risks)

## The idea in one minute

TapeOut lets anyone create a **processor** on X Layer. Each processor has two contracts:

- **Transistors** (ERC-1155): NAND and LATCH logic gates, minted at a fixed unit price up to a supply cap.
- **Circuits** (ERC-721): netlists of those gates. Taping out a circuit burns one transistor per gate and stores the netlist onchain, where anyone can run it with `eval()`.

Cerebr treats that stack as hardware for neural networks:

| TapeOut primitive | In Cerebr |
|---|---|
| Transistor (NAND, LATCH) | A **synapse**: every gate in a neuron burns one |
| Circuit | A **neuron** or a small **network**, compiled from threshold units into NAND gates |
| `REF` (a circuit calling another circuit) | A **connection** between taped-out neurons: networks reuse neurons without burning new transistors |
| `eval()` / `step()` | **Inference**, gate by gate onchain, as a free view call |
| Native circuit account (ERC-6551) | A **brain wallet**: a neuron can hold assets and act onchain |

The classic demonstration is the **XOR problem**: in 1969 Minsky and Papert showed that a single threshold neuron cannot compute XOR. A two-layer network can. Cerebr tapes out that exact network on X Layer as three neurons wired together with `REF` (circuit #5), and anyone can check its answers onchain.

From there we built up: a trainer that finds the network for your own examples, a 590-gate network that plays tic-tac-toe and never loses, and an agent whose every decision is one inference of a taped-out neuron.

## Live on X Layer mainnet

Everything below is live on X Layer mainnet (chain 196) and was checked by direct onchain reads on 2026-10-06.

**Contracts**

| Component | Address |
|---|---|
| **Cerebr processor** (circuits, ERC-721) | [`0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`](https://www.okx.com/web3/explorer/xlayer/address/0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF) |
| Cerebr transistors (ERC-1155) | [`0x84b5a5c6fE305319458113b87c09a2A241427D2D`](https://www.okx.com/web3/explorer/xlayer/address/0x84b5a5c6fE305319458113b87c09a2A241427D2D) |
| Deployment wallet (creator) | [`0xc742AdA2872a042dD36D2E706907b4036968960C`](https://www.okx.com/web3/explorer/xlayer/address/0xc742AdA2872a042dD36D2E706907b4036968960C) |
| **CerebrScope** (ours: lens, die shots, onchain names) | [`0x2640F8E89b2B107919568FFd42dFb46A1866e528`](https://www.okx.com/web3/explorer/xlayer/address/0x2640F8E89b2B107919568FFd42dFb46A1866e528), Sourcify exact match |
| **NeuralArena** (ours: tic-tac-toe against circuit #16) | [`0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD`](https://www.okx.com/web3/explorer/xlayer/address/0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD), Sourcify exact match |
| **CerebrAgent** (ours: autonomous agent, policy circuit #8) | [`0x3d736c6419dCa667a351907578b68717Cd6e3340`](https://www.okx.com/web3/explorer/xlayer/address/0x3d736c6419dCa667a351907578b68717Cd6e3340), Sourcify exact match |
| Agent keeper wallet (gas only) | [`0x09a00521Ff00407f81963FcE5D4D20917289902A`](https://www.okx.com/web3/explorer/xlayer/address/0x09a00521Ff00407f81963FcE5D4D20917289902A) |
| TapeOut factory | [`0x1f09daefa827f02cbb40967cc91b259763760761`](https://www.okx.com/web3/explorer/xlayer/address/0x1f09daefa827f02cbb40967cc91b259763760761) |
| TapeOut account opener | [`0x536add8f30f03b69f6fbf29d425a816a0dc50106`](https://www.okx.com/web3/explorer/xlayer/address/0x536add8f30f03b69f6fbf29d425a816a0dc50106) |
| Drops (Genesis Drop #1): an ownerless instance of TapeOut's drops contract, deployed by Cerebr | [`0xf037a5543f19619a2291009ae1542b71d50ff9b9`](https://www.okx.com/web3/explorer/xlayer/address/0xf037a5543f19619a2291009ae1542b71d50ff9b9) |
| TapeOut circuit market | [`0xd89f358c48a7B632c9845af2a02A32eB90DD75DB`](https://www.okx.com/web3/explorer/xlayer/address/0xd89f358c48a7B632c9845af2a02A32eB90DD75DB) |

**Key transactions**

| Event | Transaction |
|---|---|
| `createCPU("Cerebr", "CRBR", story, 1,000,000, 0.00001 OKB)` | [0x3295…6815](https://www.okx.com/web3/explorer/xlayer/tx/0x3295efc1ceec4aba0f918f89e5316fd62f1f705abdc52d483715e4fcada86815) (block 72,461,494, 2026-10-05) |
| Catalog circuits #1-#14 taped out | see [the circuit catalog](#the-circuit-catalog) and [LAUNCH.md](LAUNCH.md#mainnet-launch-record-2026-10-05) |
| Brain wallet of circuit #5 opened | [0x8781…dad3](https://www.okx.com/web3/explorer/xlayer/tx/0x8781ed8467f4cef1d10dce3ec48cf1da99cfea615b250da8a352eda7a538dad3) → account [`0x9E1d…3166`](https://www.okx.com/web3/explorer/xlayer/address/0x9E1d3eC3B3D0fe84997df0E065a96a7c93c13166) |
| CerebrScope deployed | [0x17d0…9cfd](https://www.okx.com/web3/explorer/xlayer/tx/0x17d01f5dbdc49a9dc88d6fc2f7b347dd55bc903e17fa70cfd2d34ea036359cfd) |
| Onchain names for circuits #1-#14 | 14 `setLabel` transactions on CerebrScope, written by [`sdk/scripts/label-catalog.ts`](sdk/scripts/label-catalog.ts) |
| Real-wallet test through the live app | mint 10 NAND [0x1fb9…3f2a](https://www.okx.com/web3/explorer/xlayer/tx/0x1fb9dc0eb048bd2d88f985694dc7d7005235dfd7ff27790d44fd4d474af53f2a), tape out #15 [0x4133…1c15](https://www.okx.com/web3/explorer/xlayer/tx/0x413387037233847f2d2dd24c2bfa0733a5300d93e4e4f195d3ac9bd4ca1f1c15), name it [0xc5ff…95fb](https://www.okx.com/web3/explorer/xlayer/tx/0xc5ffa319abb3f5dd0202c4b194efaab71ab6f22d677074050d1403d0f33f95fb), relabel it "Vote-with-veto neuron" [0x2778…099a](https://www.okx.com/web3/explorer/xlayer/tx/0x277868e6de15edc615d8dd963074018fb559470e15d27daac193089f17f8099a) (block 72,516,013) |
| NeuralArena bot taped out (#16, 590 NAND) | [0x0867…6f78](https://www.okx.com/web3/explorer/xlayer/tx/0x0867ed331fa75965a70facd01b0a0f0f456c9c0be33b4e0f5787f5eec70b6f78), named [0x8ba8…f65c](https://www.okx.com/web3/explorer/xlayer/tx/0x8ba86cbbad574129c4060c19d7f9be7a7148810ef01c7a4b4d2913e6c2b7f65c) |
| Drops contract deployed (TapeOut's published drops bytecode, ownerless) | [0xd0f4…8e02](https://www.okx.com/web3/explorer/xlayer/tx/0xd0f4367fc525a3500658953c334adafbe490b16040e71cdbab6f8ad3bfcb8e02) (block 72,516,039) |
| Genesis Drop #1 created (400 NAND, 16 per claim) | [0x2d7c…8f20](https://www.okx.com/web3/explorer/xlayer/tx/0x2d7c052914b7e7a441b721ed025ce7e9bf832fb9804b85b885e6160ab1598f20) (block 72,516,049) |
| First Genesis Drop claim (Cerebr team test wallet, disclosed, 16 NAND; a second team test followed in [0x55e0…8a7a](https://www.okx.com/web3/explorer/xlayer/tx/0x55e03413c3dd05cbeff2b17aa0104acbd9030f531fe70e0544ec6e36078d8a7a)) | [0x4d18…2db6](https://www.okx.com/web3/explorer/xlayer/tx/0x4d186077dfab5eb3f5c25e0876d549ef9367ac1ac385105939928cde91ec2db6) (block 72,527,608) |
| Genesis Drop claims 3-6 (wallets outside the Cerebr team, 16 NAND each) | [0xf11d…72a6](https://www.okx.com/web3/explorer/xlayer/tx/0xf11d057d6cdf5404ed46e47df7b1795045d647b6cf3c8993f32f4d0b47af72a6) (block 72,718,074), [0xc1ba…c748](https://www.okx.com/web3/explorer/xlayer/tx/0xc1ba322023954c886e62ea9caa4877068d5c9378ca82f9d08434b01b3c70c748) (block 72,718,666), [0xa6ae…1e89](https://www.okx.com/web3/explorer/xlayer/tx/0xa6ae49e21813e63661285b4a7e67650381c321e437b7f51cd6ae41c53f681e89) (block 72,720,169), [0x69cf…e95b](https://www.okx.com/web3/explorer/xlayer/tx/0x69cf08ff84517f12bd88eed8012592d11dc4d1988f949c5720d8ef2a5bfae95b) (block 72,720,552, an ERC-4337 smart account through the EntryPoint) |
| First tape-out by a wallet outside the team (#17 "Threshold Neuron", 5 NAND from its drop kit) | [0xe4ab…c18b](https://www.okx.com/web3/explorer/xlayer/tx/0xe4abca3220b0410ed0d01b5712b08dab9a842a855f78fcff308b849faca5c18b) (block 72,720,601, 2026-10-08) |
| NeuralArena deployed | [0xd794…4748](https://www.okx.com/web3/explorer/xlayer/tx/0xd794960051024427817ca50db7025090e2dddf6ab664050caf184fd027d34748) |
| CerebrAgent deployed | [0xa9aa…a31f](https://www.okx.com/web3/explorer/xlayer/tx/0xa9aaacef0f3af99dc0046a67d5e3132879c65301415fca4b10202d617e15a31f) |
| Agent keeper funded (0.02 OKB) | [0x0905…263a](https://www.okx.com/web3/explorer/xlayer/tx/0x0905fa6ea415e31ccd8e473ff3643620835cda2946fcdd32c10ec850aaa3263a) |
| First autonomous decision (Go) | [0xb738…c4ed](https://www.okx.com/web3/explorer/xlayer/tx/0xb738dac247760db5bad17709b019a953384132cf5e9c558698a69e7925e2c4ed), block 72,525,341 |

State at time of writing (block 72,721,877): **17 circuits** (`nextId()` = 17), **1,251** transistors minted of 1,000,000, the processor registered in the TapeOut factory (`isCPU = true`) and meeting TapeOut's app listing rule (supply cap ≥ 10,000, minted ≥ 1). The full launch record, with every transaction, is in [LAUNCH.md](LAUNCH.md#mainnet-launch-record-2026-10-05) and [`launch/out/196.json`](launch/out/196.json).

## Why Cerebr

| | |
|---|---|
| **What's new** | A neural compiler for TapeOut: gates become neurons, `REF` becomes the connections between them, `eval` becomes inference. A spiking neuron runs on LATCH state with `step()`. In-browser training that finds the hidden layer when one neuron is not enough. An autonomous agent whose policy is a taped-out circuit, and a game opponent that is a 590-gate network. |
| **Built on all of TapeOut** | Uses every TapeOut primitive: `createCPU`, `mint` (NAND and LATCH), `tapeout`, `REF`, `eval`, `step`, the circuit NFTs, native brain wallets (`opener.open`, `accountOf`), the drops contract (an ownerless instance of TapeOut's published bytecode, deployed by Cerebr) and the circuit marketplace. Two of our contracts call `eval()` from inside a transaction. Every behaviour was verified on a mainnet fork, then on mainnet ([TAPEOUT.md](TAPEOUT.md)). |
| **A complete product** | A landing page whose every figure is read live from X Layer and a 7-view dApp (Processor, Circuit Studio, Train, Inference, Arena, Gallery, Agent). Two languages, two themes, mobile wallet deep links, simulated writes and exact fee quotes. Plus an SDK, three verified contracts, a launch runbook and a production keeper service. |
| **Issuance** | One asset, the transistor: fixed supply and price, burned by use, reuse through `REF` is free. No curve, no presale, no reserved allocation; the creator's mints are disclosed. A Genesis Drop of 400 NAND hands new builders 16 each. It has 6 claims so far: the first two are our own disclosed tests; then, within about an hour, four claims came from wallets outside the Cerebr team and one of them taped out circuit #17. See [Asset issuance](#asset-issuance). |
| **Made for X Layer** | Native OKB fees, OKX Wallet first (with deep links into the OKX and MetaMask apps on mobile), OKX Explorer links throughout, batched reads against the public X Layer RPC, gas from `eth_estimateGas`, and ~1-second blocks that make a live tape-out-and-test loop and a 10-minute agent practical. Handles X Layer specifics such as `eth_call` seeing a basefee of 0. |
| **Room to grow** | A first neuron costs two transactions; the Genesis Drop pays the transistors. Every taped-out neuron is a public building block that any team on any TapeOut processor can `REF` for free. Circuits can be listed and bought on the TapeOut market. The Arena and Agent give non-builders a reason to visit. |
| **Security** | No custody. Our three contracts have no admin and no payable functions, and their source is verified. Gas-capped inference with strict decoding, so a bad circuit can never block a game or the agent. The keeper is permissionless and holds only gas money. Internal review rounds, fuzzing and fork tests ([AUDIT.md](AUDIT.md), an internal review, not a third-party audit). |

Hackathon eligibility (processor created through the TapeOut factory, issuance disclosed, circuits taped out, use case, mainnet) is checked off with evidence in [SUBMISSION.md](SUBMISSION.md#eligibility).

## Product tour

The app at [`cerebr.xyz/app`](https://cerebr.xyz/app) talks only to X Layer mainnet. Every figure is read live from chain, every write is simulated before it is sent, and fees are read fresh before each quote. The screenshots below show real mainnet data.

**Processor**: the processor's live state, its disclosed issuance terms, transistor minting with an exact cost breakdown, the neural circuit library, and the Genesis Drop card.

![Processor view](media/processor.png)

**Genesis Drop**: drop #1, on an ownerless instance of TapeOut's drops contract deployed by Cerebr, hands out 400 NAND, 16 per address, one claim each. The app reads the drop live, simulates the claim, then sends the claimer to the Studio with a 16-NAND neuron that is not onchain yet (picked from 10, so claimers do not all copy one circuit). A first tape-out then costs only TapeOut's fee. At time of writing (block 72,721,877) the drop has 6 claims and 304 NAND left (19 kits): two disclosed team tests and four wallets outside the Cerebr team, one of which used its kit to tape out circuit #17.

**Circuit Studio**: pick a catalog circuit, design a threshold neuron with a toggle per synapse and a threshold slider, or compose a network from taped-out neurons. The netlist, gate count, cost and full truth table update live. Taping out mints any missing transistors, tapes the circuit out and writes its name onchain.

![Circuit Studio](media/studio.png)

**Train**: draw examples on a pixel grid (or pick a preset), train a threshold network in the browser, and check it on held-out drawings. When no single neuron fits, an exact search proves it and adds the hidden layer the problem needs: the XOR moment, live. The trained model is compiled to NAND, checked on every possible input, then taped out and named onchain. If the examples change after training, the app requires a retrain before taping out.

![Train view](media/train.png)

**Inference**: run any circuit with `eval()` on X Layer next to the local simulator (they must agree), with gas used and round-trip time. A gate animation shows signals flowing through the circuit layer by layer. "Run all inputs" checks every input pattern onchain in batched calls.

![Inference view](media/inference.png)

**Arena**: play tic-tac-toe against circuit #16, a 590-gate neural network, through NeuralArena. Every bot move is an `eval()` of #16 inside your own `play()` transaction; the app decodes each move's inference receipt and replays it with `eval()`. You can preview the bot's reply before you move. A draw is the best a human can get. See [NeuralArena](#neuralarena-play-a-neural-network).

![Arena view](media/arena.png)

**Gallery and marketplace**: every circuit on the processor with a die shot drawn from its real netlist (CerebrScope's onchain SVG is one click away), its owner, its onchain name and its native brain wallet, which the owner can open. Each card can list, reprice, delist or buy its circuit on TapeOut's circuit market (single-token approval, the brain wallet moves with the NFT, buys pass the expected price), with a "For sale" filter. Cerebr's own wallets never buy.

![Gallery](media/gallery.png)

**Agent**: CerebrAgent, live. The five input pins the neuron would see right now with their readings and weights, the weighted sum against the threshold, a countdown to the next allowed decision, the decision feed from the contract with a per-row and "Replay all" check through `eval()`, a timeline strip and every address. No wallet needed. See [Cerebr Agent](#cerebr-agent-a-neuron-that-acts-onchain).

![Agent view](media/agent.png)

**Landing page**: styled as a chip datasheet. Its electrical-characteristics table, fees, catalog gate counts, XOR truth table (a live `eval()` of #5) and spiking-neuron timing diagram (computed from #14's onchain netlist and checked tick by tick with `step()`) are all read from X Layer at runtime.

![Landing page, light theme](media/landing-light.png)

## How it works

```mermaid
flowchart LR
    A["1 · Mint transistors<br/>transistors.mint(NAND, n)"] --> B["2 · Compile a neuron<br/>weights + threshold → NAND netlist"]
    B --> C["3 · Tape it out<br/>circuits.tapeout(netlist, nIn, nOut)<br/>burns 1 transistor per gate"]
    C --> D["4 · Compose and infer<br/>REF other circuits · eval(id, inputs)"]
```

### 1. Neurons as threshold units

A Cerebr neuron is a binarized threshold unit:

```
y = [ w0·x0 + w1·x1 + … + wn·xn ≥ θ ]      with weights w ∈ {-1, 0, +1} (up to ±64) and integer θ
```

Excitatory synapses have weight +1, inhibitory -1, absent 0. The neuron fires (outputs 1) when the weighted sum of its binary inputs reaches the threshold θ.

### 2. Compiling to NAND

`sdk/src/neuro` compiles a neuron into TapeOut's only combinational gate, NAND. For each neuron it tries four constructions (two binary-decision-diagram variants and two popcount-and-compare variants, each with its dual) and keeps the netlist with the fewest gates, because every gate costs a transistor. Gate-level optimisation folds constants and reuses identical gates.

Examples from the catalog: an AND neuron is **2 NAND**, an OR neuron **3 NAND**, an inhibitory neuron **1 NAND**, a five-input Go/No-Go neuron **19 NAND**, and the XOR network **6 NAND**.

### 3. The netlist format

A TapeOut netlist is a byte string. Signals are numbered: `0` and `1` are the constants, inputs start at `2`, and every element appends its outputs. The last `nOut` signals are the circuit's outputs.

| Element | Encoding | Meaning |
|---|---|---|
| NAND | `00` · `a:u24` · `b:u24` | new signal = NOT(a AND b) |
| LATCH | `01` · `d:u24` | a one-bit state cell (read with `step()`) |
| REF | `02` · `cpu:address` · `id:u64` · `nIn:u8` · `nOut:u8` · inputs | run another taped-out circuit, on any TapeOut processor |

For example, the AND neuron (#1) is `0x0000000300000200000004000004`: NAND(input0, input1) then NAND of that with itself.

### 4. Composition with REF

`REF` lets a circuit call another taped-out circuit. Cerebr builds networks from neurons that are already onchain: the REF-composed XOR network (#5) is three `REF`s to the OR (#2), inhibitory (#3) and AND (#1) neurons, so it burns **0 transistors** and pays only the tape-out fee. The REF-composed line detector (#12) wires eight line cells (#9) and three pooling neurons (#10, #2) into a 3×3 vision network.

### 5. Inference

`circuits.eval(id, inputs)` runs a circuit gate by gate as a view call: free for the caller, callable by any wallet, script or contract. Inputs and outputs are bit-packed, LSB first. Circuits with LATCH state run with `step(id, state, inputs)`, which returns the next state and the outputs; Cerebr's integrate-and-fire neuron (#14) counts input spikes in two latches and fires on every third.

### 6. Training

The Train view searches for the network that fits the user's examples. It first runs an exact search for a single neuron with weights in {-1, 0, +1}; if none exists, that is a proof, and the trainer adds a hidden layer of neurons that each fire on some positive examples and no negative ones, joined by an OR. It prefers the model with the widest margin, reports held-out accuracy, compiles the result to NAND and checks the netlist against the model on every possible input (for example all 2^9 = 512 inputs of a 3×3 grid) before it can be taped out.

## Cerebr Agent: a neuron that acts onchain

CerebrAgent is an autonomous onchain agent whose decision policy is a taped-out circuit: **#8, the 19-NAND Go/No-Go Neuron**, `y = [e0 + e1 + e2 - i0 - i1 ≥ 2]`. Every 10 minutes it observes the chain, asks the neuron, and records a verdict that anyone can replay. Its signal answers one question in public: is this a good moment for onchain activity?

### The five input pins

| Pin | Name | Weight | Fires when |
|---|---|---|---|
| e0 | CALM | +1 | the basefee is at or below 0.05 gwei |
| e1 | ACTIVE | +1 | the UTC hour is in [13, 21) |
| e2 | RESTED | +1 | the last Go was at least 43,200 blocks (~12 h) ago, or never |
| i0 | SPIKE | -1 | the basefee is above 1.5 × its moving average (EMA, α = 1/8) |
| i1 | REFRACTORY | -1 | the last Go was less than 3,600 blocks (~1 h) ago |

The contract derives all five pins itself from chain state. Nobody can feed it inputs, so nobody can steer its verdict.

### How the VPS connects to the smart contract

```mermaid
sequenceDiagram
    autonumber
    participant K as Keeper daemon<br/>(Docker on our VPS)
    participant RPC as X Layer RPC<br/>(rpc.xlayer.tech)
    participant A as CerebrAgent<br/>0x3d73…3340
    participant C as Cerebr circuits<br/>0xB04E…93FF
    participant UI as Cerebr app (Agent tab)

    loop every 10 minutes
        K->>RPC: observeAt(latest basefee), balance, nonce
        RPC-->>K: five pins, preview verdict, canAct
        K->>RPC: simulate act(), then send signed act() tx (gas only)
        RPC->>A: act()
        A->>A: derive pins from basefee, EMA, UTC hour, last Go
        A->>C: STATICCALL eval(8, inputByte), gas-capped
        C-->>A: output bit (1 = Go, 0 = No-Go)
        A->>A: record Decision in 64-entry ring buffer
        A-->>RPC: events Decision + InferenceReceipt
        K->>K: re-check the receipt offline, log "verified": true
    end
    UI->>RPC: observeAt(), decisions(), stats() (read-only)
    UI->>C: eval(8, recorded input) per row (Replay)
```

The keeper and the app never talk to each other. The VPS only **writes** to the contract (one `act()` transaction per cycle, signed by a hot wallet that holds gas money). The app only **reads** from the contract through the public RPC. The chain is the single source of truth, so the Agent tab shows exactly what the contract recorded, and any visitor can re-run each decision.

### Trust model

- **Permissionless.** `act()` can be called by anyone; our keeper is a convenience, not a trusted party. It cannot choose the inputs or the verdict, only when the next decision happens, and the contract rate-limits that to one per 300 blocks (~5 minutes).
- **No funds, no admin.** The contract holds nothing, is not payable and has no owner. Configuration is immutable and checked at construction, including a smoke test of circuit #8 on all 32 inputs.
- **It cannot be bricked.** Inference is a gas-capped `STATICCALL` with strict decoding (exact return size, zero padding, an output of 0 or 1). Any failure is recorded as Abstain with a reason; the agent keeps running.
- **Replayable.** Every record stores its input byte and output, so `circuits.eval(8, input)` must return the recorded output, and `replay(seq)` re-derives it inside the contract. The app does both per row.
- **Brain wallet ready.** The agent knows circuit #8's native TapeOut account; a decision sent through that account is flagged `viaBrainWallet`, so the neuron can act through its own wallet once it is opened.

### The keeper service

[`agent/`](agent) is a Node 26 TypeScript daemon (viem only) that imports the same SDK code as the app.

- One transaction in flight, persisted state, same-nonce fee bumps for stuck transactions, retries with backoff.
- Guards: `NETWORK` must be explicit, mainnet requires chain id 196 and a non-dev node, it refuses to start below a minimum balance, and fee caps skip a cycle if gas spikes.
- The private key is removed from the environment after loading and redacted in every log line.
- Dry-run mode observes and simulates without sending; we ran it first on mainnet before going live.
- Read-only `/health` and `/status` endpoints for monitoring.

It runs on our VPS as its own Docker container, isolated from the other services on that machine: its own network and volume, a read-only file system, all Linux capabilities dropped, no new privileges, 256 MB of memory, half a CPU core, and a status port bound to the VPS loopback only. Docker restarts it if it stops; log files are rotated.

### Measured cost

| Action | Gas | OKB at 0.02 gwei |
|---|---|---|
| Deploy | 3,670,007 | 0.0000734 |
| `act()`, first decision | 179,741 | 0.0000036 |
| `act()`, steady state | ~128,000-160,000 | ~0.0000026-0.0000032 |
| Per day at 10-minute cycles | | ~0.00037 |

The keeper's 0.02 OKB lasts about 51 days. Everything else, from the input mapping to verification commands, is in [AGENT.md](AGENT.md) and [agent/README.md](agent/README.md).

## NeuralArena: play a neural network

NeuralArena ([`0xD984…62BD`](https://www.okx.com/web3/explorer/xlayer/address/0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD)) is tic-tac-toe against circuit **#16**, a 7-layer network of 362 threshold neurons compiled to **590 NAND gates** (18 inputs: one bit per cell for each player; 9 one-hot outputs: the bot's move).

- The policy (win, block, safe threat, centre, corner, edge) was checked against an independently written reference on **all 19,683 boards**. Walking the full game tree with the human moving first gives 457 games: **0 human wins**, 346 bot wins and 111 draws.
- Each `play(gameId, cell)` applies the human move, encodes the board as 18 bits and calls `eval()` on #16 as a gas-capped `STATICCALL`. The arena checks the answer (exactly one bit, on an empty cell); if a circuit ever misbehaved it would fall back to a fixed order and log it, so a game can never get stuck.
- Every move emits an `InferenceReceipt` with the exact input and output, so anyone can replay it with `eval()`.
- A move costs about 1.42M gas (~0.0000284 OKB). `play()` needs a gas limit of about 3.1M so it can hand the network its full inference budget; the app sets it from `eth_estimateGas`.

Details, tests and the mainnet record: [ARENA.md](ARENA.md).

## The circuit catalog

Every circuit we taped out (#1-#16) is compiled by the SDK, checked against its reference model on every possible input, taped out on mainnet, and checked again onchain. #17 comes from an outside builder; its onchain truth table matches its label on all 8 inputs.

| Id | Circuit (onchain name) | I/O | Elements | Flat gates | Tape-out tx |
|---|---|---|---|---|---|
| #1 | AND Neuron | 2 → 1 | 2 NAND | 2 | [0xeb5e…8254](https://www.okx.com/web3/explorer/xlayer/tx/0xeb5e9cedb905ad98209f04a40b2a93e7caaadce88f031b2bcb07f21d78d18254) |
| #2 | OR Neuron | 2 → 1 | 3 NAND | 3 | [0x9dbc…0895](https://www.okx.com/web3/explorer/xlayer/tx/0x9dbcfd1e5b9a00083bd1058a83108778cb5f242a19e60f425bd782d8d7770895) |
| #3 | Inhibitory Neuron (NAND) | 2 → 1 | 1 NAND | 1 | [0xab5b…8a81](https://www.okx.com/web3/explorer/xlayer/tx/0xab5badaeb079e3274b02a1642f4f345e4879f6f17373af732e6449dcc2168a81) |
| #4 | The XOR Problem | 2 → 1 | 6 NAND | 6 | [0x4ace…30a8](https://www.okx.com/web3/explorer/xlayer/tx/0x4ace108c8ecb85f8ea47d6a13cc9e96c7e3013a4618ed086401cbce6519930a8) |
| #5 | The XOR Problem (REF-composed) | 2 → 1 | 3 REF | 6 | [0xc3e1…b66e](https://www.okx.com/web3/explorer/xlayer/tx/0xc3e10087944a57070a3f4acf618992085d06d6af5e381b4675d9fd482976b66e) |
| #6 | Majority-3 | 3 → 1 | 6 NAND | 6 | [0x2418…15ca](https://www.okx.com/web3/explorer/xlayer/tx/0x2418f266c2f0ba0b728813c8cf07999ec0fb41efdb81d42b7d1f2b941d3315ca) |
| #7 | Majority-5 | 5 → 1 | 24 NAND | 24 | [0xb25b…5558](https://www.okx.com/web3/explorer/xlayer/tx/0xb25b7f1822c3aa229ec7931ba8728cdb656e8b56f11d430913f87ae095c95558) |
| #8 | Go/No-Go Neuron (CerebrAgent's brain) | 5 → 1 | 19 NAND | 19 | [0xc58e…fd3d](https://www.okx.com/web3/explorer/xlayer/tx/0xc58e60186673067a51e6606901a65195267599730f716180b95ba4ef95d3fd3d) |
| #9 | Line Cell | 3 → 1 | 4 NAND | 4 | [0xdcdf…3819](https://www.okx.com/web3/explorer/xlayer/tx/0xdcdf8f9a4bbb13b57b30f3a8f437499f68e8d0b9fd2e9f41d955043fb9233819) |
| #10 | Any-of-3 Neuron | 3 → 1 | 6 NAND | 6 | [0x57a1…b37a](https://www.okx.com/web3/explorer/xlayer/tx/0x57a1e3547687a8ff7ef97cb01b9366768b295f7c73a1120c4f4461b44e7cb37a) |
| #11 | Line Detector | 9 → 3 | 37 NAND | 37 | [0x69a2…dce5](https://www.okx.com/web3/explorer/xlayer/tx/0x69a23927d56107894ba2b62a4c73829d5770c1db4194d8105a2ed8bb6319dce5) |
| #12 | Line Detector (REF-composed) | 9 → 3 | 11 REF | 47 | [0x65fa…48ea](https://www.okx.com/web3/explorer/xlayer/tx/0x65fa37ad39f3d62ff4088ef352904ec9ee8520ec7ada0326652f13cccc2648ea) |
| #13 | 2-bit Adder | 4 → 3 | 14 NAND | 14 | [0xdbbe…f3f3](https://www.okx.com/web3/explorer/xlayer/tx/0xdbbec9cd6b0909f3e505e3927f6f9e8e3f60e63039fd2aaae9ac01a141dbf3f3) |
| #14 | Integrate-and-Fire Neuron | 2 → 1 | 17 NAND + 2 LATCH | 19 | [0x91e5…7016](https://www.okx.com/web3/explorer/xlayer/tx/0x91e5a6585576e608318a33d7d616b0e6fe769bce3aa3510b9e08782ca11d7016) |
| #15 | Vote-with-veto neuron (y = [x0 + x1 + x2 - x3 ≥ 2]), taped out through the Studio in the real-wallet test | 4 → 1 | 16 NAND | 16 | [0x4133…1c15](https://www.okx.com/web3/explorer/xlayer/tx/0x413387037233847f2d2dd24c2bfa0733a5300d93e4e4f195d3ac9bd4ca1f1c15) |
| #16 | Neural Arena Bot (7-layer tic-tac-toe network) | 18 → 9 | 590 NAND | 590 | [0x0867…6f78](https://www.okx.com/web3/explorer/xlayer/tx/0x0867ed331fa75965a70facd01b0a0f0f456c9c0be33b4e0f5787f5eec70b6f78) |
| #17 | Threshold Neuron (y = [ +x0 −x1 +x2 ≥ 0 ]), taped out by a wallet outside the Cerebr team with Genesis Drop NAND | 3 → 1 | 5 NAND | 5 | [0xe4ab…c18b](https://www.okx.com/web3/explorer/xlayer/tx/0xe4abca3220b0410ed0d01b5712b08dab9a842a855f78fcff308b849faca5c18b) |

#1-#14 were taped out by the launch runbook; #15 through the live app's Circuit Studio during the real-wallet test; #16 is the NeuralArena bot. #1-#16 are owned by the deployment wallet. #17 was taped out on 2026-10-08 by [`0xd4a8…aa9d`](https://www.okx.com/web3/explorer/xlayer/address/0xd4a80cdda4d12896ea3af9d210477c014758aa9d), a wallet outside the Cerebr team that had claimed a Genesis Drop kit, and is owned by it: the first circuit on Cerebr from an outside builder (checked onchain). All 17 are named onchain in CerebrScope, #17 by its owner. Gate costs are exact: a circuit burns exactly its NAND and LATCH count in transistors, and `REF`s burn nothing.

## Architecture

```mermaid
flowchart LR
    subgraph TO ["TapeOut on X Layer (chain 196)"]
      F["Factory<br/>createCPU()"]
      OP["Opener<br/>open() · accountOf()"]
      DR["Drops (TapeOut bytecode,<br/>deployed by Cerebr)<br/>Genesis Drop #1"]
      MK["Circuit market<br/>list · buy"]
    end
    subgraph CPU ["Cerebr processor"]
      T["Transistors (ERC-1155)<br/>NAND = 0 · LATCH = 1"]
      C["Circuits (ERC-721)<br/>tapeout() · eval() · step()"]
    end
    F -- "deploys" --> T & C
    C -- "burns 1 per gate" --> T
    C -. "REF (free reuse)" .-> C
    OP -- "brain wallet per circuit" --> ACC["Native account"]
    DR -- "16 NAND per claim" --> T
    MK -- "trades" --> C

    subgraph OURS ["Cerebr contracts (verified, no admin, no funds)"]
      S["CerebrScope<br/>die shots · metadata · names"]
      AR["NeuralArena<br/>play() → eval(#16)"]
      AG["CerebrAgent<br/>act() → eval(#8)"]
    end
    S -- "reads" --> C & T & OP
    AR -- "STATICCALL eval" --> C
    AG -- "STATICCALL eval" --> C

    subgraph OFF ["Off-chain"]
      SDK["sdk/ (@cerebr/sdk)<br/>compiler · simulator · trainer · TapeOut client"]
      APP["app/ landing + dApp<br/>(cerebr.xyz, Docker on our VPS)"]
      KEEP["agent/ keeper<br/>(Docker on VPS)"]
    end
    APP --> SDK
    KEEP --> SDK
    APP -- "reads, user-signed writes" --> C & T & S & AR & AG & DR & MK
    KEEP -- "act() every 10 min" --> AG
```

| Component | What it does |
|---|---|
| [`sdk/src/neuro`](sdk/src/neuro) | The neural compiler: netlist builder, NAND-optimal gate library, neuron constructions, the trainer, the Arena and Agent models, the catalog and a simulator that matches TapeOut's own client byte for byte. |
| [`sdk/src/tapeout`](sdk/src/tapeout) | A typed viem client for the factory, transistors, circuits, opener, accounts, drops and market: fees, quotes, reads and writes. |
| [`src/scope/CerebrScope.sol`](src/scope/CerebrScope.sol) | A lens over any TapeOut processor: batch views, gate mix parsed from netlist bytes, onchain SVG die shots and ERC-721 metadata, small truth tables, and a label registry only a circuit's owner can write. |
| [`src/arena/NeuralArena.sol`](src/arena/NeuralArena.sol) | Tic-tac-toe against circuit #16 with gas-capped onchain inference, fallback moves and inference receipts. |
| [`src/agent/CerebrAgent.sol`](src/agent/CerebrAgent.sol) | The autonomous agent: input derivation, gas-capped `eval()` of #8, ring buffer of decisions, replay. |
| [`agent/`](agent) | The keeper daemon with Docker, docker-compose and a hardened systemd unit. |
| [`sdk/scripts`](sdk/scripts) | The resumable, idempotent launch runbook, catalog labelling, fork rehearsals for the drop and market, and the arena netlist builder. |
| [`app/`](app) | The landing page (`/`) and the dApp (`/app`): Vite, React 19, wagmi and viem, using the SDK from source. |
| [`deploy/`](deploy) | Self-hosting for [cerebr.xyz](https://cerebr.xyz): a two-stage image (build, then nginx with a strict CSP), a loopback-only compose service and the host nginx site with Let's Encrypt HTTPS. |

## Asset issuance

Cerebr has no token of its own. **The asset is the Cerebr processor's transistor.**

| Term | Value |
|---|---|
| Supply cap | **1,000,000** transistors (NAND and LATCH share it) |
| Unit price | **0.00001 OKB** per transistor, paid to the processor's creator |
| TapeOut fees | 0.00066 OKB per mint call, 0.0013 OKB per tape-out, 0.08 OKB to open a brain wallet (read live by the app; TapeOut can change them) |
| Fixed at | `createCPU`, recorded in the `CPUCreated` event; Cerebr cannot change them |

Why these terms: a neural circuit uses many gates, so cheap gates keep a community neuron at a fraction of a cent in transistors (a 150-gate network is about 0.0015 OKB plus fees), while a 1,000,000 cap leaves room for thousands of circuits. Burns never free room under the cap, so transistors only get scarcer with use, and `REF` makes reusing a taped-out neuron free.

**Genesis Drop.** Drop #1 was funded with 400 NAND on an ownerless instance of TapeOut's drops contract, deployed by Cerebr from TapeOut's published bytecode: 16 per address, one claim each, enough for a first neuron. It moves transistors to new builders through a capped, transparent onchain drop instead of trades. At time of writing (block 72,721,877) it has **6 claims and 304 NAND remaining** (19 kits left). The first two are Cerebr team wallets testing the claim flow on mainnet, disclosed here: the first, [`0xcd0a…3c02`](https://www.okx.com/web3/explorer/xlayer/address/0xcd0a2370f2dc12c1802707b7d9ab3fec891e3c02), testing the claim flow on mainnet in [0x4d18…2db6](https://www.okx.com/web3/explorer/xlayer/tx/0x4d186077dfab5eb3f5c25e0876d549ef9367ac1ac385105939928cde91ec2db6) (block 72,527,608), and a teammate's wallet, [`0xebb9…c426`](https://www.okx.com/web3/explorer/xlayer/address/0xebb92c8f27368222e4b722fb386dbc6fe80cc426), in [0x55e0…8a7a](https://www.okx.com/web3/explorer/xlayer/tx/0x55e03413c3dd05cbeff2b17aa0104acbd9030f531fe70e0544ec6e36078d8a7a) (block 72,662,515). The other four came from wallets outside the Cerebr team (no transfers from any team wallet to them; each paid its own gas): [`0x7b86…d1d0`](https://www.okx.com/web3/explorer/xlayer/address/0x7b864fb3aa6ddae51c0a5242f4fc50cf7866d1d0) in [0xf11d…72a6](https://www.okx.com/web3/explorer/xlayer/tx/0xf11d057d6cdf5404ed46e47df7b1795045d647b6cf3c8993f32f4d0b47af72a6) (block 72,718,074, 2026-10-08 19:18 UTC), [`0x78b7…1843`](https://www.okx.com/web3/explorer/xlayer/address/0x78b7f45415c7faaf7fc4741478379b34acc81843) in [0xc1ba…c748](https://www.okx.com/web3/explorer/xlayer/tx/0xc1ba322023954c886e62ea9caa4877068d5c9378ca82f9d08434b01b3c70c748) (block 72,718,666, 19:28 UTC), [`0x58b8…7b5c`](https://www.okx.com/web3/explorer/xlayer/address/0x58b821c4d9c603f1cf818a6aa8c0ec9685757b5c) in [0xa6ae…1e89](https://www.okx.com/web3/explorer/xlayer/tx/0xa6ae49e21813e63661285b4a7e67650381c321e437b7f51cd6ae41c53f681e89) (block 72,720,169, 19:53 UTC) and [`0xd4a8…aa9d`](https://www.okx.com/web3/explorer/xlayer/address/0xd4a80cdda4d12896ea3af9d210477c014758aa9d), an ERC-4337 smart account claiming through the EntryPoint, in [0x69cf…e95b](https://www.okx.com/web3/explorer/xlayer/tx/0x69cf08ff84517f12bd88eed8012592d11dc4d1988f949c5720d8ef2a5bfae95b) (block 72,720,552, 19:59 UTC). A minute later that account taped out circuit #17 "Threshold Neuron" with 5 of its 16 NAND in [0xe4ab…c18b](https://www.okx.com/web3/explorer/xlayer/tx/0xe4abca3220b0410ed0d01b5712b08dab9a842a855f78fcff308b849faca5c18b) (block 72,720,601, 20:00 UTC), the first circuit on Cerebr taped out by a wallet outside the team. The other 19 claims are open to the public.

**Disclosed creator activity** (no trades; the creator's only transfer is the 400-NAND Genesis Drop deposit; every mint a primary mint at the public price):

- Launch: 1,139 NAND + 102 LATCH minted; 141 burned into the 14 catalog circuits; the unit price came back to the creator through `withdraw()`.
- 2026-10-06 real-wallet test of the live app: 10 NAND minted and 16 burned into circuit #15, later renamed "Vote-with-veto neuron" onchain ([0x2778…099a](https://www.okx.com/web3/explorer/xlayer/tx/0x277868e6de15edc615d8dd963074018fb559470e15d27daac193089f17f8099a)).
- 2026-10-06: 590 NAND burned into circuit #16 (the NeuralArena bot); the drops contract deployed ([0xd0f4…8e02](https://www.okx.com/web3/explorer/xlayer/tx/0xd0f4367fc525a3500658953c334adafbe490b16040e71cdbab6f8ad3bfcb8e02)) and 400 NAND deposited into the Genesis Drop ([0x2d7c…8f20](https://www.okx.com/web3/explorer/xlayer/tx/0x2d7c052914b7e7a441b721ed025ce7e9bf832fb9804b85b885e6160ab1598f20)).
- The deployment wallet holds the rest: **4 NAND and 100 LATCH** at time of writing (752 burned in total: 747 by the creator and 5 by the outside builder of #17; 400 deposited in the drop).

No self-trading and no wash trading: Cerebr's wallets never buy on the marketplace, and the app enforces it. Full design, alternatives and the cost of every circuit: [ISSUANCE.md](ISSUANCE.md).

## Design and user experience

- **A chip datasheet as a design system.** Geist, Geist Mono and Instrument Serif, a lime accent on near-black or paper, section rules and spec tables. Custom line icons for each app view (a die, a NAND gate, a pixel grid, a signal pulse, a game board, stacked dies, a neuron), drawn in the same vocabulary.
- **Live, never mocked.** Every number on the landing page and in the app comes from X Layer at runtime: issuance terms, fees, circuit counts, gate costs, the XOR truth table, the spiking-neuron timing diagram, Arena stats and the agent's decisions.
- **Two languages, end to end.** English and 简体中文, with typed dictionaries per feature and a check (`npm run i18n:check`) that fails the build on any untranslated string.
- **Two themes.** Dark and light, switched instantly with no flash, including theme-specific brand marks.
- **Wallets for desktop and mobile.** OKX Wallet first, any EIP-6963 wallet detected, and on a phone without an injected wallet, deep links that open Cerebr inside the OKX Wallet or MetaMask app. The app adds X Layer to a wallet that does not know it yet.
- **Safe writes.** Every transaction is simulated first, fees are read fresh before each quote, double clicks cannot send twice, errors from TapeOut contracts are translated into plain language, and a seed-phrase warning sits in the wallet picker.
- **Motion with purpose.** Scroll-driven reveals on the landing page, a live schematic of the processor, and a gate-level animation of inference; all of it respects reduced-motion settings.
- **Responsive.** Checked at 1440, 390 and 360 px with no horizontal scroll.

## Verification and security

| Check | Result |
|---|---|
| SDK tests (compiler, simulator, trainer, arena, agent, TapeOut client, launch guards) | 90 / 90 pass (`cd sdk && npm test`) |
| Foundry tests (CerebrScope, NeuralArena, CerebrAgent) | 43 unit and fuzz tests pass; fork suites against the real TapeOut contracts run with a fork RPC |
| Simulator vs TapeOut | byte-identical to TapeOut's own client; 160 random netlists taped out on a fork, 1,920 `eval`/`step` comparisons, 0 mismatches ([AUDIT.md](AUDIT.md)) |
| Neuron compiler | 331,370 exhaustive cases against the reference model, 0 mismatches |
| Arena bot | all 19,683 boards against an independent reference; full game tree: 0 human wins |
| Agent | constructor smoke test on all 32 inputs; fork e2e of the keeper; every live decision re-verified offline and in the app |
| Mainnet | every catalog netlist byte-identical to a fresh compile; onchain input cases match the simulator; #14 checked with `step()` |
| Contract source | CerebrScope, NeuralArena and CerebrAgent verified on Sourcify (exact match) |
| dApp | every feature run end to end on a mainnet fork as a fresh user (claim, tape-out, train, arena games, list and buy), plus a real-wallet test on mainnet |

Security properties of our contracts:

- No admin, no owner, no upgradeability, no payable functions, no custody of user funds.
- Inference into other contracts is always a gas-capped `STATICCALL` with strict return decoding; a failing or malicious circuit cannot block a game or the agent.
- Rate limits and immutable configuration on CerebrAgent; deterministic fallbacks on NeuralArena.
- Keys are never in the repo, never printed, and the keeper's hot wallet holds only gas money.

Internal review rounds are recorded in [AUDIT.md](AUDIT.md) with every finding and its resolution. This is an internal review, not a professional third-party audit.

## Build log

| Date | Milestone |
|---|---|
| 2026-10-04 | TapeOut integration verified on a mainnet fork and written up as [TAPEOUT.md](TAPEOUT.md); neural compiler, simulator and SDK; first integration review |
| 2026-10-05 | **Mainnet launch**: `createCPU`, the 14-circuit catalog taped out and verified onchain, a brain wallet opened, CerebrScope deployed and verified; full audit round |
| 2026-10-06 | Onchain names for the catalog; real-wallet test through the live app (#15); the dApp and landing page redesigned as a chip datasheet; English and 简体中文; dark and light themes; mobile wallet deep links |
| 2026-10-06 | **NeuralArena**: bot circuit #16 taped out, arena deployed and verified; **Genesis Drop** of 400 NAND; Train, Arena, marketplace and gate animation added to the app, each tested end to end on a fork |
| 2026-10-06 | **CerebrAgent** deployed and verified; keeper installed on our VPS in dry-run, then live; first autonomous decision; Agent tab with live replay |
| 2026-10-08 | **First outside adoption**: four Genesis Drop claims from wallets outside the Cerebr team, and the first outside tape-out, circuit #17 "Threshold Neuron", within about an hour |

## Quickstart

Requirements: [Foundry](https://book.getfoundry.sh), Node 26 (Node 23.6+ runs the TypeScript sources natively).

```bash
git clone --recurse-submodules https://github.com/NetLayerLabs/Cerebr.git
cd Cerebr

# SDK: compiler, simulator, trainer + TapeOut client
cd sdk && npm install && npm test && cd ..

# Contracts: CerebrScope, NeuralArena, CerebrAgent (fork suites are skipped without a fork RPC)
forge build && forge test

# The app (landing at /, dApp at /app), against X Layer mainnet
cd app && npm install && npm run dev
```

Rehearse on a local copy of X Layer mainnet, with nothing broadcast:

```bash
anvil --fork-url https://rpc.xlayer.tech --chain-id 196 --auto-impersonate --port 8545 &
SCOPE_FORK_RPC=http://127.0.0.1:8545 forge test           # CerebrScope against the real TapeOut contracts
cd sdk
FORK_RPC=http://127.0.0.1:8545 node scripts/fork-smoke.ts  # every TapeOut fact the project relies on
node scripts/launch.ts --dry-run                           # the launch plan and its exact OKB cost
```

Verify the agent yourself, from any machine:

```bash
RPC=https://rpc.xlayer.tech
AGENT=0x3d736c6419dCa667a351907578b68717Cd6e3340
cast call $AGENT "stats()" --rpc-url $RPC                                   # decisions, Go, No-Go, Abstain
cast call $AGENT "replay(uint256)(uint8,bool)" 1 --rpc-url $RPC             # re-run decision #1 onchain
cast call 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF "eval(uint256,bytes)(bytes)" 8 0x07 --rpc-url $RPC   # 0x01 = Go
```

Running the keeper on your own server is documented step by step in [agent/README.md](agent/README.md); going live with a processor is in [LAUNCH.md](LAUNCH.md).

## Using the SDK

```ts
import { createPublicClient, http } from 'viem'
import { getCircuit, encodeHex, neuron, tapeout } from '@cerebr/sdk'

const CEREBR = '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF'
const client = createPublicClient({ chain: tapeout.xLayer, transport: http('https://rpc.xlayer.tech') })

// Run the REF-composed XOR network (#5) onchain: x0 = 1, x1 = 0
const [y] = await tapeout.evalCircuit(client, { circuits: CEREBR, id: 5n, inputs: [1, 0] }) // → 1

// Compile your own threshold neuron and inspect its cost
const nl = getCircuit('xor-net').build({ mode: 'direct' })
console.log(nl.counts) // { nand: 6, latch: 0, ref: 0, ... }
console.log(encodeHex(nl))

// Read the processor's live state and fees
const cpu = await tapeout.readCpu(client, CEREBR)
const fees = await tapeout.readFees(client, { circuits: CEREBR })
```

The exact function signatures are in [`sdk/src/tapeout/client.ts`](sdk/src/tapeout/client.ts) and [`sdk/src/neuro/index.ts`](sdk/src/neuro/index.ts); every TapeOut behaviour they rely on is documented in [TAPEOUT.md](TAPEOUT.md).

## Repository layout

```
sdk/src/neuro/       neural compiler, simulator, trainer, arena and agent models, catalog
sdk/src/tapeout/     TapeOut client: addresses, ABIs, encoding and quotes, drops, market, reads and writes
sdk/scripts/         launch runbook, catalog labels, fork rehearsals (smoke, drop, market), arena netlist
sdk/test/            SDK tests
src/scope/           CerebrScope (lens, die-shot SVG, metadata, labels)
src/arena/           NeuralArena (tic-tac-toe against circuit #16)
src/agent/           CerebrAgent (autonomous agent whose policy is circuit #8)
script/              DeployScope.s.sol, DeployArena.s.sol, DeployAgent.s.sol
test/                scope/, arena/, agent/: unit, fuzz and fork tests
agent/               CerebrAgent keeper daemon (Docker, docker-compose, systemd)
launch/              config.json (identity and issuance terms), out/ and state (mainnet launch records)
app/                 landing page and dApp (Vite, React, wagmi, viem)
deploy/              self-hosting for cerebr.xyz (Dockerfile, nginx, compose, install.sh)
services/            Accelerate: HTTP API (signal feed, x402), Telegram bot, DeWEB / TapeSend adapter
src/oracle/ src/bounty/ src/subs/ src/launcher/ src/guard/ src/royalty/   Accelerate contracts
media/               screenshots used in this README
```

## Documentation

| Document | Contents |
|---|---|
| [ACCELERATE.md](ACCELERATE.md) | X Layer TapeOut Accelerate: every new feature, contract interfaces, security notes, local fork guide and per-feature checklist |
| [ECOSYSTEM.md](ECOSYSTEM.md) | How Cerebr uses DeWEB, TapeKit, TapeSend, TapeAPI, TapeCode and FabX, with what is verified and what is not |
| [scripts/accelerate-mainnet.md](scripts/accelerate-mainnet.md) | The owner's mainnet deploy runbook for the Accelerate contracts and extras |
| [SUBMISSION.md](SUBMISSION.md) | The October hackathon submission and demo script |
| [TAPEOUT.md](TAPEOUT.md) | The TapeOut integration spec as verified on a mainnet fork: addresses, fees, netlist format, REF rules, drops, market, costs and error strings |
| [AGENT.md](AGENT.md) | CerebrAgent: design, input mapping, safety, costs, verification and its mainnet record |
| [agent/README.md](agent/README.md) | Running the keeper on a VPS: Docker or systemd, dry run, monitoring, stopping |
| [ARENA.md](ARENA.md) | NeuralArena: the 590-NAND bot circuit #16, its checks and its mainnet record |
| [ISSUANCE.md](ISSUANCE.md) | Transistor issuance design, alternatives, the cost of each circuit, fee flows and the anti-wash-trading stance |
| [LAUNCH.md](LAUNCH.md) | The mainnet launch runbook, checklist and the full launch record |
| [AUDIT.md](AUDIT.md) | The internal security review and its findings |
| [app/README.md](app/README.md) | Running, building and deploying the app |

## Risks

TapeOut's X Layer contracts are in a test phase: they are upgradeable and unaudited, and their owner can change code and fees. Cerebr holds no user funds; mints, tape-outs, claims, trades and wallet openings are direct calls to TapeOut's contracts. CerebrScope, NeuralArena and CerebrAgent have no payable functions and no admin. Circuits run as view calls with gas limits, so onchain networks stay small, from tens to hundreds of gates. The agent's signal is a public demonstration of verifiable onchain inference, not trading advice. Nothing here is investment advice.

## License

[MIT](LICENSE) · Built by [NetLayer Labs](https://www.netlayerlabs.com/)
