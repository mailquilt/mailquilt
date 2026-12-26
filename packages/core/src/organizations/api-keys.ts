import type {
  ApiKey,
  ApiKeyId,
  ApiKeyNotFound,
  ApiKeyScope,
  BillingAccountId,
  InsufficientRole,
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
  SignInRequired,
} from "@repo/domain";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Schema,
} from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { Base64Url, Hex } from "effect/encoding";

import { CurrentUser } from "../account/current-user.ts";
import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import type { RateLimitInfo } from "../security/rate-limiter.ts";
import { encodeUtf8 } from "../shared/utf8.ts";
import { CurrentMembership } from "./current-membership.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "./current-organization.ts";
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

/** Active API key lookup result used to authenticate a Bearer token. */
export interface ActiveApiKey {
  readonly billingAccountId?: BillingAccountId | null | undefined;
  readonly billingReadOnly?: boolean | undefined;
  readonly id: ApiKeyId;
  readonly organizationId: OrganizationId;
  readonly scopes: readonly ApiKeyScope[];
  readonly suspended?: boolean | undefined;
}

/** Rate-limit metadata reported after checking a key's per-minute quota. */
export type ApiKeyRateLimitInfo = RateLimitInfo;

/**
 * One scope requirement on an API-key endpoint: either a single required scope
 * or a non-empty alternative list where any listed scope satisfies the check.
 */
export type RequiredApiKeyScope =
  | ApiKeyScope
  | { readonly anyOf: readonly [ApiKeyScope, ...ApiKeyScope[]] };

/** Port: an Organization's API keys, stored as SHA-256 hashes at rest. */
export class ApiKeys extends Context.Service<
  ApiKeys,
  {
    /** Lists every API key in the current Organization, newest first. */
    readonly list: Effect.Effect<readonly ApiKey[], never, CurrentOrganization>;
    /** Persists a new API key's hash and metadata in the current Organization, rechecking acting admin/owner under lock. */
    readonly create: (input: {
      readonly name: string;
      readonly prefix: string;
      readonly tokenHash: string;
      readonly scopes: readonly [ApiKeyScope, ...ApiKeyScope[]];
      readonly createdByUserId: UserId;
    }) => Effect.Effect<
      ApiKey,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Revokes an active API key in the current Organization, rechecking acting admin/owner under lock. */
    readonly revoke: (
      id: ApiKeyId
    ) => Effect.Effect<
      ApiKey,
      ApiKeyNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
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

interface BunSha256Hasher {
  readonly update: (input: string) => BunSha256Hasher;
  readonly digest: (encoding: "hex") => string;
}

type BunCryptoHasherConstructor = new (algorithm: "sha256") => BunSha256Hasher;

const BunRuntimeHost = Schema.Struct({
  Bun: Schema.Struct({
    CryptoHasher: Schema.Unknown,
  }),
});

const decodeBunRuntimeHost = Schema.decodeUnknownOption(BunRuntimeHost);

const isBunCryptoHasherConstructor = (
  value: unknown
): value is BunCryptoHasherConstructor => typeof value === "function";

const resolveBunCryptoHasher = () => {
  const host = decodeBunRuntimeHost(globalThis);

  if (Option.isNone(host)) {
    return;
  }

  const candidate = host.value.Bun.CryptoHasher;

  return isBunCryptoHasherConstructor(candidate) ? candidate : undefined;
};

const bunCryptoHasher = resolveBunCryptoHasher();

let cachedSecureRandom: SecureRandom.SecureRandom["Service"] | undefined;
let cachedDigest: Digest.Digest["Service"] | undefined;

const getSecureRandomService = () => {
  if (cachedSecureRandom === undefined) {
    const context = Effect.runSync(
      Effect.scoped(Layer.build(SecureRandom.layerWebCrypto))
    );

    cachedSecureRandom = Context.get(context, SecureRandom.SecureRandom);
  }

  return cachedSecureRandom;
};

const getDigestService = () => {
  if (cachedDigest === undefined) {
    const context = Effect.runSync(
      Effect.scoped(Layer.build(Digest.layerWebCrypto))
    );

    cachedDigest = Context.get(context, Digest.Digest);
  }

  return cachedDigest;
};

const generateApiKeyToken = Effect.gen(function* generateToken() {
  const random = getSecureRandomService();
  const bytes = yield* random.randomBytes(API_KEY_SECRET_BYTES);

  return `${API_KEY_TOKEN_PREFIX}${Base64Url.encode(bytes)}`;
});

/** Computes the lowercase hex SHA-256 digest of an API key token. */
export const hashApiKeyToken = (token: string) => {
  if (bunCryptoHasher !== undefined) {
    return Effect.sync(() =>
      new bunCryptoHasher("sha256").update(token).digest("hex")
    );
  }

  return getDigestService()
    .digest(Digest.sha256, encodeUtf8(token))
    .pipe(Effect.map(Hex.encode), Effect.orDie);
};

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

    const organizationId = yield* currentOrganizationId;

    yield* captureTelemetry({
      event: "api_key_created",
      organizationId,
      properties: {
        scope_count: apiKey.scopes.length,
        scopes: apiKey.scopes,
      },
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

const verifyRequiredApiKeyScopes = (
  scopes: readonly ApiKeyScope[],
  requiredScopes: readonly [RequiredApiKeyScope, ...RequiredApiKeyScope[]]
) => {
  for (const requirement of requiredScopes) {
    if (Predicate.isString(requirement)) {
      if (!scopes.includes(requirement)) {
        return Effect.fail(new InsufficientScope({ required: requirement }));
      }
    } else if (!requirement.anyOf.some((scope) => scopes.includes(scope))) {
      return Effect.fail(
        new InsufficientScope({
          required: requirement.anyOf[0],
        })
      );
    }
  }

  return Effect.void;
};

/** Verified API key metadata returned after initial token authentication (never holds the raw token). */
export interface VerifiedApiKeySession {
  readonly id: ApiKeyId;
  readonly organizationId: OrganizationId;
  readonly tokenHash: string;
}

/**
 * Verifies a `mq_…` API key token and its required scopes for non-HTTP entry
 * points (such as the SMTP relay `AUTH` handshake), updating `lastUsedAt` and
 * returning the SHA-256 `tokenHash` so callers never retain the raw secret.
 */
export const verifyScopedApiKeyToken = (
  rawToken: string,
  requiredScopes: readonly [RequiredApiKeyScope, ...RequiredApiKeyScope[]]
) =>
  Effect.gen(function* verifyApiKeyToken() {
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

    yield* verifyRequiredApiKeyScopes(key.scopes, requiredScopes);

    const now = yield* DateTime.now;
    yield* apiKeys.touchLastUsed(key.id, now);

    return {
      id: key.id,
      organizationId: key.organizationId,
      tokenHash,
    } satisfies VerifiedApiKeySession;
  });

/**
 * Re-validates a previously hashed API key against active keys, enforces its
 * per-key rate limit (`API_KEY_RATE_LIMIT`) and required scopes, updates
 * `lastUsedAt`, and runs `effect` scoped to the key's own Organization.
 */
export const asApiKeyByHash =
  (
    tokenHash: string,
    requiredScopes: readonly [RequiredApiKeyScope, ...RequiredApiKeyScope[]]
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* authenticateApiKeyByHash() {
      const apiKeys = yield* ApiKeys;
      const found = yield* apiKeys.findActiveByHash(tokenHash);

      if (Option.isNone(found)) {
        return yield* new SignInRequired();
      }

      const key = found.value;

      yield* consumeRateLimit(`api-key:${key.id}`, API_KEY_RATE_LIMIT_RULE);
      yield* verifyRequiredApiKeyScopes(key.scopes, requiredScopes);

      const now = yield* DateTime.now;
      yield* apiKeys.touchLastUsed(key.id, now);

      return yield* effect.pipe(
        Effect.provideService(CurrentOrganization, {
          billingReadOnly: key.billingReadOnly,
          id: key.organizationId,
          suspended: key.suspended,
        }),
        Effect.provideService(CurrentMembership, {
          actor: "api",
          role: "member",
        })
      );
    });

/**
 * Authenticates a `mq_…` Bearer token, enforces its per-key rate limit (600
 * requests per minute), verifies it belongs to `organizationId` and grants
 * every scope in `requiredScopes`, updates `lastUsedAt`, and runs `effect`
 * scoped to that Organization. Never provides `CurrentUser`, so session-only
 * sensitive actions cannot compile under an API key.
 */
export const asApiKeyOf =
  <R2 = never>(
    organizationId: OrganizationId,
    requiredScopes: readonly [RequiredApiKeyScope, ...RequiredApiKeyScope[]],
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

      yield* consumeRateLimit(
        `api-key:${key.id}`,
        API_KEY_RATE_LIMIT_RULE,
        onRateLimit
      );

      if (key.organizationId !== organizationId) {
        return yield* new OrganizationNotFound();
      }

      yield* verifyRequiredApiKeyScopes(key.scopes, requiredScopes);

      const now = yield* DateTime.now;
      yield* apiKeys.touchLastUsed(key.id, now);

      return yield* effect.pipe(
        Effect.provideService(CurrentOrganization, {
          billingReadOnly: key.billingReadOnly,
          id: organizationId,
          suspended: key.suspended,
        }),
        Effect.provideService(CurrentMembership, {
          actor: "api",
          role: "member",
        })
      );
    });
