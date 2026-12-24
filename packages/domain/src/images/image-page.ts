import { Schema } from "effect";

import { ImageIdSchema } from "../ids.ts";
import { Image } from "./image.ts";

/** One page of an Organization's uploaded images, newest first (ADR 0008). */
export class ImagePage extends Schema.Class<ImagePage>("ImagePage")({
  items: Schema.Array(Image),
  next: Schema.NullOr(ImageIdSchema),
  previous: Schema.NullOr(ImageIdSchema),
  start: Schema.Int,
  total: Schema.Int,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}
