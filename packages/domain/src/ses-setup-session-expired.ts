import { Schema } from "effect";

/** The guided SES setup session expired or was already used to save a connection. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SesSetupSessionExpired extends Schema.TaggedError<SesSetupSessionExpired>()(
  "SesSetupSessionExpired",
  {}
) {}
