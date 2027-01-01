import { PgClient } from "@effect/sql-pg";
import { MailquiltApi } from "@repo/contract";
import {
  AbuseContact,
  BillingAccounts,
  BillingCampaignDispatchLaneLive,
  BillingProviderUnconfigured,
  CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  Campaigns,
  CampaignSnapshotConfig,
  Captcha,
  ContactEventPartitions,
  ContactEvents,
  ContactImports,
  credentialCipherLayer,
  DeliveryEventPartitions,
  DeliveryFeedback,
  deploymentModeLayer,
  dispatchDueSesHealthPolls,
  domainConnectConfigLayer,
  handleQueueMessage,
  HoneypotCaptchaLive,
  MetricsConfig,
  OnboardingEmails,
  OperatorPostalAddress,
  passwordBreachCheckerDisabled,
  PublicPagesUrl,
  PublicUrl,
  SecurityEvents,
  sesSetupConfigLayer,
  SignedTokens,
  signedTokensLayer,
  SmtpBounceMailboxes,
  Storage,
  StorageUnconfigured,
  SystemMailerConfig,
  SystemMailerLive,
  TlsAllowConfig,
  TrackingDomainConfig,
  TrackingRecorderBatchedLive,
  TrackingRecorderImmediateLive,
  TransactionalMessages,
  UpdateChecker,
  updateCheckerDisabled,
} from "@repo/core";
import type {
  AddressVerifier,
  AiWritingClient,
  BatchDeferred,
  BatchStillSending,
  BillingProvider,
  CampaignDispatchLaneResolver,
  DeploymentMode,
  DomainConnect,
  DomainConnectConfig,
  DomainConnectSigningConfig,
  EmailLinkChecker,
  ImapClient,
  LettermintProvider,
  LiveContactImporter,
  MailgunProvider,
  McpCimdFetcher,
  OutboundWebhookDeliveryDeferred,
  ProviderSuppressionSyncDeferred,
  OutboundWebhookSender,
  PasswordBreachChecker,
  PostmarkProvider,
  Queue,
  QueueMessage,
  Scheduler,
  SendGridProvider,
  SesNotifications,
  SesSetupConfig,
  CloudflareDns,
  SesProvider,
  SmtpProvider,
  SystemMailer,
  SystemMailerTarget,
  Telemetry,
  TrackingRecorder,
} from "@repo/core";
import type {
  AddressVerifierOutbox,
  AiWritingClientOutbox,
  DnsZone,
  CloudflareDnsOutbox,
  DomainConnectOutbox,
  EmailLinkCheckerFixtures,
  ImapOutbox,
  InMemoryStorage,
  LettermintOutbox,
  LiveContactImporterOutbox,
  MailgunOutbox,
  McpCimdFixtureStore,
  OutboundWebhookSenderOutbox,
  PostmarkOutbox,
  SendGridOutbox,
  SesOutbox,
  SmtpOutbox,
  SystemMailerOutbox,
  TelemetryOutbox,
} from "@repo/core/testing";
import {
  InMemoryStorageLive,
  InProcessQueueLive,
  makeScriptedDns,
  QueueInbox,
  RecordingAddressVerifierLive,
  RecordingAiWritingClientLive,
  RecordingCloudflareDnsLive,
  RecordingDomainConnectLive,
  RecordingEmailLinkCheckerLive,
  RecordingImapClientLive,
  RecordingLettermintProviderLive,
  RecordingLiveContactImporterLive,
  RecordingMailgunProviderLive,
  RecordingMcpCimdFetcherLive,
  RecordingOutboundWebhookSenderLive,
  RecordingPostmarkProviderLive,
  RecordingSendGridProviderLive,
  RecordingSesProviderLive,
  RecordingSmtpProviderLive,
  recordingTelemetryLayer,
  SystemMailerOutboxLive,
} from "@repo/core/testing";
import { DatabaseLive, DatabasePortsLive } from "@repo/db";
import { migrateDatabase } from "@repo/db/migrate";
import type { SignUpPolicy, UpdateCheck } from "@repo/domain";
import { makeSnsSigner, sesNotificationsFor } from "@repo/providers/testing";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { Clock, Context, Effect, Layer, Option, pipe, Redacted } from "effect";
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import type { Dns } from "effect/net";
import { SqlClient } from "effect/sql";
import { inject } from "vitest";

import type { SocialProvidersConfig } from "../src/index.ts";
import {
  API_ROUTER_CONFIG,
  ApiLive,
  authConfigLayer,
  BetterAuthLive,
} from "../src/index.ts";
import {
  databaseUrlFor,
  MIGRATED_TEMPLATE,
  POSTGRES_IMAGE,
} from "./global-setup.ts";

/** The app's origin in tests. */
export const APP_URL = "http://mailquilt.test";

/** The header the test deployment's proxy puts the client IP in, configured as an operator might write it. */
export const TRUSTED_IP_HEADER = "X-Real-IP";

/** Signs session cookies and verification links in tests. */
export const TEST_AUTH_SECRET = Redacted.make(
  "test-secret-that-is-at-least-32-characters-long"
);

const testAuthConfig = (socialProviders?: SocialProvidersConfig) =>
  authConfigLayer({
    appUrl: APP_URL,
    clientIpHeader: Option.some(TRUSTED_IP_HEADER),
    secret: TEST_AUTH_SECRET,
    socialProviders,
  });

/** Seals Provider Connection credentials in tests: key 1, 32 bytes of 7s. */
export const TEST_ENCRYPTION_KEYS = Redacted.make(
  "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
);

type DatabasePorts =
  | Layer.Success<typeof DatabasePortsLive>
  | PgClient.PgClient
  | SqlClient.SqlClient
  | AbuseContact
  | CampaignSnapshotConfig
  | MetricsConfig
  | OperatorPostalAddress
  | PublicPagesUrl
  | PublicUrl
  | TlsAllowConfig
  | TrackingDomainConfig
  | Layer.Success<ReturnType<typeof signedTokensLayer>>;

type Fakes =
  | AddressVerifier
  | AddressVerifierOutbox
  | AiWritingClient
  | AiWritingClientOutbox
  | BillingProvider
  | CampaignDispatchLaneResolver
  | Captcha
  | DeploymentMode
  | SystemMailer
  | SystemMailerOutbox
  | ImapClient
  | ImapOutbox
  | LiveContactImporter
  | LiveContactImporterOutbox
  | OutboundWebhookSender
  | OutboundWebhookSenderOutbox
  | SmtpProvider
  | SmtpOutbox
  | SesProvider
  | SesOutbox
  | MailgunProvider
  | MailgunOutbox
  | McpCimdFetcher
  | McpCimdFixtureStore
  | EmailLinkChecker
  | EmailLinkCheckerFixtures
  | PostmarkProvider
  | PostmarkOutbox
  | SendGridProvider
  | SendGridOutbox
  | LettermintProvider
  | LettermintOutbox
  | CloudflareDns
  | CloudflareDnsOutbox
  | DomainConnect
  | DomainConnectConfig
  | DomainConnectOutbox
  | SesNotifications
  | SesSetupConfig
  | Queue
  | QueueInbox
  | Scheduler
  | Dns.Dns
  | DnsZone
  | PasswordBreachChecker
  | Storage
  | InMemoryStorage
  | Telemetry
  | TelemetryOutbox
  | TrackingRecorder
  | UpdateChecker;

const startPostgres = Effect.acquireRelease(
  Effect.promise(() =>
    new PostgreSqlContainer(POSTGRES_IMAGE)
      .withCommand([
        "postgres",
        "-c",
        "shared_preload_libraries=pg_stat_statements",
      ])
      .start()
  ),
  (container) => Effect.promise(() => container.stop())
);

let clonedDatabaseSequence = 0;

const sharedPostgresUrl = () => {
  try {
    return inject("testPostgresUrl");
  } catch {
    return null;
  }
};

const acquireTestDatabase = Effect.gen(function* acquireTestDatabase() {
  const baseUrl = sharedPostgresUrl();

  if (baseUrl === null) {
    const postgres = yield* startPostgres;
    const databaseUrl = postgres.getConnectionUri();

    yield* migrateDatabase.pipe(
      Effect.provide(DatabaseLive),
      Effect.provide(PgClient.layer({ url: Redacted.make(databaseUrl) })),
      Effect.mapError((cause) =>
        cause instanceof Error
          ? new Error(cause.message, { cause })
          : new Error(String(cause))
      )
    );

    return databaseUrl;
  }

  clonedDatabaseSequence += 1;
  const databaseName = `test_${process.pid}_${clonedDatabaseSequence}`;

  return yield* Effect.acquireRelease(
    Effect.gen(function* cloneTemplateDatabase() {
      const sql = yield* SqlClient.SqlClient;

      // WARNING: Postgres rejects concurrent CREATE DATABASE ... TEMPLATE calls against the same template database across worker processes, so serialize cloning behind a session advisory lock on a single-connection pool.
      yield* sql`select pg_advisory_lock(hashtext(${MIGRATED_TEMPLATE}))`;

      yield* sql
        .unsafe(`create database ${databaseName} template ${MIGRATED_TEMPLATE}`)
        .pipe(
          Effect.ensuring(
            sql`select pg_advisory_unlock(hashtext(${MIGRATED_TEMPLATE}))`.pipe(
              Effect.ignore
            )
          )
        );

      return databaseUrlFor(baseUrl, databaseName);
    }).pipe(
      Effect.provide(
        PgClient.layer({ maxConnections: 1, url: Redacted.make(baseUrl) })
      )
    ),
    () =>
      Effect.gen(function* dropClonedDatabase() {
        const sql = yield* SqlClient.SqlClient;
        yield* sql.unsafe(
          `drop database if exists ${databaseName} with (force)`
        );
      }).pipe(
        Effect.provide(
          PgClient.layer({ maxConnections: 1, url: Redacted.make(baseUrl) })
        ),
        Effect.ignore
      )
  );
});

interface TestAppOptions {
  /**
   * Whether first-run setup has made the instance admin, and who may then
   * sign up. `"fresh"` is an install nobody has set up yet. By default the
   * install is set up and sign-up is open, so tests can make accounts.
   */
  readonly install?: "fresh" | SignUpPolicy;
  /**
   * `"outbox"` keeps account emails in the System Mailer outbox. `"smtp"`
   * sends them with the real System Mailer, in its place, through the
   * recording SMTP Provider, from `systemMailerConfig` or else the instance
   * settings.
   */
  readonly systemMailer?: "outbox" | "smtp";
  /** The System Mailer set by environment variables, if any. */
  readonly systemMailerConfig?: Option.Option<SystemMailerTarget>;
  /** Override for the update check result, if any. */
  readonly updateCheck?: UpdateCheck;
  /** Override for the Have I Been Pwned password breach checker, if any. */
  readonly passwordBreachChecker?: Layer.Layer<PasswordBreachChecker>;
  /** Optional Google/GitHub OAuth credentials for testing social sign-in. */
  readonly socialProviders?: SocialProvidersConfig;
  /** Override for the `Captcha` port (defaults to `HoneypotCaptchaLive`). */
  readonly captcha?: Layer.Layer<Captcha>;
  /** Override for the `CampaignDispatchLaneResolver` port (defaults to `BillingCampaignDispatchLaneLive`). */
  readonly campaignDispatchLane?: Layer.Layer<CampaignDispatchLaneResolver>;
  /** Override for the Campaign snapshot inline threshold and chunk size (defaults to 20,000). */
  readonly campaignSnapshotChunkSize?: number;
  /** Whether the test install runs in hosted mode (defaults to `false`). */
  readonly hosted?: boolean;
  /** Optional separate public-pages origin (`PUBLIC_PAGES_URL`); defaults to `APP_URL`. */
  readonly publicPagesUrl?: string;
  /** Optional CNAME target hostname (`TRACKING_CNAME_TARGET`); defaults to `publicPagesUrl` hostname. */
  readonly trackingCnameTarget?: string;
  /** Optional internal TLS allow bearer secret (`TLS_ALLOW_SECRET`); disabled when omitted. */
  readonly tlsAllowSecret?: string;
  /** Optional internal Prometheus metrics bearer secret (`METRICS_SECRET`); disabled when omitted. */
  readonly metricsSecret?: string;
  /** Optional abuse contact email (`ABUSE_EMAIL`). */
  readonly abuseEmail?: string;
  /** Optional physical postal address (`OPERATOR_POSTAL_ADDRESS`). */
  readonly operatorPostalAddress?: string;
  /** Optional Turnstile token sent by the harness when signing in `INSTANCE_ADMIN` in hosted mode. */
  readonly setupTurnstileToken?: string;
  /** Whether `DISABLE_TELEMETRY=true` / `DO_NOT_TRACK=1` is simulated on this test app. */
  readonly telemetryDisabledByEnvironment?: boolean;
  /** Optional Effect logger layer installed on requests handled by the test app. */
  readonly logger?: Layer.Layer<never>;
  /** Override for the `BillingProvider` port (defaults to `BillingProviderUnconfigured`). */
  readonly billingProvider?: Layer.Layer<BillingProvider>;
  /** Whether object storage is configured (`"in-memory"`, default) or unconfigured (`StorageUnconfigured`). */
  readonly storage?: "in-memory" | "unconfigured";
  /** Whether `/t/o` and `/t/c` persist immediately (`"immediate"`, default) or via the micro-batched recorder (`"batched"`). */
  readonly trackingRecorder?: "immediate" | "batched";
  /** Optional hosted Domain Connect RSA signing config (unconfigured by default). */
  readonly domainConnectSigning?: DomainConnectSigningConfig;
}

/** The instance admin first-run setup makes in tests. */
export const INSTANCE_ADMIN = {
  email: "admin@example.com",
  name: "Grace",
  password: "an instance admin's password",
} as const;

const appWith = (
  databasePorts: Context.Context<DatabasePorts>,
  fakes: Context.Context<Fakes>,
  options: TestAppOptions
) => {
  const ports = Layer.mergeAll(
    Layer.succeedContext(databasePorts),
    Layer.succeed(
      SystemMailerConfig,
      options.systemMailerConfig ?? Option.none()
    ),
    Layer.succeedContext(fakes)
  );

  const requestPorts = Layer.mergeAll(
    options.systemMailer === "smtp"
      ? SystemMailerLive.pipe(Layer.provideMerge(ports))
      : ports,
    testAuthConfig(options.socialProviders),
    options.logger ?? Layer.empty
  );

  return ApiLive.pipe(
    HttpRouter.provideRequest(
      BetterAuthLive.pipe(Layer.provideMerge(requestPorts))
    ),
    Layer.provide(HttpServer.layerServices)
  );
};

/**
 * Does the work the app queued, as the runtime's queue consumer would, with
 * the same ports the app's requests use.
 */
export const QueueWorker = Context.Service<{
  /**
   * Handles one message, as its `attempt`-th delivery (the first by
   * default). It fails as the runtime's handler would, asking the queue to
   * deliver it again.
   */
  readonly deliver: (
    message: QueueMessage,
    attempt?: number
  ) => Effect.Effect<
    void,
    | BatchDeferred
    | BatchStillSending
    | OutboundWebhookDeliveryDeferred
    | ProviderSuppressionSyncDeferred
  >;
  /** Handles every queued message that's due by the `Clock`, and any they queue, until none are left. Returns what it handled. */
  readonly deliverAll: Effect.Effect<
    readonly QueueMessage[],
    | BatchDeferred
    | BatchStillSending
    | OutboundWebhookDeliveryDeferred
    | ProviderSuppressionSyncDeferred
  >;
  /** Handles only due `ProcessProviderFeedback` messages without touching other queued jobs (e.g. in-flight Campaign batches). */
  readonly deliverFeedback: Effect.Effect<
    readonly QueueMessage[],
    | BatchDeferred
    | BatchStillSending
    | OutboundWebhookDeliveryDeferred
    | ProviderSuppressionSyncDeferred
  >;
  /** Dispatches due hourly SES `GetAccount` health poll jobs into the in-process queue. */
  readonly dispatchSesHealthPolls: Effect.Effect<number>;
}>("test/QueueWorker");

/** Service identifier type for `QueueWorker`. */
export type QueueWorkerId = Context.Service.Identifier<typeof QueueWorker>;

const queueWorker = (ports: Context.Context<DatabasePorts | Fakes>) => {
  const deliver = (message: QueueMessage, attempt = 1) =>
    handleQueueMessage(message, attempt).pipe(Effect.provideContext(ports));

  const inbox = Context.get(ports, QueueInbox);

  const deliverAll = Effect.gen(function* deliverAll() {
    const handled: QueueMessage[] = [];
    let messages = yield* inbox.takeAll;

    while (messages.length > 0) {
      yield* pipe(
        messages,
        Effect.forEach((message) => deliver(message))
      );
      handled.push(...messages);
      messages = yield* inbox.takeAll;
    }

    return handled;
  });

  const deliverFeedback = Effect.gen(function* deliverProviderFeedback() {
    const handled: QueueMessage[] = [];

    let messages = yield* inbox.takeWhere(
      (message) => message._tag === "ProcessProviderFeedback"
    );

    while (messages.length > 0) {
      yield* pipe(
        messages,
        Effect.forEach((message) => deliver(message))
      );
      handled.push(...messages);
      messages = yield* inbox.takeWhere(
        (message) => message._tag === "ProcessProviderFeedback"
      );
    }

    return handled;
  });

  const dispatchSesHealthPolls = dispatchDueSesHealthPolls.pipe(
    Effect.provideContext(ports)
  );

  return { deliver, deliverAll, deliverFeedback, dispatchSesHealthPolls };
};

/** The signed-in instance admin's session cookie; empty on a fresh install, which has no instance admin. */
export const InstanceAdminCookie = Context.Service<string>(
  "test/InstanceAdminCookie"
);

const setUpInstance = (
  fetch: typeof globalThis.fetch,
  client: HttpApiClient.ForApi<typeof MailquiltApi>,
  signUp: SignUpPolicy,
  setupTurnstileToken?: string
) =>
  Effect.gen(function* setUpTestInstance() {
    yield* client.instance.setUp({
      payload: {
        ...INSTANCE_ADMIN,
        password: Redacted.make(INSTANCE_ADMIN.password),
      },
    });

    const signInHeaders = new Headers({
      "content-type": "application/json",
      origin: APP_URL,
      [TRUSTED_IP_HEADER]: "192.0.2.1",
    });

    if (setupTurnstileToken !== undefined) {
      signInHeaders.set("x-turnstile-token", setupTurnstileToken);
    }

    const signedIn = yield* Effect.promise(() =>
      fetch(`${APP_URL}/api/auth/sign-in/email`, {
        body: JSON.stringify({
          email: INSTANCE_ADMIN.email,
          password: INSTANCE_ADMIN.password,
        }),
        headers: signInHeaders,
        method: "POST",
      })
    );

    if (!signedIn.ok) {
      return yield* Effect.die(
        new Error("The test install's instance admin couldn't sign in")
      );
    }

    const cookie = signedIn.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");

    if (signUp === "open") {
      const opened = yield* Effect.promise(() =>
        fetch(`${APP_URL}/api/instance/settings/sign-up`, {
          body: JSON.stringify({ signUp }),
          headers: {
            "content-type": "application/json",
            cookie,
            origin: APP_URL,
          },
          method: "PUT",
        })
      );

      if (!opened.ok) {
        return yield* Effect.die(
          new Error("Couldn't open sign-up in the test install")
        );
      }
    }

    return cookie;
  });

/** The typed client generated from `contract`, wired to the app in process. */
export class ApiClient extends Context.Service<
  ApiClient,
  HttpApiClient.ForApi<typeof MailquiltApi>
>()("test/ApiClient") {}

/** Signs SNS messages as SNS would, with the certificate the app's SES notifications adapter fetches. */
export const SnsSigner =
  Context.Service<ReturnType<typeof makeSnsSigner>>("test/SnsSigner");

/** Plain `fetch` to the app in process, for routes outside `contract`. */
export const AppFetch =
  Context.Service<typeof globalThis.fetch>("test/AppFetch");

/** Plain `fetch` to the app in process, running each request under the caller fiber's `Clock`. */
export const AppFetchWithClock = Context.Service<
  (input: string | URL | Request, init?: RequestInit) => Effect.Effect<Response>
>("test/AppFetchWithClock");

const trackingRecorderLayerFor = (mode: TestAppOptions["trackingRecorder"]) =>
  mode === "batched"
    ? TrackingRecorderBatchedLive
    : TrackingRecorderImmediateLive;

const campaignSnapshotConfigLayer = (options: TestAppOptions) =>
  Layer.succeed(CampaignSnapshotConfig, {
    chunkSize:
      options.campaignSnapshotChunkSize ?? CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  });

/**
 * The whole API assembled as the entry apps assemble it, with a migrated,
 * real Postgres from Testcontainers, the System Mailer outbox (or the real
 * System Mailer), the recording SMTP and SES Providers, DNS answered from a
 * zone tests script through `DnsZone`, and the SES
 * notifications adapter reaching a fake SNS whose messages `SnsSigner`
 * signs. Unless `install` is
 * `"fresh"`, first-run setup has made `INSTANCE_ADMIN`, whose session cookie
 * is `InstanceAdminCookie`. Its `SqlClient` reaches that Postgres directly,
 * to set up states no endpoint can make yet; tests still check results
 * through the API. Requests go through the same web handler the server
 * uses, so routing, encoding and decoding are the real ones.
 */
export const makeTestApp = (options: TestAppOptions = {}) =>
  Layer.effectContext(
    Effect.gen(function* testApp() {
      const databaseUrl = yield* acquireTestDatabase;

      const snsSigner = makeSnsSigner();

      const baseFakes = yield* Layer.build(
        Layer.mergeAll(
          SystemMailerOutboxLive,
          RecordingAddressVerifierLive,
          RecordingAiWritingClientLive,
          RecordingImapClientLive,
          RecordingLiveContactImporterLive,
          RecordingOutboundWebhookSenderLive,
          RecordingSmtpProviderLive,
          RecordingSesProviderLive,
          RecordingMailgunProviderLive,
          RecordingMcpCimdFetcherLive,
          RecordingPostmarkProviderLive,
          RecordingSendGridProviderLive,
          RecordingLettermintProviderLive,
          RecordingCloudflareDnsLive,
          RecordingDomainConnectLive,
          RecordingEmailLinkCheckerLive,
          domainConnectConfigLayer(
            Option.fromNullishOr(options.domainConnectSigning)
          ),
          sesNotificationsFor(snsSigner),
          sesSetupConfigLayer(),
          InProcessQueueLive,
          InMemoryStorageLive,
          makeScriptedDns({ defaultMxForUnsetDomains: true }),
          recordingTelemetryLayer({
            disabledByEnvironment:
              options.telemetryDisabledByEnvironment ?? false,
          }),
          options.captcha ?? HoneypotCaptchaLive,
          options.billingProvider ?? BillingProviderUnconfigured,
          deploymentModeLayer(options.hosted ?? false),
          options.passwordBreachChecker ?? passwordBreachCheckerDisabled,
          options.updateCheck === undefined
            ? updateCheckerDisabled()
            : Layer.succeed(UpdateChecker, {
                check: Effect.succeed(options.updateCheck),
              })
        )
      );

      const publicPagesOrigin = options.publicPagesUrl ?? APP_URL;

      const publicPagesHostname =
        URL.parse(publicPagesOrigin)?.hostname.toLowerCase() ?? "";

      const separateDomain =
        publicPagesHostname !==
        (URL.parse(APP_URL)?.hostname.toLowerCase() ?? "");

      const trackingCnameTarget = (
        options.trackingCnameTarget ?? publicPagesHostname
      ).toLowerCase();

      const databasePorts = yield* Layer.build(
        DatabasePortsLive.pipe(
          Layer.provideMerge(
            PgClient.layer({ url: Redacted.make(databaseUrl) })
          ),
          Layer.provide(credentialCipherLayer(TEST_ENCRYPTION_KEYS)),
          Layer.provideMerge(signedTokensLayer(TEST_ENCRYPTION_KEYS)),
          Layer.provideMerge(Layer.succeed(PublicUrl, { origin: APP_URL })),
          Layer.provideMerge(
            Layer.succeed(PublicPagesUrl, {
              origin: publicPagesOrigin,
              separateDomain,
            })
          ),
          Layer.provideMerge(
            Layer.succeed(TrackingDomainConfig, {
              cnameTarget: trackingCnameTarget,
            })
          ),
          Layer.provideMerge(
            Layer.succeed(TlsAllowConfig, {
              secret:
                options.tlsAllowSecret === undefined
                  ? Option.none()
                  : Option.some(Redacted.make(options.tlsAllowSecret)),
            })
          ),
          Layer.provideMerge(
            Layer.succeed(MetricsConfig, {
              secret:
                options.metricsSecret === undefined
                  ? Option.none()
                  : Option.some(Redacted.make(options.metricsSecret)),
            })
          ),
          Layer.provideMerge(
            Layer.succeed(AbuseContact, {
              email: Option.fromNullishOr(options.abuseEmail),
            })
          ),
          Layer.provideMerge(campaignSnapshotConfigLayer(options)),
          Layer.provideMerge(
            Layer.succeed(OperatorPostalAddress, {
              address: Option.fromNullishOr(options.operatorPostalAddress),
            })
          )
        )
      );

      const laneContext = yield* Layer.build(
        options.campaignDispatchLane ??
          BillingCampaignDispatchLaneLive.pipe(
            Layer.provide(
              Layer.mergeAll(
                Layer.succeedContext(databasePorts),
                Layer.succeedContext(baseFakes)
              )
            )
          )
      );

      const trackingRecorderContext = yield* Layer.build(
        trackingRecorderLayerFor(options.trackingRecorder).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeedContext(databasePorts),
              Layer.succeedContext(baseFakes)
            )
          )
        )
      );

      const mergedFakes: Context.Context<Fakes> = Context.merge(
        Context.merge(baseFakes, laneContext),
        trackingRecorderContext
      );

      const unconfiguredStorageContext =
        options.storage === "unconfigured"
          ? yield* Layer.build(StorageUnconfigured)
          : null;

      const fakes: Context.Context<Fakes> =
        unconfiguredStorageContext === null
          ? mergedFakes
          : Context.add(
              mergedFakes,
              Storage,
              Context.get(unconfiguredStorageContext, Storage)
            );

      const database = yield* Layer.build(
        PgClient.layer({ url: Redacted.make(databaseUrl) })
      );

      const app = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(appWith(databasePorts, fakes, options), {
            disableLogger: true,
            routerConfig: API_ROUTER_CONFIG,
          })
        ),
        (web) => Effect.promise(web.dispose)
      );

      const liveClock = yield* Clock.Clock;

      const fetchInProcess: typeof globalThis.fetch = (input, init) =>
        app.handler(new Request(input, init));

      const fetchWithClock = (
        input: string | URL | Request,
        init?: RequestInit
      ) =>
        Effect.gen(function* fetchInProcessWithClock() {
          const clock = yield* Clock.Clock;

          const requestClock: Clock.Clock = {
            currentTimeMillis: clock.currentTimeMillis,
            currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
            currentTimeNanos: clock.currentTimeNanos,
            currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
            monotonicTimeNanos: liveClock.monotonicTimeNanos,
            monotonicTimeNanosUnsafe: () =>
              liveClock.monotonicTimeNanosUnsafe(),
            sleep: (duration) => liveClock.sleep(duration),
          };

          return yield* Effect.promise(() =>
            app.handler(
              new Request(input, init),
              Context.make(Clock.Clock, requestClock)
            )
          );
        });

      const client = yield* HttpApiClient.make(MailquiltApi, {
        baseUrl: APP_URL,
      }).pipe(
        Effect.provide(FetchHttpClient.layer),
        Effect.provideService(FetchHttpClient.Fetch, fetchInProcess)
      );

      const context = Context.make(ApiClient, client)
        .pipe(
          Context.add(AppFetch, fetchInProcess),
          Context.add(AppFetchWithClock, fetchWithClock),
          Context.add(SnsSigner, snsSigner),
          Context.add(
            BillingAccounts,
            Context.get(databasePorts, BillingAccounts)
          ),
          Context.add(
            OnboardingEmails,
            Context.get(databasePorts, OnboardingEmails)
          ),
          Context.add(
            OperatorPostalAddress,
            Context.get(databasePorts, OperatorPostalAddress)
          ),
          Context.add(
            PublicPagesUrl,
            Context.get(databasePorts, PublicPagesUrl)
          ),
          Context.add(PublicUrl, Context.get(databasePorts, PublicUrl)),
          Context.add(Campaigns, Context.get(databasePorts, Campaigns)),
          Context.add(
            ContactEventPartitions,
            Context.get(databasePorts, ContactEventPartitions)
          ),
          Context.add(ContactEvents, Context.get(databasePorts, ContactEvents)),
          Context.add(
            ContactImports,
            Context.get(databasePorts, ContactImports)
          ),
          Context.add(
            DeliveryEventPartitions,
            Context.get(databasePorts, DeliveryEventPartitions)
          ),
          Context.add(
            DeliveryFeedback,
            Context.get(databasePorts, DeliveryFeedback)
          ),
          Context.add(
            SecurityEvents,
            Context.get(databasePorts, SecurityEvents)
          ),
          Context.add(SignedTokens, Context.get(databasePorts, SignedTokens)),
          Context.add(
            SmtpBounceMailboxes,
            Context.get(databasePorts, SmtpBounceMailboxes)
          ),
          Context.add(
            TransactionalMessages,
            Context.get(databasePorts, TransactionalMessages)
          )
        )
        .pipe(
          Context.add(
            QueueWorker,
            queueWorker(Context.merge(databasePorts, fakes))
          ),
          Context.merge(fakes),
          Context.merge(database)
        );

      const install = options.install ?? "open";

      return Context.add(
        context,
        InstanceAdminCookie,
        install === "fresh"
          ? ""
          : yield* setUpInstance(
              fetchInProcess,
              client,
              install,
              options.setupTurnstileToken
            )
      );
    })
  );

/** In-memory Turnstile `Captcha` fake matching `validToken` exactly. */
export const mockTurnstileLayer = (
  validToken: string,
  siteKey = "test-site-key"
) =>
  Layer.succeed(Captcha, {
    authProvider: "turnstile",
    challenge: { kind: "turnstile", siteKey },
    siteKeys: { hcaptcha: null, turnstile: siteKey },
    verify: (submission) => Effect.succeed(submission.token === validToken),
    verifyProvider: (provider, submission) =>
      Effect.succeed(
        provider === "turnstile" && submission.token === validToken
      ),
  });

/** A set-up install with open sign-up, account emails kept in the System Mailer outbox. */
export const TestApp = makeTestApp();
