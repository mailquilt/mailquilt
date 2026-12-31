import { assert, describe, it } from "@effect/vitest";
import {
  BillingAccountIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import {
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Ref,
  Schema,
} from "effect";
import type { HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { deploymentModeLayer } from "../instance/instance-config.ts";
import { Instance } from "../instance/instance.ts";
import { fakeHttpClient, fakeHttpResponse } from "../shared/test-http.ts";
import { decodeUtf8 } from "../shared/utf8.ts";
import {
  bucketCount,
  bucketDurationMs,
  bucketImageBytes,
  bucketLeadTimeMs,
  Telemetry,
} from "./telemetry-port.ts";
import type { TelemetryInstanceState } from "./telemetry-port.ts";
import {
  TelemetryRuntimeInfo,
  TelemetrySnapshot,
} from "./telemetry-snapshot.ts";
import type { TelemetryDbSnapshot } from "./telemetry-snapshot.ts";
import {
  DEFAULT_POSTHOG_HOST,
  deterministicUuidV5,
  makeTelemetryLayer,
  parsePostHogHost,
  sendTelemetryHeartbeat,
  TELEMETRY_FLUSH_INTERVAL,
  TELEMETRY_MAX_BUFFER_SIZE,
  TELEMETRY_REQUEST_TIMEOUT,
  TELEMETRY_SCHEMA_VERSION,
  TELEMETRY_STATE_CACHE_TTL,
  TelemetryConfigFromEnv,
  TelemetryFromEnv,
} from "./telemetry.ts";

const TEST_TELEMETRY_ID = "11111111-2222-4333-8444-555555555555";
const TEST_API_KEY = "phc_test_project_key";
const TEST_ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const TEST_USER_ID = UserIdSchema.make("usr_test_opaque_123");

const TEST_BILLING_ACCOUNT_ID = BillingAccountIdSchema.make(
  "bac_01h455vb4pex5vsknk084sn02q"
);

const UUID_V5_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

const PostHogBatchSchema = Schema.Struct({
  api_key: Schema.String,
  batch: Schema.Array(
    Schema.Struct({
      distinct_id: Schema.String,
      event: Schema.String,
      properties: Schema.Record(Schema.String, Schema.Unknown),
      timestamp: Schema.String,
      uuid: Schema.String,
    })
  ),
  sent_at: Schema.String,
});

type DecodedBatchPayload = typeof PostHogBatchSchema.Type;

const decodeBatchPayload = Schema.decodeUnknownSync(PostHogBatchSchema);

const readRequestJson = (request: HttpClientRequest.HttpClientRequest) => {
  const { body } = request;

  if (body._tag !== "Uint8Array") {
    throw new Error(`Expected Uint8Array body, got ${body._tag}`);
  }

  const parsed: unknown = JSON.parse(decodeUtf8(body.body));

  return decodeBatchPayload(parsed);
};

const makeStubInstance = (
  initial: Option.Option<TelemetryInstanceState>,
  onRead?: () => void
) =>
  Layer.effect(
    Instance,
    Effect.gen(function* stubInstance() {
      const stateRef = yield* Ref.make(initial);

      return {
        isAdmin: () => Effect.succeed(false),
        saveSystemMailer: () => Effect.void,
        setSignUp: () => Effect.void,
        setTelemetryEnabled: (enabled) =>
          Ref.modify(stateRef, (current) => {
            const next: TelemetryInstanceState = {
              telemetryEnabled: enabled,
              telemetryId: Option.match(current, {
                onNone: () => TEST_TELEMETRY_ID,
                onSome: (state) => state.telemetryId,
              }),
            };

            return [next, Option.some(next)] as const;
          }),
        setUp: (admin) =>
          Effect.succeed({
            telemetryEnabled: admin.telemetryEnabled ?? true,
            telemetryId: TEST_TELEMETRY_ID,
          }),
        status: Effect.succeed({
          hasSystemMailer: false,
          setUp: Option.isSome(initial),
          signUp: "invite-only" as const,
        }),
        systemMailer: Effect.succeed(Option.none()),
        systemMailerWithCredentials: Effect.succeed(Option.none()),
        telemetryState: Effect.sync(() => {
          onRead?.();
        }).pipe(Effect.andThen(Ref.get(stateRef))),
      };
    })
  );

const assertBaseEventProps = (
  event: DecodedBatchPayload["batch"][number] | undefined,
  expected: {
    readonly deploymentMode: "hosted" | "self-hosted";
    readonly distinctId: string;
  }
) => {
  assert.isDefined(event);
  assert.strictEqual(event?.distinct_id, expected.distinctId);
  assert.strictEqual(event?.event, "campaign_completed");
  assert.match(event?.uuid ?? "", UUID_V5_PATTERN);
  assert.strictEqual(event?.properties.$geoip_disable, true);
  assert.strictEqual(event?.properties.$process_person_profile, false);
  assert.strictEqual(event?.properties.$lib, "mailquilt-server");
  assert.strictEqual(event?.properties.$lib_version, "0.1.0");
  assert.strictEqual(
    event?.properties.schema_version,
    TELEMETRY_SCHEMA_VERSION
  );
  assert.strictEqual(
    event?.properties.deployment_mode,
    expected.deploymentMode
  );
  assert.strictEqual(event?.properties.provider, "ses");
  assert.strictEqual(event?.properties.sent_bucket, "1k-10k");
};

describe("telemetry", () => {
  it("buckets counts, durations, lead times, and image sizes into coarse ranges", () => {
    assert.strictEqual(bucketCount(0), "0");
    assert.strictEqual(bucketCount(1), "1");
    assert.strictEqual(bucketCount(5), "2-5");
    assert.strictEqual(bucketCount(20), "6-20");
    assert.strictEqual(bucketCount(100), "21-100");
    assert.strictEqual(bucketCount(1000), "101-1k");
    assert.strictEqual(bucketCount(10_000), "1k-10k");
    assert.strictEqual(bucketCount(100_000), "10k-100k");
    assert.strictEqual(bucketCount(250_000), "100k+");

    assert.strictEqual(bucketDurationMs(4999), "<5s");
    assert.strictEqual(bucketDurationMs(5000), "5-30s");
    assert.strictEqual(bucketDurationMs(30_000), "30s-2m");
    assert.strictEqual(bucketDurationMs(120_000), "2-10m");
    assert.strictEqual(bucketDurationMs(600_000), "10m+");

    assert.strictEqual(bucketLeadTimeMs(1000), "<1h");
    assert.strictEqual(bucketLeadTimeMs(3_600_000), "1-24h");
    assert.strictEqual(bucketLeadTimeMs(86_400_000), "1-7d");
    assert.strictEqual(bucketLeadTimeMs(7 * 86_400_000), "7d+");

    assert.strictEqual(bucketImageBytes(50_000), "<100KB");
    assert.strictEqual(bucketImageBytes(500_000), "100KB-1MB");
    assert.strictEqual(bucketImageBytes(2_000_000), "1MB-5MB");
  });

  it.effect("generates deterministic RFC 4122 UUIDv5 values", () =>
    Effect.gen(function* checkUuidV5() {
      const first = yield* deterministicUuidV5(
        "inst:instance_heartbeat:2026-12-09"
      );

      const second = yield* deterministicUuidV5(
        "inst:instance_heartbeat:2026-12-09"
      );

      const different = yield* deterministicUuidV5(
        "inst:instance_heartbeat:2026-12-10"
      );

      assert.match(first, UUID_V5_PATTERN);
      assert.strictEqual(first, second);
      assert.notStrictEqual(first, different);
    })
  );

  it.effect(
    "validates POSTHOG_HOST to require an https origin without query or fragment",
    () =>
      Effect.gen(function* checkHost() {
        assert.strictEqual(DEFAULT_POSTHOG_HOST, "https://us.i.posthog.com");
        assert.strictEqual(
          yield* parsePostHogHost(undefined),
          DEFAULT_POSTHOG_HOST
        );
        assert.strictEqual(
          yield* parsePostHogHost("https://us.i.posthog.com/"),
          "https://us.i.posthog.com"
        );

        for (const bad of [
          "http://us.i.posthog.com",
          "https://us.i.posthog.com?foo=bar",
          "https://us.i.posthog.com#frag",
          "not-a-url",
        ]) {
          const exit = yield* Effect.exit(parsePostHogHost(bad));

          assert.isTrue(Exit.isFailure(exit), `Expected ${bad} to fail`);
        }
      })
  );

  it.effect(
    "serializes PostHog /batch/ payloads with $geoip_disable, $process_person_profile: false, sent_at, and self-hosted vs hosted distinct_id",
    () =>
      Effect.gen(function* checkWireFormat() {
        const seen: {
          readonly payload: DecodedBatchPayload;
          readonly url: string;
        }[] = [];

        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            seen.push({ payload: readRequestJson(request), url: request.url });

            return fakeHttpResponse(request, 200, '{"status":1}');
          })
        );

        const instanceLayer = makeStubInstance(
          Option.some({
            telemetryEnabled: true,
            telemetryId: TEST_TELEMETRY_ID,
          })
        );

        const runCapture = (hosted: boolean) =>
          Effect.gen(function* captureAndFlush() {
            const telemetry = yield* Telemetry;

            yield* telemetry.capture({
              dedupKey: "cmp_00000000000000000000000001",
              event: "campaign_completed",
              organizationId: TEST_ORG_ID,
              properties: {
                duration_bucket: "5-30s",
                failed_bucket: "0",
                had_failures: false,
                provider: "ses",
                sent_bucket: "1k-10k",
              },
            });

            yield* telemetry.flush;
          }).pipe(
            Effect.provide(
              makeTelemetryLayer({
                apiKey: TEST_API_KEY,
                currentVersion: "v0.1.0",
                disabled: false,
                host: DEFAULT_POSTHOG_HOST,
                hosted,
              }).pipe(Layer.provide(fakeHttp), Layer.provide(instanceLayer))
            )
          );

        yield* runCapture(false);
        yield* runCapture(true);

        assert.strictEqual(seen.length, 2);

        const [selfHosted, hosted] = seen;

        assert.isDefined(selfHosted);
        assert.isDefined(hosted);
        assert.strictEqual(selfHosted?.url, `${DEFAULT_POSTHOG_HOST}/batch/`);
        assert.strictEqual(selfHosted?.payload.api_key, TEST_API_KEY);
        assert.isNotEmpty(selfHosted?.payload.sent_at);

        assertBaseEventProps(selfHosted?.payload.batch[0], {
          deploymentMode: "self-hosted",
          distinctId: TEST_TELEMETRY_ID,
        });
        assertBaseEventProps(hosted?.payload.batch[0], {
          deploymentMode: "hosted",
          distinctId: TEST_ORG_ID,
        });
      })
  );

  it.effect(
    "caches instance telemetry state for 60s, sends nothing before setup, and clears queued events on opt-out",
    () =>
      Effect.gen(function* checkCachingAndOptOut() {
        let dbReads = 0;
        const sentBatches: DecodedBatchPayload[] = [];

        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            sentBatches.push(readRequestJson(request));

            return fakeHttpResponse(request, 200, '{"status":1}');
          })
        );

        const uninitializedInstance = makeStubInstance(Option.none(), () => {
          dbReads += 1;
        });

        yield* Effect.gen(function* run() {
          const telemetry = yield* Telemetry;

          yield* telemetry.capture({
            event: "list_created",
            properties: { double_opt_in: false },
          });
          yield* telemetry.flush;

          assert.strictEqual(sentBatches.length, 0);
          assert.strictEqual(dbReads, 1);

          yield* telemetry.notifyInstanceState({
            telemetryEnabled: true,
            telemetryId: TEST_TELEMETRY_ID,
          });

          for (let i = 0; i < 5; i += 1) {
            yield* telemetry.capture({
              event: "list_created",
              properties: { double_opt_in: true },
            });
          }

          assert.strictEqual(dbReads, 1);

          yield* telemetry.notifyInstanceState({
            telemetryEnabled: false,
            telemetryId: TEST_TELEMETRY_ID,
          });
          yield* telemetry.flush;

          assert.strictEqual(sentBatches.length, 0);

          yield* TestClock.adjust(TELEMETRY_STATE_CACHE_TTL);
          yield* telemetry.capture({
            event: "list_created",
            properties: { double_opt_in: false },
          });

          assert.strictEqual(dbReads, 2);
        }).pipe(
          Effect.provide(
            makeTelemetryLayer({
              apiKey: TEST_API_KEY,
              currentVersion: "0.1.0",
              disabled: false,
              host: DEFAULT_POSTHOG_HOST,
              hosted: false,
            }).pipe(
              Layer.provide(fakeHttp),
              Layer.provide(uninitializedInstance)
            )
          )
        );
      })
  );

  it.effect(
    "flushes on the 30-second periodic timer, flushes on scope shutdown, and bounds the buffer to 100 events",
    () =>
      Effect.gen(function* checkTimersAndBuffer() {
        const sentBatches: DecodedBatchPayload[] = [];

        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            sentBatches.push(readRequestJson(request));

            return fakeHttpResponse(request, 200, '{"status":1}');
          })
        );

        const instanceLayer = makeStubInstance(
          Option.some({
            telemetryEnabled: true,
            telemetryId: TEST_TELEMETRY_ID,
          })
        );

        yield* Effect.gen(function* run() {
          const telemetry = yield* Telemetry;

          yield* telemetry.capture({
            event: "template_created",
            properties: { format: "visual", from_starter: false },
          });
          assert.strictEqual(sentBatches.length, 0);

          yield* TestClock.adjust(TELEMETRY_FLUSH_INTERVAL);
          assert.strictEqual(sentBatches.length, 1);
          assert.strictEqual(sentBatches[0]?.batch.length, 1);

          yield* telemetry.capture({
            event: "template_created",
            properties: { format: "mjml", from_starter: false },
          });
        }).pipe(
          Effect.provide(
            makeTelemetryLayer({
              apiKey: TEST_API_KEY,
              currentVersion: "0.1.0",
              disabled: false,
              host: DEFAULT_POSTHOG_HOST,
              hosted: false,
            }).pipe(Layer.provide(fakeHttp), Layer.provide(instanceLayer))
          )
        );

        assert.strictEqual(sentBatches.length, 2);
        assert.strictEqual(sentBatches[1]?.batch[0]?.properties.format, "mjml");

        const slowSent: DecodedBatchPayload[] = [];

        const slowHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            slowSent.push(readRequestJson(request));

            return fakeHttpResponse(request, 200, '{"status":1}');
          })
        );

        yield* Effect.gen(function* overflowBuffer() {
          const telemetry = yield* Telemetry;

          for (let i = 0; i < TELEMETRY_MAX_BUFFER_SIZE + 25; i += 1) {
            yield* telemetry.capture({
              event: "list_created",
              properties: { double_opt_in: i % 2 === 0 },
            });
          }

          yield* telemetry.flush;
        }).pipe(
          Effect.provide(
            makeTelemetryLayer({
              apiKey: TEST_API_KEY,
              currentVersion: "0.1.0",
              disabled: false,
              host: DEFAULT_POSTHOG_HOST,
              hosted: false,
            }).pipe(Layer.provide(slowHttp), Layer.provide(instanceLayer))
          )
        );

        assert.isAbove(slowSent.length, 0);

        for (const batch of slowSent) {
          assert.isAtMost(batch.batch.length, TELEMETRY_MAX_BUFFER_SIZE);
        }
      })
  );

  it.effect(
    "fails open on HTTP 500 and 5-second timeouts while draining response bodies",
    () =>
      Effect.gen(function* checkFailOpen() {
        let drained = 0;

        const errorHttp = fakeHttpClient((request) =>
          Effect.succeed(
            fakeHttpResponse(request, 500, "upstream error", {
              onStreamDrained: () => {
                drained += 1;
              },
            })
          )
        );

        const instanceLayer = makeStubInstance(
          Option.some({
            telemetryEnabled: true,
            telemetryId: TEST_TELEMETRY_ID,
          })
        );

        yield* Effect.gen(function* runError() {
          const telemetry = yield* Telemetry;

          yield* telemetry.capture({
            event: "list_created",
            properties: { double_opt_in: false },
          });
          yield* telemetry.flush;
        }).pipe(
          Effect.provide(
            makeTelemetryLayer({
              apiKey: TEST_API_KEY,
              currentVersion: "0.1.0",
              disabled: false,
              host: DEFAULT_POSTHOG_HOST,
              hosted: false,
            }).pipe(Layer.provide(errorHttp), Layer.provide(instanceLayer))
          )
        );

        assert.strictEqual(drained, 1);

        let hungCalls = 0;

        const hungHttp = fakeHttpClient(() =>
          Effect.suspend(() => {
            hungCalls += 1;

            return Effect.never;
          })
        );

        yield* Effect.gen(function* runTimeout() {
          const telemetry = yield* Telemetry;

          yield* telemetry.capture({
            event: "list_created",
            properties: { double_opt_in: false },
          });

          const flushFiber = yield* telemetry.flush.pipe(Effect.forkChild);

          yield* TestClock.adjust(
            Duration.sum(TELEMETRY_REQUEST_TIMEOUT, Duration.seconds(1))
          );
          yield* Fiber.join(flushFiber);
        }).pipe(
          Effect.provide(
            makeTelemetryLayer({
              apiKey: TEST_API_KEY,
              currentVersion: "0.1.0",
              disabled: false,
              host: DEFAULT_POSTHOG_HOST,
              hosted: false,
            }).pipe(Layer.provide(hungHttp), Layer.provide(instanceLayer))
          )
        );

        assert.strictEqual(hungCalls, 1);
      })
  );

  it.effect(
    "TelemetryFromEnv disables telemetry on DISABLE_TELEMETRY, DO_NOT_TRACK, CI, NODE_ENV=test, unversioned builds, or missing hosted key, and dies on invalid config",
    () =>
      Effect.gen(function* checkEnvLayer() {
        const sentRequests: {
          readonly apiKey: string;
          readonly url: string;
        }[] = [];

        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            const payload = readRequestJson(request);

            sentRequests.push({ apiKey: payload.api_key, url: request.url });

            return fakeHttpResponse(request, 200, '{"status":1}');
          })
        );

        const instanceLayer = makeStubInstance(
          Option.some({
            telemetryEnabled: true,
            telemetryId: TEST_TELEMETRY_ID,
          })
        );

        const runWithEnv = (env: Record<string, string>, hosted = false) =>
          Effect.gen(function* run() {
            const telemetry = yield* Telemetry;

            yield* telemetry.capture({
              event: "list_created",
              properties: { double_opt_in: false },
            });
            yield* telemetry.flush;

            return {
              disabledByEnvironment: telemetry.disabledByEnvironment,
              enabled: telemetry.enabled,
            };
          }).pipe(
            Effect.provide(
              TelemetryFromEnv.pipe(
                Layer.provide(fakeHttp),
                Layer.provide(instanceLayer),
                Layer.provide(deploymentModeLayer(hosted)),
                Layer.provide(
                  ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
                )
              )
            )
          );

        const disabledCases: readonly {
          readonly env: Record<string, string>;
          readonly expectedDisabledByEnv: boolean;
          readonly hosted?: boolean;
        }[] = [
          {
            env: {
              DISABLE_TELEMETRY: "true",
              MAILQUILT_VERSION: "0.1.0",
              POSTHOG_API_KEY: TEST_API_KEY,
            },
            expectedDisabledByEnv: true,
          },
          {
            env: {
              DO_NOT_TRACK: "1",
              MAILQUILT_VERSION: "0.1.0",
              POSTHOG_API_KEY: TEST_API_KEY,
            },
            expectedDisabledByEnv: true,
          },
          {
            env: {
              CI: "true",
              MAILQUILT_VERSION: "0.1.0",
              POSTHOG_API_KEY: TEST_API_KEY,
            },
            expectedDisabledByEnv: false,
          },
          {
            env: {
              MAILQUILT_VERSION: "0.1.0",
              NODE_ENV: "test",
              POSTHOG_API_KEY: TEST_API_KEY,
            },
            expectedDisabledByEnv: false,
          },
          {
            env: {
              MAILQUILT_VERSION: "dev",
              POSTHOG_API_KEY: TEST_API_KEY,
            },
            expectedDisabledByEnv: false,
          },
          {
            env: {
              MAILQUILT_VERSION: "0.1.0",
            },
            expectedDisabledByEnv: false,
            hosted: true,
          },
        ];

        for (const testCase of disabledCases) {
          const flags = yield* runWithEnv(
            testCase.env,
            testCase.hosted ?? false
          );

          assert.isFalse(flags.enabled);
          assert.strictEqual(
            flags.disabledByEnvironment,
            testCase.expectedDisabledByEnv
          );
        }

        assert.strictEqual(sentRequests.length, 0);

        yield* runWithEnv({
          MAILQUILT_VERSION: "0.1.0",
          NODE_ENV: "production",
        });
        assert.strictEqual(sentRequests.length, 1);
        assert.strictEqual(
          sentRequests[0]?.url,
          `${DEFAULT_POSTHOG_HOST}/batch/`
        );
        assert.isTrue(sentRequests[0]?.apiKey.startsWith("phc_"));

        yield* runWithEnv({
          MAILQUILT_VERSION: "0.1.0",
          NODE_ENV: "production",
          POSTHOG_API_KEY: TEST_API_KEY,
        });
        assert.strictEqual(sentRequests.length, 2);
        assert.strictEqual(sentRequests[1]?.apiKey, TEST_API_KEY);

        const invalidFlagExit = yield* Effect.exit(
          runWithEnv({
            DISABLE_TELEMETRY: "yes",
            MAILQUILT_VERSION: "0.1.0",
            POSTHOG_API_KEY: TEST_API_KEY,
          })
        );

        assert.isTrue(Exit.isFailure(invalidFlagExit));

        const invalidHostExit = yield* Effect.exit(
          runWithEnv({
            MAILQUILT_VERSION: "0.1.0",
            POSTHOG_API_KEY: TEST_API_KEY,
            POSTHOG_HOST: "http://insecure.example",
          })
        );

        assert.isTrue(Exit.isFailure(invalidHostExit));
      })
  );

  it.effect(
    "sendTelemetryHeartbeat emits a bucketed daily instance_heartbeat deduplicated per UTC day",
    () =>
      Effect.gen(function* checkHeartbeat() {
        const sentBatches: DecodedBatchPayload[] = [];

        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            sentBatches.push(readRequestJson(request));

            return fakeHttpResponse(request, 200, '{"status":1}');
          })
        );

        const instanceLayer = makeStubInstance(
          Option.some({
            telemetryEnabled: true,
            telemetryId: TEST_TELEMETRY_ID,
          })
        );

        const snapshot: TelemetryDbSnapshot = {
          activeProviders: ["ses", "smtp"],
          campaignSentTotal: 12,
          contactCount: 2500,
          customFieldCount: 3,
          hasApiKeys: true,
          hasCustomTrackingDomain: false,
          hasDoubleOptInList: true,
          hasEnabledSignupForm: true,
          hasSavedSystemMailer: true,
          hasTwoFactorUsers: false,
          hasVerifiedSendingDomain: true,
          listCount: 4,
          memberCount: 2,
          orgCount: 1,
          savedSystemMailerProvider: "smtp",
          signUpPolicy: "invite-only",
          templateCount: 6,
          templateFormatsUsed: ["mjml", "visual"],
        };

        const runtimeLayer = Layer.succeed(TelemetryRuntimeInfo, {
          envSystemMailerProvider: null,
          hasLocalStorage: true,
          hasOauthGithub: true,
          hasOauthGoogle: false,
          hasOtel: false,
          hasS3: true,
          hasTurnstile: false,
          nodeMajor: 24,
        });

        const snapshotLayer = Layer.succeed(TelemetrySnapshot, {
          read: Effect.succeed(Option.some(snapshot)),
        });

        yield* sendTelemetryHeartbeat.pipe(
          Effect.andThen(sendTelemetryHeartbeat),
          Effect.provide(
            makeTelemetryLayer({
              apiKey: TEST_API_KEY,
              currentVersion: "0.1.0",
              disabled: false,
              host: DEFAULT_POSTHOG_HOST,
              hosted: false,
            }).pipe(Layer.provide(fakeHttp), Layer.provide(instanceLayer))
          ),
          Effect.provide(runtimeLayer),
          Effect.provide(snapshotLayer)
        );

        assert.strictEqual(sentBatches.length, 2);

        const firstEvent = sentBatches[0]?.batch[0];
        const secondEvent = sentBatches[1]?.batch[0];

        assert.strictEqual(firstEvent?.event, "instance_heartbeat");
        assert.strictEqual(firstEvent?.uuid, secondEvent?.uuid);
        assert.strictEqual(
          firstEvent?.properties.contact_count_bucket,
          "1k-10k"
        );
        assert.strictEqual(
          firstEvent?.properties.campaign_sent_total_bucket,
          "6-20"
        );
        assert.deepStrictEqual(firstEvent?.properties.active_providers, [
          "ses",
          "smtp",
        ]);
        assert.deepStrictEqual(firstEvent?.properties.template_formats_used, [
          "mjml",
          "visual",
        ]);
        assert.strictEqual(
          firstEvent?.properties.system_mailer_provider,
          "smtp"
        );
        assert.strictEqual(firstEvent?.properties.has_local_storage, true);
        assert.strictEqual(firstEvent?.properties.has_s3, true);
        assert.strictEqual(firstEvent?.properties.node_major, 24);
      })
  );

  it.effect(
    "sendTelemetryHeartbeat performs zero database snapshot reads when telemetry is disabled",
    () =>
      Effect.gen(function* checkDisabledHeartbeat() {
        let snapshotReads = 0;

        const countingSnapshotLayer = Layer.succeed(TelemetrySnapshot, {
          read: Effect.sync(() => {
            snapshotReads += 1;

            return Option.none<TelemetryDbSnapshot>();
          }),
        });

        const runtimeLayer = Layer.succeed(TelemetryRuntimeInfo, {
          envSystemMailerProvider: null,
          hasLocalStorage: false,
          hasOauthGithub: false,
          hasOauthGoogle: false,
          hasOtel: false,
          hasS3: false,
          hasTurnstile: false,
          nodeMajor: 24,
        });

        const fakeHttp = fakeHttpClient((request) =>
          Effect.succeed(fakeHttpResponse(request, 200, '{"status":1}'))
        );

        const instanceLayer = makeStubInstance(
          Option.some({
            telemetryEnabled: true,
            telemetryId: TEST_TELEMETRY_ID,
          })
        );

        yield* sendTelemetryHeartbeat.pipe(
          Effect.provide(
            makeTelemetryLayer({
              apiKey: TEST_API_KEY,
              currentVersion: "0.1.0",
              disabled: true,
              host: DEFAULT_POSTHOG_HOST,
              hosted: false,
            }).pipe(Layer.provide(fakeHttp), Layer.provide(instanceLayer))
          ),
          Effect.provide(runtimeLayer),
          Effect.provide(countingSnapshotLayer)
        );

        assert.strictEqual(snapshotReads, 0);
      })
  );

  it.effect(
    "attaches user_id and billing_account_id only when hosted=true while preserving personless events",
    () =>
      Effect.gen(function* checkHostedFunnelIds() {
        const seen: {
          readonly hosted: boolean;
          readonly payload: DecodedBatchPayload;
        }[] = [];

        const instanceLayer = makeStubInstance(
          Option.some({
            telemetryEnabled: true,
            telemetryId: TEST_TELEMETRY_ID,
          })
        );

        const runCapture = (hosted: boolean) =>
          Effect.gen(function* emitFunnelEvents() {
            const telemetry = yield* Telemetry;

            yield* telemetry.capture({
              billingAccountId: TEST_BILLING_ACCOUNT_ID,
              dedupKey: TEST_USER_ID,
              event: "account_signed_up",
              organizationId: TEST_ORG_ID,
              properties: { auth_method: "password", via_invitation: false },
              userId: TEST_USER_ID,
            });

            yield* telemetry.capture({
              event: "onboarding_goal_set",
              organizationId: TEST_ORG_ID,
              properties: { goal: "transactional_api" },
              userId: TEST_USER_ID,
            });

            yield* telemetry.flush;
          }).pipe(
            Effect.provide(
              makeTelemetryLayer({
                apiKey: TEST_API_KEY,
                currentVersion: "0.1.0",
                disabled: false,
                host: DEFAULT_POSTHOG_HOST,
                hosted,
              }).pipe(
                Layer.provide(
                  fakeHttpClient((request) =>
                    Effect.sync(() => {
                      seen.push({
                        hosted,
                        payload: readRequestJson(request),
                      });

                      return fakeHttpResponse(request, 200, '{"status":1}');
                    })
                  )
                ),
                Layer.provide(instanceLayer)
              )
            )
          );

        yield* runCapture(false);
        yield* runCapture(true);

        const selfHostedBatch = seen.find((entry) => !entry.hosted)?.payload
          .batch;

        const hostedBatch = seen.find((entry) => entry.hosted)?.payload.batch;

        assert.strictEqual(selfHostedBatch?.length, 2);
        assert.strictEqual(hostedBatch?.length, 2);

        for (const event of selfHostedBatch ?? []) {
          assert.notStrictEqual(event.event, "$alias");
          assert.strictEqual(event.distinct_id, TEST_TELEMETRY_ID);
          assert.strictEqual(event.properties.$process_person_profile, false);
          assert.strictEqual(event.properties.$geoip_disable, true);
          assert.isUndefined(event.properties.user_id);
          assert.isUndefined(event.properties.billing_account_id);
        }

        const hostedSignUp = hostedBatch?.[0];
        const hostedGoal = hostedBatch?.[1];

        assert.strictEqual(hostedSignUp?.distinct_id, TEST_ORG_ID);
        assert.strictEqual(
          hostedSignUp?.properties.$process_person_profile,
          false
        );
        assert.strictEqual(hostedSignUp?.properties.$geoip_disable, true);
        assert.strictEqual(hostedSignUp?.properties.user_id, TEST_USER_ID);
        assert.strictEqual(
          hostedSignUp?.properties.billing_account_id,
          TEST_BILLING_ACCOUNT_ID
        );

        assert.strictEqual(hostedGoal?.event, "onboarding_goal_set");
        assert.strictEqual(hostedGoal?.properties.goal, "transactional_api");
        assert.strictEqual(hostedGoal?.properties.user_id, TEST_USER_ID);
        assert.isUndefined(hostedGoal?.properties.billing_account_id);
      })
  );

  it.effect(
    "TelemetryConfigFromEnv validates DISABLE_TELEMETRY and POSTHOG_HOST independently of TelemetryFromEnv",
    () =>
      Effect.gen(function* checkConfigLayer() {
        const validExit = yield* Layer.build(
          TelemetryConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    DISABLE_TELEMETRY: "true",
                    POSTHOG_HOST: "https://eu.i.posthog.com",
                  },
                })
              )
            )
          )
        ).pipe(Effect.scoped, Effect.exit);

        assert.isTrue(Exit.isSuccess(validExit));

        const badFlagExit = yield* Layer.build(
          TelemetryConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { DISABLE_TELEMETRY: "maybe" },
                })
              )
            )
          )
        ).pipe(Effect.scoped, Effect.exit);

        assert.isTrue(Exit.isFailure(badFlagExit));

        const badHostExit = yield* Layer.build(
          TelemetryConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { POSTHOG_HOST: "http://us.i.posthog.com" },
                })
              )
            )
          )
        ).pipe(Effect.scoped, Effect.exit);

        assert.isTrue(Exit.isFailure(badHostExit));
      })
  );

  it.effect(
    "drops hosted-only attribution and feedback events when hosted is false and omits undefined optional properties when hosted is true",
    () =>
      Effect.gen(function* checkHostedOnlyEventGuards() {
        const selfHostedRequests: DecodedBatchPayload[] = [];
        const hostedRequests: DecodedBatchPayload[] = [];

        const makeLayer = (hosted: boolean, sink: DecodedBatchPayload[]) =>
          makeTelemetryLayer({
            apiKey: TEST_API_KEY,
            currentVersion: "1.0.0",
            disabled: false,
            host: DEFAULT_POSTHOG_HOST,
            hosted,
          }).pipe(
            Layer.provide(
              makeStubInstance(
                Option.some({
                  telemetryEnabled: true,
                  telemetryId: TEST_TELEMETRY_ID,
                })
              )
            ),
            Layer.provide(
              fakeHttpClient((request) => {
                sink.push(readRequestJson(request));

                return Effect.succeed(
                  fakeHttpResponse(request, 200, '{"status":1}')
                );
              })
            )
          );

        yield* Effect.gen(function* emitSelfHosted() {
          const telemetry = yield* Telemetry;

          yield* telemetry.capture({
            billingAccountId: TEST_BILLING_ACCOUNT_ID,
            event: "billing_account_attributed",
            organizationId: TEST_ORG_ID,
            properties: { channel: "organic_search", utm_source: undefined },
            userId: TEST_USER_ID,
          });
          yield* telemetry.capture({
            billingAccountId: TEST_BILLING_ACCOUNT_ID,
            event: "billing_feedback_submitted",
            organizationId: TEST_ORG_ID,
            properties: {
              context: "trial_expired",
              note: undefined,
              reason_code: "pricing",
            },
            userId: TEST_USER_ID,
          });
          yield* telemetry.flush;
        }).pipe(
          Effect.scoped,
          Effect.provide(makeLayer(false, selfHostedRequests))
        );

        assert.strictEqual(selfHostedRequests.length, 0);

        yield* Effect.gen(function* emitHosted() {
          const telemetry = yield* Telemetry;

          yield* telemetry.capture({
            billingAccountId: TEST_BILLING_ACCOUNT_ID,
            dedupKey: `billing-attributed:${TEST_BILLING_ACCOUNT_ID}`,
            event: "billing_account_attributed",
            organizationId: TEST_ORG_ID,
            properties: {
              channel: "ai_search",
              landing_path: "/pricing",
              utm_campaign: undefined,
            },
            userId: TEST_USER_ID,
          });
          yield* telemetry.capture({
            billingAccountId: TEST_BILLING_ACCOUNT_ID,
            event: "billing_feedback_submitted",
            organizationId: TEST_ORG_ID,
            properties: {
              context: "pre_cancel",
              note: undefined,
              reason_code: "volume_paused",
            },
            userId: TEST_USER_ID,
          });
          yield* telemetry.flush;
        }).pipe(Effect.scoped, Effect.provide(makeLayer(true, hostedRequests)));

        assert.strictEqual(hostedRequests.length, 1);
        const batch = hostedRequests[0]?.batch ?? [];

        assert.strictEqual(batch.length, 2);
        const [attrEvent, feedbackEvent] = batch;

        assert.strictEqual(attrEvent?.event, "billing_account_attributed");
        assert.strictEqual(attrEvent?.properties.channel, "ai_search");
        assert.strictEqual(attrEvent?.properties.landing_path, "/pricing");
        assert.isFalse("utm_campaign" in (attrEvent?.properties ?? {}));

        assert.strictEqual(feedbackEvent?.event, "billing_feedback_submitted");
        assert.strictEqual(feedbackEvent?.properties.context, "pre_cancel");
        assert.strictEqual(
          feedbackEvent?.properties.reason_code,
          "volume_paused"
        );
        assert.isFalse("note" in (feedbackEvent?.properties ?? {}));
      })
  );
});
