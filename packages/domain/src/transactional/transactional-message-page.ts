import { Schema } from "effect";

import { TransactionalMessageIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { TransactionalMessage } from "./transactional-message.ts";

/**
 * One page of an Organization's Transactional Messages, newest first (ADR 0008,
 * ADR 0025). `total` counts every message the filters match, and `start` is
 * how many of them come before this page. `previous` and `next` are the
 * cursors for the pages either side, or null at either end.
 */
export class TransactionalMessagePage extends Schema.Class<TransactionalMessagePage>(
  "TransactionalMessagePage"
)({
  messages: Schema.Array(TransactionalMessage),
  next: Schema.NullOr(TransactionalMessageIdSchema),
  previous: Schema.NullOr(TransactionalMessageIdSchema),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}
