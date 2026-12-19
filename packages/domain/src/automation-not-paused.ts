import { Schema } from "effect";

/** Only a paused Automation can be resumed. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AutomationNotPaused extends Schema.TaggedError<AutomationNotPaused>()(
  "AutomationNotPaused",
  {}
) {}
