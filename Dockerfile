# syntax=docker/dockerfile:1
FROM node:26-bookworm-slim AS web
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@10.34.10
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/
COPY apps/intelligence/package.json apps/intelligence/
COPY packages/database/package.json packages/database/
RUN pnpm install --frozen-lockfile
COPY apps/web apps/web
COPY apps/api apps/api
COPY packages/database/src/index.ts packages/database/src/index.ts
# Only browser-public values belong in build arguments.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
RUN test -n "$NEXT_PUBLIC_SUPABASE_URL" && test -n "$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" \
 && pnpm --filter @stockweave/web build \
 && node -e 'const {NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}=process.env;require("node:fs").writeFileSync("apps/web/.next/stockweave-public.json",JSON.stringify({NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}))' \
 && rm -rf apps/web/.next/cache

FROM python:3.12-slim-bookworm AS python
WORKDIR /app/apps/intelligence
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
COPY apps/intelligence/pyproject.toml apps/intelligence/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project --no-cache --python /usr/local/bin/python
COPY apps/intelligence/*.py ./

FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libstdc++6 libatomic1 libgomp1 \
 && rm -rf /var/lib/apt/lists/* && useradd --create-home --uid 10001 stockweave
COPY --from=web /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=web /app /app
COPY --from=python /app/apps/intelligence /app/apps/intelligence
COPY scripts/start.mjs scripts/start.mjs
RUN mkdir -p apps/web/.next/cache && chown stockweave apps/web/.next/cache
USER stockweave
ENV NODE_ENV=production PORT=10000
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=6s --start-period=60s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","scripts/start.mjs"]
