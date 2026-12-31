import {
  Clock,
  Config,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Ref,
  Semaphore,
  Stream,
} from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { HttpBody, HttpClient, HttpClientRequest } from "effect/http";

import { parseOptionalBooleanFlag } from "../instance/env-flags.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { Instance } from "../instance/instance.ts";
import { parseReleaseVersion } from "../instance/update-check.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { encodeUtf8 } from "../shared/utf8.ts";
import { bucketCount, Telemetry } from "./telemetry-port.ts";
import type {
  TelemetryCaptureInput,
  TelemetryEvent,
  TelemetryInstanceState,
} from "./telemetry-port.ts";
import {
  TelemetryRuntimeInfo,
  TelemetrySnapshot,
} from "./telemetry-snapshot.ts";

/** Default PostHog US Cloud ingestion origin. */
export const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

const DEFAULT_SELF_HOSTED_POSTHOG_API_KEY =
  "phc_u5a2QYr3izLfYNqAmAZvYzCppkZVPQ2deCVCGWWwMDv9";

/** Event payload schema version sent with every telemetry event. */
export const TELEMETRY_SCHEMA_VERSION = 1;

/** Maximum queued events kept in memory before dropping the oldest. */
export const TELEMETRY_MAX_BUFFER_SIZE = 100;

const TELEMETRY_FLUSH_BATCH_SIZE = 20;

/** Background periodic flush interval. */
export const TELEMETRY_FLUSH_INTERVAL = Duration.seconds(30);

/** Per-request HTTP timeout when posting a batch to PostHog. */
export const TELEMETRY_REQUEST_TIMEOUT = Duration.seconds(5);

const TELEMETRY_SHUTDOWN_FLUSH_TIMEOUT = Duration.seconds(2);

/** How long `instance.telemetry_id` and `instance.telemetry_enabled` stay cached in memory. */
export const TELEMETRY_STATE_CACHE_TTL = Duration.seconds(60);

const TELEMETRY_ERROR_LOG_COOLDOWN = Duration.hours(24);

const MAILQUILT_UUID_NAMESPACE_BYTES = new Uint8Array([
  0x9a, 0x3b, 0x7e, 0x41, 0x5c, 0x2d, 0x4f, 0x80, 0x91, 0x1e, 0x62, 0x4d, 0x88,
  0xa0, 0x31, 0x05,
]);

const BYTE_HEX_PAD = 2;
const UUID_BYTE_LENGTH = 16;
const LOW_NIBBLE_MOD = 16;
const VARIANT_MOD = 64;
const UUID_V4_VERSION_BASE = 0x40;
const UUID_V5_VERSION_BASE = 0x50;
const UUID_VARIANT_BASE = 0x80;
const HEX_RADIX = 16;

type TelemetryPropertyValue = string | number | boolean | readonly string[];

const HOSTED_ONLY_TELEMETRY_EVENTS = new Set<TelemetryEvent["event"]>([
  "billing_account_attributed",
  "billing_feedback_submitted",
]);

interface PostHogBatchEvent {
  readonly distinct_id: string;
  readonly event: TelemetryEvent["event"];
  readonly properties: Readonly<Record<string, TelemetryPropertyValue>>;
  readonly timestamp: string;
  readonly uuid: string;
}

interface PostHogBatchPayload {
  readonly api_key: string;
  readonly batch: readonly PostHogBatchEvent[];
  readonly sent_at: string;
}

const formatUuidBytes = (bytes: Uint8Array) => {
  let hex = "";

  for (let i = 0; i < UUID_BYTE_LENGTH; i += 1) {
    hex += (bytes[i] ?? 0).toString(HEX_RADIX).padStart(BYTE_HEX_PAD, "0");
  }

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

const randomUuidV4 = Effect.gen(function* computeUuidV4() {
  const random = yield* SecureRandom.SecureRandom;
  const bytes = new Uint8Array(yield* random.randomBytes(UUID_BYTE_LENGTH));

  bytes[6] = ((bytes[6] ?? 0) % LOW_NIBBLE_MOD) + UUID_V4_VERSION_BASE;
  bytes[8] = ((bytes[8] ?? 0) % VARIANT_MOD) + UUID_VARIANT_BASE;

  return formatUuidBytes(bytes);
}).pipe(Effect.provide(SecureRandom.layerWebCrypto));

/**
 * Computes a deterministic RFC 4122 UUIDv5 from `name` under Mailquilt's fixed
 * telemetry namespace using WebCrypto SHA-1. Used to deduplicate idempotent
 * events (`instance_heartbeat`, `campaign_completed`, etc.) in PostHog without
 * sending raw entity IDs.
 */
export const deterministicUuidV5 = (name: string) =>
  Effect.gen(function* computeUuidV5() {
    const digest = yield* Digest.Digest;
    const nameBytes = encodeUtf8(name);

    const input = new Uint8Array(
      MAILQUILT_UUID_NAMESPACE_BYTES.length + nameBytes.length
    );

    input.set(MAILQUILT_UUID_NAMESPACE_BYTES, 0);
    input.set(nameBytes, MAILQUILT_UUID_NAMESPACE_BYTES.length);

    const hash = yield* digest.digest(Digest.sha1, input);
    const uuidBytes = new Uint8Array(hash.slice(0, UUID_BYTE_LENGTH));

    uuidBytes[6] =
      ((uuidBytes[6] ?? 0) % LOW_NIBBLE_MOD) + UUID_V5_VERSION_BASE;
    uuidBytes[8] = ((uuidBytes[8] ?? 0) % VARIANT_MOD) + UUID_VARIANT_BASE;

    return formatUuidBytes(uuidBytes);
  }).pipe(Effect.provide(Digest.layerWebCrypto));

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

/**
 * Parses `POSTHOG_HOST`. Blank/unset returns `DEFAULT_POSTHOG_HOST`. Otherwise
 * requires an absolute `https:` origin without query string or fragment.
 */
export const parsePostHogHost = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(DEFAULT_POSTHOG_HOST);
  }

  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (
    Option.isNone(parsed) ||
    parsed.value.protocol !== "https:" ||
    parsed.value.search !== "" ||
    parsed.value.hash !== ""
  ) {
    return Effect.fail(
      new Error(
        "POSTHOG_HOST must be an absolute https URL without query or fragment."
      )
    );
  }

  return Effect.succeed(stripTrailingSlashes(trimmed));
};

const isAmbientTruthy = (raw: string | undefined) => {
  const normalized = raw?.trim().toLowerCase() ?? "";

  return normalized !== "" && normalized !== "0" && normalized !== "false";
};

const isDoNotTrackEnabled = (raw: string | undefined) => {
  const normalized = raw?.trim().toLowerCase() ?? "";

  return normalized === "1" || normalized === "true";
};

interface CachedInstanceState {
  readonly expiresAtMs: number;
  readonly state: Option.Option<TelemetryInstanceState>;
}

/** Options for constructing a live `Telemetry` Layer. */
export interface TelemetryLayerOptions {
  readonly apiKey: string | undefined;
  readonly currentVersion: string | undefined;
  readonly disabled: boolean;
  readonly disabledByEnvironment?: boolean | undefined;
  readonly host: string;
  readonly hosted: boolean;
}

/**
 * Builds a live `Telemetry` Layer backed by PostHog's `/batch/` endpoint over
 * Effect's `HttpClient`. When disabled, unversioned, or missing an API key,
 * returns a pure no-op implementation with zero DB queries, timers, or sockets.
 */
export const makeTelemetryLayer = (options: TelemetryLayerOptions) =>
  Layer.effect(
    Telemetry,
    Effect.gen(function* makeTelemetry() {
      const releaseVersion = Option.getOrNull(
        parseReleaseVersion(options.currentVersion)
      );

      const apiKey = options.apiKey?.trim() ?? "";

      const disabledByEnvironment = options.disabledByEnvironment ?? false;

      if (options.disabled || releaseVersion === null || apiKey === "") {
        return {
          capture: () => Effect.void,
          disabledByEnvironment,
          enabled: false,
          flush: Effect.void,
          notifyInstanceState: () => Effect.void,
        };
      }

      const http = yield* HttpClient.HttpClient;
      const instance = yield* Instance;
      const scope = yield* Effect.scope;

      const batchUrl = `${stripTrailingSlashes(options.host)}/batch/`;
      const deploymentMode = options.hosted ? "hosted" : "self-hosted";
      const stateCacheTtlMs = Duration.toMillis(TELEMETRY_STATE_CACHE_TTL);

      const errorLogCooldownMs = Duration.toMillis(
        TELEMETRY_ERROR_LOG_COOLDOWN
      );

      const stateCache = yield* Ref.make<CachedInstanceState>({
        expiresAtMs: 0,
        state: Option.none(),
      });

      const buffer = yield* Ref.make<readonly PostHogBatchEvent[]>([]);
      const flushScheduled = yield* Ref.make(false);
      const lastErrorLoggedAt = yield* Ref.make<number | null>(null);
      const flushLock = Semaphore.makeUnsafe(1);

      const resolveInstanceState = Effect.gen(function* resolveState() {
        const now = yield* Clock.currentTimeMillis;
        const cached = yield* Ref.get(stateCache);

        if (now < cached.expiresAtMs) {
          return cached.state;
        }

        const fresh = yield* instance.telemetryState.pipe(
          catchNonInterruptCause(() => Effect.succeed(cached.state))
        );

        yield* Ref.set(stateCache, {
          expiresAtMs: now + stateCacheTtlMs,
          state: fresh,
        });

        return fresh;
      });

      const logFlushFailureOncePerDay = Effect.gen(
        function* maybeLogFlushFailure() {
          const now = yield* Clock.currentTimeMillis;
          const previous = yield* Ref.get(lastErrorLoggedAt);

          if (previous !== null && now - previous < errorLogCooldownMs) {
            return;
          }

          yield* Ref.set(lastErrorLoggedAt, now);
          yield* Effect.logDebug(
            "Telemetry batch flush failed; dropping batch"
          );
        }
      );

      const postBatch = (events: readonly PostHogBatchEvent[]) =>
        Effect.gen(function* sendBatch() {
          const sentAt = DateTime.formatIso(yield* DateTime.now);

          const payload: PostHogBatchPayload = {
            api_key: apiKey,
            batch: events,
            sent_at: sentAt,
          };

          const body = yield* HttpBody.json(payload).pipe(Effect.orDie);

          const request = HttpClientRequest.post(batchUrl).pipe(
            HttpClientRequest.setHeader("User-Agent", "Mailquilt"),
            HttpClientRequest.setBody(body)
          );

          const response = yield* http.execute(request);

          yield* response.stream.pipe(
            Stream.take(1),
            Stream.runDrain,
            Effect.ignore
          );

          if (response.status < 200 || response.status >= 300) {
            return yield* Effect.fail(
              new Error(`PostHog batch returned HTTP ${response.status}`)
            );
          }
        }).pipe(
          Effect.timeout(TELEMETRY_REQUEST_TIMEOUT),
          catchNonInterruptCause(() => logFlushFailureOncePerDay)
        );

      const flush = flushLock.withPermits(1)(
        Effect.gen(function* flushBufferedEvents() {
          yield* Ref.set(flushScheduled, false);
          const pending = yield* Ref.getAndSet(buffer, []);

          if (pending.length === 0) {
            return;
          }

          yield* postBatch(pending);
        })
      );

      yield* Effect.forkScoped(
        Effect.forever(
          Effect.sleep(TELEMETRY_FLUSH_INTERVAL).pipe(Effect.andThen(flush))
        )
      );

      yield* Effect.addFinalizer(() =>
        flush.pipe(
          Effect.timeout(TELEMETRY_SHUTDOWN_FLUSH_TIMEOUT),
          Effect.ignore
        )
      );

      const enqueueEvent = (event: PostHogBatchEvent) =>
        Effect.gen(function* appendToBuffer() {
          const size = yield* Ref.modify(buffer, (current) => {
            if (current.some((existing) => existing.uuid === event.uuid)) {
              return [current.length, current] as const;
            }

            const next =
              current.length >= TELEMETRY_MAX_BUFFER_SIZE
                ? [...current.slice(1), event]
                : [...current, event];

            return [next.length, next] as const;
          });

          if (size >= TELEMETRY_FLUSH_BATCH_SIZE) {
            const shouldSchedule = yield* Ref.modify(
              flushScheduled,
              (scheduled) => [!scheduled, true] as const
            );

            if (shouldSchedule) {
              yield* flush.pipe(Effect.forkIn(scope));
            }
          }
        });

      const capture = (input: TelemetryCaptureInput) =>
        Effect.gen(function* captureEvent() {
          if (
            !options.hosted &&
            HOSTED_ONLY_TELEMETRY_EVENTS.has(input.event)
          ) {
            return;
          }

          const instanceState = yield* resolveInstanceState;

          if (
            Option.isNone(instanceState) ||
            !instanceState.value.telemetryEnabled
          ) {
            return;
          }

          const distinctId =
            options.hosted && input.organizationId !== undefined
              ? input.organizationId
              : instanceState.value.telemetryId;

          const timestamp = DateTime.formatIso(yield* DateTime.now);

          const uuid =
            input.dedupKey === undefined
              ? yield* randomUuidV4
              : yield* deterministicUuidV5(
                  `${distinctId}:${input.event}:${input.dedupKey}`
                );

          const eventProperties: Record<string, TelemetryPropertyValue> = {};

          for (const [key, value] of Object.entries(input.properties)) {
            if (value !== undefined) {
              eventProperties[key] = value;
            }
          }

          const hostedFunnelProperties: Record<string, TelemetryPropertyValue> =
            {};

          if (options.hosted) {
            if (input.userId !== undefined) {
              hostedFunnelProperties.user_id = input.userId;
            }

            if (input.billingAccountId !== undefined) {
              hostedFunnelProperties.billing_account_id =
                input.billingAccountId;
            }
          }

          const wireEvent: PostHogBatchEvent = {
            distinct_id: distinctId,
            event: input.event,
            properties: {
              ...eventProperties,
              ...hostedFunnelProperties,
              $geoip_disable: true,
              $lib: "mailquilt-server",
              $lib_version: releaseVersion,
              $process_person_profile: false,
              deployment_mode: deploymentMode,
              schema_version: TELEMETRY_SCHEMA_VERSION,
            },
            timestamp,
            uuid,
          };

          yield* enqueueEvent(wireEvent);
        }).pipe(catchNonInterruptCause(() => Effect.void));

      const notifyInstanceState = (state: TelemetryInstanceState) =>
        Effect.gen(function* updateStateCache() {
          const now = yield* Clock.currentTimeMillis;

          yield* Ref.set(stateCache, {
            expiresAtMs: now + stateCacheTtlMs,
            state: Option.some(state),
          });

          if (!state.telemetryEnabled) {
            yield* Ref.set(buffer, []);
          }
        }).pipe(catchNonInterruptCause(() => Effect.void));

      return {
        capture,
        disabledByEnvironment,
        enabled: true,
        flush,
        notifyInstanceState,
      };
    })
  );

const readTelemetryEnvSettings = Effect.gen(
  function* readTelemetryEnvSettings() {
    const rawDisabled = yield* Config.option(
      Config.String("DISABLE_TELEMETRY")
    ).pipe(Effect.orDie);

    const rawHost = yield* Config.option(Config.String("POSTHOG_HOST")).pipe(
      Effect.orDie
    );

    const explicitDisabled = yield* parseOptionalBooleanFlag(
      "DISABLE_TELEMETRY",
      Option.getOrUndefined(rawDisabled)
    );

    const host = yield* parsePostHogHost(Option.getOrUndefined(rawHost)).pipe(
      Effect.orDie
    );

    return { explicitDisabled, host };
  }
);

/**
 * Validates `DISABLE_TELEMETRY` and `POSTHOG_HOST` before database migrations
 * run so typos fail startup without mutating Postgres schemas.
 */
export const TelemetryConfigFromEnv = Layer.effectDiscard(
  readTelemetryEnvSettings
);

/**
 * Configures server-side telemetry from the environment (ADR 0024):
 *
 * - Disabled completely when `DISABLE_TELEMETRY=true`, `DO_NOT_TRACK=1`,
 *   `CI=true`, `NODE_ENV=test`, or `MAILQUILT_VERSION` is not a release semver.
 * - Hosted installs (`MAILQUILT_HOSTED=true`) require an explicit
 *   `POSTHOG_API_KEY` so hosted traffic never mixes into the self-hosted
 *   project.
 * - Self-hosted installs use `POSTHOG_API_KEY` if set, falling back to
 *   `DEFAULT_SELF_HOSTED_POSTHOG_API_KEY`.
 * - Fails startup on invalid `DISABLE_TELEMETRY` or `POSTHOG_HOST` values.
 */
export const TelemetryFromEnv = Layer.unwrap(
  Effect.gen(function* telemetryFromEnv() {
    const { hosted } = yield* DeploymentMode;
    const { explicitDisabled, host } = yield* readTelemetryEnvSettings;

    const rawDoNotTrack = yield* Config.option(
      Config.String("DO_NOT_TRACK")
    ).pipe(Effect.orDie);

    const rawCi = yield* Config.option(Config.String("CI")).pipe(Effect.orDie);

    const rawNodeEnv = yield* Config.option(Config.String("NODE_ENV")).pipe(
      Effect.orDie
    );

    const rawVersion = yield* Config.option(
      Config.String("MAILQUILT_VERSION")
    ).pipe(Effect.orDie);

    const rawApiKey = yield* Config.option(
      Config.Redacted("POSTHOG_API_KEY")
    ).pipe(Effect.orDie);

    const disabledByEnvironment =
      explicitDisabled ||
      isDoNotTrackEnabled(Option.getOrUndefined(rawDoNotTrack));

    const disabled =
      disabledByEnvironment ||
      isAmbientTruthy(Option.getOrUndefined(rawCi)) ||
      Option.getOrUndefined(rawNodeEnv)?.trim().toLowerCase() === "test";

    const configuredKey = rawApiKey.pipe(
      Option.map((secret) => Redacted.value(secret).trim()),
      Option.filter((value) => value.length > 0),
      Option.getOrUndefined
    );

    const apiKey = hosted
      ? configuredKey
      : (configuredKey ?? DEFAULT_SELF_HOSTED_POSTHOG_API_KEY);

    return makeTelemetryLayer({
      apiKey,
      currentVersion: Option.getOrUndefined(rawVersion),
      disabled,
      disabledByEnvironment,
      host,
      hosted,
    });
  })
);

/**
 * Emits the daily anonymous `instance_heartbeat` event using one read-only
 * aggregate snapshot from Postgres, deduplicated per UTC calendar day. Strictly
 * fail-open so it never fails or retries the maintenance job.
 */
export const sendTelemetryHeartbeat = Effect.gen(function* sendHeartbeat() {
  const telemetry = yield* Effect.serviceOption(Telemetry);
  const snapshotPort = yield* Effect.serviceOption(TelemetrySnapshot);
  const runtimeInfo = yield* Effect.serviceOption(TelemetryRuntimeInfo);

  if (
    Option.isNone(telemetry) ||
    !telemetry.value.enabled ||
    Option.isNone(snapshotPort) ||
    Option.isNone(runtimeInfo)
  ) {
    return;
  }

  const snapshot = yield* snapshotPort.value.read;

  if (Option.isNone(snapshot)) {
    return;
  }

  const db = snapshot.value;
  const runtime = runtimeInfo.value;
  const utcDay = DateTime.formatIsoDateUtc(yield* DateTime.now);

  const systemMailerProvider =
    runtime.envSystemMailerProvider ?? db.savedSystemMailerProvider ?? "none";

  yield* telemetry.value.capture({
    dedupKey: utcDay,
    event: "instance_heartbeat",
    properties: {
      active_providers: db.activeProviders,
      campaign_sent_total_bucket: bucketCount(db.campaignSentTotal),
      contact_count_bucket: bucketCount(db.contactCount),
      custom_field_count_bucket: bucketCount(db.customFieldCount),
      has_api_keys: db.hasApiKeys,
      has_custom_tracking_domain: db.hasCustomTrackingDomain,
      has_double_opt_in_list: db.hasDoubleOptInList,
      has_enabled_signup_form: db.hasEnabledSignupForm,
      has_local_storage: runtime.hasLocalStorage,
      has_oauth_github: runtime.hasOauthGithub,
      has_oauth_google: runtime.hasOauthGoogle,
      has_otel: runtime.hasOtel,
      has_s3: runtime.hasS3,
      has_system_mailer:
        runtime.envSystemMailerProvider !== null || db.hasSavedSystemMailer,
      has_turnstile: runtime.hasTurnstile,
      has_two_factor_users: db.hasTwoFactorUsers,
      has_verified_sending_domain: db.hasVerifiedSendingDomain,
      list_count_bucket: bucketCount(db.listCount),
      member_count_bucket: bucketCount(db.memberCount),
      node_major: runtime.nodeMajor,
      org_count_bucket: bucketCount(db.orgCount),
      sign_up_policy: db.signUpPolicy,
      system_mailer_provider: systemMailerProvider,
      template_count_bucket: bucketCount(db.templateCount),
      template_formats_used: db.templateFormatsUsed,
    },
  });

  yield* telemetry.value.flush;
}).pipe(catchNonInterruptCause(() => Effect.void));
