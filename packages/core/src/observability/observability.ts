import { EMAIL_LOGO_PATH } from "@repo/domain";
import {
  Cause,
  Config,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  Predicate,
  Tracer,
} from "effect";
import {
  HttpClientRequest,
  HttpMiddleware,
  HttpServerError,
  UrlParams,
} from "effect/http";
import {
  OtlpExporter,
  OtlpLogger,
  OtlpMetrics,
  OtlpSerialization,
  OtlpTracer,
} from "effect/observability";

import { parseOptionalBooleanFlag } from "../instance/env-flags.ts";
import { parseReleaseVersion } from "../instance/update-check.ts";
import {
  isScrubbedError,
  scrubErrorOnce,
  scrubLogText,
  scrubUrl,
} from "./log-scrub.ts";

const DEFAULT_OTEL_SERVICE_NAME = "mailquilt";

const ALL_URL_PARAM_NAMES = [/.*/u] as const;

const RedactedUrlParamsLive = Layer.succeed(
  UrlParams.CurrentRedactedNames,
  ALL_URL_PARAM_NAMES
);

const UNSAFE_QUIET_PATH_PATTERN = /[;#\\]|%2f|%5c|%00|\0/iu;

const ENCODED_DOT_PATTERN = /%2e/giu;

const extractQuietCandidatePathname = (rawUrl: string) => {
  let path = rawUrl;

  if (!path.startsWith("/")) {
    const schemeIndex = path.indexOf("://");

    if (schemeIndex === -1) {
      return null;
    }

    const afterScheme = path.slice(schemeIndex + 3);
    const firstDelimiter = afterScheme.search(/[/?#]/u);

    if (firstDelimiter === -1 || afterScheme[firstDelimiter] !== "/") {
      return null;
    }

    path = afterScheme.slice(firstDelimiter);
  }

  const queryIndex = path.indexOf("?");

  return queryIndex === -1 ? path : path.slice(0, queryIndex);
};

const hasDotSegment = (pathname: string) => {
  const normalizedDots = pathname.replace(ENCODED_DOT_PATTERN, ".");

  for (const segment of normalizedDots.split("/")) {
    if (segment === "." || segment === "..") {
      return true;
    }
  }

  return false;
};

const QUIET_EXACT_PATHS = new Set([
  "/health",
  "/t/o",
  "/t/c",
  "/favicon.svg",
  EMAIL_LOGO_PATH,
  "/api/internal/tls-allow",
]);

/**
 * Returns `true` for normalized, non-traversal health probes (`/health`),
 * immutable static assets (`/assets/*`, `/public-pages.*`, `/favicon.svg`,
 * `/mailquilt-logo-dark.png`), high-burst tracking/image endpoints (`/t/o`,
 * `/t/c`, `/images/*`), and internal TLS checks (`/api/internal/tls-allow`)
 * that should be excluded from noisy access logs and OTLP trace spans when
 * healthy while keeping metrics, security headers, and `>= 400` / defect logs
 * intact.
 */
export const isQuietObservabilityPath = (urlOrPath: string) => {
  const pathname = extractQuietCandidatePathname(urlOrPath);

  if (
    pathname === null ||
    UNSAFE_QUIET_PATH_PATTERN.test(pathname) ||
    hasDotSegment(pathname)
  ) {
    return false;
  }

  if (QUIET_EXACT_PATHS.has(pathname)) {
    return true;
  }

  return (
    (pathname.startsWith("/assets/") && pathname.length > "/assets/".length) ||
    (pathname.startsWith("/images/") && pathname.length > "/images/".length) ||
    (pathname.startsWith("/public-pages.") &&
      pathname.length > "/public-pages.".length)
  );
};

const QuietHttpTracerLive = Layer.succeed(
  HttpMiddleware.TracerDisabledWhen,
  (request) =>
    (request.method === "GET" || request.method === "HEAD") &&
    isQuietObservabilityPath(request.url)
);

const SAFE_SPAN_ATTRIBUTE_KEYS = new Set([
  "db.operation.name",
  "db.system",
  "db.system.name",
  "http.request.method",
  "http.response.status_code",
  "http.route",
  "network.protocol.name",
  "network.protocol.version",
  "service.name",
  "service.version",
  "telemetry.sdk.language",
  "telemetry.sdk.name",
  "telemetry.sdk.version",
  "url.scheme",
]);

const VALID_OTEL_TRACES_SAMPLERS = new Set([
  "always_on",
  "always_off",
  "traceidratio",
  "parentbased_always_on",
  "parentbased_always_off",
  "parentbased_traceidratio",
]);

/** Parsed OpenTelemetry trace sampler configuration for `OtlpTracer`. */
export interface OtlpTracesSamplerConfig {
  readonly ratio: number;
  readonly parentBased: boolean;
}

/**
 * Parses and validates `OTEL_TRACES_SAMPLER` and `OTEL_TRACES_SAMPLER_ARG`.
 * Leaving `OTEL_TRACES_SAMPLER` unset keeps the default (100% of sampled spans
 * exported). Invalid sampler names or out-of-range ratios (`[0, 1]`) fail fast
 * so typos are never silently ignored.
 */
export const parseOtlpTracesSampler = (
  rawSampler: string | undefined,
  rawArg: string | undefined
) => {
  const samplerName = rawSampler?.trim().toLowerCase() ?? "";
  const argText = rawArg?.trim() ?? "";

  if (samplerName === "") {
    if (argText !== "") {
      const parsedArg = Number(argText);

      if (!Number.isFinite(parsedArg) || parsedArg < 0 || parsedArg > 1) {
        return Effect.fail(
          new Error("OTEL_TRACES_SAMPLER_ARG must be a number between 0 and 1.")
        );
      }
    }

    return Effect.succeed<OtlpTracesSamplerConfig | undefined>(undefined);
  }

  if (!VALID_OTEL_TRACES_SAMPLERS.has(samplerName)) {
    return Effect.fail(
      new Error(
        `OTEL_TRACES_SAMPLER must be one of: ${[...VALID_OTEL_TRACES_SAMPLERS].join(", ")}.`
      )
    );
  }

  const parentBased = samplerName.startsWith("parentbased_");

  if (samplerName.endsWith("always_on")) {
    return Effect.succeed<OtlpTracesSamplerConfig>({
      parentBased,
      ratio: 1,
    });
  }

  if (samplerName.endsWith("always_off")) {
    return Effect.succeed<OtlpTracesSamplerConfig>({
      parentBased,
      ratio: 0,
    });
  }

  if (argText === "") {
    return Effect.succeed<OtlpTracesSamplerConfig>({
      parentBased,
      ratio: 1,
    });
  }

  const ratio = Number(argText);

  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
    return Effect.fail(
      new Error("OTEL_TRACES_SAMPLER_ARG must be a number between 0 and 1.")
    );
  }

  return Effect.succeed<OtlpTracesSamplerConfig>({
    parentBased,
    ratio,
  });
};

/**
 * Structured JSON logging on stdout/console, keeping `Logger.tracerLogger` so
 * log messages also attach as events on active trace spans.
 */
export const JsonLoggingLive = Logger.layer([
  Logger.consoleJson,
  Logger.tracerLogger,
]);

const parseHttpUrl = (input: string) => {
  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(input));

  if (Option.isNone(parsed)) {
    return null;
  }

  const url = parsed.value;

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    return null;
  }

  return url;
};

/**
 * Parses `OTEL_EXPORTER_OTLP_ENDPOINT`. Unset or blank returns `None` (OTLP
 * export disabled). A valid `http:` or `https:` URL without query/fragment
 * returns `Some(url)`. Anything else fails with an error so a typo doesn't
 * silently drop telemetry.
 */
export const parseOtlpEndpoint = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(Option.none<string>());
  }

  if (parseHttpUrl(trimmed) === null) {
    return Effect.fail(
      new Error(
        "OTEL_EXPORTER_OTLP_ENDPOINT must be an absolute http or https URL."
      )
    );
  }

  return Effect.succeed(Option.some(trimmed));
};

/**
 * Parses `OTEL_EXPORTER_OTLP_HEADERS` (`key=value,key2=value2` with optional
 * percent-encoding per the OpenTelemetry spec). Empty entries are ignored.
 */
export const parseOtlpHeaders = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return;
  }

  const headers: Record<string, string> = {};

  for (const part of trimmed.split(",")) {
    const separator = part.indexOf("=");

    if (separator <= 0) {
      continue;
    }

    const key = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();

    if (key === "") {
      continue;
    }

    let value = rawValue;

    try {
      value = decodeURIComponent(rawValue);
    } catch {
      value = rawValue;
    }

    headers[key] = value;
  }

  return Object.keys(headers).length > 0 ? headers : undefined;
};

const signalUrl = (baseUrl: string, signal: "logs" | "metrics" | "traces") =>
  HttpClientRequest.appendUrl(HttpClientRequest.get(baseUrl), `/v1/${signal}`)
    .url;

const MAX_SCRUBBED_SQL_CACHE_ENTRIES = 1024;

const MAX_SCRUBBED_SQL_CACHE_LENGTH = 8192;

const scrubbedSqlCache = new Map<string, string>();

const scrubSqlQueryText = (text: string) => {
  if (text.length > MAX_SCRUBBED_SQL_CACHE_LENGTH) {
    return scrubLogText(text);
  }

  const cached = scrubbedSqlCache.get(text);

  if (cached !== undefined) {
    scrubbedSqlCache.delete(text);
    scrubbedSqlCache.set(text, cached);

    return cached;
  }

  const scrubbed = scrubLogText(text);

  if (scrubbedSqlCache.size >= MAX_SCRUBBED_SQL_CACHE_ENTRIES) {
    const oldest = scrubbedSqlCache.keys().next().value;

    if (oldest !== undefined) {
      scrubbedSqlCache.delete(oldest);
    }
  }

  scrubbedSqlCache.set(text, scrubbed);

  return scrubbed;
};

const scrubSpanString = (key: string, value: string) => {
  if (key === "db.query.text") {
    return scrubSqlQueryText(value);
  }

  return key === "url.full" || key === "url.path"
    ? scrubUrl(value)
    : scrubLogText(value);
};

type SpanAttributeScrubber = <T>(
  key: string,
  value: T,
  seen?: WeakSet<object>
) => T;

const scrubSpanAttributeValue: SpanAttributeScrubber = <T>(
  key: string,
  value: T,
  seen: WeakSet<object> = new WeakSet<object>()
) => {
  if (SAFE_SPAN_ATTRIBUTE_KEYS.has(key)) {
    return value;
  }

  if (Predicate.isString(value)) {
    // SAFETY: `T` is narrowed to `string` by `Predicate.isString(value)`, and scrubbing preserves string type.
    return scrubSpanString(key, value) as T;
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      // SAFETY: returning a redaction sentinel string breaks cyclic span attributes before OTLP serialization.
      return "[circular]" as T;
    }

    seen.add(value);

    // SAFETY: each element is scrubbed recursively while preserving the array container shape.
    return value.map((item) => scrubSpanAttributeValue(key, item, seen)) as T;
  }

  if (Predicate.isObject(value)) {
    if (value instanceof Date || value instanceof RegExp) {
      // SAFETY: converting Date/RegExp to a scrubbed string prevents secret leakage via OTLP formatting.
      return scrubLogText(String(value)) as T;
    }

    if (value instanceof Error) {
      // SAFETY: `scrubErrorOnce` preserves `Error` type while redacting message, name, and stack.
      return scrubErrorOnce(value) as T;
    }

    if (seen.has(value)) {
      // SAFETY: returning a redaction sentinel string breaks cyclic span attributes before OTLP serialization.
      return "[circular]" as T;
    }

    seen.add(value);

    const scrubbedEntries = Object.entries(value).map(([entryKey, entryVal]) =>
      SAFE_SPAN_ATTRIBUTE_KEYS.has(entryKey)
        ? ([entryKey, entryVal] as const)
        : ([
            scrubLogText(entryKey),
            scrubSpanAttributeValue(entryKey, entryVal, seen),
          ] as const)
    );

    // SAFETY: preserves plain-object shape with every non-safe nested value scrubbed.
    return Object.fromEntries(scrubbedEntries) as T;
  }

  return value;
};

const scrubSpanAttributes = (attributes: Tracer.SpanLink["attributes"]) =>
  Object.fromEntries(
    Object.entries(attributes).flatMap(([key, value]) =>
      key === "url.query" ? [] : [[key, scrubSpanAttributeValue(key, value)]]
    )
  );

const scrubSpanLinks = (links: readonly Tracer.SpanLink[]) =>
  links.map((link) => ({
    attributes: scrubSpanAttributes(link.attributes),
    span: link.span,
  }));

interface SanitizedRequestErrorProps {
  cause?: unknown;
  description?: string;
  request: HttpServerError.HttpServerError["request"];
}

interface SanitizedRequestParseErrorProps extends SanitizedRequestErrorProps {
  reason?: "BodyTooLarge" | "Parse";
}

const sanitizeHttpServerError = (error: HttpServerError.HttpServerError) => {
  const { reason } = error;

  const request = reason.request.modify({
    url: scrubUrl(reason.request.url),
  });

  const baseProps: SanitizedRequestErrorProps = { request };

  if (reason.cause !== undefined) {
    baseProps.cause = reason.cause;
  }

  if (reason.description !== undefined) {
    baseProps.description = reason.description;
  }

  switch (reason._tag) {
    case "ResponseError": {
      return new HttpServerError.HttpServerError({
        reason: new HttpServerError.ResponseError({
          ...baseProps,
          response: reason.response,
        }),
      });
    }

    case "InternalError": {
      return new HttpServerError.HttpServerError({
        reason: new HttpServerError.InternalError(baseProps),
      });
    }

    case "RequestParseError": {
      const parseProps: SanitizedRequestParseErrorProps = { ...baseProps };

      if (reason.reason !== undefined) {
        parseProps.reason = reason.reason;
      }

      return new HttpServerError.HttpServerError({
        reason: new HttpServerError.RequestParseError(parseProps),
      });
    }

    case "RouteNotFound": {
      return new HttpServerError.HttpServerError({
        reason: new HttpServerError.RouteNotFound(baseProps),
      });
    }

    default: {
      return error;
    }
  }
};

const scrubSpanExit = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) {
    return exit;
  }

  let alreadyScrubbed = true;

  for (const reason of exit.cause.reasons) {
    if (Cause.isInterruptReason(reason)) {
      continue;
    }

    if (reason._tag !== "Die" || !isScrubbedError(reason.defect)) {
      alreadyScrubbed = false;
      break;
    }
  }

  if (alreadyScrubbed) {
    return exit;
  }

  const interruptReasons = exit.cause.reasons.filter(Cause.isInterruptReason);

  const errorReasons = exit.cause.reasons.flatMap((reason) => {
    if (Cause.isInterruptReason(reason)) {
      return [];
    }

    if (
      reason._tag === "Fail" &&
      HttpServerError.isHttpServerError(reason.error)
    ) {
      return [Cause.makeFailReason(sanitizeHttpServerError(reason.error))];
    }

    if (
      reason._tag === "Die" &&
      HttpServerError.isHttpServerError(reason.defect)
    ) {
      return [Cause.makeDieReason(sanitizeHttpServerError(reason.defect))];
    }

    return [reason];
  });

  const scrubbedReasons = Cause.prettyErrors(Cause.fromReasons(errorReasons), {
    includeCauseInStack: true,
  }).map((error) => Cause.makeDieReason(scrubErrorOnce(error)));

  return Exit.failCause(
    Cause.fromReasons([...scrubbedReasons, ...interruptReasons])
  );
};

const wrapSpan = (span: Tracer.Span) =>
  ({
    _tag: "Span",
    addLinks: (links) => {
      if (span.status._tag === "Ended" || !span.sampled) {
        return;
      }

      span.addLinks(scrubSpanLinks(links));
    },
    get annotations() {
      return span.annotations;
    },
    attribute: (key, value) => {
      if (
        span.status._tag === "Ended" ||
        key === "url.query" ||
        !span.sampled
      ) {
        return;
      }

      span.attribute(key, scrubSpanAttributeValue(key, value));
    },
    get attributes() {
      return span.attributes;
    },
    end: (endTime, exit) => {
      if (span.status._tag === "Ended") {
        return;
      }

      span.end(endTime, span.sampled ? scrubSpanExit(exit) : exit);
    },
    event: (name, startTime, attributes) => {
      if (span.status._tag === "Ended" || !span.sampled) {
        return;
      }

      span.event(
        scrubLogText(name),
        startTime,
        attributes ? scrubSpanAttributes(attributes) : undefined
      );
    },
    get kind() {
      return span.kind;
    },
    get links() {
      return span.links;
    },
    get name() {
      return span.name;
    },
    get parent() {
      return span.parent;
    },
    get sampled() {
      return span.sampled;
    },
    get spanId() {
      return span.spanId;
    },
    get status() {
      return span.status;
    },
    get traceId() {
      return span.traceId;
    },
  }) satisfies Tracer.Span;

const isDefinitelyUnsampled = (
  options: Parameters<Tracer.Tracer["span"]>[0],
  sampler: OtlpTracesSamplerConfig | undefined
) => {
  if (!options.sampled) {
    return true;
  }

  if (sampler === undefined) {
    return false;
  }

  if (sampler.parentBased && Option.isSome(options.parent)) {
    return !options.parent.value.sampled;
  }

  return sampler.ratio <= 0;
};

const scrubTracer = (
  tracer: Tracer.Tracer,
  sampler: OtlpTracesSamplerConfig | undefined
) =>
  Tracer.make({
    context: tracer.context,
    span: (options) => {
      if (isDefinitelyUnsampled(options, sampler)) {
        return tracer.span(options);
      }

      const span = tracer.span({
        ...options,
        links:
          options.links.length === 0
            ? options.links
            : scrubSpanLinks(options.links),
        name: scrubLogText(options.name),
      });

      return span.sampled ? wrapSpan(span) : span;
    },
  });

const BaseObservabilityLive = Layer.mergeAll(
  JsonLoggingLive,
  RedactedUrlParamsLive,
  QuietHttpTracerLive
);

/**
 * Configures Mailquilt's observability from the environment:
 *
 * - Always installs structured JSON console logging (`Logger.consoleJson`).
 * - Redacts all URL query parameter values (`UrlParams.CurrentRedactedNames`),
 *   disables noisy HTTP tracing on `/health` and `/assets/*`, and wraps the
 *   OTLP tracer so `url.full`, `url.path`, `url.query`, span events, and 5xx
 *   `ResponseError` / failure causes strip query, hash, and semicolon
 *   parameters and pass through `scrubLogText` before export.
 * - Exports gzip-compressed OpenTelemetry traces (`/v1/traces`), logs
 *   (`/v1/logs`), and metrics (`/v1/metrics`) over OTLP/HTTP JSON **only**
 *   when `OTEL_EXPORTER_OTLP_ENDPOINT` is set and `OTEL_SDK_DISABLED` is not
 *   `"true"`. Supports optional `OTEL_TRACES_SAMPLER` and
 *   `OTEL_TRACES_SAMPLER_ARG` head-based sampling.
 */
export const ObservabilityFromEnv = Layer.unwrap(
  Effect.gen(function* observabilityFromEnv() {
    const rawEndpoint = yield* Config.option(
      Config.String("OTEL_EXPORTER_OTLP_ENDPOINT")
    ).pipe(Effect.orDie);

    const rawDisabled = yield* Config.option(
      Config.String("OTEL_SDK_DISABLED")
    ).pipe(Effect.orDie);

    const disabled = yield* parseOptionalBooleanFlag(
      "OTEL_SDK_DISABLED",
      Option.getOrUndefined(rawDisabled)
    );

    if (disabled) {
      return BaseObservabilityLive;
    }

    const endpoint = yield* parseOtlpEndpoint(
      Option.getOrUndefined(rawEndpoint)
    ).pipe(Effect.orDie);

    const rawSampler = yield* Config.option(
      Config.String("OTEL_TRACES_SAMPLER")
    ).pipe(Effect.orDie);

    const rawSamplerArg = yield* Config.option(
      Config.String("OTEL_TRACES_SAMPLER_ARG")
    ).pipe(Effect.orDie);

    const sampler = yield* parseOtlpTracesSampler(
      Option.getOrUndefined(rawSampler),
      Option.getOrUndefined(rawSamplerArg)
    ).pipe(Effect.orDie);

    if (Option.isNone(endpoint)) {
      return BaseObservabilityLive;
    }

    const rawHeaders = yield* Config.option(
      Config.String("OTEL_EXPORTER_OTLP_HEADERS")
    ).pipe(Effect.orDie);

    const rawServiceName = yield* Config.option(
      Config.String("OTEL_SERVICE_NAME")
    ).pipe(Effect.orDie);

    const rawVersion = yield* Config.option(
      Config.String("MAILQUILT_VERSION")
    ).pipe(Effect.orDie);

    const serviceName =
      Option.getOrUndefined(rawServiceName)?.trim() ||
      DEFAULT_OTEL_SERVICE_NAME;

    const serviceVersion =
      Option.getOrUndefined(
        parseReleaseVersion(Option.getOrUndefined(rawVersion))
      ) ?? undefined;

    const headers = parseOtlpHeaders(Option.getOrUndefined(rawHeaders));
    const resource = { serviceName, serviceVersion };

    const otlpTracerLayer = OtlpTracer.make({
      compression: "gzip",
      headers,
      resource,
      sampler,
      url: signalUrl(endpoint.value, "traces"),
    }).pipe(
      Effect.map((tracer) => scrubTracer(tracer, sampler)),
      Layer.effect(Tracer.Tracer),
      Layer.provideMerge(OtlpExporter.layerFlusher)
    );

    const otlpLayer = Layer.mergeAll(
      otlpTracerLayer,
      OtlpLogger.layer({
        compression: "gzip",
        headers,
        mergeWithExisting: true,
        resource,
        url: signalUrl(endpoint.value, "logs"),
      }),
      OtlpMetrics.layer({
        compression: "gzip",
        headers,
        resource,
        url: signalUrl(endpoint.value, "metrics"),
      })
    ).pipe(Layer.provide(OtlpSerialization.layerJson));

    return otlpLayer.pipe(Layer.provideMerge(BaseObservabilityLive));
  })
);
