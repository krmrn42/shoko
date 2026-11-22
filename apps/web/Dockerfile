# Next.js web app (marketing, dashboard, OAuth authorization server). From the repo root:
#   docker build -f apps/web/Dockerfile -t shoko-web .
FROM node:24-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1 NEXT_TELEMETRY_DISABLED=1
RUN npm install -g corepack@0.35.0 && corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline --filter @shoko/web... \
 && pnpm --filter @shoko/web build

# Standalone output: only the traced files, no full node_modules.
FROM node:24-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone/ ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static/ ./apps/web/.next/static/
USER node
EXPOSE 8080
CMD ["node", "apps/web/server.js"]
