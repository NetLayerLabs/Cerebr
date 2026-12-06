# Publish the Cerebr app as a DeWEB site (tape://)

For the owner of the deployment wallet only. **Nothing here has been run on mainnet.** The whole flow below (build, plan, every transaction, read-back) was rehearsed on a local anvil fork of X Layer on 2026-12-06. Every mainnet step is signed by you, in your own terminal, with a hardware wallet (`--ledger`) or a key typed at a prompt. Never put a private key in a file or an env var.

Background and sources: [ECOSYSTEM.md](../ECOSYSTEM.md), [TAP-10](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md) (DeWEB access layer), the [TapeKit site owner handbook](https://github.com/TapeOutProtocol/TapeKit#site-owner-handbook--站长手册).

## What you get

A DeWEB site is a set of files stored onchain under a circuit's container (its ERC-6551 account, the same "brain wallet" Cerebr already uses). Whoever holds the circuit NFT controls the site. Readers verify every file against the SHA-256 recorded onchain.

Recommended host: **circuit #5** (the REF-composed XOR network). Its container `0x9E1d3eC3B3D0fe84997df0E065a96a7c93c13166` is already opened, so there is no opener fee, and the holder is the deployment wallet `0xc742AdA2872a042dD36D2E706907b4036968960C` (read 2026-12-06).

| | Value |
|---|---|
| Onchain name | `5.2.275.tape` (circuit #5, area code 2 = X Layer, processor number 275 = Cerebr) |
| URL in a tape:// shell | `tape://5.2.275.tape/` and `tape://5.2.275.tape/app#models` |
| Official gateway (no install) | `https://5-2-275.tapekit.org/` and `https://5-2-275.tapekit.org/app#models` |
| Gateway status page | `https://5-2-275.tapekit.org/.tape/status` |

Processor number 275 was read with `factory.cpuAt(275)` = `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF` on the factory `0x1f09…0761` (`cpuCount()` = 493 on 2026-12-06).

Things to know before you pick a circuit:

- The site, the container and the paid time move with the NFT. While the circuit is listed on the TapeOut market, its site cannot be edited.
- Avoid circuit #8: the Cerebr agent knows #8's container and flags decisions sent through it.
- Any other circuit you hold works too. If its container is not opened, the plan starts with `opener.open` (0.08 OKB `FEE()` on 2026-12-06; the plan reads the live value).

## Cost (measured on the fork)

| Item | Value |
|---|---|
| Files | 23 (1,761,541 bytes), after the exclusions in step 3 |
| Transactions | 93: 23 `putFile`, 68 `appendChunk`, 1 `setFallback`, 1 `bind` (+1 `open` if the container is not opened) |
| Gas | 400,029,441 in total; the largest transaction used 5,534,584 |
| OKB | about 0.008 OKB at 0.02 gwei (`cast gas-price` read 20,000,001 wei), plus 0.08 OKB only if `open` is needed |
| Name activation | `DomainBinding.monthlyFee()` on X Layer read **0** on 2026-12-06, so `bind` cost nothing on the fork. The plan reads the fee live and sets `value = months × monthlyFee`; TAP-10 says never hard-code it. |

## 0. Before you start

- `scripts/accelerate-local.sh stop` (it deletes `app/.env.local`, which points the app at localhost). Then `ls app/.env.local` must fail.
- Node 24+, Foundry (`cast`, `anvil`) and `jq`.
- `cd services && npm test` is green (12 tests in `test/tapesend.test.ts`).

## 1. Build the DeWEB copy

```sh
cd ~/Cerebr/app
npm run build:deweb          # tsc + vite build --mode deweb, output in app/dist-deweb/
```

What the DeWEB mode changes, and only in `dist-deweb/` (the normal `npm run build` is unchanged):

- Relative asset paths (`./assets/...`), no source maps.
- `index.html` has no off-chain `src`/`href`: the Google Fonts links and the canonical link are removed (system fonts are used instead), so the TapeKit static scan finds nothing. The build fails if any off-chain `src`/`href` is left.
- A small inline script turns `/app/` into `/app` (assets are relative to the site root).

The app reads X Layer through `https://rpc.xlayer.tech`, which is one of the gateway's own X Layer nodes, so those reads are not counted as off-chain requests.

## 2. Optional: a TAP-11 service manifest for the Cerebr API

[TAP-11](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-11.md) lets the circuit's holder publish `/.well-known/tapeapi.json` in the site: the API endpoint (`https://cerebr.xyz/v1`), its free methods (`ask`, `models`, `health`) and a **signer** address authorised by an EIP-712 delegation that the holder signs offchain (no transaction, at most 366 days).

Honest limit: Cerebr's API does not sign its answers yet (TAP-13), so today the manifest proves who runs the API, not each answer. Use the holder itself as the signer until there is a signing key on the server.

```sh
cd ~/Cerebr
EXPIRES=$(( $(date +%s) + 180*24*3600 ))      # 180 days
SIGNER=0xc742AdA2872a042dD36D2E706907b4036968960C

node services/src/shared/tapesend.ts delegation --circuit 5 --signer $SIGNER --expires $EXPIRES \
  | jq .typedData > /tmp/cerebr-delegation.json
SIG=$(cast wallet sign --data --from-file /tmp/cerebr-delegation.json --ledger)   # or --interactive
node services/src/shared/tapesend.ts manifest --circuit 5 --signer $SIGNER --expires $EXPIRES --sig $SIG \
  > app/dist-deweb/.well-known/tapeapi.json
```

`manifest` validates the file under TAP-11 §3 before printing it. The tests check the delegation code against the published TAP-11 vectors, and `cast wallet sign --data` output was verified with it.

## 3. Make the plan (read-only)

```sh
cd ~/Cerebr
node services/src/shared/tapesend.ts plan app/dist-deweb --circuit 5 --months 12 \
  --exclude brand/partners,brand/netlayer-labs-logo-original.png,.well-known/security.txt \
  > /tmp/cerebr-deweb-plan.json
jq '{name, gateway, container, opened, openerFee, monthlyFee, bytes, files: (.files|length), calls: (.calls|length)}' /tmp/cerebr-deweb-plan.json
jq -r '.calls[].label' /tmp/cerebr-deweb-plan.json | less
```

- The exclusions are files the app never loads (about 0.96 MB of partner logos) and `security.txt`, which carries contact details; drop `.well-known/security.txt` from `--exclude` if you want it onchain.
- The plan contains unsigned calls only: `open` (only if not opened), one `putFile` per file with the first 24,000 bytes and the file's SHA-256, `appendChunk` for the rest (`expectIndex` 1, 2, 3...), `setFallback("index.html")` so `/app` lands on the app, and `bind("5.2.275.tape", container, months)`.
- `putFile` replaces a file whole and `appendChunk` rejects a wrong index, so re-running from a file's `putFile` is always safe.

## 4. Rehearse on a local fork (no real transactions)

```sh
anvil --fork-url https://rpc.xlayer.tech --chain-id 196 --port 8571 --timeout 120000 &
RPC=http://127.0.0.1:8571
HOLDER=0xc742AdA2872a042dD36D2E706907b4036968960C
cast rpc anvil_impersonateAccount $HOLDER --rpc-url $RPC
jq -c '.calls[]' /tmp/cerebr-deweb-plan.json | while read -r c; do
  st=$(cast send "$(jq -r .to <<<"$c")" "$(jq -r .data <<<"$c")" --value "$(jq -r .value <<<"$c")" \
       --rpc-url $RPC --unlocked --from $HOLDER --json | jq -r .status)
  [ "$st" = "0x1" ] || echo "FAILED: $(jq -r .label <<<"$c")"
done
node services/src/shared/tapesend.ts status 5 --rpc $RPC
```

Expected: no `FAILED` line, then `"status": "ok"`, `"opened": true`, `"activated": true`, `"paths": "23"` (24 with the manifest), `"fallback": "index.html"`, `"hasIndex": true`. This exact loop ran on 2026-12-06 with all 93 transactions successful; a separate check read every file back and matched its size, content type and SHA-256 (23 of 23). Stop anvil afterwards (`kill %1`).

## 5. Publish on mainnet (you sign)

Each transaction goes to `SiteRegistry` `0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6`, except `open` (opener `0x536a…0106`) and `bind` (DomainBinding `0x6880…66f9`). Only `open` and `bind` can carry a value; check them first:

```sh
jq '.calls[] | select(.value != "0") | {label, to, value}' /tmp/cerebr-deweb-plan.json
```

Send the calls in order. With a Ledger you approve each of the 93 transactions on the device:

```sh
set -euo pipefail
RPC=https://rpc.xlayer.tech
FROM=0xc742AdA2872a042dD36D2E706907b4036968960C
jq -c '.calls[]' /tmp/cerebr-deweb-plan.json | while read -r c; do
  echo ">> $(jq -r .label <<<"$c")"
  cast send "$(jq -r .to <<<"$c")" "$(jq -r .data <<<"$c")" --value "$(jq -r .value <<<"$c")" \
    --rpc-url $RPC --ledger --from $FROM --json \
    | jq -r '"   tx \(.transactionHash) status \(.status) gas \(.gasUsed)"'
done
```

If a transaction fails, the loop stops. Fix the cause, then make a plan with only the remaining files (or re-run the whole plan: it is idempotent, only slower).

Fewer approvals (documented in TapeKit SPEC B.5, **not rehearsed**): the holder calls `SiteRegistry.setOperator(container, operator, ttl)` once from the Ledger with a fresh key as `operator` and a short `ttl` (for example 7200 seconds), and that key sends the `putFile`, `appendChunk` and `setFallback` calls. `bind` must still come from the holder. Rehearse it on the fork first.

## 6. Verify

```sh
node services/src/shared/tapesend.ts status 5        # one-node read: expect "status": "ok"
```

Then open `https://5-2-275.tapekit.org/.tape/status`: every file should show as verified against the chain, with no off-chain references. Open `https://5-2-275.tapekit.org/app#models`, connect a browser wallet and run a free `eval()`.

## 7. Update or take down

- Update: rebuild, make a new plan, send it. Readers pin each open to one block, so nobody sees half an update. Files you no longer ship stay until you call `removeFile(container, path)`.
- Take down: `removeFile` every path (`SiteRegistry.pathCount` and `pathsRange` list them). The chain keeps history; clients read current state only.

## Caveats

- TapeKit's kernel and gateway, the site store and DomainBinding are upgradeable by TapeOut and **not independently audited** (TapeKit README). The X Layer site contracts match the implementations TAP-10 accepts (read 2026-12-06).
- The activation fee is enforced only by compliant shells showing activated sites; anyone can read the files onchain without it (TAP-10 §6.3).
- `services/src/shared/tapesend.ts status` reads one node. A compliant client (TapeKit) reads several operators at one pinned block.
- The embed snippet in Tools still points at `https://cerebr.xyz/embed/cerebr-widget.js`; the DeWEB copy ships the same file at `/embed/cerebr-widget.js`.
- TapeSend messaging is a separate layer and is not part of this site (see ECOSYSTEM.md).
