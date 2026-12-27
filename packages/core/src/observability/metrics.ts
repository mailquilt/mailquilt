import { Effect, Metric } from "effect";
import type { Context } from "effect";

const HTTP_DURATION_BUCKETS_MS = [
  1, 2.5, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000,
] as const;

const PROVIDER_SEND_DURATION_BUCKETS_MS = [
  5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 30_000,
] as const;

const QUEUE_JOB_DURATION_BUCKETS_MS = [
  5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 30_000, 60_000,
] as const;

const KNOWN_HTTP_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

const PUBLIC_PAGE_PREFIXES = [
  "/archive",
  "/unsubscribe",
  "/onboarding-unsubscribe",
  "/preferences",
  "/confirm",
  "/subscribe",
  "/legal",
  "/abuse",
] as const;

type HttpRouteGroup =
  | "api"
  | "auth"
  | "mcp"
  | "oauth"
  | "tracking_open"
  | "tracking_click"
  | "webhook"
  | "public_page"
  | "image"
  | "health"
  | "static"
  | "internal";

type EmailSendOutcome = "sent" | "deferred" | "bounced" | "failed";

type QueueJobOutcome = "completed" | "deferred" | "failed" | "interrupted";

interface ProcessMemorySnapshot {
  readonly external: number;
  readonly heapTotal: number;
  readonly heapUsed: number;
  readonly rss: number;
}

const matchesPrefix = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

/**
 * Classifies a normalized request pathname into a fixed, low-cardinality
 * route group so metric labels never carry PII, tokens, or raw IDs.
 */
export const classifyHttpRouteGroup = (pathname: string) => {
  if (pathname === "/health") {
    return "health" as const;
  }

  if (matchesPrefix(pathname, "/api/internal")) {
    return "internal" as const;
  }

  if (matchesPrefix(pathname, "/api/auth")) {
    return "auth" as const;
  }

  if (matchesPrefix(pathname, "/mcp")) {
    return "mcp" as const;
  }

  if (pathname.startsWith("/.well-known/oauth-")) {
    return "oauth" as const;
  }

  if (
    matchesPrefix(pathname, "/api/webhooks") ||
    matchesPrefix(pathname, "/webhooks")
  ) {
    return "webhook" as const;
  }

  if (matchesPrefix(pathname, "/api")) {
    return "api" as const;
  }

  if (matchesPrefix(pathname, "/t/o")) {
    return "tracking_open" as const;
  }

  if (matchesPrefix(pathname, "/t/c")) {
    return "tracking_click" as const;
  }

  if (matchesPrefix(pathname, "/images")) {
    return "image" as const;
  }

  if (PUBLIC_PAGE_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix))) {
    return "public_page" as const;
  }

  return "static" as const;
};

const normalizeHttpMethod = (method: string) => {
  const upper = method.toUpperCase();

  return KNOWN_HTTP_METHODS.has(upper) ? upper : "OTHER";
};

const classifyHttpStatusClass = (status: number) => {
  if (status >= 200 && status < 300) {
    return "2xx" as const;
  }

  if (status >= 300 && status < 400) {
    return "3xx" as const;
  }

  if (status >= 400 && status < 500) {
    return "4xx" as const;
  }

  if (status >= 500 && status < 600) {
    return "5xx" as const;
  }

  return "other" as const;
};

const httpRequestsTotal = Metric.counter("mailquilt_http_requests_total", {
  description: "Total HTTP requests handled by Mailquilt",
  incremental: true,
});

const httpRequestDurationMs = Metric.histogram(
  "mailquilt_http_request_duration_ms",
  {
    boundaries: HTTP_DURATION_BUCKETS_MS,
    description: "HTTP request duration in milliseconds",
  }
);

const emailSendsTotal = Metric.counter("mailquilt_email_sends_total", {
  description: "Total email send attempts by provider and outcome",
  incremental: true,
});

const providerSendDurationMs = Metric.histogram(
  "mailquilt_provider_send_duration_ms",
  {
    boundaries: PROVIDER_SEND_DURATION_BUCKETS_MS,
    description: "Email provider send duration in milliseconds",
  }
);

const queueJobsTotal = Metric.counter("mailquilt_queue_jobs_total", {
  description: "Total queue jobs processed by queue and outcome",
  incremental: true,
});

const queueJobDurationMs = Metric.histogram("mailquilt_queue_job_duration_ms", {
  boundaries: QUEUE_JOB_DURATION_BUCKETS_MS,
  description: "Queue job processing duration in milliseconds",
});

const eventLoopLagMs = Metric.gauge("mailquilt_event_loop_lag_ms", {
  description: "Sampled event loop lag in milliseconds",
});

const processMemoryRssBytes = Metric.gauge(
  "mailquilt_process_memory_rss_bytes",
  {
    description: "Process resident set size in bytes",
  }
);

const processMemoryHeapUsedBytes = Metric.gauge(
  "mailquilt_process_memory_heap_used_bytes",
  {
    description: "Process heap used in bytes",
  }
);

const processMemoryHeapTotalBytes = Metric.gauge(
  "mailquilt_process_memory_heap_total_bytes",
  {
    description: "Process heap total in bytes",
  }
);

const processMemoryExternalBytes = Metric.gauge(
  "mailquilt_process_memory_external_bytes",
  {
    description: "Process external memory in bytes",
  }
);

const MAX_DYNAMIC_METRIC_HANDLES = 128;

const httpRequestsCounters = new Map<string, typeof httpRequestsTotal>();

const httpRequestDurationHistograms = new Map<
  HttpRouteGroup,
  typeof httpRequestDurationMs
>();

const emailSendsCounters = new Map<string, typeof emailSendsTotal>();

const providerSendDurationHistograms = new Map<
  string,
  typeof providerSendDurationMs
>();

const queueJobsCounters = new Map<string, typeof queueJobsTotal>();

const queueJobDurationHistograms = new Map<string, typeof queueJobDurationMs>();

const getOrCreateBounded = <K, V>(
  cache: Map<K, V>,
  key: K,
  maxEntries: number,
  create: () => V
) => {
  const existing = cache.get(key);

  if (existing !== undefined) {
    return existing;
  }

  const value = create();

  if (cache.size < maxEntries) {
    cache.set(key, value);
  }

  return value;
};

const getHttpRequestsCounter = (
  method: string,
  routeGroup: HttpRouteGroup,
  statusClass: ReturnType<typeof classifyHttpStatusClass>
) => {
  const key = `${method}\0${routeGroup}\0${statusClass}`;
  const existing = httpRequestsCounters.get(key);

  if (existing !== undefined) {
    return existing;
  }

  const counter = Metric.withAttributes(httpRequestsTotal, {
    method,
    route_group: routeGroup,
    status_class: statusClass,
  });

  httpRequestsCounters.set(key, counter);

  return counter;
};

const getHttpRequestDurationHistogram = (routeGroup: HttpRouteGroup) => {
  const existing = httpRequestDurationHistograms.get(routeGroup);

  if (existing !== undefined) {
    return existing;
  }

  const histogram = Metric.withAttributes(httpRequestDurationMs, {
    route_group: routeGroup,
  });

  httpRequestDurationHistograms.set(routeGroup, histogram);

  return histogram;
};

/** Records HTTP request count and duration with low-cardinality labels. */
export const recordHttpRequestMetrics = (input: {
  readonly durationMs: number;
  readonly method: string;
  readonly routeGroup: HttpRouteGroup;
  readonly status: number;
}) => {
  const method = normalizeHttpMethod(input.method);
  const statusClass = classifyHttpStatusClass(input.status);
  const duration = Math.max(0, input.durationMs);

  const counter = getHttpRequestsCounter(method, input.routeGroup, statusClass);
  const histogram = getHttpRequestDurationHistogram(input.routeGroup);

  return Effect.withFiber((fiber) => {
    counter.updateUnsafe(1, fiber.context);
    histogram.updateUnsafe(duration, fiber.context);

    return Effect.void;
  });
};

/** Records one provider email send attempt and its duration. */
export const recordEmailSendMetrics = (input: {
  readonly durationMs: number;
  readonly outcome: EmailSendOutcome;
  readonly provider: string;
}) => {
  const duration = Math.max(0, input.durationMs);

  const counter = getOrCreateBounded(
    emailSendsCounters,
    `${input.provider}\0${input.outcome}`,
    MAX_DYNAMIC_METRIC_HANDLES,
    () =>
      Metric.withAttributes(emailSendsTotal, {
        outcome: input.outcome,
        provider: input.provider,
      })
  );

  const histogram = getOrCreateBounded(
    providerSendDurationHistograms,
    input.provider,
    MAX_DYNAMIC_METRIC_HANDLES,
    () =>
      Metric.withAttributes(providerSendDurationMs, {
        provider: input.provider,
      })
  );

  return Effect.withFiber((fiber) => {
    counter.updateUnsafe(1, fiber.context);
    histogram.updateUnsafe(duration, fiber.context);

    return Effect.void;
  });
};

/** Records one queue job execution outcome and duration. */
export const recordQueueJobMetrics = (input: {
  readonly durationMs: number;
  readonly outcome: QueueJobOutcome;
  readonly queue: string;
}) => {
  const duration = Math.max(0, input.durationMs);

  const counter = getOrCreateBounded(
    queueJobsCounters,
    `${input.queue}\0${input.outcome}`,
    MAX_DYNAMIC_METRIC_HANDLES,
    () =>
      Metric.withAttributes(queueJobsTotal, {
        outcome: input.outcome,
        queue: input.queue,
      })
  );

  const histogram = getOrCreateBounded(
    queueJobDurationHistograms,
    input.queue,
    MAX_DYNAMIC_METRIC_HANDLES,
    () =>
      Metric.withAttributes(queueJobDurationMs, {
        queue: input.queue,
      })
  );

  return Effect.withFiber((fiber) => {
    counter.updateUnsafe(1, fiber.context);
    histogram.updateUnsafe(duration, fiber.context);

    return Effect.void;
  });
};

/** Synchronously updates event-loop lag and process memory gauges in a context. */
export const recordRuntimeSnapshotUnsafe = (
  context: Context.Context<never>,
  input: {
    readonly eventLoopLagMs?: number;
    readonly memory: ProcessMemorySnapshot;
  }
) => {
  if (input.eventLoopLagMs !== undefined) {
    eventLoopLagMs.updateUnsafe(Math.max(0, input.eventLoopLagMs), context);
  }

  processMemoryRssBytes.updateUnsafe(Math.max(0, input.memory.rss), context);
  processMemoryHeapUsedBytes.updateUnsafe(
    Math.max(0, input.memory.heapUsed),
    context
  );
  processMemoryHeapTotalBytes.updateUnsafe(
    Math.max(0, input.memory.heapTotal),
    context
  );
  processMemoryExternalBytes.updateUnsafe(
    Math.max(0, input.memory.external),
    context
  );
};

/** Updates event-loop lag and process memory gauges in the current Effect context. */
export const recordRuntimeSnapshot = (input: {
  readonly eventLoopLagMs?: number;
  readonly memory: ProcessMemorySnapshot;
}) =>
  Effect.gen(function* updateRuntimeSnapshot() {
    const context = yield* Effect.context<never>();

    recordRuntimeSnapshotUnsafe(context, input);
  });
