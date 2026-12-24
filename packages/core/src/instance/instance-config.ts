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
