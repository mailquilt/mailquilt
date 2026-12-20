# Mailquilt runs on Bun 1.5 AOT

Mailquilt moves its production container runtime and developer toolchain from Node.js 24 (`NodeHttpServer`, `tsdown`, `pnpm`) to **Bun 1.5** (`BunHttpServer`, `BunRuntime`, `bun install`, `bun check`, `bun lint`, `bun fmt`, `bun build`, and `bun compile` AOT), shipping a single AOT-compiled binary with embedded migrations and dashboard static assets on bare Alpine 3.21.

This supersedes the Node.js 24 runtime choice in [ADR 0022](0022-mailquilt-runs-on-docker-and-postgres-only.md) while keeping the single-container Docker + PostgreSQL + S3-compatible storage deployment model unchanged.

## Context

Benchmarking Mailquilt `v0.4.0` inside Linux cgroup-limited 1 vCPU containers (`--cpus=1`, `256 MB` and `512 MB` zero-swap caps) showed that Bun 1.5's Ahead-of-Time native compiler (`bun compile`) removes Bun JIT's memory overhead while roughly tripling single-core capacity compared to Node.js 24:

- **Throughput:** ~2.5×–3.3× requests/sec across health, React SSR public pages, HMAC + Postgres tracking/unsubscribe, and static asset workloads (1,335 req/s inside a 256 MB zero-swap cap vs 406 req/s on Node 24).
- **Memory:** ~37 MB idle / 69–80 MB peak RAM (vs 70 MB idle / 115 MB peak on Node 24, and 267–301 MB peak on Bun JIT).
- **Startup & image size:** ~209 ms warm boot (vs 686 ms on Node 24) and ~166 MB final Alpine image with no Node or Bun runtime installed at runtime.
- **Soak & E2E verification:** 300,000 continuous mixed requests on 1 vCPU / 256 MB completed with 0 errors and flat cgroup memory (`64.8–68.9 MB`, `1.1 MB` peak drift, clean 133 ms `SIGTERM` shutdown), alongside a full Playwright E2E smoke pass.

At the same time, empirical testing identified specific Bun 1.5 limits that shape what we adopt now versus keep unchanged:

- **`bun compile` does not cross-compile** — it emits native machine code for the architecture it runs on, so the Dockerfile runs bundling (`bun install`, Vite dashboard build, `bun build`) on `$BUILDPLATFORM` and runs only `bun compile` in a dedicated `$TARGETPLATFORM` stage.
- **Native `bun test` cannot yet run `@effect/vitest`** (`oven-sh/bun#50587`), so tests run under Vitest 5 on Bun (`bun --bun vitest run`).
- **Bun ignores `undici`'s custom `dispatcher` on `fetch()`** (`oven-sh/bun#50395`) and leaks response bodies if `checkServerIdentity` throws (`oven-sh/bun#46473`).
- **`Bun.dns.setServers()` is process-global**, whereas Mailquilt's `Dns` port (`NodeDns` via `node:dns.Resolver`) needs per-instance `DNS_SERVERS` and timeouts and already passes every test on Bun.
- **Pure TS hot-path helpers match or beat native Bun bindings under AOT**: `packages/domain/src/html-scan.ts` beat `HTMLRewriter` (`13 ms` vs `17 ms`), and `packages/db/src/zip-reader.ts` tied `Bun.Archive` (`0.18 ms` vs `0.17 ms`) while preserving strict zip-bomb and entry-cap security limits.
- **`pg-boss` Postgres-backed cron is multi-replica safe**; `Bun.cron` is per-process and cannot replace scheduled maintenance across replicas.
- **`@effect/sql-pg` is already a zero-dependency native wire-protocol driver** (`Effect-TS/effect#5230` closed as stale) and already runs ~2.5× faster on Bun while preserving Effect fiber cancellation and `drizzle-orm/effect-postgres` transactions.

## Considered Options

- **Stay on Node.js 24 (or bump to Node 26):** lower operational novelty, but leaves ~2.2×–3.3× 1-vCPU throughput, ~31% RAM savings, and unified Bun tooling on the table for small self-hosted VPSes.
- **Run Bun 1.5 JIT (`oven/bun:1.5.0-alpine` running `dist/main.mjs`):** avoids experimental AOT, but uses ~267–301 MB peak RAM under load, creating memory pressure on 256–512 MB containers.
- **Single-binary Bun 1.5 AOT on Alpine 3.21 (chosen):** delivers the highest throughput and lowest memory footprint (`37 MB` idle / `69–80 MB` peak), ships migrations and dashboard assets inside the binary (`$bunfs`), and stays reversible behind Effect's port boundary if a future Bun regression ever requires falling back to `--no-aot` or Node.

## Consequences

- `apps/server` runs on `@effect/platform-bun` (`BunHttpServer.layer` with explicit `idleTimeout: 120` seconds and `gracefulShutdownTimeout: HTTP_SHUTDOWN_TIMEOUT`, plus `BunRuntime.runMain`) and bundles with `bun build --target=bun` (replacing `tsdown`).
- `Dockerfile` uses a three-stage build (`build` on `$BUILDPLATFORM` → `compile` on `$TARGETPLATFORM` → runtime on bare `alpine:3.21` with `libstdc++` and `libgcc` and non-root user `mailquilt`).
- `compose.yaml`, `compose.coolify.yaml`, and `Dockerfile` use Alpine's built-in `wget -qO /dev/null` for `/health` checks. A one-release `/usr/local/bin/node` shim stays in the image so existing `v0.4.0` compose files whose healthcheck calls `node -e "fetch(...)"` stay healthy across upgrades (tracked for removal in #548).
- Vitest 5 runs on Bun (`bun --bun vitest run`). Dashboard and API MSW suites use `defineNetwork` with `@mswjs/interceptors/fetch/web` (`FetchInterceptor`) to avoid Node-internal `_wrapHandle` / `ClientRequestInterceptor` hooks that fail under Bun.
- Any future SSRF-guarded outbound HTTPS client (such as P2 outbound webhooks or link checkers) must pin IPs via `node:https.request({ lookup })` rather than `fetch()` + `undici` `dispatcher`, and must never throw inside `checkServerIdentity` until `oven-sh/bun#50395` and `#46473` are fixed.
- `@effect/sql-pg` + `drizzle-orm/effect-postgres`, `NodeDns`, `html-scan.ts`, `zip-reader.ts`, `pg-boss` cron, Better Auth `scrypt`, and WebCrypto remain unchanged. Deferred Bun follow-ups (native `bun test`, `--type-aware` linting, removing the `/usr/local/bin/node` shim) are tracked in #548.
