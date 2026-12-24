import { Schema } from "effect";

import { AddressFlagSchema } from "./address-checks.ts";

/**
 * The Contact email address was rejected by the Organization's built-in
 * address check policy (missing MX, throwaway domain, or role address).
 */
export class AddressBlocked extends Schema.TaggedError<AddressBlocked>()(
  "AddressBlocked",
  {
    detail: Schema.String,
    reason: AddressFlagSchema,
  }
) {}

/** The third-party address verification vendor could not be reached or failed unexpectedly. */
export class AddressVerificationUnavailable extends Schema.TaggedError<AddressVerificationUnavailable>()(
  "AddressVerificationUnavailable",
  {
    detail: Schema.String,
  }
) {}

/** No matching Integration is configured for this Organization. */
export class IntegrationNotFound extends Schema.TaggedError<IntegrationNotFound>()(
  "IntegrationNotFound",
  {}
) {}

/** The third-party verification vendor rejected the supplied API key. */
export class InvalidIntegrationApiKey extends Schema.TaggedError<InvalidIntegrationApiKey>()(
  "InvalidIntegrationApiKey",
  {
    detail: Schema.String,
  }
) {}
