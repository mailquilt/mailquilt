import { Schema } from "effect";

import {
  BROWSER_EMAIL_INPUT_PATTERN,
  MAX_EMAIL_LENGTH,
} from "../account/account.ts";
import {
  AddressFlagSchema,
  AddressVerificationStatusSchema,
} from "../address-checks/address-checks.ts";
import { ContactIdSchema } from "../ids.ts";
import { Subscription } from "../lists/subscription.ts";
import { ContactTag } from "../tags/contact-tag.ts";
import { ContactEngagement } from "./contact-engagement.ts";
import { ContactFieldsSchema } from "./contact-field.ts";
import { ContactSuppression } from "./contact-suppression.ts";

export const ContactEmail = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an email address." }),
  Schema.isMaxLength(MAX_EMAIL_LENGTH, {
    message: `Use at most ${MAX_EMAIL_LENGTH} characters.`,
  }),
  Schema.isPattern(BROWSER_EMAIL_INPUT_PATTERN, {
    message: "Enter an email address like name@example.com.",
  })
);

/**
 * One person in an Organization, identified by their email address, with
 * their Subscriptions, oldest first, their Tags, alphabetical, their Opt-out
 * and Suppression state, their address hygiene flags, their engagement
 * summary, and their custom field values.
 */
export class Contact extends Schema.Class<Contact>("Contact")({
  addressFlags: Schema.Array(AddressFlagSchema),
  addressVerificationStatus: Schema.NullOr(AddressVerificationStatusSchema),
  addressVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  email: ContactEmail,
  engagement: ContactEngagement,
  fields: ContactFieldsSchema,
  id: ContactIdSchema,
  optedOutAt: Schema.NullOr(Schema.DateTimeUtc),
  subscriptions: Schema.Array(Subscription),
  suppression: Schema.NullOr(ContactSuppression),
  tags: Schema.Array(ContactTag),
}) {}
