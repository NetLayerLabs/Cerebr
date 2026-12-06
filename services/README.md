# Cerebr services

Two small Node services and an embeddable widget. All of them are read-only toward the chain: they make
`eth_call` reads and never hold or ask for a private key.

| Part | Path | What it does |
|---|---|---|
| Telegram bot | `src/bot` | `/ask`, `/risk`, `/spam`, `/train`, `/help`, plus optional group moderation |
| HTTP API | `src/api` | free `eval` passthrough, model cards, the paid signal feed and webhooks |
| Widget | `../app/public/embed/cerebr-widget.js` | one `<script>` tag that shows a circuit's live verdict |

Node 24.12 or newer runs the TypeScript directly (no build step), like `agent/`.

```sh
cd services
npm install
npm test          # node --test, no network needed
npx tsc --noEmit  # typecheck
```

Bits are always written in **pin order, pin 0 first**: `11001` sets pins 0, 1 and 4. TapeOut packs them
LSB-first, so `11001` is the eval input byte `0x13`.

## Against a local anvil fork (recommended first)

```sh
anvil --fork-url https://rpc.xlayer.tech --chain-id 196 --port 8545
```

The fork has every TapeOut contract, the catalog circuits and CerebrAgent. Deploy the new contracts
(CerebrOracle, CerebrSubscriptions) to the fork with their `forge script`, using an anvil test key, then
point the services at it:

```sh
# API
RPC_URL=http://127.0.0.1:8545 \
SUBSCRIPTIONS_ADDRESS=0x...fork-address SIGNAL_PLAN_ID=1 ORACLE_ADDRESS=0x...fork-address \
ALLOW_PRIVATE_WEBHOOKS=1 PORT=8790 npm run api

curl 'http://127.0.0.1:8790/v1/health'
curl 'http://127.0.0.1:8790/v1/ask/8?bits=11100'   # Go/No-Go neuron, calm + active + rested: Go
curl 'http://127.0.0.1:8790/v1/models/8'
```

Paid signal feed, end to end on the fork:

1. With an anvil account, create a plan and subscribe on the fork's CerebrSubscriptions (fund the
   account with fork USDT by impersonating a holder, or use a mock USDT).
2. Sign in with that account (a fresh nonce each time; with Foundry and jq):
   ```sh
   API=http://127.0.0.1:8790
   MSG=$(curl -s "$API/v1/auth/nonce?address=<that address>" | jq -r .message)
   SIG=$(cast wallet sign --private-key <anvil test key> "$MSG")
   TOKEN=$(jq -n --arg m "$MSG" --arg s "$SIG" '{message:$m,signature:$s}' \
     | curl -s -X POST -H 'content-type: application/json' -d @- "$API/v1/auth" | jq -r .token)
   curl -H "authorization: Bearer $TOKEN" "$API/v1/signal"
   ```
3. Register a webhook (a local listener works because `ALLOW_PRIVATE_WEBHOOKS=1`):
   ```sh
   curl -X POST -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" \
     -d '{"url":"http://127.0.0.1:9000/hook"}' "$API/v1/webhooks"
   ```
   Then run the agent keeper against the fork (`agent/`, `NETWORK=fork`, an anvil key) so CerebrAgent
   records a new decision; the poller POSTs it to the hook within `POLL_SEC`.

Bot on the fork: create a test bot with @BotFather, then

```sh
TELEGRAM_BOT_TOKEN=... RPC_URL=http://127.0.0.1:8545 npm run bot
```

and send it `/ask 8 1 1 1 0 0`, `/spam FREE AIRDROP claim now`, `/train 00:0 01:0 10:0 11:1`. Missing
`/ask` bits are 0 (the API pads the same way). `/train` takes at most 64 examples of 12 bits (1024
characters) and runs at most 3 times per user and 30 times overall per minute. For
moderation, add the bot to a test group with `MODERATION=1` (warn only) or `MODERATION_DELETE=1`
(delete; the bot needs admin rights to delete).

## Against mainnet, read-only

Leave `RPC_URL` unset (defaults to `https://rpc.xlayer.tech`). Everything stays `eth_call`:

```sh
npm run api                      # /v1/ask and /v1/models work at once
TELEGRAM_BOT_TOKEN=... npm run bot
```

`/v1/signal` and `/v1/webhooks` answer 503 until `SUBSCRIPTIONS_ADDRESS` and `SIGNAL_PLAN_ID` point at a
deployed CerebrSubscriptions plan. Model cards show `priceUsdtBaseUnits` and `stats` once
`ORACLE_ADDRESS` is set.

## API reference

| Route | Auth | Response |
|---|---|---|
| `GET /v1/health` | none | status, the sign-in domain and steps, which contracts are configured |
| `GET /v1/auth/nonce?address=` | none | `nonce` and the exact `message` to sign (valid 5 minutes, single use) |
| `POST /v1/auth` `{"message","signature"}` | none | `token` (Bearer, valid 1 hour), `address`, `expiresAt` |
| `GET /v1/ask/:circuitId?bits=` | none | `inputsHex`, `outputsHex`, `outputBits` from `eval()` |
| `GET /v1/models/:circuitId` | none | `nIn`, `nOut`, `nState`, `gates`, `owner`, `priceUsdtBaseUnits` (USDT, 6 decimals), `stats` |
| `GET /v1/signal` | subscriber | latest CerebrAgent decision: `seq`, `verdict`, `pins`, `basefeeWei`, `replay` |
| `POST /v1/webhooks` `{"url"}` | subscriber | `id`, `secret` (shown once); 409 with the `id` and no secret if the url is already yours |
| `POST /v1/webhooks/:id/rotate` | subscriber | a new `secret` for one of your hooks (shown once; the old one stops working) |
| `GET /v1/webhooks` | subscriber | your hooks (no secrets) |
| `DELETE /v1/webhooks/:id` | subscriber | removes one of your hooks |

**Subscriber auth.** Sign-In with Ethereum (EIP-4361):

1. `GET /v1/auth/nonce?address=<addr>` returns a single-use nonce and the message to sign. It names the
   domain (`AUTH_DOMAIN`, default `cerebr.xyz`), your address, chain ID 196, the nonce, the issued-at time
   and an expiration at most 5 minutes later.
2. `personal_sign` that message (EIP-191; smart-contract wallets work too, ERC-1271 via viem) and send
   `POST /v1/auth {"message","signature"}`. You may build your own EIP-4361 message with a SIWE library as
   long as it uses the issued nonce, the same domain and address, chain 196 and an expiration at most 5
   minutes after issued-at. The nonce is consumed by the first attempt, so a signature works once.
3. Send `Authorization: Bearer <token>` on `/v1/signal` and `/v1/webhooks`. The token is bound to your
   address, signed with HMAC-SHA256 under `AUTH_SECRET` and expires after 1 hour; then sign in again.

The subscription is checked onchain on every request: the address must have
`CerebrSubscriptions.isActive(SIGNAL_PLAN_ID, address)`. Errors: 401 missing, bad or expired token (or a
bad, reused or expired sign-in), 402 no active subscription, 503 not configured. Set `AUTH_SECRET` (hex, at
least 32 bytes, e.g. `openssl rand -hex 32`) in production; without it a random secret is used and tokens
stop working when the process restarts.

**Webhooks.** Each delivery is a `POST` with body `{"type":"cerebr.signal","decision":{...}}` and headers
`x-cerebr-seq` and `x-cerebr-signature` = hex HMAC-SHA256(secret, raw body). Only https URLs on public
hosts are accepted. At delivery the host is resolved once, every answer is checked against the private and
special ranges (RFC 1918, loopback, link local, CGNAT, 192.0.0.0/24, 198.18.0.0/15, the TEST-NETs,
multicast, IPv6 unique local, link local, site local fec0::/10, NAT64 64:ff9b::/96, IPv4-mapped, 6to4,
Teredo), and the socket connects to exactly that checked address, so DNS rebinding cannot reach an
internal service. Redirects are never followed. A hook is delivered only while its
owner's subscription is active, and is dropped after 20 failures in a row. At most 5 hooks per address.
On its first run the poller only records the latest decision; it never replays history.

Requests are rate limited to 120 per minute per client IP (IPv6 per /64), each client in its own
window. Put the API behind a reverse proxy with TLS in production. Behind nginx on the same host, set
`TRUST_PROXY=1` and `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`: the API then takes the
last `X-Forwarded-For` entry, and only when the connection comes from loopback, so a remote client cannot
spoof it. Without `TRUST_PROXY=1` the header is ignored.

## Widget

```html
<script src="https://cerebr.xyz/embed/cerebr-widget.js" data-circuit="8" data-inputs="11001" data-theme="dark"></script>
```

Options: `data-labels="No-Go,Go"`, `data-refresh="60"` (seconds, at least 15), `data-rpc` (https, or a
local `http://127.0.0.1:8545` fork), `data-circuits`. It reads `circuitInfo` and `eval` with raw
JSON-RPC, renders inside a shadow root with `textContent` only, and has no dependencies. Try it locally:

```sh
cd app && npm run dev   # then open http://localhost:5173/embed/demo.html
```

To test against the fork, add `data-rpc="http://127.0.0.1:8545"` to the script tags in `demo.html`.
