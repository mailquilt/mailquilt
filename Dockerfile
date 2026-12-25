# The Docker image: the API, the dashboard's static files, and the queue's
# consumers in one Bun 1.5 process. Two runtime targets share one build stage:
# - runtime-jit (default): standard Bun 1.5 JIT on oven/bun:1.5.0-alpine
# - runtime-aot (opt-in):  single AOT-compiled native executable on bare alpine:3.21
# The build stage runs on $BUILDPLATFORM so bundling avoids QEMU emulation;
# the compile stage runs on $TARGETPLATFORM because `bun compile` emits native
# machine code for the architecture it runs on.

FROM --platform=$BUILDPLATFORM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS build
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY apps/dashboard/package.json apps/dashboard/
COPY apps/server/package.json apps/server/
COPY packages/api/package.json packages/api/
COPY packages/contract/package.json packages/contract/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/providers/package.json packages/providers/
COPY packages/runtime-node/package.json packages/runtime-node/
COPY packages/typescript-config/package.json packages/typescript-config/
RUN --mount=type=cache,id=bun,target=/root/.bun/install/cache,sharing=locked \
  bun install --frozen-lockfile
COPY . .
RUN bun run --filter dashboard build
RUN bun run --filter server build
# Strip sourcemaps before packaging into runtime images; local builds keep them.
RUN find /app/apps/server/dist /app/apps/dashboard/dist/client -type f -name '*.map' -exec rm -f {} +

FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS compile
WORKDIR /app
COPY --from=build /app/apps/server/dist/main.mjs ./apps/server/dist/main.mjs
COPY --from=build /app/packages/db/migrations ./packages/db/migrations
COPY --from=build /app/apps/dashboard/dist/client ./apps/dashboard/dist/client
RUN bun compile ./apps/server/dist/main.mjs \
  --asset=packages/db/migrations \
  --asset=apps/dashboard/dist/client \
  --no-compile-function-source \
  --trim-locales=en \
  --outfile=/app/mailquilt-server

FROM alpine:3.21@sha256:bc21487101ae47172509130ee1092cc273a831968d64b617776d1f69c81e42ab AS runtime-aot
ARG MAILQUILT_VERSION=dev
LABEL org.opencontainers.image.title="Mailquilt" \
  org.opencontainers.image.description="Open-source email platform for newsletters, automations, and transactional email (Bun AOT)" \
  org.opencontainers.image.url="https://github.com/mailquilt/mailquilt" \
  org.opencontainers.image.source="https://github.com/mailquilt/mailquilt" \
  org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production PORT=3000 MAILQUILT_VERSION=${MAILQUILT_VERSION}
# libstdc++ and libgcc are required by the Bun AOT binary on Alpine musl.
RUN apk add --no-cache libstdc++ libgcc \
  && adduser -D -u 1000 mailquilt \
  && mkdir -p /var/lib/mailquilt/storage \
  && chown -R mailquilt:mailquilt /var/lib/mailquilt
COPY --from=compile /app/mailquilt-server ./mailquilt-server
USER mailquilt
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["sh", "-c", "wget -qO /dev/null \"http://127.0.0.1:${PORT:-3000}/health\""]
CMD ["./mailquilt-server"]

# Default runtime target: standard Bun 1.5 JIT (oven/bun:1.5.0-alpine already
# includes non-root user `bun` uid 1000, BusyBox wget, and a `node` fallback).
FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS runtime-jit
ARG MAILQUILT_VERSION=dev
LABEL org.opencontainers.image.title="Mailquilt" \
  org.opencontainers.image.description="Open-source email platform for newsletters, automations, and transactional email" \
  org.opencontainers.image.url="https://github.com/mailquilt/mailquilt" \
  org.opencontainers.image.source="https://github.com/mailquilt/mailquilt" \
  org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production PORT=3000 MAILQUILT_VERSION=${MAILQUILT_VERSION}
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/packages/db/migrations ./packages/db/migrations
COPY --from=build /app/apps/dashboard/dist/client ./apps/dashboard/dist/client
RUN mkdir -p /var/lib/mailquilt/storage \
  && chown -R bun:bun /var/lib/mailquilt
USER bun
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["sh", "-c", "wget -qO /dev/null \"http://127.0.0.1:${PORT:-3000}/health\""]
CMD ["bun", "apps/server/dist/main.mjs"]
