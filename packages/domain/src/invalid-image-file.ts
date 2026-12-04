import { Schema } from "effect";

/** The uploaded image is empty, exceeds the size limit, or is not a supported PNG, JPEG, GIF, or WebP image. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidImageFile extends Schema.TaggedError<InvalidImageFile>()(
  "InvalidImageFile",
  {
    detail: Schema.String,
  }
) {}
