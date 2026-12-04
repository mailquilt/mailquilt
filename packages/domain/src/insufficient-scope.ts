import { Schema } from "effect";

import { ApiKeyScopeSchema } from "./api-key.ts";

/** The API key does not grant the scope required by this endpoint. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InsufficientScope extends Schema.TaggedError<InsufficientScope>()(
  "InsufficientScope",
  {
    required: ApiKeyScopeSchema,
  }
) {}
