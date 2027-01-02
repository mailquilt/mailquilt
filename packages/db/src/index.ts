import { Layer } from "effect";
import { SecureRandom } from "effect/crypto";

import { DatabaseHealthLive, DatabaseLive } from "./database.ts";
import { ContactEventPartitionsLive } from "./partitions/contact-event-partitions.ts";
import { DeliveryEventPartitionsLive } from "./partitions/delivery-event-partitions.ts";
import { AccountPreferencesLive } from "./repositories/account-preferences.ts";
import { AccountSessionsLive } from "./repositories/account-sessions.ts";
import { AiWritingIntegrationsLive } from "./repositories/ai-writing.ts";
import { ApiKeysLive } from "./repositories/api-keys.ts";
import { AutomationsLive } from "./repositories/automations.ts";
import { BillingAccountsLive } from "./repositories/billing-accounts.ts";
import { CampaignsLive } from "./repositories/campaigns.ts";
import { ConfirmationsLive } from "./repositories/confirmations.ts";
import { ConsentManagerLive } from "./repositories/consent-manager.ts";
import { ContactEventsLive } from "./repositories/contact-events.ts";
import { ContactFieldsLive } from "./repositories/contact-fields.ts";
import { ContactImportsLive } from "./repositories/contact-imports.ts";
import { ContactsLive } from "./repositories/contacts.ts";
import { ContentBlocksLive } from "./repositories/content-blocks.ts";
import { DeliveryFeedbackLive } from "./repositories/delivery-feedback.ts";
import { GrowthAnalyticsLive } from "./repositories/growth-analytics.ts";
import { ImagesLive } from "./repositories/images.ts";
import { IncomingWebhooksLive } from "./repositories/incoming-webhooks.ts";
import { InstanceLive } from "./repositories/instance.ts";
import { IntegrationsLive } from "./repositories/integrations.ts";
import { InvitationsLive } from "./repositories/invitations.ts";
import { ListsLive } from "./repositories/lists.ts";
import { McpApprovalsLive } from "./repositories/mcp-approvals.ts";
import { McpOAuthStoreLive } from "./repositories/mcp-oauth.ts";
import { MembersLive } from "./repositories/members.ts";
import { OnboardingEmailsLive } from "./repositories/onboarding-emails.ts";
import { OrganizationTransfersLive } from "./repositories/organization-transfers.ts";
import { OrganizationsLive } from "./repositories/organizations.ts";
import { OutboundWebhooksLive } from "./repositories/outbound-webhooks.ts";
import { PreferencesLive } from "./repositories/preferences.ts";
import { ProofingLive } from "./repositories/proofing.ts";
import { ProviderConnectionsLive } from "./repositories/provider-connections.ts";
import { ProviderSetupSessionsLive } from "./repositories/provider-setup-sessions.ts";
import { PublicArchiveLive } from "./repositories/public-archive.ts";
import { RateLimiterLive } from "./repositories/rate-limiter.ts";
import { ReconfirmationsLive } from "./repositories/reconfirmations.ts";
import { OperationalRetentionLive } from "./repositories/retention.ts";
import { SecurityEventsLive } from "./repositories/security-events.ts";
import { SegmentsLive } from "./repositories/segments.ts";
import { SendingDomainsLive } from "./repositories/sending-domains.ts";
import { SignupFormsLive } from "./repositories/signup-forms.ts";
import { SmtpBounceMailboxesLive } from "./repositories/smtp-bounce-mailboxes.ts";
import { SunsetPoliciesLive } from "./repositories/sunset-policies.ts";
import { SuppressionsLive } from "./repositories/suppressions.ts";
import { TagsLive } from "./repositories/tags.ts";
import { TelemetrySnapshotLive } from "./repositories/telemetry.ts";
import { TemplatesLive } from "./repositories/templates.ts";
import { TrackingEventsLive } from "./repositories/tracking.ts";
import { TransactionalAnalyticsLive } from "./repositories/transactional-analytics.ts";
import { TransactionalMessagesLive } from "./repositories/transactional-messages.ts";
import { UnsubscribesLive } from "./repositories/unsubscribes.ts";

export { ApiKeysBatchedLive } from "./repositories/api-keys.ts";

export { AutomationsBatchedLive } from "./repositories/automations.ts";

export {
  BillingAccountsBatchedLive,
  makeBillingAccountsLive,
} from "./repositories/billing-accounts.ts";

export { ContactEventPartitionsLive } from "./partitions/contact-event-partitions.ts";

export { Database, DatabaseLive } from "./database.ts";

export { DeliveryEventPartitionsLive } from "./partitions/delivery-event-partitions.ts";

export { resealEncryptionKeys } from "./helpers/reseal-encryption-keys.ts";

export {
  evictOrganizationSuppressionHashKey,
  registerSuppressionHashKeyEvictionPublisher,
} from "./helpers/suppression-hash.ts";

export { OperationalRetentionLive } from "./repositories/retention.ts";

/**
 * Every port backed by Postgres. Needs a `PgClient` and the
 * `CredentialCipher`, which each runtime provides.
 */
export const DatabasePortsLive = Layer.mergeAll(
  AccountPreferencesLive,
  AccountSessionsLive,
  AiWritingIntegrationsLive,
  ApiKeysLive,
  AutomationsLive,
  BillingAccountsLive,
  CampaignsLive,
  ConfirmationsLive,
  ConsentManagerLive,
  ReconfirmationsLive,
  ContactEventPartitionsLive,
  ContactEventsLive,
  ContactFieldsLive,
  ContactImportsLive,
  ContactsLive,
  ContentBlocksLive,
  DatabaseHealthLive,
  DeliveryEventPartitionsLive,
  DeliveryFeedbackLive,
  GrowthAnalyticsLive,
  ImagesLive,
  IncomingWebhooksLive,
  InstanceLive,
  IntegrationsLive,
  InvitationsLive,
  ListsLive,
  McpApprovalsLive,
  McpOAuthStoreLive,
  MembersLive,
  OnboardingEmailsLive,
  OperationalRetentionLive,
  OrganizationTransfersLive,
  OrganizationsLive,
  OutboundWebhooksLive,
  PreferencesLive,
  ProofingLive,
  ProviderConnectionsLive,
  ProviderSetupSessionsLive,
  PublicArchiveLive,
  RateLimiterLive,
  SecurityEventsLive,
  SegmentsLive,
  SendingDomainsLive,
  SignupFormsLive,
  SmtpBounceMailboxesLive,
  SunsetPoliciesLive,
  SuppressionsLive,
  TagsLive,
  TemplatesLive,
  TelemetrySnapshotLive,
  TrackingEventsLive,
  TransactionalAnalyticsLive,
  TransactionalMessagesLive,
  UnsubscribesLive
).pipe(Layer.provide(DatabaseLive), Layer.provide(SecureRandom.layerWebCrypto));
