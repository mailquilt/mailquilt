import {
  classifyHttpRouteGroup,
  MetricsConfig,
  recordHttpRequestMetrics,
  recordRuntimeSnapshot,
  recordRuntimeSnapshotUnsafe,
} from "@repo/core";
import { Effect, Exit, Layer, Option, Redacted } from "effect";
import {
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { PrometheusMetrics } from "effect/observability";

import { isInternalBearerAuthorized } from "./internal-bearer.ts";
import { API_CSP, extractRequestPathname } from "./security-headers.ts";

const INTERNAL_METRICS_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": API_CSP,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex",
} as const;

const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

const EVENT_LOOP_SAMPLE_INTERVAL_MS = 250;

let latestEventLoopLagMs = 0;

const currentMemorySnapshot = () => {
  const usage = process.memoryUsage();

  return {
    external: usage.external,
    heapTotal: usage.heapTotal,
    heapUsed: usage.heapUsed,
    rss: usage.rss,
  };
};

/**
 * Scoped layer that periodically samples event-loop lag and live process memory
 * usage into Effect's `Metric` registry using an unref'd timer so it feeds both
 * OTLP `/v1/metrics` and Prometheus scrapes without blocking process exit.
 */
export const RuntimeMetricsSamplerLive = Layer.effectDiscard(
  Effect.gen(function* startRuntimeMetricsSampler() {
    const context = yield* Effect.context<never>();

    recordRuntimeSnapshotUnsafe(context, {
      eventLoopLagMs: latestEventLoopLagMs,
      memory: currentMemorySnapshot(),
    });

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        let expectedAt = performance.now() + EVENT_LOOP_SAMPLE_INTERVAL_MS;

        const timer = setInterval(() => {
          const now = performance.now();
          const lagMs = Math.max(0, now - expectedAt);

          latestEventLoopLagMs = lagMs;
          expectedAt = now + EVENT_LOOP_SAMPLE_INTERVAL_MS;

          recordRuntimeSnapshotUnsafe(context, {
            eventLoopLagMs: lagMs,
            memory: currentMemorySnapshot(),
          });
        }, EVENT_LOOP_SAMPLE_INTERVAL_MS);

        timer.unref();

        return timer;
      }),
      (timer) =>
        Effect.sync(() => {
          clearInterval(timer);
        })
    );
  })
);

/**
 * Global `HttpRouter` middleware that records low-cardinality HTTP request
 * count (`mailquilt_http_requests_total`) and duration
 * (`mailquilt_http_request_duration_ms`) metrics for every request.
 */
export const HttpMetricsMiddleware = HttpRouter.middleware(
  Effect.succeed((httpEffect) =>
    Effect.gen(function* measureHttpRequest() {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const startedAt = performance.now();
      const pathname = extractRequestPathname(request);
      const routeGroup = classifyHttpRouteGroup(pathname);
      const exit = yield* Effect.exit(httpEffect);
      const durationMs = Math.max(0, performance.now() - startedAt);

      const status = Exit.isSuccess(exit)
        ? exit.value.status
        : HttpServerError.causeResponseStripped(exit.cause)[0].status;

      yield* recordHttpRequestMetrics({
        durationMs,
        method: request.method,
        routeGroup,
        status,
      });

      return yield* exit;
    })
  ),
  { global: true }
);

const scrapeMetrics = Effect.gen(function* handleInternalMetrics() {
  const config = yield* MetricsConfig;

  if (Option.isNone(config.secret)) {
    return HttpServerResponse.empty({
      headers: INTERNAL_METRICS_HEADERS,
      status: 404,
    });
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  if (
    !isInternalBearerAuthorized(
      request.headers.authorization,
      Redacted.value(config.secret.value)
    )
  ) {
    return HttpServerResponse.empty({
      headers: {
        ...INTERNAL_METRICS_HEADERS,
        "WWW-Authenticate": "Bearer",
      },
      status: 401,
    });
  }

  yield* recordRuntimeSnapshot({
    eventLoopLagMs: latestEventLoopLagMs,
    memory: currentMemorySnapshot(),
  });

  const body = yield* PrometheusMetrics.format();

  return HttpServerResponse.text(body, {
    contentType: PROMETHEUS_CONTENT_TYPE,
    headers: INTERNAL_METRICS_HEADERS,
    status: 200,
  });
});

/**
 * Internal Prometheus scrape endpoint (`GET /api/internal/metrics`).
 * Returns `200 OK` with Prometheus exposition text when `METRICS_SECRET` is
 * configured and authenticated via `Authorization: Bearer <secret>`. Returns
 * `401` on missing/invalid credentials and `404` when `METRICS_SECRET` is
 * unset or when accessed on `PUBLIC_PAGES_URL`.
 */
export const MetricsRoutes = HttpRouter.add(
  "GET",
  "/api/internal/metrics",
  scrapeMetrics
);
