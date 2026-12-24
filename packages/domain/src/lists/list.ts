import { Schema } from "effect";

import { ListIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { ConfirmationEmail } from "./confirmation-email.ts";

const MAX_NAME_LENGTH = 100;

/** What a List is called. Spaces around it are trimmed. */
export const ListName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a name for the list." }),
  Schema.isMaxLength(MAX_NAME_LENGTH, {
    message: `Use at most ${MAX_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * A named group of Contacts, representing what they agreed to receive, with
 * its double opt-in settings, its published signup form URL when enabled, and
 * how many of its Subscriptions have each status.
 */
export class List extends Schema.Class<List>("List")({
  id: ListIdSchema,
  name: ListName,
  doubleOptIn: Schema.Boolean,
  confirmationEmail: ConfirmationEmail,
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
