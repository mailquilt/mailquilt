import { Schema } from "effect";

/**
 * The chosen password appears in the Have I Been Pwned breach corpus.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class PasswordCompromised extends Schema.TaggedError<PasswordCompromised>()(
  "PasswordCompromised",
  {}
) {}
