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
COPY packages/core/package.json packages/core/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/web/package.json packages/web/package.json
COPY packages/desktop/package.json packages/desktop/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
    --mount=type=bind,source=packages/core/scripts/trim-sdk-tools.ts,target=/tmp/trim-sdk-tools.ts \
    bun install --frozen-lockfile --production --filter @workspace/server \
    && bun /tmp/trim-sdk-tools.ts /app packages/core \
    && find ./node_modules ./packages -type f \
       \( -name '*.d.ts' -o -name '*.d.cts' -o -name '*.d.mts' -o -name '*.map' \
          -o -path '*/node_modules/zod/src/*' \) -delete
COPY packages/core/src packages/core/src
COPY prompts prompts
COPY packages/server/src packages/server/src
COPY --from=web /app/packages/web/dist packages/web/dist
RUN install -d -m 0700 -o node -g node /var/lib/hodges
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 HODGES_DATA_DIR=/var/lib/hodges
USER node
EXPOSE 3000
CMD ["bun", "packages/server/src/app/main.ts"]
