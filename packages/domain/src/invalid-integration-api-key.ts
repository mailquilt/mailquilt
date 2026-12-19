import { Schema } from "effect";

/** The third-party verification vendor rejected the supplied API key. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidIntegrationApiKey extends Schema.TaggedError<InvalidIntegrationApiKey>()(
  "InvalidIntegrationApiKey",
  {
    detail: Schema.String,
  }
) {}
