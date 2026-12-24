import { Schema } from "effect";

import { ContactIdSchema } from "../ids.ts";
import { MailAddress } from "../providers/provider-connection.ts";

/** Categories of per-recipient delivery issues returned by the drill-down endpoint. */
export const CampaignDeliveryIssueTypeSchema = Schema.Literals([
  "hard-bounce",
  "soft-bounce",
  "complaint",
  "failed",
]);

export type CampaignDeliveryIssueType =
  typeof CampaignDeliveryIssueTypeSchema.Type;

/**
 * One recipient affected by a delivery issue (`hard-bounce`, `soft-bounce`,
 * `complaint`, or `failed`) for a Campaign. `email` is `null` if the Contact
 * was deleted and anonymized. `reason` carries `failureDetail ?? failureReason`
 * for `failed` rows and `failureDetail` (if present) for bounce or complaint
 * rows. `suppressed` indicates whether the recipient's address currently has an
 * active Suppression in the Organization.
 */
export class CampaignDeliveryIssue extends Schema.Class<CampaignDeliveryIssue>(
  "CampaignDeliveryIssue"
)({
  contactId: ContactIdSchema,
  email: Schema.NullOr(MailAddress),
  type: CampaignDeliveryIssueTypeSchema,
  reason: Schema.NullOr(Schema.String),
  suppressed: Schema.Boolean,
  recordedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
