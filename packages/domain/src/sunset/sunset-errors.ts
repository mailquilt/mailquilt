import { Schema } from "effect";

import { Count } from "../shared/count.ts";

/**
 * Enabling a Sunset Policy whose live dry-run matches strictly more than 50%
 * of subscribed Contacts requires explicit confirmation (`confirmBlastRadius: true`).
 */
export class SunsetBlastRadiusConfirmationRequired extends Schema.TaggedError<SunsetBlastRadiusConfirmationRequired>()(
  "SunsetBlastRadiusConfirmationRequired",
  {
    matchingCount: Count,
    percentage: Schema.Finite,
    subscribedTotal: Count,
  }
) {}

/**
 * Enabling a Sunset Policy with `action: "tag_only"` requires a valid `tagId`
 * belonging to the same Organization.
 */
export class SunsetTagRequired extends Schema.TaggedError<SunsetTagRequired>()(
  "SunsetTagRequired",
  {}
) {}
