import { OrganizationIdSchema, ProviderConnectionIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Polls one SMTP Provider Connection's configured IMAP bounce mailbox for
 * newly arrived RFC 3464 DSN bounce and RFC 5965 ARF complaint reports.
 */
export class PollSmtpBounceMailbox extends Schema.TaggedClass<PollSmtpBounceMailbox>()(
  "PollSmtpBounceMailbox",
  {
    chainedPollCount: Schema.optionalKey(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
    ),
    organizationId: OrganizationIdSchema,
    providerConnectionId: ProviderConnectionIdSchema,
  }
) {}
