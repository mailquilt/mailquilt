import { Schema } from "effect";

/** The password submitted for step-up re-authentication did not match the account's password. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidPassword extends Schema.TaggedError<InvalidPassword>()(
  "InvalidPassword",
  {}
) {}
