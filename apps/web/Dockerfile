# syntax=docker/dockerfile:1
# Lưu ý: rewrite /api/* → API_URL được Next.js "đóng" vào routes-manifest lúc BUILD,
# nên API_URL phải truyền qua build arg (mặc định: service `api` trong docker-compose).
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @taxflow/web... --filter @taxflow/shared...
COPY packages/shared packages/shared
COPY apps/web apps/web
ARG API_URL=http://api:4000
ARG TAXAI_URL=http://taxai:5000
ENV API_URL=$API_URL TAXAI_URL=$TAXAI_URL
RUN pnpm --filter @taxflow/shared build && pnpm --filter @taxflow/web build

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/* && useradd -r -u 10001 -m taxflow
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=taxflow /repo/apps/web/.next/standalone ./
COPY --from=build --chown=taxflow /repo/apps/web/.next/static ./apps/web/.next/static
USER taxflow
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=5 CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node", "apps/web/server.js"]
