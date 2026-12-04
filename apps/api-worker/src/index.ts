import {
  ApiLive,
  applySecurityHeadersToResponse,
  authConfigLayer,
  parseOptionalOAuthProvider,
} from "@repo/api";
import {
  CaptchaFromEnv,
  DeploymentModeFromEnv,
  EventRetentionFromEnv,
  flushObservability,
  HibpPasswordBreachCheckerLive,
  maintainDeliveryEventPartitions,
  ObservabilityFromEnv,
  pruneExpiredSecurityEvents,
  SystemMailerConfigFromEnv,
  SystemMailerLive,
  UpdateCheckerFromEnv,
} from "@repo/core";
import {
  BounceReportsLive,
  CloudflareEmailProviderLive,
  consumeQueueBatch,
  DnsLive,
  emailLinksLive,
  forwardOutboxTo,
  postgresPortsLive,
  providePerRequest,
  receiveEmail,
  SesNotificationsLive,
  SesProviderLive,
  SmtpProviderLive,
  SmtpProviderUnavailable,
  storageLive,
} from "@repo/runtime-cloudflare";
import type { QueueBinding } from "@repo/runtime-cloudflare";
import {
  ConfigProvider,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
} from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { OtlpExporter } from "effect/observability";

interface Env {
  readonly HYPERDRIVE: Hyperdrive;
  /** The Cloudflare Queue a Campaign's batches are sent through. */
  readonly QUEUE: QueueBinding;
  /** Object storage bucket provisioned for uploaded media (image uploads in #25). */
  readonly STORAGE?: R2Bucket;
  /** Where the dashboard is served, such as `https://mail.example.com`. */
  readonly APP_URL: string;
  /** Optional separate cookieless origin for public pages, such as `https://pages.mailquilt.com`. Falls back to `APP_URL`. */
  readonly PUBLIC_PAGES_URL?: string;
  /** Optional email address shown on `/abuse` for reporting email abuse. */
  readonly ABUSE_EMAIL?: string;
  /** A secret, set with `wrangler secret put AUTH_SECRET` (`.dev.vars` locally). */
  readonly AUTH_SECRET: string;
  /** Keys that seal Provider Connection credentials, a secret like AUTH_SECRET (ADR 0009). Unset, every request fails saying so. */
  readonly ENCRYPTION_KEYS?: string;
  /** `true` stops SMTP connections and SNS fetches to private networks and loopback too (ADR 0010). */
  readonly BLOCK_PRIVATE_NETWORKS?: string;
  /**
   * The domain this install receives bounces at, optional, such as
   * `bounces.mail.example.com`: a domain on this Cloudflare account whose
   * Email Routing catch-all rule sends to this Worker. Unset, SMTP
   * connections send without a bounce address (ADR 0021).
   */
  readonly BOUNCE_DOMAIN?: string;
  /** For development and the smoke test only: DNS answers Sending Domain checks read instead of real DNS (`dnsWithDevRecords` in core). */
  readonly DEV_DNS_RECORDS?: string;
  /**
   * How many months of raw delivery events to keep before dropping their
   * monthly partitions: 1 to 1200, or `"forever"`. Unset, 13 months.
   */
  readonly EVENT_RETENTION_MONTHS?: string;
  /**
   * Base URL of an OTLP/HTTP collector (such as `https://otlp.example.com`).
   * Unset, no OpenTelemetry traces or logs are exported.
   */
  readonly OTEL_EXPORTER_OTLP_ENDPOINT?: string;
  /** Optional comma-separated `key=value` headers sent to the OTLP collector. */
  readonly OTEL_EXPORTER_OTLP_HEADERS?: string;
  /** Optional OpenTelemetry `service.name` resource attribute (defaults to `mailquilt`). */
  readonly OTEL_SERVICE_NAME?: string;
  /** `"true"` disables OTLP export even when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. */
  readonly OTEL_SDK_DISABLED?: string;
  /** `"true"` disables the GitHub release update check. */
  readonly DISABLE_UPDATE_CHECK?: string;
  /** Running release version (such as `0.1.0`), used for OTLP resource metadata and update checks. */
  readonly MAILQUILT_VERSION?: string;
  /** `"true"` runs in hosted mode: Turnstile is required and new Lists default to double opt-in. */
  readonly MAILQUILT_HOSTED?: string;
  /** Optional Cloudflare Turnstile site key for public signup forms. Must be paired with `TURNSTILE_SECRET_KEY`. */
  readonly TURNSTILE_SITE_KEY?: string;
  /** Optional Cloudflare Turnstile secret key for public signup forms. Must be paired with `TURNSTILE_SITE_KEY`. */
  readonly TURNSTILE_SECRET_KEY?: string;
  /** Optional Google OAuth client ID for social sign-in. Must be paired with `GOOGLE_CLIENT_SECRET`. */
  readonly GOOGLE_CLIENT_ID?: string;
  /** Optional Google OAuth client secret for social sign-in. */
  readonly GOOGLE_CLIENT_SECRET?: string;
  /** Optional GitHub OAuth client ID for social sign-in. Must be paired with `GITHUB_CLIENT_SECRET`. */
  readonly GITHUB_CLIENT_ID?: string;
  /** Optional GitHub OAuth client secret for social sign-in. */
  readonly GITHUB_CLIENT_SECRET?: string;
  /**
   * The System Mailer, optional: `SYSTEM_MAILER_SMTP_HOST`, `_PORT`,
   * `_SECURITY`, `SYSTEM_MAILER_FROM_EMAIL` and the optional `_FROM_NAME`,
   * `_SMTP_USERNAME` and `_SMTP_PASSWORD` (a secret). Unset, the instance
   * settings page sets it.
   */
  readonly [systemMailerVariable: `SYSTEM_MAILER_${string}`]:
    | string
    | undefined;
}

const EVERY_DAY_AT_3_UTC = "0 3 * * *";

const configFromEnv = (env: Env) =>
  ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: Object.fromEntries(
        Object.entries(env).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string"
        )
      ),
    })
  );

const smtpProviderLive = (env: Env) =>
  SmtpProviderLive.pipe(Layer.provide(configFromEnv(env)));

const dnsLive = (env: Env) => DnsLive.pipe(Layer.provide(configFromEnv(env)));

const eventRetentionLive = (env: Env) =>
  EventRetentionFromEnv.pipe(Layer.provide(configFromEnv(env)));

const deploymentModeLive = (env: Env) =>
  DeploymentModeFromEnv.pipe(Layer.provide(configFromEnv(env)));

const sesNotificationsLive = (env: Env) =>
  SesNotificationsLive.pipe(Layer.provide(configFromEnv(env)));

const observabilityLive = (env: Env) =>
  ObservabilityFromEnv.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(configFromEnv(env))
  );

const updateCheckerLive = (env: Env) =>
  UpdateCheckerFromEnv.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(configFromEnv(env))
  );

const postgresPorts = (env: Env) =>
  postgresPortsLive(
    env.HYPERDRIVE,
    Redacted.make(env.ENCRYPTION_KEYS ?? ""),
    env.QUEUE
  );

const emailLinks = (env: Env) =>
  emailLinksLive(
    env.APP_URL,
    Redacted.make(env.ENCRYPTION_KEYS ?? ""),
    env.BOUNCE_DOMAIN,
    env.PUBLIC_PAGES_URL,
    env.ABUSE_EMAIL
  );

// WARNING: trust only `cf-connecting-ip`, which Cloudflare sets itself; a client can forge any other IP header.
const authConfigLive = (env: Env) =>
  Layer.unwrap(
    Effect.gen(function* workerAuthConfig() {
      const github = yield* parseOptionalOAuthProvider(
        env.GITHUB_CLIENT_ID,
        env.GITHUB_CLIENT_SECRET,
        "GITHUB"
      );

      const google = yield* parseOptionalOAuthProvider(
        env.GOOGLE_CLIENT_ID,
        env.GOOGLE_CLIENT_SECRET,
        "GOOGLE"
      );

      return authConfigLayer({
        appUrl: env.APP_URL,
        clientIpHeader: Option.some("cf-connecting-ip"),
        secret: Redacted.make(env.AUTH_SECRET),
        socialProviders: { github, google },
      });
    })
  );

const passwordBreachCheckerLive = HibpPasswordBreachCheckerLive.pipe(
  Layer.provide(FetchHttpClient.layer)
);

const captchaLive = (env: Env) =>
  CaptchaFromEnv.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provideMerge(DeploymentModeFromEnv),
    Layer.provide(configFromEnv(env))
  );

const makeApp = (env: Env) => {
  let flusher: typeof OtlpExporter.Flusher.Service | undefined;

  const captureFlusher = Layer.effectDiscard(
    Effect.gen(function* capture() {
      flusher = yield* OtlpExporter.Flusher;
    })
  );

  const web = HttpRouter.toWebHandler(
    ApiLive.pipe(
      providePerRequest(
        Layer.mergeAll(
          SystemMailerLive.pipe(
            Layer.provideMerge(postgresPorts(env)),
            // WARNING: a Worker's connections close with its response, so an account email would be sent before sign-up answers, and its timing would reveal who has an account.
            Layer.provide(SmtpProviderUnavailable),
            Layer.provide(SystemMailerConfigFromEnv),
            Layer.provide(configFromEnv(env))
          ),
          smtpProviderLive(env),
          SesProviderLive,
          CloudflareEmailProviderLive,
          sesNotificationsLive(env),
          emailLinks(env),
          dnsLive(env)
        )
      ),
      HttpRouter.provideRequest(
        Layer.mergeAll(
          authConfigLive(env),
          captchaLive(env),
          passwordBreachCheckerLive,
          SystemMailerConfigFromEnv.pipe(Layer.provide(configFromEnv(env))),
          eventRetentionLive(env),
          storageLive(env.STORAGE),
          updateCheckerLive(env)
        )
      ),
      Layer.provide(HttpServer.layerServices),
      Layer.provide(Layer.effectDiscard(Effect.logInfo("Runtime built"))),
      Layer.provide(captureFlusher),
      Layer.provide(observabilityLive(env))
    )
  );

  return {
    flush: () =>
      flusher === undefined
        ? Promise.resolve()
        : Effect.runPromise(
            flusher.flush.pipe(
              Effect.timeoutOption(Duration.seconds(2)),
              Effect.asVoid
            )
          ),
    handler: web.handler,
  };
};

const runWithPorts = <A, E>(
  env: Env,
  effect: Effect.Effect<
    A,
    E,
    | Layer.Success<ReturnType<typeof postgresPorts>>
    | Layer.Success<ReturnType<typeof smtpProviderLive>>
    | Layer.Success<typeof SesProviderLive>
    | Layer.Success<typeof CloudflareEmailProviderLive>
    | Layer.Success<ReturnType<typeof emailLinks>>
    | Layer.Success<ReturnType<typeof dnsLive>>
    | Layer.Success<ReturnType<typeof deploymentModeLive>>
    | Layer.Success<ReturnType<typeof eventRetentionLive>>
    | Layer.Success<typeof BounceReportsLive>
  >
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.ensuring(flushObservability),
      Effect.provide(
        Layer.mergeAll(
          postgresPorts(env),
          smtpProviderLive(env),
          SesProviderLive,
          CloudflareEmailProviderLive,
          emailLinks(env),
          dnsLive(env),
          deploymentModeLive(env),
          eventRetentionLive(env),
          BounceReportsLive,
          observabilityLive(env)
        )
      )
    )
  );

// WARNING: built once per isolate on the first request; Hyperdrive bindings can't be read at module load.
let app: ReturnType<typeof makeApp> | undefined;

export default {
  async fetch(request, env, ctx) {
    app ??= makeApp(env);

    const response = applySecurityHeadersToResponse(
      request,
      await app.handler(request)
    );

    if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
      ctx.waitUntil(app.flush());
    }

    return response;
  },

  async queue(batch, env) {
    await runWithPorts(env, consumeQueueBatch(batch));
  },

  async email(message, env) {
    await runWithPorts(env, receiveEmail(message));
  },

  async scheduled(controller, env) {
    await runWithPorts(
      env,
      controller.cron === EVERY_DAY_AT_3_UTC
        ? Effect.all([
            maintainDeliveryEventPartitions,
            pruneExpiredSecurityEvents,
          ]).pipe(Effect.asVoid)
        : forwardOutboxTo(env.QUEUE).pipe(Effect.asVoid)
    );
  },
} satisfies ExportedHandler<Env>;
