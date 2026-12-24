import { Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";

/**
 * The shortest password a new account may have. Better Auth enforces it on
 * the server, and the sign-up form checks it before sending.
 */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * The longest password Better Auth accepts, at sign-up and at every
 * sign-in, so no account, the instance admin's included, can be made with a
 * password that can't sign in.
 */
export const MAX_PASSWORD_LENGTH = 128;

/**
 * The longest email address accepted across accounts, invitations, and
 * Contacts (RFC 5321 path limit). Capping here prevents Postgres B-tree
 * index-row 500s on oversized addresses.
 */
export const MAX_EMAIL_LENGTH = 254;

/**
 * The error code sign-up answers with when it isn't open: before first-run
 * setup, or while the install is invite-only. The dashboard reads it.
 */
export const SIGN_UP_CLOSED = "SIGN_UP_CLOSED";

/**
 * The error code sign-up and password reset answer with when a chosen password
 * appears in the Have I Been Pwned breach corpus.
 */
export const PASSWORD_COMPROMISED = "PASSWORD_COMPROMISED";

/**
 * How recently (in minutes) a person must have signed in to perform a
 * sensitive action such as changing a Provider Connection, inviting a member,
 * changing a role, turning off two-factor sign-in, or deleting an Organization.
 */
export const RECENT_SIGN_IN_WINDOW_MINUTES = 10;

/**
 * The error code Better Auth endpoints (such as turning off two-factor
 * sign-in) answer with when the session is older than the recent sign-in
 * window.
 */
export const RECENT_SIGN_IN_REQUIRED = "RECENT_SIGN_IN_REQUIRED";

/**
 * The error code sign-up and sign-in answer with on hosted installs when the
 * Cloudflare Turnstile challenge is missing or fails verification.
 */
export const CAPTCHA_FAILED = "CAPTCHA_FAILED";

/** The pattern browsers check an `<input type="email">` against. */
export const BROWSER_EMAIL_INPUT_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/u;

// WARNING: Zod 4.6's `z.email()` pattern, which Better Auth checks at every sign-up and sign-in. An address it refuses, such as admin@localhost, can never sign in; packages/api/test/auth.test.ts fails if an upgrade moves its rule.
export const BETTER_AUTH_EMAIL_PATTERN =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/u;

/**
 * The address someone signs up and signs in with. It must pass both the
 * browser's check and Better Auth's, so first-run setup can't make an
 * instance admin who can never sign in.
 */
export const EmailAddress = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter your email address." }),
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

/**
 * The longest display name accepted on an account (`PersonName`).
 * Better Auth sign-up and OAuth user creation enforce this cap so every
 * stored `users` row decodes cleanly as a `Member`.
 */
export const MAX_PERSON_NAME_LENGTH = 100;

/** What a person calls themselves on their account. Spaces around it are trimmed. */
export const PersonName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter your name." }),
  Schema.isMaxLength(MAX_PERSON_NAME_LENGTH, {
    message: `Use at most ${MAX_PERSON_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** The password someone signs in with. */
export const Password = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter your password." })
);

/** Supported social sign-in providers linked to user accounts. */
export const SocialAuthProviderSchema = Schema.Literals(["google", "github"]);

/** A password for a new account. */
export const NewPassword = Schema.String.check(
  Schema.isMinLength(MIN_PASSWORD_LENGTH, {
    message: `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`,
  }),
  Schema.isMaxLength(MAX_PASSWORD_LENGTH, {
    message: `Use a password of at most ${MAX_PASSWORD_LENGTH} characters.`,
  })
);
