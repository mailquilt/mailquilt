import { Schema } from "effect";

/** Only an active Automation can be paused. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AutomationNotActive extends Schema.TaggedError<AutomationNotActive>()(
  "AutomationNotActive",
  {}
) {}
