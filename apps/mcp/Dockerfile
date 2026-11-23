# MCP resource server. Build from the repository root:
#   docker build -f apps/mcp/Dockerfile -t shoko-mcp .
FROM node:24-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN npm install -g corepack@0.35.0 && corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline --filter @shoko/mcp... \
 && pnpm --filter @shoko/mcp build

# The bundle inlines every dependency, so the runtime image has no node_modules.
FROM node:24-alpine
ENV NODE_ENV=production PORT=8080 SHOKO_SERVICE=mcp
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/mcp/dist/ ./
USER node
EXPOSE 8080
CMD ["node", "--enable-source-maps", "main.mjs"]
