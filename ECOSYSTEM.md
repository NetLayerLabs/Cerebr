# Cerebr in the TapeOut ecosystem

How Cerebr uses, and could use, the TapeOut ecosystem products the X Layer TapeOut Accelerate judges name: DeWEB, TapeSend, TapeKit, TapeCode and FabX. Every fact below has a public source or was read from X Layer mainnet (read-only, 2026-12-06). Where we found no documentation, we say so instead of guessing.

## At a glance

| Product | What it is (source) | State on X Layer (read 2026-12-06) | Cerebr |
|---|---|---|---|
| **DeWEB / tape://** | Websites stored onchain under a circuit's container; names like `5.2.275.tape` ([TAP-10](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md) Part II) | Site store and payment contract deployed, implementations match TAP-10; `monthlyFee()` = 0 | **Live on mainnet since 2026-12-06**: the whole dApp is published as `39.2.275.tape` under circuit #39's container, open it at [39-2-275.tapekit.org](https://39-2-275.tapekit.org/) or `tape://39.2.275.tape/app`. 102 transactions (open, 23 files, fallback, bind for 12 months), all successful; first: open [0x91d7…9e0d](https://www.okx.com/web3/explorer/xlayer/tx/0x91d7f0b7edeb8aa9c8f9c71f5ed38306c4c84b0590e72b4dd088597182c59e0d), last: bind [0x8a2a…d919](https://www.okx.com/web3/explorer/xlayer/tx/0x8a2acb732afaaa355fb605332e0bbc681a1615206eed05454018a5abdf3bd919). Rehearsed on a fork first ([scripts/deweb-deploy.md](scripts/deweb-deploy.md)) |
| **TapeKit** | Open-source reader for tape://: kernel, Service Worker gateway (`tapekit.org`), extension ([TapeOutProtocol/TapeKit](https://github.com/TapeOutProtocol/TapeKit)) | Supports X Layer (area code 2) | The DeWEB build follows its site owner handbook; once published, the app opens at `https://5-2-275.tapekit.org/` |
| **TapeSend** | Encrypted messages between circuit containers through the DeWEB hub ([TAP-10](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md) Part III, `send/` in TapeKit) | Hub proxy present but its implementation is **not** the one TAP-10 lists, so compliant clients must not send (`hub-changed`) | Endpoint IDs and hub status in `services/src/shared/tapesend.ts`; messaging designed below, not built |
| **TapeAPI (TAP-11)** | A service manifest at `/.well-known/tapeapi.json` in a container's site, with a holder-signed signer delegation ([TAP-11](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-11.md)) | Needs only the site store | **Built**: manifest builder, EIP-712 delegation and verifier, checked against the official TAP-11 vectors |
| **TapeCode** | No official spec found. On X Layer there is a `TapeCode-Test1` (TCT1) NFT collection | See [TapeCode](#tapecode) | Not integrated; possible uses listed |
| **FabX** | **No public documentation found** | Unknown | Not integrated; see [FabX](#fabx) |

## Verified facts

Sources: the [TAPs repository](https://github.com/TapeOutProtocol/TAPs) (TAP-01 to TAP-21, CC0), [TapeKit](https://github.com/TapeOutProtocol/TapeKit) (MIT, CC0 spec), [TapeTape](https://github.com/TapeOutProtocol/TapeTape) (a messaging app built on DeWEB). All are Drafts and none is independently audited, as their own READMEs say.

Read from X Layer mainnet with plain `eth_call` / `eth_getStorageAt` on 2026-12-06:

| Item | Value |
|---|---|
| Cerebr processor number | **275**: `factory.cpuAt(275)` = `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF` (factory `0x1f09…0761`, `cpuCount()` = 493) |
| Cerebr names | circuit `N` is `N.2.275.tape`, display label `#N@2.275`, gateway host `N-2-275.tapekit.org` |
| Processor code hash | `0x57aa306f…6717d5`, the TapeOut processor code hash TAP-10 lists for X Layer, so the hub treats Cerebr as a genuine processor |
| SiteRegistry | `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6`, implementation `0xa85c…a45f` (accepted by TAP-10), `CHUNK_MAX` = 24,000 |
| DomainBinding | `0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9`, implementation `0x5eBF…47Df` (accepted), `monthlyFee()` = **0** |
| Container opener | `0x536adD8F30f03b69f6fbF29d425A816A0dC50106`, `FEE()` = 0.08 OKB |
| DeWEB hub | `0xe61A9C7213a6Aa616C246a2B569e555B417b25ee`, owner `0x571d…aF15` (TapeOut's protocol wallet), `isSealed()` = false, implementation slot **`0xf6b86f44bD039bACc8D3670971D556202d579261`**. TAP-10 (Deployments) and TapeKit `send/module/src/chain.js` accept only `0xdCC57797089eBD9f26e686379A4323f353a3F9C6` on X Layer, which has code but is no longer the implementation |
| Cerebr containers | #5 is opened (`0x9E1d…3166`, the brain wallet opened at launch); #1, #2, #3, #8, #9, #12, #16, #17 are not |

## What Cerebr integrates today

Before this step, Cerebr already used every TapeOut primitive on X Layer mainnet (details in [README.md](README.md) and [TAPEOUT.md](TAPEOUT.md)):

- **Circuits and `eval`**: 39 circuits on processor 275 at time of writing; `eval()` is free inference, and CerebrAgent and NeuralArena call it from inside transactions on mainnet. The Accelerate contracts (CerebrOracle, ModelBounty, PolicyAgent via AgentLauncher, GuardedWallet via GuardFactory) do too; they have been live on mainnet since 2026-12-06 ([ACCELERATE.md](ACCELERATE.md)).
- **`REF` reuse**: networks built from neurons already onchain burn no transistors (XOR #5, line detector #12, the guard policies). The netlist format Cerebr reconstructed in TAPEOUT.md §4.1 is the one [TAP-02](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-02.md) now standardises.
- **ERC-6551 brain wallets**: `opener.open` / `accountOf`; the agent flags decisions sent through circuit #8's account. These containers are exactly the DeWEB site owners and TapeSend endpoints.
- **Drops**: Cerebr deployed the only X Layer instance of TapeOut's ownerless drops contract and ran the Genesis Drop.
- **Market**: list, reprice, delist and buy circuits on TapeOut's circuit market from the Gallery.

## Added in this step

| What | Where | Status |
|---|---|---|
| DeWEB build mode | `app/vite.config.ts` (mode `deweb`), `app/package.json` (`build:deweb`) | Done. Output `app/dist-deweb/`: relative paths, no source maps, an `index.html` without off-chain `src`/`href` (Google Fonts and the canonical link removed; the build fails if one is left), `/app/` redirected to `/app`. The default build's output is byte-for-byte identical to the build with the previous config (checked on a clean copy of HEAD) |
| Publishing runbook | `scripts/deweb-deploy.md` | Done. Exact steps for the owner: build, optional TAP-11 manifest, plan, fork rehearsal, Ledger-signed publish, verify |
| DeWEB adapter | `services/src/shared/tapesend.ts` | Done. Names and gateway URLs; TapeSend endpoint IDs (checked against `hub.endpointOf` on mainnet); site files (path rules, content types, 24,000-byte chunks, SHA-256); an unsigned publishing plan (`open`, `putFile`, `appendChunk`, `setFallback`, `bind`); read-only site and hub status in TAP-10 order; TAP-11 manifest builder, validator, EIP-712 delegation digest and verifier. CLI: `status`, `plan`, `delegation`, `manifest`. It never signs or sends |
| Tests | `services/test/tapesend.test.ts` | 12 tests, offline. Include the official TAP-11 vectors (domain separators, valid and invalid delegations, high-s rejection, `v` normalisation, expiry bounds) and the live `11.1013.tape` delegation |

Fork rehearsal (local anvil fork of X Layer, 2026-12-06): the plan for circuit #5 (23 files, 1,761,541 bytes) ran as 93 transactions, 400,029,441 gas in total (about 0.008 OKB at 0.02 gwei), every file read back with matching size, content type and SHA-256, and the site resolved as `ok` with fallback `index.html`. `bind` with `monthlyFee` 0 activated the name for 12 months. The same plan also ran through the exact `cast send` loop in the runbook. A circuit with an unopened container (#1) worked too, with `open` first (95 transactions). Not done: opening the site in the TapeKit kernel or gateway itself, because the files exist only on the fork.

## DeWEB and TapeKit

Real and usable today on X Layer, and **Cerebr is published**: [https://39-2-275.tapekit.org/app](https://39-2-275.tapekit.org/app) serves the full dApp from X Layer (site `39.2.275.tape`, container `0x23cc77621E2F855DC8612e09FC6aAc2C12edC79A`, holder the Accelerate deployer `0x7736…a492`, which owns circuit #39). It was published on 2026-12-06 in 102 transactions, all successful, for about 0.089 OKB (0.08 to open the container plus about 0.009 in gas); `tapesend status 39` reads `status: ok`, `activated: true`, 23 paths, fallback `index.html`. The runbook used circuit #5 as its example; we published on #39 because the deployer holds it. What publishing gives Cerebr:

- The dApp served from X Layer itself, verified byte for byte by every reader, with no domain or server to take down. The circuits it runs are already onchain, so front end, logic (circuits and `eval`) and state are all onchain; only the optional services API is not.
- The site belongs to a circuit container, so it can be sold or handed over with the NFT.
- Wallets work on the gateway, because each site gets its own real origin (TAP-10 §8.1).

Limits we know of: TapeKit and the site contracts are upgradeable by TapeOut and unaudited; the activation fee (currently 0 on X Layer) is enforced only by compliant shells; fonts fall back to system fonts in the DeWEB copy; the "Embed" tool's snippet still points at `cerebr.xyz`.

## TapeSend: integration design

TapeSend (TAP-10 Part III) lets the holder of an opened circuit send encrypted messages as its container to any other container, through the DeWEB hub on the sender's chain. Inbox and outbox entries live in the hub; the payload is in the `Sent` event, checked against `digest = keccak256(ref ‖ keccak256(payload))`.

**Why it is not built yet**

1. On X Layer the hub's implementation slot reads `0xf6b8…9261`, which neither TAP-10 nor TapeKit's client lists. A compliant client reports `hub-changed` and must not send (TAP-10 §13.8). `readHubStatus` in the adapter reports this, and it flips to `accepted` as soon as TapeOut publishes the new implementation and we add it to `DEWEB_XLAYER.acceptedHubImpl`.
2. Sending needs the TAP-10 key suite (X25519 key derived from a wallet signature, XChaCha20-Poly1305 sealing, §14-§15) and strict multi-operator reads. The reference module `@tapekit/send` is not on npm, and a home-grown copy of the crypto is not something to rush before a deadline.
3. `publishKey` requires the holder to be a plain account (no contract holders), so the agent's brain wallet cannot publish a key itself; its holder does.

**How Cerebr would use it** (each step builds on the previous one):

| Use | Mechanism | Cerebr side |
|---|---|---|
| Asynchronous asks | TAP-11 `endpoints.async: true`: a client container sends a TAP-10 message to the endpoint of Cerebr's service circuit with `{circuitId, bits}`; the service evaluates and replies as a message | A worker in `services/` that reads the inbox of `endpointId(196, container)` (already in the adapter), runs `eval`, and sends the reply from the holder's key |
| Sealed predictions and verdicts | [TAP-12](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-12.md): commitments sealed until an open time, revealed, then judged | The agent seals its decision before the block it acts on; the circuit's onchain `eval` is the judge, so anyone can rebuild the track record |
| Paid asks | TapeSend asset attachments (a transfer into the recipient's container, checked by the client), or the drafts for vouchers and escrow channels ([#52](https://github.com/TapeOutProtocol/TAPs/issues/52), [#59](https://github.com/TapeOutProtocol/TAPs/issues/59)) | CerebrOracle (built, not yet on mainnet) charges USDT per ask; a TapeSend path would credit the attachment to the asker |

## TapeAPI (TAP-11) and related drafts

Built: the adapter writes a valid `/.well-known/tapeapi.json` for the Cerebr API (`https://cerebr.xyz/v1`, methods `ask`, `models`, `health`, all `priceBEM` "0") with the holder's EIP-712 delegation; the runbook shows the owner how to sign it with `cast wallet sign --data` and publish it in the site. TAP-11 prices are in BEM, so the paid x402 route is not listed in the manifest.

Next, in order of value:

- **TAP-13 signed responses**: sign every API answer with the delegated key, so an answer can be attributed to the service container. Without it the manifest proves who runs the API, not each answer.
- **TAP-17 AI usage receipts**: a signed receipt per metered answer. Cerebr's onchain `InferenceReceipt` events already record circuit, inputs and outputs; TAP-17 would add the offchain counterpart for API calls.
- **TAP-21 proof-verified reads**: the PoD verifier (`#tools/verify`) replays `eval` through one RPC. TAP-21 Merkle proofs could prove the netlist bytes and the logged decision against a block's state root, then the SDK simulator re-evaluates locally, so a PoD check would not have to trust the node.
- The open idea [#81 Policy Circuit Gate](https://github.com/TapeOutProtocol/TAPs/issues/81) describes spending limits enforced by a circuit; Cerebr's GuardedWallet and plain-words policy tool do this (live on mainnet: GuardFactory `0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd`, default policy circuit #39) and could be a reference implementation.

## TapeCode

No official specification or repository for "TapeCode" was found in the TapeOutProtocol organisation, the TAPs, TapeKit or the tapeout.net client. What exists:

- An ERC-721 collection **TapeCode-Test1** (`TCT1`) on X Layer at `0x0e91460D6823C711643e650A9a4C0cc21DE41614` (read: `name()`, `symbol()`, `totalSupply()` = 10,000). Its `tokenURI` points to `nft.taperelay.com`, not onchain data, and it has no `netlist(id)` view.
- A third-party Accelerate entry ([4orky/tapecode-simulator](https://github.com/4orky/tapecode-simulator)) describes these NFTs as carrying netlists in a `tapnet/1` format based on TAP-02, and the [TapeOut Community Foundation](https://github.com/TapeOut-Foundation/tapecode-test1-vote-review) ran a Test1 design contest.

Unknown: where TapeCode netlists are stored and in which exact encoding, and whether TapeCode is a product, a contest or a format. Concrete uses once that is documented: import TapeCode netlists into the Studio and CerebrScope (Cerebr already parses NAND, LATCH and REF records), tape a TapeCode design out on processor 275 as a REF-composable neuron, and cross-check Cerebr's simulator against TAP-02's published vectors (`assets/tap-02/vectors.json`).

## FabX

**No public documentation found.** Searched: the TAPs repository and its issues, the TapeKit and TapeTape repositories, GitHub search, the strings of the tapeout.net client bundle, and web search. The X Layer Build X Series page (`web3.okx.com/xlayer/build-x-series`) timed out from our environment. We will not describe an API we have not seen. If FabX is a fab or tape-out service for circuits, Cerebr's compiler already produces tape-out-ready netlists with a cost quote (`cerebr quote`), which is the natural hand-off point.

## Roadmap (honest)

1. **TAP-11 manifest** for the published DeWEB site (`/.well-known/tapeapi.json`), once the services API is public.
2. **TAP-13 signed answers** on `services/api` with a delegated key, then list `endpoints.async`.
3. **TapeSend asks and replies** once the X Layer hub implementation is listed by TapeOut and `@tapekit/send` is published or reviewed for reuse.
4. **TAP-12 sealed agent decisions**, judged by the circuit's own `eval`.
5. **TAP-21 proofs in PoD** for a verifier that trusts no node.
6. TapeCode and FabX integration as soon as their interfaces are documented.
