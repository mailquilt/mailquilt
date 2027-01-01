import { OrganizationIdSchema, ProviderConnectionIdSchema } from "@repo/domain";
import { Schema } from "effect";

import { ProviderSuppressionReasonSchema } from "./suppression-sync.ts";

/**
 * Durable asynchronous job pushing a single locally committed suppression or
 * opt-out to one connected BYO sending provider (`ses`, `mailgun`, `postmark`,
 * `sendgrid`). Processed on the dedicated `provider-suppression-sync` queue
 * with bounded exponential backoff retries and failure telemetry.
 */
export class SyncProviderSuppression extends Schema.TaggedClass<SyncProviderSuppression>()(
  "SyncProviderSuppression",
  {
    email: Schema.String,
    organizationId: OrganizationIdSchema,
    providerConnectionId: ProviderConnectionIdSchema,
    reason: ProviderSuppressionReasonSchema,
    scheduledAttempt: Schema.optionalKey(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    ),
  }
) {}
