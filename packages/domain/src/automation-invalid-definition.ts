import { Schema } from "effect";

/** The Automation's Step graph violates acyclic DAG or Step rules (ADR 0026). */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AutomationInvalidDefinition extends Schema.TaggedError<AutomationInvalidDefinition>()(
  "AutomationInvalidDefinition",
  {
    message: Schema.String,
  }
) {}
