# Ingestion worker. Build from the repository root:
#   docker build -f apps/worker/Dockerfile -t shoko-worker .
# The image also carries the database migrations (node db/migrate.mjs) and the job that
# reads the counts views (node db/counts.mjs, issue #248).
FROM node:24-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN npm install -g corepack@0.35.0 && corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline --filter @shoko/worker... \
 && pnpm --filter @shoko/worker build \
 && node scripts/bundle.mjs packages/db/src/migrate.ts apps/worker/dist/db/migrate.mjs \
 && node scripts/bundle.mjs packages/db/scripts/counts-job.ts apps/worker/dist/db/counts.mjs

FROM node:24-alpine
ENV NODE_ENV=production PORT=8080 SHOKO_SERVICE=worker
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/worker/dist/ ./
COPY --from=build --chown=node:node /repo/packages/db/migrations/ ./migrations/
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "main.mjs"]
