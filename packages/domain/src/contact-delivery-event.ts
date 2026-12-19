import { Schema } from "effect";

import { StepIdSchema } from "./automation-definition.ts";
import { CampaignSubject } from "./campaign-content.ts";
import { AuditEventId } from "./consent-event.ts";
import { AutomationRunIdSchema, CampaignIdSchema } from "./ids.ts";

const DeliveryEventKindSchema = Schema.Literals([
  "sent",
  "bounced",
  "soft-bounced",
  "complained",
  "unsubscribed",
  "opened",
  "clicked",
]);

/** One retained Campaign or Automation delivery event included in a Contact's GDPR export. */
export class ContactDeliveryEvent extends Schema.Class<ContactDeliveryEvent>(
  "ContactDeliveryEvent"
)({
  automationRunId: Schema.NullOr(AutomationRunIdSchema),
  automationStepId: Schema.NullOr(StepIdSchema),
  campaignId: Schema.NullOr(CampaignIdSchema),
  campaignSubject: Schema.NullOr(CampaignSubject),
  id: AuditEventId,
  kind: DeliveryEventKindSchema,
  occurredAt: Schema.DateTimeUtc,
  providerMessageId: Schema.NullOr(Schema.String),
}) {}
