import { Schema } from "effect";

/** Publishing a signup page requires a URL slug. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SignupFormSlugRequired extends Schema.TaggedError<SignupFormSlugRequired>()(
  "SignupFormSlugRequired",
  {}
) {}
