import { Schema } from "effect";

/** The Billing Account isn't eligible for a one-time 7-day trial extension. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class TrialExtensionNotEligible extends Schema.TaggedError<TrialExtensionNotEligible>()(
  "TrialExtensionNotEligible",
  {
    detail: Schema.String,
  }
) {}
