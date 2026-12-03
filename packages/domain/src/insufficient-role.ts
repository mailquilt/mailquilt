import { Schema } from "effect";

import { RoleSchema } from "./organization.ts";

/** The signed-in member's role in the Organization is too low for this action. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InsufficientRole extends Schema.TaggedError<InsufficientRole>()(
  "InsufficientRole",
  {
    required: RoleSchema,
  }
) {}
