import { Schema } from "effect";

/**
 * This sensitive action requires a fresh sign-in within the last 10 minutes
 * (password or second factor).
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class RecentSignInRequired extends Schema.TaggedError<RecentSignInRequired>()(
  "RecentSignInRequired",
  {}
) {}
