# Cerebr demo film (X Layer TapeOut Accelerate)

A 2:46 film for the judges of X Layer TapeOut Accelerate. It is about the work added during Accelerate (Nov to Dec 2026), on top of the October Genesis build. It is a Remotion project of its own, separate from the October film in `../` and from the app.

- Final: `out/cerebr-accelerate-demo-4k.mp4` (3840x2160, 30 fps, -14 LUFS, true peak at or below -1 dBTP)
- Thumbnail: `out/cerebr-accelerate-thumbnail.png` and `.jpg` (1920x1080, `src/Poster.tsx`)
- Upload text: `youtube.txt`. Rules learned on this film: `lessons.md`

## What is real

Every number, hash and clip comes from X Layer mainnet (chain 196) or the live site. Nothing in the film needed a wallet, and the capture scripts sent no transactions. The owner's deployment wallet and a demo agent key signed the mainnet writes shown in the film. `scripts/onchain.mjs` read every write back through the public RPC (https://rpc.xlayer.tech) into `data/onchain.json` (last read: block 77,818,033, 6 Dec 2026 19:57 UTC). All times are UTC.

**Onchain, 6 Dec 2026** (explorer: `https://www.okx.com/web3/explorer/xlayer/tx/<hash>`)

| In the film | Transaction | Block, time |
|---|---|---|
| Teaser "1 USDT" and the guard's "Spent": GuardedWallet 0xC64F…3c36 sends 1 USDT to the allowlisted treasury | `0xc756ea686f15e1c7fccd19c05d4a7aa55405b9aa0404322dabbd61b0f03c8bf5` | 77,815,489, 19:15:25 |
| "If it says no, nothing moves": 1 USDT to 0x…dEaD is not allowlisted, so Blocked is logged and the wallet keeps its 2 USDT | `0xeda469ea906d8d1d82bba0f6891abf157f4d6b9d7402334b01c397e4b34687a4` | 77,815,493, 19:15:29 |
| GuardedWallet created under policy #39 (caps 1 USDT per tx, 5 per day), allowlist set, funded with 3 USDT | `0xa40c4034…241f`, `0x73aa9785…a4ab`, `0xcd93ab86…b908` | 77,815,446 to 77,815,454, 19:14:42 to 19:14:50 |
| X Layer fee in the TapeOut scene: the allowed spend used 260,493 gas at 0.02 gwei, 0.0000052 OKB | receipt of `0xc756…8bf5` | read via RPC |
| "A block every second": blocks 77,729,089 to 77,815,489 span exactly 86,400 s | block headers | read via RPC |
| Earn: model #39 price set to 0.01 USDT (live after the oracle's one-hour delay, from 19:56:46) | `0x8579103d58ba7d9d32481ef9bff50804df5bad105ab1ab635fd0b8df59406d8c` | 77,814,370, 18:56:46 |
| Earn: the paid ask, 0.01 USDT to #39 (inputs 0x07, answer 0x01). Split read back: creator 0.009, treasury 0.001 USDT. Approve and deposit came first | `0x135edb0fb22bbf1f388c8255a5fb24008e8d5ab06be7929c734652bf3f7b244b` (approve `0x70822aed…f746`, deposit `0x744dc8e8…94fe`) | 77,817,984, 19:57:00 |
| Earn: 90% to the creator: CerebrOracle `protocolBps()` = 1000 | read via RPC | block 77,818,033 |
| REF and guard policy circuit #39 taped out (two REFs to circuit #1, 0 transistors) | `0x9dd0e4f8ede3919627a67b3ba50810252c8b754cb5b2515deb8d425ca313fd7f` | 77,790,690, 12:22:06 |
| Prove: CerebrAgent decision #7572, Go on circuit #8, inputs 1 1 0 0 0, re-run with Proof of Decision | `0x89c543dfd7efc849c7fbc213d8bd7a1087f308a363d851f9586bc10475748b77` | 77,803,559, 15:56:35 |
| Next: DeWEB site 39.2.275.tape bound for 12 months. 102 transactions, all success: container of circuit #39 `0x23cc77621E2F855DC8612e09FC6aAc2C12edC79A`, 23 files, 1.95 MB | open `0x91d7f0b7…9e0d`, setFallback `0xc04195e5…6bab`, bind `0x8a2acb732afaaa355fb605332e0bbc681a1615206eed05454018a5abdf3bd919` | 77,815,721 to 77,816,110, 19:19:17 to 19:25:46 |
| "Six contracts live on X Layer mainnet": CerebrOracle, ModelBounty, CerebrSubscriptions, AgentLauncher, GuardFactory, RoyaltySplitterFactory (addresses in `data/onchain.json`, Sourcify exact match) | deploys `0x0e82009b…dadd` to `0x3e3f3e85…3f71` | 77,790,637 to 77,794,753, 12:21:13 to 13:29:49 |
| "Twenty new circuits now belong to other wallets": #19 to #38 have 16 owners outside the team (`ownerOf`, #18 is the team test wallet) | read via RPC | block 77,818,033 |
| Processor: 1,000,000 transistors minted (the full supply), 39 circuits taped out | read via RPC | block 77,818,033 |
| ModelBounty `CHALLENGE_WINDOW()` = 3,600 s | read via RPC | block 77,818,033 |

**Off chain**
- Accelerate figures (6 contracts, 14 new pages, 265 new tests, 17 circuits in October): the repo README "What's new" (commit e419d7c) and `ACCELERATE.md`.
- Freysa: an AI agent talked into paying out its prize pool, 29 Nov 2024, 13.19 ETH, about $47,000. AIXBT: a hacked dashboard made the agent send 55.5 ETH, 18 Mar 2025, about $100,000. Both as reported by The Block.

**Clips.** `scripts/capture.mjs` recorded them read-only with headless Chrome at 1600x900, DSF 2, on 6 Dec 2026 between about 17:00 and 20:00 UTC, with no wallet connected:
- From cerebr.xyz: Circuit Studio, Models #39 (before and after the paid ask), Bounties, Wallet guard, Policy in words, and Proof of Decision for the agent's Go and the blocked spend.
- From the DeWEB gateway: https://39-2-275.tapekit.org/ and `/app#processor`.

The mouse pointer is drawn in. Nothing else on the pages was changed.

**Logos.** The Cerebr lockup and icon come from `app/public/brand`. The TapeOut bow tie is redrawn from `app/src/components/PartnerMarks.tsx`. The X Layer logos come from the October film's `video/public/brand`.

**Drawings.** The neuron die, NAND gates, royalty tree and TapeSend envelope are drawn, and are labelled "illustration" where they stand for something not shown live.

**Voice and sound.** All from ElevenLabs:
- Narration: "Lily" (pFZP5JQG7iQjIQuC4Bku), `eleven_multilingual_v2`, normalised to -16 LUFS.
- Music: the Music API, with a composition plan whose sections follow the scene starts.
- Effects: sound generation, each tied to something visible on screen.

## Build it

```bash
cd video/accelerate
npm install                  # Remotion 4.0.530, React 19
# ELEVENLABS_API_KEY is read at runtime from ~/.config/elevenlabs/.env (never committed)
node scripts/onchain.mjs     # read the chain -> data/onchain.json
npm run vo                   # narration from script.json (cached per line)
npm run timing               # word timings -> src/timing.json (keep under 3:00)
FORCE=1 npm run music        # score sized to the timeline
npm run sfx                  # effects
npm run capture && npm run encode   # live-site clips -> public/footage, src/footage.json
node scripts/stills.mjs $(node scripts/shotframes.mjs)   # half-scale stills of every shot
npm run draft                # half-scale draft -> out/draft.mp4
npm run render4k && npm run finish   # 4K master -> out/cerebr-accelerate-demo-4k.mp4 (-14 LUFS, TP <= -1 dBTP)
npm run poster               # thumbnail -> out/cerebr-accelerate-thumbnail.png
```

`node_modules`, `out`, `.cache`, `public/footage` and `public/stills` are git-ignored. The clips are rebuilt with `capture` and `encode`.
