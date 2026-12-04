import { Layer } from "effect";
import { SecureRandom } from "effect/crypto";

import { ApiKeysLive } from "./api-keys.ts";
import { CampaignsLive } from "./campaigns.ts";
import { ConfirmationsLive } from "./confirmations.ts";
import { ContactFieldsLive } from "./contact-fields.ts";
import { ContactImportsLive } from "./contact-imports.ts";
import { ContactsLive } from "./contacts.ts";
import { DatabaseHealthLive, DatabaseLive } from "./database.ts";
import { DeliveryEventPartitionsLive } from "./delivery-event-partitions.ts";
import { DeliveryFeedbackLive } from "./delivery-feedback.ts";
import { ImagesLive } from "./images.ts";
import { InstanceLive } from "./instance.ts";
import { InvitationsLive } from "./invitations.ts";
import { ListsLive } from "./lists.ts";
import { MembersLive } from "./members.ts";
import { OrganizationsLive } from "./organizations.ts";
import { PreferencesLive } from "./preferences.ts";
import { ProviderConnectionsLive } from "./provider-connections.ts";
import { RateLimiterLive } from "./rate-limiter.ts";
import { SecurityEventsLive } from "./security-events.ts";
import { SendingDomainsLive } from "./sending-domains.ts";
import { SignupFormsLive } from "./signup-forms.ts";
import { SuppressionsLive } from "./suppressions.ts";
import { TemplatesLive } from "./templates.ts";
import { TrackingEventsLive } from "./tracking.ts";
import { UnsubscribesLive } from "./unsubscribes.ts";

export { ApiKeysLive } from "./api-keys.ts";

export { CampaignsLive } from "./campaigns.ts";

export { ConfirmationsLive } from "./confirmations.ts";

export { ContactFieldsLive } from "./contact-fields.ts";

export { ContactImportsLive } from "./contact-imports.ts";

export { ContactsLive } from "./contacts.ts";

export { Database, DatabaseHealthLive, DatabaseLive } from "./database.ts";

export { DeliveryEventPartitionsLive } from "./delivery-event-partitions.ts";

export { DeliveryFeedbackLive } from "./delivery-feedback.ts";

export { ImagesLive } from "./images.ts";

export { InstanceLive } from "./instance.ts";

export { InvitationsLive } from "./invitations.ts";

export { ListsLive } from "./lists.ts";

export { MembersLive } from "./members.ts";

export { OrganizationsLive } from "./organizations.ts";

export { PreferencesLive } from "./preferences.ts";

export { ProviderConnectionsLive } from "./provider-connections.ts";

export { forwardQueueOutbox, QueueOutboxLive } from "./queue-outbox.ts";

export type { EncodedQueueMessage } from "./queue-outbox.ts";

export { RateLimiterLive } from "./rate-limiter.ts";

export { SecurityEventsLive } from "./security-events.ts";

export { SendingDomainsLive } from "./sending-domains.ts";

export { SignupFormsLive } from "./signup-forms.ts";

export { SuppressionsLive } from "./suppressions.ts";

export { TemplatesLive } from "./templates.ts";

export { TrackingEventsLive } from "./tracking.ts";

export { UnsubscribesLive } from "./unsubscribes.ts";

/**
 * Every port backed by Postgres. Needs a `PgClient` and the
 * `CredentialCipher`, which each runtime provides.
 */
export const DatabasePortsLive = Layer.mergeAll(
  ApiKeysLive,
  CampaignsLive,
  ConfirmationsLive,
  ContactFieldsLive,
  ContactImportsLive,
  ContactsLive,
  DatabaseHealthLive,
  DeliveryEventPartitionsLive,
  DeliveryFeedbackLive,
  ImagesLive,
  InstanceLive,
  InvitationsLive,
  ListsLive,
  MembersLive,
  OrganizationsLive,
  PreferencesLive,
  ProviderConnectionsLive,
  RateLimiterLive,
  SecurityEventsLive,
  SendingDomainsLive,
  SignupFormsLive,
  SuppressionsLive,
  TemplatesLive,
  TrackingEventsLive,
  UnsubscribesLive
).pipe(Layer.provide(DatabaseLive), Layer.provide(SecureRandom.layerWebCrypto));
