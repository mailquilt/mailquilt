import { Schema } from "effect";

/** Timestamp confirming the signed-in session's recent sign-in window was refreshed. */
export class StepUpConfirmed extends Schema.Class<StepUpConfirmed>(
  "StepUpConfirmed"
)({
  signedInAt: Schema.DateTimeUtc,
}) {}
