import { Schema } from "effect";

/** No published Automation version with this ID exists for the Automation. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AutomationVersionNotFound extends Schema.TaggedError<AutomationVersionNotFound>()(
  "AutomationVersionNotFound",
  {}
) {}
