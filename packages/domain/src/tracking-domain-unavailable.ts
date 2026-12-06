import { Schema } from "effect";

/**
 * The requested tracking domain is reserved by this install (`APP_URL` or
 * `PUBLIC_PAGES_URL`) or already assigned to another Organization.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class TrackingDomainUnavailable extends Schema.TaggedError<TrackingDomainUnavailable>()(
  "TrackingDomainUnavailable",
  {}
) {}
