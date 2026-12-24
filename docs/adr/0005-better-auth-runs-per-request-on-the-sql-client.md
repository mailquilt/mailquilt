# Better Auth runs as a process singleton behind our router on the shared `SqlClient`

> **Updated after [ADR 0022](0022-mailquilt-runs-on-docker-and-postgres-only.md) and #673:** Cloudflare Workers was retired, removing ADR 0003's per-request lifetime restriction on long-lived service instances. Rebuilding `betterAuth()` and its Kysely adapter on every request created unnecessary CPU and allocation overhead, and calling `auth.api.getSession` without database joins issued two sequential queries (`sessions`, then `users`) plus two pool reservations per authenticated API request. Better Auth is now constructed once per server/router build (`BetterAuthLive` / `DefaultBetterAuthMiddleware`) with `advanced.database.joins: true`, while normal API requests verify the signed `__Secure-mailquilt.session_token` cookie in constant time and execute a single joined Drizzle query (`sessions INNER JOIN users`) that also carries `users.instance_admin`.

Better Auth is mounted as one route, `/api/auth/*`, in `ApiLive`. That route returns 404 for any method and path outside our allow list, resolves the client IP, and only then hands the request to the shared Better Auth singleton. Better Auth reaches Postgres through its Kysely adapter over the process's Effect `SqlClient` (`packages/api/src/auth/kysely.ts`), where each Kysely connection reserves one connection from the pool for the duration of a query or transaction so Better Auth's multi-statement writes (such as sign-up) stay atomic. Per-request fiber context (`Clock`, `Logger`, `Tracer`) is propagated into Better Auth's hooks and custom rate-limit storage via `AsyncLocalStorage` so `TestClock` and structured log/trace context continue to work identically across concurrent requests.

For authenticated API endpoints outside `/api/auth/*`, `BetterAuthSessionsLive` (`packages/api/src/auth/signed-in.ts`) verifies the HMAC-SHA-256 cookie signature of `__Secure-mailquilt.session_token` in constant time (`packages/api/src/auth/session-cookie.ts`) and loads the active session and user in one joined Drizzle query (`AccountSessions.findActiveByToken`), returning `instanceAdmin` on `SessionUser` so `asInstanceAdmin` needs no second query. Sliding session refreshes (`updateAge`) continue to run through `GET /api/auth/get-session` on the Better Auth singleton (now using joined queries via `advanced.database.joins: true`).

## Considered Options

- **Keep building Better Auth per request:** wastes CPU on every authenticated API and auth call re-instantiating Better Auth, plugins, and Kysely even though the Workers constraint that originally required it no longer exists.
- **A second Postgres pool (`pg`) for Better Auth:** splits connection accounting across two pools when one Effect `SqlClient` pool already serves the process.
- **Better Auth's Drizzle adapter over `drizzle-orm/pg-proxy`:** the proxy driver has no transactions and decodes values with codecs that don't match Effect's driver.

## Consequences

- Drizzle owns the auth tables' schema and migrations (`packages/db/src/schema.ts`). Better Auth's names are mapped to ours: plural tables through `modelName`, snake_case columns through Kysely's `CamelCasePlugin`. Better Auth's runtime schema check is off; the API tests exercise every table it writes.
- `BetterAuthLive` is built once per server startup (`apps/server/src/main.ts`) and once per test app (`packages/api/test/harness.ts`), keeping test isolation intact while avoiding per-request instantiation. `DefaultBetterAuthMiddleware` lazily memoizes one instance per router if a caller mounts `ApiLive` without `BetterAuthLive`.
- A contract test pins our direct signed-cookie verifier and Drizzle session lookup against real Better Auth cookie issuance, tampering, expiry, revocation, 2FA challenge cookies, `instanceAdmin`, and `updateAge` refreshes.
- The per-account sign-in limit runs as a Better Auth `before` hook, so it counts only attempts that passed the per-IP limit and reads the body Better Auth parsed, JSON or form-encoded.
- The client IP reaches Better Auth only in `x-mailquilt-client-ip`, which our router sets from `CLIENT_IP_HEADER` or the directly connected peer, replacing any value the client sent.
- A Better Auth upgrade that adds an endpoint fails a test until the endpoint is added to `DISABLED_AUTH_PATHS` or, deliberately, to the allow list.
