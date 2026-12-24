import { Schema } from "effect";

import { ApiKey } from "./api-key.ts";

/**
 * Returned once when an API key is created. `token` is the full `mq_…` secret
 * and is never stored or returned again.
 */
export class CreatedApiKey extends Schema.Class<CreatedApiKey>("CreatedApiKey")(
  {
    apiKey: ApiKey,
    token: Schema.NonEmptyString,
  }
) {}
