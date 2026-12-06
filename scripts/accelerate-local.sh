#!/usr/bin/env bash
# Cerebr Accelerate: one-command LOCAL fork setup for the Models and Tools tabs.
#
#   scripts/accelerate-local.sh          start (or reuse) an anvil fork of X Layer, deploy the Accelerate contracts and
#                                        the extras (ArenaBounty, RoyaltySplitterFactory), fund, write app/.env.local
#   scripts/accelerate-local.sh stop     stop the anvil this script started and remove app/.env.local
#
# Safety: every write goes to http://127.0.0.1:$PORT (localhost only; PORT defaults to 8545) and is signed with anvil's PUBLIC
# test keys. https://rpc.xlayer.tech is only the read-only fork source. The deploy script itself also refuses
# to run unless the node identifies as anvil. No .env file is read.
#
# Options (env):
#   SKIP_GUARD_POLICY=1   do not tape out the REF-only 3-input AND guard policy on the fork
#   SKIP_DEMO=1           do not move circuit #1 (AND) to account 1 or set its oracle price
#   SKIP_EXTRAS=1         do not deploy ArenaBounty / RoyaltySplitterFactory (script/DeployExtras.s.sol)
#   BOUNTY_FUND=50        fork USDT that account 0 puts into the arena bounty pot (0 = leave it empty)
#   USDT_EACH=10000       USDT given to each of anvil accounts 0, 1, 2
#   PORT=8545             local anvil port (use another one if 8545 is taken)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8545}"
[[ "$PORT" =~ ^[0-9]+$ ]] || { echo "PORT must be a number"; exit 1; }
RPC="http://127.0.0.1:$PORT"             # every write goes here (localhost only), nowhere else
FORK_URL="https://rpc.xlayer.tech"       # read-only fork source
STATE_DIR="${TMPDIR:-/tmp}/cerebr-accelerate"
PID_FILE="$STATE_DIR/anvil.pid"
ENV_OUT="$ROOT/app/.env.local"

# anvil's well-known default test accounts (public keys, worthless outside a local node)
PK0="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
PK1="0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
ACC=(0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC)

CIRCUITS="0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF"
USDT="0x1E4a5963aBFD975d8c9021ce480b42188849D41d"
USDT_EACH="${USDT_EACH:-10000}"

mkdir -p "$STATE_DIR"
say() { printf '\n== %s\n' "$*"; }
lcast() { cast "$@" --rpc-url "$RPC"; }   # cast against the local fork only

if [[ "${1:-}" == "stop" ]]; then
  if [[ -f "$PID_FILE" ]] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then kill "$(cat "$PID_FILE")"; echo "anvil stopped"; fi
  rm -f "$PID_FILE"
  if [[ -f "$ENV_OUT" ]] && grep -q 'written by scripts/accelerate-local.sh' "$ENV_OUT"; then rm -f "$ENV_OUT"; echo "removed app/.env.local"; fi
  exit 0
fi

for bin in anvil cast forge node; do command -v "$bin" >/dev/null || { echo "missing: $bin (install Foundry and Node 22+)"; exit 1; }; done

# ---------------------------------------------------------------- 1. anvil fork
if cast client --rpc-url "$RPC" >/dev/null 2>&1; then
  say "Reusing the node already running on $RPC"
else
  say "Starting anvil (fork of X Layer, chain id 196) on $RPC"
  anvil --fork-url "$FORK_URL" --chain-id 196 --host 127.0.0.1 --port "$PORT" >"$STATE_DIR/anvil.log" 2>&1 &
  echo $! >"$PID_FILE"
  for _ in $(seq 1 60); do cast client --rpc-url "$RPC" >/dev/null 2>&1 && break; sleep 0.5; done
fi
CLIENT="$(cast client --rpc-url "$RPC")"
[[ "$CLIENT" == anvil* ]] || { echo "refusing: $RPC is '$CLIENT', not anvil"; exit 1; }
[[ "$(lcast chain-id)" == "196" ]] || { echo "refusing: the fork must keep chain id 196 (anvil --chain-id 196)"; exit 1; }
[[ "$(lcast code "$CIRCUITS")" != "0x" ]] || { echo "the node is not a fork of X Layer (no circuits contract)"; exit 1; }

# ---------------------------------------------------------------- 2. find the USDT balance slot (fork only)
# USDT's balances mapping slot is found by trial on the fork: for each candidate slot s, write a marker to
# keccak256(abi.encode(account0, s)) with anvil_setStorageAt and check balanceOf(account0). Wrong guesses are
# restored. Candidates: plain slots 0..20 and the OpenZeppelin v5 ERC20 namespaced slot.
say "Locating the USDT balance slot on the fork"
CANDIDATES=($(seq 0 20) 0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00)
MARK=$((USDT_EACH * 1000000))
MARK_HEX="$(cast to-uint256 "$MARK")"
SLOT=""
for s in "${CANDIDATES[@]}"; do
  key="$(cast index address "${ACC[0]}" "$s")"
  old="$(lcast storage "$USDT" "$key")"
  lcast rpc anvil_setStorageAt "$USDT" "$key" "$MARK_HEX" >/dev/null
  bal="$(lcast call "$USDT" 'balanceOf(address)(uint256)' "${ACC[0]}" | awk '{print $1}')"
  if [[ "$bal" == "$MARK" ]]; then SLOT="$s"; break; fi
  lcast rpc anvil_setStorageAt "$USDT" "$key" "$old" >/dev/null
done

MOCK=0
if [[ -n "$SLOT" ]]; then
  echo "USDT balances live at mapping slot $SLOT"
else
  echo "Could not find the USDT balance slot: deploying a MockUSDT instead"
  MOCK=1
fi

# ---------------------------------------------------------------- 3. deploy the Accelerate contracts
say "Deploying CerebrOracle, ModelBounty, CerebrSubscriptions, AgentLauncher, GuardFactory to the fork"
cd "$ROOT"
OUT="$(LOCAL_FORK=1 MOCK_USDT=$MOCK forge script script/DeployAccelerate.s.sol --rpc-url "$RPC" --broadcast --private-key "$PK0" 2>&1)" || { echo "$OUT"; exit 1; }
get() { printf '%s\n' "$OUT" | sed -n "s/.*$1=\([^ ]*\).*/\1/p" | tail -1; }
USDT_ADDR="$(get ACCEL_USDT)"
ORACLE="$(get ACCEL_ORACLE)"; BOUNTY="$(get ACCEL_BOUNTY)"; SUBS="$(get ACCEL_SUBSCRIPTIONS)"
LAUNCHER="$(get ACCEL_LAUNCHER)"; GUARD_FACTORY="$(get ACCEL_GUARD_FACTORY)"
SIGNAL_PLAN="$(get ACCEL_SIGNAL_PLAN_ID)"; KEEPER_PLAN="$(get ACCEL_KEEPER_PLAN_ID)"
[[ -n "$ORACLE" && -n "$GUARD_FACTORY" ]] || { echo "$OUT"; echo "deploy output not understood"; exit 1; }

# ---------------------------------------------------------------- 4. fund accounts 0..2 with USDT
say "Giving ${USDT_EACH} USDT to anvil accounts 0, 1, 2"
for a in "${ACC[@]}"; do
  if [[ "$MOCK" == 1 ]]; then
    lcast send "$USDT_ADDR" 'mint(address,uint256)' "$a" "$MARK" --private-key "$PK0" >/dev/null
  else
    lcast rpc anvil_setStorageAt "$USDT_ADDR" "$(cast index address "$a" "$SLOT")" "$MARK_HEX" >/dev/null
  fi
  echo "  $a: $(lcast call "$USDT_ADDR" 'balanceOf(address)(uint256)' "$a" | awk '{print $1}') (6 decimals)"
done

# ---------------------------------------------------------------- 5. guard policy (REF-only, burns no transistors)
GUARD_POLICY=""
if [[ "${SKIP_GUARD_POLICY:-0}" != 1 ]]; then
  say "Taping out the 3-input AND guard policy (2 REFs on circuit #1, no transistors) on the fork"
  CALLDATA="$(cd "$ROOT/sdk" && node src/cli/cerebr.ts tapeout guard-policy-ref --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).data))')"
  FEE="$(lcast call "$CIRCUITS" 'TAPEOUT_FEE()(uint256)' | awk '{print $1}')"
  lcast send "$CIRCUITS" "$CALLDATA" --value "$FEE" --private-key "$PK0" >/dev/null
  GUARD_POLICY="$(lcast call "$CIRCUITS" 'nextId()(uint256)' | awk '{print $1}')"
  echo "  guard policy = circuit #$GUARD_POLICY, circuitInfo: $(lcast call "$CIRCUITS" 'circuitInfo(uint256)(uint32,uint32,uint32,uint32)' "$GUARD_POLICY" | tr '\n' ' ')"
fi

# ---------------------------------------------------------------- 6. demo creator (fork only)
# Moves circuit #1 (AND) to anvil account 1 on the fork, so one browser account can be a creator: set a
# price, receive paid asks, see earnings, and solve a 2-input AND bounty. Done by impersonating the owner.
if [[ "${SKIP_DEMO:-0}" != 1 ]]; then
  say "Demo creator: circuit #1 (AND) to account 1, oracle price 0.01 USDT"
  OWNER1="$(lcast call "$CIRCUITS" 'ownerOf(uint256)(address)' 1)"
  if [[ "$(echo "$OWNER1" | tr A-F a-f)" != "$(echo "${ACC[1]}" | tr A-F a-f)" ]]; then
    lcast rpc anvil_setBalance "$OWNER1" 0x8AC7230489E80000 >/dev/null
    lcast rpc anvil_impersonateAccount "$OWNER1" >/dev/null
    lcast send "$CIRCUITS" 'transferFrom(address,address,uint256)' "$OWNER1" "${ACC[1]}" 1 --from "$OWNER1" --unlocked >/dev/null
    lcast rpc anvil_stopImpersonatingAccount "$OWNER1" >/dev/null
  fi
  lcast send "$ORACLE" 'setPrice(uint256,uint256)' 1 10000 --private-key "$PK1" >/dev/null
  # A price increase takes effect PRICE_DELAY (1 hour) later: fast-forward the fork so the demo price is live.
  lcast rpc evm_increaseTime 3601 >/dev/null
  lcast rpc evm_mine >/dev/null
  echo "  owner of #1: $(lcast call "$CIRCUITS" 'ownerOf(uint256)(address)' 1), price: $(lcast call "$ORACLE" 'priceOf(uint256)(uint256)' 1 | awk '{print $1}')"
fi

# ---------------------------------------------------------------- 7. extras: ArenaBounty + RoyaltySplitterFactory
ARENA="0xD984b3D13603AB51af02ddFFaa1FD86bE8c162BD"
ARENA_BOUNTY=""; ROYALTY_FACTORY=""
if [[ "${SKIP_EXTRAS:-0}" != 1 ]]; then
  # Only games started after the deploy can win the prize: the first eligible game is the arena's next id.
  NEXT_GAME=$(( $(lcast call "$ARENA" 'gameCount()(uint256)' | awk '{print $1}') + 1 ))
  say "Deploying ArenaBounty (games #$NEXT_GAME and later) and RoyaltySplitterFactory (oracle $ORACLE) to the fork"
  XOUT="$(LOCAL_FORK=1 ACCEL_USDT="$USDT_ADDR" FIRST_ELIGIBLE_GAME_ID="$NEXT_GAME" ORACLE="$ORACLE" \
    forge script script/DeployExtras.s.sol --rpc-url "$RPC" --broadcast --private-key "$PK0" 2>&1)" || { echo "$XOUT"; exit 1; }
  xget() { printf '%s\n' "$XOUT" | sed -n "s/.*$1=\([^ ]*\).*/\1/p" | tail -1; }
  ARENA_BOUNTY="$(xget ACCEL_ARENA_BOUNTY)"; ROYALTY_FACTORY="$(xget ACCEL_ROYALTY_FACTORY)"
  [[ -n "$ARENA_BOUNTY" && -n "$ROYALTY_FACTORY" ]] || { echo "$XOUT"; echo "extras deploy output not understood"; exit 1; }
  echo "  ArenaBounty            $ARENA_BOUNTY (expires $(xget ACCEL_ARENA_BOUNTY_EXPIRES_AT))"
  echo "  RoyaltySplitterFactory $ROYALTY_FACTORY"
  BOUNTY_FUND="${BOUNTY_FUND:-50}"
  [[ "$BOUNTY_FUND" =~ ^[0-9]+$ ]] || { echo "BOUNTY_FUND must be a whole number of USDT"; exit 1; }
  if [[ "$BOUNTY_FUND" != 0 ]]; then
    say "Funding the arena bounty with $BOUNTY_FUND fork USDT from account 0"
    AMT=$((BOUNTY_FUND * 1000000))
    lcast send "$USDT_ADDR" 'approve(address,uint256)' "$ARENA_BOUNTY" "$AMT" --private-key "$PK0" >/dev/null
    lcast send "$ARENA_BOUNTY" 'fund(uint256)' "$AMT" --private-key "$PK0" >/dev/null
    echo "  pot: $(lcast call "$ARENA_BOUNTY" 'pot()(uint256)' | awk '{print $1}') (6 decimals)"
  fi
fi

# ---------------------------------------------------------------- 8. app/.env.local
say "Writing app/.env.local"
{
  echo "# written by scripts/accelerate-local.sh for a LOCAL anvil fork. Remove with: scripts/accelerate-local.sh stop"
  echo "# Do not build for production with this file present (it points the app at localhost)."
  echo "VITE_RPC_196=$RPC"
  [[ "$MOCK" == 1 ]] && echo "VITE_USDT_196=$USDT_ADDR"
  echo "VITE_ORACLE_196=$ORACLE"
  echo "VITE_BOUNTY_196=$BOUNTY"
  echo "VITE_SUBS_196=$SUBS"
  echo "VITE_LAUNCHER_196=$LAUNCHER"
  echo "VITE_GUARD_FACTORY_196=$GUARD_FACTORY"
  echo "VITE_SIGNAL_PLAN_196=$SIGNAL_PLAN"
  echo "VITE_KEEPER_PLAN_196=$KEEPER_PLAN"
  [[ -n "$GUARD_POLICY" ]] && echo "VITE_GUARD_POLICY_196=$GUARD_POLICY"
  [[ -n "$ARENA_BOUNTY" ]] && echo "VITE_ARENA_BOUNTY_196=$ARENA_BOUNTY"
  [[ -n "$ROYALTY_FACTORY" ]] && echo "VITE_ROYALTY_FACTORY_196=$ROYALTY_FACTORY"
  true
} >"$ENV_OUT"
cat "$ENV_OUT"

cat <<EOF

== Ready. Everything above lives only in the local fork.
  App:       cd app && npm run dev        (then open http://localhost:5173/app/#models)
  API:       cd services && RPC_URL=$RPC SUBSCRIPTIONS_ADDRESS=$SUBS SIGNAL_PLAN_ID=$SIGNAL_PLAN ORACLE_ADDRESS=$ORACLE ALLOW_PRIVATE_WEBHOOKS=1 npm run api
  Wallet:    add network "X Layer (fork)": RPC $RPC, chain id 196, symbol OKB
             import anvil account 0 key $PK0  (buyer, plan payee)
             import anvil account 1 key $PK1  (creator of circuit #1)
  Stop:      scripts/accelerate-local.sh stop
EOF
