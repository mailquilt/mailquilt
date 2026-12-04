import { Schema } from "effect";

/**
 * The Organization has been suspended by an instance admin and cannot send
 * email until unsuspended.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class OrganizationSuspended extends Schema.TaggedError<OrganizationSuspended>()(
  "OrganizationSuspended",
  {}
) {}
