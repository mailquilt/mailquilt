import { Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";
import {
  AccessKeyPart,
  providerConnectionFields,
  providerSuppressionSyncResponseField,
} from "./provider-connection.ts";

const MAX_STREAM_ID_LENGTH = 64;

const MAX_STREAM_NAME_LENGTH = 100;

/** How many Postmark webhook setup requests a user may run in one window across Organizations. */
export const POSTMARK_WEBHOOK_SETUP_LIMIT = { max: 10, minutes: 10 } as const;

/** How many Postmark Broadcast stream creation requests a user may run in one window across Organizations. */
export const POSTMARK_STREAM_CREATE_LIMIT = { max: 10, minutes: 10 } as const;

/** Postmark Message Stream kind: `"broadcast"` for bulk Campaigns or `"transactional"` for 1:1 messages. */
export const PostmarkStreamTypeSchema = Schema.Literals([
  "broadcast",
  "transactional",
]);

export type PostmarkStreamType = typeof PostmarkStreamTypeSchema.Type;

/** How a Postmark Message Stream handles unsubscribes (`Postmark`, `Custom`, or `None`). */
export const PostmarkUnsubscribeHandlingSchema = Schema.Literals([
  "postmark",
  "custom",
  "none",
]);

export type PostmarkUnsubscribeHandling =
  typeof PostmarkUnsubscribeHandlingSchema.Type;

/** A Postmark Message Stream ID (such as `outbound` or `broadcast`). Spaces around it are trimmed. */
export const PostmarkMessageStreamId = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter the Postmark Message Stream ID." }),
  Schema.isMaxLength(MAX_STREAM_ID_LENGTH, {
    message: `Use at most ${MAX_STREAM_ID_LENGTH} characters.`,
  }),
  Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,63}$/iu, {
    message:
      "Use letters, numbers, hyphens, and underscores, starting with a letter or number.",
  })
);

/** Display name for a new Postmark Broadcast stream (for example, `Broadcasts`). */
export const PostmarkStreamName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a name for the stream." }),
  Schema.isMaxLength(MAX_STREAM_NAME_LENGTH, {
    message: `Use at most ${MAX_STREAM_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Minimal send target for a Postmark Message Stream. Holds no credentials or webhook metadata. */
export const PostmarkTarget = Schema.Struct({
  messageStream: PostmarkMessageStreamId,
  streamType: PostmarkStreamTypeSchema,
});

/** Which Postmark Message Stream a Postmark Provider Connection sends through. Holds no credentials. */
export const PostmarkAccount = Schema.Struct({
  ...PostmarkTarget.fields,
  webhookConfigured: Schema.Boolean,
});

/**
 * The Postmark Server API token entered when creating or updating a Postmark Provider Connection.
 * Write-only and held as `Redacted` so it never reaches logs or API responses.
 */
export const PostmarkCredentials = Schema.Struct({
  serverToken: AccessKeyPart("Enter the Postmark Server API token."),
});

/**
 * Credentials sealed in Postgres for a Postmark Provider Connection: the Server
 * API token plus the optional webhook secret header value used to authenticate
 * inbound Postmark webhooks via `X-Mailquilt-Webhook-Secret`.
 */
export const StoredPostmarkCredentials = Schema.Struct({
  serverToken: AccessKeyPart("Enter the Postmark Server API token."),
  webhookSecret: Schema.optionalKey(
    AccessKeyPart("Enter the Postmark webhook secret.")
  ),
});

/** Input for saving a Postmark webhook secret manually. */
export const PostmarkWebhookSecretInput = Schema.Struct({
  webhookSecret: AccessKeyPart("Enter the Postmark webhook secret."),
});

/** Result of attempting to automatically configure Postmark bounce, spam complaint, and subscription change webhooks. */
export const PostmarkWebhookSetupResult = Schema.Struct({
  eventsConfigured: Schema.Array(Schema.String),
  reason: Schema.NullOr(Schema.String),
  webhookConfigured: Schema.Boolean,
});

/** A newly created Postmark Broadcast Message Stream returned by `POST /message-streams`. */
export const PostmarkCreatedStream = Schema.Struct({
  id: PostmarkMessageStreamId,
  name: Schema.String,
  streamType: Schema.Literal("broadcast"),
  unsubscribeHandling: Schema.NullOr(PostmarkUnsubscribeHandlingSchema),
});

/**
 * One Organization's Postmark server stream, as the API shows it: its Message
 * Stream ID, stream type, and whether bounce/complaint webhooks are configured,
 * never its Server API token or webhook secret.
 */
export class PostmarkConnection extends Schema.Class<PostmarkConnection>(
  "PostmarkConnection"
)({
  ...providerConnectionFields,
  provider: Schema.Literal("postmark"),
  postmark: PostmarkAccount,
  suppressionSync: providerSuppressionSyncResponseField,
}) {}

/**
 * Where a Postmark Provider Connection's webhooks post bounces and spam
 * complaints. The URL carries a signed token naming the connection (ADR 0019).
 */
export class PostmarkNotificationsUrl extends Schema.Class<PostmarkNotificationsUrl>(
  "PostmarkNotificationsUrl"
)({
  url: Schema.String,
}) {}
