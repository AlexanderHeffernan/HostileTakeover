# Built for ARM64 (the Raspberry Pi) and AMD64 by .github/workflows/docker.yml on every push to main.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/client/package.json packages/client/
COPY packages/server/package.json packages/server/
COPY packages/shared/package.json* packages/shared/
RUN pnpm install --frozen-lockfile
COPY art/out art/out
COPY packages packages
RUN pnpm build && rm -rf node_modules packages/*/node_modules && pnpm install --frozen-lockfile --prod --filter server

FROM node:24-alpine
WORKDIR /app
# When this version went out, for the title screen (the image has no git history to ask).
ARG LAST_UPDATE
ENV LAST_UPDATE=${LAST_UPDATE} NODE_ENV=production PORT=3000 DATA_DIR=/data LOG_DIR=/data/logs
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/packages/server ./packages/server
COPY --from=build --chown=node:node /app/packages/shared ./packages/shared
COPY --from=build --chown=node:node /app/packages/client/dist ./packages/client/dist
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD wget -qO- http://127.0.0.1:3000/health >/dev/null || exit 1
CMD ["node", "packages/server/src/main.ts"]
