import { assert, layer } from "@effect/vitest";
import { Effect } from "effect";

import { API_CSP } from "../src/security-headers.ts";
import { APP_URL, AppFetch, makeTestApp } from "./harness.ts";

const METRICS_SECRET = "prometheus-scrape-shared-secret-32chars";
const PUBLIC_PAGES_ORIGIN = "http://pages.mailquilt.test";

const assertInternalSecurityHeaders = (response: Response) => {
  assert.strictEqual(response.headers.get("cache-control"), "no-store");
  assert.strictEqual(response.headers.get("referrer-policy"), "no-referrer");
  assert.strictEqual(response.headers.get("x-robots-tag"), "noindex");
  assert.strictEqual(response.headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
  assert.strictEqual(response.headers.get("content-security-policy"), API_CSP);
};

layer(makeTestApp(), { timeout: "2 minutes" })(
  "Internal metrics endpoint when METRICS_SECRET is unset",
  (test) => {
    test.effect(
      "returns 404 with internal security headers when METRICS_SECRET is not configured",
      () =>
        Effect.gen(function* disabledMetrics() {
          const fetchApp = yield* AppFetch;

          const response = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}/api/internal/metrics`, {
              headers: { authorization: `Bearer ${METRICS_SECRET}` },
            })
          );

          assert.strictEqual(response.status, 404);
          assertInternalSecurityHeaders(response);
        })
    );
  }
);

layer(
  makeTestApp({
    metricsSecret: METRICS_SECRET,
    publicPagesUrl: PUBLIC_PAGES_ORIGIN,
  }),
  { timeout: "2 minutes" }
)("Internal metrics endpoint when METRICS_SECRET is set", (test) => {
  test.effect(
    "enforces Bearer auth, serves Prometheus text with live runtime metrics, and blocks PUBLIC_PAGES_URL",
    () =>
      Effect.gen(function* enabledMetrics() {
        const fetchApp = yield* AppFetch;

        const scrape = (options?: {
          readonly auth?: string | null;
          readonly origin?: string;
        }) =>
          Effect.promise(() => {
            const headers: Record<string, string> = {};

            if (options?.auth !== null) {
              headers.authorization =
                options?.auth ?? `Bearer ${METRICS_SECRET}`;
            }

            return fetchApp(
              `${options?.origin ?? APP_URL}/api/internal/metrics`,
              { headers }
            );
          });

        const missingAuth = yield* scrape({ auth: null });

        assert.strictEqual(missingAuth.status, 401);
        assert.strictEqual(
          missingAuth.headers.get("www-authenticate"),
          "Bearer"
        );
        assertInternalSecurityHeaders(missingAuth);

        for (const badAuth of [
          "Basic dXNlcjpwYXNz",
          "Bearer ",
          "Bearer wrong-secret",
          `Bearer ${METRICS_SECRET}x`,
        ]) {
          const rejected = yield* scrape({ auth: badAuth });

          assert.strictEqual(rejected.status, 401);
          assert.strictEqual(
            rejected.headers.get("www-authenticate"),
            "Bearer"
          );
          assertInternalSecurityHeaders(rejected);
        }

        const blockedOnPublicOrigin = yield* scrape({
          origin: PUBLIC_PAGES_ORIGIN,
        });

        assert.strictEqual(blockedOnPublicOrigin.status, 404);

        const missingRouteResponse = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}/api/does-not-exist`)
        );

        assert.strictEqual(missingRouteResponse.status, 404);

        const healthResponse = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}/health`)
        );

        assert.strictEqual(healthResponse.status, 200);

        const okResponse = yield* scrape();

        assert.strictEqual(okResponse.status, 200);
        assert.strictEqual(
          okResponse.headers.get("content-type"),
          "text/plain; version=0.0.4; charset=utf-8"
        );
        assertInternalSecurityHeaders(okResponse);

        const body = yield* Effect.promise(() => okResponse.text());

        assert.include(body, "# TYPE mailquilt_http_requests_total counter");
        assert.include(
          body,
          'mailquilt_http_requests_total{method="GET",route_group="health",status_class="2xx"}'
        );
        assert.include(
          body,
          'mailquilt_http_requests_total{method="GET",route_group="api",status_class="4xx"}'
        );
        assert.notInclude(
          body,
          'mailquilt_http_requests_total{method="GET",route_group="api",status_class="5xx"}'
        );
        assert.include(
          body,
          "# TYPE mailquilt_http_request_duration_ms histogram"
        );
        assert.include(
          body,
          'mailquilt_http_request_duration_ms_count{route_group="health"}'
        );
        assert.include(body, "# TYPE mailquilt_process_memory_rss_bytes gauge");
        assert.include(
          body,
          "# TYPE mailquilt_process_memory_heap_used_bytes gauge"
        );
        assert.include(
          body,
          "# TYPE mailquilt_process_memory_heap_total_bytes gauge"
        );
        assert.include(
          body,
          "# TYPE mailquilt_process_memory_external_bytes gauge"
        );
        assert.include(body, "# TYPE mailquilt_event_loop_lag_ms gauge");
        assert.notInclude(body, METRICS_SECRET);

        const loopbackOk = yield* scrape({ origin: "http://127.0.0.1:3000" });

        assert.strictEqual(loopbackOk.status, 200);
      })
  );
});
