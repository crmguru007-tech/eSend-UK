# eSEND all-in-one: Next.js + PostgreSQL in ONE container
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
ENV DATABASE_URL="postgresql://esend:esend@127.0.0.1:5432/esend?schema=public"
RUN npx prisma generate && npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    postgresql postgresql-contrib openssl ca-certificates gosu \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /var/lib/postgresql/data /run/postgresql /app/storage \
  && chown -R postgres:postgres /var/lib/postgresql /run/postgresql \
  && chown -R node:node /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV DATABASE_URL="postgresql://esend:esend@127.0.0.1:5432/esend?schema=public"
ENV SESSION_SECRET="local-docker-session-secret-change-me-32"
ENV STORAGE_DRIVER=local
ENV STORAGE_LOCAL_PATH=/app/storage
ENV APP_URL="http://localhost:3000"
ENV PGDATA=/var/lib/postgresql/data/pgdata

COPY --from=builder /app/public ./public
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/assets ./assets
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh \
  && chown -R node:node /app/public /app/.next /app/prisma /app/node_modules /app/storage 2>/dev/null || true

EXPOSE 3000
VOLUME ["/var/lib/postgresql/data", "/app/storage"]
ENTRYPOINT ["/entrypoint.sh"]
