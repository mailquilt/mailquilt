import { assert, describe, it } from "@effect/vitest";
import {
  AI_WRITING_TEST_LIMIT,
  AiCompleteResponse,
  AiWritingIntegrationStatus,
  AiWritingNotConfigured,
  OrganizationIdSchema,
  parseAiWritingBaseUrl,
  UNCONFIGURED_AI_WRITING_STATUS,
  UserIdSchema,
} from "@repo/domain";
import type { AiWritingProvider } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { makeRateLimiterMemoryLive } from "../security/rate-limiter.ts";
import { AiWritingClient } from "./ai-writing-provider.ts";
import {
  AiWritingIntegrations,
  saveAiWritingIntegration,
  testAiWritingIntegration,
} from "./ai-writing.ts";
import type { AiWritingIntegrationWithCredentials } from "./ai-writing.ts";

const ORG_ID = OrganizationIdSchema.make("org_01hq0000000000000000000000");
const USER_ID = UserIdSchema.make("usr_test_ai_writing");

const VERIFIED_AT = DateTime.fromDateUnsafe(
  new Date("2026-01-15T10:00:00.000Z")
);

const CONFIG_VERSION = "2026-01-15 10:00:00.123456+00";

interface SavedInput {
  readonly apiKey?: Redacted.Redacted<string> | undefined;
  readonly baseUrl: string | null;
  readonly enabled?: boolean | undefined;
  readonly keyHint?: string | undefined;
  readonly lastVerifiedAt?: DateTime.Utc | null | undefined;
  readonly model: string;
  readonly provider: AiWritingProvider;
}

interface VerifiedCall {
  readonly expected: {
    readonly baseUrl: string | null;
    readonly configVersion: string;
    readonly keyHint: string;
    readonly model: string;
    readonly provider: AiWritingProvider;
  };
  readonly verifiedAt: DateTime.Utc;
}

const makeHarness = (existing: AiWritingIntegrationWithCredentials | null) => {
  const validateCalls: {
    readonly baseUrl: string | null;
    readonly provider: AiWritingProvider;
  }[] = [];

  const savedInputs: SavedInput[] = [];
  const verifiedCalls: VerifiedCall[] = [];

  const repoLayer = Layer.succeed(AiWritingIntegrations, {
    get: Effect.succeed(
      existing === null
        ? UNCONFIGURED_AI_WRITING_STATUS
        : new AiWritingIntegrationStatus({
            baseUrl: existing.baseUrl,
            configured: true,
            enabled: existing.enabled,
            keyHint: existing.keyHint,
            lastVerifiedAt: existing.lastVerifiedAt,
            model: existing.model,
            provider: existing.provider,
          })
    ),
    markVerified: (verifiedAt, expected) =>
      Effect.sync(() => {
        verifiedCalls.push({ expected, verifiedAt });
      }),
    remove: Effect.fail(
      new AiWritingNotConfigured({ detail: "not configured" })
    ),
    save: (input) =>
      Effect.sync(() => {
        savedInputs.push(input);

        const nextLastVerifiedAt =
          input.lastVerifiedAt === undefined
            ? (existing?.lastVerifiedAt ?? null)
            : input.lastVerifiedAt;

        return new AiWritingIntegrationStatus({
          baseUrl: input.baseUrl,
          configured: true,
          enabled: input.enabled ?? existing?.enabled ?? true,
          keyHint: input.keyHint ?? existing?.keyHint ?? "••••••••",
          lastVerifiedAt: nextLastVerifiedAt,
          model: input.model,
          provider: input.provider,
        });
      }),
    withCredentials: Effect.succeed(Option.fromNullishOr(existing)),
  });

  const clientLayer = Layer.succeed(AiWritingClient, {
    complete: (request) =>
      Effect.succeed(
        new AiCompleteResponse({ model: request.model, text: "OK" })
      ),
    testConnection: (target) => Effect.succeed({ model: target.model }),
    validateEndpoint: (provider, baseUrl) =>
      Effect.sync(() => {
        validateCalls.push({ baseUrl, provider });

        if (baseUrl === null) {
          return null;
        }

        const parsed = parseAiWritingBaseUrl(baseUrl, { allowHttp: true });

        return parsed.ok ? parsed.normalizedUrl : baseUrl;
      }),
  });

  const layer = Layer.mergeAll(
    repoLayer,
    clientLayer,
    makeRateLimiterMemoryLive(),
    Layer.succeed(CurrentOrganization, { id: ORG_ID }),
    Layer.succeed(CurrentUser, {
      email: "owner@acme.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: VERIFIED_AT,
    })
  );

  return { layer, savedInputs, validateCalls, verifiedCalls };
};

const existingOpenAi = (
  overrides?: Partial<AiWritingIntegrationWithCredentials>
) =>
  ({
    apiKey: Redacted.make("demo-openai-000000000001"),
    baseUrl: null,
    configVersion: CONFIG_VERSION,
    enabled: true,
    keyHint: "demo-o••••0001",
    lastVerifiedAt: VERIFIED_AT,
    model: "gpt-4.1-mini",
    provider: "openai",
    ...overrides,
  }) satisfies AiWritingIntegrationWithCredentials;

describe("AI writing integration core hardening", () => {
  it.effect(
    "rejects missing credentials before calling validateEndpoint on save and test",
    () =>
      Effect.gen(function* testMissingCredsSkipDns() {
        const harness = makeHarness(existingOpenAi());

        const saveNewBaseUrlErr = yield* saveAiWritingIntegration({
          baseUrl: "https://internal.example/v1/",
          model: "gpt-4.1-mini",
          provider: "openai",
          verify: false,
        }).pipe(Effect.provide(harness.layer), Effect.flip);

        const saveNewProviderErr = yield* saveAiWritingIntegration({
          model: "claude-sonnet-4-20250514",
          provider: "anthropic",
          verify: false,
        }).pipe(Effect.provide(harness.layer), Effect.flip);

        const testNewBaseUrlErr = yield* testAiWritingIntegration({
          baseUrl: "https://internal.example/v1/",
        }).pipe(Effect.provide(harness.layer), Effect.flip);

        const testNewProviderErr = yield* testAiWritingIntegration({
          provider: "openrouter",
        }).pipe(Effect.provide(harness.layer), Effect.flip);

        assert.strictEqual(saveNewBaseUrlErr._tag, "CredentialsRequired");
        assert.strictEqual(saveNewProviderErr._tag, "CredentialsRequired");
        assert.strictEqual(testNewBaseUrlErr._tag, "CredentialsRequired");
        assert.strictEqual(testNewProviderErr._tag, "CredentialsRequired");
        assert.deepStrictEqual(harness.validateCalls, []);
      })
  );

  it.effect(
    "consumes AI_WRITING_TEST_LIMIT before validateEndpoint when saving a new or changed endpoint with verify false",
    () =>
      Effect.gen(function* testRateLimitBeforeDns() {
        const harness = makeHarness(null);

        yield* Effect.gen(function* exhaustLimit() {
          for (let index = 0; index < AI_WRITING_TEST_LIMIT.max; index += 1) {
            yield* saveAiWritingIntegration({
              apiKey: Redacted.make("demo-gw-0000000000000001"),
              baseUrl: `https://probe-${index}.example/v1`,
              model: "model-1",
              provider: "openai-compatible",
              verify: false,
            });
          }

          assert.strictEqual(
            harness.validateCalls.length,
            AI_WRITING_TEST_LIMIT.max
          );

          const limited = yield* saveAiWritingIntegration({
            apiKey: Redacted.make("demo-gw-0000000000000001"),
            baseUrl: "https://probe-overflow.example/v1",
            model: "model-1",
            provider: "openai-compatible",
            verify: false,
          }).pipe(Effect.flip);

          assert.strictEqual(limited._tag, "RateLimited");
          assert.strictEqual(
            harness.validateCalls.length,
            AI_WRITING_TEST_LIMIT.max
          );
        }).pipe(Effect.provide(harness.layer));
      })
  );

  it.effect(
    "clears lastVerifiedAt when model or apiKey changes with verify false and preserves it when only toggling enabled",
    () =>
      Effect.gen(function* testStaleVerificationCleared() {
        const harness = makeHarness(
          existingOpenAi({
            baseUrl: "https://gateway.example/v1",
            provider: "openai-compatible",
          })
        );

        const toggled = yield* saveAiWritingIntegration({
          baseUrl: "https://gateway.example/v1/",
          enabled: false,
          model: "gpt-4.1-mini",
          provider: "openai-compatible",
          verify: false,
        }).pipe(Effect.provide(harness.layer));

        assert.isDefined(toggled.lastVerifiedAt);
        assert.isUndefined(harness.savedInputs[0]?.lastVerifiedAt);
        assert.deepStrictEqual(harness.validateCalls, []);

        const modelChanged = yield* saveAiWritingIntegration({
          model: "gpt-4.1",
          provider: "openai-compatible",
          verify: false,
        }).pipe(Effect.provide(harness.layer));

        assert.isNull(modelChanged.lastVerifiedAt);
        assert.isNull(harness.savedInputs[1]?.lastVerifiedAt);
        assert.deepStrictEqual(harness.validateCalls, []);

        const keyRotated = yield* saveAiWritingIntegration({
          apiKey: Redacted.make("demo-gw-0000000000009999"),
          model: "gpt-4.1-mini",
          provider: "openai-compatible",
          verify: false,
        }).pipe(Effect.provide(harness.layer));

        assert.isNull(keyRotated.lastVerifiedAt);
        assert.isNull(harness.savedInputs[2]?.lastVerifiedAt);
        assert.deepStrictEqual(harness.validateCalls, []);
      })
  );

  it.effect(
    "passes the tested config snapshot to markVerified when testing the unchanged stored integration",
    () =>
      Effect.gen(function* testMarkVerifiedSnapshot() {
        const stored = existingOpenAi();
        const harness = makeHarness(stored);

        yield* testAiWritingIntegration({}).pipe(Effect.provide(harness.layer));

        assert.strictEqual(harness.verifiedCalls.length, 1);
        assert.deepStrictEqual(harness.verifiedCalls[0]?.expected, {
          baseUrl: stored.baseUrl,
          configVersion: stored.configVersion,
          keyHint: stored.keyHint,
          model: stored.model,
          provider: stored.provider,
        });

        yield* testAiWritingIntegration({ model: "gpt-4.1" }).pipe(
          Effect.provide(harness.layer)
        );

        assert.strictEqual(harness.verifiedCalls.length, 1);
      })
  );
});
