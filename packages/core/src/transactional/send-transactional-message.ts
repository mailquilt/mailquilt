import {
  OrganizationIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { Schema } from "effect";

/**
 * Deliver one queued Transactional Message (`trx_…`) on the dedicated
 * high-priority `send-transactional` queue (ADR 0025). Carries IDs only; the
 * rendered email content lives in Postgres (ADR 0014).
 */
export class SendTransactionalMessage extends Schema.TaggedClass<SendTransactionalMessage>()(
  "SendTransactionalMessage",
  {
    messageId: TransactionalMessageIdSchema,
    organizationId: OrganizationIdSchema,
  }
) {}
