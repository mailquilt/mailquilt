import { Schema } from "effect";

/** No Segment with this ID exists in the Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SegmentNotFound extends Schema.TaggedError<SegmentNotFound>()(
  "SegmentNotFound",
  {}
) {}
