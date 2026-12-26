import {
  OrganizationIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { Schema } from "effect";

/**
 * Deliver one queued or scheduled Transactional Message (`trx_…`) on the
 * dedicated high-priority `send-transactional` queue (ADR 0025). Carries IDs
 * (and, when delayed via `Scheduler`, the expected `scheduledFor` timestamp so
 * rescheduled or cancelled jobs are clean no-ops per ADR 0017). Rendered email
 * content lives in Postgres (ADR 0014).
 */
export class SendTransactionalMessage extends Schema.TaggedClass<SendTransactionalMessage>()(
  "SendTransactionalMessage",
  {
    messageId: TransactionalMessageIdSchema,
    organizationId: OrganizationIdSchema,
    scheduledFor: Schema.optionalKey(Schema.DateTimeUtc),
  }
) {}
