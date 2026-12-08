import { Schema } from "effect";

/** No guided SES setup session with this ID exists in the Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SesSetupSessionNotFound extends Schema.TaggedError<SesSetupSessionNotFound>()(
  "SesSetupSessionNotFound",
  {}
) {}
