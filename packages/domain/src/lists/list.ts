import { Effect, Schema } from "effect";

import { ListIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { ConfirmationEmail } from "./confirmation-email.ts";

const MAX_NAME_LENGTH = 100;

/** Maximum length for a List's recipient-facing public Topic description on `/preferences`. */
export const MAX_PUBLIC_TOPIC_DESCRIPTION_LENGTH = 300;

/** What a List is called. Spaces around it are trimmed. */
export const ListName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a name for the list." }),
  Schema.isMaxLength(MAX_NAME_LENGTH, {
    message: `Use at most ${MAX_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Optional recipient-facing description shown under a public Topic on `/preferences`. */
export const PublicTopicDescription = Schema.Trim.check(
  Schema.isNonEmpty({
    message: "Enter a topic description or leave it blank.",
  }),
  Schema.isMaxLength(MAX_PUBLIC_TOPIC_DESCRIPTION_LENGTH, {
    message: `Use at most ${MAX_PUBLIC_TOPIC_DESCRIPTION_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * A named group of Contacts, representing what they agreed to receive, with
 * its double opt-in settings, public Topic preference-center visibility, its
 * published signup form URL when enabled, and how many of its Subscriptions
 * have each status.
 */
export class List extends Schema.Class<List>("List")({
  id: ListIdSchema,
  name: ListName,
  doubleOptIn: Schema.Boolean,
  confirmationEmail: ConfirmationEmail,
  publicTopicEnabled: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  publicTopicDescription: Schema.NullOr(PublicTopicDescription).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  signupFormUrl: Schema.NullOr(Schema.String),
  lastImportedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastSentAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  subscriptions: Schema.Struct({
    subscribed: Count,
    pending: Count,
    unsubscribed: Count,
  }),
}) {}
