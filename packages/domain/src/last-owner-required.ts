import { Schema } from "effect";

/** An Organization must always keep at least one owner. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class LastOwnerRequired extends Schema.TaggedError<LastOwnerRequired>()(
  "LastOwnerRequired",
  {}
) {}
