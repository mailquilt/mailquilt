import { Schema } from "effect";

import { CampaignSubject } from "./campaign-content.ts";
import { AuditEventId } from "./consent-event.ts";
import { CampaignIdSchema } from "./ids.ts";

const DeliveryEventKindSchema = Schema.Literals([
  "sent",
  "bounced",
  "soft-bounced",
  "complained",
  "unsubscribed",
  "opened",
  "clicked",
]);

/** One retained Campaign delivery event included in a Contact's GDPR export. */
export class ContactDeliveryEvent extends Schema.Class<ContactDeliveryEvent>(
  "ContactDeliveryEvent"
)({
  campaignId: CampaignIdSchema,
  campaignSubject: Schema.NullOr(CampaignSubject),
  id: AuditEventId,
  kind: DeliveryEventKindSchema,
  occurredAt: Schema.DateTimeUtc,
  providerMessageId: Schema.NullOr(Schema.String),
}) {}
