import { Schema } from "effect";

/** A pending invitation already exists for that email address in this Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvitationAlreadyExists extends Schema.TaggedError<InvitationAlreadyExists>()(
  "InvitationAlreadyExists",
  {}
) {}
