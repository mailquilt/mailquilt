import { Schema } from "effect";

/** The invitation doesn't exist, expired, was already accepted, or was revoked. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvitationNotFound extends Schema.TaggedError<InvitationNotFound>()(
  "InvitationNotFound",
  {}
) {}
