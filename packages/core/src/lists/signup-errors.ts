import type { EmailTypoSuggestion } from "@repo/domain";
import { Data } from "effect";

/** The email address entered on a public signup form isn't valid. */
export class InvalidSignupEmail extends Data.TaggedError(
  "InvalidSignupEmail"
)<object> {}

/**
 * A public signup submission matched a common consumer domain typo before the
 * visitor confirmed they meant to keep the typed address.
 */
export class SignupEmailTypo extends Data.TaggedError("SignupEmailTypo")<{
  readonly suggestion: EmailTypoSuggestion;
}> {}

/** Specific validation failure on a submitted Signup Form v2 custom field. */
export type SignupFieldErrorKind =
  | "required"
  | "invalid_number"
  | "invalid_date"
  | "too_long";

/** One or more configured custom fields submitted on a public signup form failed validation. */
export class InvalidSignupFields extends Data.TaggedError(
  "InvalidSignupFields"
)<{
  readonly fieldErrors: Readonly<Record<string, SignupFieldErrorKind>>;
}> {}

/** No published signup page exists for this slug. */
export class SignupFormNotFound extends Data.TaggedError(
  "SignupFormNotFound"
)<object> {}
