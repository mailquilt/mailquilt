import { generateKeyPairSync } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import {
  signClickToken,
  SignedTokens,
  signedTokensLayer,
  signOpenToken,
} from "@repo/core";
import { SmtpOutbox, SystemMailerOutbox } from "@repo/core/testing";
import {
  AutomationRunIdSchema,
  OrganizationIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type {
  ApiKeyId,
  AutomationId,
  AutomationRunId,
  CampaignId,
  ContactFieldId,
  ContactId,
  ContactImportId,
  ImageId,
  IncomingWebhookId,
  InvitationId,
  ListId,
  MemberId,
  OrganizationId,
  ProviderConnectionId,
  ProviderSetupSessionId,
  SegmentId,
  SendingDomainId,
  SuppressionId,
  TagId,
  TemplateId,
  TransactionalMessageId,
} from "@repo/domain";
import { sesBounce } from "@repo/providers/testing";
import { Effect, Redacted, Stream } from "effect";
import { HttpApi } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { API_CSP } from "../src/security-headers.ts";
import { signedInClient } from "./accounts.ts";
import { assertPublicPageHeaders } from "./campaign-emails.ts";
import { APP_URL, AppFetch, TEST_ENCRYPTION_KEYS, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { notification, postSignedSns, SES_ACCOUNT } from "./sns-helpers.ts";

type Client = Effect.Success<typeof signedInClient>;

interface Target {
  readonly apiKeyId: ApiKeyId;
  readonly automationId: AutomationId;
  readonly automationRunId: AutomationRunId;
  readonly organizationId: OrganizationId;
  readonly campaignId: CampaignId;
  readonly contactFieldId: ContactFieldId;
  readonly contactImportId: ContactImportId;
  readonly listId: ListId;
  readonly contactId: ContactId;
  readonly contactEmail: string;
  readonly imageId: ImageId;
  readonly incomingWebhookId: IncomingWebhookId;
  readonly invitationId: InvitationId;
  readonly memberId: MemberId;
  readonly providerConnectionId: ProviderConnectionId;
  readonly segmentId: SegmentId;
  readonly sendingDomainId: SendingDomainId;
  readonly setupSessionId: ProviderSetupSessionId;
  readonly suppressionId: SuppressionId;
  readonly tagId: TagId;
  readonly templateId: TemplateId;
  readonly transactionalMessageId: TransactionalMessageId;
}

type TenantCall = (
  client: Client,
  target: Target
) => Effect.Effect<unknown, { readonly _tag: string }>;

const intruderCampaign = {
  from: { email: "intruder@example.com" },
  html: "<p>Hello</p>",
  subject: "Intruder",
} as const;

const intruderSchedule = {
  localDateTime: "2099-12-01T09:00",
  timeZone: "Europe/London",
} as const;

const intruderConnection = {
  credentials: {
    password: Redacted.make("password"),
    username: Redacted.make("intruder"),
  },
  from: { email: "intruder@example.com" },
  name: "Intruder",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

const intruderPng = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

// WARNING: every endpoint under /organizations/:organizationId needs a case here; the first test fails until it has one.
const TENANT_ENDPOINTS = {
  "GET /api/organizations/:organizationId/api-keys": (
    client: Client,
    { organizationId }: Target
  ) => client.apiKeys.list({ params: { organizationId } }),
  "GET /api/organizations/:organizationId/billing": (
    client: Client,
    { organizationId }: Target
  ) => client.billing.get({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/billing/checkout": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.billing.createCheckout({
      params: { organizationId },
      payload: { billingInterval: "monthly", plan: "pro" },
    }),
  "POST /api/organizations/:organizationId/billing/portal": (
    client: Client,
    { organizationId }: Target
  ) => client.billing.createPortal({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/billing/high-volume-verification-request":
    (client: Client, { organizationId }: Target) =>
      client.billing.requestHighVolumeVerification({
        params: { organizationId },
      }),
  "POST /api/organizations/:organizationId/billing/extend-trial": (
    client: Client,
    { organizationId }: Target
  ) => client.billing.extendTrial({ params: { organizationId } }),
  "PUT /api/organizations/:organizationId/billing/plan": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.billing.updatePlan({
      params: { organizationId },
      payload: {
        billingInterval: "monthly",
        extraOrganizations: 0,
        extraVolumeBlocks: 0,
        plan: "pro",
      },
    }),
  "POST /api/organizations/:organizationId/api-keys": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.apiKeys.create({
      params: { organizationId },
      payload: { name: "Intruder", scopes: ["contacts:read"] },
    }),
  "DELETE /api/organizations/:organizationId/api-keys/:apiKeyId": (
    client: Client,
    { apiKeyId, organizationId }: Target
  ) => client.apiKeys.revoke({ params: { apiKeyId, organizationId } }),
  "GET /api/organizations/:organizationId/campaigns": (
    client: Client,
    { organizationId }: Target
  ) => client.campaigns.list({ params: { organizationId }, query: {} }),
  "POST /api/organizations/:organizationId/campaigns": (
    client: Client,
    { listId, organizationId, providerConnectionId }: Target
  ) =>
    client.campaigns.create({
      params: { organizationId },
      payload: {
        ...intruderCampaign,
        excludedListIds: [],
        listIds: [listId],
        providerConnectionId,
      },
    }),
  "GET /api/organizations/:organizationId/campaigns/overview": (
    client: Client,
    { organizationId }: Target
  ) => client.campaigns.overview({ params: { organizationId } }),
  "GET /api/organizations/:organizationId/campaigns/recipient-count": (
    client: Client,
    { listId, organizationId }: Target
  ) =>
    client.campaigns.countRecipients({
      params: { organizationId },
      query: { excludedListIds: [], listIds: [listId] },
    }),
  "GET /api/organizations/:organizationId/campaigns/:campaignId": (
    client: Client,
    { campaignId, organizationId }: Target
  ) => client.campaigns.get({ params: { campaignId, organizationId } }),
  "GET /api/organizations/:organizationId/campaigns/:campaignId/issues": (
    client: Client,
    { campaignId, organizationId }: Target
  ) =>
    client.campaigns.issues({
      params: { campaignId, organizationId },
      query: { type: "hard-bounce" },
    }),
  "GET /api/organizations/:organizationId/campaigns/:campaignId/report": (
    client: Client,
    { campaignId, organizationId }: Target
  ) => client.campaigns.report({ params: { campaignId, organizationId } }),
  "PUT /api/organizations/:organizationId/campaigns/:campaignId": (
    client: Client,
    { campaignId, listId, organizationId, providerConnectionId }: Target
  ) =>
    client.campaigns.update({
      params: { campaignId, organizationId },
      payload: {
        ...intruderCampaign,
        excludedListIds: [],
        listIds: [listId],
        providerConnectionId,
      },
    }),
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId": (
    client: Client,
    { campaignId, organizationId }: Target
  ) => client.campaigns.delete({ params: { campaignId, organizationId } }),
  "POST /api/organizations/:organizationId/campaigns/:campaignId/duplicate": (
    client: Client,
    { campaignId, organizationId }: Target
  ) => client.campaigns.duplicate({ params: { campaignId, organizationId } }),
  "POST /api/organizations/:organizationId/campaigns/:campaignId/send": (
    client: Client,
    { campaignId, organizationId }: Target
  ) => client.campaigns.send({ params: { campaignId, organizationId } }),
  "PUT /api/organizations/:organizationId/campaigns/:campaignId/schedule": (
    client: Client,
    { campaignId, organizationId }: Target
  ) =>
    client.campaigns.schedule({
      params: { campaignId, organizationId },
      payload: intruderSchedule,
    }),
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId/schedule": (
    client: Client,
    { campaignId, organizationId }: Target
  ) =>
    client.campaigns.cancelSchedule({ params: { campaignId, organizationId } }),
  "POST /api/organizations/:organizationId/campaigns/:campaignId/pause": (
    client: Client,
    { campaignId, organizationId }: Target
  ) => client.campaigns.pause({ params: { campaignId, organizationId } }),
  "POST /api/organizations/:organizationId/campaigns/:campaignId/resume": (
    client: Client,
    { campaignId, organizationId }: Target
  ) => client.campaigns.resume({ params: { campaignId, organizationId } }),
  "POST /api/organizations/:organizationId/campaigns/:campaignId/cancel": (
    client: Client,
    { campaignId, organizationId }: Target
  ) => client.campaigns.cancel({ params: { campaignId, organizationId } }),
  "POST /api/organizations/:organizationId/campaigns/:campaignId/preview": (
    client: Client,
    { campaignId, organizationId }: Target
  ) =>
    client.campaigns.preview({
      params: { campaignId, organizationId },
      payload: {},
    }),
  "POST /api/organizations/:organizationId/campaigns/:campaignId/test-send": (
    client: Client,
    { campaignId, organizationId }: Target
  ) =>
    client.campaigns.testSend({
      params: { campaignId, organizationId },
      payload: {},
    }),
  "GET /api/organizations/:organizationId": (
    client: Client,
    { organizationId }: Target
  ) => client.organizations.get({ params: { organizationId } }),
  "GET /api/organizations/:organizationId/sidebar-counts": (
    client: Client,
    { organizationId }: Target
  ) => client.organizations.sidebarCounts({ params: { organizationId } }),
  "PUT /api/organizations/:organizationId/name": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.organizations.updateName({
      params: { organizationId },
      payload: { name: "Intruder Org" },
    }),
  "PUT /api/organizations/:organizationId/onboarding-goal": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.organizations.updateOnboardingGoal({
      params: { organizationId },
      payload: { onboardingGoal: "transactional_api" },
    }),
  "PUT /api/organizations/:organizationId/postal-address": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.organizations.updatePostalAddress({
      params: { organizationId },
      payload: { postalAddress: "1 Intruder Way" },
    }),
  "POST /api/organizations/:organizationId/tracking-domain/cloudflare-dns": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.organizations.publishTrackingDomainCloudflareDns({
      params: { organizationId },
      payload: {
        apiToken: Redacted.make("cf_intruder_token"),
        mode: "preview",
      },
    }),
  "POST /api/organizations/:organizationId/tracking-domain/verify": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.organizations.verifyTrackingDomain({
      params: { organizationId },
    }),
  "PUT /api/organizations/:organizationId/tracking-domain": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.organizations.updateTrackingDomain({
      params: { organizationId },
      payload: { trackingDomain: "track.intruder.example" },
    }),
  "GET /api/organizations/:organizationId/integrations/address-verification": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.integrations.getAddressVerification({
      params: { organizationId },
    }),
  "PUT /api/organizations/:organizationId/integrations/address-verification": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.integrations.connectAddressVerification({
      params: { organizationId },
      payload: {
        apiKey: Redacted.make("zb_intruder_key"),
        vendor: "zerobounce",
      },
    }),
  "PATCH /api/organizations/:organizationId/integrations/address-verification":
    (client: Client, { organizationId }: Target) =>
      client.integrations.updateAddressVerification({
        params: { organizationId },
        payload: { enabled: false },
      }),
  "DELETE /api/organizations/:organizationId/integrations/address-verification":
    (client: Client, { organizationId }: Target) =>
      client.integrations.disconnectAddressVerification({
        params: { organizationId },
      }),
  "GET /api/organizations/:organizationId/incoming-webhooks": (
    client: Client,
    { organizationId }: Target
  ) => client.incomingWebhooks.list({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/incoming-webhooks": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.incomingWebhooks.create({
      params: { organizationId },
      payload: {
        authMode: "hmac-typeform",
        name: "Intruder Hook",
        secret: Redacted.make("intruder_secret"),
      },
    }),
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId": (
    client: Client,
    { incomingWebhookId, organizationId }: Target
  ) =>
    client.incomingWebhooks.get({
      params: { organizationId, webhookId: incomingWebhookId },
    }),
  "PUT /api/organizations/:organizationId/incoming-webhooks/:webhookId": (
    client: Client,
    { incomingWebhookId, organizationId }: Target
  ) =>
    client.incomingWebhooks.update({
      params: { organizationId, webhookId: incomingWebhookId },
      payload: { name: "Intruder Renamed Hook" },
    }),
  "DELETE /api/organizations/:organizationId/incoming-webhooks/:webhookId": (
    client: Client,
    { incomingWebhookId, organizationId }: Target
  ) =>
    client.incomingWebhooks.remove({
      params: { organizationId, webhookId: incomingWebhookId },
    }),
  "POST /api/organizations/:organizationId/incoming-webhooks/:webhookId/rotate-secret":
    (client: Client, { incomingWebhookId, organizationId }: Target) =>
      client.incomingWebhooks.rotateSecret({
        params: { organizationId, webhookId: incomingWebhookId },
        payload: { secret: Redacted.make("intruder_rotated_secret") },
      }),
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/samples":
    (client: Client, { incomingWebhookId, organizationId }: Target) =>
      client.incomingWebhooks.listSamples({
        params: { organizationId, webhookId: incomingWebhookId },
      }),
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/deliveries":
    (client: Client, { incomingWebhookId, organizationId }: Target) =>
      client.incomingWebhooks.listDeliveries({
        params: { organizationId, webhookId: incomingWebhookId },
      }),
  "GET /api/organizations/:organizationId/settings/address-checks": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.organizations.getAddressCheckSettings({
      params: { organizationId },
    }),
  "PUT /api/organizations/:organizationId/settings/address-checks": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.organizations.updateAddressCheckSettings({
      params: { organizationId },
      payload: {
        disposableImport: "flag",
        disposableSignup: "block",
        mx: "block",
        role: "flag",
      },
    }),
  "DELETE /api/organizations/:organizationId": (
    client: Client,
    { organizationId }: Target
  ) => client.organizations.delete({ params: { organizationId } }),
  "GET /api/organizations/:organizationId/security-events": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.securityEvents.list({
      params: { organizationId },
      query: {},
    }),
  "GET /api/organizations/:organizationId/members": (
    client: Client,
    { organizationId }: Target
  ) => client.members.list({ params: { organizationId } }),
  "PUT /api/organizations/:organizationId/members/:memberId/role": (
    client: Client,
    { memberId, organizationId }: Target
  ) =>
    client.members.updateRole({
      params: { memberId, organizationId },
      payload: { role: "member" },
    }),
  "DELETE /api/organizations/:organizationId/members/:memberId": (
    client: Client,
    { memberId, organizationId }: Target
  ) => client.members.remove({ params: { memberId, organizationId } }),
  "GET /api/organizations/:organizationId/invitations": (
    client: Client,
    { organizationId }: Target
  ) => client.invitations.list({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/invitations": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.invitations.create({
      params: { organizationId },
      payload: { email: "intruder@example.com", role: "member" },
    }),
  "POST /api/organizations/:organizationId/invitations/:invitationId/resend": (
    client: Client,
    { invitationId, organizationId }: Target
  ) => client.invitations.resend({ params: { invitationId, organizationId } }),
  "DELETE /api/organizations/:organizationId/invitations/:invitationId": (
    client: Client,
    { invitationId, organizationId }: Target
  ) => client.invitations.revoke({ params: { invitationId, organizationId } }),
  "GET /api/organizations/:organizationId/contact-fields": (
    client: Client,
    { organizationId }: Target
  ) => client.contactFields.list({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/contact-fields": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.contactFields.create({
      params: { organizationId },
      payload: { key: "intruder", name: "Intruder", type: "text" },
    }),
  "GET /api/organizations/:organizationId/contact-fields/:contactFieldId": (
    client: Client,
    { contactFieldId, organizationId }: Target
  ) => client.contactFields.get({ params: { contactFieldId, organizationId } }),
  "PUT /api/organizations/:organizationId/contact-fields/:contactFieldId": (
    client: Client,
    { contactFieldId, organizationId }: Target
  ) =>
    client.contactFields.update({
      params: { contactFieldId, organizationId },
      payload: { name: "Intruder" },
    }),
  "DELETE /api/organizations/:organizationId/contact-fields/:contactFieldId": (
    client: Client,
    { contactFieldId, organizationId }: Target
  ) =>
    client.contactFields.remove({ params: { contactFieldId, organizationId } }),
  "GET /api/organizations/:organizationId/contact-imports": (
    client: Client,
    { organizationId }: Target
  ) => client.contactImports.list({ params: { organizationId }, query: {} }),
  "POST /api/organizations/:organizationId/contact-imports": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.contactImports.upload({
      params: { organizationId },
      payload: Stream.make(
        new TextEncoder().encode("email\nintruder@example.com\n")
      ),
      query: { filename: "intruder.csv" },
    }),
  "GET /api/organizations/:organizationId/contact-imports/:importId": (
    client: Client,
    { contactImportId, organizationId }: Target
  ) =>
    client.contactImports.get({
      params: { importId: contactImportId, organizationId },
    }),
  "DELETE /api/organizations/:organizationId/contact-imports/:importId": (
    client: Client,
    { contactImportId, organizationId }: Target
  ) =>
    client.contactImports.discard({
      params: { importId: contactImportId, organizationId },
    }),
  "POST /api/organizations/:organizationId/contact-imports/:importId/start": (
    client: Client,
    { contactImportId, listId, organizationId }: Target
  ) =>
    client.contactImports.start({
      params: { importId: contactImportId, organizationId },
      payload: {
        listIds: [listId],
        mapping: { emailColumn: 0, fields: {} },
      },
    }),
  "GET /api/organizations/:organizationId/contact-imports/:importId/skipped-rows":
    (client: Client, { contactImportId, organizationId }: Target) =>
      client.contactImports.skippedRows({
        params: { importId: contactImportId, organizationId },
        query: {},
      }),
  "GET /api/organizations/:organizationId/contact-imports/:importId/verification-estimate":
    (client: Client, { contactImportId, organizationId }: Target) =>
      client.contactImports.verificationEstimate({
        params: { importId: contactImportId, organizationId },
        query: { emailColumn: 0 },
      }),
  "GET /api/organizations/:organizationId/contacts": (
    client: Client,
    { listId, organizationId }: Target
  ) =>
    client.contacts.list({
      params: { organizationId },
      query: { listId },
    }),
  "GET /api/organizations/:organizationId/contacts/export": (
    client: Client,
    { listId, organizationId }: Target
  ) =>
    client.contacts.export({
      params: { organizationId },
      query: { list: listId },
    }),
  "GET /api/organizations/:organizationId/contacts/:contactId": (
    client: Client,
    { contactId, organizationId }: Target
  ) => client.contacts.get({ params: { contactId, organizationId } }),
  "GET /api/organizations/:organizationId/contacts/:contactId/consent-events": (
    client: Client,
    { contactId, organizationId }: Target
  ) => client.contacts.consentEvents({ params: { contactId, organizationId } }),
  "GET /api/organizations/:organizationId/contacts/:contactId/events": (
    client: Client,
    { contactId, organizationId }: Target
  ) =>
    client.events.listForContact({
      params: { contactId, organizationId },
      query: {},
    }),
  "GET /api/organizations/:organizationId/events/names": (
    client: Client,
    { organizationId }: Target
  ) => client.events.listNames({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/events": (
    client: Client,
    { contactId, organizationId }: Target
  ) =>
    client.events.create({
      params: { organizationId },
      payload: { contactId, name: "intruder_event" },
    }),
  "GET /api/organizations/:organizationId/contacts/:contactId/export": (
    client: Client,
    { contactId, organizationId }: Target
  ) => client.contacts.exportContact({ params: { contactId, organizationId } }),
  "PUT /api/organizations/:organizationId/contacts/:contactId": (
    client: Client,
    { contactId, organizationId }: Target
  ) =>
    client.contacts.update({
      params: { contactId, organizationId },
      payload: { fields: {} },
    }),
  "POST /api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/unsubscribe":
    (client: Client, { contactId, listId, organizationId }: Target) =>
      client.contacts.unsubscribe({
        params: { contactId, listId, organizationId },
      }),
  "DELETE /api/organizations/:organizationId/contacts/:contactId": (
    client: Client,
    { contactId, organizationId }: Target
  ) => client.contacts.remove({ params: { contactId, organizationId } }),
  "POST /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": (
    client: Client,
    { contactId, organizationId, tagId }: Target
  ) => client.contacts.addTag({ params: { contactId, organizationId, tagId } }),
  "DELETE /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": (
    client: Client,
    { contactId, organizationId, tagId }: Target
  ) =>
    client.contacts.removeTag({ params: { contactId, organizationId, tagId } }),
  "POST /api/organizations/:organizationId/contacts/tags/attach": (
    client: Client,
    { contactId, organizationId, tagId }: Target
  ) =>
    client.contacts.attachTags({
      params: { organizationId },
      payload: { contactIds: [contactId], tagIds: [tagId] },
    }),
  "POST /api/organizations/:organizationId/contacts/tags/detach": (
    client: Client,
    { contactId, organizationId, tagId }: Target
  ) =>
    client.contacts.detachTags({
      params: { organizationId },
      payload: { contactIds: [contactId], tagIds: [tagId] },
    }),
  "GET /api/organizations/:organizationId/tags": (
    client: Client,
    { organizationId }: Target
  ) => client.tags.list({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/tags": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.tags.create({
      params: { organizationId },
      payload: { name: "Intruder" },
    }),
  "GET /api/organizations/:organizationId/tags/:tagId": (
    client: Client,
    { organizationId, tagId }: Target
  ) => client.tags.get({ params: { organizationId, tagId } }),
  "PUT /api/organizations/:organizationId/tags/:tagId": (
    client: Client,
    { organizationId, tagId }: Target
  ) =>
    client.tags.update({
      params: { organizationId, tagId },
      payload: { name: "Intruder" },
    }),
  "DELETE /api/organizations/:organizationId/tags/:tagId": (
    client: Client,
    { organizationId, tagId }: Target
  ) => client.tags.remove({ params: { organizationId, tagId } }),
  "GET /api/organizations/:organizationId/segments": (
    client: Client,
    { organizationId }: Target
  ) => client.segments.list({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/segments": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.segments.create({
      params: { organizationId },
      payload: {
        definition: {
          match: "all",
          rules: [{ kind: "opted_out", operator: "eq", value: false }],
        },
        name: "Intruder Segment",
      },
    }),
  "POST /api/organizations/:organizationId/segments/preview": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.segments.preview({
      params: { organizationId },
      payload: {
        definition: {
          match: "all",
          rules: [{ kind: "opted_out", operator: "eq", value: false }],
        },
      },
      query: {},
    }),
  "GET /api/organizations/:organizationId/segments/:segmentId": (
    client: Client,
    { organizationId, segmentId }: Target
  ) => client.segments.get({ params: { organizationId, segmentId } }),
  "PUT /api/organizations/:organizationId/segments/:segmentId": (
    client: Client,
    { organizationId, segmentId }: Target
  ) =>
    client.segments.update({
      params: { organizationId, segmentId },
      payload: {
        definition: {
          match: "all",
          rules: [{ kind: "opted_out", operator: "eq", value: false }],
        },
        name: "Intruder Segment",
      },
    }),
  "DELETE /api/organizations/:organizationId/segments/:segmentId": (
    client: Client,
    { organizationId, segmentId }: Target
  ) => client.segments.remove({ params: { organizationId, segmentId } }),
  "GET /api/organizations/:organizationId/segments/:segmentId/contacts": (
    client: Client,
    { organizationId, segmentId }: Target
  ) =>
    client.segments.contacts({
      params: { organizationId, segmentId },
      query: {},
    }),
  "GET /api/organizations/:organizationId/lists": (
    client: Client,
    { organizationId }: Target
  ) => client.lists.list({ params: { organizationId } }),
  "GET /api/organizations/:organizationId/lists/:listId": (
    client: Client,
    { listId, organizationId }: Target
  ) => client.lists.get({ params: { listId, organizationId } }),
  "PUT /api/organizations/:organizationId/lists/:listId": (
    client: Client,
    { listId, organizationId }: Target
  ) =>
    client.lists.update({
      params: { listId, organizationId },
      payload: { doubleOptIn: true, name: "Intruder" },
    }),
  "DELETE /api/organizations/:organizationId/lists/:listId": (
    client: Client,
    { listId, organizationId }: Target
  ) => client.lists.remove({ params: { listId, organizationId } }),
  "POST /api/organizations/:organizationId/contacts": (
    client: Client,
    { listId, organizationId }: Target
  ) =>
    client.contacts.create({
      params: { organizationId },
      payload: { email: "intruder@example.com", listIds: [listId] },
    }),
  "POST /api/organizations/:organizationId/lists": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.lists.create({
      params: { organizationId },
      payload: { name: "Intruder" },
    }),
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions": (
    client: Client,
    { contactId, listId, organizationId }: Target
  ) =>
    client.lists.addContacts({
      params: { listId, organizationId },
      payload: { contactIds: [contactId] },
    }),
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation":
    (client: Client, { contactId, listId, organizationId }: Target) =>
      client.lists.resendConfirmation({
        params: { contactId, listId, organizationId },
      }),
  "GET /api/organizations/:organizationId/lists/:listId/signup-form": (
    client: Client,
    { listId, organizationId }: Target
  ) => client.lists.getSignupForm({ params: { listId, organizationId } }),
  "PUT /api/organizations/:organizationId/lists/:listId/signup-form": (
    client: Client,
    { listId, organizationId }: Target
  ) =>
    client.lists.updateSignupForm({
      params: { listId, organizationId },
      payload: { enabled: false, slug: null },
    }),
  "GET /api/organizations/:organizationId/provider-connections": (
    client: Client,
    { organizationId }: Target
  ) => client.providerConnections.list({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/provider-connections": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.providerConnections.create({
      params: { organizationId },
      payload: intruderConnection,
    }),
  "POST /api/organizations/:organizationId/provider-connections/inspect": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.providerConnections.inspect({
      params: { organizationId },
      payload: {
        provider: "smtp",
        smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      },
    }),
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-identities":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.createSesDomainIdentity({
        params: { organizationId, providerConnectionId },
        payload: { domain: "intruder.example" },
      }),
  "POST /api/organizations/:organizationId/ses-setup-sessions": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.providerConnections.createSesSetupSession({
      params: { organizationId },
      payload: { region: "eu-west-1" },
    }),
  "GET /api/organizations/:organizationId/ses-setup-sessions/:setupSessionId": (
    client: Client,
    { organizationId, setupSessionId }: Target
  ) =>
    client.providerConnections.getSesSetupSession({
      params: { organizationId, setupSessionId },
    }),
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.update({
        params: { organizationId, providerConnectionId },
        payload: { ...intruderConnection, credentials: null },
      }),
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.delete({
        params: { organizationId, providerConnectionId },
      }),
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/campaign-default":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.makeCampaignDefault({
        params: { organizationId, providerConnectionId },
      }),
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/transactional-default":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.makeTransactionalDefault({
        params: { organizationId, providerConnectionId },
      }),
  "GET /api/organizations/:organizationId/transactional": (
    client: Client,
    { organizationId }: Target
  ) => client.transactional.list({ params: { organizationId }, query: {} }),
  "POST /api/organizations/:organizationId/transactional/send": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.transactional.send({
      headers: {},
      params: { organizationId },
      payload: {
        html: "<p>Intruder</p>",
        subject: "Intruder",
        to: "intruder@example.com",
      },
    }),
  "GET /api/organizations/:organizationId/transactional/:messageId": (
    client: Client,
    { organizationId, transactionalMessageId }: Target
  ) =>
    client.transactional.get({
      params: { messageId: transactionalMessageId, organizationId },
    }),
  "GET /api/organizations/:organizationId/automations": (
    client: Client,
    { organizationId }: Target
  ) => client.automations.list({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/automations": (
    client: Client,
    { listId, organizationId }: Target
  ) =>
    client.automations.create({
      params: { organizationId },
      payload: {
        definition: {
          entryStepId: "step_exit",
          steps: [{ id: "step_exit", kind: "exit" }],
          trigger: {
            kind: "list_joined",
            listId,
            reEntry: "once",
          },
        },
        name: "Intruder Automation",
      },
    }),
  "GET /api/organizations/:organizationId/automations/:automationId": (
    client: Client,
    { automationId, organizationId }: Target
  ) => client.automations.get({ params: { automationId, organizationId } }),
  "PUT /api/organizations/:organizationId/automations/:automationId": (
    client: Client,
    { automationId, listId, organizationId }: Target
  ) =>
    client.automations.update({
      params: { automationId, organizationId },
      payload: {
        definition: {
          entryStepId: "step_exit",
          steps: [{ id: "step_exit", kind: "exit" }],
          trigger: {
            kind: "list_joined",
            listId,
            reEntry: "once",
          },
        },
        name: "Intruder Updated Automation",
      },
    }),
  "DELETE /api/organizations/:organizationId/automations/:automationId": (
    client: Client,
    { automationId, organizationId }: Target
  ) => client.automations.remove({ params: { automationId, organizationId } }),
  "POST /api/organizations/:organizationId/automations/:automationId/publish": (
    client: Client,
    { automationId, organizationId }: Target
  ) => client.automations.publish({ params: { automationId, organizationId } }),
  "POST /api/organizations/:organizationId/automations/:automationId/pause": (
    client: Client,
    { automationId, organizationId }: Target
  ) => client.automations.pause({ params: { automationId, organizationId } }),
  "POST /api/organizations/:organizationId/automations/:automationId/resume": (
    client: Client,
    { automationId, organizationId }: Target
  ) => client.automations.resume({ params: { automationId, organizationId } }),
  "POST /api/organizations/:organizationId/automations/:automationId/archive": (
    client: Client,
    { automationId, organizationId }: Target
  ) => client.automations.archive({ params: { automationId, organizationId } }),
  "GET /api/organizations/:organizationId/automations/:automationId/runs": (
    client: Client,
    { automationId, organizationId }: Target
  ) =>
    client.automations.listRuns({
      params: { automationId, organizationId },
      query: {},
    }),
  "GET /api/organizations/:organizationId/automations/:automationId/runs/:runId/steps":
    (
      client: Client,
      { automationId, automationRunId, organizationId }: Target
    ) =>
      client.automations.getRunSteps({
        params: { automationId, organizationId, runId: automationRunId },
      }),
  "GET /api/organizations/:organizationId/automations/:automationId/step-counts":
    (client: Client, { automationId, organizationId }: Target) =>
      client.automations.getStepCounts({
        params: { automationId, organizationId },
        query: {},
      }),
  "POST /api/organizations/:organizationId/automations/:automationId/simulate":
    (client: Client, { automationId, contactId, organizationId }: Target) =>
      client.automations.simulate({
        params: { automationId, organizationId },
        payload: { contactId },
      }),
  "POST /api/organizations/:organizationId/automations/:automationId/test-send":
    (client: Client, { automationId, organizationId }: Target) =>
      client.automations.testSend({
        params: { automationId, organizationId },
        payload: {
          stepId: "step_missing_for_isolation",
          to: "intruder@example.com",
        },
      }),
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-notifications-url":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.mailgunNotificationsUrl({
        params: { organizationId, providerConnectionId },
      }),
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/setup":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.configureMailgunWebhooks({
        params: { organizationId, providerConnectionId },
      }),
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/signing-key":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.saveMailgunSigningKey({
        params: { organizationId, providerConnectionId },
        payload: { httpSigningKey: Redacted.make("key-intruder-signing") },
      }),
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.saveSmtpBounceMailbox({
        params: { organizationId, providerConnectionId },
        payload: {
          credentials: {
            password: Redacted.make("imap-secret"),
            username: Redacted.make("imap-user"),
          },
          host: "imap.example.com",
          port: 993,
          security: "tls",
        },
      }),
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.removeSmtpBounceMailbox({
        params: { organizationId, providerConnectionId },
      }),
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/verify":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.verifySmtpBounceMailbox({
        params: { organizationId, providerConnectionId },
        payload: {
          credentials: {
            password: Redacted.make("imap-secret"),
            username: Redacted.make("imap-user"),
          },
          host: "imap.example.com",
          port: 993,
          security: "tls",
        },
      }),
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/poll":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.pollSmtpBounceMailbox({
        params: { organizationId, providerConnectionId },
      }),
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-notifications-url":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.smtpNotificationsUrl({
        params: { organizationId, providerConnectionId },
      }),
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.saveSmtpWebhookSecret({
        params: { organizationId, providerConnectionId },
        payload: {
          signingSecret: Redacted.make("test-bbbb-bbbb-bbbb"),
        },
      }),
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.removeSmtpWebhookSecret({
        params: { organizationId, providerConnectionId },
      }),
  "POST /api/organizations/:organizationId/provider-connections/postmark/broadcast-stream":
    (client: Client, { organizationId }: Target) =>
      client.providerConnections.createPostmarkBroadcastStream({
        params: { organizationId },
        payload: {
          credentials: { serverToken: Redacted.make("test-pm-aaaa") },
        },
      }),
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-notifications-url":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.postmarkNotificationsUrl({
        params: { organizationId, providerConnectionId },
      }),
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/setup":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.configurePostmarkWebhooks({
        params: { organizationId, providerConnectionId },
      }),
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/secret":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.savePostmarkWebhookSecret({
        params: { organizationId, providerConnectionId },
        payload: { webhookSecret: Redacted.make("test-sec-aaaa") },
      }),
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-notifications-url":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.sendGridNotificationsUrl({
        params: { organizationId, providerConnectionId },
      }),
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/setup":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.configureSendGridWebhooks({
        params: { organizationId, providerConnectionId },
      }),
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/public-key":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.saveSendGridPublicKey({
        params: { organizationId, providerConnectionId },
        payload: {
          webhookPublicKey: Redacted.make(
            generateKeyPairSync("ec", { namedCurve: "prime256v1" })
              .publicKey.export({ format: "der", type: "spki" })
              .toString("base64")
          ),
        },
      }),
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-notifications-url":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.sesNotificationsUrl({
        params: { organizationId, providerConnectionId },
      }),
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/test-emails":
    (client: Client, { organizationId, providerConnectionId }: Target) =>
      client.providerConnections.sendTestEmail({
        params: { organizationId, providerConnectionId },
        payload: { to: "intruder@example.com" },
      }),
  "GET /api/organizations/:organizationId/sending-domains": (
    client: Client,
    { organizationId }: Target
  ) => client.sendingDomains.list({ params: { organizationId } }),
  "POST /api/organizations/:organizationId/sending-domains": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.sendingDomains.create({
      params: { organizationId },
      payload: { dkimSelectors: ["intruder"], domain: "intruder.example" },
    }),
  "GET /api/organizations/:organizationId/sending-domains/:sendingDomainId": (
    client: Client,
    { organizationId, sendingDomainId }: Target
  ) =>
    client.sendingDomains.get({ params: { organizationId, sendingDomainId } }),
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/check":
    (client: Client, { organizationId, sendingDomainId }: Target) =>
      client.sendingDomains.check({
        params: { organizationId, sendingDomainId },
      }),
  "PUT /api/organizations/:organizationId/sending-domains/:sendingDomainId": (
    client: Client,
    { organizationId, sendingDomainId }: Target
  ) =>
    client.sendingDomains.update({
      params: { organizationId, sendingDomainId },
      payload: { dkimSelectors: ["intruder"], returnPath: null },
    }),
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/cloudflare-dns":
    (client: Client, { organizationId, sendingDomainId }: Target) =>
      client.sendingDomains.publishCloudflareDns({
        params: { organizationId, sendingDomainId },
        payload: {
          apiToken: Redacted.make("cf-intruder-token"),
          mode: "preview",
        },
      }),
  "DELETE /api/organizations/:organizationId/sending-domains/:sendingDomainId":
    (client: Client, { organizationId, sendingDomainId }: Target) =>
      client.sendingDomains.remove({
        params: { organizationId, sendingDomainId },
      }),
  "GET /api/organizations/:organizationId/suppressions": (
    client: Client,
    { organizationId }: Target
  ) => client.suppressions.list({ params: { organizationId }, query: {} }),
  "POST /api/organizations/:organizationId/suppressions": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.suppressions.add({
      params: { organizationId },
      payload: { emails: ["intruder@example.com"] },
    }),
  "DELETE /api/organizations/:organizationId/suppressions/:suppressionId": (
    client: Client,
    { organizationId, suppressionId }: Target
  ) =>
    client.suppressions.remove({ params: { organizationId, suppressionId } }),
  "GET /api/organizations/:organizationId/images": (
    client: Client,
    { organizationId }: Target
  ) => client.images.list({ params: { organizationId }, query: {} }),
  "POST /api/organizations/:organizationId/images": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.images.upload({
      params: { organizationId },
      payload: Stream.make(intruderPng),
      query: { filename: "intruder.png" },
    }),
  "DELETE /api/organizations/:organizationId/images/:imageId": (
    client: Client,
    { imageId, organizationId }: Target
  ) => client.images.remove({ params: { imageId, organizationId } }),
  "GET /api/organizations/:organizationId/templates": (
    client: Client,
    { organizationId }: Target
  ) => client.templates.list({ params: { organizationId }, query: {} }),
  "POST /api/organizations/:organizationId/templates": (
    client: Client,
    { organizationId }: Target
  ) =>
    client.templates.create({
      params: { organizationId },
      payload: {
        format: "html",
        html: "<p>Intruder</p>",
        name: "Intruder",
      },
    }),
  "GET /api/organizations/:organizationId/templates/:templateId": (
    client: Client,
    { organizationId, templateId }: Target
  ) => client.templates.get({ params: { organizationId, templateId } }),
  "PUT /api/organizations/:organizationId/templates/:templateId": (
    client: Client,
    { organizationId, templateId }: Target
  ) =>
    client.templates.update({
      params: { organizationId, templateId },
      payload: {
        format: "html",
        html: "<p>Intruder</p>",
        name: "Intruder",
      },
    }),
  "DELETE /api/organizations/:organizationId/templates/:templateId": (
    client: Client,
    { organizationId, templateId }: Target
  ) => client.templates.remove({ params: { organizationId, templateId } }),
  "POST /api/organizations/:organizationId/templates/:templateId/campaigns": (
    client: Client,
    { listId, organizationId, providerConnectionId, templateId }: Target
  ) =>
    client.templates.createCampaign({
      params: { organizationId, templateId },
      payload: {
        excludedListIds: [],
        from: { email: "intruder@example.com" },
        listIds: [listId],
        providerConnectionId,
        subject: "Intruder",
      },
    }),
} satisfies Record<string, TenantCall>;

const NO_SUCH_ORGANIZATION = OrganizationIdSchema.make(
  "org_00000000000000000000000000"
);

let readers = 0;

const ownedData = (owner: Client) =>
  Effect.gen(function* organizationWithData() {
    readers += 1;

    const organization = yield* owner.organizations.create({
      payload: { name: "Acme" },
    });

    const params = { organizationId: organization.id };

    const list = yield* owner.lists.create({
      params,
      payload: { name: "Weekly news" },
    });

    const contactField = yield* owner.contactFields.create({
      params,
      payload: { key: "company", name: "Company", type: "text" },
    });

    const contactImport = yield* owner.contactImports.upload({
      params,
      payload: Stream.make(
        new TextEncoder().encode(
          `email,company\nimport-${readers}@example.com,Acme\n`
        )
      ),
      query: { filename: "contacts.csv" },
    });

    const contact = yield* owner.contacts.create({
      params,
      payload: {
        email: `reader-${readers}@example.com`,
        fields: { company: "Acme" },
        listIds: [list.id],
      },
    });

    const tag = yield* owner.tags.create({
      params,
      payload: { name: "VIP" },
    });

    const segment = yield* owner.segments.create({
      params,
      payload: {
        definition: {
          match: "all",
          rules: [{ kind: "opted_out", operator: "eq", value: false }],
        },
        name: "Active readers",
      },
    });

    const connection = yield* owner.providerConnections.create({
      params,
      payload: {
        from: { email: "news@acme.example" },
        name: "Postmark",
        smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      },
    });

    const campaign = yield* owner.campaigns.create({
      params,
      payload: {
        from: { email: "news@acme.example" },
        html: "<p>This week at Acme</p>",
        excludedListIds: [],
        listIds: [list.id],
        providerConnectionId: connection.id,
        subject: "This week at Acme",
      },
    });

    const sendingDomain = yield* owner.sendingDomains.create({
      params,
      payload: { dkimSelectors: ["s1"], domain: "acme.example" },
    });

    const setupSession = yield* owner.providerConnections.createSesSetupSession(
      {
        params,
        payload: { region: "eu-west-1" },
      }
    );

    yield* owner.suppressions.add({
      params,
      payload: { emails: [`suppressed-${readers}@example.com`] },
    });

    const suppressions = yield* owner.suppressions.list({ params, query: {} });

    const membersList = yield* owner.members.list({ params });

    const invitation = yield* owner.invitations.create({
      params,
      payload: { email: `invitee-${readers}@example.com`, role: "member" },
    });

    const createdApiKey = yield* owner.apiKeys.create({
      params,
      payload: { name: "CI", scopes: ["contacts:read"] },
    });

    const image = yield* owner.images.upload({
      params,
      payload: Stream.make(intruderPng),
      query: { filename: "logo.png" },
    });

    const template = yield* owner.templates.create({
      params,
      payload: {
        format: "html",
        html: "<p>Acme template</p>",
        name: "Acme newsletter",
        subject: "Acme news",
      },
    });

    const incomingWebhook = yield* owner.incomingWebhooks.create({
      params,
      payload: {
        authMode: "hmac-typeform",
        name: "Acme Hook",
        secret: Redacted.make("acme_webhook_secret"),
      },
    });

    const automation = yield* owner.automations.create({
      params,
      payload: {
        definition: {
          entryStepId: "step_exit",
          steps: [{ id: "step_exit", kind: "exit" }],
          trigger: {
            kind: "list_joined",
            listId: list.id,
            reEntry: "once",
          },
        },
        name: "Acme Welcome",
      },
    });

    return {
      apiKeyId: createdApiKey.apiKey.id,
      automationId: automation.id,
      automationRunId: AutomationRunIdSchema.make(
        "aur_01h455vb4pex5vsknk084sn02q"
      ),
      campaignId: campaign.id,
      contactEmail: contact.email,
      contactFieldId: contactField.id,
      contactId: contact.id,
      contactImportId: contactImport.id,
      imageId: image.id,
      incomingWebhookId: incomingWebhook.id,
      invitationId: invitation.id,
      listId: list.id,
      memberId: membersList[0]?.id ?? assert.fail(),
      organizationId: organization.id,
      providerConnectionId: connection.id,
      segmentId: segment.id,
      sendingDomainId: sendingDomain.id,
      setupSessionId: setupSession.id,
      suppressionId: suppressions.suppressions[0]?.id ?? assert.fail(),
      tagId: tag.id,
      templateId: template.id,
      transactionalMessageId: TransactionalMessageIdSchema.make(
        "trx_01h455vb4pex5vsknk084sn02q"
      ),
    } satisfies Target;
  });

const unsubscribeToken = (ids: readonly string[]) =>
  Effect.gen(function* signUnsubscribeToken() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign("unsubscribe", ids.join("."));
  }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

const unsubscribeRequests = (token: string) =>
  Effect.gen(function* everyUnsubscribeRequest() {
    const fetch = yield* AppFetch;
    const query = `?token=${encodeURIComponent(token)}`;

    const oneClick = {
      body: "List-Unsubscribe=One-Click",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
      redirect: "manual",
    } as const;

    const getResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/unsubscribe${query}`)
    );

    const postResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/unsubscribe${query}`, oneClick)
    );

    const stopAllResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/unsubscribe/all${query}`, oneClick)
    );

    const responses = [getResponse, postResponse, stopAllResponse];

    for (const response of responses) {
      assertPublicPageHeaders(response.headers);
    }

    return {
      page: (yield* Effect.promise(() => getResponse.text())).replaceAll(
        "<wbr/>",
        ""
      ),
      statuses: responses.map((response) => response.status),
    };
  });

const preferencesToken = (ids: readonly string[]) =>
  Effect.gen(function* signPreferencesToken() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign("preferences", ids.join("."));
  }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

const preferencesRequests = (token: string, listId: string) =>
  Effect.gen(function* everyPreferencesRequest() {
    const fetch = yield* AppFetch;
    const query = `?token=${encodeURIComponent(token)}`;

    const form = {
      body: `list=${encodeURIComponent(listId)}`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      method: "POST",
      redirect: "manual",
    } as const;

    const getResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/preferences${query}`)
    );

    const unsubResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/preferences/unsubscribe${query}`, form)
    );

    const subResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/preferences/subscribe${query}`, form)
    );

    const stopAllResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/preferences/all${query}`, form)
    );

    const responses = [
      getResponse,
      unsubResponse,
      subResponse,
      stopAllResponse,
    ];

    for (const response of responses) {
      assertPublicPageHeaders(response.headers);
    }

    return {
      page: (yield* Effect.promise(() => getResponse.text())).replaceAll(
        "<wbr/>",
        ""
      ),
      statuses: responses.map((response) => response.status),
    };
  });

const confirmationToken = (ids: readonly string[]) =>
  Effect.gen(function* signConfirmationToken() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign("confirmation", ids.join("."));
  }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

const confirmationRequests = (token: string) =>
  Effect.gen(function* everyConfirmationRequest() {
    const fetch = yield* AppFetch;
    const query = `?token=${encodeURIComponent(token)}`;

    const getResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/confirm${query}`)
    );

    const postResponse = yield* Effect.promise(() =>
      fetch(`${APP_URL}/confirm${query}`, {
        body: "from=page",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
        redirect: "manual",
      })
    );

    const responses = [getResponse, postResponse];

    for (const response of responses) {
      assertPublicPageHeaders(response.headers);
    }

    return {
      page: (yield* Effect.promise(() => getResponse.text())).replaceAll(
        "<wbr/>",
        ""
      ),
      statuses: responses.map((response) => response.status),
    };
  });

const tenantEndpointsInContract = () => {
  const endpoints: string[] = [];

  HttpApi.reflect(MailquiltApi, {
    onEndpoint: ({ endpoint }) => {
      if (
        endpoint.path.startsWith("/api/organizations/") &&
        endpoint.path.includes(":organizationId")
      ) {
        endpoints.push(`${endpoint.method} ${endpoint.path}`);
      }
    },
    onGroup: () => null,
  });

  return endpoints.toSorted();
};

layer(TestApp, { timeout: "2 minutes" })(
  "isolation between Organizations",
  (test) => {
    test("has a case for every endpoint for one Organization's data", () => {
      assert.deepStrictEqual(
        Object.keys(TENANT_ENDPOINTS).toSorted(),
        tenantEndpointsInContract()
      );
    });

    test.effect(
      "answers someone from another Organization as if it didn't exist",
      () =>
        Effect.gen(function* otherOrganization() {
          const owner = yield* signedInClient;
          const foreignOutsider = yield* signedInClient;
          const missingOutsider = yield* signedInClient;

          const target = yield* ownedData(owner);

          yield* foreignOutsider.organizations.create({
            payload: { name: "Bolt" },
          });
          yield* missingOutsider.organizations.create({
            payload: { name: "Bolt Missing" },
          });

          const calls: [string, TenantCall][] =
            Object.entries(TENANT_ENDPOINTS);

          for (const [endpoint, call] of calls) {
            const foreign = yield* call(foreignOutsider, target).pipe(
              Effect.flip
            );

            const missing = yield* call(missingOutsider, {
              ...target,
              organizationId: NO_SUCH_ORGANIZATION,
            }).pipe(Effect.flip);

            assert.strictEqual(foreign._tag, "OrganizationNotFound", endpoint);
            assert.strictEqual(missing._tag, "OrganizationNotFound", endpoint);
          }
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- exercises every tenant endpoint in MailquiltApi twice against real Postgres.
      30_000
    );

    test.effect("never lists another person's Organizations", () =>
      Effect.gen(function* otherPeoplesOrganizations() {
        const owner = yield* signedInClient;
        const outsider = yield* signedInClient;

        yield* owner.organizations.create({ payload: { name: "Acme" } });

        const own = yield* outsider.organizations.create({
          payload: { name: "Bolt" },
        });

        assert.deepStrictEqual(yield* outsider.organizations.list(), [own]);
      })
    );

    test.effect(
      "never reaches another Organization's Provider Connections from its own",
      () =>
        Effect.gen(function* foreignConnection() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };

          const testEmail = yield* outsider.providerConnections
            .sendTestEmail({
              params: {
                ...params,
                providerConnectionId: target.providerConnectionId,
              },
              payload: { to: "intruder@example.com" },
            })
            .pipe(Effect.flip);

          const foreign = {
            ...params,
            providerConnectionId: target.providerConnectionId,
          };

          const edit = yield* outsider.providerConnections
            .update({
              params: foreign,
              payload: { ...intruderConnection, credentials: null },
            })
            .pipe(Effect.flip);

          const removal = yield* outsider.providerConnections
            .delete({ params: foreign })
            .pipe(Effect.flip);

          const madeDefault = yield* outsider.providerConnections
            .makeCampaignDefault({ params: foreign })
            .pipe(Effect.flip);

          const madeTransactionalDefault = yield* outsider.providerConnections
            .makeTransactionalDefault({ params: foreign })
            .pipe(Effect.flip);

          const saveBounceMailbox = yield* outsider.providerConnections
            .saveSmtpBounceMailbox({
              params: foreign,
              payload: {
                credentials: {
                  password: Redacted.make("imap-secret"),
                  username: Redacted.make("imap-user"),
                },
                host: "imap.example.com",
                port: 993,
                security: "tls",
              },
            })
            .pipe(Effect.flip);

          const removeBounceMailbox = yield* outsider.providerConnections
            .removeSmtpBounceMailbox({ params: foreign })
            .pipe(Effect.flip);

          const verifyBounceMailbox = yield* outsider.providerConnections
            .verifySmtpBounceMailbox({
              params: foreign,
              payload: {
                credentials: {
                  password: Redacted.make("imap-secret"),
                  username: Redacted.make("imap-user"),
                },
                host: "imap.example.com",
                port: 993,
                security: "tls",
              },
            })
            .pipe(Effect.flip);

          const pollBounceMailbox = yield* outsider.providerConnections
            .pollSmtpBounceMailbox({ params: foreign })
            .pipe(Effect.flip);

          const smtpNotificationsUrl = yield* outsider.providerConnections
            .smtpNotificationsUrl({ params: foreign })
            .pipe(Effect.flip);

          const saveSmtpWebhookSecret = yield* outsider.providerConnections
            .saveSmtpWebhookSecret({
              params: foreign,
              payload: {
                signingSecret: Redacted.make(
                  "smtp-webhook-intruder-secret-1234"
                ),
              },
            })
            .pipe(Effect.flip);

          const removeSmtpWebhookSecret = yield* outsider.providerConnections
            .removeSmtpWebhookSecret({ params: foreign })
            .pipe(Effect.flip);

          const foreignSes = yield* owner.providerConnections.create({
            params: { organizationId: target.organizationId },
            payload: {
              credentials: {
                accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                secretAccessKey: Redacted.make("not a real secret"),
              },
              from: { email: "hello@acme.example" },
              name: "Amazon SES",
              provider: "ses",
              ses: { authMode: "access-key", region: "eu-west-1" },
            },
          });

          const foreignSendGrid = yield* owner.providerConnections.create({
            params: { organizationId: target.organizationId },
            payload: {
              autoConfigureWebhook: false,
              credentials: { apiKey: Redacted.make("test-sg-aaaa") },
              from: { email: "hello@acme.example" },
              name: "SendGrid",
              provider: "sendgrid",
            },
          });

          const notificationsUrl = yield* outsider.providerConnections
            .sesNotificationsUrl({
              params: { ...params, providerConnectionId: foreignSes.id },
            })
            .pipe(Effect.flip);

          const foreignPostmark = yield* owner.providerConnections.create({
            params: { organizationId: target.organizationId },
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              from: { email: "hello@acme.example" },
              name: "Postmark",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          const foreignPostmarkParams = {
            ...params,
            providerConnectionId: foreignPostmark.id,
          };

          const postmarkNotificationsUrl = yield* outsider.providerConnections
            .postmarkNotificationsUrl({ params: foreignPostmarkParams })
            .pipe(Effect.flip);

          const postmarkWebhookSetup = yield* outsider.providerConnections
            .configurePostmarkWebhooks({ params: foreignPostmarkParams })
            .pipe(Effect.flip);

          const postmarkWebhookSecret = yield* outsider.providerConnections
            .savePostmarkWebhookSecret({
              params: foreignPostmarkParams,
              payload: { webhookSecret: Redacted.make("test-sec-bbbb") },
            })
            .pipe(Effect.flip);

          const sendGridUrl = yield* outsider.providerConnections
            .sendGridNotificationsUrl({
              params: { ...params, providerConnectionId: foreignSendGrid.id },
            })
            .pipe(Effect.flip);

          const sendGridSetup = yield* outsider.providerConnections
            .configureSendGridWebhooks({
              params: { ...params, providerConnectionId: foreignSendGrid.id },
            })
            .pipe(Effect.flip);

          const sendGridKeySave = yield* outsider.providerConnections
            .saveSendGridPublicKey({
              params: { ...params, providerConnectionId: foreignSendGrid.id },
              payload: {
                webhookPublicKey: Redacted.make(
                  generateKeyPairSync("ec", { namedCurve: "prime256v1" })
                    .publicKey.export({ format: "der", type: "spki" })
                    .toString("base64")
                ),
              },
            })
            .pipe(Effect.flip);

          const connections = yield* outsider.providerConnections.list({
            params,
          });

          assert.strictEqual(testEmail._tag, "ProviderConnectionNotFound");
          assert.strictEqual(edit._tag, "ProviderConnectionNotFound");
          assert.strictEqual(removal._tag, "ProviderConnectionNotFound");
          assert.strictEqual(madeDefault._tag, "ProviderConnectionNotFound");
          assert.strictEqual(
            madeTransactionalDefault._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            saveBounceMailbox._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            removeBounceMailbox._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            verifyBounceMailbox._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            pollBounceMailbox._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            smtpNotificationsUrl._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            saveSmtpWebhookSecret._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            removeSmtpWebhookSecret._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            notificationsUrl._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            postmarkNotificationsUrl._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            postmarkWebhookSetup._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            postmarkWebhookSecret._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(sendGridUrl._tag, "ProviderConnectionNotFound");
          assert.strictEqual(sendGridSetup._tag, "ProviderConnectionNotFound");
          assert.strictEqual(
            sendGridKeySave._tag,
            "ProviderConnectionNotFound"
          );
          assert.lengthOf(
            yield* owner.providerConnections.list({
              params: { organizationId: target.organizationId },
            }),
            4
          );
          assert.deepStrictEqual(
            connections.map((connection) => connection.id),
            [own.providerConnectionId]
          );
        })
    );

    test.effect(
      "never reaches another Organization's Transactional Messages, Provider Connections, or Templates via transactional endpoints",
      () =>
        Effect.gen(function* transactionalForeignIds() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const ownParams = { organizationId: own.organizationId };
          const targetParams = { organizationId: target.organizationId };

          yield* addReadySendingDomain(
            { client: owner, params: targetParams },
            "owner-trx.example"
          );
          yield* addReadySendingDomain(
            { client: outsider, params: ownParams },
            "outsider-trx.example"
          );

          const accepted = yield* owner.transactional.send({
            headers: {},
            params: targetParams,
            payload: {
              fromEmail: "alerts@owner-trx.example",
              html: "<p>Owner transactional</p>",
              subject: "Owner secret",
              to: "victim@example.com",
            },
          });

          const foreignRead = yield* outsider.transactional
            .get({
              params: {
                ...ownParams,
                messageId: accepted.id,
              },
            })
            .pipe(Effect.flip);

          const foreignConnectionSend = yield* outsider.transactional
            .send({
              headers: {},
              params: ownParams,
              payload: {
                fromEmail: "alerts@outsider-trx.example",
                html: "<p>Hijack</p>",
                providerConnectionId: target.providerConnectionId,
                subject: "Hijack",
                to: "victim@example.com",
              },
            })
            .pipe(Effect.flip);

          const foreignTemplateSend = yield* outsider.transactional
            .send({
              headers: {},
              params: ownParams,
              payload: {
                fromEmail: "alerts@outsider-trx.example",
                subject: "Hijack",
                templateId: target.templateId,
                to: "victim@example.com",
              },
            })
            .pipe(Effect.flip);

          const foreignTemplateList = yield* outsider.transactional.list({
            params: ownParams,
            query: { templateId: target.templateId },
          });

          assert.strictEqual(foreignRead._tag, "TransactionalMessageNotFound");
          assert.strictEqual(
            foreignConnectionSend._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(foreignTemplateSend._tag, "TemplateNotFound");
          assert.strictEqual(foreignTemplateList.total, 0);
          assert.lengthOf(foreignTemplateList.messages, 0);
        })
    );

    test.effect(
      "never reaches another Organization's Automations or references foreign Lists, Tags, or Provider Connections in Automation drafts",
      () =>
        Effect.gen(function* automationForeignIds() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const ownParams = { organizationId: own.organizationId };

          const foreignRead = yield* outsider.automations
            .get({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignUpdate = yield* outsider.automations
            .update({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
              payload: {
                definition: {
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Hijack",
              },
            })
            .pipe(Effect.flip);

          const foreignRemove = yield* outsider.automations
            .remove({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignPublish = yield* outsider.automations
            .publish({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignPause = yield* outsider.automations
            .pause({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignResume = yield* outsider.automations
            .resume({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignArchive = yield* outsider.automations
            .archive({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
            })
            .pipe(Effect.flip);

          const foreignListRuns = yield* outsider.automations
            .listRuns({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
              query: {},
            })
            .pipe(Effect.flip);

          const foreignStepCounts = yield* outsider.automations
            .getStepCounts({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
              query: {},
            })
            .pipe(Effect.flip);

          const foreignRunSteps = yield* outsider.automations
            .getRunSteps({
              params: {
                ...ownParams,
                automationId: target.automationId,
                runId: target.automationRunId,
              },
            })
            .pipe(Effect.flip);

          const foreignListTrigger = yield* outsider.automations
            .create({
              params: ownParams,
              payload: {
                definition: {
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    kind: "list_joined",
                    listId: target.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign List Trigger",
              },
            })
            .pipe(Effect.flip);

          const foreignTagStep = yield* outsider.automations
            .create({
              params: ownParams,
              payload: {
                definition: {
                  entryStepId: "step_tag",
                  steps: [
                    {
                      id: "step_tag",
                      kind: "add_tag",
                      nextStepId: null,
                      tagId: target.tagId,
                    },
                  ],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Tag Step",
              },
            })
            .pipe(Effect.flip);

          const foreignConnection = yield* outsider.automations
            .create({
              params: ownParams,
              payload: {
                definition: {
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Connection",
                providerConnectionId: target.providerConnectionId,
              },
            })
            .pipe(Effect.flip);

          const foreignUpdateList = yield* outsider.automations
            .update({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: {
                definition: {
                  entryStepId: "step_exit",
                  steps: [{ id: "step_exit", kind: "exit" }],
                  trigger: {
                    kind: "list_joined",
                    listId: target.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Update List",
              },
            })
            .pipe(Effect.flip);

          const foreignUpdateTag = yield* outsider.automations
            .update({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: {
                definition: {
                  entryStepId: "step_tag",
                  steps: [
                    {
                      id: "step_tag",
                      kind: "remove_tag",
                      nextStepId: null,
                      tagId: target.tagId,
                    },
                  ],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Update Tag",
              },
            })
            .pipe(Effect.flip);

          const foreignStepConnection = yield* outsider.automations
            .update({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: {
                definition: {
                  entryStepId: "step_send",
                  steps: [
                    {
                      fromEmail: "hello@example.com",
                      fromName: null,
                      html: "<p>Hello</p>",
                      id: "step_send",
                      kind: "send",
                      nextStepId: null,
                      providerConnectionId: target.providerConnectionId,
                      replyTo: null,
                      subject: "Cross-org send",
                      text: null,
                      trackClicks: false,
                      trackOpens: false,
                    },
                  ],
                  trigger: {
                    kind: "list_joined",
                    listId: own.listId,
                    reEntry: "once",
                  },
                },
                name: "Foreign Step Connection",
              },
            })
            .pipe(Effect.flip);

          yield* owner.organizations.updatePostalAddress({
            params: { organizationId: target.organizationId },
            payload: { postalAddress: "14 Mill Lane, Bristol" },
          });

          const targetPublished = yield* owner.automations.publish({
            params: {
              automationId: target.automationId,
              organizationId: target.organizationId,
            },
          });

          const targetVersionId = targetPublished.publishedVersionId;
          assert.isNotNull(targetVersionId);

          if (targetVersionId === null) {
            return;
          }

          const sql = yield* SqlClient.SqlClient;

          const targetRunId = AutomationRunIdSchema.make(
            "aur_01h455vb4pex5vsknk084sn02r"
          );

          yield* sql`
            insert into automation_runs (
              id,
              organization_id,
              automation_id,
              version_id,
              contact_id,
              status,
              completed_at,
              trigger_context
            )
            values (
              ${targetRunId},
              ${target.organizationId},
              ${target.automationId},
              ${targetVersionId},
              ${target.contactId},
              'completed',
              now(),
              ${JSON.stringify({ kind: "list_joined", listId: target.listId })}::jsonb
            )
          `;

          const foreignVersionCounts = yield* outsider.automations
            .getStepCounts({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              query: { versionId: targetVersionId },
            })
            .pipe(Effect.flip);

          const foreignRunOnOwnAutomation = yield* outsider.automations
            .getRunSteps({
              params: {
                ...ownParams,
                automationId: own.automationId,
                runId: targetRunId,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignRead._tag, "AutomationNotFound");
          assert.strictEqual(foreignUpdate._tag, "AutomationNotFound");
          assert.strictEqual(foreignRemove._tag, "AutomationNotFound");
          assert.strictEqual(foreignPublish._tag, "AutomationNotFound");
          assert.strictEqual(foreignPause._tag, "AutomationNotFound");
          assert.strictEqual(foreignResume._tag, "AutomationNotFound");
          assert.strictEqual(foreignArchive._tag, "AutomationNotFound");
          assert.strictEqual(foreignListRuns._tag, "AutomationNotFound");
          assert.strictEqual(foreignStepCounts._tag, "AutomationNotFound");
          assert.strictEqual(foreignRunSteps._tag, "AutomationNotFound");
          assert.strictEqual(foreignListTrigger._tag, "ListNotFound");
          assert.strictEqual(foreignTagStep._tag, "TagNotFound");
          assert.strictEqual(
            foreignConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(foreignUpdateList._tag, "ListNotFound");
          assert.strictEqual(foreignUpdateTag._tag, "TagNotFound");
          assert.strictEqual(
            foreignStepConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            foreignVersionCounts._tag,
            "AutomationVersionNotFound"
          );
          yield* addReadySendingDomain(
            { client: outsider, params: ownParams },
            "outsider-auto-test.example"
          );

          const outbox = yield* SmtpOutbox;
          const sentBefore = (yield* outbox.sent).length;

          const foreignTestSendConnection = yield* outsider.automations
            .testSend({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: {
                fromEmail: "hello@outsider-auto-test.example",
                html: "<p>Cross-org probe</p>",
                providerConnectionId: target.providerConnectionId,
                stepId: "step_unsaved_isolation",
                subject: "Cross-org test send",
                to: "intruder@example.com",
              },
            })
            .pipe(Effect.flip);

          const simulateForeignAutomation = yield* outsider.automations
            .simulate({
              params: {
                ...ownParams,
                automationId: target.automationId,
              },
              payload: { contactId: own.contactId },
            })
            .pipe(Effect.flip);

          const simulateWithForeignContact = yield* outsider.automations
            .simulate({
              params: {
                ...ownParams,
                automationId: own.automationId,
              },
              payload: { contactId: target.contactId },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            foreignRunOnOwnAutomation._tag,
            "AutomationRunNotFound"
          );
          assert.strictEqual(
            foreignTestSendConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            simulateForeignAutomation._tag,
            "AutomationNotFound"
          );
          assert.strictEqual(
            simulateWithForeignContact._tag,
            "ContactNotFound"
          );
          assert.strictEqual((yield* outbox.sent).length, sentBefore);
        })
    );

    test.effect(
      "never reaches another Organization's Incoming Webhooks, references foreign Lists or Tags on update, or accepts mixed-Organization incoming-webhook tokens",
      () =>
        Effect.gen(function* incomingWebhookForeignIds() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const fetch = yield* AppFetch;
          const ownParams = { organizationId: own.organizationId };

          const foreignWebhookParams = {
            ...ownParams,
            webhookId: target.incomingWebhookId,
          };

          const [
            foreignGet,
            foreignUpdate,
            foreignRemove,
            foreignRotate,
            foreignSamples,
            foreignListOnUpdate,
            foreignTagOnUpdate,
          ] = yield* Effect.all([
            outsider.incomingWebhooks
              .get({ params: foreignWebhookParams })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .update({
                params: foreignWebhookParams,
                payload: { name: "Hijacked Hook" },
              })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .remove({ params: foreignWebhookParams })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .rotateSecret({
                params: foreignWebhookParams,
                payload: { secret: Redacted.make("hijacked_secret") },
              })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .listSamples({ params: foreignWebhookParams })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .update({
                params: {
                  ...ownParams,
                  webhookId: own.incomingWebhookId,
                },
                payload: {
                  mapping: {
                    customFields: {},
                    dynamicTagPath: null,
                    emailPath: "email",
                    event: null,
                    listId: target.listId,
                    tagIds: [],
                  },
                },
              })
              .pipe(Effect.flip),
            outsider.incomingWebhooks
              .update({
                params: {
                  ...ownParams,
                  webhookId: own.incomingWebhookId,
                },
                payload: {
                  mapping: {
                    customFields: {},
                    dynamicTagPath: null,
                    emailPath: "email",
                    event: null,
                    listId: null,
                    tagIds: [target.tagId],
                  },
                },
              })
              .pipe(Effect.flip),
          ]);

          assert.strictEqual(foreignGet._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignUpdate._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignRemove._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignRotate._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignSamples._tag, "IncomingWebhookNotFound");
          assert.strictEqual(foreignListOnUpdate._tag, "ListNotFound");
          assert.strictEqual(foreignTagOnUpdate._tag, "TagNotFound");

          const tokenLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          const mixedPayloads = [
            `${own.organizationId}.${target.incomingWebhookId}`,
            `${target.organizationId}.${own.incomingWebhookId}`,
          ];

          for (const payload of mixedPayloads) {
            const mixedToken = yield* Effect.gen(function* signMixedHook() {
              const tokens = yield* SignedTokens;

              return yield* tokens.sign("incoming-webhook", payload);
            }).pipe(Effect.provide(tokenLayer));

            const response = yield* Effect.promise(() =>
              fetch(
                `${APP_URL}/api/webhooks/incoming/${encodeURIComponent(mixedToken)}`,
                {
                  body: JSON.stringify({ email: "probe@example.com" }),
                  headers: {
                    "content-type": "application/json",
                    "x-mailquilt-secret": "acme_webhook_secret",
                  },
                  method: "POST",
                }
              )
            );

            assert.strictEqual(response.status, 404);
          }
        })
    );

    test.effect(
      "never reaches another Organization's Lists or Contacts from its own",
      () =>
        Effect.gen(function* throughOwnOrganization() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };

          const foreignList = yield* outsider.lists
            .get({ params: { ...params, listId: target.listId } })
            .pipe(Effect.flip);

          const updatedForeignList = yield* outsider.lists
            .update({
              params: { ...params, listId: target.listId },
              payload: { doubleOptIn: true, name: "Hijacked" },
            })
            .pipe(Effect.flip);

          const deletedForeignList = yield* outsider.lists
            .remove({ params: { ...params, listId: target.listId } })
            .pipe(Effect.flip);

          const foreignSignupForm = yield* outsider.lists
            .getSignupForm({ params: { ...params, listId: target.listId } })
            .pipe(Effect.flip);

          const updatedForeignSignupForm = yield* outsider.lists
            .updateSignupForm({
              params: { ...params, listId: target.listId },
              payload: { enabled: false, slug: null },
            })
            .pipe(Effect.flip);

          const listWithForeignConnection = yield* outsider.lists
            .create({
              params,
              payload: {
                confirmationEmail: {
                  providerConnectionId: target.providerConnectionId,
                },
                doubleOptIn: true,
                name: "Stolen connection",
              },
            })
            .pipe(Effect.flip);

          const updatedWithForeignConnection = yield* outsider.lists
            .update({
              params: { ...params, listId: own.listId },
              payload: {
                confirmationEmail: {
                  providerConnectionId: target.providerConnectionId,
                },
                doubleOptIn: true,
                name: "Weekly news",
              },
            })
            .pipe(Effect.flip);

          const filteredByForeignList = yield* outsider.contacts
            .list({ params, query: { listId: target.listId } })
            .pipe(Effect.flip);

          const exportedByForeignList = yield* outsider.contacts
            .export({ params, query: { list: target.listId } })
            .pipe(Effect.flip);

          const createdOnForeignList = yield* outsider.contacts
            .create({
              params,
              payload: {
                email: "grace@example.com",
                listIds: [target.listId],
              },
            })
            .pipe(Effect.flip);

          const foreignContact = yield* outsider.lists
            .addContacts({
              params: { ...params, listId: own.listId },
              payload: { contactIds: [target.contactId] },
            })
            .pipe(Effect.flip);

          const ontoForeignList = yield* outsider.lists
            .addContacts({
              params: { ...params, listId: target.listId },
              payload: { contactIds: [own.contactId] },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignList._tag, "ListNotFound");
          assert.strictEqual(updatedForeignList._tag, "ListNotFound");
          assert.strictEqual(deletedForeignList._tag, "ListNotFound");
          assert.strictEqual(foreignSignupForm._tag, "ListNotFound");
          assert.strictEqual(updatedForeignSignupForm._tag, "ListNotFound");
          assert.strictEqual(
            listWithForeignConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(
            updatedWithForeignConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(filteredByForeignList._tag, "ListNotFound");
          assert.strictEqual(exportedByForeignList._tag, "ListNotFound");
          assert.strictEqual(createdOnForeignList._tag, "ListNotFound");
          assert.strictEqual(foreignContact._tag, "ContactNotFound");
          assert.strictEqual(ontoForeignList._tag, "ListNotFound");

          const contacts = yield* outsider.contacts.list({ params, query: {} });
          const lists = yield* outsider.lists.list({ params });

          assert.deepStrictEqual(
            contacts.contacts.map((contact) => contact.id),
            [own.contactId]
          );
          assert.strictEqual(contacts.total, 1);
          assert.deepStrictEqual(
            contacts.contacts.flatMap((contact) =>
              contact.subscriptions.map((subscription) => subscription.listId)
            ),
            [own.listId]
          );
          assert.deepStrictEqual(
            lists.map((list) => [list.id, list.subscriptions.subscribed]),
            [[own.listId, 1]]
          );
        })
    );

    test.effect(
      "never reaches another Organization's Tags or mixes foreign Tag/Contact IDs",
      () =>
        Effect.gen(function* foreignTagsAndPairs() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };

          const getForeignTag = yield* outsider.tags
            .get({ params: { ...params, tagId: target.tagId } })
            .pipe(Effect.flip);

          const updateForeignTag = yield* outsider.tags
            .update({
              params: { ...params, tagId: target.tagId },
              payload: { name: "Hijacked" },
            })
            .pipe(Effect.flip);

          const removeForeignTag = yield* outsider.tags
            .remove({ params: { ...params, tagId: target.tagId } })
            .pipe(Effect.flip);

          const listFilteredByForeignTag = yield* outsider.contacts
            .list({ params, query: { tagId: target.tagId } })
            .pipe(Effect.flip);

          const exportFilteredByForeignTag = yield* outsider.contacts
            .export({ params, query: { tagId: target.tagId } })
            .pipe(Effect.flip);

          const addForeignTagToOwnContact = yield* outsider.contacts
            .addTag({
              params: {
                ...params,
                contactId: own.contactId,
                tagId: target.tagId,
              },
            })
            .pipe(Effect.flip);

          const addOwnTagToForeignContact = yield* outsider.contacts
            .addTag({
              params: {
                ...params,
                contactId: target.contactId,
                tagId: own.tagId,
              },
            })
            .pipe(Effect.flip);

          const removeForeignTagFromOwnContact = yield* outsider.contacts
            .removeTag({
              params: {
                ...params,
                contactId: own.contactId,
                tagId: target.tagId,
              },
            })
            .pipe(Effect.flip);

          const removeOwnTagFromForeignContact = yield* outsider.contacts
            .removeTag({
              params: {
                ...params,
                contactId: target.contactId,
                tagId: own.tagId,
              },
            })
            .pipe(Effect.flip);

          const bulkAttachForeignTag = yield* outsider.contacts
            .attachTags({
              params,
              payload: {
                contactIds: [own.contactId],
                tagIds: [target.tagId],
              },
            })
            .pipe(Effect.flip);

          const bulkAttachForeignContact = yield* outsider.contacts
            .attachTags({
              params,
              payload: {
                contactIds: [target.contactId],
                tagIds: [own.tagId],
              },
            })
            .pipe(Effect.flip);

          const bulkDetachForeignTag = yield* outsider.contacts
            .detachTags({
              params,
              payload: {
                contactIds: [own.contactId],
                tagIds: [target.tagId],
              },
            })
            .pipe(Effect.flip);

          const bulkDetachForeignContact = yield* outsider.contacts
            .detachTags({
              params,
              payload: {
                contactIds: [target.contactId],
                tagIds: [own.tagId],
              },
            })
            .pipe(Effect.flip);

          const recordEventForForeignContact = yield* outsider.events
            .create({
              params,
              payload: {
                contactId: target.contactId,
                name: "cross_org_probe",
              },
            })
            .pipe(Effect.flip);

          const listEventsForForeignContact = yield* outsider.events
            .listForContact({
              params: { ...params, contactId: target.contactId },
              query: {},
            })
            .pipe(Effect.flip);

          assert.strictEqual(getForeignTag._tag, "TagNotFound");
          assert.strictEqual(updateForeignTag._tag, "TagNotFound");
          assert.strictEqual(removeForeignTag._tag, "TagNotFound");
          assert.strictEqual(listFilteredByForeignTag._tag, "TagNotFound");
          assert.strictEqual(exportFilteredByForeignTag._tag, "TagNotFound");
          assert.strictEqual(addForeignTagToOwnContact._tag, "TagNotFound");
          assert.strictEqual(addOwnTagToForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            removeForeignTagFromOwnContact._tag,
            "TagNotFound"
          );
          assert.strictEqual(
            removeOwnTagFromForeignContact._tag,
            "ContactNotFound"
          );
          assert.strictEqual(bulkAttachForeignTag._tag, "TagNotFound");
          assert.strictEqual(bulkAttachForeignContact._tag, "ContactNotFound");
          assert.strictEqual(bulkDetachForeignTag._tag, "TagNotFound");
          assert.strictEqual(bulkDetachForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            recordEventForForeignContact._tag,
            "ContactNotFound"
          );
          assert.strictEqual(
            listEventsForForeignContact._tag,
            "ContactNotFound"
          );

          const ownerContactEvents = yield* owner.events.listForContact({
            params: {
              contactId: target.contactId,
              organizationId: target.organizationId,
            },
            query: {},
          });

          assert.strictEqual(ownerContactEvents.total, 0);

          const ownTags = yield* outsider.tags.list({ params });
          assert.deepStrictEqual(
            ownTags.map((tag) => [tag.id, tag.contactCount]),
            [[own.tagId, 0]]
          );

          const ownerTag = yield* owner.tags.get({
            params: {
              organizationId: target.organizationId,
              tagId: target.tagId,
            },
          });

          assert.strictEqual(ownerTag.name, "VIP");
          assert.strictEqual(ownerTag.contactCount, 0);
        })
    );

    test.effect(
      "never reaches another Organization's Segments, or foreign listId/tagId inside Segment rules and Campaign targeting",
      () =>
        Effect.gen(function* foreignSegments() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };

          const getForeign = yield* outsider.segments
            .get({ params: { ...params, segmentId: target.segmentId } })
            .pipe(Effect.flip);

          const updateForeign = yield* outsider.segments
            .update({
              params: { ...params, segmentId: target.segmentId },
              payload: {
                definition: {
                  match: "all",
                  rules: [{ kind: "opted_out", operator: "eq", value: false }],
                },
                name: "Hijacked",
              },
            })
            .pipe(Effect.flip);

          const removeForeign = yield* outsider.segments
            .remove({ params: { ...params, segmentId: target.segmentId } })
            .pipe(Effect.flip);

          const contactsForeign = yield* outsider.segments
            .contacts({
              params: { ...params, segmentId: target.segmentId },
              query: {},
            })
            .pipe(Effect.flip);

          const createWithForeignList = yield* outsider.segments
            .create({
              params,
              payload: {
                definition: {
                  match: "all",
                  rules: [
                    {
                      kind: "list_subscription",
                      listId: target.listId,
                      operator: "subscribed",
                    },
                  ],
                },
                name: "Cross-tenant list rule",
              },
            })
            .pipe(Effect.flip);

          const createWithForeignTag = yield* outsider.segments
            .create({
              params,
              payload: {
                definition: {
                  match: "all",
                  rules: [
                    { kind: "tag", operator: "has", tagId: target.tagId },
                  ],
                },
                name: "Cross-tenant tag rule",
              },
            })
            .pipe(Effect.flip);

          const previewWithForeignList = yield* outsider.segments
            .preview({
              params,
              payload: {
                definition: {
                  match: "all",
                  rules: [
                    {
                      kind: "list_subscription",
                      listId: target.listId,
                      operator: "subscribed",
                    },
                  ],
                },
              },
              query: {},
            })
            .pipe(Effect.flip);

          const previewWithForeignTag = yield* outsider.segments
            .preview({
              params,
              payload: {
                definition: {
                  match: "all",
                  rules: [
                    { kind: "tag", operator: "has", tagId: target.tagId },
                  ],
                },
              },
              query: {},
            })
            .pipe(Effect.flip);

          const updateWithForeignList = yield* outsider.segments
            .update({
              params: { ...params, segmentId: own.segmentId },
              payload: {
                definition: {
                  match: "all",
                  rules: [
                    {
                      kind: "group",
                      match: "any",
                      rules: [
                        {
                          kind: "list_subscription",
                          listId: target.listId,
                          operator: "subscribed",
                        },
                      ],
                    },
                  ],
                },
                name: "Updated with foreign list",
              },
            })
            .pipe(Effect.flip);

          const campaignCreateWithForeignSegment = yield* outsider.campaigns
            .create({
              params,
              payload: {
                ...intruderCampaign,
                providerConnectionId: own.providerConnectionId,
                segmentIds: [target.segmentId],
              },
            })
            .pipe(Effect.flip);

          const campaignCreateWithForeignExcludedSegment =
            yield* outsider.campaigns
              .create({
                params,
                payload: {
                  ...intruderCampaign,
                  excludedSegmentIds: [target.segmentId],
                  listIds: [own.listId],
                  providerConnectionId: own.providerConnectionId,
                },
              })
              .pipe(Effect.flip);

          const campaignUpdateWithForeignSegment = yield* outsider.campaigns
            .update({
              params: { ...params, campaignId: own.campaignId },
              payload: {
                ...intruderCampaign,
                providerConnectionId: own.providerConnectionId,
                segmentIds: [target.segmentId],
              },
            })
            .pipe(Effect.flip);

          const countWithForeignSegment = yield* outsider.campaigns
            .countRecipients({
              params,
              query: { segmentIds: [target.segmentId] },
            })
            .pipe(Effect.flip);

          assert.strictEqual(getForeign._tag, "SegmentNotFound");
          assert.strictEqual(updateForeign._tag, "SegmentNotFound");
          assert.strictEqual(removeForeign._tag, "SegmentNotFound");
          assert.strictEqual(contactsForeign._tag, "SegmentNotFound");
          assert.strictEqual(createWithForeignList._tag, "ListNotFound");
          assert.strictEqual(createWithForeignTag._tag, "TagNotFound");
          assert.strictEqual(previewWithForeignList._tag, "ListNotFound");
          assert.strictEqual(previewWithForeignTag._tag, "TagNotFound");
          assert.strictEqual(updateWithForeignList._tag, "ListNotFound");
          assert.strictEqual(
            campaignCreateWithForeignSegment._tag,
            "SegmentNotFound"
          );
          assert.strictEqual(
            campaignCreateWithForeignExcludedSegment._tag,
            "SegmentNotFound"
          );
          assert.strictEqual(
            campaignUpdateWithForeignSegment._tag,
            "SegmentNotFound"
          );
          assert.strictEqual(countWithForeignSegment._tag, "SegmentNotFound");
        })
    );

    test.effect(
      "never reaches another Organization's Sending Domains from its own",
      () =>
        Effect.gen(function* foreignSendingDomain() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);

          const foreign = {
            organizationId: own.organizationId,
            sendingDomainId: target.sendingDomainId,
          };

          const refusals = yield* Effect.all([
            outsider.sendingDomains.get({ params: foreign }).pipe(Effect.flip),
            outsider.sendingDomains
              .check({ params: foreign })
              .pipe(Effect.flip),
            outsider.sendingDomains
              .remove({ params: foreign })
              .pipe(Effect.flip),
          ]);

          const ownDomains = yield* outsider.sendingDomains.list({
            params: { organizationId: own.organizationId },
          });

          assert.deepStrictEqual(
            refusals.map((refusal) => refusal._tag),
            [
              "SendingDomainNotFound",
              "SendingDomainNotFound",
              "SendingDomainNotFound",
            ]
          );
          assert.deepStrictEqual(
            ownDomains.map((domain) => domain.id),
            [own.sendingDomainId]
          );
        })
    );

    test.effect(
      "never reaches another Organization's Suppressions from its own",
      () =>
        Effect.gen(function* foreignSuppression() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };

          const removal = yield* outsider.suppressions
            .remove({
              params: { ...params, suppressionId: target.suppressionId },
            })
            .pipe(Effect.flip);

          const ownList = yield* outsider.suppressions.list({
            params,
            query: {},
          });

          const targetList = yield* owner.suppressions.list({
            params: { organizationId: target.organizationId },
            query: {},
          });

          assert.strictEqual(removal._tag, "SuppressionNotFound");
          assert.deepStrictEqual(
            ownList.suppressions.map((suppression) => suppression.id),
            [own.suppressionId]
          );
          assert.deepStrictEqual(
            targetList.suppressions.map((suppression) => suppression.id),
            [target.suppressionId]
          );
        })
    );

    test.effect(
      "never unsubscribes or opts out a Contact through a link that mixes in another Organization's IDs",
      () =>
        Effect.gen(function* foreignUnsubscribe() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);

          const mixed = [
            [own.organizationId, target.campaignId, target.contactId],
            [own.organizationId, own.campaignId, target.contactId],
            [own.organizationId, target.campaignId, own.contactId],
            [target.organizationId, own.campaignId, target.contactId],
          ];

          for (const ids of mixed) {
            const token = yield* unsubscribeToken(ids);

            const { page, statuses } = yield* unsubscribeRequests(token);

            assert.deepStrictEqual(statuses, [404, 404, 404], ids.join("."));
            assert.notInclude(page, target.contactEmail);
            assert.notInclude(page, own.contactEmail);
          }

          for (const data of [target, own]) {
            const token = yield* unsubscribeToken([
              data.organizationId,
              data.campaignId,
              data.contactId,
            ]);

            const { page, statuses } = yield* unsubscribeRequests(token);

            assert.deepStrictEqual(statuses, [200, 200, 200]);
            assert.include(page, "Unsubscribe from Weekly news?");
            assert.include(page, data.contactEmail);
          }
        })
    );

    test.effect(
      "never shows or changes a Contact's preferences through a link that mixes in another Organization's IDs",
      () =>
        Effect.gen(function* foreignPreferences() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);

          for (const ids of [
            [own.organizationId, target.contactId],
            [target.organizationId, own.contactId],
          ]) {
            const token = yield* preferencesToken(ids);

            const { page, statuses } = yield* preferencesRequests(
              token,
              target.listId
            );

            assert.deepStrictEqual(
              statuses,
              [404, 404, 404, 404],
              ids.join(".")
            );
            assert.notInclude(page, target.contactEmail);
            assert.notInclude(page, own.contactEmail);
          }

          const targetToken = yield* preferencesToken([
            target.organizationId,
            target.contactId,
          ]);

          const { page, statuses } = yield* preferencesRequests(
            targetToken,
            target.listId
          );

          assert.deepStrictEqual(statuses, [200, 303, 303, 303]);
          assert.include(page, target.contactEmail);
          assert.include(page, "Weekly news");
          assert.include(page, "You get these");
        })
    );

    test.effect(
      "never shows or confirms a Subscription through a confirmation link that mixes in another Organization's IDs",
      () =>
        Effect.gen(function* foreignConfirmation() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);

          const targetDoiList = yield* owner.lists.create({
            params: { organizationId: target.organizationId },
            payload: { doubleOptIn: true, name: "Target DOI" },
          });

          const ownDoiList = yield* outsider.lists.create({
            params: { organizationId: own.organizationId },
            payload: { doubleOptIn: true, name: "Own DOI" },
          });

          const targetPending = yield* owner.contacts.create({
            params: { organizationId: target.organizationId },
            payload: {
              email: "pending-target@example.com",
              listIds: [targetDoiList.id],
            },
          });

          const ownPending = yield* outsider.contacts.create({
            params: { organizationId: own.organizationId },
            payload: {
              email: "pending-own@example.com",
              listIds: [ownDoiList.id],
            },
          });

          const mixed = [
            [own.organizationId, targetDoiList.id, targetPending.id],
            [own.organizationId, ownDoiList.id, targetPending.id],
            [own.organizationId, targetDoiList.id, ownPending.id],
            [target.organizationId, ownDoiList.id, targetPending.id],
          ];

          for (const ids of mixed) {
            const token = yield* confirmationToken(ids);

            const { page, statuses } = yield* confirmationRequests(token);

            assert.deepStrictEqual(statuses, [404, 404], ids.join("."));
            assert.notInclude(page, targetPending.email);
            assert.notInclude(page, ownPending.email);
          }

          const targetBeforeControl = yield* owner.contacts.get({
            params: {
              contactId: targetPending.id,
              organizationId: target.organizationId,
            },
          });

          assert.strictEqual(
            targetBeforeControl.subscriptions.find(
              (sub) => sub.listId === targetDoiList.id
            )?.status,
            "pending"
          );

          const validToken = yield* confirmationToken([
            target.organizationId,
            targetDoiList.id,
            targetPending.id,
          ]);

          const validResult = yield* confirmationRequests(validToken);

          assert.deepStrictEqual(validResult.statuses, [200, 303]);
          assert.include(
            validResult.page,
            "Confirm your subscription to Target DOI?"
          );
          assert.include(validResult.page, targetPending.email);

          const targetAfterControl = yield* owner.contacts.get({
            params: {
              contactId: targetPending.id,
              organizationId: target.organizationId,
            },
          });

          assert.strictEqual(
            targetAfterControl.subscriptions.find(
              (sub) => sub.listId === targetDoiList.id
            )?.status,
            "subscribed"
          );
        })
    );

    test.effect(
      "never reaches another Organization's Campaigns, Lists or Provider Connections from its own",
      () =>
        Effect.gen(function* foreignCampaigns() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };
          const ownCampaign = { ...params, campaignId: own.campaignId };
          const foreign = { ...params, campaignId: target.campaignId };

          const draft = {
            ...intruderCampaign,
            excludedListIds: [],
            listIds: [own.listId],
            providerConnectionId: own.providerConnectionId,
          };

          const toForeignList = yield* outsider.campaigns
            .create({
              params,
              payload: { ...draft, listIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const leavingOutForeignList = yield* outsider.campaigns
            .create({
              params,
              payload: { ...draft, excludedListIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const countingForeignList = yield* outsider.campaigns
            .countRecipients({
              params,
              query: { excludedListIds: [], listIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const countingExcludingForeignList = yield* outsider.campaigns
            .countRecipients({
              params,
              query: {
                excludedListIds: [target.listId],
                listIds: [own.listId],
              },
            })
            .pipe(Effect.flip);

          const throughForeignConnection = yield* outsider.campaigns
            .create({
              params,
              payload: {
                ...draft,
                providerConnectionId: target.providerConnectionId,
              },
            })
            .pipe(Effect.flip);

          const updateToForeignList = yield* outsider.campaigns
            .update({
              params: ownCampaign,
              payload: { ...draft, listIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const updateLeavingOutForeignList = yield* outsider.campaigns
            .update({
              params: ownCampaign,
              payload: { ...draft, excludedListIds: [target.listId] },
            })
            .pipe(Effect.flip);

          const updateThroughForeignConnection = yield* outsider.campaigns
            .update({
              params: ownCampaign,
              payload: {
                ...draft,
                providerConnectionId: target.providerConnectionId,
              },
            })
            .pipe(Effect.flip);

          const read = yield* outsider.campaigns
            .get({ params: foreign })
            .pipe(Effect.flip);

          const report = yield* outsider.campaigns
            .report({ params: foreign })
            .pipe(Effect.flip);

          const edit = yield* outsider.campaigns
            .update({ params: foreign, payload: draft })
            .pipe(Effect.flip);

          const deleted = yield* outsider.campaigns
            .delete({ params: foreign })
            .pipe(Effect.flip);

          const duplicated = yield* outsider.campaigns
            .duplicate({ params: foreign })
            .pipe(Effect.flip);

          const sent = yield* outsider.campaigns
            .send({ params: foreign })
            .pipe(Effect.flip);

          const scheduled = yield* outsider.campaigns
            .schedule({ params: foreign, payload: intruderSchedule })
            .pipe(Effect.flip);

          const cancelled = yield* outsider.campaigns
            .cancelSchedule({ params: foreign })
            .pipe(Effect.flip);

          const stoppedOrResumed = yield* Effect.all([
            outsider.campaigns.pause({ params: foreign }).pipe(Effect.flip),
            outsider.campaigns.resume({ params: foreign }).pipe(Effect.flip),
            outsider.campaigns.cancel({ params: foreign }).pipe(Effect.flip),
          ]);

          const previewForeign = yield* outsider.campaigns
            .preview({ params: foreign, payload: {} })
            .pipe(Effect.flip);

          const testSendForeign = yield* outsider.campaigns
            .testSend({ params: foreign, payload: {} })
            .pipe(Effect.flip);

          assert.strictEqual(toForeignList._tag, "ListNotFound");
          assert.strictEqual(leavingOutForeignList._tag, "ListNotFound");
          assert.strictEqual(countingForeignList._tag, "ListNotFound");
          assert.strictEqual(countingExcludingForeignList._tag, "ListNotFound");
          assert.strictEqual(
            throughForeignConnection._tag,
            "ProviderConnectionNotFound"
          );
          assert.strictEqual(updateToForeignList._tag, "ListNotFound");
          assert.strictEqual(updateLeavingOutForeignList._tag, "ListNotFound");
          assert.strictEqual(
            updateThroughForeignConnection._tag,
            "ProviderConnectionNotFound"
          );

          const ownAfter = yield* outsider.campaigns.get({
            params: ownCampaign,
          });

          assert.deepStrictEqual(ownAfter.listIds, [own.listId]);
          assert.deepStrictEqual(ownAfter.excludedListIds, []);
          assert.strictEqual(
            ownAfter.providerConnectionId,
            own.providerConnectionId
          );
          assert.strictEqual(read._tag, "CampaignNotFound");
          assert.strictEqual(report._tag, "CampaignNotFound");
          assert.strictEqual(edit._tag, "CampaignNotFound");
          assert.strictEqual(deleted._tag, "CampaignNotFound");
          assert.strictEqual(duplicated._tag, "CampaignNotFound");
          assert.strictEqual(sent._tag, "CampaignNotFound");
          assert.strictEqual(scheduled._tag, "CampaignNotFound");
          assert.strictEqual(cancelled._tag, "CampaignNotFound");
          assert.deepStrictEqual(
            stoppedOrResumed.map((error) => error._tag),
            ["CampaignNotFound", "CampaignNotFound", "CampaignNotFound"]
          );
          assert.strictEqual(previewForeign._tag, "CampaignNotFound");
          assert.strictEqual(testSendForeign._tag, "CampaignNotFound");
          assert.deepStrictEqual(
            (yield* outsider.campaigns.list({
              params,
              query: {},
            })).campaigns.map((campaign) => campaign.id),
            [own.campaignId]
          );
          assert.strictEqual(
            (yield* owner.campaigns.get({
              params: {
                campaignId: target.campaignId,
                organizationId: target.organizationId,
              },
            })).status,
            "draft"
          );
        })
    );

    test.effect(
      "never changes or removes another Organization's members or invitations from its own",
      () =>
        Effect.gen(function* foreignMembersAndInvitations() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };

          const outbox = yield* SystemMailerOutbox;
          const sentBefore = (yield* outbox.sent).length;

          const roleChange = yield* outsider.members
            .updateRole({
              params: { ...params, memberId: target.memberId },
              payload: { role: "member" },
            })
            .pipe(Effect.flip);

          const remove = yield* outsider.members
            .remove({
              params: { ...params, memberId: target.memberId },
            })
            .pipe(Effect.flip);

          const resend = yield* outsider.invitations
            .resend({
              params: { ...params, invitationId: target.invitationId },
            })
            .pipe(Effect.flip);

          const revoke = yield* outsider.invitations
            .revoke({
              params: { ...params, invitationId: target.invitationId },
            })
            .pipe(Effect.flip);

          assert.strictEqual(roleChange._tag, "MemberNotFound");
          assert.strictEqual(remove._tag, "MemberNotFound");
          assert.strictEqual(resend._tag, "InvitationNotFound");
          assert.strictEqual(revoke._tag, "InvitationNotFound");
          assert.strictEqual((yield* outbox.sent).length, sentBefore);

          const targetMembers = yield* owner.members.list({
            params: { organizationId: target.organizationId },
          });

          assert.strictEqual(targetMembers[0]?.role, "owner");

          const targetInvitations = yield* owner.invitations.list({
            params: { organizationId: target.organizationId },
          });

          assert.deepStrictEqual(
            targetInvitations.map((item) => item.id),
            [target.invitationId]
          );
        })
    );

    test.effect(
      "never reaches another Organization's Contacts or custom fields from its own",
      () =>
        Effect.gen(function* foreignContactsAndFields() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };

          yield* owner.contactFields.create({
            params: { organizationId: target.organizationId },
            payload: { key: "secret_tier", name: "Secret Tier", type: "text" },
          });

          const getForeignContact = yield* outsider.contacts
            .get({ params: { ...params, contactId: target.contactId } })
            .pipe(Effect.flip);

          const updateForeignContact = yield* outsider.contacts
            .update({
              params: { ...params, contactId: target.contactId },
              payload: {
                email: "tampered@example.com",
                fields: { company: "Tampered" },
              },
            })
            .pipe(Effect.flip);

          const unsubscribeForeignContactOwnList = yield* outsider.contacts
            .unsubscribe({
              params: {
                ...params,
                contactId: target.contactId,
                listId: own.listId,
              },
            })
            .pipe(Effect.flip);

          const unsubscribeOwnContactForeignList = yield* outsider.contacts
            .unsubscribe({
              params: {
                ...params,
                contactId: own.contactId,
                listId: target.listId,
              },
            })
            .pipe(Effect.flip);

          const unsubscribeForeignPair = yield* outsider.contacts
            .unsubscribe({
              params: {
                ...params,
                contactId: target.contactId,
                listId: target.listId,
              },
            })
            .pipe(Effect.flip);

          const removeForeignContact = yield* outsider.contacts
            .remove({
              params: { ...params, contactId: target.contactId },
            })
            .pipe(Effect.flip);

          const consentEventsForeignContact = yield* outsider.contacts
            .consentEvents({
              params: { ...params, contactId: target.contactId },
            })
            .pipe(Effect.flip);

          const exportForeignContact = yield* outsider.contacts
            .exportContact({
              params: { ...params, contactId: target.contactId },
            })
            .pipe(Effect.flip);

          const getForeignField = yield* outsider.contactFields
            .get({
              params: { ...params, contactFieldId: target.contactFieldId },
            })
            .pipe(Effect.flip);

          const updateForeignField = yield* outsider.contactFields
            .update({
              params: { ...params, contactFieldId: target.contactFieldId },
              payload: { name: "Tampered" },
            })
            .pipe(Effect.flip);

          const removeForeignField = yield* outsider.contactFields
            .remove({
              params: { ...params, contactFieldId: target.contactFieldId },
            })
            .pipe(Effect.flip);

          const filterByForeignFieldKey = yield* outsider.contacts
            .list({
              params,
              query: { fieldKey: "secret_tier", fieldValue: "gold" },
            })
            .pipe(Effect.flip);

          const searchForeignEmail = yield* outsider.contacts.list({
            params,
            query: { search: target.contactEmail },
          });

          assert.strictEqual(getForeignContact._tag, "ContactNotFound");
          assert.strictEqual(updateForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            unsubscribeForeignContactOwnList._tag,
            "ContactNotFound"
          );
          assert.strictEqual(
            unsubscribeOwnContactForeignList._tag,
            "ListNotFound"
          );
          assert.strictEqual(unsubscribeForeignPair._tag, "ContactNotFound");
          assert.strictEqual(removeForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            consentEventsForeignContact._tag,
            "ContactNotFound"
          );
          assert.strictEqual(exportForeignContact._tag, "ContactNotFound");
          assert.strictEqual(getForeignField._tag, "ContactFieldNotFound");
          assert.strictEqual(updateForeignField._tag, "ContactFieldNotFound");
          assert.strictEqual(removeForeignField._tag, "ContactFieldNotFound");
          assert.strictEqual(
            filterByForeignFieldKey._tag,
            "ContactFieldNotFound"
          );
          assert.strictEqual(searchForeignEmail.total, 0);

          const ownerContact = yield* owner.contacts.get({
            params: {
              contactId: target.contactId,
              organizationId: target.organizationId,
            },
          });

          assert.strictEqual(ownerContact.email, target.contactEmail);
          assert.deepStrictEqual(ownerContact.fields, { company: "Acme" });
          assert.strictEqual(
            ownerContact.subscriptions.find(
              (sub) => sub.listId === target.listId
            )?.status,
            "subscribed"
          );
        })
    );

    test.effect(
      "refuses foreign Contact import IDs, foreign target Lists, and foreign custom field keys",
      () =>
        Effect.gen(function* foreignContactImports() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };

          yield* owner.contactFields.create({
            params: { organizationId: target.organizationId },
            payload: { key: "owner_only", name: "Owner Only", type: "text" },
          });

          const getForeignImport = yield* outsider.contactImports
            .get({ params: { ...params, importId: target.contactImportId } })
            .pipe(Effect.flip);

          const startForeignImport = yield* outsider.contactImports
            .start({
              params: { ...params, importId: target.contactImportId },
              payload: {
                listIds: [own.listId],
                mapping: { emailColumn: 0, fields: {} },
              },
            })
            .pipe(Effect.flip);

          const skippedForeignImport = yield* outsider.contactImports
            .skippedRows({
              params: { ...params, importId: target.contactImportId },
              query: {},
            })
            .pipe(Effect.flip);

          const estimateForeignImport = yield* outsider.contactImports
            .verificationEstimate({
              params: { ...params, importId: target.contactImportId },
              query: { emailColumn: 0 },
            })
            .pipe(Effect.flip);

          const startWithForeignList = yield* outsider.contactImports
            .start({
              params: { ...params, importId: own.contactImportId },
              payload: {
                listIds: [target.listId],
                mapping: { emailColumn: 0, fields: {} },
              },
            })
            .pipe(Effect.flip);

          const startWithForeignField = yield* outsider.contactImports
            .start({
              params: { ...params, importId: own.contactImportId },
              payload: {
                listIds: [own.listId],
                mapping: { emailColumn: 0, fields: { owner_only: 1 } },
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(getForeignImport._tag, "ContactImportNotFound");
          assert.strictEqual(startForeignImport._tag, "ContactImportNotFound");
          assert.strictEqual(
            skippedForeignImport._tag,
            "ContactImportNotFound"
          );
          assert.strictEqual(
            estimateForeignImport._tag,
            "ContactImportNotFound"
          );
          assert.strictEqual(startWithForeignList._tag, "ListNotFound");
          assert.strictEqual(
            startWithForeignField._tag,
            "InvalidContactImportMapping"
          );
        })
    );

    test.effect(
      "refuses foreign Contact IDs in Campaign preview and test-send",
      () =>
        Effect.gen(function* foreignPreviewAndTestSendContacts() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);

          const previewWithForeignContact = yield* outsider.campaigns
            .preview({
              params: {
                campaignId: own.campaignId,
                organizationId: own.organizationId,
              },
              payload: { contactId: target.contactId },
            })
            .pipe(Effect.flip);

          const testSendWithForeignContact = yield* outsider.campaigns
            .testSend({
              params: {
                campaignId: own.campaignId,
                organizationId: own.organizationId,
              },
              payload: { contactId: target.contactId },
            })
            .pipe(Effect.flip);

          assert.strictEqual(previewWithForeignContact._tag, "ContactNotFound");
          assert.strictEqual(
            testSendWithForeignContact._tag,
            "ContactNotFound"
          );
        })
    );

    test.effect(
      "never revokes another Organization's API keys or removes/serves its images from its own",
      () =>
        Effect.gen(function* foreignApiKeysAndImages() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const params = { organizationId: own.organizationId };
          const fetch = yield* AppFetch;

          const revokeForeignKey = yield* outsider.apiKeys
            .revoke({ params: { ...params, apiKeyId: target.apiKeyId } })
            .pipe(Effect.flip);

          const removeForeignImage = yield* outsider.images
            .remove({ params: { ...params, imageId: target.imageId } })
            .pipe(Effect.flip);

          const mixedImageResponse = yield* Effect.promise(() =>
            fetch(`${APP_URL}/images/${own.organizationId}/${target.imageId}`)
          );

          const validImageResponse = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/images/${target.organizationId}/${target.imageId}`
            )
          );

          assert.strictEqual(revokeForeignKey._tag, "ApiKeyNotFound");
          assert.strictEqual(removeForeignImage._tag, "ImageNotFound");
          assert.strictEqual(mixedImageResponse.status, 404);
          assert.strictEqual(validImageResponse.status, 200);
          assert.strictEqual(
            validImageResponse.headers.get("x-content-type-options"),
            "nosniff"
          );

          const ownerKeys = yield* owner.apiKeys.list({
            params: { organizationId: target.organizationId },
          });

          assert.strictEqual(ownerKeys[0]?.id, target.apiKeyId);
          assert.isNull(ownerKeys[0]?.revokedAt);

          const ownerImages = yield* owner.images.list({
            params: { organizationId: target.organizationId },
            query: {},
          });

          assert.deepStrictEqual(
            ownerImages.items.map((image) => image.id),
            [target.imageId]
          );

          const getForeignTemplate = yield* Effect.flip(
            outsider.templates.get({
              params: {
                organizationId: own.organizationId,
                templateId: target.templateId,
              },
            })
          );

          const updateForeignTemplate = yield* Effect.flip(
            outsider.templates.update({
              params: {
                organizationId: own.organizationId,
                templateId: target.templateId,
              },
              payload: {
                format: "html",
                html: "<p>Hijacked</p>",
                name: "Hijacked",
              },
            })
          );

          const removeForeignTemplate = yield* Effect.flip(
            outsider.templates.remove({
              params: {
                organizationId: own.organizationId,
                templateId: target.templateId,
              },
            })
          );

          const campaignFromForeignTemplate = yield* Effect.flip(
            outsider.templates.createCampaign({
              params: {
                organizationId: own.organizationId,
                templateId: target.templateId,
              },
              payload: {
                excludedListIds: [],
                from: { email: "intruder@example.com" },
                listIds: [own.listId],
                providerConnectionId: own.providerConnectionId,
                subject: "Hijacked",
              },
            })
          );

          const campaignFromOwnTemplateWithForeignList = yield* Effect.flip(
            outsider.templates.createCampaign({
              params: {
                organizationId: own.organizationId,
                templateId: own.templateId,
              },
              payload: {
                excludedListIds: [],
                from: { email: "intruder@example.com" },
                listIds: [target.listId],
                providerConnectionId: own.providerConnectionId,
                subject: "Foreign list",
              },
            })
          );

          const campaignFromOwnTemplateWithForeignConnection =
            yield* Effect.flip(
              outsider.templates.createCampaign({
                params: {
                  organizationId: own.organizationId,
                  templateId: own.templateId,
                },
                payload: {
                  excludedListIds: [],
                  from: { email: "intruder@example.com" },
                  listIds: [own.listId],
                  providerConnectionId: target.providerConnectionId,
                  subject: "Foreign connection",
                },
              })
            );

          assert.strictEqual(getForeignTemplate._tag, "TemplateNotFound");
          assert.strictEqual(updateForeignTemplate._tag, "TemplateNotFound");
          assert.strictEqual(removeForeignTemplate._tag, "TemplateNotFound");
          assert.strictEqual(
            campaignFromForeignTemplate._tag,
            "TemplateNotFound"
          );
          assert.strictEqual(
            campaignFromOwnTemplateWithForeignList._tag,
            "ListNotFound"
          );
          assert.strictEqual(
            campaignFromOwnTemplateWithForeignConnection._tag,
            "ProviderConnectionNotFound"
          );
        })
    );

    test.effect(
      "never records open or click tracking events when a signed token mixes another Organization's IDs",
      () =>
        Effect.gen(function* foreignTrackingTokens() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;
          const target = yield* ownedData(owner);
          const own = yield* ownedData(outsider);
          const fetch = yield* AppFetch;
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            insert into campaign_recipients (organization_id, campaign_id, contact_id, email, batch, status)
            values
              (${target.organizationId}, ${target.campaignId}, ${target.contactId}, ${target.contactEmail}, 0, 'sent'),
              (${own.organizationId}, ${own.campaignId}, ${own.contactId}, ${own.contactEmail}, 0, 'sent')
          `;

          const mixed = [
            {
              campaignId: target.campaignId,
              contactId: target.contactId,
              organizationId: own.organizationId,
            },
            {
              campaignId: own.campaignId,
              contactId: target.contactId,
              organizationId: own.organizationId,
            },
            {
              campaignId: target.campaignId,
              contactId: own.contactId,
              organizationId: own.organizationId,
            },
            {
              campaignId: own.campaignId,
              contactId: target.contactId,
              organizationId: target.organizationId,
            },
          ];

          const tokenLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          for (const ids of mixed) {
            const openToken = yield* signOpenToken(ids).pipe(
              Effect.provide(tokenLayer)
            );

            const clickToken = yield* signClickToken({
              ...ids,
              url: "https://example.com/cross-org",
            }).pipe(Effect.provide(tokenLayer));

            const openResponse = yield* Effect.promise(() =>
              fetch(`${APP_URL}/t/o?token=${encodeURIComponent(openToken)}`)
            );

            const clickResponse = yield* Effect.promise(() =>
              fetch(`${APP_URL}/t/c?token=${encodeURIComponent(clickToken)}`, {
                redirect: "manual",
              })
            );

            assert.strictEqual(openResponse.status, 200);
            assert.strictEqual(
              openResponse.headers.get("content-security-policy"),
              API_CSP
            );
            assert.strictEqual(
              openResponse.headers.get("x-content-type-options"),
              "nosniff"
            );
            assert.strictEqual(
              openResponse.headers.get("x-frame-options"),
              "DENY"
            );
            assert.strictEqual(
              openResponse.headers.get("referrer-policy"),
              "no-referrer"
            );
            assert.strictEqual(clickResponse.status, 302);
            assertPublicPageHeaders(clickResponse.headers);
          }

          const events = yield* sql<{ readonly count: string }>`
            select count(*)::text as count
            from delivery_events
            where organization_id in (${own.organizationId}, ${target.organizationId})
              and kind in ('opened', 'clicked')
          `;

          const totals = yield* sql<{ readonly count: string }>`
            select count(*)::text as count
            from campaign_totals
            where organization_id in (${own.organizationId}, ${target.organizationId})
              and (opened > 0 or clicked > 0)
          `;

          const engagement = yield* sql<{ readonly count: string }>`
            select count(*)::text as count
            from contact_engagement
            where organization_id in (${own.organizationId}, ${target.organizationId})
              and (opened_count > 0 or clicked_count > 0)
          `;

          assert.strictEqual(events[0]?.count, "0");
          assert.strictEqual(totals[0]?.count, "0");
          assert.strictEqual(engagement[0]?.count, "0");

          const validOpenToken = yield* signOpenToken({
            campaignId: target.campaignId,
            contactId: target.contactId,
            organizationId: target.organizationId,
          }).pipe(Effect.provide(tokenLayer));

          const validClickToken = yield* signClickToken({
            campaignId: target.campaignId,
            contactId: target.contactId,
            organizationId: target.organizationId,
            url: "https://example.com/cross-org",
          }).pipe(Effect.provide(tokenLayer));

          const validOpenResponse = yield* Effect.promise(() =>
            fetch(`${APP_URL}/t/o?token=${encodeURIComponent(validOpenToken)}`)
          );

          const validClickResponse = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/t/c?token=${encodeURIComponent(validClickToken)}`,
              { redirect: "manual" }
            )
          );

          assert.strictEqual(validOpenResponse.status, 200);
          assert.strictEqual(
            validOpenResponse.headers.get("content-security-policy"),
            API_CSP
          );
          assert.strictEqual(validClickResponse.status, 302);
          assert.strictEqual(
            validClickResponse.headers.get("location"),
            "https://example.com/cross-org"
          );
          assertPublicPageHeaders(validClickResponse.headers);

          const recordedEvents = yield* sql<{
            readonly count: string;
            readonly kind: string;
          }>`
            select kind, count(*)::text as count
            from delivery_events
            where organization_id = ${target.organizationId}
              and campaign_id = ${target.campaignId}
              and contact_id = ${target.contactId}
              and kind in ('opened', 'clicked')
            group by kind
            order by kind
          `;

          assert.deepStrictEqual(recordedEvents, [
            { count: "1", kind: "clicked" },
            { count: "1", kind: "opened" },
          ]);
        })
    );

    test.effect(
      "rejects mixed-Organization ses-notifications signed tokens with 404",
      () =>
        Effect.gen(function* foreignSesNotificationTokens() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;

          const targetOrg = yield* owner.organizations.create({
            payload: { name: "SES Target Org" },
          });

          const ownOrg = yield* outsider.organizations.create({
            payload: { name: "SES Own Org" },
          });

          const targetConn = yield* owner.providerConnections.create({
            params: { organizationId: targetOrg.id },
            payload: SES_ACCOUNT,
          });

          const ownConn = yield* outsider.providerConnections.create({
            params: { organizationId: ownOrg.id },
            payload: SES_ACCOUNT,
          });

          const tokenLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          const mixedPairs = [
            `${ownOrg.id}.${targetConn.id}`,
            `${targetOrg.id}.${ownConn.id}`,
          ];

          for (const payload of mixedPairs) {
            const token = yield* Effect.gen(function* signSesToken() {
              const tokens = yield* SignedTokens;

              return yield* tokens.sign("ses-notifications", payload);
            }).pipe(Effect.provide(tokenLayer));

            const status = yield* postSignedSns(
              `${APP_URL}/api/webhooks/ses?token=${encodeURIComponent(token)}`,
              notification(sesBounce("ses-cross-org", "Permanent"))
            );

            assert.strictEqual(status, 404);
          }

          const validToken = yield* Effect.gen(function* signValidSesToken() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(
              "ses-notifications",
              `${targetOrg.id}.${targetConn.id}`
            );
          }).pipe(Effect.provide(tokenLayer));

          const validStatus = yield* postSignedSns(
            `${APP_URL}/api/webhooks/ses?token=${encodeURIComponent(validToken)}`,
            notification(sesBounce("ses-cross-org-valid", "Permanent"))
          );

          assert.strictEqual(validStatus, 200);
        })
    );

    test.effect(
      "rejects foreign campaignId, listId/contactId, and importId on delivery issues, resend confirmation, and discard import",
      () =>
        Effect.gen(function* foreignUxWave3Ids() {
          const owner = yield* signedInClient;
          const outsider = yield* signedInClient;

          const ownerOrg = yield* owner.organizations.create({
            payload: { name: "Owner Org Wave 3" },
          });

          const outsiderOrg = yield* outsider.organizations.create({
            payload: { name: "Outsider Org Wave 3" },
          });

          const ownerParams = { organizationId: ownerOrg.id };
          const outsiderParams = { organizationId: outsiderOrg.id };

          const list = yield* owner.lists.create({
            params: ownerParams,
            payload: { doubleOptIn: true, name: "Owner List" },
          });

          const contact = yield* owner.contacts.create({
            params: ownerParams,
            payload: { email: "owner-doi@example.com", listIds: [list.id] },
          });

          const conn = yield* owner.providerConnections.create({
            params: ownerParams,
            payload: intruderConnection,
          });

          const campaign = yield* owner.campaigns.create({
            params: ownerParams,
            payload: {
              ...intruderCampaign,
              excludedListIds: [],
              listIds: [list.id],
              providerConnectionId: conn.id,
            },
          });

          const imported = yield* owner.contactImports.upload({
            params: ownerParams,
            payload: Stream.make(
              new TextEncoder().encode("email\nstage@example.com\n")
            ),
            query: { filename: "owner.csv" },
          });

          const foreignIssues = yield* outsider.campaigns
            .issues({
              params: { ...outsiderParams, campaignId: campaign.id },
              query: { type: "hard-bounce" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignIssues._tag, "CampaignNotFound");

          const foreignResend = yield* outsider.lists
            .resendConfirmation({
              params: {
                ...outsiderParams,
                contactId: contact.id,
                listId: list.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignResend._tag, "ListNotFound");

          const outsiderList = yield* outsider.lists.create({
            params: outsiderParams,
            payload: { doubleOptIn: true, name: "Outsider DOI" },
          });

          const foreignContactResend = yield* outsider.lists
            .resendConfirmation({
              params: {
                ...outsiderParams,
                contactId: contact.id,
                listId: outsiderList.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignContactResend._tag, "ContactNotFound");

          const foreignDiscard = yield* outsider.contactImports
            .discard({
              params: { ...outsiderParams, importId: imported.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignDiscard._tag, "ContactImportNotFound");

          const stillExists = yield* owner.contactImports.get({
            params: { ...ownerParams, importId: imported.id },
          });

          assert.strictEqual(stillExists.id, imported.id);
        })
    );
  }
);
