# Local development image of the API (D-075). Build context: the repo root (see docker-compose.yml).
# It keeps the whole pnpm workspace: the shared packages run as TypeScript through Node's type stripping,
# which Node refuses inside node_modules, so `pnpm deploy`-style flattening would break them.
# The production image (smaller, no dev dependencies) is the architect's call; see Pendientes in proyecto.md.
FROM node:22.23.1-bookworm-slim

# OpenSSL is needed by the Prisma CLI (migrations) on Debian slim.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.23.0

WORKDIR /repo

# 1) Dependencies first, so this layer is cached until a package.json or the lockfile changes.
#    The Prisma schema is needed too: the root postinstall generates the client.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/db/package.json packages/db/prisma.config.ts packages/db/
COPY packages/db/prisma packages/db/prisma
COPY packages/domain/package.json packages/domain/
COPY packages/edge-protocol/package.json packages/edge-protocol/
COPY packages/qr-token/package.json packages/qr-token/
RUN pnpm install --frozen-lockfile

# 2) Source code, then compile the API with SWC.
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter @selfprint/api build

ENV NODE_ENV=development
EXPOSE 3000
WORKDIR /repo/apps/api
CMD ["node", "--enable-source-maps", "dist/main.js"]
