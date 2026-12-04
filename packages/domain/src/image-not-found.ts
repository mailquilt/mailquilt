import { Schema } from "effect";

import { ImageIdSchema } from "./ids.ts";

/** No uploaded image with this ID exists in the Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ImageNotFound extends Schema.TaggedError<ImageNotFound>()(
  "ImageNotFound",
  {
    id: ImageIdSchema,
  }
) {}
