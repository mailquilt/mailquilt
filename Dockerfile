# The Docker image: the API, the dashboard's static files, and the queue's
# consumers in one Node process. The server is bundled with tsdown so the
# runtime image needs neither workspace TypeScript sources nor node_modules.
# The build stage runs on $BUILDPLATFORM so multi-arch builds avoid QEMU emulation.

FROM --platform=$BUILDPLATFORM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS build
WORKDIR /app
COPY . .
RUN --mount=type=cache,id=bun,target=/root/.bun/install/cache,sharing=locked \
  bun install --frozen-lockfile
RUN bun --bun --filter dashboard build
RUN bun --bun --filter server build
# Strip sourcemaps before copying into the runtime image; local builds keep them.
RUN find /app/apps/server/dist /app/apps/dashboard/dist/client -type f -name '*.map' -exec rm -f {} +

FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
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
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/server/dist/main.mjs"]
