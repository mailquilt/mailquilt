import { Schema } from "effect";

/** The Automation cannot be published in its current state (for example, it has no Steps). */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AutomationNotPublishable extends Schema.TaggedError<AutomationNotPublishable>()(
  "AutomationNotPublishable",
  {
    message: Schema.String,
  }
) {}
