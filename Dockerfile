# The Docker image: the API, the dashboard's static files, and the queue's
# consumers in one Node process. The server is bundled with tsdown so the
# runtime image needs neither workspace TypeScript sources nor node_modules.
# The build stage runs on $BUILDPLATFORM so multi-arch builds avoid QEMU emulation.

FROM --platform=$BUILDPLATFORM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS build
WORKDIR /app
RUN corepack enable
COPY . .
# Only the dashboard, the server, and the packages they use; docs and e2e
# aren't needed in the runtime image.
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store,sharing=locked \
  pnpm install --frozen-lockfile --filter "dashboard..." --filter "server..."
RUN pnpm --filter dashboard build
RUN pnpm --filter server build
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
