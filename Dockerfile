# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3333

FROM base AS build
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN npm ci --include=dev && npm cache clean --force
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# One-shot migration image: CLI dependencies never enter the API runtime image.
FROM base AS migrate
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json drizzle.config.ts ./
COPY --chown=node:node src/config ./src/config
COPY --chown=node:node src/database/schema.ts ./src/database/schema.ts
COPY --chown=node:node drizzle ./drizzle
USER node
CMD ["sh", "-c", "if npm run db:migrate >/dev/null 2>&1; then printf 'Database migrations applied.\\n'; else printf 'Migration failed. Check database availability and configuration.\\n' >&2; exit 1; fi"]

FROM base AS runtime
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 3333
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3333)+'/health/ready',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/server.js"]
