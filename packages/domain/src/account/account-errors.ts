import { Schema } from "effect";

/** An account already exists for the invited email address; the person should sign in to accept. */
export class AccountAlreadyExists extends Schema.TaggedError<AccountAlreadyExists>()(
  "AccountAlreadyExists",
  {}
) {}

/** The submission failed its Turnstile or honeypot verification check. */
export class CaptchaFailed extends Schema.TaggedError<CaptchaFailed>()(
  "CaptchaFailed",
  {}
) {}

/** The password submitted for step-up re-authentication did not match the account's password. */
export class InvalidPassword extends Schema.TaggedError<InvalidPassword>()(
  "InvalidPassword",
  {}
) {}

/**
 * The chosen password appears in the Have I Been Pwned breach corpus.
 */
export class PasswordCompromised extends Schema.TaggedError<PasswordCompromised>()(
  "PasswordCompromised",
  {}
) {}

/** The signed-in account does not have a password set, so password step-up cannot be used. */
export class PasswordNotSet extends Schema.TaggedError<PasswordNotSet>()(
  "PasswordNotSet",
  {}
) {}

/**
 * This sensitive action requires a fresh sign-in within the last 10 minutes
 * (password or second factor).
 */
export class RecentSignInRequired extends Schema.TaggedError<RecentSignInRequired>()(
  "RecentSignInRequired",
  {}
) {}

/** The request has no valid session. */
export class SignInRequired extends Schema.TaggedError<SignInRequired>()(
  "SignInRequired",
  {}
) {}

/** Password-only step-up is refused when two-factor authentication is enabled on the account. */
export class TwoFactorSignInRequired extends Schema.TaggedError<TwoFactorSignInRequired>()(
  "TwoFactorSignInRequired",
  {}
) {}
