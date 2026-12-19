import { Schema } from "effect";

/** No Automation Run with this ID exists for the Automation. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AutomationRunNotFound extends Schema.TaggedError<AutomationRunNotFound>()(
  "AutomationRunNotFound",
  {}
) {}
