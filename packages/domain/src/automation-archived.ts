import { Schema } from "effect";

/** An archived Automation cannot be edited, published, paused, or resumed. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AutomationArchived extends Schema.TaggedError<AutomationArchived>()(
  "AutomationArchived",
  {}
) {}
