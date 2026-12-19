import { Schema } from "effect";

import { AddressFlagSchema } from "./address-checks.ts";

/**
 * The Contact email address was rejected by the Organization's built-in
 * address check policy (missing MX, throwaway domain, or role address).
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AddressBlocked extends Schema.TaggedError<AddressBlocked>()(
  "AddressBlocked",
  {
    detail: Schema.String,
    reason: AddressFlagSchema,
  }
) {}
