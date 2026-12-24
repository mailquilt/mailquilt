import { Schema } from "effect";

/** The Suppression doesn't exist in this Organization. */
export class SuppressionNotFound extends Schema.TaggedError<SuppressionNotFound>()(
  "SuppressionNotFound",
  {}
) {}

/**
 * The Suppression came from a bounce, complaint, or a deleted unsubscribed
 * or opted-out Contact, not a member, so it can't be removed: only one added
 * by hand (`manual`) can.
 */
export class SuppressionNotRemovable extends Schema.TaggedError<SuppressionNotRemovable>()(
  "SuppressionNotRemovable",
  {}
) {}
