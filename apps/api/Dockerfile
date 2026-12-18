# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter @taxflow/api... --filter @taxflow/shared...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @taxflow/shared build && pnpm --filter @taxflow/api build
RUN pnpm --filter @taxflow/api deploy --prod --legacy /out && cp -r apps/api/dist /out/dist && cp -r apps/api/prisma /out/prisma && cd /out && npx prisma generate

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini && rm -rf /var/lib/apt/lists/* && useradd -r -u 10001 -m taxflow && mkdir -p /data/storage /data/tools && chown -R taxflow /data
WORKDIR /app
COPY --from=build --chown=taxflow /out ./
ENV NODE_ENV=production PORT=4000 STORAGE_DRIVER=local STORAGE_LOCAL_DIR=/data/storage
USER taxflow
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=5 CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini","--"]
# Migration chạy bằng service `migrate` trong docker-compose (prisma migrate deploy) trước khi api/worker khởi động.
CMD ["node", "dist/main.js"]
