import { Schema } from "effect";

/** Object storage is not configured or could not be reached. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class StorageUnavailable extends Schema.TaggedError<StorageUnavailable>()(
  "StorageUnavailable",
  {
    detail: Schema.String,
  }
) {}
