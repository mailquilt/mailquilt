import { Schema } from "effect";

import { ApiKeyIdSchema } from "../ids.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Prefix on every API key secret token so secret scanners can detect leaks. */
export const API_KEY_TOKEN_PREFIX = "mq_";

/** Number of characters kept from the start of a token as its non-secret display prefix (`mq_` + 8 chars). */
export const API_KEY_DISPLAY_PREFIX_LENGTH = 11;

/** Per-key rate limit on public API requests. */
export const API_KEY_RATE_LIMIT = {
  max: 600,
  minutes: 1,
} as const;

const MAX_API_KEY_NAME_LENGTH = 100;

/** All scopes an API key may be granted. */
export const API_KEY_SCOPES = [
  "contacts:read",
  "contacts:write",
  "lists:read",
  "lists:write",
  "segments:read",
  "segments:write",
  "tags:read",
  "tags:write",
  "events:read",
  "events:write",
  "campaigns:read",
  "campaigns:write",
  "templates:read",
  "templates:write",
  "suppressions:read",
  "suppressions:write",
  "transactional:send",
  "transactional:read",
  "automations:read",
  "automations:write",
  "webhooks:read",
  "webhooks:write",
] as const;

/** One permission scope on an Organization's API key. */
export const ApiKeyScopeSchema = Schema.Literals(API_KEY_SCOPES);

export type ApiKeyScope = typeof ApiKeyScopeSchema.Type;

/** A human-readable label for an API key, trimmed and non-empty. */
export const ApiKeyName = Schema.Trim.pipe(
  Schema.check(
    Schema.isNonEmpty({ message: "Give the API key a name." }),
    Schema.isMaxLength(MAX_API_KEY_NAME_LENGTH, {
      message: `An API key name is at most ${MAX_API_KEY_NAME_LENGTH} characters.`,
    }),
    noNulCharacters
  )
);

/** Non-empty, deduplicated list of scopes granted to an API key. */
export const ApiKeyScopes = Schema.NonEmptyArray(ApiKeyScopeSchema).check(
  Schema.makeFilter((scopes) => new Set(scopes).size === scopes.length, {
    message: "Each scope may only be listed once.",
  })
);

/**
 * One Organization API key (`key_…`) without its secret token. The full
 * `mq_…` token is returned only once at creation and stored only as a SHA-256
 * hash.
 */
export class ApiKey extends Schema.Class<ApiKey>("ApiKey")({
  createdAt: Schema.DateTimeUtc,
  id: ApiKeyIdSchema,
  lastUsedAt: Schema.NullOr(Schema.DateTimeUtc),
  name: ApiKeyName,
  prefix: Schema.NonEmptyString,
  revokedAt: Schema.NullOr(Schema.DateTimeUtc),
  scopes: ApiKeyScopes,
}) {}

/**
 * Returned once when an API key is created. `token` is the full `mq_…` secret
 * and is never stored or returned again.
 */
export class CreatedApiKey extends Schema.Class<CreatedApiKey>("CreatedApiKey")(
  {
    apiKey: ApiKey,
    token: Schema.NonEmptyString,
  }
) {}
