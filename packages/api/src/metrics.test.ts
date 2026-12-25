import { assert, describe, it, vi } from "@effect/vitest";
import { MetricsConfig } from "@repo/core";
import { Effect, Exit, Layer, Option, Redacted, Scope } from "effect";
import { HttpRouter } from "effect/http";
import { PrometheusMetrics } from "effect/observability";
import { TestClock } from "effect/testing";

import { MetricsRoutes, RuntimeMetricsSamplerLive } from "./metrics.ts";
import { API_CSP } from "./security-headers.ts";

describe("RuntimeMetricsSamplerLive and MetricsRoutes", () => {
  it.effect(
    "samples initial and periodic runtime metrics and clears its interval timer on scope close",
    () =>
      Effect.gen(function* verifySamplerLifecycle() {
        const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
        const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");

        const scope = yield* Scope.make();

        try {
          yield* Layer.buildWithScope(RuntimeMetricsSamplerLive, scope);

          assert.strictEqual(setIntervalSpy.mock.calls.length, 1);
          assert.strictEqual(setIntervalSpy.mock.calls[0]?.[1], 250);

          const registeredTimer = setIntervalSpy.mock.results[0]?.value;
          assert.isDefined(registeredTimer);

          const initialScrape = yield* PrometheusMetrics.format();

          assert.include(initialScrape, "mailquilt_process_memory_rss_bytes");
          assert.include(initialScrape, "mailquilt_event_loop_lag_ms");

          yield* TestClock.withLive(Effect.sleep("300 millis"));

          const afterTickScrape = yield* PrometheusMetrics.format();

          assert.include(
            afterTickScrape,
            "mailquilt_process_memory_heap_used_bytes"
          );

          yield* Scope.close(scope, Exit.void);

          assert.isTrue(
            clearIntervalSpy.mock.calls.some(
              (call) => call[0] === registeredTimer
            )
          );
        } finally {
          yield* Scope.close(scope, Exit.void);
          setIntervalSpy.mockRestore();
          clearIntervalSpy.mockRestore();
        }
      })
  );

  it.effect(
    "returns 404 when unconfigured, 401 on bad bearer, and 200 Prometheus text with security headers when authorized",
    () =>
      Effect.gen(function* verifyMetricsEndpoint() {
        const { dispose, handler } = HttpRouter.toWebHandler(MetricsRoutes);

        try {
          const unconfiguredCtx = yield* Layer.build(
            Layer.succeed(MetricsConfig, { secret: Option.none() })
          );

          const unconfiguredRes = yield* Effect.promise(() =>
            handler(
              new Request("https://app.example/api/internal/metrics"),
              unconfiguredCtx
            )
          );

          assert.strictEqual(unconfiguredRes.status, 404);
          assert.strictEqual(
            unconfiguredRes.headers.get("cache-control"),
            "no-store"
          );
          assert.strictEqual(
            unconfiguredRes.headers.get("content-security-policy"),
            API_CSP
          );

          const configuredCtx = yield* Layer.build(
            Layer.succeed(MetricsConfig, {
              secret: Option.some(Redacted.make("metrics-secret-token")),
            })
          );

          const unauthorizedRes = yield* Effect.promise(() =>
            handler(
              new Request("https://app.example/api/internal/metrics", {
                headers: { authorization: "Bearer wrong-token" },
              }),
              configuredCtx
            )
          );

          assert.strictEqual(unauthorizedRes.status, 401);
          assert.strictEqual(
            unauthorizedRes.headers.get("www-authenticate"),
            "Bearer"
          );

          const okRes = yield* Effect.promise(() =>
            handler(
              new Request("https://app.example/api/internal/metrics", {
                headers: { authorization: "Bearer metrics-secret-token" },
              }),
              configuredCtx
            )
          );

          assert.strictEqual(okRes.status, 200);
          assert.include(
            okRes.headers.get("content-type") ?? "",
            "text/plain; version=0.0.4"
          );
          assert.strictEqual(okRes.headers.get("cache-control"), "no-store");
          assert.strictEqual(
            okRes.headers.get("referrer-policy"),
            "no-referrer"
          );
          assert.strictEqual(okRes.headers.get("x-robots-tag"), "noindex");
          assert.include(
            yield* Effect.promise(() => okRes.text()),
            "mailquilt_process_memory_rss_bytes"
          );
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );
});
