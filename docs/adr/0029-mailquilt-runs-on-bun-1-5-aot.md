# Mailquilt runs on Bun 1.5 (JIT default, opt-in AOT)

Mailquilt moves its production container runtime and developer toolchain from Node.js 24 (`NodeHttpServer`, `tsdown`, `pnpm`) to **Bun 1.5** (`BunHttpServer`, `BunRuntime`, `bun install`, `bun check`, `bun lint`, `bun fmt`, `bun build`, and `bun compile`), shipping **two interchangeable multi-arch Docker images** from one multi-target `Dockerfile`:

- **Default (`runtime-jit` — `latest`, `X.Y.Z`):** standard Bun 1.5 JIT on `oven/bun:1.5.0-alpine` running the bundled `apps/server/dist/main.mjs`.
- **Opt-in (`runtime-aot` — `latest-aot`, `X.Y.Z-aot`):** single AOT-compiled native executable (`bun compile`) on bare `alpine:3.21` with embedded migrations and dashboard static assets.

This supersedes the Node.js 24 runtime choice in [ADR 0022](0022-mailquilt-runs-on-docker-and-postgres-only.md) while keeping the single-container Docker + PostgreSQL + S3-compatible storage deployment model unchanged.

## Context

Benchmarking Mailquilt `v0.4.0` inside Linux cgroup-limited 1 vCPU containers (`--cpus=1`, `256 MB` and `512 MB` zero-swap caps) showed clear gains over Node.js 24 for both Bun 1.5 execution modes, with distinct trade-offs:

- **Bun 1.5 JIT (`runtime-jit`):** ~2×–2.5× 1-vCPU throughput vs Node.js 24, ~100 MB idle / ~270–300 MB peak RAM, ~248 MB image, standard JS stack traces, and non-experimental runtime behavior — well suited as the default for typical self-hosted installs (`≥ 1 GB` RAM).
- **Bun 1.5 AOT (`runtime-aot`, `bun compile`):** ~2.5×–3.3× 1-vCPU throughput vs Node.js 24 (`1,335 req/s` even inside a hard `256 MB` zero-swap cap vs `406 req/s` on Node 24), ~37 MB idle / ~69–80 MB peak RAM, ~209 ms warm boot, and ~165 MB bare Alpine image. Passed a 300,000-request 1-vCPU / 256 MB soak test with 0 errors and flat cgroup memory (`64.8–68.9 MB`, `1.1 MB` peak drift, 133 ms `SIGTERM` shutdown) plus full Playwright E2E — but `bun compile` is still marked `(EXPERIMENTAL)` in Bun 1.5.0.

Empirical testing also identified specific Bun 1.5 limits that shape what we adopt now versus keep unchanged:

- **`bun compile` does not cross-compile** — it emits native machine code for the architecture it runs on, so the Dockerfile runs bundling (`bun install`, Vite dashboard build, `bun build`) on `$BUILDPLATFORM` and runs only `bun compile` in a dedicated `$TARGETPLATFORM` stage for `runtime-aot` (while `runtime-jit` needs no QEMU emulation at all).
- **Native `bun test` cannot yet run `@effect/vitest`** (`oven-sh/bun#50587`), so tests run under Vitest 5 on Bun (`bun --bun vitest run`).
- **Bun ignores `undici`'s custom `dispatcher` on `fetch()`** (`oven-sh/bun#50395`) and leaks response bodies if `checkServerIdentity` throws (`oven-sh/bun#46473`).
- **`Bun.dns.setServers()` is process-global**, whereas Mailquilt's `Dns` port (`NodeDns` via `node:dns.Resolver`) needs per-instance `DNS_SERVERS` and timeouts and already passes every test on Bun.
- **Pure TS hot-path helpers match or beat native Bun bindings under AOT**: `packages/domain/src/shared/html-scan.ts` beat `HTMLRewriter` (`13 ms` vs `17 ms`), and `packages/db/src/helpers/zip-reader.ts` tied `Bun.Archive` (`0.18 ms` vs `0.17 ms`) while preserving strict zip-bomb and entry-cap security limits.
- **`pg-boss` Postgres-backed cron is multi-replica safe**; `Bun.cron` is per-process and cannot replace scheduled maintenance across replicas.
- **`@effect/sql-pg` is already a zero-dependency native wire-protocol driver** (`Effect-TS/effect#5230` closed as stale) and already runs ~2.5× faster on Bun while preserving Effect fiber cancellation and `drizzle-orm/effect-postgres` transactions.

## Considered Options

- **Stay on Node.js 24 (or bump to Node 26):** lower operational novelty, but leaves ~2×–3.3× 1-vCPU throughput and unified Bun tooling on the table for self-hosted VPSes.
- **Make experimental Bun 1.5 AOT the sole default immediately:** delivers the lowest RAM (`37–80 MB`) and highest throughput out of the box, but exposes unsuspecting default `latest` / Coolify deploys to a newly-shipped `(EXPERIMENTAL)` compiler with no 1-tag fallback.
- **Ship Bun 1.5 JIT as default with opt-in `-aot` tags (chosen):** keeps `latest` / `X.Y.Z` conservative and easy to debug while letting low-RAM (`256–512 MB`) and high-density deploys opt into `-aot` immediately with zero config or database changes — and lets us promote AOT to default cleanly once Bun drops `(EXPERIMENTAL)`.

## Consequences

- `apps/server` runs on `@effect/platform-bun` (`BunHttpServer.layer` with explicit `idleTimeout: 120` seconds and `gracefulShutdownTimeout: HTTP_SHUTDOWN_TIMEOUT`, plus `BunRuntime.runMain`) and bundles with `bun build --target=bun` (replacing `tsdown`).
- `Storage` (`packages/runtime-node/src/storage.ts`) runs on Bun's native `S3Client` (Zig SigV4 + HTTP client, dropping `aws4fetch` from `@repo/runtime-node`), and runtime `pg-boss` (`BossLive` in `packages/runtime-node/src/queue.ts`) runs on `fromBunSql(new Bun.SQL(...))` while boot-time `migratePgBoss` keeps `pg-boss`'s built-in `pg` adapter so `setSessionStatements` clears `statement_timeout = 0` on migration connections.
- `Dockerfile` defines one shared `$BUILDPLATFORM` `build` stage and two runtime targets: `runtime-jit` (default, last stage, `oven/bun:1.5.0-alpine`, non-root `bun` uid 1000) and `runtime-aot` (opt-in, bare `alpine:3.21` with `libstdc++`, `libgcc`, non-root `mailquilt` uid 1000; the temporary one-release `/usr/local/bin/node` healthcheck shim shipped in `v0.5.0` was removed in `v0.6.0`).
- `.github/workflows/release.yml` builds, Cosign-signs, and SBOM-attests both multi-arch variants on every release tag (`X.Y.Z` / `latest` for JIT, `X.Y.Z-aot` / `latest-aot` for AOT), and CI smoke-tests `runtime-jit` end-to-end while verifying `runtime-aot` builds cleanly.
- `compose.yaml`, `compose.coolify.yaml`, and `Dockerfile` use Alpine's built-in `wget -qO /dev/null` for `/health` checks.
- Vitest 5 runs on Bun (`bun --bun vitest run`). Dashboard and API MSW suites use `defineNetwork` with `@mswjs/interceptors/fetch/web` (`FetchInterceptor`) to avoid Node-internal `_wrapHandle` / `ClientRequestInterceptor` hooks that fail under Bun.
- Any future SSRF-guarded outbound HTTPS client (such as P2 outbound webhooks or link checkers) must pin IPs via `node:https.request({ lookup })` rather than `fetch()` + `undici` `dispatcher`, and must never throw inside `checkServerIdentity` until `oven-sh/bun#50395` and `#46473` are fixed.
- `@effect/sql-pg` + `drizzle-orm/effect-postgres`, `NodeDns`, `html-scan.ts`, `zip-reader.ts`, `pg-boss` cron, Better Auth `scrypt`, and WebCrypto remain unchanged. Remaining deferred Bun follow-ups (native `bun test`, `--type-aware` linting, and promoting AOT once stable) are tracked in #548; the temporary `/usr/local/bin/node` shim was removed in `v0.6.0`.
