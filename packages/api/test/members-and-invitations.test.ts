import { generateKeyPairSync } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import { SignedTokens, signedTokensLayer } from "@repo/core";
import { SystemMailerOutbox } from "@repo/core/testing";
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
  Role,
  SegmentId,
  SendingDomainId,
  SuppressionId,
  TagId,
  TemplateId,
  TransactionalMessageId,
} from "@repo/domain";
import {
  AutomationRunIdSchema,
  INVITATION_SEND_LIMIT,
  INVITATION_SIGN_UP_LIMIT,
  InvitationIdSchema,
  invitationEmailSubject,
  MAGIC_LINK_EMAIL_SUBJECT,
  RoleSchema,
  SIGN_UP_CLOSED,
  TransactionalMessageIdSchema,
  VERIFICATION_EMAIL_SUBJECT,
} from "@repo/domain";
import {
  Context,
  DateTime,
  Effect,
  Layer,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { HttpApi } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  clientWithCookie,
  invitationDetailsFor as invitationTokenFor,
  mockedHibpChecker,
  send,
  sessionCookie,
  signedInClient,
  signedInPerson,
  signIn,
  signUp,
  signUpVerified,
  uniqueEmail,
  uniqueIp,
  URL_IN_TEXT,
} from "./accounts.ts";
import {
  APP_URL,
  ApiClient,
  INSTANCE_ADMIN,
  makeTestApp,
  TEST_ENCRYPTION_KEYS,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

type Client = Effect.Success<typeof signedInClient>;

const inviteAndAccept = (
  owner: Client,
  organizationId: OrganizationId,
  role: Role
) =>
  Effect.gen(function* addTeamMember() {
    const email = uniqueEmail();
    const invitee = yield* signUpVerified(email);

    yield* owner.invitations.create({
      params: { organizationId },
      payload: { email, role },
    });

    const { token } = yield* invitationTokenFor(email);

    const joined = yield* invitee.invitations.accept({
      payload: { token },
    });

    const members = yield* owner.members.list({
      params: { organizationId },
    });

    const member = members.find(
      (item) => item.email.toLowerCase() === email.toLowerCase()
    );

    if (member === undefined) {
      return yield* Effect.die(new Error("Accepted member not found"));
    }

    return { client: invitee, email, joined, member };
  });

interface RoleTarget {
  readonly apiKeyId: ApiKeyId;
  readonly automationId: AutomationId;
  readonly automationRunId: AutomationRunId;
  readonly organizationId: OrganizationId;
  readonly campaignId: CampaignId;
  readonly contactFieldId: ContactFieldId;
  readonly contactId: ContactId;
  readonly contactImportId: ContactImportId;
  readonly imageId: ImageId;
  readonly incomingWebhookId: IncomingWebhookId;
  readonly invitationId: InvitationId;
  readonly listId: ListId;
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

type EndpointCall = (
  client: Client,
  target: RoleTarget
) => Effect.Effect<unknown, { readonly _tag: string }>;

const sampleSmtp = {
  from: { email: "news@acme.example" },
  name: "Relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

const sampleCampaign = {
  from: { email: "news@acme.example" },
  html: "<p>Hello</p>",
  subject: "Hello",
} as const;

const samplePng = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

// WARNING: every endpoint under /organizations/:organizationId must declare its required role here; the coverage test fails if any endpoint is missing.
const isDestructiveRoleEndpoint = (name: string) =>
  name.startsWith("DELETE ") ||
  name.endsWith("/archive") ||
  name.endsWith("/cancel") ||
  name.endsWith("/send") ||
  name.endsWith("/start");

const TENANT_ENDPOINT_ROLES = {
  "GET /api/organizations/:organizationId/billing": {
    call: (client, { organizationId }) =>
      client.billing.get({ params: { organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/billing/checkout": {
    call: (client, { organizationId }) =>
      client.billing.createCheckout({
        params: { organizationId },
        payload: { billingInterval: "monthly", plan: "pro" },
      }),
    role: "owner",
  },
  "POST /api/organizations/:organizationId/billing/portal": {
    call: (client, { organizationId }) =>
      client.billing.createPortal({ params: { organizationId } }),
    role: "owner",
  },
  "POST /api/organizations/:organizationId/billing/high-volume-verification-request":
    {
      call: (client, { organizationId }) =>
        client.billing.requestHighVolumeVerification({
          params: { organizationId },
        }),
      role: "owner",
    },
  "POST /api/organizations/:organizationId/billing/extend-trial": {
    call: (client, { organizationId }) =>
      client.billing.extendTrial({ params: { organizationId } }),
    role: "owner",
  },
  "PUT /api/organizations/:organizationId/billing/plan": {
    call: (client, { organizationId }) =>
      client.billing.updatePlan({
        params: { organizationId },
        payload: {
          billingInterval: "monthly",
          extraOrganizations: 0,
          extraVolumeBlocks: 0,
          plan: "pro",
        },
      }),
    role: "owner",
  },
  "GET /api/organizations/:organizationId/api-keys": {
    call: (client, { organizationId }) =>
      client.apiKeys.list({ params: { organizationId } }),
    role: "admin",
  },
  "POST /api/organizations/:organizationId/api-keys": {
    call: (client, { organizationId }) =>
      client.apiKeys.create({
        params: { organizationId },
        payload: { name: "Key", scopes: ["contacts:read"] },
      }),
    role: "admin",
  },
  "DELETE /api/organizations/:organizationId/api-keys/:apiKeyId": {
    call: (client, { apiKeyId, organizationId }) =>
      client.apiKeys.revoke({ params: { apiKeyId, organizationId } }),
    role: "admin",
  },
  "GET /api/organizations/:organizationId": {
    call: (client, { organizationId }) =>
      client.organizations.get({ params: { organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/name": {
    call: (client, { organizationId }) =>
      client.organizations.updateName({
        params: { organizationId },
        payload: { name: "Renamed Org" },
      }),
    role: "admin",
  },
  "PUT /api/organizations/:organizationId/onboarding-goal": {
    call: (client, { organizationId }) =>
      client.organizations.updateOnboardingGoal({
        params: { organizationId },
        payload: { onboardingGoal: "start_newsletter" },
      }),
    role: "admin",
  },
  "PUT /api/organizations/:organizationId/postal-address": {
    call: (client, { organizationId }) =>
      client.organizations.updatePostalAddress({
        params: { organizationId },
        payload: { postalAddress: "14 Mill Lane, Bristol" },
      }),
    role: "admin",
  },
  "GET /api/organizations/:organizationId/integrations/address-verification": {
    call: (client, { organizationId }) =>
      client.integrations.getAddressVerification({
        params: { organizationId },
      }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/integrations/address-verification": {
    call: (client, { organizationId }) =>
      client.integrations.connectAddressVerification({
        params: { organizationId },
        payload: {
          apiKey: Redacted.make("zb_role_matrix_key"),
          vendor: "zerobounce",
        },
      }),
    role: "admin",
  },
  "PATCH /api/organizations/:organizationId/integrations/address-verification":
    {
      call: (client, { organizationId }) =>
        client.integrations.updateAddressVerification({
          params: { organizationId },
          payload: { enabled: false },
        }),
      role: "admin",
    },
  "DELETE /api/organizations/:organizationId/integrations/address-verification":
    {
      call: (client, { organizationId }) =>
        client.integrations.disconnectAddressVerification({
          params: { organizationId },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/incoming-webhooks": {
    call: (client, { organizationId }) =>
      client.incomingWebhooks.list({ params: { organizationId } }),
    role: "admin",
  },
  "POST /api/organizations/:organizationId/incoming-webhooks": {
    call: (client, { organizationId }) =>
      client.incomingWebhooks.create({
        params: { organizationId },
        payload: {
          authMode: "hmac-typeform",
          name: "Role Hook",
          secret: Redacted.make("role_whsec_123456"),
        },
      }),
    role: "admin",
  },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.get({
        params: { organizationId, webhookId: incomingWebhookId },
      }),
    role: "admin",
  },
  "PUT /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.update({
        params: { organizationId, webhookId: incomingWebhookId },
        payload: { name: "Role Renamed Hook" },
      }),
    role: "admin",
  },
  "DELETE /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.remove({
        params: { organizationId, webhookId: incomingWebhookId },
      }),
    role: "admin",
  },
  "POST /api/organizations/:organizationId/incoming-webhooks/:webhookId/rotate-secret":
    {
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.rotateSecret({
          params: { organizationId, webhookId: incomingWebhookId },
          payload: { secret: Redacted.make("role_rotated_secret") },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/samples":
    {
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.listSamples({
          params: { organizationId, webhookId: incomingWebhookId },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/deliveries":
    {
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.listDeliveries({
          params: { organizationId, webhookId: incomingWebhookId },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/settings/address-checks": {
    call: (client, { organizationId }) =>
      client.organizations.getAddressCheckSettings({
        params: { organizationId },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/sidebar-counts": {
    call: (client, { organizationId }) =>
      client.organizations.sidebarCounts({ params: { organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/settings/address-checks": {
    call: (client, { organizationId }) =>
      client.organizations.updateAddressCheckSettings({
        params: { organizationId },
        payload: {
          disposableImport: "flag",
          disposableSignup: "block",
          mx: "block",
          role: "flag",
        },
      }),
    role: "admin",
  },
  "POST /api/organizations/:organizationId/tracking-domain/cloudflare-dns": {
    call: (client, { organizationId }) =>
      client.organizations.publishTrackingDomainCloudflareDns({
        params: { organizationId },
        payload: {
          apiToken: Redacted.make("cf_test_token"),
          mode: "preview",
        },
      }),
    role: "admin",
  },
  "POST /api/organizations/:organizationId/tracking-domain/verify": {
    call: (client, { organizationId }) =>
      client.organizations.verifyTrackingDomain({
        params: { organizationId },
      }),
    role: "admin",
  },
  "PUT /api/organizations/:organizationId/tracking-domain": {
    call: (client, { organizationId }) =>
      client.organizations.updateTrackingDomain({
        params: { organizationId },
        payload: { trackingDomain: "track.acme.example" },
      }),
    role: "admin",
  },
  "DELETE /api/organizations/:organizationId": {
    call: (client, { organizationId }) =>
      client.organizations.delete({ params: { organizationId } }),
    role: "owner",
  },
  "GET /api/organizations/:organizationId/security-events": {
    call: (client, { organizationId }) =>
      client.securityEvents.list({ params: { organizationId }, query: {} }),
    role: "owner",
  },
  "GET /api/organizations/:organizationId/members": {
    call: (client, { organizationId }) =>
      client.members.list({ params: { organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/members/:memberId/role": {
    call: (client, { memberId, organizationId }) =>
      client.members.updateRole({
        params: { memberId, organizationId },
        payload: { role: "admin" },
      }),
    role: "owner",
  },
  "DELETE /api/organizations/:organizationId/members/:memberId": {
    call: (client, { memberId, organizationId }) =>
      client.members.remove({ params: { memberId, organizationId } }),
    role: "owner",
  },
  "GET /api/organizations/:organizationId/invitations": {
    call: (client, { organizationId }) =>
      client.invitations.list({ params: { organizationId } }),
    role: "owner",
  },
  "POST /api/organizations/:organizationId/invitations": {
    call: (client, { organizationId }) =>
      client.invitations.create({
        params: { organizationId },
        payload: { email: uniqueEmail(), role: "member" },
      }),
    role: "owner",
  },
  "POST /api/organizations/:organizationId/invitations/:invitationId/resend": {
    call: (client, { invitationId, organizationId }) =>
      client.invitations.resend({ params: { invitationId, organizationId } }),
    role: "owner",
  },
  "DELETE /api/organizations/:organizationId/invitations/:invitationId": {
    call: (client, { invitationId, organizationId }) =>
      client.invitations.revoke({ params: { invitationId, organizationId } }),
    role: "owner",
  },
  "GET /api/organizations/:organizationId/contact-fields": {
    call: (client, { organizationId }) =>
      client.contactFields.list({ params: { organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/contact-fields": {
    call: (client, { organizationId }) =>
      client.contactFields.create({
        params: { organizationId },
        payload: { key: "role_test", name: "Role Test", type: "text" },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.get({ params: { contactFieldId, organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.update({
        params: { contactFieldId, organizationId },
        payload: { name: "Renamed" },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.remove({
        params: { contactFieldId, organizationId },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contact-imports": {
    call: (client, { organizationId }) =>
      client.contactImports.list({ params: { organizationId }, query: {} }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/contact-imports": {
    call: (client, { organizationId }) =>
      client.contactImports.upload({
        params: { organizationId },
        payload: Stream.make(
          new TextEncoder().encode(`email\n${uniqueEmail()}\n`)
        ),
        query: { filename: "role.csv" },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contact-imports/:importId": {
    call: (client, { contactImportId, organizationId }) =>
      client.contactImports.get({
        params: { importId: contactImportId, organizationId },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/contact-imports/:importId": {
    call: (client, { contactImportId, organizationId }) =>
      client.contactImports.discard({
        params: { importId: contactImportId, organizationId },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/contact-imports/:importId/start": {
    call: (client, { contactImportId, listId, organizationId }) =>
      client.contactImports.start({
        params: { importId: contactImportId, organizationId },
        payload: {
          listIds: [listId],
          mapping: { emailColumn: 0, fields: {} },
        },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contact-imports/:importId/skipped-rows":
    {
      call: (client, { contactImportId, organizationId }) =>
        client.contactImports.skippedRows({
          params: { importId: contactImportId, organizationId },
          query: {},
        }),
      role: "member",
    },
  "GET /api/organizations/:organizationId/contact-imports/:importId/verification-estimate":
    {
      call: (client, { contactImportId, organizationId }) =>
        client.contactImports.verificationEstimate({
          params: { importId: contactImportId, organizationId },
          query: { emailColumn: 0 },
        }),
      role: "member",
    },
  "GET /api/organizations/:organizationId/contacts": {
    call: (client, { organizationId }) =>
      client.contacts.list({ params: { organizationId }, query: {} }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contacts/export": {
    call: (client, { organizationId }) =>
      client.contacts.export({ params: { organizationId }, query: {} }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/contacts": {
    call: (client, { organizationId }) =>
      client.contacts.create({
        params: { organizationId },
        payload: { email: uniqueEmail() },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contacts/:contactId": {
    call: (client, { contactId, organizationId }) =>
      client.contacts.get({ params: { contactId, organizationId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/consent-events": {
    call: (client, { contactId, organizationId }) =>
      client.contacts.consentEvents({ params: { contactId, organizationId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/events": {
    call: (client, { contactId, organizationId }) =>
      client.events.listForContact({
        params: { contactId, organizationId },
        query: {},
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/events/names": {
    call: (client, { organizationId }) =>
      client.events.listNames({ params: { organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/events": {
    call: (client, { contactId, organizationId }) =>
      client.events.create({
        params: { organizationId },
        payload: { contactId, name: "role_checked" },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/export": {
    call: (client, { contactId, organizationId }) =>
      client.contacts.exportContact({ params: { contactId, organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/contacts/:contactId": {
    call: (client, { contactId, organizationId }) =>
      client.contacts.update({
        params: { contactId, organizationId },
        payload: { fields: {} },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/unsubscribe":
    {
      call: (client, { contactId, listId, organizationId }) =>
        client.contacts.unsubscribe({
          params: { contactId, listId, organizationId },
        }),
      role: "member",
    },
  "DELETE /api/organizations/:organizationId/contacts/:contactId": {
    call: (client, { contactId, organizationId }) =>
      client.contacts.remove({ params: { contactId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": {
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.addTag({
        params: { contactId, organizationId, tagId },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": {
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.removeTag({
        params: { contactId, organizationId, tagId },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/contacts/tags/attach": {
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.attachTags({
        params: { organizationId },
        payload: { contactIds: [contactId], tagIds: [tagId] },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/contacts/tags/detach": {
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.detachTags({
        params: { organizationId },
        payload: { contactIds: [contactId], tagIds: [tagId] },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/tags": {
    call: (client, { organizationId }) =>
      client.tags.list({ params: { organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/tags": {
    call: (client, { organizationId }) =>
      client.tags.create({
        params: { organizationId },
        payload: { name: `Role Tag ${uniqueEmail()}` },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/tags/:tagId": {
    call: (client, { organizationId, tagId }) =>
      client.tags.get({ params: { organizationId, tagId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/tags/:tagId": {
    call: (client, { organizationId, tagId }) =>
      client.tags.update({
        params: { organizationId, tagId },
        payload: { name: "Renamed Role Tag" },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/tags/:tagId": {
    call: (client, { organizationId, tagId }) =>
      client.tags.remove({ params: { organizationId, tagId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/segments": {
    call: (client, { organizationId }) =>
      client.segments.list({ params: { organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/segments": {
    call: (client, { organizationId }) =>
      client.segments.create({
        params: { organizationId },
        payload: {
          definition: {
            match: "all",
            rules: [{ kind: "opted_out", operator: "eq", value: false }],
          },
          name: "Role Segment",
        },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/segments/preview": {
    call: (client, { organizationId }) =>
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
    role: "member",
  },
  "GET /api/organizations/:organizationId/segments/:segmentId": {
    call: (client, { organizationId, segmentId }) =>
      client.segments.get({ params: { organizationId, segmentId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/segments/:segmentId": {
    call: (client, { organizationId, segmentId }) =>
      client.segments.update({
        params: { organizationId, segmentId },
        payload: {
          definition: {
            match: "all",
            rules: [{ kind: "opted_out", operator: "eq", value: false }],
          },
          name: "Updated Role Segment",
        },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/segments/:segmentId": {
    call: (client, { organizationId, segmentId }) =>
      client.segments.remove({ params: { organizationId, segmentId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/segments/:segmentId/contacts": {
    call: (client, { organizationId, segmentId }) =>
      client.segments.contacts({
        params: { organizationId, segmentId },
        query: {},
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/lists": {
    call: (client, { organizationId }) =>
      client.lists.list({ params: { organizationId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/images": {
    call: (client, { organizationId }) =>
      client.images.list({ params: { organizationId }, query: {} }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/images": {
    call: (client, { organizationId }) =>
      client.images.upload({
        params: { organizationId },
        payload: Stream.make(samplePng),
        query: { filename: "banner.png" },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/images/:imageId": {
    call: (client, { imageId, organizationId }) =>
      client.images.remove({ params: { imageId, organizationId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/templates": {
    call: (client, { organizationId }) =>
      client.templates.list({ params: { organizationId }, query: {} }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/templates": {
    call: (client, { organizationId }) =>
      client.templates.create({
        params: { organizationId },
        payload: {
          format: "html",
          html: "<p>Role test</p>",
          name: "Role test",
        },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/templates/:templateId": {
    call: (client, { organizationId, templateId }) =>
      client.templates.get({ params: { organizationId, templateId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/templates/:templateId": {
    call: (client, { organizationId, templateId }) =>
      client.templates.update({
        params: { organizationId, templateId },
        payload: {
          format: "html",
          html: "<p>Role test</p>",
          name: "Role test",
        },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/templates/:templateId": {
    call: (client, { organizationId, templateId }) =>
      client.templates.remove({ params: { organizationId, templateId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/templates/:templateId/campaigns": {
    call: (
      client,
      { listId, organizationId, providerConnectionId, templateId }
    ) =>
      client.templates.createCampaign({
        params: { organizationId, templateId },
        payload: {
          excludedListIds: [],
          from: { email: "news@acme.example" },
          listIds: [listId],
          providerConnectionId,
          subject: "Role test",
        },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/lists": {
    call: (client, { organizationId }) =>
      client.lists.create({
        params: { organizationId },
        payload: { name: "Updates" },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/lists/:listId": {
    call: (client, { listId, organizationId }) =>
      client.lists.get({ params: { listId, organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/lists/:listId": {
    call: (client, { listId, organizationId }) =>
      client.lists.update({
        params: { listId, organizationId },
        payload: { doubleOptIn: false, name: "Renamed" },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/lists/:listId": {
    call: (client, { listId, organizationId }) =>
      client.lists.remove({ params: { listId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions": {
    call: (client, { contactId, listId, organizationId }) =>
      client.lists.addContacts({
        params: { listId, organizationId },
        payload: { contactIds: [contactId] },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation":
    {
      call: (client, { contactId, listId, organizationId }) =>
        client.lists.resendConfirmation({
          params: { contactId, listId, organizationId },
        }),
      role: "member",
    },
  "GET /api/organizations/:organizationId/lists/:listId/signup-form": {
    call: (client, { listId, organizationId }) =>
      client.lists.getSignupForm({ params: { listId, organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/lists/:listId/signup-form": {
    call: (client, { listId, organizationId }) =>
      client.lists.updateSignupForm({
        params: { listId, organizationId },
        payload: { enabled: false, slug: null },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/suppressions": {
    call: (client, { organizationId }) =>
      client.suppressions.list({ params: { organizationId }, query: {} }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/suppressions": {
    call: (client, { organizationId }) =>
      client.suppressions.add({
        params: { organizationId },
        payload: { emails: [uniqueEmail()] },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/suppressions/:suppressionId": {
    call: (client, { organizationId, suppressionId }) =>
      client.suppressions.remove({ params: { organizationId, suppressionId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/provider-connections": {
    call: (client, { organizationId }) =>
      client.providerConnections.list({ params: { organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/provider-connections": {
    call: (client, { organizationId }) =>
      client.providerConnections.create({
        params: { organizationId },
        payload: sampleSmtp,
      }),
    role: "admin",
  },
  "POST /api/organizations/:organizationId/provider-connections/inspect": {
    call: (client, { organizationId }) =>
      client.providerConnections.inspect({
        params: { organizationId },
        payload: {
          provider: "smtp",
          smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
        },
      }),
    role: "admin",
  },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-identities":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.createSesDomainIdentity({
          params: { organizationId, providerConnectionId },
          payload: { domain: "role-ses.example" },
        }),
      role: "admin",
    },
  "POST /api/organizations/:organizationId/ses-setup-sessions": {
    call: (client, { organizationId }) =>
      client.providerConnections.createSesSetupSession({
        params: { organizationId },
        payload: { region: "eu-west-1" },
      }),
    role: "admin",
  },
  "GET /api/organizations/:organizationId/ses-setup-sessions/:setupSessionId": {
    call: (client, { organizationId, setupSessionId }) =>
      client.providerConnections.getSesSetupSession({
        params: { organizationId, setupSessionId },
      }),
    role: "admin",
  },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.update({
          params: { organizationId, providerConnectionId },
          payload: sampleSmtp,
        }),
      role: "admin",
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.delete({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/campaign-default":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.makeCampaignDefault({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/transactional-default":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.makeTransactionalDefault({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "POST /api/organizations/:organizationId/transactional/send": {
    call: (client, { organizationId }) =>
      client.transactional.send({
        headers: {},
        params: { organizationId },
        payload: {
          html: "<p>Role test</p>",
          subject: "Role test",
          to: "recipient@example.com",
        },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/transactional": {
    call: (client, { organizationId }) =>
      client.transactional.list({
        params: { organizationId },
        query: {},
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/transactional/:messageId": {
    call: (client, { organizationId, transactionalMessageId }) =>
      client.transactional.get({
        params: { messageId: transactionalMessageId, organizationId },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/automations": {
    call: (client, { organizationId }) =>
      client.automations.list({ params: { organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/automations": {
    call: (client, { listId, organizationId }) =>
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
          name: "Role Created Automation",
        },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/automations/:automationId": {
    call: (client, { automationId, organizationId }) =>
      client.automations.get({ params: { automationId, organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/automations/:automationId": {
    call: (client, { automationId, listId, organizationId }) =>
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
          name: "Role Updated Automation",
        },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/automations/:automationId": {
    call: (client, { automationId, organizationId }) =>
      client.automations.remove({ params: { automationId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/automations/:automationId/publish": {
    call: (client, { automationId, organizationId }) =>
      client.automations.publish({ params: { automationId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/automations/:automationId/pause": {
    call: (client, { automationId, organizationId }) =>
      client.automations.pause({ params: { automationId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/automations/:automationId/resume": {
    call: (client, { automationId, organizationId }) =>
      client.automations.resume({ params: { automationId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/automations/:automationId/archive": {
    call: (client, { automationId, organizationId }) =>
      client.automations.archive({ params: { automationId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/automations/:automationId/simulate":
    {
      call: (client, { automationId, contactId, organizationId }) =>
        client.automations.simulate({
          params: { automationId, organizationId },
          payload: { contactId },
        }),
      role: "member",
    },
  "POST /api/organizations/:organizationId/automations/:automationId/test-send":
    {
      call: (client, { automationId, organizationId }) =>
        client.automations.testSend({
          params: { automationId, organizationId },
          payload: {
            stepId: "step_missing_for_roles",
            to: "tester@example.com",
          },
        }),
      role: "member",
    },
  "GET /api/organizations/:organizationId/automations/:automationId/runs": {
    call: (client, { automationId, organizationId }) =>
      client.automations.listRuns({
        params: { automationId, organizationId },
        query: {},
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/automations/:automationId/runs/:runId/steps":
    {
      call: (client, { automationId, automationRunId, organizationId }) =>
        client.automations.getRunSteps({
          params: { automationId, organizationId, runId: automationRunId },
        }),
      role: "member",
    },
  "GET /api/organizations/:organizationId/automations/:automationId/step-counts":
    {
      call: (client, { automationId, organizationId }) =>
        client.automations.getStepCounts({
          params: { automationId, organizationId },
          query: {},
        }),
      role: "member",
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-notifications-url":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.mailgunNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/setup":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configureMailgunWebhooks({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/signing-key":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.saveMailgunSigningKey({
          params: { organizationId, providerConnectionId },
          payload: { httpSigningKey: Redacted.make("test-sign-aaaa") },
        }),
      role: "admin",
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    {
      call: (client, { organizationId, providerConnectionId }) =>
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
      role: "admin",
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.removeSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/verify":
    {
      call: (client, { organizationId, providerConnectionId }) =>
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
      role: "admin",
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/poll":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.pollSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-notifications-url":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.smtpNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.saveSmtpWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: {
            signingSecret: Redacted.make("test-aaaa-aaaa-aaaa"),
          },
        }),
      role: "admin",
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.removeSmtpWebhookSecret({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "POST /api/organizations/:organizationId/provider-connections/postmark/broadcast-stream":
    {
      call: (client, { organizationId }) =>
        client.providerConnections.createPostmarkBroadcastStream({
          params: { organizationId },
          payload: {
            credentials: { serverToken: Redacted.make("test-pm-aaaa") },
          },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-notifications-url":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.postmarkNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/setup":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configurePostmarkWebhooks({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/secret":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.savePostmarkWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: { webhookSecret: Redacted.make("test-sec-aaaa") },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-notifications-url":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sendGridNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/setup":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configureSendGridWebhooks({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/public-key":
    {
      call: (client, { organizationId, providerConnectionId }) =>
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
      role: "admin",
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-notifications-url":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sesNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
      role: "admin",
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/test-emails":
    {
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sendTestEmail({
          params: { organizationId, providerConnectionId },
          payload: { to: "check@example.com" },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/sending-domains": {
    call: (client, { organizationId }) =>
      client.sendingDomains.list({ params: { organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/sending-domains": {
    call: (client, { organizationId }) =>
      client.sendingDomains.create({
        params: { organizationId },
        payload: { dkimSelectors: ["s1"], domain: "mail.example" },
      }),
    role: "admin",
  },
  "GET /api/organizations/:organizationId/sending-domains/:sendingDomainId": {
    call: (client, { organizationId, sendingDomainId }) =>
      client.sendingDomains.get({
        params: { organizationId, sendingDomainId },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/check":
    {
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.check({
          params: { organizationId, sendingDomainId },
        }),
      role: "admin",
    },
  "PUT /api/organizations/:organizationId/sending-domains/:sendingDomainId": {
    call: (client, { organizationId, sendingDomainId }) =>
      client.sendingDomains.update({
        params: { organizationId, sendingDomainId },
        payload: { dkimSelectors: ["s1"], returnPath: null },
      }),
    role: "admin",
  },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/cloudflare-dns":
    {
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.publishCloudflareDns({
          params: { organizationId, sendingDomainId },
          payload: {
            apiToken: Redacted.make("cf-role-token"),
            mode: "preview",
          },
        }),
      role: "admin",
    },
  "DELETE /api/organizations/:organizationId/sending-domains/:sendingDomainId":
    {
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.remove({
          params: { organizationId, sendingDomainId },
        }),
      role: "admin",
    },
  "GET /api/organizations/:organizationId/campaigns": {
    call: (client, { organizationId }) =>
      client.campaigns.list({ params: { organizationId }, query: {} }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/campaigns": {
    call: (client, { listId, organizationId, providerConnectionId }) =>
      client.campaigns.create({
        params: { organizationId },
        payload: {
          ...sampleCampaign,
          excludedListIds: [],
          listIds: [listId],
          providerConnectionId,
        },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/campaigns/overview": {
    call: (client, { organizationId }) =>
      client.campaigns.overview({ params: { organizationId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/campaigns/recipient-count": {
    call: (client, { listId, organizationId }) =>
      client.campaigns.countRecipients({
        params: { organizationId },
        query: { excludedListIds: [], listIds: [listId] },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.get({ params: { campaignId, organizationId } }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/issues": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.issues({
        params: { campaignId, organizationId },
        query: { type: "hard-bounce" },
      }),
    role: "member",
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/report": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.report({ params: { campaignId, organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/campaigns/:campaignId": {
    call: (
      client,
      { campaignId, listId, organizationId, providerConnectionId }
    ) =>
      client.campaigns.update({
        params: { campaignId, organizationId },
        payload: {
          ...sampleCampaign,
          excludedListIds: [],
          listIds: [listId],
          providerConnectionId,
        },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.delete({ params: { campaignId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/duplicate": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.duplicate({ params: { campaignId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/send": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.send({ params: { campaignId, organizationId } }),
    role: "member",
  },
  "PUT /api/organizations/:organizationId/campaigns/:campaignId/schedule": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.schedule({
        params: { campaignId, organizationId },
        payload: {
          localDateTime: "2099-12-01T09:00",
          timeZone: "Europe/London",
        },
      }),
    role: "member",
  },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId/schedule": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.cancelSchedule({
        params: { campaignId, organizationId },
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/pause": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.pause({ params: { campaignId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/resume": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.resume({ params: { campaignId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/cancel": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.cancel({ params: { campaignId, organizationId } }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/preview": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.preview({
        params: { campaignId, organizationId },
        payload: {},
      }),
    role: "member",
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/test-send": {
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.testSend({
        params: { campaignId, organizationId },
        payload: {},
      }),
    role: "member",
  },
} satisfies Record<
  string,
  { readonly role: Role; readonly call: EndpointCall }
>;

const roleBlockedTags = new Set([
  "InsufficientRole",
  "OrganizationNotFound",
  "SignInRequired",
  "HttpClientError",
]);

const runRefused = (
  call: EndpointCall,
  client: Client,
  roleTarget: RoleTarget
) => Effect.flip(call(client, roleTarget));

const assertRoleAllowed = (
  roleLabel: string,
  name: string,
  call: EndpointCall,
  client: Client,
  roleTarget: RoleTarget
) =>
  Effect.gen(function* verifyAllowed() {
    const outcome = yield* Effect.result(call(client, roleTarget));

    if (outcome._tag === "Failure") {
      assert.isFalse(
        roleBlockedTags.has(outcome.failure._tag),
        `${roleLabel} should be allowed ${name}, but failed with ${outcome.failure._tag}`
      );
    }
  });

const PARENT_CASCADE_DELETES = new Set([
  "DELETE /api/organizations/:organizationId/contacts/:contactId",
  "DELETE /api/organizations/:organizationId/tags/:tagId",
]);

const LIST_DELETE_ENDPOINT =
  "DELETE /api/organizations/:organizationId/lists/:listId";

const runAllowedWave = (
  roleLabel: string,
  entries: readonly (readonly [string, { readonly call: EndpointCall }])[],
  client: Client,
  target: RoleTarget
) =>
  Effect.forEach(
    entries,
    ([name, { call }]) =>
      assertRoleAllowed(roleLabel, name, call, client, target),
    { concurrency: 8 }
  );

const runAllowedTier = (
  roleLabel: string,
  tierEntries: readonly (readonly [string, { readonly call: EndpointCall }])[],
  client: Client,
  target: RoleTarget,
  lastKey?: string
) =>
  Effect.gen(function* runTier() {
    const remaining = tierEntries.filter(([name]) => name !== lastKey);

    const nonDestructive = remaining.filter(
      ([name]) => !isDestructiveRoleEndpoint(name)
    );

    const destructiveActions = remaining.filter(
      ([name]) => isDestructiveRoleEndpoint(name) && !name.startsWith("DELETE ")
    );

    const leafDeletes = remaining.filter(
      ([name]) =>
        name.startsWith("DELETE ") &&
        !PARENT_CASCADE_DELETES.has(name) &&
        name !== LIST_DELETE_ENDPOINT
    );

    const parentCascadeDeletes = remaining.filter(([name]) =>
      PARENT_CASCADE_DELETES.has(name)
    );

    const listDeletes = remaining.filter(
      ([name]) => name === LIST_DELETE_ENDPOINT
    );

    yield* runAllowedWave(roleLabel, nonDestructive, client, target);
    yield* runAllowedWave(roleLabel, destructiveActions, client, target);
    yield* runAllowedWave(roleLabel, leafDeletes, client, target);
    yield* runAllowedWave(roleLabel, parentCascadeDeletes, client, target);
    yield* runAllowedWave(roleLabel, listDeletes, client, target);

    if (lastKey !== undefined) {
      const lastEntry = tierEntries.find(([name]) => name === lastKey);

      if (lastEntry !== undefined) {
        yield* assertRoleAllowed(
          roleLabel,
          lastEntry[0],
          lastEntry[1].call,
          client,
          target
        );
      }
    }
  });

const setupRoleMatrixTarget = (
  owner: Client,
  organizationId: OrganizationId,
  memberId: MemberId
) =>
  Effect.gen(function* buildRoleMatrixTarget() {
    const params = { organizationId };

    const [
      list,
      tag,
      segment,
      contactField,
      contactImport,
      connection,
      sendingDomain,
      setupSession,
      _addedSuppression,
      pendingInvite,
      createdApiKey,
      image,
      template,
      incomingWebhook,
    ] = yield* Effect.all(
      [
        owner.lists.create({
          params,
          payload: { name: "News" },
        }),
        owner.tags.create({
          params,
          payload: { name: "Role Tag" },
        }),
        owner.segments.create({
          params,
          payload: {
            definition: {
              match: "all",
              rules: [{ kind: "opted_out", operator: "eq", value: false }],
            },
            name: "Role Segment",
          },
        }),
        owner.contactFields.create({
          params,
          payload: { key: "company", name: "Company", type: "text" },
        }),
        owner.contactImports.upload({
          params,
          payload: Stream.make(
            new TextEncoder().encode(`email\n${uniqueEmail()}\n`)
          ),
          query: { filename: "members.csv" },
        }),
        owner.providerConnections.create({
          params,
          payload: sampleSmtp,
        }),
        owner.sendingDomains.create({
          params,
          payload: { dkimSelectors: ["s1"], domain: "acme.example" },
        }),
        owner.providerConnections.createSesSetupSession({
          params,
          payload: { region: "eu-west-1" },
        }),
        owner.suppressions.add({
          params,
          payload: { emails: [uniqueEmail()] },
        }),
        owner.invitations.create({
          params,
          payload: { email: uniqueEmail(), role: "member" },
        }),
        owner.apiKeys.create({
          params,
          payload: { name: "Role test key", scopes: ["contacts:read"] },
        }),
        owner.images.upload({
          params,
          payload: Stream.make(samplePng),
          query: { filename: "banner.png" },
        }),
        owner.templates.create({
          params,
          payload: {
            format: "html",
            html: "<p>Role test</p>",
            name: "Role test",
            subject: "Role test",
          },
        }),
        owner.incomingWebhooks.create({
          params,
          payload: {
            authMode: "hmac-typeform",
            name: "Role Setup Hook",
            secret: Redacted.make("role_setup_secret"),
          },
        }),
      ],
      { concurrency: 8 }
    );

    const [contact, campaign, suppressionsPage, automation] = yield* Effect.all(
      [
        owner.contacts.create({
          params,
          payload: { email: uniqueEmail(), listIds: [list.id] },
        }),
        owner.campaigns.create({
          params,
          payload: {
            ...sampleCampaign,
            excludedListIds: [],
            listIds: [list.id],
            providerConnectionId: connection.id,
          },
        }),
        owner.suppressions.list({
          params,
          query: {},
        }),
        owner.automations.create({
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
            name: "Role Setup Automation",
          },
        }),
      ],
      { concurrency: 4 }
    );

    const [suppression] = suppressionsPage.suppressions;

    return {
      apiKeyId: createdApiKey.apiKey.id,
      automationId: automation.id,
      automationRunId: AutomationRunIdSchema.make(
        "aur_01h455vb4pex5vsknk084sn02q"
      ),
      campaignId: campaign.id,
      contactFieldId: contactField.id,
      contactId: contact.id,
      contactImportId: contactImport.id,
      imageId: image.id,
      incomingWebhookId: incomingWebhook.id,
      invitationId: pendingInvite.id,
      listId: list.id,
      memberId,
      organizationId,
      providerConnectionId: connection.id,
      segmentId: segment.id,
      sendingDomainId: sendingDomain.id,
      setupSessionId: setupSession.id,
      suppressionId: suppression?.id ?? assert.fail(),
      tagId: tag.id,
      templateId: template.id,
      transactionalMessageId: TransactionalMessageIdSchema.make(
        "trx_01h455vb4pex5vsknk084sn02q"
      ),
    } satisfies RoleTarget;
  });

interface RoleMatrixFixture {
  readonly admin?: Client;
  readonly member: Client;
  readonly owner: Client;
  readonly target: RoleTarget;
}

const RoleMatrixFixtures = Context.Service<{
  readonly adminOwnerAllowed: RoleMatrixFixture & {
    readonly admin: Client;
  };
  readonly memberAllowed: RoleMatrixFixture;
  readonly refusals: RoleMatrixFixture & { readonly admin: Client };
}>("test/RoleMatrixFixtures");

const buildRoleMatrixFixture = (name: string, includeAdmin: boolean) =>
  Effect.gen(function* createRoleMatrixFixture() {
    const owner = yield* signedInClient;

    const organization = yield* owner.organizations.create({
      payload: { name },
    });

    if (includeAdmin) {
      const [adminUser, memberUser] = yield* Effect.all(
        [
          inviteAndAccept(owner, organization.id, "admin"),
          inviteAndAccept(owner, organization.id, "member"),
        ],
        { concurrency: 2 }
      );

      const target = yield* setupRoleMatrixTarget(
        owner,
        organization.id,
        memberUser.member.id
      );

      return {
        admin: adminUser.client,
        member: memberUser.client,
        owner,
        target,
      };
    }

    const memberUser = yield* inviteAndAccept(owner, organization.id, "member");

    const target = yield* setupRoleMatrixTarget(
      owner,
      organization.id,
      memberUser.member.id
    );

    return {
      member: memberUser.client,
      owner,
      target,
    };
  });

const MembersAndRolesApp = Layer.effect(
  RoleMatrixFixtures,
  Effect.gen(function* buildAllRoleMatrixFixtures() {
    const [refusals, memberAllowed, adminOwnerAllowed] = yield* Effect.all(
      [
        buildRoleMatrixFixture("Acme Refusals", true),
        buildRoleMatrixFixture("Acme Member Allowed", false),
        buildRoleMatrixFixture("Acme Admin Owner Allowed", true),
      ],
      { concurrency: 3 }
    );

    return {
      adminOwnerAllowed: {
        ...adminOwnerAllowed,
        admin: adminOwnerAllowed.admin ?? assert.fail(),
      },
      memberAllowed,
      refusals: {
        ...refusals,
        admin: refusals.admin ?? assert.fail(),
      },
    };
  })
).pipe(Layer.provideMerge(TestApp));

layer(MembersAndRolesApp, { timeout: "2 minutes" })(
  "Members, invitations and roles",
  (test) => {
    test.effect(
      "invites a member through the System Mailer, previews without personal data, and adds them on accept",
      () =>
        Effect.gen(function* inviteAndAcceptFlow() {
          const ownerCookie = yield* signedInPerson;
          const owner = yield* clientWithCookie(ownerCookie);

          const organization = yield* owner.organizations.create({
            payload: { name: "Acme Newsletter" },
          });

          const params = { organizationId: organization.id };
          const inviteeEmail = uniqueEmail();
          const invitee = yield* signUpVerified(inviteeEmail);

          const createResponse = yield* send(
            "POST",
            `/api/organizations/${organization.id}/invitations`,
            {
              body: { email: `  ${inviteeEmail}  `, role: "admin" },
              headers: { cookie: ownerCookie },
            }
          );

          assert.strictEqual(createResponse.status, 201);

          const created = yield* Effect.promise(() =>
            createResponse.json()
          ).pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(
                Schema.Struct({
                  email: Schema.String,
                  id: InvitationIdSchema,
                  role: RoleSchema,
                })
              )
            )
          );

          assert.strictEqual(created.email, inviteeEmail);
          assert.strictEqual(created.role, "admin");

          const pending = yield* owner.invitations.list({ params });
          assert.strictEqual(pending.length, 1);
          assert.strictEqual(pending[0]?.id, created.id);
          assert.strictEqual(pending[0]?.email, inviteeEmail);
          assert.strictEqual(pending[0]?.role, "admin");

          const { email: sentEmail, token } =
            yield* invitationTokenFor(inviteeEmail);

          assert.strictEqual(
            sentEmail.subject,
            invitationEmailSubject("Acme Newsletter")
          );
          assert.include(sentEmail.text, "admin");

          const publicClient = yield* ApiClient;

          const rawPreview = yield* send(
            "GET",
            `/api/invitations/preview?token=${encodeURIComponent(token)}`
          );

          assert.strictEqual(rawPreview.status, 200);
          assert.strictEqual(
            rawPreview.headers.get("cache-control"),
            "no-store"
          );
          assert.strictEqual(
            rawPreview.headers.get("referrer-policy"),
            "no-referrer"
          );

          const rawMissingPreview = yield* send(
            "GET",
            "/api/invitations/preview?token=invalid-token"
          );

          assert.strictEqual(rawMissingPreview.status, 404);
          assert.strictEqual(
            rawMissingPreview.headers.get("cache-control"),
            "no-store"
          );
          assert.strictEqual(
            rawMissingPreview.headers.get("referrer-policy"),
            "no-referrer"
          );

          const rawPreviewJson = yield* Effect.promise(() =>
            rawPreview.json()
          ).pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(
                Schema.Record(Schema.String, Schema.String)
              )
            )
          );

          assert.deepStrictEqual(Object.keys(rawPreviewJson).toSorted(), [
            "expiresAt",
            "organizationName",
            "role",
          ]);

          const preview = yield* publicClient.invitations.preview({
            query: { token },
          });

          assert.strictEqual(preview.organizationName, "Acme Newsletter");
          assert.strictEqual(preview.role, "admin");

          const bystander = yield* signedInClient;

          const mismatch = yield* bystander.invitations
            .accept({ payload: { token } })
            .pipe(Effect.flip);

          assert.strictEqual(mismatch._tag, "InvitationEmailMismatch");

          const joined = yield* invitee.invitations.accept({
            payload: { token },
          });

          assert.strictEqual(joined.id, organization.id);
          assert.strictEqual(joined.role, "admin");

          assert.deepStrictEqual(yield* owner.invitations.list({ params }), []);

          const reused = yield* invitee.invitations
            .accept({ payload: { token } })
            .pipe(Effect.flip);

          assert.strictEqual(reused._tag, "InvitationNotFound");

          const members = yield* invitee.members.list({ params });
          assert.strictEqual(members.length, 2);
          assert.strictEqual(members[1]?.email, inviteeEmail);
          assert.strictEqual(members[1]?.role, "admin");

          const inviteeOrgs = yield* invitee.organizations.list();
          assert.deepStrictEqual(inviteeOrgs, [joined]);
        })
    );

    test.effect(
      "refuses duplicate pending invitations and invitations for existing members regardless of case",
      () =>
        Effect.gen(function* duplicateInvitations() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Acme" },
          });

          const params = { organizationId: organization.id };
          const email = uniqueEmail();

          yield* owner.invitations.create({
            params,
            payload: { email, role: "member" },
          });

          const duplicate = yield* owner.invitations
            .create({
              params,
              payload: { email: email.toUpperCase(), role: "admin" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(duplicate._tag, "InvitationAlreadyExists");

          const invitee = yield* signUpVerified(email);
          const { token } = yield* invitationTokenFor(email);
          yield* invitee.invitations.accept({ payload: { token } });

          const alreadyMember = yield* owner.invitations
            .create({
              params,
              payload: { email: email.toUpperCase(), role: "admin" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(alreadyMember._tag, "MemberAlreadyExists");
        })
    );

    test.effect(
      "revokes a pending invitation so its token stops working and the address can be invited again",
      () =>
        Effect.gen(function* revokeFlow() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Acme" },
          });

          const params = { organizationId: organization.id };
          const email = uniqueEmail();
          const invitee = yield* signUpVerified(email);

          const invitation = yield* owner.invitations.create({
            params,
            payload: { email, role: "member" },
          });

          const { token } = yield* invitationTokenFor(email);

          yield* owner.invitations.revoke({
            params: { ...params, invitationId: invitation.id },
          });

          assert.deepStrictEqual(yield* owner.invitations.list({ params }), []);

          const revokedEvents = yield* owner.securityEvents.list({
            params,
            query: { kind: "invitation_revoked" },
          });

          assert.strictEqual(
            revokedEvents.events[0]?.summary,
            `Revoked invitation to ${email}.`
          );

          const publicClient = yield* ApiClient;

          const previewError = yield* publicClient.invitations
            .preview({ query: { token } })
            .pipe(Effect.flip);

          assert.strictEqual(previewError._tag, "InvitationNotFound");

          const acceptError = yield* invitee.invitations
            .accept({ payload: { token } })
            .pipe(Effect.flip);

          assert.strictEqual(acceptError._tag, "InvitationNotFound");

          const second = yield* owner.invitations.create({
            params,
            payload: { email, role: "admin" },
          });

          assert.strictEqual(second.role, "admin");
        })
    );

    test.effect(
      "resends a pending invitation atomically by replacing its token and leaving the recipient's role intact",
      () =>
        Effect.gen(function* resendAtomically() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Acme" },
          });

          const params = { organizationId: organization.id };
          const email = uniqueEmail();
          const invitee = yield* signUpVerified(email);

          const original = yield* owner.invitations.create({
            params,
            payload: { email, role: "admin" },
          });

          const { token: originalToken } = yield* invitationTokenFor(email);

          const resent = yield* owner.invitations.resend({
            params: { ...params, invitationId: original.id },
          });

          assert.notStrictEqual(resent.id, original.id);
          assert.strictEqual(resent.email, email);
          assert.strictEqual(resent.role, "admin");

          const pending = yield* owner.invitations.list({ params });
          assert.deepStrictEqual(
            pending.map((item) => item.id),
            [resent.id]
          );

          const publicClient = yield* ApiClient;

          const oldPreviewErr = yield* publicClient.invitations
            .preview({ query: { token: originalToken } })
            .pipe(Effect.flip);

          assert.strictEqual(oldPreviewErr._tag, "InvitationNotFound");

          const { token: freshToken } = yield* invitationTokenFor(email);

          const joined = yield* invitee.invitations.accept({
            payload: { token: freshToken },
          });

          assert.strictEqual(joined.id, organization.id);
          assert.strictEqual(joined.role, "admin");
        })
    );

    test.effect(
      "rate-limits invitation creation and resends per user with RateLimit and Retry-After headers without affecting other users",
      () =>
        Effect.gen(function* invitationRateLimit() {
          const ownerACookie = yield* signedInPerson;
          const ownerA = yield* clientWithCookie(ownerACookie);
          const ownerB = yield* signedInClient;
          const outbox = yield* SystemMailerOutbox;
          const sql = yield* SqlClient.SqlClient;

          const orgA = yield* ownerA.organizations.create({
            payload: { name: "Rate Limited Org" },
          });

          const secondOrgA = yield* ownerA.organizations.create({
            payload: { name: "Rate Limited Second Org" },
          });

          const orgB = yield* ownerB.organizations.create({
            payload: { name: "Other Owner Org" },
          });

          const firstInvite = yield* ownerA.invitations.create({
            params: { organizationId: orgA.id },
            payload: { email: uniqueEmail(), role: "member" },
          });

          const resentInvite = yield* ownerA.invitations.resend({
            params: {
              invitationId: firstInvite.id,
              organizationId: orgA.id,
            },
          });

          for (
            let attempt = 2;
            attempt < INVITATION_SEND_LIMIT.max;
            attempt += 1
          ) {
            yield* ownerA.invitations.create({
              params: { organizationId: orgA.id },
              payload: { email: uniqueEmail(), role: "member" },
            });
          }

          const sentAtCap = (yield* outbox.sent).length;

          const limitedCreate = yield* ownerA.invitations
            .create({
              params: { organizationId: orgA.id },
              payload: { email: uniqueEmail(), role: "member" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(limitedCreate._tag, "RateLimited");

          if (limitedCreate._tag === "RateLimited") {
            assert.isAbove(limitedCreate.retryAfterSeconds, 0);
            assert.isAtMost(
              limitedCreate.retryAfterSeconds,
              INVITATION_SEND_LIMIT.minutes * 60
            );
          }

          const rawLimitedCreate = yield* send(
            "POST",
            `/api/organizations/${orgA.id}/invitations`,
            {
              body: { email: uniqueEmail(), role: "member" },
              headers: { cookie: ownerACookie },
            }
          );

          assert.strictEqual(rawLimitedCreate.status, 429);
          assert.strictEqual(
            rawLimitedCreate.headers.get("ratelimit-limit"),
            String(INVITATION_SEND_LIMIT.max)
          );
          assert.strictEqual(
            rawLimitedCreate.headers.get("ratelimit-remaining"),
            "0"
          );
          assert.isAbove(
            Number(rawLimitedCreate.headers.get("retry-after")),
            0
          );
          assert.strictEqual(
            rawLimitedCreate.headers.get("ratelimit-reset"),
            rawLimitedCreate.headers.get("retry-after")
          );

          const rawLimitedResend = yield* send(
            "POST",
            `/api/organizations/${orgA.id}/invitations/${resentInvite.id}/resend`,
            {
              headers: { cookie: ownerACookie },
            }
          );

          assert.strictEqual(rawLimitedResend.status, 429);
          assert.strictEqual(
            rawLimitedResend.headers.get("ratelimit-limit"),
            String(INVITATION_SEND_LIMIT.max)
          );
          assert.strictEqual(
            rawLimitedResend.headers.get("ratelimit-remaining"),
            "0"
          );
          assert.isAbove(
            Number(rawLimitedResend.headers.get("retry-after")),
            0
          );
          assert.strictEqual(
            rawLimitedResend.headers.get("ratelimit-reset"),
            rawLimitedResend.headers.get("retry-after")
          );

          const limitedSecondOrg = yield* ownerA.invitations
            .create({
              params: { organizationId: secondOrgA.id },
              payload: { email: uniqueEmail(), role: "member" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(limitedSecondOrg._tag, "RateLimited");
          assert.strictEqual((yield* outbox.sent).length, sentAtCap);

          const otherUserInvite = yield* ownerB.invitations.create({
            params: { organizationId: orgB.id },
            payload: { email: uniqueEmail(), role: "member" },
          });

          assert.strictEqual(otherUserInvite.role, "member");

          yield* sql`
            update rate_limits
            set reset_at = reset_at - interval '11 minutes'
            where key like 'invitation:user:%'
          `;

          const afterWindowReset = yield* ownerA.invitations.create({
            params: { organizationId: orgA.id },
            payload: { email: uniqueEmail(), role: "member" },
          });

          assert.strictEqual(afterWindowReset.role, "member");
        })
    );

    test.effect(
      "expires invitations after 7 days and refuses tampered or wrong-purpose tokens",
      () =>
        Effect.gen(function* expiryAndTampering() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Acme" },
          });

          const params = { organizationId: organization.id };
          const email = uniqueEmail();
          const invitee = yield* signUpVerified(email);

          const invitation = yield* owner.invitations.create({
            params,
            payload: { email, role: "member" },
          });

          const { token } = yield* invitationTokenFor(email);

          const publicClient = yield* ApiClient;

          const tampered = yield* publicClient.invitations
            .preview({ query: { token: `${token}x` } })
            .pipe(Effect.flip);

          assert.strictEqual(tampered._tag, "InvitationNotFound");

          const wrongPurpose = yield* Effect.gen(function* signWrongPurpose() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign("confirmation", invitation.id);
          }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

          const wrongPurposeError = yield* publicClient.invitations
            .preview({ query: { token: wrongPurpose } })
            .pipe(Effect.flip);

          assert.strictEqual(wrongPurposeError._tag, "InvitationNotFound");

          yield* TestClock.adjust("1 minute");

          const expiredToken = yield* Effect.gen(function* signExpired() {
            const tokens = yield* SignedTokens;

            const past = DateTime.subtract(yield* DateTime.now, {
              seconds: 10,
            });

            assert.isAtLeast(DateTime.toEpochMillis(past), 0);

            return yield* tokens.sign("invitation", invitation.id, {
              expiresAt: past,
            });
          }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

          const expiredTokenPreview = yield* publicClient.invitations
            .preview({ query: { token: expiredToken } })
            .pipe(Effect.flip);

          assert.strictEqual(expiredTokenPreview._tag, "InvitationNotFound");

          const sql = yield* SqlClient.SqlClient;

          yield* sql`update invitations set expires_at = now() - interval '1 second' where id = ${invitation.id}`;

          assert.deepStrictEqual(yield* owner.invitations.list({ params }), []);

          const expiredPreview = yield* publicClient.invitations
            .preview({ query: { token } })
            .pipe(Effect.flip);

          assert.strictEqual(expiredPreview._tag, "InvitationNotFound");

          const expiredAccept = yield* invitee.invitations
            .accept({ payload: { token } })
            .pipe(Effect.flip);

          assert.strictEqual(expiredAccept._tag, "InvitationNotFound");

          const renewed = yield* owner.invitations.create({
            params,
            payload: { email, role: "admin" },
          });

          assert.strictEqual(renewed.role, "admin");
        })
    );

    test.effect(
      "changes member roles, removes members, and protects the last owner",
      () =>
        Effect.gen(function* rolesAndLastOwner() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Acme" },
          });

          const params = { organizationId: organization.id };
          const [ownerMember] = yield* owner.members.list({ params });

          if (ownerMember === undefined) {
            return yield* Effect.die(new Error("Owner membership missing"));
          }

          const demoteLast = yield* owner.members
            .updateRole({
              params: { ...params, memberId: ownerMember.id },
              payload: { role: "admin" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(demoteLast._tag, "LastOwnerRequired");

          const removeLast = yield* owner.members
            .remove({
              params: { ...params, memberId: ownerMember.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(removeLast._tag, "LastOwnerRequired");

          const second = yield* inviteAndAccept(
            owner,
            organization.id,
            "member"
          );

          const promoted = yield* owner.members.updateRole({
            params: { ...params, memberId: second.member.id },
            payload: { role: "owner" },
          });

          assert.strictEqual(promoted.role, "owner");

          const demotedFirst = yield* owner.members.updateRole({
            params: { ...params, memberId: ownerMember.id },
            payload: { role: "admin" },
          });

          assert.strictEqual(demotedFirst.role, "admin");

          const demoteNewLast = yield* second.client.members
            .updateRole({
              params: { ...params, memberId: second.member.id },
              payload: { role: "member" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(demoteNewLast._tag, "LastOwnerRequired");

          yield* second.client.members.remove({
            params: { ...params, memberId: ownerMember.id },
          });

          const afterRemoval = yield* owner.organizations
            .get({ params })
            .pipe(Effect.flip);

          assert.strictEqual(afterRemoval._tag, "OrganizationNotFound");

          const removedEvents = yield* second.client.securityEvents.list({
            params,
            query: { kind: "member_removed" },
          });

          assert.strictEqual(
            removedEvents.events[0]?.summary,
            `Removed member ${ownerMember.email}.`
          );
        })
    );

    test.effect(
      "lists members and updates roles when a magic-link member has an empty name",
      () =>
        Effect.gen(function* magicLinkMemberWithEmptyName() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Magic Org" },
          });

          const params = { organizationId: organization.id };
          const magicEmail = uniqueEmail();

          const requested = yield* send(
            "POST",
            "/api/auth/sign-in/magic-link",
            {
              body: { callbackURL: `${APP_URL}/`, email: magicEmail },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }
          );

          assert.strictEqual(requested.status, 200);

          const outbox = yield* SystemMailerOutbox;

          const magicEmailSent = (yield* outbox.sent).find(
            (item) =>
              item.to === magicEmail &&
              item.subject === MAGIC_LINK_EMAIL_SUBJECT
          );

          const magicLink = magicEmailSent?.text.match(URL_IN_TEXT)?.[0];

          if (magicLink === undefined) {
            return yield* Effect.die(new Error("No magic link email was sent"));
          }

          const verified = yield* send("GET", magicLink.slice(APP_URL.length), {
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          });

          assert.strictEqual(verified.status, 302);

          const magicClient = yield* clientWithCookie(sessionCookie(verified));

          yield* owner.invitations.create({
            params,
            payload: { email: magicEmail, role: "member" },
          });

          const { token } = yield* invitationTokenFor(magicEmail);

          yield* magicClient.invitations.accept({ payload: { token } });

          const members = yield* owner.members.list({ params });

          const magicMember = members.find(
            (item) => item.email.toLowerCase() === magicEmail.toLowerCase()
          );

          assert.isDefined(magicMember);
          assert.strictEqual(magicMember.name, null);
          assert.strictEqual(magicMember.role, "member");

          const updated = yield* owner.members.updateRole({
            params: { ...params, memberId: magicMember.id },
            payload: { role: "admin" },
          });

          assert.strictEqual(updated.id, magicMember.id);
          assert.strictEqual(updated.name, null);
          assert.strictEqual(updated.role, "admin");
        })
    );

    test.effect(
      "every tenant endpoint declares its required role and refuses lower roles",
      () =>
        Effect.gen(function* enforceRoleRefusals() {
          const declared: string[] = [];

          HttpApi.reflect(MailquiltApi, {
            onEndpoint: ({ endpoint }) => {
              if (
                endpoint.path.startsWith("/api/organizations/:organizationId")
              ) {
                declared.push(`${endpoint.method} ${endpoint.path}`);
              }
            },
            onGroup: () => null,
          });

          assert.deepStrictEqual(
            Object.keys(TENANT_ENDPOINT_ROLES).toSorted(),
            declared.toSorted(),
            "Every tenant endpoint must be listed in TENANT_ENDPOINT_ROLES"
          );

          const { refusals } = yield* RoleMatrixFixtures;
          const { admin: adminClient, member: memberClient, target } = refusals;

          const entries = Object.entries(TENANT_ENDPOINT_ROLES);

          const refusalChecks = [
            ...entries
              .filter(([, { role }]) => role === "admin" || role === "owner")
              .map(([name, { call }]) => ({
                call,
                client: memberClient,
                label: "member",
                name,
              })),
            ...entries
              .filter(([, { role }]) => role === "owner")
              .map(([name, { call }]) => ({
                call,
                client: adminClient,
                label: "admin",
                name,
              })),
          ];

          yield* Effect.forEach(
            refusalChecks,
            ({ call, client, label, name }) =>
              Effect.gen(function* verifyRefused() {
                const error = yield* runRefused(call, client, target);

                assert.strictEqual(
                  error._tag,
                  "InsufficientRole",
                  `${label} should be refused ${name}`
                );
              }),
            { concurrency: 8 }
          );
        })
    );

    test.effect("every member-role tenant endpoint allows a member", () =>
      Effect.gen(function* enforceMemberAllowed() {
        const { memberAllowed } = yield* RoleMatrixFixtures;

        const memberEntries = Object.entries(TENANT_ENDPOINT_ROLES).filter(
          ([, { role }]) => role === "member"
        );

        yield* runAllowedTier(
          "member",
          memberEntries,
          memberAllowed.member,
          memberAllowed.target
        );
      })
    );

    test.effect(
      "every admin- and owner-role tenant endpoint allows its declared minimum role",
      () =>
        Effect.gen(function* enforceAdminAndOwnerAllowed() {
          const { adminOwnerAllowed } = yield* RoleMatrixFixtures;

          const entries = Object.entries(TENANT_ENDPOINT_ROLES);

          yield* runAllowedTier(
            "admin",
            entries.filter(([, { role }]) => role === "admin"),
            adminOwnerAllowed.admin,
            adminOwnerAllowed.target
          );

          yield* runAllowedTier(
            "owner",
            entries.filter(([, { role }]) => role === "owner"),
            adminOwnerAllowed.owner,
            adminOwnerAllowed.target,
            "DELETE /api/organizations/:organizationId"
          );
        })
    );
  }
);

layer(makeTestApp({ install: "invite-only" }), { timeout: "2 minutes" })(
  "Invite-only sign-up with invitations",
  (test) => {
    test.effect(
      "allows an invited email to sign up on an invite-only install, while still refusing uninvited emails",
      () =>
        Effect.gen(function* inviteOnlySignUp() {
          const uninvitedResponse = yield* signUp(uniqueEmail());
          assert.strictEqual(uninvitedResponse.status, 403);

          const uninvitedBody = yield* Effect.promise(() =>
            uninvitedResponse.json()
          ).pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(
                Schema.Struct({ code: Schema.optionalKey(Schema.String) })
              )
            )
          );

          assert.strictEqual(uninvitedBody.code, SIGN_UP_CLOSED);

          const adminCookie = sessionCookie(
            yield* signIn(
              INSTANCE_ADMIN.email,
              INSTANCE_ADMIN.password,
              uniqueIp()
            )
          );

          const adminClient = yield* clientWithCookie(adminCookie);

          const organization = yield* adminClient.organizations.create({
            payload: { name: "Private Club" },
          });

          const invitedEmail = uniqueEmail();
          yield* adminClient.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: invitedEmail, role: "member" },
          });

          const inviteeClient = yield* signUpVerified(invitedEmail);
          const { token } = yield* invitationTokenFor(invitedEmail);

          const joined = yield* inviteeClient.invitations.accept({
            payload: { token },
          });

          assert.strictEqual(joined.id, organization.id);
          assert.strictEqual(joined.role, "member");

          const revokedEmail = uniqueEmail();

          const revokedInvite = yield* adminClient.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: revokedEmail, role: "member" },
          });

          yield* adminClient.invitations.revoke({
            params: {
              invitationId: revokedInvite.id,
              organizationId: organization.id,
            },
          });

          const afterRevoke = yield* signUp(revokedEmail);
          assert.strictEqual(afterRevoke.status, 403);
        })
    );

    test.effect(
      "creates a verified account, joins the organization, and issues a session cookie in one step without sending a verification email",
      () =>
        Effect.gen(function* oneStepInviteSignUp() {
          const outbox = yield* SystemMailerOutbox;

          const adminCookie = sessionCookie(
            yield* signIn(
              INSTANCE_ADMIN.email,
              INSTANCE_ADMIN.password,
              uniqueIp()
            )
          );

          const adminClient = yield* clientWithCookie(adminCookie);

          const organization = yield* adminClient.organizations.create({
            payload: { name: "One Step Studio" },
          });

          const inviteeEmail = uniqueEmail();
          const inviteePassword = "fresh-invite-password-9876";

          yield* adminClient.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: inviteeEmail, role: "admin" },
          });

          const { token } = yield* invitationTokenFor(inviteeEmail);
          const beforeCount = (yield* outbox.sent).length;

          const response = yield* send(
            "POST",
            "/api/invitations/accept-new-account",
            {
              body: {
                name: "Priya Nair",
                password: inviteePassword,
                token,
              },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }
          );

          assert.strictEqual(response.status, 201);
          assert.strictEqual(response.headers.get("cache-control"), "no-store");
          assert.strictEqual(
            response.headers.get("referrer-policy"),
            "no-referrer"
          );

          const joined = yield* Effect.promise(() => response.json()).pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(
                Schema.Struct({
                  id: Schema.String,
                  name: Schema.String,
                  role: RoleSchema,
                })
              )
            )
          );

          assert.strictEqual(joined.id, organization.id);
          assert.strictEqual(joined.name, "One Step Studio");
          assert.strictEqual(joined.role, "admin");

          const newCookie = sessionCookie(response);
          const newUserClient = yield* clientWithCookie(newCookie);
          const orgs = yield* newUserClient.organizations.list();

          assert.strictEqual(orgs.length, 1);
          assert.strictEqual(orgs[0]?.id, organization.id);
          assert.strictEqual(orgs[0]?.role, "admin");

          const sessionResponse = yield* send("GET", "/api/auth/get-session", {
            headers: { cookie: newCookie },
          });

          assert.strictEqual(sessionResponse.status, 200);

          const sessionBody = yield* Effect.promise(() =>
            sessionResponse.json()
          ).pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(
                Schema.Struct({
                  user: Schema.Struct({
                    email: Schema.String,
                    emailVerified: Schema.Boolean,
                    name: Schema.String,
                  }),
                })
              )
            )
          );

          assert.strictEqual(
            sessionBody.user.email,
            inviteeEmail.toLowerCase()
          );
          assert.strictEqual(sessionBody.user.emailVerified, true);
          assert.strictEqual(sessionBody.user.name, "Priya Nair");

          const sentAfter = (yield* outbox.sent).slice(beforeCount);

          assert.strictEqual(
            sentAfter.some(
              (email) =>
                email.to.toLowerCase() === inviteeEmail.toLowerCase() &&
                email.subject === VERIFICATION_EMAIL_SUBJECT
            ),
            false
          );

          const reuse = yield* send(
            "POST",
            "/api/invitations/accept-new-account",
            {
              body: {
                name: "Replay Attempt",
                password: "another-valid-password-123",
                token,
              },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }
          );

          assert.strictEqual(reuse.status, 404);
        })
    );

    test.effect(
      "refuses accept-new-account with 409 when a verified account already exists without modifying it or consuming the invite, while replacing an unproven unverified placeholder",
      () =>
        Effect.gen(function* existingAndPlaceholderAccounts() {
          const adminCookie = sessionCookie(
            yield* signIn(
              INSTANCE_ADMIN.email,
              INSTANCE_ADMIN.password,
              uniqueIp()
            )
          );

          const adminClient = yield* clientWithCookie(adminCookie);

          const organization = yield* adminClient.organizations.create({
            payload: { name: "Existing Account Check" },
          });

          const existingEmail = uniqueEmail();

          yield* adminClient.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: existingEmail, role: "member" },
          });

          const existingUser = yield* signUpVerified(existingEmail);

          const { token: existingToken } =
            yield* invitationTokenFor(existingEmail);

          const conflictResponse = yield* send(
            "POST",
            "/api/invitations/accept-new-account",
            {
              body: {
                name: "Hijack Name",
                password: "different-password-9999",
                token: existingToken,
              },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }
          );

          assert.strictEqual(conflictResponse.status, 409);
          assert.deepStrictEqual(
            yield* Effect.promise(() => conflictResponse.json()),
            { _tag: "AccountAlreadyExists" }
          );

          const originalSignIn = yield* signIn(
            existingEmail,
            "correct horse battery staple",
            uniqueIp()
          );

          assert.strictEqual(originalSignIn.status, 200);

          const originalSession = yield* send("GET", "/api/auth/get-session", {
            headers: { cookie: sessionCookie(originalSignIn) },
          });

          const originalSessionBody = yield* Effect.promise(() =>
            originalSession.json()
          ).pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(
                Schema.Struct({
                  user: Schema.Struct({ name: Schema.String }),
                })
              )
            )
          );

          assert.notStrictEqual(originalSessionBody.user.name, "Hijack Name");

          const accepted = yield* existingUser.invitations.accept({
            payload: { token: existingToken },
          });

          assert.strictEqual(accepted.id, organization.id);

          const guardedEmail = uniqueEmail();
          const sql = yield* SqlClient.SqlClient;

          yield* adminClient.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: guardedEmail, role: "member" },
          });

          const unverifiedGuarded = yield* signUp(guardedEmail);
          assert.strictEqual(unverifiedGuarded.status, 200);

          yield* sql`
            update users
            set instance_admin = true
            where lower(email) = lower(${guardedEmail})
          `;

          const { token: guardedToken } =
            yield* invitationTokenFor(guardedEmail);

          const guardedConflict = yield* send(
            "POST",
            "/api/invitations/accept-new-account",
            {
              body: {
                name: "Should Not Replace",
                password: "fresh-guarded-password-999",
                token: guardedToken,
              },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }
          );

          assert.strictEqual(guardedConflict.status, 409);

          const placeholderEmail = uniqueEmail();
          yield* adminClient.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: placeholderEmail, role: "member" },
          });

          const unverifiedSignUp = yield* signUp(placeholderEmail);
          assert.strictEqual(unverifiedSignUp.status, 200);

          const { token: placeholderToken } =
            yield* invitationTokenFor(placeholderEmail);

          const replaced = yield* send(
            "POST",
            "/api/invitations/accept-new-account",
            {
              body: {
                name: "Claimed Name",
                password: "fresh-claimed-password-999",
                token: placeholderToken,
              },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }
          );

          assert.strictEqual(replaced.status, 201);
          const claimedCookie = sessionCookie(replaced);
          const claimedClient = yield* clientWithCookie(claimedCookie);
          const claimedOrgs = yield* claimedClient.organizations.list();
          assert.strictEqual(claimedOrgs.length, 1);
          assert.strictEqual(claimedOrgs[0]?.id, organization.id);
        })
    );

    test.effect(
      "lists and accepts pending invitations for a signed-in verified user while hiding other users' invitations with 404",
      () =>
        Effect.gen(function* pendingInboxFlow() {
          const adminCookie = sessionCookie(
            yield* signIn(
              INSTANCE_ADMIN.email,
              INSTANCE_ADMIN.password,
              uniqueIp()
            )
          );

          const adminClient = yield* clientWithCookie(adminCookie);

          const orgA = yield* adminClient.organizations.create({
            payload: { name: "Pending Org Alpha" },
          });

          const orgB = yield* adminClient.organizations.create({
            payload: { name: "Pending Org Beta" },
          });

          const inviteeEmail = uniqueEmail();
          const bystanderEmail = uniqueEmail();

          const invA = yield* adminClient.invitations.create({
            params: { organizationId: orgA.id },
            payload: { email: inviteeEmail, role: "admin" },
          });

          const { token: tokenA } = yield* invitationTokenFor(inviteeEmail);

          const invB = yield* adminClient.invitations.create({
            params: { organizationId: orgB.id },
            payload: { email: inviteeEmail, role: "member" },
          });

          yield* adminClient.invitations.create({
            params: { organizationId: orgA.id },
            payload: { email: bystanderEmail, role: "member" },
          });

          const invitee = yield* signUpVerified(inviteeEmail);
          const bystander = yield* signUpVerified(bystanderEmail);

          const inviteePending = yield* invitee.invitations.listPending();
          assert.strictEqual(inviteePending.length, 2);
          assert.deepStrictEqual(
            inviteePending.map((item) => item.id).toSorted(),
            [invA.id, invB.id].toSorted()
          );

          const bystanderPending = yield* bystander.invitations.listPending();
          assert.strictEqual(bystanderPending.length, 1);
          assert.notStrictEqual(bystanderPending[0]?.id, invA.id);

          const crossUserError = yield* bystander.invitations
            .acceptPending({ params: { invitationId: invA.id } })
            .pipe(Effect.flip);

          assert.strictEqual(crossUserError._tag, "InvitationNotFound");

          const joinedA = yield* invitee.invitations.acceptPending({
            params: { invitationId: invA.id },
          });

          assert.strictEqual(joinedA.id, orgA.id);
          assert.strictEqual(joinedA.role, "admin");

          const remaining = yield* invitee.invitations.listPending();
          assert.strictEqual(remaining.length, 1);
          assert.strictEqual(remaining[0]?.id, invB.id);

          const staleAcceptA = yield* invitee.invitations
            .accept({ payload: { token: tokenA } })
            .pipe(Effect.flip);

          assert.strictEqual(staleAcceptA._tag, "InvitationNotFound");

          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            update users
            set email_verified = false
            where lower(email) = lower(${inviteeEmail})
          `;

          assert.deepStrictEqual(yield* invitee.invitations.listPending(), []);

          const unverifiedAcceptB = yield* invitee.invitations
            .acceptPending({ params: { invitationId: invB.id } })
            .pipe(Effect.flip);

          assert.strictEqual(unverifiedAcceptB._tag, "InvitationNotFound");

          yield* sql`
            update users
            set email_verified = true
            where lower(email) = lower(${inviteeEmail})
          `;

          yield* adminClient.invitations.revoke({
            params: { invitationId: invB.id, organizationId: orgB.id },
          });

          assert.deepStrictEqual(yield* invitee.invitations.listPending(), []);
        })
    );

    test.effect(
      "rate limits accept-new-account per IP and returns Retry-After",
      () =>
        Effect.gen(function* rateLimitAcceptNewAccount() {
          const ip = uniqueIp();

          for (
            let attempt = 0;
            attempt < INVITATION_SIGN_UP_LIMIT.max;
            attempt += 1
          ) {
            const response = yield* send(
              "POST",
              "/api/invitations/accept-new-account",
              {
                body: {
                  name: "Rate Limit Check",
                  password: "valid-password-12345",
                  token: "invalid-token",
                },
                headers: { [TRUSTED_IP_HEADER]: ip },
              }
            );

            assert.strictEqual(response.status, 404);
          }

          const limited = yield* send(
            "POST",
            "/api/invitations/accept-new-account",
            {
              body: {
                name: "Rate Limit Check",
                password: "valid-password-12345",
                token: "invalid-token",
              },
              headers: { [TRUSTED_IP_HEADER]: ip },
            }
          );

          assert.strictEqual(limited.status, 429);
          assert.isNotNull(limited.headers.get("retry-after"));
        })
    );
  }
);

const LEAKED_INVITE_PASSWORD = "leaked-invite-password-12345";

layer(
  makeTestApp({
    install: "invite-only",
    passwordBreachChecker: mockedHibpChecker(LEAKED_INVITE_PASSWORD),
  }),
  { timeout: "2 minutes" }
)("Invite one-step sign-up password breach check", (test) => {
  test.effect(
    "refuses a compromised password during accept-new-account without consuming the invitation",
    () =>
      Effect.gen(function* compromisedInvitePassword() {
        const adminCookie = sessionCookie(
          yield* signIn(
            INSTANCE_ADMIN.email,
            INSTANCE_ADMIN.password,
            uniqueIp()
          )
        );

        const adminClient = yield* clientWithCookie(adminCookie);

        const organization = yield* adminClient.organizations.create({
          payload: { name: "Breach Guard Org" },
        });

        const inviteeEmail = uniqueEmail();

        yield* adminClient.invitations.create({
          params: { organizationId: organization.id },
          payload: { email: inviteeEmail, role: "member" },
        });

        const { token } = yield* invitationTokenFor(inviteeEmail);

        const refused = yield* send(
          "POST",
          "/api/invitations/accept-new-account",
          {
            body: {
              name: "Priya Nair",
              password: LEAKED_INVITE_PASSWORD,
              token,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(refused.status, 400);
        assert.deepStrictEqual(yield* Effect.promise(() => refused.json()), {
          _tag: "PasswordCompromised",
        });

        const succeeded = yield* send(
          "POST",
          "/api/invitations/accept-new-account",
          {
            body: {
              name: "Priya Nair",
              password: "unique-unbreached-password-9876",
              token,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(succeeded.status, 201);

        const existingOrg = yield* adminClient.organizations.create({
          payload: { name: "Breach Order Org" },
        });

        yield* adminClient.invitations.create({
          params: { organizationId: existingOrg.id },
          payload: { email: inviteeEmail, role: "member" },
        });

        const { token: secondToken } = yield* invitationTokenFor(inviteeEmail);

        const existingBeforeBreach = yield* send(
          "POST",
          "/api/invitations/accept-new-account",
          {
            body: {
              name: "Priya Nair",
              password: LEAKED_INVITE_PASSWORD,
              token: secondToken,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(existingBeforeBreach.status, 409);
        assert.deepStrictEqual(
          yield* Effect.promise(() => existingBeforeBreach.json()),
          { _tag: "AccountAlreadyExists" }
        );
      })
  );
});
