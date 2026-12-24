import { Schema } from "effect";

import { TransactionalMessageIdSchema } from "../ids.ts";
import { TransactionalMessageStatusSchema } from "./transactional-message.ts";

/**
 * Immediate `202 Accepted` response returned once a Transactional Message has
 * passed synchronous validation and been persisted and enqueued (ADR 0025).
 */
export class TransactionalMessageAccepted extends Schema.Class<TransactionalMessageAccepted>(
  "TransactionalMessageAccepted"
)({
  id: TransactionalMessageIdSchema,
  status: TransactionalMessageStatusSchema,
}) {}
