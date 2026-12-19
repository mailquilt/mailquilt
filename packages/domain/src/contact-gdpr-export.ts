import { Schema } from "effect";

import { ConsentEvent } from "./consent-event.ts";
import { ContactDeliveryEvent } from "./contact-delivery-event.ts";
import { Contact } from "./contact.ts";
import { OrganizationIdSchema } from "./ids.ts";

/**
 * Complete single-Contact GDPR data export payload containing the Contact's
 * profile, custom fields, Tags, Subscriptions, Opt-out and Suppression status,
 * lifetime engagement summary, append-only consent history, and retained
 * Campaign delivery events.
 */
export class ContactGdprExport extends Schema.Class<ContactGdprExport>(
  "ContactGdprExport"
)({
  consentEvents: Schema.Array(ConsentEvent),
  contact: Contact,
  deliveryEvents: Schema.Array(ContactDeliveryEvent),
  exportedAt: Schema.DateTimeUtc,
  organizationId: OrganizationIdSchema,
}) {}
