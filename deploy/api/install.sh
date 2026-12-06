#!/usr/bin/env bash
# Installs or updates the Cerebr API (cerebr.xyz/v1) on the VPS. Run from the unpacked bundle (repo root):
#   X402_PAY_TO=0x... bash deploy/api/install.sh
# It only touches: the cerebr-api container, /opt/cerebr-api, and a `location /v1/` block in the existing
# cerebr.xyz nginx site (backed up first; `nginx -t` before any reload, rolled back if the check fails).
# Secrets (AUTH_SECRET, X402_NONCE_SECRET, RELAYER_KEY) are generated once on the VPS into
# /opt/cerebr-api/api.env (mode 600) and never printed. The relayer only pays gas for x402 `exact`
# (USD₮0) settlements: fund its address with a little OKB. Unfunded, `exact` fails safely (no verdict, no charge).
set -euo pipefail
DOMAIN=cerebr.xyz
SITE=/etc/nginx/sites-available/$DOMAIN
DIR=/opt/cerebr-api
ENVF=$DIR/api.env
PORT=8141
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*"; exit 1; }

say "1/5 Checks (read-only)"
command -v docker >/dev/null || stop "Docker is not installed."
command -v nginx >/dev/null || stop "nginx is not installed."
command -v openssl >/dev/null || stop "openssl is not installed."
[ -f "$SITE" ] || stop "$SITE not found: install cerebr.xyz first (deploy/install.sh)."
if ss -Hltn "( sport = :$PORT )" | grep -q . && ! docker ps --format '{{.Names}}' | grep -qx cerebr-api; then
  stop "Port $PORT is used by something else."
fi
nginx -t 2>&1 | tail -1

say "2/5 Config in $ENVF"
mkdir -p "$DIR/data"
chown 1000:1000 "$DIR/data" # the image runs as user node (uid 1000)
if [ ! -f "$ENVF" ]; then
  [[ "${X402_PAY_TO:-}" =~ ^0x[0-9a-fA-F]{40}$ ]] || stop "Set X402_PAY_TO=0x... (a dedicated address that receives nothing else)."
  ( umask 077
    cat > "$ENVF" <<EOF
# Cerebr API config. Secrets below were generated on this machine; keep this file mode 600.
ORACLE_ADDRESS=0x3b8D605C242329ABfd2b5155179a823B17fb1109
SUBSCRIPTIONS_ADDRESS=0x0298006A7d900C677961276042167ab7208A368C
SIGNAL_PLAN_ID=0
TRUST_PROXY=1
AUTH_DOMAIN=$DOMAIN
X402_PUBLIC_URL=https://$DOMAIN
X402_PAY_TO=$X402_PAY_TO
X402_PRICE=10000
AUTH_SECRET=$(openssl rand -hex 32)
X402_NONCE_SECRET=$(openssl rand -hex 32)
RELAYER_KEY=0x$(openssl rand -hex 32)
EOF
  )
  echo "Created $ENVF (mode 600)."
else
  echo "$ENVF exists (kept as is)."
fi

say "3/5 Building and starting the cerebr-api container (127.0.0.1:$PORT)"
cd "$HERE"
nice -n 10 docker compose -f deploy/api/docker-compose.yml build
docker compose -f deploy/api/docker-compose.yml up -d
for i in $(seq 1 30); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/v1/health" && break; sleep 1; done
curl -s -o /dev/null -w "container /v1/health -> %{http_code}\n" "http://127.0.0.1:$PORT/v1/health"

say "4/5 nginx: /v1/ -> 127.0.0.1:$PORT"
if grep -q 'location /v1/' "$SITE"; then
  echo "$SITE already routes /v1/ (kept as is)."
else
  BAK="$DIR/$DOMAIN.nginx.bak-$(date +%Y%m%d-%H%M%S)"
  cp "$SITE" "$BAK"
  # Insert the block before every `location / {` that proxies to the web container.
  awk -v inc="$HERE/deploy/api/nginx-location.conf" '
    /^[[:space:]]*location \/ \{/ { while ((getline l < inc) > 0) print l; close(inc); print ""; }
    { print }' "$BAK" > "$SITE"
  if ! nginx -t; then cp "$BAK" "$SITE"; stop "nginx -t failed; the site was restored from $BAK, nothing reloaded."; fi
  systemctl reload nginx
  echo "Added. Backup: $BAK"
fi

say "5/5 Check"
sleep 1
curl -s -o /dev/null -w "https://$DOMAIN/v1/health -> %{http_code}\n" "https://$DOMAIN/v1/health"
curl -s -o /dev/null -w "https://$DOMAIN/v1/x402/ask/8 -> %{http_code} (402 expected)\n" "https://$DOMAIN/v1/x402/ask/8?bits=11100"
curl -s -o /dev/null -w "https://$DOMAIN/app -> %{http_code}\n" "https://$DOMAIN/app"
RELAYER=$(docker exec cerebr-api node -e "import('viem/accounts').then(m=>console.log(m.privateKeyToAccount(process.env.RELAYER_KEY).address))")
printf '\nDone. x402 relayer (pays gas for USD₮0 `exact` settlements; fund with a little OKB): %s\n' "$RELAYER"
