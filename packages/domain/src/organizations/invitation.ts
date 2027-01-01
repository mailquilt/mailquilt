import { Schema } from "effect";

import {
  BETTER_AUTH_EMAIL_PATTERN,
  BROWSER_EMAIL_INPUT_PATTERN,
  MAX_EMAIL_LENGTH,
} from "../account/account.ts";
import { InvitationIdSchema, OrganizationIdSchema } from "../ids.ts";
import { OrganizationName, RoleSchema } from "./organization.ts";

/** How many days an Organization invitation stays valid before expiring. */
export const INVITATION_LIFETIME_DAYS = 7;

/**
 * How many Organization invitation emails (create or resend) one signed-in
 * user may trigger through the System Mailer in a fixed window.
 */
export const INVITATION_SEND_LIMIT = { max: 10, minutes: 10 } as const;

/**
 * How many public invitation token previews one client IP may request in a
 * fixed window (matches sibling public token routes).
 */
export const INVITATION_PREVIEW_LIMIT = { max: 30, minutes: 1 } as const;

/**
 * How many new-account invitation acceptances one client IP may attempt in a
 * fixed window (matches email/password sign-in).
 */
export const INVITATION_SIGN_UP_LIMIT = { max: 5, minutes: 1 } as const;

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

/** Public summary of a pending invitation, returned from its signed token without exposing personal data. */
export class InvitationPreview extends Schema.Class<InvitationPreview>(
  "InvitationPreview"
)({
  organizationName: OrganizationName,
  role: RoleSchema,
  expiresAt: Schema.DateTimeUtc,
}) {}

/** A pending, unexpired Organization invitation addressed to the signed-in user's verified email. */
export class PendingInvitation extends Schema.Class<PendingInvitation>(
  "PendingInvitation"
)({
  id: InvitationIdSchema,
  organizationId: OrganizationIdSchema,
  organizationName: OrganizationName,
  role: RoleSchema,
  expiresAt: Schema.DateTimeUtc,
  createdAt: Schema.DateTimeUtc,
}) {}
