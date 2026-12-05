import { Config, Duration, Effect, Layer, Logger, Option } from "effect";
import { HttpClientRequest, UrlParams } from "effect/http";
import {
  OtlpExporter,
  OtlpLogger,
  OtlpSerialization,
  OtlpTracer,
} from "effect/observability";

import { parseReleaseVersion } from "./update-check.ts";

/** Default OpenTelemetry `service.name` resource attribute when `OTEL_SERVICE_NAME` is unset. */
export const DEFAULT_OTEL_SERVICE_NAME = "mailquilt";

const FLUSH_TIMEOUT = Duration.seconds(2);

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

const signalUrl = (baseUrl: string, signal: "logs" | "traces") =>
  HttpClientRequest.appendUrl(HttpClientRequest.get(baseUrl), `/v1/${signal}`)
    .url;

const isTrueFlag = (raw: string | undefined) => {
  const normalized = raw?.trim().toLowerCase();

  return normalized === "true" || normalized === "1";
};

/**
 * Configures Mailquilt's observability from the environment:
 *
 * - Always installs structured JSON console logging (`Logger.consoleJson`).
 * - Redacts all URL query parameter values (`UrlParams.CurrentRedactedNames`)
 *   so signed tokens, OAuth codes/state, and Contact search values never leak
 *   into OTLP HTTP spans or redacted URL representations.
 * - Exports OpenTelemetry traces (`/v1/traces`) and logs (`/v1/logs`) over
 *   OTLP/HTTP JSON **only** when `OTEL_EXPORTER_OTLP_ENDPOINT` is set and
 *   `OTEL_SDK_DISABLED` is not `"true"`.
 * - Provides `OtlpExporter.Flusher` in both modes (a no-op when OTLP is off),
 *   so serverless runtimes such as Cloudflare Workers can flush buffered spans
 *   and logs in `ctx.waitUntil`.
 */
export const ObservabilityFromEnv = Layer.unwrap(
  Effect.gen(function* observabilityFromEnv() {
    const rawEndpoint = yield* Config.option(
      Config.String("OTEL_EXPORTER_OTLP_ENDPOINT")
    ).pipe(Effect.orDie);

    const rawDisabled = yield* Config.option(
      Config.String("OTEL_SDK_DISABLED")
    ).pipe(Effect.orDie);

    if (isTrueFlag(Option.getOrUndefined(rawDisabled))) {
      return Layer.mergeAll(
        JsonLoggingLive,
        RedactedUrlParamsLive,
        OtlpExporter.layerFlusher
      );
    }

    const endpoint = yield* parseOtlpEndpoint(
      Option.getOrUndefined(rawEndpoint)
    ).pipe(Effect.orDie);

    if (Option.isNone(endpoint)) {
      return Layer.mergeAll(
        JsonLoggingLive,
        RedactedUrlParamsLive,
        OtlpExporter.layerFlusher
      );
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

    const otlpLayer = Layer.mergeAll(
      OtlpTracer.layer({
        headers,
        resource,
        url: signalUrl(endpoint.value, "traces"),
      }),
      OtlpLogger.layer({
        headers,
        mergeWithExisting: true,
        resource,
        url: signalUrl(endpoint.value, "logs"),
      })
    ).pipe(Layer.provide(OtlpSerialization.layerJson));

    return otlpLayer.pipe(
      Layer.provideMerge(Layer.mergeAll(JsonLoggingLive, RedactedUrlParamsLive))
    );
  })
);

/**
 * Flushes any buffered OTLP spans and logs, bounded by a short timeout so it
 * never delays a serverless shutdown indefinitely. No-op when OTLP is off.
 */
export const flushObservability = Effect.gen(function* flushOtlp() {
  const flusher = yield* OtlpExporter.Flusher;

  yield* flusher.flush.pipe(Effect.timeoutOption(FLUSH_TIMEOUT));
});
