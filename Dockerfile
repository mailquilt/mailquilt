# The Docker image: the API, the dashboard's static files, and the queue's
# consumers in one AOT-compiled Bun executable. Migrations and the dashboard's
# client bundle are embedded in the binary so the runtime image holds only
# Alpine's C++ runtime libraries and the single executable.
# The build stage runs on $BUILDPLATFORM so bundling avoids QEMU emulation;
# the compile stage runs on $TARGETPLATFORM because `bun compile` emits native
# machine code for the architecture it runs on.

FROM --platform=$BUILDPLATFORM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS build
WORKDIR /app
COPY . .
RUN --mount=type=cache,id=bun,target=/root/.bun/install/cache,sharing=locked \
  bun install --frozen-lockfile
RUN bun run --filter dashboard build
RUN bun run --filter server build
# Strip sourcemaps before embedding into the compiled binary; local builds keep them.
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

FROM alpine:3.21@sha256:bc21487101ae47172509130ee1092cc273a831968d64b617776d1f69c81e42ab
ARG MAILQUILT_VERSION=dev
LABEL org.opencontainers.image.title="Mailquilt" \
  org.opencontainers.image.description="Open-source email platform for newsletters, automations, and transactional email" \
  org.opencontainers.image.url="https://github.com/mailquilt/mailquilt" \
  org.opencontainers.image.source="https://github.com/mailquilt/mailquilt" \
  org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production PORT=3000 MAILQUILT_VERSION=${MAILQUILT_VERSION}
# libstdc++ and libgcc are required by the Bun AOT binary on Alpine musl.
# Keep a one-release /usr/local/bin/node shim so existing v0.4.0 compose files
# whose healthcheck still calls `node -e "fetch('http://127.0.0.1:3000/health')..."`
# remain healthy across image upgrades.
RUN apk add --no-cache libstdc++ libgcc \
  && adduser -D -u 1000 mailquilt \
  && printf '%s\n' \
    '#!/bin/sh' \
    'exec wget -qO /dev/null "http://127.0.0.1:${PORT:-3000}/health"' \
    > /usr/local/bin/node \
  && chmod +x /usr/local/bin/node
COPY --from=compile /app/mailquilt-server ./mailquilt-server
USER mailquilt
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["sh", "-c", "wget -qO /dev/null \"http://127.0.0.1:${PORT:-3000}/health\""]
CMD ["./mailquilt-server"]
