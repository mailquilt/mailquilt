import { Config, Context, Effect, Layer, Option } from "effect";
import type { Redacted } from "effect";

import { parseOptionalBooleanFlag } from "./env-flags.ts";

/**
 * Optional contact email address shown on the `/abuse` page for reporting
 * unwanted or abusive email (`ABUSE_EMAIL`).
 */
export class AbuseContact extends Context.Service<
  AbuseContact,
  { readonly email: Option.Option<string> }
>()("@repo/core/AbuseContact") {}

/**
 * Whether this install runs as Mailquilt's multi-tenant hosted service
 * (`hosted: true`) or as a self-hosted deployment (`hosted: false`).
 *
 * On hosted, Turnstile is required and new Lists default to double opt-in
 * (members can still turn double opt-in off per List).
 */
export class DeploymentMode extends Context.Service<
  DeploymentMode,
  {
    readonly hosted: boolean;
  }
>()("@repo/core/DeploymentMode") {}

/** Builds a `DeploymentMode` Layer for a known hosted/self-hosted setting. */
export const deploymentModeLayer = (hosted: boolean) =>
  Layer.succeed(DeploymentMode, { hosted });

/** Reads `MAILQUILT_HOSTED` from the environment; defaults to self-hosted (`false`). */
export const DeploymentModeFromEnv = Layer.effect(
  DeploymentMode,
  Effect.gen(function* readDeploymentMode() {
    const rawHosted = yield* Config.option(
      Config.String("MAILQUILT_HOSTED")
    ).pipe(Effect.orDie);

    const hosted = yield* parseOptionalBooleanFlag(
      "MAILQUILT_HOSTED",
      Option.getOrUndefined(rawHosted)
    );

    return { hosted };
  })
);

/**
 * Validates `MAILQUILT_RUNTIME_MODE`, defaulting blank or unset values to
 * `"all"` and failing fast on unknown values.
 */
export const parseRuntimeMode = (raw: string | undefined) => {
  const normalized = raw?.trim().toLowerCase() ?? "";

  if (normalized === "" || normalized === "all") {
    return Effect.succeed<"all" | "api" | "worker">("all");
  }

  if (normalized === "api" || normalized === "worker") {
    return Effect.succeed<"all" | "api" | "worker">(normalized);
  }

  return Effect.die(
    new Error('MAILQUILT_RUNTIME_MODE must be "all", "api", or "worker".')
  );
};

/**
 * Process split role (`all`, `api`, or `worker`) read from
 * `MAILQUILT_RUNTIME_MODE`.
 */
export class RuntimeMode extends Context.Service<
  RuntimeMode,
  {
    readonly mode: "all" | "api" | "worker";
  }
>()("@repo/core/RuntimeMode") {}

/** Builds a `RuntimeMode` Layer for a known process split role. */
export const runtimeModeLayer = (mode: "all" | "api" | "worker") =>
  Layer.succeed(RuntimeMode, { mode });

/** Reads `MAILQUILT_RUNTIME_MODE` from the environment; defaults to `"all"`. */
export const RuntimeModeFromEnv = Layer.effect(
  RuntimeMode,
  Effect.gen(function* readRuntimeModeLayer() {
    const raw = yield* Config.option(
      Config.String("MAILQUILT_RUNTIME_MODE")
    ).pipe(Effect.orDie);

    const mode = yield* parseRuntimeMode(Option.getOrUndefined(raw));

    return { mode };
  })
);

/**
 * Optional physical postal address included in the footer of hosted
 * onboarding lifecycle emails (`OPERATOR_POSTAL_ADDRESS`).
 */
export class OperatorPostalAddress extends Context.Service<
  OperatorPostalAddress,
  { readonly address: Option.Option<string> }
>()("@repo/core/OperatorPostalAddress") {}

/**
 * Where public pages (`/unsubscribe`, `/preferences`, `/confirm`,
 * `/subscribe/*`, `/abuse`, `/legal/*`) are served. On hosted installs this is
 * a separate cookieless origin (`PUBLIC_PAGES_URL`); on a single-domain
 * self-host it falls back to `APP_URL` (`separateDomain: false`).
 */
export class PublicPagesUrl extends Context.Service<
  PublicPagesUrl,
  {
    readonly origin: string;
    /** `true` when `PUBLIC_PAGES_URL` is a distinct origin from `APP_URL`. */
    readonly separateDomain: boolean;
  }
>()("@repo/core/PublicPagesUrl") {}

/**
 * Where this install is reached: the origin of `APP_URL`, such as
 * `https://mail.example.com`. Links in emails, such as unsubscribe links,
 * point at it. Each runtime provides it from `APP_URL`.
 */
export class PublicUrl extends Context.Service<
  PublicUrl,
  { readonly origin: string }
>()("@repo/core/PublicUrl") {}

/**
 * Configuration for the internal reverse-proxy TLS allow endpoint
 * (`GET /api/internal/tls-allow`). When `secret` is `Option.none()` (i.e.
 * `TLS_ALLOW_SECRET` is unset), the endpoint stays disabled.
 */
export class TlsAllowConfig extends Context.Service<
  TlsAllowConfig,
  {
    readonly secret: Option.Option<Redacted.Redacted<string>>;
  }
>()("@repo/core/TlsAllowConfig") {}
