import { Schema } from "effect";

import { ListInUseIncomingWebhookSchema } from "../lists/list-errors.ts";

/** The Organization already has a Tag with this name (compared case-insensitively). */
export class TagAlreadyExists extends Schema.TaggedError<TagAlreadyExists>()(
  "TagAlreadyExists",
  {}
) {}

/** The Tag cannot be deleted because one or more Incoming Webhook mappings or an active Sunset Policy reference it. */
export class TagInUse extends Schema.TaggedError<TagInUse>()("TagInUse", {
  incomingWebhooks: Schema.Array(ListInUseIncomingWebhookSchema),
  sunsetPolicy: Schema.optionalKey(Schema.Boolean),
}) {}

/** The Organization already has the maximum number of Tags (500). */
export class TagLimitReached extends Schema.TaggedError<TagLimitReached>()(
  "TagLimitReached",
  {}
) {}

/** No Tag with this ID exists in the Organization. */
export class TagNotFound extends Schema.TaggedError<TagNotFound>()(
  "TagNotFound",
  {}
) {}
