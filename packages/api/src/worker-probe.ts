import { checkHealth } from "@repo/core";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { HttpMetricsMiddleware, MetricsRoutes } from "./metrics.ts";
import { SecurityHeadersMiddleware } from "./security-headers.ts";

const healthProbe = checkHealth.pipe(
  Effect.map((health) =>
    HttpServerResponse.text(JSON.stringify({ database: health.database }), {
      contentType: "application/json",
      status: 200,
    })
  ),
  Effect.catchTag("DatabaseUnreachable", () =>
    Effect.succeed(
      HttpServerResponse.text(JSON.stringify({ _tag: "DatabaseUnreachable" }), {
        contentType: "application/json",
        status: 503,
      })
    )
  )
);

const HealthProbeRoutes = HttpRouter.add("GET", "/health", healthProbe);

/**
 * Minimal HTTP router for `MAILQUILT_RUNTIME_MODE=worker` replicas.
 * Exposes only `GET /health` (DB readiness) and `GET /api/internal/metrics`
 * (guarded by `METRICS_SECRET`) under `SecurityHeadersMiddleware` and
 * `HttpMetricsMiddleware`, returning `404` on every other route.
 */
export const WorkerProbeLive = Layer.mergeAll(
  HealthProbeRoutes,
  MetricsRoutes,
  HttpMetricsMiddleware,
  SecurityHeadersMiddleware
);
