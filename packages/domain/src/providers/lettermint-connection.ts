import { Schema } from "effect";

import {
  AccessKeyPart,
  providerConnectionFields,
} from "./provider-connection.ts";

const MAX_ROUTE_ID_LENGTH = 64;

const LETTERMINT_ROUTE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/iu;

/** Lettermint route category: `"transactional"`, `"broadcast"`, or `"sandbox"`. */
export const LettermintRouteTypeSchema = Schema.Literals([
  "transactional",
  "broadcast",
  "sandbox",
]);

export type LettermintRouteType = typeof LettermintRouteTypeSchema.Type;

/**
 * A Lettermint route slug (such as `default`, `transactional`, `broadcast`, or
 * `sandbox`). Spaces around it are trimmed.
 */
export const LettermintRouteId = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter the Lettermint route slug." }),
  Schema.isMaxLength(MAX_ROUTE_ID_LENGTH, {
    message: `Use at most ${MAX_ROUTE_ID_LENGTH} characters.`,
  }),
  Schema.isPattern(LETTERMINT_ROUTE_PATTERN, {
    message:
      "Use letters, numbers, hyphens, and underscores, starting with a letter or number.",
  })
);

/**
 * Minimal send target for a Lettermint project: its Transactional route slug
 * plus optional isolated Broadcast (marketing) and Sandbox/test route slugs.
 * Holds no credentials or webhook metadata.
 */
export const LettermintTarget = Schema.Struct({
  broadcastRoute: Schema.NullOr(LettermintRouteId),
  sandboxRoute: Schema.NullOr(LettermintRouteId),
  transactionalRoute: LettermintRouteId,
});

/** Request input for a Lettermint send target; optional routes default to `null`. */
export const LettermintTargetInput = Schema.Struct({
  broadcastRoute: Schema.optionalKey(Schema.NullOr(LettermintRouteId)),
  sandboxRoute: Schema.optionalKey(Schema.NullOr(LettermintRouteId)),
  transactionalRoute: LettermintRouteId,
});

/** Normalizes a `LettermintTargetInput` into a `LettermintTarget` with explicit `null` optional routes. */
export const normalizeLettermintTarget = (
  target: typeof LettermintTargetInput.Type
) =>
  ({
    broadcastRoute: target.broadcastRoute ?? null,
    sandboxRoute: target.sandboxRoute ?? null,
    transactionalRoute: target.transactionalRoute,
  }) satisfies typeof LettermintTarget.Type;

/** Which Lettermint project routes a Provider Connection sends through. Holds no credentials. */
export const LettermintAccount = Schema.Struct({
  ...LettermintTarget.fields,
  webhookConfigured: Schema.Boolean,
});

/**
 * The Lettermint Project API token (`x-lettermint-token`) entered when
 * creating or updating a Lettermint Provider Connection. Write-only and held
 * as `Redacted` so it never reaches logs or API responses.
 */
export const LettermintCredentials = Schema.Struct({
  apiToken: AccessKeyPart("Enter the Lettermint API token."),
});

/**
 * Credentials sealed in Postgres for a Lettermint Provider Connection: the
 * Project API token plus the optional HMAC-SHA256 webhook signing secret used
 * to verify `X-Lettermint-Signature` headers.
 */
export const StoredLettermintCredentials = Schema.Struct({
  apiToken: AccessKeyPart("Enter the Lettermint API token."),
  webhookSecret: Schema.optionalKey(
    AccessKeyPart("Enter the Lettermint webhook signing secret.")
  ),
});

/** Input for saving or rotating a Lettermint webhook signing secret. */
export const LettermintWebhookSecretInput = Schema.Struct({
  webhookSecret: AccessKeyPart("Enter the Lettermint webhook signing secret."),
});

/**
 * One Organization's Lettermint EU-sovereign connection, as the API shows it:
 * its Transactional, optional Broadcast, and optional Sandbox route slugs plus
 * whether signed bounce/complaint webhooks are configured, never its API token
 * or webhook signing secret.
 */
export class LettermintConnection extends Schema.Class<LettermintConnection>(
  "LettermintConnection"
)({
  ...providerConnectionFields,
  provider: Schema.Literal("lettermint"),
  lettermint: LettermintAccount,
}) {}

/**
 * Where a Lettermint Provider Connection's webhooks post bounces and spam
 * complaints. The URL carries a signed token naming the connection (ADR 0019).
 */
export class LettermintNotificationsUrl extends Schema.Class<LettermintNotificationsUrl>(
  "LettermintNotificationsUrl"
)({
  url: Schema.String,
}) {}
