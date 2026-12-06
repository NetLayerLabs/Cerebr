# Cerebr Accelerate

Accelerate adds a USDT economy, everyday tools and developer tooling on top of the live Cerebr processor. **The five Accelerate contracts are live on X Layer mainnet since 2026-12-06** (table below). Of the two Standout extras, RoyaltySplitterFactory is live too; ArenaBounty is not deployed yet. Everything in this document can also be run on a local anvil fork of X Layer: that fork contains every real TapeOut contract and every circuit, and nothing you do on it touches mainnet.

## Mainnet deployment (X Layer, chain 196)

Deployed 2026-12-06 from [`0x77365B43967851c7c0a9cC4120af9cA7A024a492`](https://www.okx.com/web3/explorer/xlayer/address/0x77365B43967851c7c0a9cC4120af9cA7A024a492), a fresh deployer that holds no powers over the contracts. All are verified on Sourcify (exact match), have no admin and no upgrade path. Treasury (oracle protocol share and payee of both plans): [`0xc742AdA2872a042dD36D2E706907b4036968960C`](https://www.okx.com/web3/explorer/xlayer/address/0xc742AdA2872a042dD36D2E706907b4036968960C).

| Contract | Address |
|---|---|
| CerebrOracle (protocol share 10%) | [`0x3b8D605C242329ABfd2b5155179a823B17fb1109`](https://www.okx.com/web3/explorer/xlayer/address/0x3b8D605C242329ABfd2b5155179a823B17fb1109) |
| ModelBounty | [`0x6725dC804cFdC5719984dB219D65236C69940B76`](https://www.okx.com/web3/explorer/xlayer/address/0x6725dC804cFdC5719984dB219D65236C69940B76) |
| CerebrSubscriptions (plan 0: signal feed, 5 USDT per 30 days; plan 1: hosted keeper, 10 USDT per 30 days) | [`0x0298006A7d900C677961276042167ab7208A368C`](https://www.okx.com/web3/explorer/xlayer/address/0x0298006A7d900C677961276042167ab7208A368C) |
| AgentLauncher | [`0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1`](https://www.okx.com/web3/explorer/xlayer/address/0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1) |
| GuardFactory | [`0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd`](https://www.okx.com/web3/explorer/xlayer/address/0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd) |
| Guard policy circuit #39 (3-input AND, 2 REFs on #1, no transistors) | tape-out [`0x9dd0e4f8…fd7f`](https://www.okx.com/web3/explorer/xlayer/tx/0x9dd0e4f8ede3919627a67b3ba50810252c8b754cb5b2515deb8d425ca313fd7f) |
| ArenaBounty (extras) | **Not deployed yet** (address: TBD) |
| RoyaltySplitterFactory (extras) | [`0x3E9240cF42aC096591e66572A3D65484a67d95C6`](https://www.okx.com/web3/explorer/xlayer/address/0x3E9240cF42aC096591e66572A3D65484a67d95C6) (Sourcify exact match) |

`app/src/config/contracts.ts` (`XLAYER_CONTRACTS`) holds these addresses; `arenaBounty` and `royaltyFactory` stay `undefined` until the extras are deployed.

Honest caveats, up front:

- **Partly deployed:** the five Accelerate contracts are live on mainnet (above). RoyaltySplitterFactory is live as well; ArenaBounty is not deployed yet, and the app shows a "Not deployed on this network yet" card wherever an address is missing.
- **TapeSend (TAP-10 / TAP-11) is not integrated.** We do not have the specs, so payments use a plain USDT `approve` plus pull flow.
- **DeWEB `tape://` hosting is not integrated** for the same reason. The widget is a static file served by the app.
- **The transistor cap is sealed.** All 1,000,000 NAND and LATCH are minted. A new circuit that burns NAND needs NAND bought from existing holders. A REF-only netlist burns no transistors, so it can still be taped out. The guard policy and the composer's presets are REF-only for this reason.
- **The risk scorer and spam neuron are not taped out.** They run as a local simulation of the exact netlist, labelled "Simulated locally", until someone tapes them out (26 and 32 NAND).
- **Not done:** email login, the paid USDT figure in the tape-out quote (no OKB price source), an onchain ONNX importer (we ship a BNN JSON format and a PyTorch exporter instead), and an end-to-end run of the Telegram bot with a real token.

## What was added

| Feature | Where | What it does |
|---|---|---|
| Pay-per-inference oracle | `src/oracle/CerebrOracle.sol`, `#models/<id>` | Creators set a USDT price per circuit. Callers deposit USDT credits and call `ask(circuitId, inputs, maxPrice)`. The creator earns 90%, the treasury 10% (set at deploy). Price increases take effect one hour later; `askView` is a free preview. |
| Model cards | `#models`, `#models/<id>` | Every circuit as a card: gates, pins, creator, price, calls, revenue, truth table, a free or paid Ask panel, recent calls. Sort and filter. |
| Creator dashboard | `#models/earnings` | Claimable USDT with a Claim button, calls and revenue per circuit, a bar chart over time, top callers. |
| Model bounties | `src/bounty/ModelBounty.sol`, `#models/bounties` | Post a USDT reward with test cases and a gate budget. A solver commits to a netlist hash before tape-out, tapes out, reveals; the contract runs `eval()` on every case. After a one-hour challenge window (an earlier commit can take over) anyone can finalize, which credits the reward; the winner claims it to any address. The poster cannot solve its own bounty. No judge. |
| Subscriptions | `src/subs/CerebrSubscriptions.sol`, `#tools/launch` | USDT plans per period: the paid signal feed (plan 0) and the hosted keeper (plan 1). |
| Paid signal feed and API | `services/api` | HTTP API: free `ask` and model cards, plus a paid `/v1/signal` feed and signed webhooks for active subscribers. |
| Agent launcher | `src/launcher/`, `#tools/launch` | Deploy your own `PolicyAgent` driven by any latch-free circuit, with your own keeper. |
| Wallet guardrail | `src/guard/`, `#tools/guard` | A wallet whose operator (an AI agent key) can only spend what a 3-input policy circuit approves: allowlisted recipient, per-transaction cap, rolling 24-hour cap, per token. Tokens without caps are blocked. Blocked spends are logged, not reverted. |
| Token risk scorer | `sdk/src/neuro/risk.ts`, `#tools/risk` | Six onchain features into a threshold neuron (safe when 4 or more hold). Features the chain cannot prove stay "unknown" and are never guessed. |
| Spam neuron | `sdk/src/neuro/moderation.ts`, `#tools/spam`, bot | Six text features into a neuron that answers spam or ok. |
| Telegram bot | `services/bot` | `/ask`, `/risk`, `/spam`, `/train`, `/help`, optional group moderation. |
| Embeddable widget | `app/public/embed/cerebr-widget.js` | One `<script>` tag that shows a circuit's live verdict on any website. |
| "Why this answer?" | Inference tab (`#playground/<id>`) | Which inputs were 1, which inputs decide the answer, which gates fired, with the existing gate animation. |
| Visual composer | `#tools/compose` | Wire existing circuits together with REF, simulate, and see the gate cost before tape-out. |
| Cost quote | Studio and Train | NAND, LATCH and REF counts, fee, gas and total in OKB before tape-out. |
| BNN import and CLI | `sdk/src/neuro/bnn.ts`, `sdk/src/cli/cerebr.ts`, `sdk/tools/export_bnn.py`, `#tools/dev` | Compile a binarized network (exported from PyTorch) to NAND; `cerebr compile / quote / ask / tapeout / bnn`. |

## Architecture

```
            Browser (app/, two new tabs: Models, Tools)
               |  viem / wagmi, addresses from useNet().contracts (VITE_*_196)
               v
  CerebrOracle  ModelBounty  CerebrSubscriptions  AgentLauncher -> PolicyAgent  GuardFactory -> GuardedWallet
        \            |                |                       |                         |
         +-----------+----- eval(id, inputs) / circuitInfo / ownerOf on the Cerebr circuits contract
                                       (0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF)
  services/api  (reads oracle, subscriptions, CerebrAgent; webhooks)   services/bot (Telegram)   embed widget (raw eth_call)
```

All new contracts: Solidity 0.8.28, no admin keys, no upgradeability, pull payments, SafeERC20 and ReentrancyGuard. Inputs and outputs are bit-packed bytes, pin 0 in the lowest bit. In every text interface (CLI, bot, API `?bits=`, widget `data-inputs`), bits are written pin 0 first: `11001` is the byte `0x13`.

### Contract interfaces

**CerebrOracle** `(circuits, usdt, treasury, protocolBps <= 2000)`
`setPrice(id, price)` (circuit owner only, 0 = free; a lower price applies at once, a higher one after `PRICE_DELAY` = 1 hour), `priceOf(id)` (the price an ask pays now), `pendingPriceOf(id) returns (price, effectiveAt)` (a scheduled increase, or 0, 0), `deposit(amount)`, `withdrawCredits(amount)`, `credits(user)`, `ask(id, inputs, maxPrice) returns (bytes)` (reverts `PriceAboveMax` when the price is above `maxPrice`), `askView(id, inputs)`, `earnings(who)`, `claim()`, `stats(id) returns (calls, revenue)`. Events `PriceSet`, `PriceIncreaseScheduled`, `Deposited`, `CreditsWithdrawn`, `Asked`, `Claimed`. An `ask` whose eval reverts (for example a circuit with latches) reverts and charges nothing. So an owner can never raise a price in front of a pending ask: the increase is delayed and the ask carries the most the caller agreed to pay.

**ModelBounty** `(circuits, usdt)`
`post(nIn, nOut, maxGates, inputs[], expected[], reward, deadline, spec)` (1 to 256 cases, reward escrowed, and `caseCount * (50,000 + maxGates * 2,500) <= 30,000,000` eval gas so every reveal fits in a block), `commit(id, keccak256(abi.encode(bountyId, keccak256(netlist), solver, salt)), refBound)` BEFORE tape-out (`refBound` = the highest circuit id the netlist REFs, which must exist at commit time; 0 for no REF), `reveal(id, circuitId, salt)` (at least one block after the commit; reads `netlist(circuitId)` and checks the commitment, ownership, pins, no latches, `gateCount <= maxGates`, that every REF targets this processor with an id `<= refBound`, and every case). The poster can neither commit nor reveal on its own bounty (`PosterCannotSolve`). A valid reveal makes the caller the provisional winner and opens a one-hour `CHALLENGE_WINDOW`; during it a valid reveal with an earlier commit block replaces the winner. `finalize(id)` (anyone, after the window) credits the reward to the winner's `claimable` balance. `refund(id)` (poster, after the deadline, if nobody revealed) credits the poster the same way. `claim(to)` withdraws everything credited to the caller to `to` (pull payment, so a winner address the token refuses to pay cannot lock the reward or block the bounty). Views `check(id, circuitId)` (dry run), `bounty(id)`, `challenge(id)`, `status(id)`, `netlistHashOf(circuitId)`, `caseAt(id, i)`, `claimable(account)`, `bountyCount()`. Bounty ids start at 0.

Why commit to the netlist, not the circuit id: a winning netlist is public from tape-out on. A thief who copies it or tapes out a REF-only wrapper of it can only commit after seeing it, so after the real solver, and loses the challenge. Committing early to a wrapper of a predicted circuit id fails the `refBound` rule. The fork test `test_fork_refWrapperTheft_realTapeout` runs this exact attack against the real processor.

**CerebrSubscriptions** `(usdt)`
`createPlan(payee, pricePerPeriod, period, name)`, `subscribe(planId, periods)`, `expiry(planId, user)`, `isActive(planId, user)`, `plan(planId)`, `planCount()`, `earnings(payee)`, `claim()`. Plan ids start at 0.

**AgentLauncher / PolicyAgent** `(circuits)`
`launch(policyCircuit, keeper, name) returns (agent)`; the agent's `act(inputs)` (owner or keeper) runs `eval` and records the decision; `decisions()`, `decisionAt(i)`, `setKeeper`.

**GuardFactory / GuardedWallet** `(circuits)`
`create(operator, policyCircuit, token, perTxCap, dailyCap)` (caps for the first token). The wallet's `spend(token, to, amount)` (operator only) builds 3 input bits (bit0 recipient allowlisted, bit1 amount <= the token's per-tx cap, bit2 `spent24h(token)` + amount <= the token's daily cap; the daily cap is a rolling window of 25 hourly UTC buckets: a spend counts for the hour it was made in and the 24 full hours after it, so it drops out between 24 and 25 hours later), calls the policy, transfers only if output bit0 is 1 and the token has caps, otherwise emits `Blocked` and returns false. The owner manages the allowlist, `setCaps(token, perTx, daily)` / `clearCaps(token)`, operator and policy, and withdraws. Views `caps(token)`, `spent24h(token)`, `windowResetsAt(token)`, `previewInputs(token, to, amount)`. It fails closed: a policy that reverts or misbehaves, or a token without caps, blocks the spend.

ABIs for all of these are exported from `sdk/src/accelerate/index.ts` (`@cerebr/sdk/accelerate`).

## Security notes (review fixes)

- **Oracle front-running:** `ask` takes `maxPrice` and price increases wait one hour, so an owner cannot raise the price in front of a pending ask.
- **Bounty theft:** solvers commit to `keccak256(netlist)` before tape-out, reveals open a one-hour challenge window, and REFs are bounded by `refBound`, so copying or wrapping a public winning circuit does not pay. Commit order and `refBound` are enough: an earlier commit that REFs an existing library circuit still wins, even after that circuit's owner revealed it (an older "no REF to a circuit already revealed" check let the library owner grief honest solvers and was removed).
- **Poster reserve:** a poster used to be able to commit a cheap valid answer (for example a circuit that only memorizes the listed cases) right after posting, wait for an honest reveal and take the reward back with the earlier commit. The posting address can no longer commit or reveal on its own bounty, and the post form compiles a case lookup circuit with the SDK (`bountyMemorizerGates`) and warns when it fits `maxGates` ("a circuit that just memorizes your cases fits; add more cases or lower max gates"). **Residual limit:** the contract cannot tell a general solution from a memorizer, and a poster can still commit from a second wallet (a sybil) and reclaim the reward the same way. The defence is economic: list enough cases and a tight `maxGates` that a memorizer does not fit, so whoever wins, poster or not, had to build a real solution. The SDK figure is an upper bound on the cheapest memorizer, not a proof that none fits. Future work: hidden holdout cases (committed as a hash at post time and revealed after the challenge window), which a memorizer cannot pass.
- **Blocklisted winner:** finalize and refund credit balances instead of transferring, and `claim(to)` pays any recipient, so a winner the token refuses to pay can neither lock the reward nor block the bounty.
- **Bounty gas:** `post` caps `caseCount * (50,000 + maxGates * 2,500)` at 30M gas and `reveal` rejects circuits over `maxGates`, so every bounty stays payable.
- **Guard cap:** caps are per token, and the daily cap is a rolling window of 25 hourly buckets. Guaranteed: the approved spends made at times inside any 24-hour span `[t - 24h, t]` (both ends included) add up to at most the daily cap, because each spend still counts for at least 24 hours. The price is that a spend can count for up to 25 hours. (With 24 buckets the cap could be spent twice within 23 hours and 1 second: at hh:59:59, then 23h00m01s later.)
- **Approvals:** the app reads the allowance first and approves only when it is short; for tokens other than X Layer USDT it resets to 0 first.
- **Signal API:** wallet sign-in with a single-use EIP-4361 nonce (5 minutes) and a 1-hour bearer token bound to the address; the subscription is checked onchain on every request. Nonces are stateless (an HMAC of the address, issue time and randomness with `AUTH_SECRET`), so a flood of nonce requests stores nothing and cannot deny sign-in; a nonce is remembered as used only after a valid signature, in a bounded set whose entries expire with the nonce (when it is full the oldest entry is dropped and every nonce issued at or before it is refused, so a replay never succeeds). Webhook secrets are shown once (409 on a duplicate, rotate to replace). The rate limit trusts `X-Forwarded-For` only from a loopback proxy with `TRUST_PROXY=1`, and webhook delivery connects only to the one address it checked (no private ranges, including IPv4-mapped `::ffff:0:0/96` and IPv4-translated `::ffff:0:0:0/96` addresses such as `::ffff:0:7f00:1`, https only, no redirects).
- **Bot:** `/train` text is capped at 1,024 characters and limited to 3 runs per user and 30 overall per minute.

## Standout extras

Eight additions on top of Accelerate. Of the two new contracts, RoyaltySplitterFactory is live on mainnet; ArenaBounty is **not deployed yet**: `arenaBounty` is `undefined` in `app/src/config/contracts.ts` (marked `TODO(mainnet deploy)`), and the pages that need it show "Not deployed on this network yet". Everything else is read-only or runs in the browser, so it works on mainnet today.

| Feature | Where | What it does |
|---|---|---|
| Proof of Decision (PoD) | `#tools/verify`, `sdk/src/pod/` (`@cerebr/sdk/pod`) | Paste any transaction hash (or open `?tx=0x…#tools/verify`). The page reads the receipt, decodes every Cerebr decision in it (CerebrOracle `Asked`, PolicyAgent `Acted`, CerebrAgent `Decision` + `InferenceReceipt`, NeuralArena `InferenceReceipt`, GuardedWallet `Spent` / `Blocked`), re-runs `eval()` at that block with a read-only `eth_call` and shows "Verified onchain" or a mismatch. A claim counts only when it comes from a known Cerebr contract: NeuralArena, CerebrAgent, CerebrOracle, a PolicyAgent listed in the AgentLauncher registry or a GuardedWallet listed in the GuardFactory registry. Anything else shows "Unverified source" with no share card. `eval()` always runs on the Cerebr processor, and a replay that reverts is "Not verifiable", never a match. A 1200x630 share card (PNG, SVG, post on X, copy link) carries the verify link. One-click examples: the latest agent decision, the other verdict, the latest arena bot move, the latest paid ask. |
| Beat the Bot bounty | `src/arena/ArenaBounty.sol`, `#arena/bounty` | A USDT pot for the first human win against the 590-gate arena bot (#16), counting only games started after the deploy. One winner takes the whole pot, paid to the game's recorded player. The team funds it from its wallet and discloses it; every contribution is a public `Funded` event. |
| Policy in plain words | `#tools/policy`, `sdk/src/neuro/policyWords.ts` | Type "allow spends up to 5 USDT a day, only to my allowlist" (English or Chinese templates, no LLM). Cerebr shows how it read the rule, which guard bits it checks, the circuit (REF-only: 1 or 2 REFs on #1 AND or #2 OR, 0 NAND), its truth table and cost, reuses a matching circuit already onchain or tapes out the REF-only one, and prefills the guarded wallet form. OR is used only when "or" joins two recognized checks; a negated list of caps means every cap applies. An OR that weakens the allowlist is flagged (`weakensAllowlist`, `policyWeakensAllowlist`), and the app requires a confirm before tape-out or wallet creation. |
| Brain scan | `#tools/brain` | The whole processor as one animated chip: blocks sized by gate count, REF links as flowing wires, blocks pulse when the agent, the arena or the oracle calls them (last 500 blocks, then polled every 15 s), and the agent's latest verdict in the core. "Replay recent", zoom, fullscreen, a details panel and a live feed with Verify links. Respects reduced motion. |
| Neuron royalty tree | `src/royalty/`, `#models/<id>` (Royalty tree panel) | A model's owner moves its circuit NFT into its own RoyaltySplitter. CerebrOracle then pays the creator share to the splitter, which shares `royaltyBps` (at most 50%) of everything it receives equally among the circuits the netlist REFs, credited to whoever owns each one at distribution time. The manager keeps the rest, sets the price through the splitter and can take the NFT back to any address with `withdrawCircuit(to)`. Royalties are voluntary: once the NFT is back, new earnings go to the owner again; only earnings already credited to the splitter stay shared. **CerebrOracle is unchanged.** Splitters can sit upstream of each other, so the tree pays further up. |
| x402 pay-per-inference | `services/src/api/x402.ts`, `GET /v1/x402/ask/:circuitId?bits=` | HTTP 402 with a standard x402 v2 `PaymentRequired` (body and `PAYMENT-REQUIRED` header) until paid, then the same JSON as `/v1/ask` plus a `payment` object. Schemes: `cerebr-txhash` (always offered, labelled non-standard and best-effort, EOA only: after the 402 the client transfers at least the price in X Layer USDT to `payTo` from an EOA, then sends `X-PAYMENT` as base64 JSON `{x402Version: 2, accepted: {scheme: "cerebr-txhash", network: "eip155:196"}, payload: {txHash, nonce, signature}}`, where `signature` is a `personal_sign` by the transfer's sender over `txhashPaymentMessage(txHash, nonce, path, bits)`; single use) and standard `exact` with EIP-3009 in USD₮0, offered only when the server has `RELAYER_KEY` (X Layer USDT 0x1E4a…D41d has no EIP-3009; USD₮0 0x779D…3736 does). No OKX facilitator on chain 196 was confirmed, so none is used. |
| Model duels | `#arena/duels`, `sdk/src/neuro/duel.ts` | Pick two tic-tac-toe circuits (18 inputs, 9 outputs, no latches) or a built-in local baseline. A duel is two games, one per colour; every onchain move is a free `eval()` read, replayable move by move. Elo leaderboard (K 24, start 1200) and round robin, saved in the browser. Today only #16 is arena-shaped onchain. |
| DeWEB build and TapeSend research | `app/vite.config.ts` (`npm run build:deweb`), `scripts/deweb-deploy.md`, `services/src/shared/tapesend.ts`, `ECOSYSTEM.md` | A self-contained build for TapeOut DeWEB hosting (`dist-deweb/`, no offchain assets) and the owner's publishing runbook. TapeSend messaging is not built: the X Layer hub's implementation is not one TAP-10 accepts. See `ECOSYSTEM.md`. |

### Contract interfaces (extras)

**ArenaBounty** `(arena, usdt, firstEligibleGameId, expiresAt)`
`firstEligibleGameId = 0` means `arena.gameCount() + 1`; a value at or below the current `gameCount` reverts `GameAlreadyStarted`. `fund(amount)` (anyone, until closed or expired), `claim(gameId)` (anyone; pays the **whole** USDT balance to `gameState(gameId).player`, never the caller, when the game id is at least `firstEligibleGameId`, its status is `HumanWon` (2), the pot is not empty, nobody has claimed and `block.timestamp < expiresAt`; then the contract is closed for good), `withdraw()` / `sweep(to)` (after `expiresAt`, if unclaimed: each funder takes back exactly its own `contributions(funder)`). Views `pot()`, `winner() returns (address, gameId)`, `closed()`, `canClaim(gameId)`, `firstEligibleGameId()`, `expiresAt()`, `contributions(a)`, `totalContributed()`, `paid()`, `arena()`, `usdt()`. Events `Funded`, `Claimed`, `Withdrawn`. Errors `IneligibleGame(gameId, first)`, `NotHumanWin(gameId, status)`, `EmptyPot`, `Closed`, `Expired`, `NotExpired`, `NothingToWithdraw`.

**RoyaltySplitterFactory** `(oracle)` reads `circuits` and `usdt` from the oracle. `create(circuitId, royaltyBps) returns (splitter)` (caller must own the circuit; it then transfers the NFT to the splitter with `safeTransferFrom`), `splitterOf(circuitId)` (the latest splitter), `isSplitter(a)`. Event `Created(splitter, circuitId, manager)`.

**RoyaltySplitter** (one per circuit, `manager` = the creator). At creation it parses `netlist(circuitId)` (TAPEOUT.md 4.1) and records every distinct REF target on the same processor as `upstream()` (at most 32; REFs to other processors and duplicates are ignored). `distribute()` (anyone) claims the oracle earnings and splits every USDT not yet credited: `each = amount * bps / 10000 / n` to the owner of each upstream circuit at that moment, the rest (rounding dust included) to the manager. `withdraw()` pays the caller; `release(account)` pays an account (how a downstream splitter pays an upstream splitter). Manager only: `setPrice(price)` (forwards to `oracle.setPrice`), `withdrawCircuit(to)` (the NFT back to any address the manager picks, with a plain `transferFrom`), `rescueCircuit(id)`. `onERC721Received` accepts only its own circuit. Views `owed(a)`, `pending()`, `preview(amount)`, `totalDistributed()`, `totalRoyalties()`.

ABIs: `arenaBountyAbi`, `royaltySplitterAbi`, `royaltySplitterFactoryAbi` in `@cerebr/sdk/accelerate`.

### Security notes (extras)

- **ArenaBounty has no owner.** Nobody, the team included, can move the pot except a valid claim (to the winning player) or a funder taking back its own contribution after expiry. USDT sent directly (without `fund`) has no funder and stays locked if nobody wins.
- **The bot is not expected to lose.** An exhaustive game-tree search (`sdk/test/arena.test.ts`) shows its policy never loses with either colour, and the bounty page says so in its rules. The bounty is a standing public challenge to find a flaw in the onchain circuit, not a game of chance. Disclose the funding from the team wallet when announcing it.
- **Claim rules:** only games started after the deploy count (`firstEligibleGameId`), so an old win (there is none today) cannot be replayed. A win that is not claimed before `expiresAt` cannot be claimed afterwards. If USDT refuses to pay a winner, the claim reverts and the bounty stays open.
- **Splitter custody:** while the splitter holds the circuit, only its manager can take it back or change the price. A buyer of a circuit must not move it into an old splitter it does not manage (the app never offers that: it offers "create your own splitter" instead). Earnings credited while the splitter owned the circuit can still be distributed after `withdrawCircuit(to)`. Royalties are voluntary: the manager can take the NFT back at any time, and only earnings already credited stay shared.
- **Royalty recipients** are read at distribution time (`ownerOf`), so selling an upstream circuit moves its future share to the buyer. A share whose owner cannot be read, or is the splitter itself, goes to the manager.
- **x402:** the request is validated before payment is asked for, and a payment is consumed only after `eval` succeeds. `cerebr-txhash` accepts each hash once (persisted in `X402_STORE`) and only for a successful USDT `Transfer` to `payTo` of at least the price, at most `X402_MAX_TX_AGE_SEC` old. The payment is bound to the transfer sender's signature and to a single-use HMAC nonce (valid 10 minutes, bound to the request path and bits), and the transfer must not be older than the nonce. Remaining limit: a payer could present its own unrelated transfer to `payTo` made after the nonce was issued, so use a dedicated `X402_PAY_TO`. `exact` verifies the EIP-712 signature (EOA only), recipient, amount, time window and onchain nonce locally before the relayer settles it; settlements are queued (`nonceManager`) and in-flight amounts are reserved. A malformed `X402_*` setting disables x402 with a warning. `RELAYER_KEY` is the only private key any service reads, only when set, and `main.ts` removes it from the environment after loading.
- **PoD** is read-only: receipt, `eth_call` of `eval()` at the claim's block (falling back to latest when the RPC has no history, and saying so). A claim counts only when it comes from a known Cerebr contract: NeuralArena, CerebrAgent, CerebrOracle, a PolicyAgent listed in the AgentLauncher registry or a GuardedWallet listed in the GuardFactory registry. Anything else shows "Unverified source" with no share card. `eval()` always runs on the Cerebr processor, and a replay that reverts is "Not verifiable", never a match. A PolicyAgent or GuardedWallet is trusted only through a registry lookup (`agentsOf(owner())` on the AgentLauncher, `walletsOf(owner())` on the GuardFactory). Their logs do not carry the circuit id, so `policyCircuit()` is read from the contract at that block, and only from a trusted emitter. The circuits address is never read from the log or the emitter. `GameOver` results are taken only from the real arena. SDK API: `resolveClaimCircuits` and `verifyTx` take a `PodTrust` as their new last parameter (`replayClaim` takes its `processor`), claims carry `trust` (`'trusted' | 'untrusted' | 'unchecked'`) and results carry `status` (`'verified' | 'mismatch' | 'unverifiable' | 'untrusted'`). A GuardedWallet `Spent` log carries no verdict; only "approved" (output bit0 = 1) is checked.

### How to test each extra

After `scripts/accelerate-local.sh` (which now also deploys the extras, funds the bounty with 50 fork USDT and writes `VITE_ARENA_BOUNTY_196` / `VITE_ROYALTY_FACTORY_196`):

- [ ] **PoD:** open `#tools/verify`, click an example (or paste `0x6bac2e05550e1903454a62307c7e6c80cd7a60f12544b0915dafe155000ff71d`, CerebrAgent decision #7559, No-Go). It shows "Verified onchain" for circuit #8. Download the PNG; Share on X opens a post with `https://cerebr.xyz/app/?tx=<hash>#tools/verify`. `#tools/verify?tx=0x…` and `#tools/verify/0x…` also work. A paid ask you make on the fork verifies as an Oracle claim only when `VITE_ORACLE_196` points at the fork's oracle. An event from any other contract (for example a look-alike emitting the same `InferenceReceipt`) shows "Unverified source" with no share card. On a fork, the first lookup of an old mainnet transaction can take up to a minute (anvil fetches state lazily); on mainnet it takes about a second.
- [ ] **Beat the Bot:** `#arena/bounty` shows a 50 USDT pot, "Games #N and later" and the deadline. Add 5 USDT with account 0 (approve then fund). Claim for an old game id reverts `IneligibleGame`; for a new game that is not a human win it reverts `NotHumanWin` (the Claim button explains why first). The win path is covered by the unit tests and by the fork test, which sets a game to `HumanWon` in storage.
- [ ] **Policy in plain words:** `#tools/policy`, try each example chip (English and Chinese). Each gives 1 REF and 0 NAND, the truth table matches, "Create a guarded wallet with this policy" prefills `#tools/guard`. "max 5 OKB" or gibberish shows a localized error with suggestions.
- [ ] **Brain scan:** `#tools/brain` shows every circuit and the REF wires; "Replay recent" pulses the recent calls; click a block for details.
- [ ] **Royalty tree:** on the fork, give circuit #5 (it REFs #1, #2 and #3) to account 2 by impersonating its owner, then on `#models/5` as account 2: "Enable royalties" at 10% (step 1, `create`), step 2 moves the NFT into the splitter, set the price through the splitter (1 USDT; fast-forward the fork one hour), ask once as account 0, press Distribute, then Withdraw as account 1 (owner of #1: 0.03 USDT) and as account 2 (manager: 0.81 USDT). "Take the circuit back" returns the NFT.
- [ ] **x402:** `cd services && RPC_URL=http://127.0.0.1:8545 X402_PAY_TO=<any address> npm run api`, then `curl -i 'http://127.0.0.1:8790/v1/x402/ask/8?bits=11100'` returns 402 with `PAYMENT-REQUIRED`. A plain tx hash in `X-PAYMENT` no longer works. Read `extra.nonce` and `extra.sign.message` from the `cerebr-txhash` entry of the 402, transfer 0.01 USDT to `payTo` from an EOA with `cast send` on the fork, replace `<tx hash>` in the message with the transfer hash and sign it with `cast wallet sign --private-key <the sender's key> "<message>"`, then repeat the request with `-H "X-PAYMENT: $(echo -n '{"x402Version":2,"accepted":{"scheme":"cerebr-txhash","network":"eip155:196"},"payload":{"txHash":"<hash>","nonce":"<nonce>","signature":"<sig>"}}' | base64)"`: 200 with the verdict. Replaying the same hash or the same nonce returns 402.
- [ ] **Duels:** `#arena/duels`, "#16 Neural Arena Bot" against the order heuristic, Play a duel: two games, the board replays move by move, each move's Replay re-runs `eval()`. Round robin updates the Elo table.
- [ ] **DeWEB build:** `scripts/accelerate-local.sh stop`, then `cd app && npm run build:deweb`; publishing follows `scripts/deweb-deploy.md` and is signed only by the circuit holder.

## Local test guide

### Prerequisites

- macOS or Linux with [Foundry](https://book.getfoundry.sh) (`anvil`, `cast`, `forge`) and Node 22 or newer.
- A browser wallet (MetaMask, OKX Wallet or Rabby).
- Dependencies once: `cd app && npm install`, `cd sdk && npm install`, `cd services && npm install`.

### 1. One command to start everything onchain (locally)

From the repo root:

```bash
scripts/accelerate-local.sh
```

It does the following, writing only to `http://127.0.0.1:8545`:

1. Starts `anvil --fork-url https://rpc.xlayer.tech --chain-id 196` on `127.0.0.1:8545` (or reuses one already running there, after checking it is anvil with chain id 196).
2. Deploys the five contracts with `script/DeployAccelerate.s.sol`, signed with anvil's public test key 0, and creates plan 0 (signal feed, 5 USDT a month) and plan 1 (hosted keeper, 10 USDT a month).
3. Gives 10,000 real fork USDT to anvil accounts 0, 1 and 2. It finds USDT's balance storage slot by trial on the fork (write a marker with `anvil_setStorageAt`, check `balanceOf`, restore wrong guesses); for X Layer USDT it is slot 0. If no slot is found it deploys a mock USDT instead.
4. Tapes out the REF-only 3-input AND guard policy on the fork (2 REFs on circuit #1, no transistors). On a fresh fork this is circuit #39.
5. Demo creator: moves circuit #1 (AND) to anvil account 1 on the fork (by impersonating its owner) and sets its oracle price to 0.01 USDT, then moves the fork clock one hour ahead so the price increase is live. Account 1 can act as a creator and a bounty solver.
6. Deploys the extras with `script/DeployExtras.s.sol`: ArenaBounty (first eligible game = the arena's next game id, expiry in 30 days) and RoyaltySplitterFactory on the fork's oracle, then funds the bounty with 50 fork USDT from account 0.
7. Writes `app/.env.local` with the local RPC and every address.

Options: `SKIP_GUARD_POLICY=1`, `SKIP_DEMO=1`, `SKIP_EXTRAS=1`, `BOUNTY_FUND=50`, `USDT_EACH=500`, `PORT=8545` (any free local port; the wallet RPC and the API's `RPC_URL` then use that port).

When you are done: `scripts/accelerate-local.sh stop` (stops anvil and deletes `app/.env.local`). **Always run `stop` before a production build**, because `app/.env.local` points the app at localhost.

### 2. Start the app

```bash
cd app && npm run dev
```

Open `http://localhost:5173/app/#models`. The nav now has 9 tabs; Models and Tools are the last two.

### 3. Set up the browser wallet

1. Add a network: name `X Layer (fork)`, RPC `http://127.0.0.1:8545`, chain id `196`, symbol `OKB`. If your wallet refuses a second network with chain id 196, temporarily edit the RPC of your X Layer network instead, and change it back afterwards.
2. Import these anvil test accounts (public keys known to everyone; never send real funds to them):
   - **Account 0 (buyer, plan payee)** `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266`, key `0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80`
   - **Account 1 (creator of circuit #1)** `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`, key `0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d`
3. Connect in the app. Each account has 10,000 OKB and 10,000 USDT on the fork.
4. If a transaction hangs after you restart anvil, reset the account's nonce in the wallet (MetaMask: Settings, Advanced, Clear activity tab data).

### 4. Checklist per feature

**Navigation (do this first)**
- [ ] At full desktop width all 9 tabs fit on one line; the 7 original tabs keep their order.
- [ ] At phone width the tab bar scrolls sideways; the sub-page pills scroll sideways too, and the page itself never scrolls sideways.
- [ ] `?lang=zh` shows Chinese labels (模型, 工具) everywhere.

**Model cards (`#models`)**
- [ ] Cards load for every circuit. #1 AND shows price 0.01 USDT.
- [ ] Sort (Most called, Top revenue, Newest, Most gates) and filter (All, Paid, Free, Mine) change the list.

**Pay per inference (`#models/1`, account 0)**
- [ ] Toggle the input pins and run a free preview: 1,1 gives 1.
- [ ] Credits panel: approve, then deposit 1 USDT. The balance shows 1.
- [ ] Paid ask: credits drop by 0.01 and the recent calls list shows your call.

**Set a price (`#models/1`, account 1)**
- [ ] The Set price form appears only for the owner. Lower the price: the card updates at once.
- [ ] Raise the price: the form says it takes effect in one hour, the card shows "Scheduled price", and account 0's Ask panel shows the coming increase while still charging the old price. To see it apply, run `cast rpc evm_increaseTime 3601 --rpc-url http://127.0.0.1:8545 && cast rpc evm_mine --rpc-url http://127.0.0.1:8545`.

**Creator dashboard (`#models/earnings`, account 1)**
- [ ] Claimable shows 0.009 USDT per paid ask (90%). Claim moves it to your wallet balance.
- [ ] Calls per circuit, the chart and top callers include account 0.

**Model bounties (`#models/bounties`)**
- [ ] Account 0: Post a bounty with 2 inputs, 1 output, the AND truth table (00 to 0, 01 to 0, 10 to 0, 11 to 1), max gates 100, 5 USDT, a deadline tomorrow. Approve, then post. The form refuses a max gates value above the shown limit (for 4 cases: 2,980).
- [ ] Account 1, the safe flow (4 steps): open the bounty, choose "New netlist", paste the REF-only AND `0x02b04eb79d1a5eecaabaaff7b77d7c27578ee693ff00000000000000010201000002000003` (it REFs #1, so it burns no NAND) or copy a netlist from Studio, commit, wait for one block (`cast rpc evm_mine --rpc-url http://127.0.0.1:8545`), tape out (TapeOut fee in fork OKB), let the dry check pass, reveal. The bounty shows Provisional with the challenge end time.
- [ ] Fast-forward past the window (`cast rpc evm_increaseTime 3601 --rpc-url http://127.0.0.1:8545 && cast rpc evm_mine --rpc-url http://127.0.0.1:8545`), then Finalize. The bounty shows Solved and a "Ready to claim 5 USDT" card appears for account 1; Claim (empty recipient: your own address) moves the 5 USDT to account 1.
- [ ] The post form under max gates: for the AND truth table it notes that the cases list every input. Post a bounty with 4 inputs and only 3 cases instead: it warns that a circuit that just memorizes the cases fits.
- [ ] Account 0 opens its own bounty: instead of the solve steps it says the poster cannot commit to or win it.
- [ ] "A circuit I already own" (circuit #1) also works, with a warning that its netlist is already public.
- [ ] A circuit that fails (for example #2 OR) is rejected by the dry check with the first failing case.

**Wallet guardrail (`#tools/guard`, account 0)**
- [ ] The policy id is prefilled with the guard policy (#39 on a fresh fork) and shows "3-input AND" with an 8-row truth table.
- [ ] Create a wallet with yourself as operator, per-transaction cap 5, 24-hour cap 10 (the caps apply to USDT). Top it up with 20 USDT.
- [ ] Simulate a 1 USDT spend to account 2 (`0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC`): bits `011`, Blocked (not allowlisted).
- [ ] Allowlist account 2, simulate again: bits `111`, Approved. Send it; History shows a Spent event.
- [ ] Simulate 6 USDT: over the per-transaction cap, Blocked.
- [ ] Spend 5, then 5 again, then simulate 1: over the 24-hour cap, Blocked. "Spent in the last 24 hours" shows 10 and when the oldest spend drops out.
- [ ] As owner, Remove caps: every USDT spend is now Blocked, whatever the policy says. Save caps again to re-enable.

**Agent launcher and subscriptions (`#tools/launch`)**
- [ ] Launch an agent on policy circuit 8 with an empty keeper (your wallet). It appears under My agents.
- [ ] Act now: toggle pins, preview, send `act()`. The decision count goes up.
- [ ] Subscribe to the signal feed for 1 period (approve, then subscribe). Your expiry shows a date about 30 days ahead.
- [ ] As account 0 (the plans' payee) the Claim button pays out the subscription fees.

**Token risk scorer (`#tools/risk`)**
- [ ] Paste a token address (for example USDT `0x1E4a5963aBFD975d8c9021ce480b42188849D41d`) and read features. Known features show yes or no; unknown ones are toggles.
- [ ] Turn on toggles: the verdict flips to safe at 4 of 6.

**Spam filter (`#tools/spam`)**
- [ ] Sample 1 gives Spam, sample 3 gives OK. Typing updates the lit pins live.

**Composer (`#tools/compose`)**
- [ ] The XOR preset shows 0 NAND (REF-only) and outputs 0110.
- [ ] The cost panel shows REF count, fee and gas. Do not press Tape out unless your wallet is on the fork.

**Widget (`#tools/embed`)**
- [ ] Set circuit 8, inputs 11100, tick "local fork": the preview shows Go. Copy the snippet.
- [ ] `http://localhost:5173/embed/demo.html` renders the demo cards.

**Developers (`#tools/dev`)**
- [ ] Load example: the BNN compiles and all 4 cases match.
- [ ] In a terminal: `cd sdk && node src/cli/cerebr.ts ask 8 11100 --rpc http://127.0.0.1:8545` prints 1.

**"Why this answer?" (`#playground/8`)**
- [ ] Run inputs, then click "Why this answer?": inputs that were 1, the deciding inputs, the gates that fired. "Watch them fire" starts the animation.

**Cost quote (`#studio`)**
- [ ] Compile any design: the quote shows NAND, LATCH and REF counts, the fee, gas and total. Because the cap is sealed it notes that NAND must come from existing holders.

**API and signal feed (terminal)**
- [ ] `cd services && RPC_URL=http://127.0.0.1:8545 SUBSCRIPTIONS_ADDRESS=<VITE_SUBS_196> SIGNAL_PLAN_ID=0 ORACLE_ADDRESS=<VITE_ORACLE_196> ALLOW_PRIVATE_WEBHOOKS=1 npm run api` (the setup script prints this line with the addresses filled in).
- [ ] `curl 'http://127.0.0.1:8790/v1/ask/8?bits=11100'` returns Go.
- [ ] `curl -i http://127.0.0.1:8790/v1/signal` returns 401. Sign in with account 0 (a fresh single-use nonce each time):
  ```bash
  API=http://127.0.0.1:8790
  MSG=$(curl -s "$API/v1/auth/nonce?address=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" | jq -r .message)
  SIG=$(cast wallet sign --private-key <account 0 key> "$MSG")
  TOKEN=$(jq -n --arg m "$MSG" --arg s "$SIG" '{message:$m,signature:$s}' | curl -s -X POST -H 'content-type: application/json' -d @- "$API/v1/auth" | jq -r .token)
  curl -i -H "authorization: Bearer $TOKEN" "$API/v1/signal"
  ```
  402 before subscribing, 200 after. Posting the same message and signature to `/v1/auth` again returns 401 (the nonce is used up).
- [ ] Register a webhook with the token (`-d '{"url":"http://127.0.0.1:9000/hook"}'`; a local URL works only because of `ALLOW_PRIVATE_WEBHOOKS=1`, never set it in production): the secret is shown once. Registering the same URL again returns 409 with the id and no secret; `POST /v1/webhooks/<id>/rotate` issues a new one.

**Telegram bot (optional)**
- [ ] Create a test bot with @BotFather, then `cd services && TELEGRAM_BOT_TOKEN=... RPC_URL=http://127.0.0.1:8545 npm run bot`, and send `/ask 8 1 1 1 0 0`.

### 5. Automated checks

```bash
forge test                                 # all Foundry suites (fork suites skip without a fork flag)
FORK_XLAYER=1 forge test --match-path test/accelerate/Accelerate.fork.t.sol
FORK_XLAYER=1 forge test --match-path test/standout/Standout.fork.t.sol   # bounty and royalty splitter on real chain data
cd sdk && npm test && npx tsc --noEmit
cd services && npm test && npx tsc --noEmit
cd app && npm run build && npm run i18n:check
```

## Files

- Contracts: `src/oracle/`, `src/bounty/`, `src/subs/`, `src/launcher/`, `src/guard/`; tests in `test/accelerate/`; deploy script `script/DeployAccelerate.s.sol` (local forks by default; a guarded mainnet mode, see `scripts/accelerate-mainnet.md`).
- SDK: `sdk/src/accelerate/` (ABIs), `sdk/src/neuro/{risk,moderation,bnn,guardPolicy}.ts`, `sdk/src/cli/cerebr.ts`, `sdk/tools/`.
- Services: `services/` (API, bot), see `services/README.md`.
- App: `app/src/views/{ModelsView,ToolsView}.tsx`, `app/src/components/{models,tools}/`, `app/src/lib/{oracle,bounty,guard,launcher,tools}.ts`, i18n `ns/{models,tools,guard}.*`, widget `app/public/embed/`.
- Local setup: `scripts/accelerate-local.sh`, `app/.env.local.example`.
- Extras: contracts `src/arena/ArenaBounty.sol`, `src/royalty/`; tests `test/standout/`; deploy `script/DeployExtras.s.sol`. SDK `sdk/src/pod/`, `sdk/src/neuro/{policyWords,duel}.ts`, tests `sdk/test/standout-*.test.ts`. Services `services/src/api/x402.ts`, `services/src/shared/tapesend.ts`. App `app/src/components/tools/{VerifyTool,BrainTool,PolicyTool}.tsx`, `app/src/components/arena/{BountyPanel,DuelsPanel}.tsx`, `app/src/components/models/RoyaltyPanel.tsx`, `app/src/lib/{pod,arenaBounty,royalty}.ts`, i18n `ns/{pod,policy,royalty}.*`. DeWEB `scripts/deweb-deploy.md`, `ECOSYSTEM.md`.
