import { Config, Context, Effect, Layer, Option, Redacted } from "effect";

/**
 * Configuration for the internal Prometheus metrics scrape endpoint
 * (`GET /api/internal/metrics`). When `secret` is `Option.none()` (i.e.
 * `METRICS_SECRET` is unset or blank), the endpoint stays disabled (`404`).
 */
export class MetricsConfig extends Context.Service<
  MetricsConfig,
  {
    readonly secret: Option.Option<Redacted.Redacted<string>>;
  }
>()("@repo/core/MetricsConfig") {}

/**
 * Reads optional `METRICS_SECRET` from the environment. Unset or blank values
 * resolve to `Option.none()` so `GET /api/internal/metrics` stays disabled.
 */
export const MetricsConfigFromEnv = Layer.effect(
  MetricsConfig,
  Effect.gen(function* readMetricsConfig() {
    const raw = yield* Config.option(Config.Redacted("METRICS_SECRET")).pipe(
      Effect.orDie
    );

    if (Option.isNone(raw)) {
      return { secret: Option.none<Redacted.Redacted<string>>() };
    }

    const trimmed = Redacted.value(raw.value).trim();

    if (trimmed === "") {
      return { secret: Option.none<Redacted.Redacted<string>>() };
    }

    return { secret: Option.some(Redacted.make(trimmed)) };
  })
);
