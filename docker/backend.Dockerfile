# syntax=docker/dockerfile:1
# Local development image of the backend: the API and the doc-worker run from it, each in its own
# container with its own limits (D-075, D-087). Build context: the repo root (see docker-compose.yml).
# It keeps the whole pnpm workspace: the shared packages run as TypeScript through Node's type stripping,
# which Node refuses inside node_modules, so `pnpm deploy`-style flattening would break them.
# The production images (smaller, no dev dependencies) are the architect's call; see Pendientes in proyecto.md.
FROM node:22.23.1-bookworm-slim

# - openssl: needed by the Prisma CLI (migrations) on Debian slim;
# - qpdf, poppler-utils: PDF repair/flattening and preview rendering for the doc-worker (D-084).
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates qpdf poppler-utils \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.23.0

WORKDIR /repo

# 1) Dependencies first, so this layer is cached until a package.json or the lockfile changes.
#    The Prisma schema is needed too: the root postinstall generates the client.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/doc-worker/package.json apps/doc-worker/
COPY packages/api-contract/package.json packages/api-contract/
COPY packages/db/package.json packages/db/prisma.config.ts packages/db/
COPY packages/db/prisma packages/db/prisma
COPY packages/domain/package.json packages/domain/
COPY packages/edge-protocol/package.json packages/edge-protocol/
COPY packages/qr-token/package.json packages/qr-token/
COPY packages/storage/package.json packages/storage/
# The pnpm store lives in a BuildKit cache that survives rebuilds: adding one dependency
# downloads only that one, not everything again.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store pnpm install --frozen-lockfile --store-dir /pnpm-store

# 2) Source code, then compile the API with SWC (the doc-worker runs its TypeScript directly).
COPY packages packages
COPY apps/api apps/api
COPY apps/doc-worker apps/doc-worker
RUN pnpm --filter @selfprint/api build

ENV NODE_ENV=development
EXPOSE 3000
WORKDIR /repo/apps/api
CMD ["node", "--enable-source-maps", "dist/main.js"]
