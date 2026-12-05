import { Schema } from "effect";

import {
  BETTER_AUTH_EMAIL_PATTERN,
  BROWSER_EMAIL_INPUT_PATTERN,
  MAX_EMAIL_LENGTH,
} from "./account.ts";
import { InvitationIdSchema } from "./ids.ts";
import { RoleSchema } from "./organization.ts";

/** How many days an Organization invitation stays valid before expiring. */
export const INVITATION_LIFETIME_DAYS = 7;

/**
 * The email address of a person invited to an Organization. Trimmed and checked
 * against the same account email rules as sign-up, so an invited person can
 * always create an account and sign in.
 */
export const InvitationEmail = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an email address." }),
  Schema.isMaxLength(MAX_EMAIL_LENGTH, {
    message: `Use at most ${MAX_EMAIL_LENGTH} characters.`,
  }),
  Schema.makeFilter(
    (email) =>
      BROWSER_EMAIL_INPUT_PATTERN.test(email) &&
      BETTER_AUTH_EMAIL_PATTERN.test(email),
    { message: "Enter an email address like name@example.com." }
  )
);

/** A pending invitation to join an Organization. */
export class Invitation extends Schema.Class<Invitation>("Invitation")({
  id: InvitationIdSchema,
  email: InvitationEmail,
  role: RoleSchema,
  expiresAt: Schema.DateTimeUtc,
  createdAt: Schema.DateTimeUtc,
}) {}
