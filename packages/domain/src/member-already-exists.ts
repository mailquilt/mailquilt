import { Schema } from "effect";

/** That person is already a member of the Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class MemberAlreadyExists extends Schema.TaggedError<MemberAlreadyExists>()(
  "MemberAlreadyExists",
  {}
) {}
