FROM oven/bun:1.4.5 AS bun
FROM node:24-bookworm-slim AS base
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app

FROM base AS web
COPY . .
RUN bun install --frozen-lockfile --filter @workspace/web && bun run --cwd packages/web build

FROM base AS hosted
# The native Copilot runtime uses the system trust store for model requests.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists
COPY package.json bun.lock app.config.json ./
COPY patches patches
COPY packages/core packages/core
COPY packages/server packages/server
COPY packages/web/package.json packages/web/package.json
COPY packages/desktop/package.json packages/desktop/package.json
RUN bun install --frozen-lockfile --production --filter @workspace/server
COPY --from=web /app/packages/web/dist packages/web/dist
RUN install -d -m 0700 -o node -g node /var/lib/hodges
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 HODGES_DATA_DIR=/var/lib/hodges
USER node
EXPOSE 3000
CMD ["bun", "packages/server/src/app/main.ts"]
