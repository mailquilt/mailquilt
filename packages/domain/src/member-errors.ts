import { Schema } from "effect";

/** A pending invitation already exists for that email address in this Organization. */
export class InvitationAlreadyExists extends Schema.TaggedError<InvitationAlreadyExists>()(
  "InvitationAlreadyExists",
  {}
) {}

/** The signed-in account's email address doesn't match the invitation's recipient. */
export class InvitationEmailMismatch extends Schema.TaggedError<InvitationEmailMismatch>()(
  "InvitationEmailMismatch",
  {}
) {}

/** The invitation doesn't exist, expired, was already accepted, or was revoked. */
export class InvitationNotFound extends Schema.TaggedError<InvitationNotFound>()(
  "InvitationNotFound",
  {}
) {}

/** An Organization must always keep at least one owner. */
export class LastOwnerRequired extends Schema.TaggedError<LastOwnerRequired>()(
  "LastOwnerRequired",
  {}
) {}

/** That person is already a member of the Organization. */
export class MemberAlreadyExists extends Schema.TaggedError<MemberAlreadyExists>()(
  "MemberAlreadyExists",
  {}
) {}

/** The Member doesn't exist in this Organization. */
export class MemberNotFound extends Schema.TaggedError<MemberNotFound>()(
  "MemberNotFound",
  {}
) {}
