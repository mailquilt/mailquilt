import { Schema } from "effect";

import { OrganizationIdSchema } from "../ids.ts";
import { ConsentEvent } from "./consent-event.ts";
import { ContactDeliveryEvent } from "./contact-delivery-event.ts";
import { ContactEvent } from "./contact-event.ts";
import { Contact } from "./contact.ts";

/**
 * Complete single-Contact GDPR data export payload containing the Contact's
 * profile, custom fields, Tags, Subscriptions, Opt-out and Suppression status,
 * lifetime engagement summary, append-only consent history, retained Campaign
 * delivery events, and retained Contact Events.
 */
export class ContactGdprExport extends Schema.Class<ContactGdprExport>(
  "ContactGdprExport"
)({
  consentEvents: Schema.Array(ConsentEvent),
  contact: Contact,
  deliveryEvents: Schema.Array(ContactDeliveryEvent),
  events: Schema.Array(ContactEvent),
  exportedAt: Schema.DateTimeUtc,
  organizationId: OrganizationIdSchema,
}) {}
