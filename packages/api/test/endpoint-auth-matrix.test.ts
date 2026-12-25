import { generateKeyPairSync } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import {
  API_KEY_SCOPES,
  AutomationRunIdSchema,
  BillingAccountIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type {
  ApiKeyId,
  ApiKeyScope,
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
import { Context, Effect, Layer, Redacted, Stream } from "effect";
import { HttpApi } from "effect/http-api";

import { clientWithApiKey, signedInClient, uniqueEmail } from "./accounts.ts";
import { ApiClient, TestApp } from "./harness.ts";

type Client = Effect.Success<typeof signedInClient>;

const toNonEmptyScopes = (scopes: readonly ApiKeyScope[]) => {
  const [first, ...rest] = scopes;

  if (first === undefined) {
    throw new Error("Expected at least one API key scope");
  }

  return [first, ...rest] satisfies readonly [ApiKeyScope, ...ApiKeyScope[]];
};

interface MatrixTarget {
  readonly apiKeyId: ApiKeyId;
  readonly automationId: AutomationId;
  readonly automationRunId: AutomationRunId;
  readonly campaignId: CampaignId;
  readonly contactFieldId: ContactFieldId;
  readonly contactId: ContactId;
  readonly contactImportId: ContactImportId;
  readonly imageId: ImageId;
  readonly incomingWebhookId: IncomingWebhookId;
  readonly invitationId: InvitationId;
  readonly listId: ListId;
  readonly memberId: MemberId;
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
  readonly segmentId: SegmentId;
  readonly sendingDomainId: SendingDomainId;
  readonly setupSessionId: ProviderSetupSessionId;
  readonly suppressionId: SuppressionId;
  readonly tagId: TagId;
  readonly templateId: TemplateId;
  readonly transactionalMessageId: TransactionalMessageId;
}

type MatrixCall = (
  client: Client,
  target: MatrixTarget
) => Effect.Effect<unknown, { readonly _tag: string }>;

type EndpointAuthCase =
  | {
      readonly access: "public";
      readonly call: MatrixCall;
    }
  | {
      readonly access: "session-only";
      readonly call: MatrixCall;
    }
  | {
      readonly access: "api-key";
      readonly anyOfScopes?: readonly ApiKeyScope[];
      readonly call: MatrixCall;
      readonly scopes: readonly ApiKeyScope[];
      readonly conditionalCases?: readonly {
        readonly call: MatrixCall;
        readonly required: ApiKeyScope;
      }[];
      readonly destructive?: boolean;
    };

const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const SAMPLE_SMTP = {
  from: { email: "news@acme.example" },
  name: "Matrix Relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

const SAMPLE_CAMPAIGN = {
  from: { email: "news@acme.example" },
  html: "<p>Matrix</p>",
  subject: "Matrix",
} as const;

const AUTH_OR_TRANSPORT_ERRORS = new Set([
  "SignInRequired",
  "InsufficientScope",
  "InsufficientRole",
  "OrganizationNotFound",
  "HttpClientError",
]);

let fieldCounter = 0;

const nextFieldKey = () => {
  fieldCounter += 1;

  return `matrix_field_${fieldCounter}`;
};

let tagCounter = 0;

const nextTagName = () => {
  tagCounter += 1;

  return `Matrix Tag ${tagCounter}`;
};

const ENDPOINT_AUTH_MATRIX = {
  "DELETE /api/organizations/:organizationId": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.delete({ params: { organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/api-keys/:apiKeyId": {
    access: "session-only",
    call: (client, { apiKeyId, organizationId }) =>
      client.apiKeys.revoke({ params: { apiKeyId, organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/automations/:automationId": {
    access: "api-key",
    call: (client, { automationId, organizationId }) =>
      client.automations.remove({ params: { automationId, organizationId } }),
    destructive: true,
    scopes: ["automations:write"],
  },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.delete({
        params: { campaignId, organizationId },
      }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId/schedule": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.cancelSchedule({
        params: { campaignId, organizationId },
      }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.remove({
        params: { contactFieldId, organizationId },
      }),
    destructive: true,
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contact-imports/:importId": {
    access: "api-key",
    call: (client, { contactImportId, organizationId }) =>
      client.contactImports.discard({
        params: { importId: contactImportId, organizationId },
      }),
    destructive: true,
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contacts/:contactId": {
    access: "api-key",
    call: (client, { contactId, organizationId }) =>
      client.contacts.remove({ params: { contactId, organizationId } }),
    destructive: true,
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": {
    access: "api-key",
    anyOfScopes: ["contacts:write", "tags:write"],
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.removeTag({
        params: { contactId, organizationId, tagId },
      }),
    scopes: [],
  },
  "DELETE /api/organizations/:organizationId/images/:imageId": {
    access: "api-key",
    call: (client, { imageId, organizationId }) =>
      client.images.remove({ params: { imageId, organizationId } }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/invitations/:invitationId": {
    access: "session-only",
    call: (client, { invitationId, organizationId }) =>
      client.invitations.revoke({ params: { invitationId, organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    call: (client, { listId, organizationId }) =>
      client.lists.remove({ params: { listId, organizationId } }),
    destructive: true,
    scopes: ["lists:write"],
  },
  "DELETE /api/organizations/:organizationId/members/:memberId": {
    access: "session-only",
    call: (client, { memberId, organizationId }) =>
      client.members.remove({ params: { memberId, organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.delete({
          params: { organizationId, providerConnectionId },
        }),
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.removeSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
        }),
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.removeSmtpWebhookSecret({
          params: { organizationId, providerConnectionId },
        }),
    },
  "DELETE /api/organizations/:organizationId/sending-domains/:sendingDomainId":
    {
      access: "session-only",
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.remove({
          params: { organizationId, sendingDomainId },
        }),
    },
  "DELETE /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    call: (client, { organizationId, segmentId }) =>
      client.segments.remove({ params: { organizationId, segmentId } }),
    destructive: true,
    scopes: ["segments:write"],
  },
  "DELETE /api/organizations/:organizationId/suppressions/:suppressionId": {
    access: "api-key",
    call: (client, { organizationId, suppressionId }) =>
      client.suppressions.remove({ params: { organizationId, suppressionId } }),
    destructive: true,
    scopes: ["suppressions:write"],
  },
  "DELETE /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    call: (client, { organizationId, tagId }) =>
      client.tags.remove({ params: { organizationId, tagId } }),
    destructive: true,
    scopes: ["tags:write"],
  },
  "DELETE /api/organizations/:organizationId/templates/:templateId": {
    access: "api-key",
    call: (client, { organizationId, templateId }) =>
      client.templates.remove({ params: { organizationId, templateId } }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "GET /api/account/onboarding-emails": {
    access: "session-only",
    call: (client) => client.account.getOnboardingEmailPreferences(),
  },
  "GET /api/account/step-up": {
    access: "session-only",
    call: (client) => client.account.stepUpStatus(),
  },
  "GET /api/instance": {
    access: "public",
    call: (client) => client.instance.status(),
  },
  "GET /api/instance/billing-accounts": {
    access: "session-only",
    call: (client) => client.instance.listBillingAccounts(),
  },
  "GET /api/instance/organizations": {
    access: "session-only",
    call: (client) => client.instance.listOrganizations(),
  },
  "GET /api/instance/settings": {
    access: "session-only",
    call: (client) => client.instance.settings(),
  },
  "GET /api/instance/update": {
    access: "session-only",
    call: (client) => client.instance.update(),
  },
  "GET /api/invitations/pending": {
    access: "session-only",
    call: (client) => client.invitations.listPending(),
  },
  "GET /api/invitations/preview": {
    access: "public",
    call: (client) =>
      client.invitations.preview({ query: { token: "invalid-token" } }),
  },
  "GET /api/organizations": {
    access: "session-only",
    call: (client) => client.organizations.list(),
  },
  "GET /api/organizations/:organizationId": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.get({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/sidebar-counts": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.sidebarCounts({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/api-keys": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.apiKeys.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/automations": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.automations.list({ params: { organizationId } }),
    scopes: ["automations:read"],
  },
  "GET /api/organizations/:organizationId/automations/:automationId": {
    access: "api-key",
    call: (client, { automationId, organizationId }) =>
      client.automations.get({ params: { automationId, organizationId } }),
    scopes: ["automations:read"],
  },
  "GET /api/organizations/:organizationId/automations/:automationId/runs": {
    access: "api-key",
    call: (client, { automationId, organizationId }) =>
      client.automations.listRuns({
        params: { automationId, organizationId },
        query: {},
      }),
    scopes: ["automations:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/automations/:automationId/runs/:runId/steps":
    {
      access: "api-key",
      call: (client, { automationId, automationRunId, organizationId }) =>
        client.automations.getRunSteps({
          params: { automationId, organizationId, runId: automationRunId },
        }),
      scopes: ["automations:read"],
    },
  "GET /api/organizations/:organizationId/automations/:automationId/step-counts":
    {
      access: "api-key",
      call: (client, { automationId, organizationId }) =>
        client.automations.getStepCounts({
          params: { automationId, organizationId },
          query: {},
        }),
      scopes: ["automations:read"],
    },
  "GET /api/organizations/:organizationId/campaigns": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.campaigns.list({ params: { organizationId }, query: {} }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.get({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/issues": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.issues({
        params: { campaignId, organizationId },
        query: { type: "hard-bounce" },
      }),
    scopes: ["campaigns:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/report": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.report({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/overview": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.campaigns.overview({ params: { organizationId } }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/recipient-count": {
    access: "api-key",
    call: (client, { listId, organizationId }) =>
      client.campaigns.countRecipients({
        params: { organizationId },
        query: { excludedListIds: [], listIds: [listId] },
      }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/contact-fields": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.contactFields.list({ params: { organizationId } }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.get({ params: { contactFieldId, organizationId } }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.contactImports.list({ params: { organizationId }, query: {} }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports/:importId": {
    access: "api-key",
    call: (client, { contactImportId, organizationId }) =>
      client.contactImports.get({
        params: { importId: contactImportId, organizationId },
      }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports/:importId/skipped-rows":
    {
      access: "api-key",
      call: (client, { contactImportId, organizationId }) =>
        client.contactImports.skippedRows({
          params: { importId: contactImportId, organizationId },
          query: {},
        }),
      scopes: ["contacts:read"],
    },
  "GET /api/organizations/:organizationId/contact-imports/:importId/verification-estimate":
    {
      access: "api-key",
      call: (client, { contactImportId, organizationId }) =>
        client.contactImports.verificationEstimate({
          params: { importId: contactImportId, organizationId },
          query: { emailColumn: 0 },
        }),
      scopes: ["contacts:read"],
    },
  "GET /api/organizations/:organizationId/contacts": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.contacts.list({ params: { organizationId }, query: {} }),
    conditionalCases: [
      {
        call: (client, { listId, organizationId }) =>
          client.contacts.list({
            params: { organizationId },
            query: { listId },
          }),
        required: "lists:read",
      },
      {
        call: (client, { organizationId, tagId }) =>
          client.contacts.list({
            params: { organizationId },
            query: { tagId },
          }),
        required: "tags:read",
      },
    ],
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId": {
    access: "api-key",
    call: (client, { contactId, organizationId }) =>
      client.contacts.get({ params: { contactId, organizationId } }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/consent-events": {
    access: "api-key",
    call: (client, { contactId, organizationId }) =>
      client.contacts.consentEvents({ params: { contactId, organizationId } }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/events": {
    access: "api-key",
    call: (client, { contactId, organizationId }) =>
      client.events.listForContact({
        params: { contactId, organizationId },
        query: {},
      }),
    scopes: ["events:read"],
  },
  "GET /api/organizations/:organizationId/events/names": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.events.listNames({ params: { organizationId } }),
    scopes: ["events:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/export": {
    access: "api-key",
    call: (client, { contactId, organizationId }) =>
      client.contacts.exportContact({ params: { contactId, organizationId } }),
    scopes: ["contacts:read", "events:read"],
  },
  "GET /api/organizations/:organizationId/contacts/export": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.contacts.export({ params: { organizationId }, query: {} }),
  },
  "GET /api/organizations/:organizationId/images": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.images.list({ params: { organizationId }, query: {} }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/invitations": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.invitations.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/lists": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.lists.list({ params: { organizationId } }),
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    call: (client, { listId, organizationId }) =>
      client.lists.get({ params: { listId, organizationId } }),
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/lists/:listId/signup-form": {
    access: "api-key",
    call: (client, { listId, organizationId }) =>
      client.lists.getSignupForm({ params: { listId, organizationId } }),
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/members": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.members.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/provider-connections": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.providerConnections.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-notifications-url":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.mailgunNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-notifications-url":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.postmarkNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-notifications-url":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sendGridNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-notifications-url":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sesNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-notifications-url":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.smtpNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/security-events": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.securityEvents.list({ params: { organizationId }, query: {} }),
  },
  "GET /api/organizations/:organizationId/segments": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.segments.list({ params: { organizationId } }),
    scopes: ["segments:read"],
  },
  "GET /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    call: (client, { organizationId, segmentId }) =>
      client.segments.get({ params: { organizationId, segmentId } }),
    scopes: ["segments:read"],
  },
  "GET /api/organizations/:organizationId/segments/:segmentId/contacts": {
    access: "api-key",
    call: (client, { organizationId, segmentId }) =>
      client.segments.contacts({
        params: { organizationId, segmentId },
        query: {},
      }),
    scopes: ["segments:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/sending-domains": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.sendingDomains.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/sending-domains/:sendingDomainId": {
    access: "session-only",
    call: (client, { organizationId, sendingDomainId }) =>
      client.sendingDomains.get({
        params: { organizationId, sendingDomainId },
      }),
  },
  "GET /api/organizations/:organizationId/suppressions": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.suppressions.list({ params: { organizationId }, query: {} }),
    scopes: ["suppressions:read"],
  },
  "GET /api/organizations/:organizationId/tags": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.tags.list({ params: { organizationId } }),
    scopes: ["tags:read"],
  },
  "GET /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    call: (client, { organizationId, tagId }) =>
      client.tags.get({ params: { organizationId, tagId } }),
    scopes: ["tags:read"],
  },
  "GET /api/organizations/:organizationId/templates": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.templates.list({ params: { organizationId }, query: {} }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/templates/:templateId": {
    access: "api-key",
    call: (client, { organizationId, templateId }) =>
      client.templates.get({ params: { organizationId, templateId } }),
    scopes: ["campaigns:read"],
  },
  "GET /health": {
    access: "public",
    call: (client) => client.health(),
  },
  "POST /api/account/step-up": {
    access: "session-only",
    call: (client) =>
      client.account.confirmStepUp({
        payload: { password: Redacted.make("wrong password") },
      }),
  },
  "POST /api/instance/organizations/:organizationId/suspend": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.instance.suspendOrganization({
        params: { organizationId },
        payload: { reason: "Matrix check" },
      }),
  },
  "POST /api/instance/organizations/:organizationId/unsuspend": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.instance.unsuspendOrganization({ params: { organizationId } }),
  },
  "POST /api/instance/settings/system-mailer/test": {
    access: "session-only",
    call: (client) =>
      client.instance.sendSystemMailerTestEmail({
        payload: { to: uniqueEmail() },
      }),
  },
  "POST /api/instance/setup": {
    access: "public",
    call: (client) =>
      client.instance.setUp({
        payload: {
          email: uniqueEmail(),
          name: "Matrix",
          password: Redacted.make("already set up password"),
        },
      }),
  },
  "POST /api/invitations/accept": {
    access: "session-only",
    call: (client) =>
      client.invitations.accept({ payload: { token: "invalid-token" } }),
  },
  "POST /api/invitations/accept-new-account": {
    access: "public",
    call: (client) =>
      client.invitations.acceptNewAccount({
        payload: {
          name: "Matrix Invitee",
          password: Redacted.make("matrix-invite-password-123"),
          token: "invalid-token",
        },
      }),
  },
  "POST /api/invitations/pending/:invitationId/accept": {
    access: "session-only",
    call: (client, { invitationId }) =>
      client.invitations.acceptPending({ params: { invitationId } }),
  },
  "POST /api/organizations": {
    access: "session-only",
    call: (client) => client.organizations.create({ payload: { name: "New" } }),
  },
  "POST /api/organizations/:organizationId/api-keys": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.apiKeys.create({
        params: { organizationId },
        payload: { name: "Nested", scopes: ["contacts:read"] },
      }),
  },
  "POST /api/organizations/:organizationId/campaigns": {
    access: "api-key",
    call: (client, { listId, organizationId, providerConnectionId }) =>
      client.campaigns.create({
        params: { organizationId },
        payload: {
          ...SAMPLE_CAMPAIGN,
          excludedListIds: [],
          listIds: [listId],
          providerConnectionId,
        },
      }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/cancel": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.cancel({ params: { campaignId, organizationId } }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/duplicate": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.duplicate({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/pause": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.pause({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/preview": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.preview({
        params: { campaignId, organizationId },
        payload: {},
      }),
    conditionalCases: [
      {
        call: (client, { campaignId, contactId, organizationId }) =>
          client.campaigns.preview({
            params: { campaignId, organizationId },
            payload: { contactId },
          }),
        required: "contacts:read",
      },
    ],
    scopes: ["campaigns:read"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/resume": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.resume({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/send": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.send({ params: { campaignId, organizationId } }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/test-send": {
    access: "session-only",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.testSend({
        params: { campaignId, organizationId },
        payload: {},
      }),
  },
  "POST /api/organizations/:organizationId/contact-fields": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.contactFields.create({
        params: { organizationId },
        payload: { key: nextFieldKey(), name: "Matrix Field", type: "text" },
      }),
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contact-imports": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.contactImports.upload({
        params: { organizationId },
        payload: Stream.make(
          new TextEncoder().encode(`email\n${uniqueEmail()}\n`)
        ),
        query: { filename: "matrix.csv" },
      }),
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contact-imports/:importId/start": {
    access: "api-key",
    call: (client, { contactImportId, organizationId }) =>
      client.contactImports.start({
        params: { importId: contactImportId, organizationId },
        payload: {
          listIds: [],
          mapping: { emailColumn: 0, fields: {} },
        },
      }),
    conditionalCases: [
      {
        call: (client, { contactImportId, listId, organizationId }) =>
          client.contactImports.start({
            params: { importId: contactImportId, organizationId },
            payload: {
              listIds: [listId],
              mapping: { emailColumn: 0, fields: {} },
            },
          }),
        required: "lists:write",
      },
    ],
    destructive: true,
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contacts": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.contacts.create({
        params: { organizationId },
        payload: { email: uniqueEmail() },
      }),
    conditionalCases: [
      {
        call: (client, { listId, organizationId }) =>
          client.contacts.create({
            params: { organizationId },
            payload: { email: uniqueEmail(), listIds: [listId] },
          }),
        required: "lists:write",
      },
    ],
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/unsubscribe":
    {
      access: "api-key",
      call: (client, { contactId, listId, organizationId }) =>
        client.contacts.unsubscribe({
          params: { contactId, listId, organizationId },
        }),
      scopes: ["contacts:write"],
    },
  "POST /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": {
    access: "api-key",
    anyOfScopes: ["contacts:write", "tags:write"],
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.addTag({
        params: { contactId, organizationId, tagId },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/contacts/tags/attach": {
    access: "api-key",
    anyOfScopes: ["contacts:write", "tags:write"],
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.attachTags({
        params: { organizationId },
        payload: { contactIds: [contactId], tagIds: [tagId] },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/contacts/tags/detach": {
    access: "api-key",
    anyOfScopes: ["contacts:write", "tags:write"],
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.detachTags({
        params: { organizationId },
        payload: { contactIds: [contactId], tagIds: [tagId] },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/images": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.images.upload({
        params: { organizationId },
        payload: Stream.make(SAMPLE_PNG),
        query: { filename: "matrix.png" },
      }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/invitations": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.invitations.create({
        params: { organizationId },
        payload: { email: uniqueEmail(), role: "member" },
      }),
  },
  "POST /api/organizations/:organizationId/invitations/:invitationId/resend": {
    access: "session-only",
    call: (client, { invitationId, organizationId }) =>
      client.invitations.resend({ params: { invitationId, organizationId } }),
  },
  "POST /api/organizations/:organizationId/lists": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.lists.create({
        params: { organizationId },
        payload: { name: "Matrix List" },
      }),
    scopes: ["lists:write"],
  },
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions": {
    access: "api-key",
    call: (client, { contactId, listId, organizationId }) =>
      client.lists.addContacts({
        params: { listId, organizationId },
        payload: { contactIds: [contactId] },
      }),
    scopes: ["lists:write"],
  },
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation":
    {
      access: "api-key",
      call: (client, { contactId, listId, organizationId }) =>
        client.lists.resendConfirmation({
          params: { contactId, listId, organizationId },
        }),
      scopes: ["lists:write"],
    },
  "POST /api/organizations/:organizationId/provider-connections": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.providerConnections.create({
        params: { organizationId },
        payload: SAMPLE_SMTP,
      }),
  },
  "POST /api/organizations/:organizationId/provider-connections/inspect": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.providerConnections.inspect({
        params: { organizationId },
        payload: {
          provider: "smtp",
          smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
        },
      }),
  },
  "POST /api/organizations/:organizationId/provider-connections/postmark/broadcast-stream":
    {
      access: "session-only",
      call: (client, { organizationId }) =>
        client.providerConnections.createPostmarkBroadcastStream({
          params: { organizationId },
          payload: {
            credentials: { serverToken: Redacted.make("test-pm-aaaa") },
          },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/setup":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configureMailgunWebhooks({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/setup":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configurePostmarkWebhooks({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/setup":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configureSendGridWebhooks({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-identities":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.createSesDomainIdentity({
          params: { organizationId, providerConnectionId },
          payload: { domain: "matrix.example" },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/poll":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.pollSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/verify":
    {
      access: "session-only",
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
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/test-emails":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sendTestEmail({
          params: { organizationId, providerConnectionId },
          payload: { to: "check@example.com" },
        }),
    },
  "POST /api/organizations/:organizationId/sending-domains": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.sendingDomains.create({
        params: { organizationId },
        payload: { dkimSelectors: ["s1"], domain: "matrix.example" },
      }),
  },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/check":
    {
      access: "session-only",
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.check({
          params: { organizationId, sendingDomainId },
        }),
    },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/cloudflare-dns":
    {
      access: "session-only",
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.publishCloudflareDns({
          params: { organizationId, sendingDomainId },
          payload: {
            apiToken: Redacted.make("cf-test-token"),
            mode: "preview",
          },
        }),
    },
  "POST /api/organizations/:organizationId/ses-setup-sessions": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.providerConnections.createSesSetupSession({
        params: { organizationId },
        payload: { region: "eu-west-1" },
      }),
  },
  "GET /api/organizations/:organizationId/ses-setup-sessions/:setupSessionId": {
    access: "session-only",
    call: (client, { organizationId, setupSessionId }) =>
      client.providerConnections.getSesSetupSession({
        params: { organizationId, setupSessionId },
      }),
  },
  "PUT /api/organizations/:organizationId/sending-domains/:sendingDomainId": {
    access: "session-only",
    call: (client, { organizationId, sendingDomainId }) =>
      client.sendingDomains.update({
        params: { organizationId, sendingDomainId },
        payload: { dkimSelectors: ["s1"], returnPath: null },
      }),
  },
  "POST /api/organizations/:organizationId/suppressions": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.suppressions.add({
        params: { organizationId },
        payload: { emails: [uniqueEmail()] },
      }),
    scopes: ["suppressions:write"],
  },
  "POST /api/organizations/:organizationId/events": {
    access: "api-key",
    call: (client, { contactId, organizationId }) =>
      client.events.create({
        params: { organizationId },
        payload: { contactId, name: "matrix_checked" },
      }),
    scopes: ["events:write"],
  },
  "POST /api/organizations/:organizationId/segments": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.segments.create({
        params: { organizationId },
        payload: {
          definition: {
            match: "all",
            rules: [{ kind: "opted_out", operator: "eq", value: false }],
          },
          name: "Matrix Segment",
        },
      }),
    scopes: ["segments:write"],
  },
  "POST /api/organizations/:organizationId/segments/preview": {
    access: "api-key",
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
    scopes: ["segments:read", "contacts:read"],
  },
  "POST /api/organizations/:organizationId/tags": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.tags.create({
        params: { organizationId },
        payload: { name: nextTagName() },
      }),
    scopes: ["tags:write"],
  },
  "POST /api/organizations/:organizationId/templates": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.templates.create({
        params: { organizationId },
        payload: {
          format: "html",
          html: "<p>Template</p>",
          name: "Matrix Template",
        },
      }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/templates/:templateId/campaigns": {
    access: "api-key",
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
          subject: "From template",
        },
      }),
    scopes: ["campaigns:write"],
  },
  "PUT /api/account/onboarding-emails": {
    access: "session-only",
    call: (client) =>
      client.account.updateOnboardingEmailPreferences({
        payload: { enabled: false },
      }),
  },
  "PUT /api/instance/settings/sign-up": {
    access: "session-only",
    call: (client) =>
      client.instance.updateSignUp({ payload: { signUp: "open" } }),
  },
  "PUT /api/instance/settings/system-mailer": {
    access: "session-only",
    call: (client) =>
      client.instance.updateSystemMailer({
        payload: {
          from: { email: "accounts@example.com", name: "Acme" },
          smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
        },
      }),
  },
  "PUT /api/instance/settings/telemetry": {
    access: "session-only",
    call: (client) =>
      client.instance.updateTelemetry({ payload: { enabled: false } }),
  },
  "PUT /api/organizations/:organizationId/campaigns/:campaignId": {
    access: "api-key",
    call: (
      client,
      { campaignId, listId, organizationId, providerConnectionId }
    ) =>
      client.campaigns.update({
        params: { campaignId, organizationId },
        payload: {
          ...SAMPLE_CAMPAIGN,
          excludedListIds: [],
          listIds: [listId],
          providerConnectionId,
        },
      }),
    scopes: ["campaigns:write"],
  },
  "PUT /api/organizations/:organizationId/campaigns/:campaignId/schedule": {
    access: "api-key",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.schedule({
        params: { campaignId, organizationId },
        payload: { localDateTime: "2099-12-01T09:00", timeZone: "UTC" },
      }),
    scopes: ["campaigns:write"],
  },
  "PUT /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.update({
        params: { contactFieldId, organizationId },
        payload: { name: "Updated Matrix Field" },
      }),
    scopes: ["contacts:write"],
  },
  "PUT /api/organizations/:organizationId/contacts/:contactId": {
    access: "api-key",
    call: (client, { contactId, organizationId }) =>
      client.contacts.update({
        params: { contactId, organizationId },
        payload: { fields: {} },
      }),
    scopes: ["contacts:write"],
  },
  "PUT /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    call: (client, { listId, organizationId }) =>
      client.lists.update({
        params: { listId, organizationId },
        payload: { doubleOptIn: false, name: "Updated List" },
      }),
    scopes: ["lists:write"],
  },
  "PUT /api/organizations/:organizationId/lists/:listId/signup-form": {
    access: "api-key",
    call: (client, { listId, organizationId }) =>
      client.lists.updateSignupForm({
        params: { listId, organizationId },
        payload: { enabled: false, slug: null },
      }),
    scopes: ["lists:write"],
  },
  "PUT /api/organizations/:organizationId/members/:memberId/role": {
    access: "session-only",
    call: (client, { memberId, organizationId }) =>
      client.members.updateRole({
        params: { memberId, organizationId },
        payload: { role: "admin" },
      }),
  },
  "PUT /api/organizations/:organizationId/name": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.updateName({
        params: { organizationId },
        payload: { name: "Renamed Matrix Org" },
      }),
  },
  "PUT /api/organizations/:organizationId/onboarding-goal": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.updateOnboardingGoal({
        params: { organizationId },
        payload: { onboardingGoal: "transactional_api" },
      }),
  },
  "PUT /api/organizations/:organizationId/postal-address": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.updatePostalAddress({
        params: { organizationId },
        payload: { postalAddress: "14 Mill Lane, Bristol" },
      }),
  },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.update({
          params: { organizationId, providerConnectionId },
          payload: SAMPLE_SMTP,
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/campaign-default":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.makeCampaignDefault({
          params: { organizationId, providerConnectionId },
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/signing-key":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.saveMailgunSigningKey({
          params: { organizationId, providerConnectionId },
          payload: { httpSigningKey: Redacted.make("test-sign-aaaa") },
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/secret":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.savePostmarkWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: { webhookSecret: Redacted.make("test-sec-aaaa") },
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/public-key":
    {
      access: "session-only",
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
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    {
      access: "session-only",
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
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.saveSmtpWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: {
            signingSecret: Redacted.make("smtp-webhook-test-secret-1234"),
          },
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/transactional-default":
    {
      access: "session-only",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.makeTransactionalDefault({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/transactional/send": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.transactional.send({
        headers: {},
        params: { organizationId },
        payload: {
          html: "<p>Matrix transactional</p>",
          subject: "Matrix Transactional",
          to: "recipient@example.com",
        },
      }),
    scopes: ["transactional:send"],
  },
  "GET /api/organizations/:organizationId/transactional": {
    access: "api-key",
    call: (client, { organizationId }) =>
      client.transactional.list({
        params: { organizationId },
        query: {},
      }),
    scopes: ["transactional:read"],
  },
  "GET /api/organizations/:organizationId/transactional/:messageId": {
    access: "api-key",
    call: (client, { organizationId, transactionalMessageId }) =>
      client.transactional.get({
        params: { messageId: transactionalMessageId, organizationId },
      }),
    scopes: ["transactional:read"],
  },
  "PUT /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    call: (client, { organizationId, segmentId }) =>
      client.segments.update({
        params: { organizationId, segmentId },
        payload: {
          definition: {
            match: "all",
            rules: [{ kind: "opted_out", operator: "eq", value: false }],
          },
          name: "Updated Matrix Segment",
        },
      }),
    scopes: ["segments:write"],
  },
  "PUT /api/organizations/:organizationId/templates/:templateId": {
    access: "api-key",
    call: (client, { organizationId, templateId }) =>
      client.templates.update({
        params: { organizationId, templateId },
        payload: {
          format: "html",
          html: "<p>Updated Template</p>",
          name: "Updated Matrix Template",
        },
      }),
    scopes: ["campaigns:write"],
  },
  "PUT /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    call: (client, { organizationId, tagId }) =>
      client.tags.update({
        params: { organizationId, tagId },
        payload: { name: "Updated Matrix Tag" },
      }),
    scopes: ["tags:write"],
  },
  "POST /api/organizations/:organizationId/automations": {
    access: "api-key",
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
          name: "Matrix Created Automation",
        },
      }),
    scopes: ["automations:write"],
  },
  "PUT /api/organizations/:organizationId/automations/:automationId": {
    access: "api-key",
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
          name: "Matrix Updated Automation",
        },
      }),
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/publish": {
    access: "api-key",
    call: (client, { automationId, organizationId }) =>
      client.automations.publish({ params: { automationId, organizationId } }),
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/pause": {
    access: "api-key",
    call: (client, { automationId, organizationId }) =>
      client.automations.pause({ params: { automationId, organizationId } }),
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/resume": {
    access: "api-key",
    call: (client, { automationId, organizationId }) =>
      client.automations.resume({ params: { automationId, organizationId } }),
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/archive": {
    access: "api-key",
    call: (client, { automationId, organizationId }) =>
      client.automations.archive({ params: { automationId, organizationId } }),
    destructive: true,
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/simulate":
    {
      access: "api-key",
      call: (client, { automationId, contactId, organizationId }) =>
        client.automations.simulate({
          params: { automationId, organizationId },
          payload: { contactId },
        }),
      scopes: ["automations:read", "contacts:read"],
    },
  "POST /api/organizations/:organizationId/automations/:automationId/test-send":
    {
      access: "api-key",
      call: (client, { automationId, organizationId }) =>
        client.automations.testSend({
          params: { automationId, organizationId },
          payload: {
            stepId: "step_missing_for_auth_matrix",
            to: "tester@example.com",
          },
        }),
      scopes: ["automations:write"],
    },
  "GET /api/organizations/:organizationId/integrations/address-verification": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.integrations.getAddressVerification({
        params: { organizationId },
      }),
  },
  "PUT /api/organizations/:organizationId/integrations/address-verification": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.integrations.connectAddressVerification({
        params: { organizationId },
        payload: {
          apiKey: Redacted.make("zb_matrix_test_key"),
          vendor: "zerobounce",
        },
      }),
  },
  "PATCH /api/organizations/:organizationId/integrations/address-verification":
    {
      access: "session-only",
      call: (client, { organizationId }) =>
        client.integrations.updateAddressVerification({
          params: { organizationId },
          payload: { enabled: false },
        }),
    },
  "DELETE /api/organizations/:organizationId/integrations/address-verification":
    {
      access: "session-only",
      call: (client, { organizationId }) =>
        client.integrations.disconnectAddressVerification({
          params: { organizationId },
        }),
    },
  "GET /api/organizations/:organizationId/incoming-webhooks": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.incomingWebhooks.list({ params: { organizationId } }),
  },
  "POST /api/organizations/:organizationId/incoming-webhooks": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.incomingWebhooks.create({
        params: { organizationId },
        payload: {
          authMode: "hmac-typeform",
          name: "Matrix Hook",
          secret: Redacted.make("matrix_whsec_123456"),
        },
      }),
  },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    access: "session-only",
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.get({
        params: { organizationId, webhookId: incomingWebhookId },
      }),
  },
  "PUT /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    access: "session-only",
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.update({
        params: { organizationId, webhookId: incomingWebhookId },
        payload: { name: "Updated Matrix Hook" },
      }),
  },
  "DELETE /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    access: "session-only",
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.remove({
        params: { organizationId, webhookId: incomingWebhookId },
      }),
  },
  "POST /api/organizations/:organizationId/incoming-webhooks/:webhookId/rotate-secret":
    {
      access: "session-only",
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.rotateSecret({
          params: { organizationId, webhookId: incomingWebhookId },
          payload: { secret: Redacted.make("rotated_whsec_123456") },
        }),
    },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/samples":
    {
      access: "session-only",
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.listSamples({
          params: { organizationId, webhookId: incomingWebhookId },
        }),
    },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/deliveries":
    {
      access: "session-only",
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.listDeliveries({
          params: { organizationId, webhookId: incomingWebhookId },
        }),
    },
  "GET /api/organizations/:organizationId/settings/address-checks": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.getAddressCheckSettings({
        params: { organizationId },
      }),
  },
  "PUT /api/organizations/:organizationId/settings/address-checks": {
    access: "session-only",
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
  },
  "POST /api/organizations/:organizationId/tracking-domain/cloudflare-dns": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.publishTrackingDomainCloudflareDns({
        params: { organizationId },
        payload: {
          apiToken: Redacted.make("cf_test_token"),
          mode: "preview",
        },
      }),
  },
  "POST /api/organizations/:organizationId/tracking-domain/verify": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.verifyTrackingDomain({
        params: { organizationId },
      }),
  },
  "PUT /api/organizations/:organizationId/tracking-domain": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.organizations.updateTrackingDomain({
        params: { organizationId },
        payload: { trackingDomain: "track.acme.example" },
      }),
  },
  "GET /api/organizations/:organizationId/billing": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.billing.get({ params: { organizationId } }),
  },
  "POST /api/organizations/:organizationId/billing/checkout": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.billing.createCheckout({
        params: { organizationId },
        payload: { billingInterval: "monthly", plan: "pro" },
      }),
  },
  "POST /api/organizations/:organizationId/billing/portal": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.billing.createPortal({ params: { organizationId } }),
  },
  "POST /api/organizations/:organizationId/billing/high-volume-verification-request":
    {
      access: "session-only",
      call: (client, { organizationId }) =>
        client.billing.requestHighVolumeVerification({
          params: { organizationId },
        }),
    },
  "POST /api/organizations/:organizationId/billing/extend-trial": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.billing.extendTrial({ params: { organizationId } }),
  },
  "PUT /api/organizations/:organizationId/billing/plan": {
    access: "session-only",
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
  },
  "PUT /api/instance/billing-accounts/:billingAccountId/beta": {
    access: "session-only",
    call: (client) =>
      client.instance.setBillingAccountBeta({
        params: {
          billingAccountId: BillingAccountIdSchema.make(
            "bac_00000000000000000000000000"
          ),
        },
        payload: { betaMonthlyLimit: 50_000, enabled: true },
      }),
  },
  "PUT /api/instance/billing-accounts/:billingAccountId/high-volume-verification":
    {
      access: "session-only",
      call: (client) =>
        client.instance.setBillingAccountHighVolumeVerification({
          params: {
            billingAccountId: BillingAccountIdSchema.make(
              "bac_00000000000000000000000000"
            ),
          },
          payload: { verified: true },
        }),
    },
} as const satisfies Readonly<Record<string, EndpointAuthCase>>;

const allEndpointsInContract = () => {
  const endpoints: string[] = [];

  HttpApi.reflect(MailquiltApi, {
    onEndpoint: ({ endpoint }) => {
      endpoints.push(`${endpoint.method} ${endpoint.path}`);
    },
    onGroup: () => null,
  });

  return endpoints.toSorted();
};

const assertAllowedOutcome = (
  endpointKey: string,
  result: Effect.Effect<unknown, { readonly _tag: string }>
) =>
  Effect.gen(function* checkAllowed() {
    const outcome = yield* Effect.result(result);

    if (outcome._tag === "Failure") {
      assert.isFalse(
        AUTH_OR_TRANSPORT_ERRORS.has(outcome.failure._tag),
        `${endpointKey} should pass API-key auth, but failed with ${outcome.failure._tag}`
      );
    }
  });

interface MatrixFixtureData {
  readonly allScopesClient: Client;
  readonly anonymous: Client;
  readonly apiKeyEntries: readonly (readonly [
    string,
    Extract<EndpointAuthCase, { readonly access: "api-key" }>,
  ])[];
  readonly clientForScopes: (
    scopes: readonly ApiKeyScope[]
  ) => Effect.Effect<
    Client,
    unknown,
    Effect.Services<ReturnType<typeof clientWithApiKey>>
  >;
  readonly clientMissingScope: ReadonlyMap<ApiKeyScope, Client>;
  readonly entries: readonly (readonly [string, EndpointAuthCase])[];
  readonly target: MatrixTarget;
}

class MatrixFixtures extends Context.Service<
  MatrixFixtures,
  MatrixFixtureData
>()("test/MatrixFixtures") {}

const MatrixFixturesLive = Layer.effect(
  MatrixFixtures,
  Effect.gen(function* buildMatrixFixtures() {
    const owner = yield* signedInClient;
    const anonymous = yield* ApiClient;

    const organization = yield* owner.organizations.create({
      payload: { name: "Matrix Org" },
    });

    const organizationId = organization.id;
    const params = { organizationId };

    const list = yield* owner.lists.create({
      params,
      payload: { name: "Matrix News" },
    });

    const tag = yield* owner.tags.create({
      params,
      payload: { name: "Matrix VIP" },
    });

    const segment = yield* owner.segments.create({
      params,
      payload: {
        definition: {
          match: "all",
          rules: [{ kind: "opted_out", operator: "eq", value: false }],
        },
        name: "Matrix Segment",
      },
    });

    const contactField = yield* owner.contactFields.create({
      params,
      payload: { key: "company", name: "Company", type: "text" },
    });

    const contactImport = yield* owner.contactImports.upload({
      params,
      payload: Stream.make(
        new TextEncoder().encode(`email\n${uniqueEmail()}\n`)
      ),
      query: { filename: "matrix-setup.csv" },
    });

    const contact = yield* owner.contacts.create({
      params,
      payload: { email: uniqueEmail(), listIds: [list.id] },
    });

    const connection = yield* owner.providerConnections.create({
      params,
      payload: SAMPLE_SMTP,
    });

    const campaign = yield* owner.campaigns.create({
      params,
      payload: {
        ...SAMPLE_CAMPAIGN,
        excludedListIds: [],
        listIds: [list.id],
        providerConnectionId: connection.id,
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
      payload: { emails: [uniqueEmail()] },
    });

    const [suppression] = (yield* owner.suppressions.list({
      params,
      query: {},
    })).suppressions;

    const invitation = yield* owner.invitations.create({
      params,
      payload: { email: uniqueEmail(), role: "member" },
    });

    const [ownerMember] = yield* owner.members.list({ params });

    const image = yield* owner.images.upload({
      params,
      payload: Stream.make(SAMPLE_PNG),
      query: { filename: "setup.png" },
    });

    const template = yield* owner.templates.create({
      params,
      payload: {
        format: "html",
        html: "<p>Setup</p>",
        name: "Setup Template",
      },
    });

    const incomingWebhook = yield* owner.incomingWebhooks.create({
      params,
      payload: {
        authMode: "hmac-typeform",
        name: "Matrix Setup Hook",
        secret: Redacted.make("matrix_setup_secret"),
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
        name: "Matrix Setup Automation",
      },
    });

    const allScopesKey = yield* owner.apiKeys.create({
      params,
      payload: { name: "All Scopes", scopes: [...API_KEY_SCOPES] },
    });

    const allScopesClient = yield* clientWithApiKey(allScopesKey.token);

    const clientMissingScope = new Map<ApiKeyScope, Client>();
    const clientWithOnlyScopes = new Map<string, Client>();

    for (const withheld of API_KEY_SCOPES) {
      const created = yield* owner.apiKeys.create({
        params,
        payload: {
          name: `Missing ${withheld}`,
          scopes: toNonEmptyScopes(
            API_KEY_SCOPES.filter((scope) => scope !== withheld)
          ),
        },
      });

      clientMissingScope.set(withheld, yield* clientWithApiKey(created.token));
    }

    const clientForScopes = (scopes: readonly ApiKeyScope[]) =>
      Effect.gen(function* getOrCreateScopedClient() {
        const key = [...scopes].toSorted().join(",");
        const cached = clientWithOnlyScopes.get(key);

        if (cached !== undefined) {
          return cached;
        }

        const created = yield* owner.apiKeys.create({
          params,
          payload: {
            name: `Scoped ${clientWithOnlyScopes.size + 1}`,
            scopes: toNonEmptyScopes(scopes),
          },
        });

        const scopedClient = yield* clientWithApiKey(created.token);
        clientWithOnlyScopes.set(key, scopedClient);

        return scopedClient;
      });

    const target: MatrixTarget = {
      apiKeyId: allScopesKey.apiKey.id,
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
      invitationId: invitation.id,
      listId: list.id,
      memberId: ownerMember?.id ?? assert.fail(),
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
    };

    const entries = Object.entries<EndpointAuthCase>(ENDPOINT_AUTH_MATRIX);

    const apiKeyEntries: [
      string,
      Extract<EndpointAuthCase, { readonly access: "api-key" }>,
    ][] = [];

    for (const [endpointKey, entry] of entries) {
      if (entry.access === "api-key") {
        apiKeyEntries.push([endpointKey, entry]);
      }
    }

    return {
      allScopesClient,
      anonymous,
      apiKeyEntries,
      clientForScopes,
      clientMissingScope,
      entries,
      target,
    };
  })
);

const MatrixApp = MatrixFixturesLive.pipe(Layer.provideMerge(TestApp));

layer(MatrixApp, { timeout: "2 minutes" })(
  "Endpoint API-key and session-only authorization matrix",
  (test) => {
    test.effect(
      "enforces public and session-only access rules across MailquiltApi",
      () =>
        Effect.gen(function* verifyPublicAndSessionOnly() {
          assert.deepStrictEqual(
            Object.keys(ENDPOINT_AUTH_MATRIX).toSorted(),
            allEndpointsInContract(),
            "Every endpoint in MailquiltApi must be declared in ENDPOINT_AUTH_MATRIX"
          );

          const { allScopesClient, anonymous, entries, target } =
            yield* MatrixFixtures;

          for (const [endpointKey, entry] of entries) {
            if (entry.access === "public") {
              yield* assertAllowedOutcome(
                endpointKey,
                entry.call(anonymous, target)
              );
              continue;
            }

            if (entry.access === "session-only") {
              const error = yield* Effect.flip(
                entry.call(allScopesClient, target)
              );

              assert.strictEqual(
                error._tag,
                "SignInRequired",
                `session-only endpoint ${endpointKey} must reject API keys with SignInRequired`
              );
            }
          }
        })
    );

    test.effect(
      "denies API keys missing any required scope across MailquiltApi",
      () =>
        Effect.gen(function* verifyAllApiKeyDenials() {
          const { apiKeyEntries, clientForScopes, clientMissingScope, target } =
            yield* MatrixFixtures;

          for (const [endpointKey, entry] of apiKeyEntries) {
            if (
              entry.anyOfScopes !== undefined &&
              entry.anyOfScopes.length > 0
            ) {
              const missingAll = API_KEY_SCOPES.filter(
                (scope) => !entry.anyOfScopes?.includes(scope)
              );

              const deniedClient = yield* clientForScopes(missingAll);

              const error = yield* Effect.flip(
                entry.call(deniedClient, target)
              );

              assert.strictEqual(
                error._tag,
                "InsufficientScope",
                `${endpointKey} must reject API keys missing all of ${entry.anyOfScopes.join(", ")}`
              );
            }

            for (const requiredScope of entry.scopes) {
              const deniedClient =
                clientMissingScope.get(requiredScope) ?? assert.fail();

              const error = yield* Effect.flip(
                entry.call(deniedClient, target)
              );

              assert.strictEqual(
                error._tag,
                "InsufficientScope",
                `${endpointKey} must reject API keys missing ${requiredScope}`
              );
              assert.strictEqual(
                "required" in error ? error.required : undefined,
                requiredScope,
                `${endpointKey} must report required scope ${requiredScope}`
              );
            }

            for (const conditional of entry.conditionalCases ?? []) {
              const deniedClient =
                clientMissingScope.get(conditional.required) ?? assert.fail();

              const error = yield* Effect.flip(
                conditional.call(deniedClient, target)
              );

              assert.strictEqual(
                error._tag,
                "InsufficientScope",
                `${endpointKey} conditional call must reject API keys missing ${conditional.required}`
              );
              assert.strictEqual(
                "required" in error ? error.required : undefined,
                conditional.required
              );
            }
          }
        })
    );

    test.effect(
      "allows API keys with the declared scopes across MailquiltApi",
      () =>
        Effect.gen(function* verifyAllApiKeyAllows() {
          const { apiKeyEntries, clientForScopes, target } =
            yield* MatrixFixtures;

          const orderedApiKeyEntries = [
            ...apiKeyEntries.filter(([, entry]) => !entry.destructive),
            ...apiKeyEntries.filter(([, entry]) => entry.destructive === true),
          ];

          for (const [endpointKey, entry] of orderedApiKeyEntries) {
            if (
              entry.anyOfScopes !== undefined &&
              entry.anyOfScopes.length > 0
            ) {
              for (const acceptedScope of entry.anyOfScopes) {
                const scopedClient = yield* clientForScopes([
                  ...entry.scopes,
                  acceptedScope,
                ]);

                yield* assertAllowedOutcome(
                  `${endpointKey} (${acceptedScope})`,
                  entry.call(scopedClient, target)
                );
              }
            } else {
              const scopedClient = yield* clientForScopes(entry.scopes);

              yield* assertAllowedOutcome(
                endpointKey,
                entry.call(scopedClient, target)
              );
            }

            for (const conditional of entry.conditionalCases ?? []) {
              const conditionalClient = yield* clientForScopes([
                ...entry.scopes,
                conditional.required,
              ]);

              yield* assertAllowedOutcome(
                `${endpointKey} (+${conditional.required})`,
                conditional.call(conditionalClient, target)
              );
            }
          }
        })
    );
  }
);
