import type {
  ApiKey,
  ApiKeyId,
  ApiKeyNotFound,
  ApiKeyScope,
  OrganizationId,
  UserId,
} from "@repo/domain";
import {
  API_KEY_DISPLAY_PREFIX_LENGTH,
  API_KEY_RATE_LIMIT,
  API_KEY_TOKEN_PREFIX,
  CreatedApiKey,
  InsufficientScope,
  OrganizationNotFound,
  RateLimited,
  SignInRequired,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option, Result } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { Base64, Base64Url, Hex } from "effect/encoding";

import { CurrentMembership } from "./current-membership.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { CurrentUser } from "./current-user.ts";
import { RateLimiter } from "./rate-limiter.ts";
import { checkRecentSignIn } from "./recent-sign-in.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "./security-events.ts";

const API_KEY_SECRET_BYTES = 32;

const API_KEY_RATE_LIMIT_RULE = {
  max: API_KEY_RATE_LIMIT.max,
  window: Duration.minutes(API_KEY_RATE_LIMIT.minutes),
};

// WARNING: core's types have neither runtime's globals, so no TextEncoder; Effect's Base64 encodes strings as UTF-8.
const utf8 = (text: string) =>
  Result.getOrThrow(Base64.decode(Base64.encode(text)));

/** Active API key lookup result used to authenticate a Bearer token. */
export interface ActiveApiKey {
  readonly id: ApiKeyId;
  readonly organizationId: OrganizationId;
  readonly scopes: readonly ApiKeyScope[];
}

/** Rate-limit metadata reported after checking a key's per-minute quota. */
export interface ApiKeyRateLimitInfo {
  readonly limit: number;
  readonly remaining: number;
  readonly resetSeconds: number;
  readonly retryAfterSeconds?: number | undefined;
}

/** Port: an Organization's API keys, stored as SHA-256 hashes at rest. */
export class ApiKeys extends Context.Service<
  ApiKeys,
  {
    /** Lists every API key in the current Organization, newest first. */
    readonly list: Effect.Effect<readonly ApiKey[], never, CurrentOrganization>;
    /** Persists a new API key's hash and metadata in the current Organization. */
    readonly create: (input: {
      readonly name: string;
      readonly prefix: string;
      readonly tokenHash: string;
      readonly scopes: readonly [ApiKeyScope, ...ApiKeyScope[]];
      readonly createdByUserId: UserId;
    }) => Effect.Effect<ApiKey, never, CurrentOrganization>;
    /** Revokes an active API key in the current Organization. */
    readonly revoke: (
      id: ApiKeyId
    ) => Effect.Effect<ApiKey, ApiKeyNotFound, CurrentOrganization>;
    /** Looks up an active (non-revoked) API key by the SHA-256 hex digest of its secret token. */
    readonly findActiveByHash: (
      tokenHash: string
    ) => Effect.Effect<Option.Option<ActiveApiKey>>;
    /** Records the latest time an API key authenticated a request. */
    readonly touchLastUsed: (
      id: ApiKeyId,
      at: DateTime.Utc
    ) => Effect.Effect<void>;
  }
>()("@repo/core/ApiKeys") {}

/** Generates a new `mq_…` secret token with 256 bits of cryptographic entropy. */
export const generateApiKeyToken = Effect.gen(function* generateToken() {
  const random = yield* SecureRandom.SecureRandom;
  const bytes = yield* random.randomBytes(API_KEY_SECRET_BYTES);

  return `${API_KEY_TOKEN_PREFIX}${Base64Url.encode(bytes)}`;
}).pipe(Effect.provide(SecureRandom.layerWebCrypto));

/** Computes the lowercase hex SHA-256 digest of an API key token. */
export const hashApiKeyToken = (token: string) =>
  Effect.gen(function* hashToken() {
    const digest = yield* Digest.Digest;
    const hash = yield* digest.digest(Digest.sha256, utf8(token));

    return Hex.encode(hash);
  }).pipe(Effect.provide(Digest.layerWebCrypto), Effect.orDie);

/** Lists all API keys for the current Organization, newest first. */
export const listApiKeys = Effect.gen(function* listOrganizationApiKeys() {
  const apiKeys = yield* ApiKeys;

  return yield* apiKeys.list;
});

/**
 * Creates a new API key in the current Organization. Sensitive action:
 * requires a sign-in within the last 10 minutes, records an `api_key_created`
 * security event atomically, alerts all Organization owners, and returns the
 * `mq_…` secret token once.
 */
export const createApiKey = (input: {
  readonly name: string;
  readonly scopes: readonly [ApiKeyScope, ...ApiKeyScope[]];
}) =>
  Effect.gen(function* createOrganizationApiKey() {
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;
    const apiKeys = yield* ApiKeys;

    const token = yield* generateApiKeyToken;
    const tokenHash = yield* hashApiKeyToken(token);
    const prefix = token.slice(0, API_KEY_DISPLAY_PREFIX_LENGTH);

    const { apiKey, detail } = yield* withSecurityEventTransaction(
      Effect.gen(function* createAndRecordApiKey() {
        const saved = yield* apiKeys.create({
          createdByUserId: user.id,
          name: input.name,
          prefix,
          scopes: input.scopes,
          tokenHash,
        });

        const summary = `Created API key "${saved.name}" (${saved.prefix}…) with scopes: ${saved.scopes.join(", ")}.`;
        yield* recordSecurityEvent("api_key_created", summary);

        return { apiKey: saved, detail: summary };
      })
    );

    yield* notifyOrganizationOwners({
      action: "API key created",
      detail,
    });

    return new CreatedApiKey({ apiKey, token });
  });

/**
 * Revokes an active API key in the current Organization and records an
 * `api_key_revoked` security event atomically.
 */
export const revokeApiKey = (id: ApiKeyId) =>
  Effect.gen(function* revokeOrganizationApiKey() {
    const apiKeys = yield* ApiKeys;

    yield* withSecurityEventTransaction(
      Effect.gen(function* revokeAndRecordApiKey() {
        const revoked = yield* apiKeys.revoke(id);
        const summary = `Revoked API key "${revoked.name}" (${revoked.prefix}…).`;
        yield* recordSecurityEvent("api_key_revoked", summary);
      })
    );
  });

/**
 * Authenticates a `mq_…` Bearer token, enforces its per-key rate limit (600
 * requests per minute), verifies it belongs to `organizationId` and grants
 * `requiredScope`, updates `lastUsedAt`, and runs `effect` scoped to that
 * Organization. Never provides `CurrentUser`, so session-only sensitive
 * actions cannot compile under an API key.
 */
export const asApiKeyOf =
  <R2 = never>(
    organizationId: OrganizationId,
    requiredScope: ApiKeyScope,
    rawToken: string,
    onRateLimit?: (info: ApiKeyRateLimitInfo) => Effect.Effect<void, never, R2>
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* authenticateApiKey() {
      if (
        !rawToken.startsWith(API_KEY_TOKEN_PREFIX) ||
        rawToken.length <= API_KEY_TOKEN_PREFIX.length
      ) {
        return yield* new SignInRequired();
      }

      const apiKeys = yield* ApiKeys;
      const tokenHash = yield* hashApiKeyToken(rawToken);
      const found = yield* apiKeys.findActiveByHash(tokenHash);

      if (Option.isNone(found)) {
        return yield* new SignInRequired();
      }

      const key = found.value;
      const limiter = yield* RateLimiter;

      const decision = yield* limiter.consume(
        `api-key:${key.id}`,
        API_KEY_RATE_LIMIT_RULE
      );

      const retryAfterSeconds = decision.allowed
        ? undefined
        : Math.max(1, Math.ceil(Duration.toSeconds(decision.retryAfter)));

      if (onRateLimit !== undefined) {
        yield* onRateLimit({
          limit: decision.limit,
          remaining: decision.remaining,
          resetSeconds: decision.resetSeconds,
          retryAfterSeconds,
        });
      }

      if (!decision.allowed) {
        return yield* new RateLimited({
          retryAfterSeconds: retryAfterSeconds ?? 1,
        });
      }

      const now = yield* DateTime.now;
      yield* apiKeys.touchLastUsed(key.id, now);

      if (key.organizationId !== organizationId) {
        return yield* new OrganizationNotFound();
      }

      if (!key.scopes.includes(requiredScope)) {
        return yield* new InsufficientScope({ required: requiredScope });
      }

      return yield* effect.pipe(
        Effect.provideService(CurrentOrganization, { id: organizationId }),
        Effect.provideService(CurrentMembership, { role: "member" })
      );
    });
