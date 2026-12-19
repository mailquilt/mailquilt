import { Schema } from "effect";

/**
 * The Suppression came from a bounce, complaint, or a deleted unsubscribed
 * or opted-out Contact, not a member, so it can't be removed: only one added
 * by hand (`manual`) can.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SuppressionNotRemovable extends Schema.TaggedError<SuppressionNotRemovable>()(
  "SuppressionNotRemovable",
  {}
) {}
