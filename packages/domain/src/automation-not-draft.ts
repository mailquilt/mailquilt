import { Schema } from "effect";

/** Only a draft Automation that has never been published can be deleted. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AutomationNotDraft extends Schema.TaggedError<AutomationNotDraft>()(
  "AutomationNotDraft",
  {}
) {}
