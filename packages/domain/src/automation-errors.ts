import { Schema } from "effect";

/** An archived Automation cannot be edited, published, paused, or resumed. */
export class AutomationArchived extends Schema.TaggedError<AutomationArchived>()(
  "AutomationArchived",
  {}
) {}

/** The Automation's Step graph violates acyclic DAG or Step rules (ADR 0026). */
export class AutomationInvalidDefinition extends Schema.TaggedError<AutomationInvalidDefinition>()(
  "AutomationInvalidDefinition",
  {
    message: Schema.String,
  }
) {}

/** Only an active Automation can be paused. */
export class AutomationNotActive extends Schema.TaggedError<AutomationNotActive>()(
  "AutomationNotActive",
  {}
) {}

/** Only a draft Automation that has never been published can be deleted. */
export class AutomationNotDraft extends Schema.TaggedError<AutomationNotDraft>()(
  "AutomationNotDraft",
  {}
) {}

/** No Automation with this ID exists in the Organization. */
export class AutomationNotFound extends Schema.TaggedError<AutomationNotFound>()(
  "AutomationNotFound",
  {}
) {}

/** Only a paused Automation can be resumed. */
export class AutomationNotPaused extends Schema.TaggedError<AutomationNotPaused>()(
  "AutomationNotPaused",
  {}
) {}

/** The Automation cannot be published in its current state (for example, it has no Steps). */
export class AutomationNotPublishable extends Schema.TaggedError<AutomationNotPublishable>()(
  "AutomationNotPublishable",
  {
    message: Schema.String,
  }
) {}

/** No Automation Run with this ID exists for the Automation. */
export class AutomationRunNotFound extends Schema.TaggedError<AutomationRunNotFound>()(
  "AutomationRunNotFound",
  {}
) {}

/** No published Automation version with this ID exists for the Automation. */
export class AutomationVersionNotFound extends Schema.TaggedError<AutomationVersionNotFound>()(
  "AutomationVersionNotFound",
  {}
) {}
