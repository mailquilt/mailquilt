# The Docker image: the API, the dashboard's static files, and the queue's
# consumers in one Node process. Node runs the TypeScript sources directly.
# Build stages run on $BUILDPLATFORM so multi-arch builds avoid QEMU emulation
# while pnpm targets $TARGETARCH for platform-specific optional dependencies.

FROM --platform=$BUILDPLATFORM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS base
WORKDIR /app
RUN corepack enable

FROM base AS dashboard-build
COPY . .
# Only the dashboard and the packages it uses; the Worker's toolchain
# (wrangler, workerd) doesn't run on Alpine and isn't needed.
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store,sharing=locked \
  pnpm install --frozen-lockfile --filter "dashboard..."
RUN pnpm --filter dashboard build

FROM base AS server-deps
ARG TARGETARCH
COPY . .
# Install only the server's runtime dependencies for the target architecture.
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store,sharing=locked \
  pnpm_cpu=$([ "$TARGETARCH" = "amd64" ] && echo "x64" || echo "$TARGETARCH") \
  && pnpm install --frozen-lockfile --prod --ignore-scripts --filter "server..." --os=linux --libc=musl --cpu="$pnpm_cpu"

FROM node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
ARG MAILQUILT_VERSION=dev
LABEL org.opencontainers.image.title="Mailquilt" \
  org.opencontainers.image.description="Open-source email platform for newsletters, automations, and transactional email" \
  org.opencontainers.image.url="https://github.com/mailquilt/mailquilt" \
  org.opencontainers.image.source="https://github.com/mailquilt/mailquilt" \
  org.opencontainers.image.licenses="AGPL-3.0-only"
WORKDIR /app
ENV NODE_ENV=production PORT=3000 MAILQUILT_VERSION=${MAILQUILT_VERSION}
COPY --from=server-deps /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=server-deps /app/node_modules ./node_modules
COPY --from=server-deps /app/packages ./packages
COPY --from=server-deps /app/apps/server ./apps/server
COPY --from=dashboard-build /app/apps/dashboard/dist ./apps/dashboard/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/server/src/main.ts"]
