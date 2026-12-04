import { Schema } from "effect";

/** Another List already uses this signup page slug. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SignupFormSlugTaken extends Schema.TaggedError<SignupFormSlugTaken>()(
  "SignupFormSlugTaken",
  {}
) {}
