import { Schema } from "effect";

/** The Suppression doesn't exist in this Organization. */
export class SuppressionNotFound extends Schema.TaggedError<SuppressionNotFound>()(
  "SuppressionNotFound",
  {}
) {}

/**
 * The Suppression came from a bounce, complaint, deleted unsubscribed or
 * opted-out Contact, or a GDPR-erased keyed-hash record, not a removable
 * manual entry, so it can't be removed.
 */
export class SuppressionNotRemovable extends Schema.TaggedError<SuppressionNotRemovable>()(
  "SuppressionNotRemovable",
  {}
) {}
