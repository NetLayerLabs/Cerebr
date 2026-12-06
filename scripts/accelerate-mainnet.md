# Accelerate: mainnet deploy runbook

For the deployment wallet's owner only.

**Status (2026-12-06):** sections 1 to 4 are done and `app/src/config/contracts.ts` points at the new addresses (5.1); the services environment on the server (5.3) is the owner's to confirm. The five Accelerate contracts are live on X Layer mainnet, deployed from the fresh deployer `0x77365B43967851c7c0a9cC4120af9cA7A024a492` (no powers over them), all Sourcify exact match, treasury `0xc742AdA2872a042dD36D2E706907b4036968960C`:

| Contract | Address |
|---|---|
| CerebrOracle | `0x3b8D605C242329ABfd2b5155179a823B17fb1109` |
| ModelBounty | `0x6725dC804cFdC5719984dB219D65236C69940B76` |
| CerebrSubscriptions (plan 0 signal feed 5 USDT / 30 days, plan 1 hosted keeper 10 USDT / 30 days) | `0x0298006A7d900C677961276042167ab7208A368C` |
| AgentLauncher | `0x7d0D5F1DecC5E37A95Ecfa390D42b314C04d28E1` |
| GuardFactory | `0xA9C1bE1C0bE9D75688B2E33A728f4ce92C3938Fd` |
| Guard policy circuit #39 (step 4) | tape-out tx `0x9dd0e4f8ede3919627a67b3ba50810252c8b754cb5b2515deb8d425ca313fd7f` |

Section 6: RoyaltySplitterFactory is deployed at `0x3E9240cF42aC096591e66572A3D65484a67d95C6` (2026-12-06, `SKIP_BOUNTY=1`, Sourcify exact match). ArenaBounty has **not** been deployed yet.

Every mainnet step is signed by you, in your own terminal, with a hardware wallet (`--ledger`) or a key typed at a prompt (`--interactive`). Never put a private key in a file or an env var.

What gets deployed: CerebrOracle, ModelBounty, CerebrSubscriptions, AgentLauncher and GuardFactory, plus two subscription plans (plan 0: signal feed, 5 USDT a month; plan 1: hosted keeper, 10 USDT a month). All five contracts have no admin and no upgrade path. The oracle's protocol share is 10%, paid to `TREASURY`, which is also the payee of both plans. **Pick TREASURY carefully: it cannot be changed after the deploy.**

Cost: about 9.75M gas in total (from a dry run on a fork), so roughly 0.00025 OKB at 0.02 to 0.025 gwei. The guard policy tape-out adds the TapeOut fee of 0.0013 OKB plus about 0.25M gas.

## 0. Before you start

- `forge build && forge test` are green, and `FORK_XLAYER=1 forge test --match-path test/accelerate/Accelerate.fork.t.sol` passes (7 tests, read-only fork).
- Rehearse the whole flow on a local fork with `scripts/accelerate-local.sh` and the checklist in `ACCELERATE.md`.
- Your deploy wallet holds a little OKB on X Layer (0.01 OKB is plenty).
- Decide `TREASURY` (a wallet or a multisig you control).

## 1. Dry run (simulation only, no transaction is sent)

No `--broadcast`, so forge only simulates against the public RPC and prints the addresses it would deploy to.

```sh
cd ~/Cerebr
MAINNET_DEPLOY=1 \
CONFIRM_MAINNET="I understand this spends real OKB" \
TREASURY=0xYOUR_TREASURY \
forge script script/DeployAccelerate.s.sol \
  --rpc-url https://rpc.xlayer.tech \
  --sender 0xYOUR_DEPLOY_WALLET
```

Check the output:

- It prints `DeployAccelerate: MAINNET mode (real USDT, real OKB gas)` and ends with `SIMULATION COMPLETE`.
- `ACCEL_CHAIN_ID=196`, `ACCEL_CIRCUITS=0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`, `ACCEL_USDT=0x1E4a5963aBFD975d8c9021ce480b42188849D41d`, `ACCEL_USDT_IS_MOCK=0`, and `ACCEL_TREASURY` is your treasury.

The script refuses to run in mainnet mode without both `MAINNET_DEPLOY=1` and the exact `CONFIRM_MAINNET` sentence, on any chain other than 196, with `MOCK_USDT=1`, with a USDT or circuits address other than the real ones, or without `TREASURY`.

## 2. Broadcast (real transactions, you sign)

The same command plus `--broadcast` and your signer. Use `--slow` so each transaction is mined before the next one is sent.

```sh
MAINNET_DEPLOY=1 \
CONFIRM_MAINNET="I understand this spends real OKB" \
TREASURY=0xYOUR_TREASURY \
forge script script/DeployAccelerate.s.sol \
  --rpc-url https://rpc.xlayer.tech \
  --broadcast --slow \
  --ledger --sender 0xYOUR_DEPLOY_WALLET      # or: --interactive (paste the key at the prompt)
```

Save the printed `ACCEL_*` lines. Forge also writes them to `broadcast/DeployAccelerate.s.sol/196/run-latest.json` (no secrets in it).

If it stops halfway, do not run it again blindly: it would deploy a second set. Check `run-latest.json`, then finish the missing steps by hand with `cast send` (for example the `createPlan` calls).

## 3. Verify the source on Sourcify

The repo build must match byte for byte (same `foundry.toml`: solc 0.8.28, optimizer 200 runs, cancun). Replace the addresses with the printed ones:

```sh
RPC=https://rpc.xlayer.tech
C=0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF
U=0x1E4a5963aBFD975d8c9021ce480b42188849D41d
T=0xYOUR_TREASURY

forge verify-contract --verifier sourcify --chain 196 --rpc-url $RPC <ACCEL_ORACLE> src/oracle/CerebrOracle.sol:CerebrOracle \
  --constructor-args $(cast abi-encode "c(address,address,address,uint16)" $C $U $T 1000)
forge verify-contract --verifier sourcify --chain 196 --rpc-url $RPC <ACCEL_BOUNTY> src/bounty/ModelBounty.sol:ModelBounty \
  --constructor-args $(cast abi-encode "c(address,address)" $C $U)
forge verify-contract --verifier sourcify --chain 196 --rpc-url $RPC <ACCEL_SUBSCRIPTIONS> src/subs/CerebrSubscriptions.sol:CerebrSubscriptions \
  --constructor-args $(cast abi-encode "c(address)" $U)
forge verify-contract --verifier sourcify --chain 196 --rpc-url $RPC <ACCEL_LAUNCHER> src/launcher/AgentLauncher.sol:AgentLauncher \
  --constructor-args $(cast abi-encode "c(address)" $C)
forge verify-contract --verifier sourcify --chain 196 --rpc-url $RPC <ACCEL_GUARD_FACTORY> src/guard/GuardFactory.sol:GuardFactory \
  --constructor-args $(cast abi-encode "c(address)" $C)
```

Each should report an exact (full) match at `https://repo.sourcify.dev/contracts/full_match/196/<address>/`. Wallets and agents created later by the factory and launcher can be verified the same way when needed.

Read-only sanity checks (no transaction):

```sh
cast call <ACCEL_ORACLE> 'treasury()(address)' --rpc-url $RPC          # your treasury
cast call <ACCEL_ORACLE> 'PRICE_DELAY()(uint64)' --rpc-url $RPC        # 3600
cast call <ACCEL_BOUNTY> 'CHALLENGE_WINDOW()(uint64)' --rpc-url $RPC   # 3600
cast call <ACCEL_SUBSCRIPTIONS> 'planCount()(uint256)' --rpc-url $RPC  # 2
```

## 4. Tape out the guard policy (REF-only, burns no transistors)

The wallet guardrail's default policy is a 3-input AND made of 2 REFs to circuit #1 (`guardPolicyRefCircuit` in `sdk/src/neuro/guardPolicy.ts`). It burns no NAND, so it works although the transistor cap is sealed. It costs the TapeOut fee (0.0013 OKB) plus gas.

Print the exact transaction (nothing is sent):

```sh
cd sdk && node src/cli/cerebr.ts tapeout guard-policy-ref --json
```

It prints `to` (the Cerebr processor), `value` (`1300000000000000`, the fee) and `data`. Send it from the owner wallet:

```sh
cast send 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF <data> \
  --value 1300000000000000 --rpc-url https://rpc.xlayer.tech --ledger --from 0xYOUR_DEPLOY_WALLET
```

The new circuit id is in the receipt's `TapedOut(circuitId, ...)` event. Check it is a 3-input AND:

```sh
cast call 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF 'circuitInfo(uint256)(uint32,uint32,uint32,uint32)' <id> --rpc-url https://rpc.xlayer.tech   # 3 1 0 4
for x in 0x00 0x03 0x07; do cast call 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF 'eval(uint256,bytes)(bytes)' <id> $x --rpc-url https://rpc.xlayer.tech; done   # 0x00 0x00 0x01
```

## 5. Point the app and services at the new contracts

1. `app/src/config/contracts.ts`, in `XLAYER_CONTRACTS`, replace each line marked `TODO(mainnet deploy)`:
   - `oracle` = `ACCEL_ORACLE`, `bounty` = `ACCEL_BOUNTY`, `subscriptions` = `ACCEL_SUBSCRIPTIONS`, `launcher` = `ACCEL_LAUNCHER`, `guardFactory` = `ACCEL_GUARD_FACTORY`
   - `signalPlanId` = `0n`, `keeperPlanId` = `1n` (the printed `ACCEL_SIGNAL_PLAN_ID` / `ACCEL_KEEPER_PLAN_ID`)
   - `guardPolicy` = the circuit id from step 4, as a bigint (for example `40n`)
2. Run `scripts/accelerate-local.sh stop` first if a local fork was used, so no `app/.env.local` is baked into the build. Then `cd app && npm run build && npm run i18n:check`.
3. Services (`services/README.md`): set `ORACLE_ADDRESS`, `SUBSCRIPTIONS_ADDRESS`, `SIGNAL_PLAN_ID=0` and `RPC_URL=https://rpc.xlayer.tech` in the service environment on the server, plus:
   - `AUTH_SECRET` (hex, at least 32 bytes, for example `openssl rand -hex 32`). Without it the API uses a random secret and every sign-in token stops working on restart.
   - `AUTH_DOMAIN` = the domain users see in the sign-in message (default `cerebr.xyz`).
   - `TRUST_PROXY=1` behind nginx, with `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, so the rate limit is per client and not global.
   - Never set `ALLOW_PRIVATE_WEBHOOKS=1` in production.
   - Any client still sending the old `x-cerebr-address` / `x-cerebr-signature` headers gets 401: sign-in is now `GET /v1/auth/nonce`, sign, `POST /v1/auth`, then `Authorization: Bearer <token>`.
4. Add the five addresses, the deploy and tape-out transactions and the Sourcify links to `ACCELERATE.md` (and change its "Nothing in this document is deployed" line), then to `README.md`.

## 6. Extras: ArenaBounty and RoyaltySplitterFactory (`script/DeployExtras.s.sol`)

A separate script, so the Accelerate deploy above is untouched. Both contracts have no admin and no upgrade path. The script never funds the bounty; funding is step 6.4, from the team wallet, and is disclosed.

Before you start: `forge test` is green, `FORK_XLAYER=1 forge test --match-path test/standout/Standout.fork.t.sol` passes (4 tests, read-only fork), and you rehearsed with `scripts/accelerate-local.sh` (it runs the same script on a fork).

Decide two values:

- `FIRST_ELIGIBLE_GAME_ID`: leave it unset (0) and the contract uses `arena.gameCount() + 1` at deploy time, so only games started after the deploy count. A value at or below the current game count is refused.
- `EXPIRES_AT`: unix seconds of the claim deadline (default: now + 30 days). After it, an unclaimed pot goes back to its funders, each taking exactly what it put in. Pick a date after the judging period.

### 6.1 Dry run (no transaction)

```sh
MAINNET_DEPLOY=1 \
CONFIRM_MAINNET="I understand this spends real OKB" \
ORACLE=0x3b8D605C242329ABfd2b5155179a823B17fb1109 \
EXPIRES_AT=<unix seconds> \
forge script script/DeployExtras.s.sol \
  --rpc-url https://rpc.xlayer.tech \
  --sender 0xYOUR_DEPLOY_WALLET
```

Check: `DeployExtras: MAINNET mode (real OKB gas)`, `SIMULATION COMPLETE`, `ACCEL_ARENA=0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD`, `ACCEL_BOUNTY_USDT=0x1E4a5963aBFD975d8c9021ce480b42188849D41d`, `ACCEL_BOUNTY_USDT_IS_MOCK=0`, `ACCEL_ORACLE` is the live CerebrOracle, and `ACCEL_ARENA_BOUNTY_FIRST_GAME` / `ACCEL_ARENA_BOUNTY_EXPIRES_AT` are what you want. In mainnet mode the script refuses any arena or USDT other than the real ones, and an `ORACLE` that is not on the Cerebr processor with X Layer USDT. `SKIP_BOUNTY=1` or `SKIP_ROYALTY=1` deploys only the other contract.

### 6.2 Broadcast (you sign)

The same command plus `--broadcast --slow --ledger` (or `--interactive`). Save the printed `ACCEL_ARENA_BOUNTY`, `ACCEL_ARENA_BOUNTY_FIRST_GAME`, `ACCEL_ARENA_BOUNTY_EXPIRES_AT` and `ACCEL_ROYALTY_FACTORY` lines.

### 6.3 Verify on Sourcify

```sh
RPC=https://rpc.xlayer.tech
A=0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD
U=0x1E4a5963aBFD975d8c9021ce480b42188849D41d
O=0x3b8D605C242329ABfd2b5155179a823B17fb1109

# firstEligibleGameId as the CONSTRUCTOR saw it: the FIRST_ELIGIBLE_GAME_ID you passed (0 when unset), not the printed resolved id
forge verify-contract --verifier sourcify --chain 196 --rpc-url $RPC <ACCEL_ARENA_BOUNTY> src/arena/ArenaBounty.sol:ArenaBounty \
  --constructor-args $(cast abi-encode "c(address,address,uint256,uint64)" $A $U <FIRST_ELIGIBLE_GAME_ID or 0> <ACCEL_ARENA_BOUNTY_EXPIRES_AT>)
forge verify-contract --verifier sourcify --chain 196 --rpc-url $RPC <ACCEL_ROYALTY_FACTORY> src/royalty/RoyaltySplitterFactory.sol:RoyaltySplitterFactory \
  --constructor-args $(cast abi-encode "c(address)" $O)
```

Each should be an exact match at `https://repo.sourcify.dev/contracts/full_match/196/<address>/`. A splitter created later by the factory verifies the same way: `src/royalty/RoyaltySplitter.sol:RoyaltySplitter` with `c(address,uint256,address,uint16)` = oracle, circuit id, manager, royaltyBps.

Read-only checks:

```sh
cast call <ACCEL_ARENA_BOUNTY> 'firstEligibleGameId()(uint256)' --rpc-url $RPC   # arena gameCount + 1 at deploy
cast call <ACCEL_ARENA_BOUNTY> 'expiresAt()(uint64)' --rpc-url $RPC
cast call <ACCEL_ARENA_BOUNTY> 'arena()(address)' --rpc-url $RPC                 # 0xD984…62BD
cast call <ACCEL_ARENA_BOUNTY> 'usdt()(address)' --rpc-url $RPC                  # 0x1E4a…D41d
cast call <ACCEL_ROYALTY_FACTORY> 'oracle()(address)' --rpc-url $RPC             # the CerebrOracle
```

### 6.4 Fund the bounty from the team wallet, and disclose it

Approve exactly the amount, then fund (USDT has 6 decimals: 100 USDT = 100000000):

```sh
cast send 0x1E4a5963aBFD975d8c9021ce480b42188849D41d 'approve(address,uint256)' <ACCEL_ARENA_BOUNTY> 100000000 \
  --rpc-url https://rpc.xlayer.tech --ledger --from 0xTEAM_WALLET
cast send <ACCEL_ARENA_BOUNTY> 'fund(uint256)' 100000000 --rpc-url https://rpc.xlayer.tech --ledger --from 0xTEAM_WALLET
cast call <ACCEL_ARENA_BOUNTY> 'pot()(uint256)' --rpc-url https://rpc.xlayer.tech
```

Always use `fund`, never a plain USDT transfer: only `fund` records the contribution, and only recorded contributions can be withdrawn after the deadline. The `Funded` event is public and the bounty page lists funders.

Disclosure, in the announcement (X, Telegram) and the submission: the pot is funded by the Cerebr team wallet `0xTEAM_WALLET` (link the `fund` transaction); the contract has no owner and nobody can take the pot back before the deadline; only games #`<first eligible>` and later count; one winner takes the whole pot, paid to the game's player; the arena bot's policy was checked against every possible game offline and is not expected to lose, so this is a challenge to find a flaw onchain; if nobody wins by `<deadline>`, the team withdraws its contribution with `withdraw()`.

After the deadline, if nobody won: `cast send <ACCEL_ARENA_BOUNTY> 'withdraw()' --rpc-url https://rpc.xlayer.tech --ledger --from 0xTEAM_WALLET`.

### 6.5 Point the app at them

In `app/src/config/contracts.ts`, `XLAYER_CONTRACTS`: `arenaBounty` = `ACCEL_ARENA_BOUNTY` and `royaltyFactory` = `ACCEL_ROYALTY_FACTORY` (the two lines marked `TODO(mainnet deploy)`). Run `scripts/accelerate-local.sh stop` if a fork was used, then `cd app && npm run build && npm run i18n:check`. Add both addresses, the deploy and funding transactions and the Sourcify links to `ACCELERATE.md`.

## Interfaces that changed after the review (for integrators)

- `CerebrOracle.ask(uint256 circuitId, bytes inputs, uint256 maxPrice)`: reverts `PriceAboveMax(price, maxPrice)` when the current price is higher. Pass the price you showed the user.
- `CerebrOracle.setPrice`: a lower price applies at once; a higher one takes effect `PRICE_DELAY` (1 hour) later. `pendingPriceOf(id) returns (uint256 price, uint64 effectiveAt)` shows a scheduled increase (0, 0 when none). `priceOf(id)` is always the price an ask pays right now.
- `ModelBounty.post(nIn, nOut, maxGates, inputs[], expected[], reward, deadline, spec)`: requires `caseCount * (50,000 + maxGates * 2,500) <= 30,000,000`.
- `ModelBounty.commit(bountyId, commitment, refBound)` with `commitment = keccak256(abi.encode(bountyId, keccak256(netlist), solver, salt))`, committed before tape-out; `reveal(bountyId, circuitId, salt)`; `finalize(bountyId)` after the 1-hour `CHALLENGE_WINDOW` credits the reward to the winner instead of sending it, and `refund(bountyId)` credits the poster; either then calls `claim(address to) returns (uint256)` to withdraw everything credited to them to any recipient (`claimable(account)` shows the balance; event `Claimed(account, to, amount)`). The poster cannot commit to or reveal on its own bounty (`PosterCannotSolve`). `bounty(id)` now also returns `maxGates`; new views `challenge(id)`, `status(id)`, `netlistHashOf(circuitId)`, `commits(id, solver, commitment)`, `claimable(account)`. Removed: the `revealed(id, circuitId)` view and the `RefsRevealedCircuit` error.
- `GuardFactory.create(operator, policyCircuit, token, perTxCap, dailyCap)`; `GuardedWallet.setCaps(token, perTxCap, dailyCap)`, `clearCaps(token)`, `caps(token)`, `spent24h(token)`, `windowResetsAt(token)`. The daily cap is a rolling window of 25 hourly buckets (`BUCKETS() == 25`): a spend counts for at least 24 and less than 25 hours, so the spends in any 24-hour span never exceed the cap. A token without caps is blocked.
- Signal API: the daily `cerebr-signal:<date>` signature is gone. `GET /v1/auth/nonce?address=` returns a single-use EIP-4361 message (valid 5 minutes) whose nonce is stateless (HMAC-signed with `AUTH_SECRET`, bound to the address); `POST /v1/auth {"message","signature"}` returns a 1-hour bearer token, and only then is the nonce marked used, so a failed attempt can be retried with the same message. Nonces issued before the API process started are refused (the used-set lives in memory), so a sign-in in flight during a restart has to fetch a new nonce. A duplicate webhook registration returns 409 without the secret; `POST /v1/webhooks/:id/rotate` issues a new one.
