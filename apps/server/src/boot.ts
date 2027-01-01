import { fileURLToPath } from "node:url";

import { BunHttpServer } from "@effect/platform-bun";
import {
  API_ROUTER_CONFIG,
  ApiLive,
  AuthConfigFromEnv,
  BetterAuthLive,
  PublicPagesStylesheet,
  RuntimeMetricsSamplerLive,
  SecurityHeadersMiddleware,
  WorkerProbeLive,
} from "@repo/api";
import {
  BillingCampaignDispatchLaneLive,
  Captcha,
  DeploymentModeFromEnv,
  DomainConnectConfigFromEnv,
  EventRetentionFromEnv,
  SecurityLogRetentionFromEnv,
  HibpPasswordBreachCheckerLive,
  ImageCacheConfigFromEnv,
  ImageCacheLive,
  makeRateLimiterPrunerLive,
  MetricsConfigFromEnv,
  ObservabilityFromEnv,
  parseOptionalBooleanFlag,
  RateLimiterConfigFromEnv,
  RuntimeModeFromEnv,
  sendingDomainReadyCacheLayer,
  SesSetupConfigFromEnv,
  signupPageCacheLayer,
  Storage,
  storageBackendOf,
  SystemMailerAfterResponding,
  SystemMailerConfig,
  SystemMailerConfigFromEnv,
  SystemMailerLive,
  TelemetryConfigFromEnv,
  TelemetryFromEnv,
  TelemetryRuntimeInfo,
  trackingDomainCacheLayer,
  TrackingRecorderBatchedLive,
  UpdateCheckerFromEnv,
} from "@repo/core";
import type { DatabaseHealth, MetricsConfig } from "@repo/core";
import {
  AddressVerifierLive,
  AiWritingClientLive,
  BillingAccountsBatchedOverrideLive,
  BillingProviderFromEnv,
  CaptchaLive,
  CloudflareDnsLive,
  DatabasePoolConfigFromEnv,
  DnsFromEnv,
  DomainConnectLive,
  EmailLinkCheckerLive,
  EmailLinksFromEnv,
  ImapClientLive,
  LettermintProviderLive,
  LiveContactImporterLive,
  MailgunProviderLive,
  McpCimdFetcherLive,
  makePgBossLive,
  makePostgresDataPortsLive,
  migrateOnBoot,
  noRedirectFetchHttpClientLayer,
  OutboundWebhookSenderLive,
  PostmarkProviderLive,
  QueueConfigFromEnv,
  QueueWorkersLive,
  RedisCacheInvalidationLive,
  RedisWorkerCacheInvalidationLive,
  requireDirectUrlForPooledMode,
  resealEncryptionKeysOnBoot,
  SendGridProviderLive,
  SesNotificationsLive,
  SesProviderLive,
  SmtpProviderLive,
  SmtpRelayConfigFromEnv,
  SmtpRelayServerLive,
  StorageFromEnv,
} from "@repo/runtime-node";
import {
  Config,
  Context,
  Effect,
  Layer,
  Option,
  Redacted,
  Scope,
} from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";

import {
  HTTP_SHUTDOWN_TIMEOUT,
  HttpCompressionMiddleware,
  makeDashboardLive,
  readRuntimeMode,
  resolvePublicPagesStylesheetPath,
  runBootSequence,
  scrubbedHttpLogger,
} from "./server.ts";

const DASHBOARD_DIR = fileURLToPath(
  new URL("../../dashboard/dist/client", import.meta.url)
);

export class ServerPort extends Context.Service<ServerPort, number>()(
  "server/ServerPort"
) {}

const DATABASE_URL_ERROR =
  "DATABASE_URL must be a valid postgres:// or postgresql:// URL.";

const WHITESPACE_PATTERN = /\s/u;

const canDecodeUriComponent = (value: string) => {
  try {
    decodeURIComponent(value);

    return true;
  } catch {
    return false;
  }
};

const validateDatabaseUrl = (raw: string) => {
  if (raw.trim() === "" || WHITESPACE_PATTERN.test(raw)) {
    return Effect.die(new Error(DATABASE_URL_ERROR));
  }

  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    return Effect.die(new Error(DATABASE_URL_ERROR));
  }

  if (
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") ||
    parsed.hostname.length === 0 ||
    !canDecodeUriComponent(parsed.username) ||
    !canDecodeUriComponent(parsed.password)
  ) {
    return Effect.die(new Error(DATABASE_URL_ERROR));
  }

  return Effect.void;
};

const ServerPortFromEnv = Layer.effect(
  ServerPort,
  Effect.gen(function* readServerConfig() {
    const databaseUrl = yield* Config.Redacted("DATABASE_URL");
    yield* validateDatabaseUrl(Redacted.value(databaseUrl));

    return yield* Config.Port("PORT").pipe(Config.withDefault(3000));
  })
);

const HTTP_IDLE_TIMEOUT_SECONDS = 120;

const HttpServerLive = Layer.unwrap(
  Effect.gen(function* httpServer() {
    const port = yield* ServerPort;

    return BunHttpServer.layer({
      gracefulShutdownTimeout: HTTP_SHUTDOWN_TIMEOUT,
      idleTimeout: HTTP_IDLE_TIMEOUT_SECONDS,
      port,
    });
  })
);

export const ObservabilityLive = Layer.mergeAll(
  ObservabilityFromEnv.pipe(Layer.provide(FetchHttpClient.layer)),
  RuntimeMetricsSamplerLive
);

const UpdateCheckerLive = UpdateCheckerFromEnv.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer)
);

const PasswordBreachCheckerLive = HibpPasswordBreachCheckerLive.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer)
);

const BillingProviderLive = BillingProviderFromEnv.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer)
);

const TelemetryRuntimeInfoLive = Layer.effect(
  TelemetryRuntimeInfo,
  Effect.gen(function* buildTelemetryRuntimeInfo() {
    const captcha = yield* Captcha;
    const storage = yield* Storage;
    const systemMailer = yield* SystemMailerConfig;

    const rawGoogleClientId = yield* Config.option(
      Config.String("GOOGLE_CLIENT_ID")
    ).pipe(Effect.orDie);

    const rawGithubClientId = yield* Config.option(
      Config.String("GITHUB_CLIENT_ID")
    ).pipe(Effect.orDie);

    const rawOtelEndpoint = yield* Config.option(
      Config.String("OTEL_EXPORTER_OTLP_ENDPOINT")
    ).pipe(Effect.orDie);

    const rawOtelDisabled = yield* Config.option(
      Config.String("OTEL_SDK_DISABLED")
    ).pipe(Effect.orDie);

    const otelDisabled = yield* parseOptionalBooleanFlag(
      "OTEL_SDK_DISABLED",
      Option.getOrUndefined(rawOtelDisabled)
    );

    const storageBackend = storageBackendOf(storage);
    const nodeMajor = Number(process.versions.node.split(".")[0]) || 24;

    return {
      envSystemMailerProvider: Option.match(systemMailer, {
        onNone: () => null,
        onSome: (target) => target.provider,
      }),
      hasLocalStorage: storageBackend === "local",
      hasOauthGithub:
        (Option.getOrUndefined(rawGithubClientId)?.trim() ?? "") !== "",
      hasOauthGoogle:
        (Option.getOrUndefined(rawGoogleClientId)?.trim() ?? "") !== "",
      hasOtel:
        !otelDisabled &&
        (Option.getOrUndefined(rawOtelEndpoint)?.trim() ?? "") !== "",
      hasS3: storageBackend === "s3",
      hasTurnstile: captcha.siteKeys.turnstile !== null,
      nodeMajor,
    };
  })
);

const BaseConfigLive = Layer.mergeAll(
  AddressVerifierLive,
  AiWritingClientLive,
  AuthConfigFromEnv,
  BillingProviderLive,
  CaptchaLive,
  CloudflareDnsLive,
  DatabasePoolConfigFromEnv,
  DnsFromEnv,
  DomainConnectConfigFromEnv,
  DomainConnectLive,
  EmailLinkCheckerLive,
  EmailLinksFromEnv,
  EventRetentionFromEnv,
  ImageCacheConfigFromEnv,
  ImapClientLive,
  LettermintProviderLive,
  LiveContactImporterLive,
  MailgunProviderLive,
  McpCimdFetcherLive,
  MetricsConfigFromEnv,
  OutboundWebhookSenderLive,
  PasswordBreachCheckerLive,
  PostmarkProviderLive,
  QueueConfigFromEnv,
  RateLimiterConfigFromEnv,
  SecurityLogRetentionFromEnv,
  SendGridProviderLive,
  ServerPortFromEnv,
  SesNotificationsLive,
  SesProviderLive.pipe(Layer.provideMerge(SesSetupConfigFromEnv)),
  SmtpProviderLive,
  SmtpRelayConfigFromEnv,
  StorageFromEnv,
  SystemMailerConfigFromEnv,
  TelemetryConfigFromEnv,
  UpdateCheckerLive
).pipe(
  Layer.provideMerge(DeploymentModeFromEnv),
  Layer.provideMerge(RuntimeModeFromEnv)
);

const ConfigLive = TelemetryRuntimeInfoLive.pipe(
  Layer.provideMerge(BaseConfigLive)
);

/**
 * Validates the full production `ConfigLive` composition without exposing
 * internal service types in the module's declaration surface.
 */
export const validateServerConfig = Layer.effect(
  ServerPort,
  Effect.gen(function* readValidatedServerPort() {
    return yield* ServerPort;
  })
).pipe(Layer.provide(ConfigLive));

const TelemetryLive = TelemetryFromEnv.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer)
);

const SynchronizedCachesLive = RedisCacheInvalidationLive.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      ImageCacheLive,
      sendingDomainReadyCacheLayer(),
      signupPageCacheLayer(),
      trackingDomainCacheLayer()
    )
  )
);

const AsyncSystemMailerLive = SystemMailerAfterResponding.pipe(
  Layer.provide(SystemMailerLive)
);

// WARNING: layer makePgBossLive above BillingAccountsBatchedOverrideLive, AsyncSystemMailerLive/SystemMailerLive, and Postgres data ports (ApiKeysBatchedLive, AutomationsBatchedLive, OutboundWebhooksLive) so pg-boss stops before batched flushers and the System Mailer close on SIGTERM. TrackingRecorderBatchedLive stays above makePgBossLive because flushing tracking events enqueues automation triggers and outbound webhooks.
const AllRuntimePortsLive = Layer.mergeAll(
  BillingCampaignDispatchLaneLive,
  makeRateLimiterPrunerLive(),
  SynchronizedCachesLive,
  TelemetryLive,
  TrackingRecorderBatchedLive
).pipe(
  Layer.provideMerge(
    makePgBossLive({ enqueueOnly: false }).pipe(
      Layer.provideMerge(
        BillingAccountsBatchedOverrideLive.pipe(
          Layer.provideMerge(AsyncSystemMailerLive),
          Layer.provideMerge(
            makePostgresDataPortsLive({
              batchedBillingAccounts: false,
            })
          )
        )
      )
    )
  )
);

const ApiRuntimePortsLive = Layer.mergeAll(
  BillingCampaignDispatchLaneLive,
  SynchronizedCachesLive,
  TelemetryLive,
  TrackingRecorderBatchedLive
).pipe(
  Layer.provideMerge(
    makePgBossLive({ enqueueOnly: true }).pipe(
      Layer.provideMerge(
        BillingAccountsBatchedOverrideLive.pipe(
          Layer.provideMerge(AsyncSystemMailerLive),
          Layer.provideMerge(
            makePostgresDataPortsLive({
              batchedApiKeys: true,
              batchedBillingAccounts: false,
              queueEnqueueOnly: true,
            })
          )
        )
      )
    )
  )
);

const WorkerRuntimePortsLive = Layer.mergeAll(
  BillingCampaignDispatchLaneLive,
  makeRateLimiterPrunerLive(),
  RedisWorkerCacheInvalidationLive,
  TelemetryLive
).pipe(
  Layer.provideMerge(
    makePgBossLive({ enqueueOnly: false }).pipe(
      Layer.provideMerge(
        BillingAccountsBatchedOverrideLive.pipe(
          Layer.provideMerge(SystemMailerLive),
          Layer.provideMerge(
            makePostgresDataPortsLive({
              batchedApiKeys: false,
              batchedBillingAccounts: false,
              queueEnqueueOnly: false,
            })
          )
        )
      )
    )
  )
);

type RequestPorts =
  | Layer.Success<typeof ConfigLive>
  | Layer.Success<typeof AllRuntimePortsLive>;

const PublicPagesStylesheetLive = Layer.sync(PublicPagesStylesheet, () =>
  resolvePublicPagesStylesheetPath(DASHBOARD_DIR)
);

const RequestPortsLive = Layer.mergeAll(
  Layer.effectContext(
    Effect.context<RequestPorts>().pipe(Effect.map(Context.omit(Scope.Scope)))
  ),
  PublicPagesStylesheetLive
);

const ServerLive = HttpRouter.serve(
  Layer.mergeAll(
    ApiLive.pipe(
      HttpRouter.provideRequest(
        BetterAuthLive.pipe(Layer.provideMerge(RequestPortsLive))
      )
    ),
    makeDashboardLive(DASHBOARD_DIR),
    HttpCompressionMiddleware,
    SecurityHeadersMiddleware
  ),
  {
    disableLogger: true,
    middleware: scrubbedHttpLogger,
    routerConfig: API_ROUTER_CONFIG,
  }
).pipe(Layer.provide(HttpServerLive));

type WorkerProbePorts = DatabaseHealth | MetricsConfig;

const WorkerProbeRequestPortsLive = Layer.effectContext(
  Effect.context<WorkerProbePorts>().pipe(Effect.map(Context.omit(Scope.Scope)))
);

const WorkerProbeServerLive = HttpRouter.serve(
  WorkerProbeLive.pipe(HttpRouter.provideRequest(WorkerProbeRequestPortsLive)),
  {
    disableLogger: true,
    middleware: scrubbedHttpLogger,
    routerConfig: API_ROUTER_CONFIG,
  }
).pipe(Layer.provide(HttpServerLive));

const ApiAndSmtpServerLive = Layer.mergeAll(ServerLive, SmtpRelayServerLive);

const migrateAndResealOnBoot = migrateOnBoot.pipe(
  Effect.andThen(resealEncryptionKeysOnBoot)
);

export const boot = Effect.gen(function* bootServer() {
  const mode = yield* readRuntimeMode;

  yield* requireDirectUrlForPooledMode(mode);

  if (mode === "api") {
    return yield* runBootSequence({
      buildPorts: ApiRuntimePortsLive,
      migrate: migrateAndResealOnBoot,
      startServer: ApiAndSmtpServerLive,
      startWorkers: Layer.empty,
      validateConfig: ConfigLive,
    });
  }

  if (mode === "worker") {
    return yield* runBootSequence({
      buildPorts: WorkerRuntimePortsLive,
      migrate: migrateAndResealOnBoot,
      startServer: WorkerProbeServerLive,
      startWorkers: QueueWorkersLive,
      validateConfig: ConfigLive,
    });
  }

  return yield* runBootSequence({
    buildPorts: AllRuntimePortsLive,
    migrate: migrateAndResealOnBoot,
    startServer: ApiAndSmtpServerLive,
    startWorkers: QueueWorkersLive,
    validateConfig: ConfigLive,
  });
});
