# Cerebr HTTP API (services/src/api): /v1 on cerebr.xyz, including x402 pay-per-inference.
# Build from the repo root: docker build -f deploy/api/Dockerfile -t cerebr-api:latest .
# Node 24.12+ runs the TypeScript directly, so there is no build step. The services import ../sdk/src,
# so the repo layout is kept: /app/services and /app/sdk, sharing one viem install.
FROM node:24-alpine
WORKDIR /app/services
COPY services/package.json services/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY services/src/ src/
COPY sdk/src/ /app/sdk/src/
RUN ln -s ../services/node_modules /app/sdk/node_modules && mkdir -p data && chown node:node data
USER node
ENV NODE_ENV=production HOST=127.0.0.1 PORT=8141
CMD ["node", "src/api/main.ts"]
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8141/v1/health || exit 1
