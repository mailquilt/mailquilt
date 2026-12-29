import type {
  AiTaskKind,
  AiWritingIntegrationStatus,
  AiWritingProvider,
  InsufficientRole,
  OrganizationNotFound,
} from "@repo/domain";
import {
  AI_WRITING_COMPLETE_LIMIT,
  AI_WRITING_PROVIDER_INFO,
  AI_WRITING_TEST_LIMIT,
  AiWritingNotConfigured,
  AiWritingUnavailable as AiWritingUnavailableError,
  AiWritingUrlBlocked as AiWritingUrlBlockedError,
  CredentialsRequired,
  formatAiWritingKeyHint,
  parseAiWritingBaseUrl,
  TestAiWritingIntegrationResult,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option, Redacted } from "effect";
import type { Schema } from "effect";

import { currentUserId } from "../account/current-user.ts";
import type { CurrentUser } from "../account/current-user.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import type { CredentialsUnreadable } from "../security/credential-cipher.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { AiWritingClient } from "./ai-writing-provider.ts";

/** Organization AI writing integration with its unsealed API key for outbound proxy calls only. */
export interface AiWritingIntegrationWithCredentials {
  readonly apiKey: Redacted.Redacted<string>;
  readonly baseUrl: string | null;
  readonly configVersion: string;
  readonly enabled: boolean;
  readonly keyHint: string;
  readonly lastVerifiedAt: DateTime.Utc | null;
  readonly model: string;
  readonly provider: AiWritingProvider;
}

/** Snapshot of the tested configuration used to guard `markVerified` against concurrent updates. */
export interface AiWritingVerificationTarget {
  readonly baseUrl: string | null;
  readonly configVersion: string;
  readonly keyHint: string;
  readonly model: string;
  readonly provider: AiWritingProvider;
}

/** Input to save or update an Organization's AI writing integration. */
export interface SaveAiWritingIntegrationParams {
  readonly apiKey?: Redacted.Redacted<string> | undefined;
  readonly baseUrl?: string | null | undefined;
  readonly enabled?: boolean | undefined;
  readonly model: string;
  readonly provider: AiWritingProvider;
  readonly verify?: boolean | undefined;
}

/** Input to test an Organization's stored or candidate AI writing integration. */
export interface TestAiWritingIntegrationParams {
  readonly apiKey?: Redacted.Redacted<string> | undefined;
  readonly baseUrl?: string | null | undefined;
  readonly model?: string | undefined;
  readonly provider?: AiWritingProvider | undefined;
}

/** Input to execute one AI writing completion. */
export interface CompleteAiWritingParams {
  readonly context?: Schema.Json | undefined;
  readonly jsonSchema?: Schema.Json | undefined;
  readonly schemaName: string;
  readonly stream?: boolean | undefined;
  readonly systemPrompt: string;
  readonly task: AiTaskKind;
  readonly userPrompt: string;
}

/**
 * Port: persists one optional AI writing integration per Organization with its
 * write-only API key sealed under `CredentialCipher` (ADR 0009).
 */
export class AiWritingIntegrations extends Context.Service<
  AiWritingIntegrations,
  {
    /** Reads non-secret AI writing status for the current Organization. */
    readonly get: Effect.Effect<
      AiWritingIntegrationStatus,
      never,
      CurrentOrganization
    >;
    /** Creates or updates the Organization's AI writing integration (admin+). */
    readonly save: (input: {
      readonly apiKey?: Redacted.Redacted<string> | undefined;
      readonly baseUrl: string | null;
      readonly enabled?: boolean | undefined;
      readonly keyHint?: string | undefined;
      readonly lastVerifiedAt?: DateTime.Utc | null | undefined;
      readonly model: string;
      readonly provider: AiWritingProvider;
    }) => Effect.Effect<
      AiWritingIntegrationStatus,
      CredentialsRequired | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Stamps `last_verified_at` if the stored configuration still matches `expected`. */
    readonly markVerified: (
      verifiedAt: DateTime.Utc,
      expected: AiWritingVerificationTarget
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /** Deletes the Organization's AI writing integration and its sealed API key (admin+). */
    readonly remove: Effect.Effect<
      void,
      AiWritingNotConfigured | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Opens the sealed API key strictly for outbound AI proxy calls. */
    readonly withCredentials: Effect.Effect<
      Option.Option<AiWritingIntegrationWithCredentials>,
      CredentialsUnreadable,
      CurrentOrganization
    >;
  }
>()("@repo/core/AiWritingIntegrations") {}

const AI_WRITING_TEST_RULE = {
  max: AI_WRITING_TEST_LIMIT.max,
  window: Duration.minutes(AI_WRITING_TEST_LIMIT.minutes),
};

const AI_WRITING_COMPLETE_RULE = {
  max: AI_WRITING_COMPLETE_LIMIT.max,
  window: Duration.minutes(AI_WRITING_COMPLETE_LIMIT.minutes),
};

const enforceTestRateLimit = Effect.gen(function* checkAiTestRateLimit() {
  const userId = yield* currentUserId;

  yield* consumeRateLimit(
    `ai-writing-test:user:${userId}`,
    AI_WRITING_TEST_RULE
  );
});

const enforceCompleteRateLimit = Effect.gen(
  function* checkAiCompleteRateLimit() {
    const organizationId = yield* currentOrganizationId;
    const userId = yield* currentUserId;

    yield* consumeRateLimit(
      `ai-writing-complete:org:${organizationId}:user:${userId}`,
      AI_WRITING_COMPLETE_RULE
    );
  }
);

const selectBaseUrlOverride = (
  requested: string | null | undefined,
  provider: AiWritingProvider,
  existingProvider: AiWritingProvider | null,
  existingBaseUrl: string | null
) => {
  if (requested !== undefined) {
    return requested;
  }

  if (existingProvider === provider) {
    return existingBaseUrl;
  }

  return null;
};

const normalizeOptionalBaseUrl = (
  provider: AiWritingProvider,
  rawBaseUrl: string | null | undefined
) => {
  const trimmed = rawBaseUrl?.trim() ?? "";

  if (trimmed === "") {
    if (AI_WRITING_PROVIDER_INFO[provider].requiresBaseUrl) {
      return Effect.fail(
        new AiWritingUrlBlockedError({
          detail:
            "Enter a base URL for OpenAI-compatible or AI Gateway providers.",
        })
      );
    }

    return Effect.succeed<string | null>(null);
  }

  const parsed = parseAiWritingBaseUrl(trimmed, { allowHttp: true });

  if (!parsed.ok) {
    return Effect.fail(new AiWritingUrlBlockedError({ detail: parsed.reason }));
  }

  return Effect.succeed<string | null>(parsed.normalizedUrl);
};

/** Returns non-secret AI writing integration status for the Organization. */
export const getAiWritingIntegration = Effect.gen(
  function* readAiWritingIntegration() {
    const repo = yield* AiWritingIntegrations;

    return yield* repo.get;
  }
);

const shouldClearLastVerifiedAt = (
  existing: Option.Option<AiWritingIntegrationWithCredentials>,
  input: SaveAiWritingIntegrationParams,
  validatedBaseUrl: string | null
) => {
  if (Option.isNone(existing)) {
    return true;
  }

  return (
    input.apiKey !== undefined ||
    input.provider !== existing.value.provider ||
    validatedBaseUrl !== existing.value.baseUrl ||
    input.model !== existing.value.model
  );
};

const isEndpointChanged = (
  existing: Option.Option<AiWritingIntegrationWithCredentials>,
  provider: AiWritingProvider,
  baseUrl: string | null
) =>
  Option.isNone(existing) ||
  provider !== existing.value.provider ||
  baseUrl !== existing.value.baseUrl;

const needsCredentialsForEndpoint = (
  existing: Option.Option<AiWritingIntegrationWithCredentials>,
  input: SaveAiWritingIntegrationParams,
  syntacticBaseUrl: string | null
) => {
  if (input.apiKey !== undefined) {
    return false;
  }

  return isEndpointChanged(existing, input.provider, syntacticBaseUrl);
};

const shouldVerifySave = (input: SaveAiWritingIntegrationParams) =>
  input.verify === true ||
  (input.apiKey !== undefined && input.verify !== false);

const resolveVerificationKey = (
  shouldVerify: boolean,
  existing: Option.Option<AiWritingIntegrationWithCredentials>,
  apiKey: Redacted.Redacted<string> | undefined
) => {
  if (!shouldVerify) {
    return;
  }

  if (apiKey !== undefined) {
    return apiKey;
  }

  return Option.isSome(existing) ? existing.value.apiKey : undefined;
};

const selectEnabledState = (
  requested: boolean | undefined,
  existing: Option.Option<AiWritingIntegrationWithCredentials>
) => requested ?? (Option.isSome(existing) ? existing.value.enabled : true);

/**
 * Validates and saves (or updates / rotates) an Organization's optional AI
 * writing integration. When a new API key is supplied or `verify: true` is set,
 * verifies live against the provider through `OutboundGuard` before saving.
 */
export const saveAiWritingIntegration = (
  input: SaveAiWritingIntegrationParams
) =>
  Effect.gen(function* runSaveAiWriting() {
    const repo = yield* AiWritingIntegrations;
    const client = yield* AiWritingClient;

    const existing = yield* repo.withCredentials.pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.succeed(Option.none<AiWritingIntegrationWithCredentials>())
      )
    );

    if (Option.isNone(existing) && input.apiKey === undefined) {
      return yield* new CredentialsRequired();
    }

    const syntacticBaseUrl = yield* normalizeOptionalBaseUrl(
      input.provider,
      selectBaseUrlOverride(
        input.baseUrl,
        input.provider,
        Option.isSome(existing) ? existing.value.provider : null,
        Option.isSome(existing) ? existing.value.baseUrl : null
      )
    );

    if (needsCredentialsForEndpoint(existing, input, syntacticBaseUrl)) {
      return yield* new CredentialsRequired();
    }

    const shouldVerify = shouldVerifySave(input);

    const endpointChanged = isEndpointChanged(
      existing,
      input.provider,
      syntacticBaseUrl
    );

    const keyToTest = resolveVerificationKey(
      shouldVerify,
      existing,
      input.apiKey
    );

    if (shouldVerify && keyToTest === undefined) {
      return yield* new CredentialsRequired();
    }

    let validatedBaseUrl = syntacticBaseUrl;

    if (shouldVerify || endpointChanged) {
      yield* enforceTestRateLimit;
      validatedBaseUrl = yield* client.validateEndpoint(
        input.provider,
        syntacticBaseUrl
      );
    }

    let lastVerifiedAt: DateTime.Utc | null | undefined;

    if (shouldVerify && keyToTest !== undefined) {
      yield* client.testConnection({
        apiKey: keyToTest,
        baseUrl: validatedBaseUrl,
        model: input.model,
        provider: input.provider,
      });

      lastVerifiedAt = yield* DateTime.now;
    } else if (shouldClearLastVerifiedAt(existing, input, validatedBaseUrl)) {
      lastVerifiedAt = null;
    }

    const keyHint =
      input.apiKey === undefined
        ? undefined
        : formatAiWritingKeyHint(Redacted.value(input.apiKey));

    return yield* repo.save({
      apiKey: input.apiKey,
      baseUrl: validatedBaseUrl,
      enabled: selectEnabledState(input.enabled, existing),
      keyHint,
      lastVerifiedAt,
      model: input.model,
      provider: input.provider,
    });
  });

/**
 * Live-tests either the stored AI writing credentials (updating `lastVerifiedAt`
 * when testing the saved configuration) or candidate credentials supplied in the
 * request body.
 */
export const testAiWritingIntegration = (
  input: TestAiWritingIntegrationParams
) =>
  Effect.gen(function* runTestAiWriting() {
    const repo = yield* AiWritingIntegrations;
    const client = yield* AiWritingClient;

    yield* enforceTestRateLimit;

    if (input.apiKey !== undefined) {
      const existing = yield* repo.get;
      const provider = input.provider ?? existing.provider;
      const model = input.model ?? existing.model;

      if (provider === null || model === null) {
        return yield* new AiWritingNotConfigured({
          detail: "Choose a provider and model ID before testing an API key.",
        });
      }

      const rawBaseUrl = yield* normalizeOptionalBaseUrl(
        provider,
        selectBaseUrlOverride(
          input.baseUrl,
          provider,
          existing.provider,
          existing.baseUrl
        )
      );

      const validatedBaseUrl = yield* client.validateEndpoint(
        provider,
        rawBaseUrl
      );

      const tested = yield* client.testConnection({
        apiKey: input.apiKey,
        baseUrl: validatedBaseUrl,
        model,
        provider,
      });

      const verifiedAt = yield* DateTime.now;

      return new TestAiWritingIntegrationResult({
        model: tested.model,
        ok: true,
        verifiedAt,
      });
    }

    const loaded = yield* repo.withCredentials.pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.fail(
          new AiWritingUnavailableError({
            detail:
              "The stored AI API key could not be decrypted. Rotate the API key and try again.",
          })
        )
      )
    );

    if (Option.isNone(loaded)) {
      return yield* new AiWritingNotConfigured({
        detail: "AI writing assistant is not configured for this organization.",
      });
    }

    const stored = loaded.value;
    const provider = input.provider ?? stored.provider;
    const model = input.model ?? stored.model;

    const syntacticBaseUrl = yield* normalizeOptionalBaseUrl(
      provider,
      selectBaseUrlOverride(
        input.baseUrl,
        provider,
        stored.provider,
        stored.baseUrl
      )
    );

    if (provider !== stored.provider || syntacticBaseUrl !== stored.baseUrl) {
      return yield* new CredentialsRequired();
    }

    const validatedBaseUrl = yield* client.validateEndpoint(
      provider,
      syntacticBaseUrl
    );

    const tested = yield* client.testConnection({
      apiKey: stored.apiKey,
      baseUrl: validatedBaseUrl,
      model,
      provider,
    });

    const verifiedAt = yield* DateTime.now;

    const testedStoredUnchanged =
      provider === stored.provider &&
      model === stored.model &&
      validatedBaseUrl === stored.baseUrl;

    if (testedStoredUnchanged) {
      yield* repo.markVerified(verifiedAt, {
        baseUrl: stored.baseUrl,
        configVersion: stored.configVersion,
        keyHint: stored.keyHint,
        model: stored.model,
        provider: stored.provider,
      });
    }

    return new TestAiWritingIntegrationResult({
      model: tested.model,
      ok: true,
      verifiedAt,
    });
  });

/** Removes the Organization's AI writing integration and its sealed API key. */
export const removeAiWritingIntegration = Effect.gen(
  function* runRemoveAiWriting() {
    const repo = yield* AiWritingIntegrations;

    yield* repo.remove;
  }
);

/**
 * Executes one bounded AI writing completion for `@mailquilt/ai` through the
 * Organization's enabled provider configuration behind `OutboundGuard`.
 */
export const completeAiWriting = (input: CompleteAiWritingParams) =>
  Effect.gen(function* runCompleteAiWriting() {
    const repo = yield* AiWritingIntegrations;
    const client = yield* AiWritingClient;

    yield* enforceCompleteRateLimit;

    const loaded = yield* repo.withCredentials.pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.fail(
          new AiWritingUnavailableError({
            detail:
              "The stored AI API key could not be decrypted. Ask an organization admin to rotate the key.",
          })
        )
      )
    );

    if (Option.isNone(loaded)) {
      return yield* new AiWritingNotConfigured({
        detail: "AI writing assistant is not configured for this organization.",
      });
    }

    const stored = loaded.value;

    if (!stored.enabled) {
      return yield* new AiWritingNotConfigured({
        detail: "AI writing assistant is paused for this organization.",
      });
    }

    return yield* client.complete({
      apiKey: stored.apiKey,
      baseUrl: stored.baseUrl,
      jsonSchema: input.jsonSchema,
      model: stored.model,
      provider: stored.provider,
      schemaName: input.schemaName,
      systemPrompt: input.systemPrompt,
      task: input.task,
      userPrompt: input.userPrompt,
    });
  });
