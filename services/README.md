# Cerebr services

Two small Node services and an embeddable widget. By default all of them are read-only toward the chain: they
make `eth_call` reads and never hold or ask for a private key. The one exception is opt-in: set `RELAYER_KEY` and
the API settles x402 `exact` payments onchain (see "x402 pay-per-inference" below).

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

## Hosted: cerebr.xyz/v1

The API runs at `https://cerebr.xyz/v1` (for example [`/v1/health`](https://cerebr.xyz/v1/health)) as the
`cerebr-api` container on the same VPS as the site, behind the host nginx (`location /v1/`). It reads X Layer
mainnet with the Accelerate contracts configured (CerebrOracle, CerebrSubscriptions plan 0 as the signal feed)
and offers both x402 schemes: `exact` in USD₮0 through a relayer key that lives only on the VPS, and
`cerebr-txhash` in legacy USDT. Payments go to a dedicated `X402_PAY_TO` that receives nothing else.

Install or update from a bundle on the VPS (repo root): `X402_PAY_TO=0x... bash deploy/api/install.sh`. The
script writes `/opt/cerebr-api/api.env` once (mode 600, secrets generated on the machine, never printed),
builds `deploy/api/Dockerfile`, starts the container on `127.0.0.1:8141` with host networking (so the
rate limit sees real client addresses through `TRUST_PROXY=1`) and adds the nginx block after `nginx -t`.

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
| `GET /v1/x402/ask/:circuitId?bits=` | x402 payment | HTTP 402 `PaymentRequired` until paid, then the `/v1/ask` verdict plus `payment` (see below) |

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

## x402 pay-per-inference

`GET /v1/x402/ask/:circuitId?bits=11001` is the paid twin of `/v1/ask` for AI agents. Without a payment it
answers **HTTP 402** with a standard x402 v2 `PaymentRequired` object, in the body and base64-encoded in
the `PAYMENT-REQUIRED` header. The agent pays and repeats the request with the proof in
`PAYMENT-SIGNATURE` (x402 v2) or `X-PAYMENT` (the v1 name; both are accepted). A paid request returns the
same JSON as `/v1/ask` plus a `payment` object, and a `PAYMENT-RESPONSE` header (also sent as
`X-PAYMENT-RESPONSE`) = base64 `{"success":true,"transaction","network":"eip155:196","payer"}`. The circuit,
the bits and `eval` availability are checked before any payment is asked for, and a payment is consumed
only once the verdict has been computed.

Why two schemes: X Layer USDT (`0x1E4a5963aBFD975d8c9021ce480b42188849D41d`) has EIP-2612 `permit` but no
EIP-3009 `transferWithAuthorization` (no `0xe3ee160e` / `0xcf092995` selector, `authorizationState` reverts),
so the standard x402 `exact` scheme cannot settle in it. USD₮0 (`0x779Ded0c9e1022225f8E0630b35a9b54bE713736`)
does implement EIP-3009 (EIP-712 domain `USD₮0`, version `1`, chain 196). Each `accepts` entry is labelled:

| Scheme | Token | How the agent pays | Offered |
|---|---|---|---|
| `exact` (standard x402, EIP-3009) | USD₮0 | signs a `TransferWithAuthorization` to `payTo`; the server checks the signature, payee, amount, validity window, nonce and balance, computes the verdict, then its relayer broadcasts `transferWithAuthorization` (the server pays the gas) | only when `RELAYER_KEY` is set |
| `cerebr-txhash` (Cerebr fallback, not an x402 standard, best-effort) | USDT | after the 402, transfers at least `amount` USDT to `payTo` from an EOA, signs `extra.sign.message` (tx hash, the 402's nonce, path, bits) with `personal_sign` using the sending key, then sends base64 JSON `{"x402Version":2,"accepted":{"scheme":"cerebr-txhash","network":"eip155:196"},"payload":{"txHash","nonce","signature"}}` in `X-PAYMENT` | always |

`cerebr-txhash` is bound to the payer. Every 402 carries a fresh server nonce in `accepts[].extra.nonce`
(an HMAC over the issue time, randomness, the path `/v1/x402/ask/<id>` and the padded bits; valid for
`X402_NONCE_TTL_SEC`, single use) and the exact message to sign in `extra.sign.message` (build it in code
with `txhashPaymentMessage` from `src/api/x402.ts`). The server recovers the signer and requires a
successful USDT `Transfer` from that signer to `payTo` of at least the price, mined no earlier than the nonce
was issued and at most `X402_MAX_TX_AGE_SEC` ago. Someone who only sees your transfer onchain cannot spend it:
they cannot sign as its sender. Each hash and each nonce buy one verdict and are recorded in `X402_STORE`, so a
restart does not reopen them; a payment that fails (not mined yet, eval error) is not burned and can be retried
with the same proof. It is still best-effort: only EOA payers can sign, and a payer could present an unrelated
transfer it made to `payTo` after the nonce was issued, so **use a dedicated `X402_PAY_TO` that receives nothing
else**. `exact` accepts EOA signatures only; its settlements go through one queue (and viem's nonce manager),
and a payer's in-flight amounts are counted against its balance, so parallel requests cannot overspend.

```sh
# 1. ask: HTTP 402 with the price, payTo, schemes, the nonce and the message to sign
curl -i 'http://127.0.0.1:8790/v1/x402/ask/8?bits=11100'
# 2. pay USDT on X Layer from an EOA, sign extra.sign.message (with <tx hash> filled in) with that key
# 3. present the proof
curl -H "X-PAYMENT: $(printf '{"x402Version":2,"accepted":{"scheme":"cerebr-txhash","network":"eip155:196"},"payload":{"txHash":"0x...","nonce":"...","signature":"0x..."}}' | base64 | tr -d '\n')" 'http://127.0.0.1:8790/v1/x402/ask/8?bits=11100'
```

Env: `X402_PAY_TO` (required, a dedicated address; the route answers 503 without it), `X402_PRICE` (USDT
base units, default `10000` = 0.01 USDT), `X402_MAX_TX_AGE_SEC` (default 3600), `X402_NONCE_TTL_SEC` (default
600), `X402_NONCE_SECRET` (hex, at least 32 bytes, keeps nonces valid across a restart; random per process when
unset), `X402_STORE` (default `./data/x402-used.json`), `X402_PUBLIC_URL` (origin shown in `resource.url`,
default `https://cerebr.xyz`). A malformed value disables x402 with a logged `x402.disabled` warning instead of
stopping the API. `RELAYER_KEY` is the only private key any service reads, and only when you set it: it
enables `exact` and must hold a little OKB for gas. `main.ts` removes it from the process environment once
x402 is built (`createApi` itself never changes `process.env`). Leave it unset to run fully read-only.
`/v1/health` shows the x402 route, its schemes and price.

Tested end to end on a local anvil fork: an `exact` payment moved real fork USD₮0 through
`transferWithAuthorization`, and a USDT transfer hash bought one verdict and was refused the second time. The payer signature and
nonce for `cerebr-txhash` came after that run; `services/test/x402.test.ts` covers them, including the
"spend someone else's transfer" attack from the adversarial review.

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
