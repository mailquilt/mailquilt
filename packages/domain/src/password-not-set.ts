import { Schema } from "effect";

/** The signed-in account does not have a password set, so password step-up cannot be used. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class PasswordNotSet extends Schema.TaggedError<PasswordNotSet>()(
  "PasswordNotSet",
  {}
) {}
