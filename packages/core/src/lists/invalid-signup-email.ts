import { Data } from "effect";

/** The email address entered on a public signup form isn't valid. */
export class InvalidSignupEmail extends Data.TaggedError(
  "InvalidSignupEmail"
)<object> {}
