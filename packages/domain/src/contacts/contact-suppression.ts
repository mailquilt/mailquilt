import { Schema } from "effect";

import { SuppressionIdSchema } from "../ids.ts";
import { SuppressionReasonSchema } from "../suppressions/suppression-reason.ts";

/**
 * An active Organization-wide Suppression matching a Contact's current email
 * address.
 */
export class ContactSuppression extends Schema.Class<ContactSuppression>(
  "ContactSuppression"
)({
  id: SuppressionIdSchema,
  reason: SuppressionReasonSchema,
  createdAt: Schema.DateTimeUtc,
}) {}
