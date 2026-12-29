import { Schema } from "effect";

/** No AI writing integration is configured or enabled for this Organization. */
export class AiWritingNotConfigured extends Schema.TaggedError<AiWritingNotConfigured>()(
  "AiWritingNotConfigured",
  {
    detail: Schema.String,
  }
) {}

/** The configured AI provider could not be reached, timed out, or returned an invalid response. */
export class AiWritingUnavailable extends Schema.TaggedError<AiWritingUnavailable>()(
  "AiWritingUnavailable",
  {
    detail: Schema.String,
  }
) {}

/** The configured AI provider base URL failed validation or was refused by the outbound guard. */
export class AiWritingUrlBlocked extends Schema.TaggedError<AiWritingUrlBlocked>()(
  "AiWritingUrlBlocked",
  {
    detail: Schema.String,
  }
) {}
