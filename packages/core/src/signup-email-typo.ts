import type { EmailTypoSuggestion } from "@repo/domain";
import { Data } from "effect";

/**
 * A public signup submission matched a common consumer domain typo before the
 * visitor confirmed they meant to keep the typed address.
 */
export class SignupEmailTypo extends Data.TaggedError("SignupEmailTypo")<{
  readonly suggestion: EmailTypoSuggestion;
}> {}
