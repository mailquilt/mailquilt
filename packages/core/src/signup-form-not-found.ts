import { Data } from "effect";

/** No published signup page exists for this slug. */
export class SignupFormNotFound extends Data.TaggedError(
  "SignupFormNotFound"
)<object> {}
