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
import { HttpClientRequest, HttpServerError, UrlParams } from "effect/http";
import {
  OtlpExporter,
  OtlpLogger,
  OtlpMetrics,
  OtlpSerialization,
  OtlpTracer,
} from "effect/observability";

import { parseOptionalBooleanFlag } from "./env-flags.ts";
import { scrubLogText, scrubUrl } from "./log-scrub.ts";
import { parseReleaseVersion } from "./update-check.ts";

const DEFAULT_OTEL_SERVICE_NAME = "mailquilt";

const ALL_URL_PARAM_NAMES = [/.*/u] as const;

const RedactedUrlParamsLive = Layer.succeed(
  UrlParams.CurrentRedactedNames,
  ALL_URL_PARAM_NAMES
);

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

const scrubSpanAttributeValue = <T>(key: string, value: T) => {
  if (!Predicate.isString(value) || key === "http.route") {
    return value;
  }

  return key === "url.full" || key === "url.path"
    ? scrubUrl(value)
    : scrubLogText(value);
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

const scrubError = (error: Error) => {
  const scrubbed = new Error(scrubLogText(error.message));

  scrubbed.name = scrubLogText(error.name);
  scrubbed.stack = scrubLogText(
    error.stack ?? `${scrubbed.name}: ${scrubbed.message}`
  );

  return scrubbed;
};

const scrubSpanExit = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) {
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
  }).map((error) => Cause.makeDieReason(scrubError(error)));

  return Exit.failCause(
    Cause.fromReasons([...scrubbedReasons, ...interruptReasons])
  );
};

const wrapSpan = (span: Tracer.Span) =>
  ({
    _tag: "Span",
    addLinks: (links) => {
      if (span.status._tag === "Ended") {
        return;
      }

      span.addLinks(scrubSpanLinks(links));
    },
    get annotations() {
      return span.annotations;
    },
    attribute: (key, value) => {
      if (span.status._tag === "Ended" || key === "url.query") {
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

      span.end(endTime, scrubSpanExit(exit));
    },
    event: (name, startTime, attributes) => {
      if (span.status._tag === "Ended") {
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

const scrubTracer = (tracer: Tracer.Tracer) =>
  Tracer.make({
    context: tracer.context,
    span: (options) =>
      wrapSpan(
        tracer.span({
          ...options,
          links: scrubSpanLinks(options.links),
          name: scrubLogText(options.name),
        })
      ),
  });

/**
 * Configures Mailquilt's observability from the environment:
 *
 * - Always installs structured JSON console logging (`Logger.consoleJson`).
 * - Redacts all URL query parameter values (`UrlParams.CurrentRedactedNames`)
 *   and wraps the OTLP tracer so `url.full`, `url.path`, `url.query`, span
 *   events, and 5xx `ResponseError` / failure causes strip query, hash, and
 *   semicolon parameters and pass through `scrubLogText` before export.
 * - Exports OpenTelemetry traces (`/v1/traces`), logs (`/v1/logs`), and
 *   metrics (`/v1/metrics`) over OTLP/HTTP JSON **only** when
 *   `OTEL_EXPORTER_OTLP_ENDPOINT` is set and `OTEL_SDK_DISABLED` is not
 *   `"true"`.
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
      return Layer.mergeAll(JsonLoggingLive, RedactedUrlParamsLive);
    }

    const endpoint = yield* parseOtlpEndpoint(
      Option.getOrUndefined(rawEndpoint)
    ).pipe(Effect.orDie);

    if (Option.isNone(endpoint)) {
      return Layer.mergeAll(JsonLoggingLive, RedactedUrlParamsLive);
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
      headers,
      resource,
      url: signalUrl(endpoint.value, "traces"),
    }).pipe(
      Effect.map(scrubTracer),
      Layer.effect(Tracer.Tracer),
      Layer.provideMerge(OtlpExporter.layerFlusher)
    );

    const otlpLayer = Layer.mergeAll(
      otlpTracerLayer,
      OtlpLogger.layer({
        headers,
        mergeWithExisting: true,
        resource,
        url: signalUrl(endpoint.value, "logs"),
      }),
      OtlpMetrics.layer({
        headers,
        resource,
        url: signalUrl(endpoint.value, "metrics"),
      })
    ).pipe(Layer.provide(OtlpSerialization.layerJson));

    return otlpLayer.pipe(
      Layer.provideMerge(Layer.mergeAll(JsonLoggingLive, RedactedUrlParamsLive))
    );
  })
);
