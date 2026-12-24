import { Schema } from "effect";

import { ImageIdSchema } from "../ids.ts";

/** No uploaded image with this ID exists in the Organization. */
export class ImageNotFound extends Schema.TaggedError<ImageNotFound>()(
  "ImageNotFound",
  {
    id: ImageIdSchema,
  }
) {}

/** The uploaded image is empty, exceeds the size limit, or is not a supported PNG, JPEG, GIF, or WebP image. */
export class InvalidImageFile extends Schema.TaggedError<InvalidImageFile>()(
  "InvalidImageFile",
  {
    detail: Schema.String,
  }
) {}

/** Object storage is not configured or could not be reached. */
export class StorageUnavailable extends Schema.TaggedError<StorageUnavailable>()(
  "StorageUnavailable",
  {
    detail: Schema.String,
  }
) {}
