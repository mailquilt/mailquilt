import { Layer } from "effect";
import { SecureRandom } from "effect/crypto";

import { AccountSessionsLive } from "./account-sessions.ts";
import { ApiKeysLive } from "./api-keys.ts";
import { AutomationsLive } from "./automations.ts";
import { BillingAccountsLive } from "./billing-accounts.ts";
import { CampaignsLive } from "./campaigns.ts";
import { ConfirmationsLive } from "./confirmations.ts";
import { ContactEventPartitionsLive } from "./contact-event-partitions.ts";
import { ContactEventsLive } from "./contact-events.ts";
import { ContactFieldsLive } from "./contact-fields.ts";
import { ContactImportsLive } from "./contact-imports.ts";
import { ContactsLive } from "./contacts.ts";
import { DatabaseHealthLive, DatabaseLive } from "./database.ts";
import { DeliveryEventPartitionsLive } from "./delivery-event-partitions.ts";
import { DeliveryFeedbackLive } from "./delivery-feedback.ts";
import { ImagesLive } from "./images.ts";
import { IncomingWebhooksLive } from "./incoming-webhooks.ts";
import { InstanceLive } from "./instance.ts";
import { IntegrationsLive } from "./integrations.ts";
import { InvitationsLive } from "./invitations.ts";
import { ListsLive } from "./lists.ts";
import { MembersLive } from "./members.ts";
import { OnboardingEmailsLive } from "./onboarding-emails.ts";
import { OrganizationsLive } from "./organizations.ts";
import { PreferencesLive } from "./preferences.ts";
import { ProviderConnectionsLive } from "./provider-connections.ts";
import { ProviderSetupSessionsLive } from "./provider-setup-sessions.ts";
import { RateLimiterLive } from "./rate-limiter.ts";
import { OperationalRetentionLive } from "./retention.ts";
import { SecurityEventsLive } from "./security-events.ts";
import { SegmentsLive } from "./segments.ts";
import { SendingDomainsLive } from "./sending-domains.ts";
import { SignupFormsLive } from "./signup-forms.ts";
import { SmtpBounceMailboxesLive } from "./smtp-bounce-mailboxes.ts";
import { SuppressionsLive } from "./suppressions.ts";
import { TagsLive } from "./tags.ts";
import { TelemetrySnapshotLive } from "./telemetry.ts";
import { TemplatesLive } from "./templates.ts";
import { TrackingEventsLive } from "./tracking.ts";
import { TransactionalMessagesLive } from "./transactional-messages.ts";
import { UnsubscribesLive } from "./unsubscribes.ts";

export { ApiKeysBatchedLive } from "./api-keys.ts";

export { AutomationsBatchedLive } from "./automations.ts";

export { BillingAccountsBatchedLive } from "./billing-accounts.ts";

export { ContactEventPartitionsLive } from "./contact-event-partitions.ts";

export { DatabaseLive } from "./database.ts";

export { DeliveryEventPartitionsLive } from "./delivery-event-partitions.ts";

export { OperationalRetentionLive } from "./retention.ts";

/**
 * Every port backed by Postgres. Needs a `PgClient` and the
 * `CredentialCipher`, which each runtime provides.
 */
export const DatabasePortsLive = Layer.mergeAll(
  AccountSessionsLive,
  ApiKeysLive,
  AutomationsLive,
  BillingAccountsLive,
  CampaignsLive,
  ConfirmationsLive,
  ContactEventPartitionsLive,
  ContactEventsLive,
  ContactFieldsLive,
  ContactImportsLive,
  ContactsLive,
  DatabaseHealthLive,
  DeliveryEventPartitionsLive,
  DeliveryFeedbackLive,
  ImagesLive,
  IncomingWebhooksLive,
  InstanceLive,
  IntegrationsLive,
  InvitationsLive,
  ListsLive,
  MembersLive,
  OnboardingEmailsLive,
  OperationalRetentionLive,
  OrganizationsLive,
  PreferencesLive,
  ProviderConnectionsLive,
  ProviderSetupSessionsLive,
  RateLimiterLive,
  SecurityEventsLive,
  SegmentsLive,
  SendingDomainsLive,
  SignupFormsLive,
  SmtpBounceMailboxesLive,
  SuppressionsLive,
  TagsLive,
  TemplatesLive,
  TelemetrySnapshotLive,
  TrackingEventsLive,
  TransactionalMessagesLive,
  UnsubscribesLive
).pipe(Layer.provide(DatabaseLive), Layer.provide(SecureRandom.layerWebCrypto));
