import { generateKeyPairSync } from "node:crypto";

import { assert } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import { VALID_TINY_PNG } from "@repo/core/testing";
import {
  AutomationRunIdSchema,
  BillingAccountIdSchema,
  McpApprovalRequestIdSchema,
  McpOAuthGrantIdSchema,
  OrganizationTransferIdSchema,
  OutboundWebhookDeliveryIdSchema,
  ProofingCommentIdSchema,
  ProviderWebhookDeliveryIdSchema,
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
  ContentBlockId,
  ImageId,
  IncomingWebhookId,
  InvitationId,
  ListId,
  MemberId,
  OrganizationId,
  OutboundWebhookDeliveryId,
  OutboundWebhookId,
  ProviderConnectionId,
  ProviderSetupSessionId,
  ProviderWebhookDeliveryId,
  Role,
  SegmentId,
  SendingDomainId,
  SuppressionId,
  TagId,
  TemplateId,
  TemplateVersionId,
  TransactionalMessageId,
} from "@repo/domain";
import { DateTime, Effect, Redacted, Stream } from "effect";
import { HttpApi } from "effect/http-api";

import { uniqueEmail } from "./accounts.ts";
import type { signedInClient } from "./accounts.ts";

export type MatrixClient = Effect.Success<typeof signedInClient>;

export interface EndpointMatrixTarget {
  readonly apiKeyId: ApiKeyId;
  readonly automationId: AutomationId;
  readonly automationRunId: AutomationRunId;
  readonly campaignId: CampaignId;
  readonly contactEmail: string;
  readonly contactFieldId: ContactFieldId;
  readonly contactId: ContactId;
  readonly contactImportId: ContactImportId;
  readonly contentBlockId: ContentBlockId;
  readonly visualRowBlockId: ContentBlockId;
  readonly imageId: ImageId;
  readonly incomingWebhookId: IncomingWebhookId;
  readonly invitationId: InvitationId;
  readonly listId: ListId;
  readonly memberId: MemberId;
  readonly organizationId: OrganizationId;
  readonly outboundDeliveryId: OutboundWebhookDeliveryId;
  readonly outboundWebhookId: OutboundWebhookId;
  readonly providerConnectionId: ProviderConnectionId;
  readonly providerDeliveryId: ProviderWebhookDeliveryId;
  readonly segmentId: SegmentId;
  readonly sendingDomainId: SendingDomainId;
  readonly setupSessionId: ProviderSetupSessionId;
  readonly suppressionId: SuppressionId;
  readonly tagId: TagId;
  readonly templateId: TemplateId;
  readonly templateVersionId: TemplateVersionId;
  readonly transactionalMessageId: TransactionalMessageId;
}

export type EndpointMatrixCall = (
  client: MatrixClient,
  target: EndpointMatrixTarget
) => Effect.Effect<unknown, { readonly _tag: string }>;

interface ConditionalScopeCase {
  readonly call: EndpointMatrixCall;
  readonly required: ApiKeyScope;
}

export type EndpointMatrixEntry =
  | {
      readonly access: "public";
      readonly call: EndpointMatrixCall;
      readonly role?: Role;
    }
  | {
      readonly access: "session-only";
      readonly bearerRejectedTag?: "McpHumanApprovalRequired";
      readonly billingAccountOwnerOnly?: true;
      readonly call: EndpointMatrixCall;
      readonly role?: Role;
    }
  | {
      readonly access: "api-key";
      readonly anyOfScopes?: readonly ApiKeyScope[];
      readonly call: EndpointMatrixCall;
      readonly conditionalCases?: readonly ConditionalScopeCase[];
      readonly destructive?: boolean;
      readonly role?: Role;
      readonly scopes: readonly ApiKeyScope[];
    };

type TenantEndpointMatrixEntry = EndpointMatrixEntry & {
  readonly role: Role;
};

const SAMPLE_PNG = VALID_TINY_PNG;

const SAMPLE_PROOFING_COMMENT_ID = ProofingCommentIdSchema.make(
  "pfc_01h455vb4pex5vsknk084sn02q"
);

const SAMPLE_SMTP = {
  from: { email: "news@acme.example" },
  name: "Matrix Relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

const SAMPLE_CAMPAIGN = {
  from: { email: "news@acme.example" },
  html: "<p>This week at Acme</p>",
  subject: "This week at Acme",
} as const;

const SAMPLE_VISUAL_ROW = {
  columns: [
    {
      blocks: [
        {
          id: "blk_matrix_1",
          props: {
            content: {
              content: [
                {
                  content: [{ text: "Matrix synced footer", type: "text" }],
                  type: "paragraph",
                },
              ],
              type: "doc",
            },
          },
          type: "text",
        },
      ],
      id: "col_matrix_1",
      props: {},
      width: 100,
    },
  ],
  id: "row_matrix_1",
  props: {},
} as const;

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

// WARNING: every endpoint in MailquiltApi must be declared here; the auth, role, isolation, and OpenAPI matrices reflect against MailquiltApi and fail if any endpoint is missing.
export const ENDPOINT_MATRIX = {
  "DELETE /api/organizations/:organizationId": {
    access: "session-only",
    role: "owner",
    call: (client, { organizationId }) =>
      client.organizations.delete({ params: { organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/api-keys/:apiKeyId": {
    access: "session-only",
    role: "admin",
    call: (client, { apiKeyId, organizationId }) =>
      client.apiKeys.revoke({ params: { apiKeyId, organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/automations/:automationId": {
    access: "api-key",
    role: "member",
    call: (client, { automationId, organizationId }) =>
      client.automations.remove({ params: { automationId, organizationId } }),
    destructive: true,
    scopes: ["automations:write"],
  },
  "DELETE /api/organizations/:organizationId/blocks/:blockId": {
    access: "api-key",
    anyOfScopes: ["templates:write", "campaigns:write"],
    role: "member",
    call: (client, { contentBlockId, organizationId }) =>
      client.contentBlocks.remove({
        params: { blockId: contentBlockId, organizationId },
      }),
    destructive: true,
    scopes: [],
  },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.delete({
        params: { campaignId, organizationId },
      }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId/proofing/comments/:commentId":
    {
      access: "api-key",
      role: "member",
      call: (client, { campaignId, organizationId }) =>
        client.campaigns.deleteProofingComment({
          params: {
            campaignId,
            commentId: SAMPLE_PROOFING_COMMENT_ID,
            organizationId,
          },
        }),
      destructive: true,
      scopes: ["campaigns:write"],
    },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId/proofing/link":
    {
      access: "api-key",
      role: "member",
      call: (client, { campaignId, organizationId }) =>
        client.campaigns.revokeProofingLink({
          params: { campaignId, organizationId },
        }),
      destructive: true,
      scopes: ["campaigns:write"],
    },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId/report/link":
    {
      access: "api-key",
      role: "member",
      call: (client, { campaignId, organizationId }) =>
        client.campaigns.revokeLiveReportLink({
          params: { campaignId, organizationId },
        }),
      destructive: true,
      scopes: ["campaigns:write"],
    },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId/schedule": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.cancelSchedule({
        params: { campaignId, organizationId },
      }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    role: "member",
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.remove({
        params: { contactFieldId, organizationId },
      }),
    destructive: true,
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contact-imports/:importId": {
    access: "api-key",
    role: "member",
    call: (client, { contactImportId, organizationId }) =>
      client.contactImports.discard({
        params: { importId: contactImportId, organizationId },
      }),
    destructive: true,
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contacts/:contactId": {
    access: "api-key",
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.contacts.remove({ params: { contactId, organizationId } }),
    destructive: true,
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": {
    access: "api-key",
    role: "member",
    anyOfScopes: ["contacts:write", "tags:write"],
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.removeTag({
        params: { contactId, organizationId, tagId },
      }),
    scopes: [],
  },
  "DELETE /api/organizations/:organizationId/images/:imageId": {
    access: "api-key",
    role: "member",
    call: (client, { imageId, organizationId }) =>
      client.images.remove({ params: { imageId, organizationId } }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/invitations/:invitationId": {
    access: "session-only",
    role: "owner",
    call: (client, { invitationId, organizationId }) =>
      client.invitations.revoke({ params: { invitationId, organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    role: "member",
    call: (client, { listId, organizationId }) =>
      client.lists.remove({ params: { listId, organizationId } }),
    destructive: true,
    scopes: ["lists:write"],
  },
  "DELETE /api/organizations/:organizationId/mcp/grants/:grantId": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.mcp.revokeGrant({
        params: {
          grantId: McpOAuthGrantIdSchema.make("mpg_01h455vb4pex5vsknk084sn02q"),
          organizationId,
        },
      }),
  },
  "GET /api/oauth/authorize/preview": {
    access: "session-only",
    call: (client) =>
      client.mcp.previewAuthorize({
        query: {
          client_id: "https://client.example/oauth/metadata.json",
          code_challenge: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          code_challenge_method: "S256",
          redirect_uri: "https://client.example/callback",
          response_type: "code",
        },
      }),
  },
  "GET /api/organizations/:organizationId/mcp/approvals": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.mcp.listApprovals({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/mcp/grants": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.mcp.listGrants({ params: { organizationId } }),
  },
  "POST /api/oauth/authorize/decision": {
    access: "session-only",
    call: (client, { organizationId }) =>
      client.mcp.decideAuthorize({
        payload: {
          clientId: "https://client.example/oauth/metadata.json",
          codeChallenge: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          codeChallengeMethod: "S256",
          decision: "deny",
          organizationId,
          redirectUri: "https://client.example/callback",
          responseType: "code",
        },
      }),
  },
  "POST /api/organizations/:organizationId/mcp/approvals/:approvalId/approve": {
    access: "session-only",
    bearerRejectedTag: "McpHumanApprovalRequired",
    role: "admin",
    call: (client, { organizationId }) =>
      client.mcp.approveApproval({
        params: {
          approvalId: McpApprovalRequestIdSchema.make(
            "mpa_01h455vb4pex5vsknk084sn02q"
          ),
          organizationId,
        },
        payload: {},
      }),
  },
  "POST /api/organizations/:organizationId/mcp/approvals/:approvalId/reject": {
    access: "session-only",
    bearerRejectedTag: "McpHumanApprovalRequired",
    role: "admin",
    call: (client, { organizationId }) =>
      client.mcp.rejectApproval({
        params: {
          approvalId: McpApprovalRequestIdSchema.make(
            "mpa_01h455vb4pex5vsknk084sn02q"
          ),
          organizationId,
        },
        payload: {},
      }),
  },
  "DELETE /api/organizations/:organizationId/members/me": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.members.leave({ params: { organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/members/:memberId": {
    access: "session-only",
    role: "owner",
    call: (client, { memberId, organizationId }) =>
      client.members.remove({ params: { memberId, organizationId } }),
  },
  "DELETE /api/organizations/:organizationId/ownership-transfer/:transferId": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
    call: (client, { organizationId }) =>
      client.organizationTransfers.cancel({
        params: {
          organizationId,
          transferId: OrganizationTransferIdSchema.make(
            "otr_01h455vb4pex5vsknk084sn02q"
          ),
        },
      }),
  },
  "GET /api/organizations/:organizationId/ownership-transfer": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
    call: (client, { organizationId }) =>
      client.organizationTransfers.getPending({
        params: { organizationId },
      }),
  },
  "POST /api/organizations/:organizationId/ownership-transfer": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
    call: (client, { organizationId }) =>
      client.organizationTransfers.create({
        params: { organizationId },
        payload: {
          initiatorStaysAsAdmin: true,
          targetOwnerEmail: uniqueEmail(),
        },
      }),
  },
  "GET /api/transfers/preview": {
    access: "session-only",
    call: (client) =>
      client.organizationTransfers.preview({
        query: { token: "invalid-token" },
      }),
  },
  "POST /api/transfers/accept": {
    access: "session-only",
    call: (client) =>
      client.organizationTransfers.accept({
        payload: { token: "invalid-token" },
      }),
  },
  "DELETE /api/organizations/:organizationId/outbound-webhooks/:outboundWebhookId":
    {
      access: "api-key",
      role: "admin",
      call: (client, { organizationId, outboundWebhookId }) =>
        client.outboundWebhooks.remove({
          params: { organizationId, outboundWebhookId },
        }),
      destructive: true,
      scopes: ["webhooks:write"],
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.delete({
          params: { organizationId, providerConnectionId },
        }),
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/lettermint-webhooks/secret":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.removeLettermintWebhookSecret({
          params: { organizationId, providerConnectionId },
        }),
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.removeSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
        }),
    },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.removeSmtpWebhookSecret({
          params: { organizationId, providerConnectionId },
        }),
    },
  "DELETE /api/organizations/:organizationId/sending-domains/:sendingDomainId":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.remove({
          params: { organizationId, sendingDomainId },
        }),
    },
  "DELETE /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, segmentId }) =>
      client.segments.remove({ params: { organizationId, segmentId } }),
    destructive: true,
    scopes: ["segments:write"],
  },
  "DELETE /api/organizations/:organizationId/suppressions/:suppressionId": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, suppressionId }) =>
      client.suppressions.remove({ params: { organizationId, suppressionId } }),
    destructive: true,
    scopes: ["suppressions:write"],
  },
  "DELETE /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, tagId }) =>
      client.tags.remove({ params: { organizationId, tagId } }),
    destructive: true,
    scopes: ["tags:write"],
  },
  "DELETE /api/organizations/:organizationId/templates/:templateId": {
    access: "api-key",
    anyOfScopes: ["templates:write", "campaigns:write"],
    role: "member",
    call: (client, { organizationId, templateId }) =>
      client.templates.remove({ params: { organizationId, templateId } }),
    destructive: true,
    scopes: [],
  },
  "DELETE /api/organizations/:organizationId/templates/:templateId/proofing/comments/:commentId":
    {
      access: "api-key",
      anyOfScopes: ["templates:write", "campaigns:write"],
      role: "member",
      call: (client, { organizationId, templateId }) =>
        client.templates.deleteProofingComment({
          params: {
            commentId: SAMPLE_PROOFING_COMMENT_ID,
            organizationId,
            templateId,
          },
        }),
      destructive: true,
      scopes: [],
    },
  "DELETE /api/organizations/:organizationId/templates/:templateId/proofing/link":
    {
      access: "api-key",
      anyOfScopes: ["templates:write", "campaigns:write"],
      role: "member",
      call: (client, { organizationId, templateId }) =>
        client.templates.revokeProofingLink({
          params: { organizationId, templateId },
        }),
      destructive: true,
      scopes: [],
    },
  "GET /api/account/onboarding-emails": {
    access: "session-only",
    call: (client) => client.account.getOnboardingEmailPreferences(),
  },
  "GET /api/account/step-up": {
    access: "session-only",
    call: (client) => client.account.stepUpStatus(),
  },
  "GET /api/account/ui-locale": {
    access: "session-only",
    call: (client) => client.account.getUiLocale(),
  },
  "GET /api/instance": {
    access: "public",
    call: (client) => client.instance.status(),
  },
  "GET /api/instance/billing-accounts": {
    access: "session-only",
    call: (client) => client.instance.listBillingAccounts({ query: {} }),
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
    role: "member",
    call: (client, { organizationId }) =>
      client.organizations.get({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/sidebar-counts": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.organizations.sidebarCounts({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/analytics/growth": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.analytics.growth({ params: { organizationId }, query: {} }),
    conditionalCases: [
      {
        call: (client, { listId, organizationId }) =>
          client.analytics.growth({
            params: { organizationId },
            query: { days: "30", listId },
          }),
        required: "lists:read",
      },
    ],
    scopes: ["campaigns:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/analytics/transactional": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.analytics.transactional({ params: { organizationId }, query: {} }),
    scopes: ["transactional:read"],
  },
  "GET /api/organizations/:organizationId/api-keys": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.apiKeys.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/automations": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.automations.list({ params: { organizationId } }),
    scopes: ["automations:read"],
  },
  "GET /api/organizations/:organizationId/automations/:automationId": {
    access: "api-key",
    role: "member",
    call: (client, { automationId, organizationId }) =>
      client.automations.get({ params: { automationId, organizationId } }),
    scopes: ["automations:read"],
  },
  "GET /api/organizations/:organizationId/automations/:automationId/runs": {
    access: "api-key",
    role: "member",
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
      role: "member",
      call: (client, { automationId, automationRunId, organizationId }) =>
        client.automations.getRunSteps({
          params: { automationId, organizationId, runId: automationRunId },
        }),
      scopes: ["automations:read"],
    },
  "GET /api/organizations/:organizationId/automations/:automationId/step-counts":
    {
      access: "api-key",
      role: "member",
      call: (client, { automationId, organizationId }) =>
        client.automations.getStepCounts({
          params: { automationId, organizationId },
          query: {},
        }),
      scopes: ["automations:read"],
    },
  "GET /api/organizations/:organizationId/blocks": {
    access: "api-key",
    anyOfScopes: ["templates:read", "campaigns:read"],
    role: "member",
    call: (client, { organizationId }) =>
      client.contentBlocks.list({ params: { organizationId }, query: {} }),
    scopes: [],
  },
  "GET /api/organizations/:organizationId/blocks/:blockId": {
    access: "api-key",
    anyOfScopes: ["templates:read", "campaigns:read"],
    role: "member",
    call: (client, { contentBlockId, organizationId }) =>
      client.contentBlocks.get({
        params: { blockId: contentBlockId, organizationId },
      }),
    scopes: [],
  },
  "GET /api/organizations/:organizationId/blocks/:blockId/usage": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, visualRowBlockId }) =>
      client.contentBlocks.usage({
        params: { blockId: visualRowBlockId, organizationId },
      }),
    scopes: ["templates:read", "campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.campaigns.list({ params: { organizationId }, query: {} }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.get({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/issues": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.issues({
        params: { campaignId, organizationId },
        query: { type: "hard-bounce" },
      }),
    scopes: ["campaigns:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/proofing": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.getProofing({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/report": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.report({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/overview": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.campaigns.overview({ params: { organizationId } }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/recipient-count": {
    access: "api-key",
    role: "member",
    call: (client, { listId, organizationId }) =>
      client.campaigns.countRecipients({
        params: { organizationId },
        query: { excludedListIds: [], listIds: [listId] },
      }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/contact-fields": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.contactFields.list({ params: { organizationId } }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    role: "member",
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.get({ params: { contactFieldId, organizationId } }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.contactImports.list({ params: { organizationId }, query: {} }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports/:importId": {
    access: "api-key",
    role: "member",
    call: (client, { contactImportId, organizationId }) =>
      client.contactImports.get({
        params: { importId: contactImportId, organizationId },
      }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports/:importId/skipped-rows":
    {
      access: "api-key",
      role: "member",
      call: (client, { contactImportId, organizationId }) =>
        client.contactImports.skippedRows({
          params: { importId: contactImportId, organizationId },
          query: {},
        }),
      scopes: ["contacts:read"],
    },
  "GET /api/organizations/:organizationId/contact-imports/:importId/skipped-rows/export":
    {
      access: "api-key",
      role: "member",
      call: (client, { contactImportId, organizationId }) =>
        client.contactImports.exportSkippedRows({
          params: { importId: contactImportId, organizationId },
        }),
      scopes: ["contacts:read"],
    },
  "GET /api/organizations/:organizationId/contact-imports/:importId/verification-estimate":
    {
      access: "api-key",
      role: "member",
      call: (client, { contactImportId, organizationId }) =>
        client.contactImports.verificationEstimate({
          params: { importId: contactImportId, organizationId },
          query: { emailColumn: 0 },
        }),
      scopes: ["contacts:read"],
    },
  "GET /api/organizations/:organizationId/contacts": {
    access: "api-key",
    role: "member",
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
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.contacts.get({ params: { contactId, organizationId } }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/consent-events": {
    access: "api-key",
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.contacts.consentEvents({ params: { contactId, organizationId } }),
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/timeline": {
    access: "api-key",
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.contacts.timeline({
        params: { contactId, organizationId },
        query: {},
      }),
    scopes: ["contacts:read", "events:read", "transactional:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/events": {
    access: "api-key",
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.events.listForContact({
        params: { contactId, organizationId },
        query: {},
      }),
    scopes: ["events:read"],
  },
  "GET /api/organizations/:organizationId/events/names": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.events.listNames({ params: { organizationId } }),
    scopes: ["events:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/export": {
    access: "api-key",
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.contacts.exportContact({ params: { contactId, organizationId } }),
    scopes: ["contacts:read", "events:read"],
  },
  "GET /api/organizations/:organizationId/contacts/export": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.contacts.export({ params: { organizationId }, query: {} }),
  },
  "GET /api/organizations/:organizationId/images": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.images.list({ params: { organizationId }, query: {} }),
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/invitations": {
    access: "session-only",
    role: "owner",
    call: (client, { organizationId }) =>
      client.invitations.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/lists": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.lists.list({ params: { organizationId } }),
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    role: "member",
    call: (client, { listId, organizationId }) =>
      client.lists.get({ params: { listId, organizationId } }),
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/lists/:listId/signup-form": {
    access: "api-key",
    role: "member",
    call: (client, { listId, organizationId }) =>
      client.lists.getSignupForm({ params: { listId, organizationId } }),
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/members": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.members.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/operations/failed-jobs": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.operations.listFailedJobs({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/operations/incoming-webhooks": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.operations.listIncomingWebhooks({
        params: { organizationId },
        query: {},
      }),
  },
  "GET /api/organizations/:organizationId/outbound-webhooks": {
    access: "api-key",
    role: "admin",
    call: (client, { organizationId }) =>
      client.outboundWebhooks.list({ params: { organizationId } }),
    scopes: ["webhooks:read"],
  },
  "GET /api/organizations/:organizationId/outbound-webhooks/deliveries": {
    access: "api-key",
    role: "admin",
    call: (client, { organizationId }) =>
      client.outboundWebhooks.listDeliveries({
        params: { organizationId },
        query: {},
      }),
    scopes: ["webhooks:read"],
  },
  "GET /api/organizations/:organizationId/outbound-webhooks/:outboundWebhookId":
    {
      access: "api-key",
      role: "admin",
      call: (client, { organizationId, outboundWebhookId }) =>
        client.outboundWebhooks.get({
          params: { organizationId, outboundWebhookId },
        }),
      scopes: ["webhooks:read"],
    },
  "POST /api/organizations/:organizationId/operations/failed-jobs/retry": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId, transactionalMessageId }) =>
      client.operations.retryFailedJob({
        params: { organizationId },
        payload: {
          id: transactionalMessageId,
          kind: "transactional_message",
        },
      }),
  },
  "POST /api/organizations/:organizationId/operations/incoming-webhooks/:providerDeliveryId/retry":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerDeliveryId }) =>
        client.operations.retryIncomingWebhook({
          params: { organizationId, providerDeliveryId },
        }),
    },
  "POST /api/organizations/:organizationId/outbound-webhooks": {
    access: "api-key",
    role: "admin",
    call: (client, { organizationId }) =>
      client.outboundWebhooks.create({
        params: { organizationId },
        payload: {
          description: "Matrix endpoint",
          events: ["contact.created"],
          url: "https://hooks.example.com/matrix",
        },
      }),
    scopes: ["webhooks:write"],
  },
  "POST /api/organizations/:organizationId/outbound-webhooks/deliveries/:outboundDeliveryId/retry":
    {
      access: "api-key",
      role: "admin",
      call: (client, { organizationId, outboundDeliveryId }) =>
        client.outboundWebhooks.retryDelivery({
          params: { organizationId, outboundDeliveryId },
        }),
      scopes: ["webhooks:write"],
    },
  "POST /api/organizations/:organizationId/outbound-webhooks/:outboundWebhookId/rotate-secret":
    {
      access: "api-key",
      role: "admin",
      call: (client, { organizationId, outboundWebhookId }) =>
        client.outboundWebhooks.rotateSecret({
          params: { organizationId, outboundWebhookId },
        }),
      scopes: ["webhooks:write"],
    },
  "POST /api/organizations/:organizationId/outbound-webhooks/:outboundWebhookId/test":
    {
      access: "api-key",
      role: "admin",
      call: (client, { organizationId, outboundWebhookId }) =>
        client.outboundWebhooks.test({
          params: { organizationId, outboundWebhookId },
        }),
      scopes: ["webhooks:write"],
    },
  "PUT /api/organizations/:organizationId/outbound-webhooks/:outboundWebhookId":
    {
      access: "api-key",
      role: "admin",
      call: (client, { organizationId, outboundWebhookId }) =>
        client.outboundWebhooks.update({
          params: { organizationId, outboundWebhookId },
          payload: { enabled: true },
        }),
      scopes: ["webhooks:write"],
    },
  "GET /api/organizations/:organizationId/provider-connections": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.providerConnections.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/lettermint-notifications-url":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.lettermintNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-notifications-url":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.mailgunNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-notifications-url":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.postmarkNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-notifications-url":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sendGridNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-notifications-url":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sesNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-notifications-url":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.smtpNotificationsUrl({
          params: { organizationId, providerConnectionId },
        }),
    },
  "GET /api/organizations/:organizationId/security-events": {
    access: "session-only",
    role: "owner",
    call: (client, { organizationId }) =>
      client.securityEvents.list({ params: { organizationId }, query: {} }),
  },
  "GET /api/organizations/:organizationId/segments": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.segments.list({ params: { organizationId } }),
    scopes: ["segments:read"],
  },
  "GET /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, segmentId }) =>
      client.segments.get({ params: { organizationId, segmentId } }),
    scopes: ["segments:read"],
  },
  "GET /api/organizations/:organizationId/segments/:segmentId/contacts": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, segmentId }) =>
      client.segments.contacts({
        params: { organizationId, segmentId },
        query: {},
      }),
    scopes: ["segments:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/sending-domains": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.sendingDomains.list({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/sending-domains/:sendingDomainId": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId, sendingDomainId }) =>
      client.sendingDomains.get({
        params: { organizationId, sendingDomainId },
      }),
  },
  "GET /api/organizations/:organizationId/suppressions": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.suppressions.list({ params: { organizationId }, query: {} }),
    scopes: ["suppressions:read"],
  },
  "GET /api/organizations/:organizationId/suppressions/export": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.suppressions.export({ params: { organizationId }, query: {} }),
    scopes: ["suppressions:read"],
  },
  "GET /api/organizations/:organizationId/tags": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.tags.list({ params: { organizationId } }),
    scopes: ["tags:read"],
  },
  "GET /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, tagId }) =>
      client.tags.get({ params: { organizationId, tagId } }),
    scopes: ["tags:read"],
  },
  "GET /api/organizations/:organizationId/templates": {
    access: "api-key",
    anyOfScopes: ["templates:read", "campaigns:read"],
    role: "member",
    call: (client, { organizationId }) =>
      client.templates.list({ params: { organizationId }, query: {} }),
    scopes: [],
  },
  "GET /api/organizations/:organizationId/templates/:templateId": {
    access: "api-key",
    anyOfScopes: ["templates:read", "campaigns:read"],
    role: "member",
    call: (client, { organizationId, templateId }) =>
      client.templates.get({ params: { organizationId, templateId } }),
    scopes: [],
  },
  "GET /api/organizations/:organizationId/templates/:templateId/proofing": {
    access: "api-key",
    anyOfScopes: ["templates:read", "campaigns:read"],
    role: "member",
    call: (client, { organizationId, templateId }) =>
      client.templates.getProofing({ params: { organizationId, templateId } }),
    scopes: [],
  },
  "GET /api/organizations/:organizationId/templates/:templateId/versions": {
    access: "api-key",
    anyOfScopes: ["templates:read", "campaigns:read"],
    role: "member",
    call: (client, { organizationId, templateId }) =>
      client.templates.listVersions({
        params: { organizationId, templateId },
        query: {},
      }),
    scopes: [],
  },
  "GET /api/organizations/:organizationId/templates/:templateId/versions/:versionId":
    {
      access: "api-key",
      anyOfScopes: ["templates:read", "campaigns:read"],
      role: "member",
      call: (client, { organizationId, templateId, templateVersionId }) =>
        client.templates.getVersion({
          params: {
            organizationId,
            templateId,
            versionId: templateVersionId,
          },
        }),
      scopes: [],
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
    role: "admin",
    call: (client, { organizationId }) =>
      client.apiKeys.create({
        params: { organizationId },
        payload: { name: "Nested", scopes: ["contacts:read"] },
      }),
  },
  "POST /api/organizations/:organizationId/campaigns": {
    access: "api-key",
    role: "member",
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
  "POST /api/organizations/:organizationId/campaigns/:campaignId/ab-winner": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.pickAbWinner({
        params: { campaignId, organizationId },
        payload: { variantId: "A" },
      }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/cancel": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.cancel({ params: { campaignId, organizationId } }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/duplicate": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.duplicate({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/blocks": {
    access: "api-key",
    anyOfScopes: ["templates:write", "campaigns:write"],
    role: "member",
    call: (client, { organizationId }) =>
      client.contentBlocks.create({
        params: { organizationId },
        payload: {
          category: "callout",
          content: "> Matrix callout block",
          format: "markdown",
          name: "Matrix Block",
        },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/pause": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.pause({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/preflight": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.preflight({
        params: { campaignId, organizationId },
        payload: {},
      }),
    scopes: ["campaigns:read"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/preview": {
    access: "api-key",
    role: "member",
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
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.resume({ params: { campaignId, organizationId } }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/send": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.send({ params: { campaignId, organizationId } }),
    destructive: true,
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/proofing/comments":
    {
      access: "api-key",
      role: "member",
      call: (client, { campaignId, organizationId }) =>
        client.campaigns.createProofingComment({
          params: { campaignId, organizationId },
          payload: { body: "Matrix review note" },
        }),
      scopes: ["campaigns:write"],
    },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/proofing/link":
    {
      access: "api-key",
      role: "member",
      call: (client, { campaignId, organizationId }) =>
        client.campaigns.createProofingLink({
          params: { campaignId, organizationId },
          payload: {},
        }),
      scopes: ["campaigns:write"],
    },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/report/link": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.createLiveReportLink({
        params: { campaignId, organizationId },
        payload: {},
      }),
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/test-send": {
    access: "session-only",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.testSend({
        params: { campaignId, organizationId },
        payload: {},
      }),
  },
  "POST /api/organizations/:organizationId/contact-fields": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.contactFields.create({
        params: { organizationId },
        payload: { key: nextFieldKey(), name: "Matrix Field", type: "text" },
      }),
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contact-imports": {
    access: "api-key",
    role: "member",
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
  "POST /api/organizations/:organizationId/contact-imports/live/lists": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.contactImports.liveLists({
        params: { organizationId },
        payload: {
          apiKey: Redacted.make("mc-00000000-us14"),
          platform: "mailchimp",
        },
      }),
  },
  "POST /api/organizations/:organizationId/contact-imports/live/pull": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.contactImports.livePull({
        params: { organizationId },
        payload: {
          apiKey: Redacted.make("mc-00000000-us14"),
          platform: "mailchimp",
          sourceId: "aud_test_1",
          sourceName: "Main Audience",
        },
      }),
  },
  "POST /api/organizations/:organizationId/contact-imports/:importId/start": {
    access: "api-key",
    role: "member",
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
    role: "member",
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
  "PUT /api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/consent":
    {
      access: "api-key",
      role: "member",
      call: (client, { contactId, listId, organizationId }) =>
        client.contacts.updateSubscriptionConsent({
          params: { contactId, listId, organizationId },
          payload: { legalBasis: "express" },
        }),
      scopes: ["contacts:write"],
    },
  "POST /api/organizations/:organizationId/contacts/:contactId/lists/:listId/reconfirm":
    {
      access: "api-key",
      role: "member",
      call: (client, { contactId, listId, organizationId }) =>
        client.contacts.sendReconfirmation({
          params: { contactId, listId, organizationId },
        }),
      scopes: ["contacts:write"],
    },
  "POST /api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/unsubscribe":
    {
      access: "api-key",
      role: "member",
      call: (client, { contactId, listId, organizationId }) =>
        client.contacts.unsubscribe({
          params: { contactId, listId, organizationId },
        }),
      scopes: ["contacts:write"],
    },
  "POST /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": {
    access: "api-key",
    role: "member",
    anyOfScopes: ["contacts:write", "tags:write"],
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.addTag({
        params: { contactId, organizationId, tagId },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/contacts/tags/attach": {
    access: "api-key",
    role: "member",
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
    role: "member",
    anyOfScopes: ["contacts:write", "tags:write"],
    call: (client, { contactId, organizationId, tagId }) =>
      client.contacts.detachTags({
        params: { organizationId },
        payload: { contactIds: [contactId], tagIds: [tagId] },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/identify": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.contacts.identify({
        params: { organizationId },
        payload: {
          traits: { email: uniqueEmail(), plan: "pro" },
          userId: "matrix-user-1",
        },
      }),
    conditionalCases: [
      {
        call: (client, { listId, organizationId }) =>
          client.contacts.identify({
            params: { organizationId },
            payload: {
              email: uniqueEmail(),
              listIds: [listId],
            },
          }),
        required: "lists:write",
      },
    ],
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/images": {
    access: "api-key",
    role: "member",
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
    role: "owner",
    call: (client, { organizationId }) =>
      client.invitations.create({
        params: { organizationId },
        payload: { email: uniqueEmail(), role: "member" },
      }),
  },
  "POST /api/organizations/:organizationId/invitations/:invitationId/resend": {
    access: "session-only",
    role: "owner",
    call: (client, { invitationId, organizationId }) =>
      client.invitations.resend({ params: { invitationId, organizationId } }),
  },
  "POST /api/organizations/:organizationId/lists": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.lists.create({
        params: { organizationId },
        payload: { name: "Matrix List" },
      }),
    scopes: ["lists:write"],
  },
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions": {
    access: "api-key",
    role: "member",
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
      role: "member",
      call: (client, { contactId, listId, organizationId }) =>
        client.lists.resendConfirmation({
          params: { contactId, listId, organizationId },
        }),
      scopes: ["lists:write"],
    },
  "POST /api/organizations/:organizationId/provider-connections": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.providerConnections.create({
        params: { organizationId },
        payload: SAMPLE_SMTP,
      }),
  },
  "POST /api/organizations/:organizationId/provider-connections/inspect": {
    access: "session-only",
    role: "admin",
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
      role: "admin",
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
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configureMailgunWebhooks({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/setup":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configurePostmarkWebhooks({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/setup":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.configureSendGridWebhooks({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-bounce-preflight":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.runSesBouncePreflight({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-identities":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.createSesDomainIdentity({
          params: { organizationId, providerConnectionId },
          payload: { domain: "matrix.example" },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/poll":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.pollSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/verify":
    {
      access: "session-only",
      role: "admin",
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
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.sendTestEmail({
          params: { organizationId, providerConnectionId },
          payload: { to: "check@example.com" },
        }),
    },
  "POST /api/organizations/:organizationId/sending-domains": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.sendingDomains.create({
        params: { organizationId },
        payload: { dkimSelectors: ["s1"], domain: "matrix.example" },
      }),
  },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/check":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.check({
          params: { organizationId, sendingDomainId },
        }),
    },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/cloudflare-dns":
    {
      access: "session-only",
      role: "admin",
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
    role: "admin",
    call: (client, { organizationId }) =>
      client.providerConnections.createSesSetupSession({
        params: { organizationId },
        payload: { region: "eu-west-1" },
      }),
  },
  "GET /api/organizations/:organizationId/ses-setup-sessions/:setupSessionId": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId, setupSessionId }) =>
      client.providerConnections.getSesSetupSession({
        params: { organizationId, setupSessionId },
      }),
  },
  "PUT /api/organizations/:organizationId/sending-domains/:sendingDomainId": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId, sendingDomainId }) =>
      client.sendingDomains.update({
        params: { organizationId, sendingDomainId },
        payload: { dkimSelectors: ["s1"], returnPath: null },
      }),
  },
  "POST /api/organizations/:organizationId/suppressions": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.suppressions.add({
        params: { organizationId },
        payload: { emails: [uniqueEmail()] },
      }),
    scopes: ["suppressions:write"],
  },
  "GET /api/organizations/:organizationId/sunset-policy": {
    access: "api-key",
    role: "admin",
    call: (client, { organizationId }) =>
      client.sunsetPolicies.get({
        params: { organizationId },
      }),
    scopes: ["contacts:read"],
  },
  "PUT /api/organizations/:organizationId/sunset-policy": {
    access: "api-key",
    role: "admin",
    call: (client, { organizationId }) =>
      client.sunsetPolicies.update({
        params: { organizationId },
        payload: {
          action: "unsubscribe_all_lists",
          enabled: false,
          engagementBasis: "verified_human_clicks",
          excludedListIds: [],
          inactivityDays: 180,
          minEmailsDelivered: 5,
          tagId: null,
          warningDaysBefore: 14,
        },
      }),
    conditionalCases: [
      {
        call: (client, { listId, organizationId }) =>
          client.sunsetPolicies.update({
            params: { organizationId },
            payload: {
              action: "unsubscribe_all_lists",
              enabled: false,
              engagementBasis: "verified_human_clicks",
              excludedListIds: [listId],
              inactivityDays: 180,
              minEmailsDelivered: 5,
              tagId: null,
              warningDaysBefore: null,
            },
          }),
        required: "lists:read",
      },
      {
        call: (client, { organizationId, tagId }) =>
          client.sunsetPolicies.update({
            params: { organizationId },
            payload: {
              action: "tag_only",
              enabled: false,
              engagementBasis: "verified_human_clicks",
              excludedListIds: [],
              inactivityDays: 180,
              minEmailsDelivered: 5,
              tagId,
              warningDaysBefore: null,
            },
          }),
        required: "tags:read",
      },
    ],
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/sunset-policy/preview": {
    access: "api-key",
    role: "admin",
    call: (client, { organizationId }) =>
      client.sunsetPolicies.preview({
        params: { organizationId },
        payload: {
          action: "unsubscribe_all_lists",
          engagementBasis: "verified_human_clicks",
          excludedListIds: [],
          inactivityDays: 180,
          minEmailsDelivered: 5,
          tagId: null,
          warningDaysBefore: 14,
        },
      }),
    conditionalCases: [
      {
        call: (client, { listId, organizationId }) =>
          client.sunsetPolicies.preview({
            params: { organizationId },
            payload: {
              action: "unsubscribe_all_lists",
              engagementBasis: "verified_human_clicks",
              excludedListIds: [listId],
              inactivityDays: 180,
              minEmailsDelivered: 5,
              tagId: null,
              warningDaysBefore: null,
            },
          }),
        required: "lists:read",
      },
      {
        call: (client, { organizationId, tagId }) =>
          client.sunsetPolicies.preview({
            params: { organizationId },
            payload: {
              action: "tag_only",
              engagementBasis: "verified_human_clicks",
              excludedListIds: [],
              inactivityDays: 180,
              minEmailsDelivered: 5,
              tagId,
              warningDaysBefore: null,
            },
          }),
        required: "tags:read",
      },
    ],
    scopes: ["contacts:read"],
  },
  "POST /api/organizations/:organizationId/sunset-policy/win-back-automation": {
    access: "api-key",
    role: "admin",
    call: (client, { organizationId }) =>
      client.sunsetPolicies.createWinBackAutomation({
        params: { organizationId },
      }),
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/events": {
    access: "api-key",
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.events.create({
        params: { organizationId },
        payload: { contactId, name: "matrix_checked" },
      }),
    scopes: ["events:write"],
  },
  "POST /api/organizations/:organizationId/track": {
    access: "api-key",
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.events.track({
        params: { organizationId },
        payload: {
          contactId,
          event: "Matrix Tracked",
          properties: { ok: true },
        },
      }),
    scopes: ["events:write"],
  },
  "POST /api/organizations/:organizationId/segments": {
    access: "api-key",
    role: "member",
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
    role: "member",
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
    role: "member",
    call: (client, { organizationId }) =>
      client.tags.create({
        params: { organizationId },
        payload: { name: nextTagName() },
      }),
    scopes: ["tags:write"],
  },
  "POST /api/organizations/:organizationId/templates": {
    access: "api-key",
    anyOfScopes: ["templates:write", "campaigns:write"],
    role: "member",
    call: (client, { organizationId }) =>
      client.templates.create({
        params: { organizationId },
        payload: {
          format: "html",
          html: "<p>Template</p>",
          name: "Matrix Template",
        },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/templates/import": {
    access: "api-key",
    anyOfScopes: ["templates:write", "campaigns:write"],
    role: "member",
    call: (client, { organizationId }) =>
      client.templates.import({
        params: { organizationId },
        payload: {
          dryRun: true,
          format: "html",
          source: "<p>Hello *|FNAME|*</p>",
        },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/templates/check-links": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.templates.checkLinks({
        params: { organizationId },
        payload: {
          urls: ["https://example.com"],
        },
      }),
  },
  "POST /api/organizations/:organizationId/blocks/:blockId/sync": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, visualRowBlockId }) =>
      client.contentBlocks.sync({
        params: { blockId: visualRowBlockId, organizationId },
        payload: {
          row: SAMPLE_VISUAL_ROW,
          rowDocumentVersion: 7,
        },
      }),
    scopes: ["templates:write", "campaigns:write"],
  },
  "POST /api/organizations/:organizationId/templates/:templateId/publish": {
    access: "api-key",
    anyOfScopes: ["templates:write", "campaigns:write"],
    role: "member",
    call: (client, { organizationId, templateId }) =>
      client.templates.publish({
        params: { organizationId, templateId },
        payload: { note: "Matrix publish" },
      }),
    scopes: [],
  },
  "POST /api/organizations/:organizationId/templates/:templateId/versions/:versionId/rollback":
    {
      access: "api-key",
      anyOfScopes: ["templates:write", "campaigns:write"],
      role: "member",
      call: (client, { organizationId, templateId, templateVersionId }) =>
        client.templates.rollback({
          params: {
            organizationId,
            templateId,
            versionId: templateVersionId,
          },
          payload: { publish: false },
        }),
      scopes: [],
    },
  "POST /api/organizations/:organizationId/templates/:templateId/campaigns": {
    access: "api-key",
    role: "member",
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
  "POST /api/organizations/:organizationId/templates/:templateId/clone": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId, templateId }) =>
      client.templates.clone({
        params: { organizationId, templateId },
        payload: { targetOrganizationId: organizationId },
      }),
  },
  "POST /api/organizations/:organizationId/templates/:templateId/proofing/comments":
    {
      access: "api-key",
      anyOfScopes: ["templates:write", "campaigns:write"],
      role: "member",
      call: (client, { organizationId, templateId }) =>
        client.templates.createProofingComment({
          params: { organizationId, templateId },
          payload: { body: "Matrix template note" },
        }),
      scopes: [],
    },
  "POST /api/organizations/:organizationId/templates/:templateId/proofing/link":
    {
      access: "api-key",
      anyOfScopes: ["templates:write", "campaigns:write"],
      role: "member",
      call: (client, { organizationId, templateId }) =>
        client.templates.createProofingLink({
          params: { organizationId, templateId },
          payload: {},
        }),
      scopes: [],
    },
  "POST /api/organizations/:organizationId/segments/:segmentId/clone": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId, segmentId }) =>
      client.segments.clone({
        params: { organizationId, segmentId },
        payload: { targetOrganizationId: organizationId },
      }),
  },
  "PUT /api/account/onboarding-emails": {
    access: "session-only",
    call: (client) =>
      client.account.updateOnboardingEmailPreferences({
        payload: { enabled: false },
      }),
  },
  "PUT /api/account/ui-locale": {
    access: "session-only",
    call: (client) =>
      client.account.updateUiLocale({
        payload: { uiLocale: "de" },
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
    role: "member",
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
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.schedule({
        params: { campaignId, organizationId },
        payload: { localDateTime: "2099-12-01T09:00", timeZone: "UTC" },
      }),
    scopes: ["campaigns:write"],
  },
  "PUT /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    role: "member",
    call: (client, { contactFieldId, organizationId }) =>
      client.contactFields.update({
        params: { contactFieldId, organizationId },
        payload: { name: "Updated Matrix Field" },
      }),
    scopes: ["contacts:write"],
  },
  "PUT /api/organizations/:organizationId/contacts/:contactId": {
    access: "api-key",
    role: "member",
    call: (client, { contactId, organizationId }) =>
      client.contacts.update({
        params: { contactId, organizationId },
        payload: { fields: {} },
      }),
    scopes: ["contacts:write"],
  },
  "PUT /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    role: "member",
    call: (client, { listId, organizationId }) =>
      client.lists.update({
        params: { listId, organizationId },
        payload: { doubleOptIn: false, name: "Updated List" },
      }),
    scopes: ["lists:write"],
  },
  "PUT /api/organizations/:organizationId/lists/:listId/signup-form": {
    access: "api-key",
    role: "member",
    call: (client, { listId, organizationId }) =>
      client.lists.updateSignupForm({
        params: { listId, organizationId },
        payload: { enabled: false, slug: null },
      }),
    scopes: ["lists:write"],
  },
  "PATCH /api/organizations/:organizationId/brand-kit": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateBrandKit({
        params: { organizationId },
        payload: {
          brandKit: {
            accentColor: "#d4380f",
            backgroundColor: "#f4f4f5",
            enforceBrandInCheck: true,
            fontFamily: "system-sans",
            footerAddress: null,
            lockEmailStyleForMembers: false,
            logoUrl: null,
            maxHtmlKilobytes: 102,
            primaryColor: "#111113",
            socialLinks: [],
            textColor: "#18181b",
          },
        },
      }),
  },
  "PUT /api/organizations/:organizationId/blocks/:blockId": {
    access: "api-key",
    anyOfScopes: ["templates:write", "campaigns:write"],
    role: "member",
    call: (client, { contentBlockId, organizationId }) =>
      client.contentBlocks.update({
        params: { blockId: contentBlockId, organizationId },
        payload: {
          category: "cta",
          content: "[[Updated CTA]](https://example.com)",
          format: "markdown",
          name: "Updated Matrix Block",
        },
      }),
    scopes: [],
  },
  "PUT /api/organizations/:organizationId/members/:memberId/role": {
    access: "session-only",
    role: "owner",
    call: (client, { memberId, organizationId }) =>
      client.members.updateRole({
        params: { memberId, organizationId },
        payload: { role: "admin" },
      }),
  },
  "PUT /api/organizations/:organizationId/name": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateName({
        params: { organizationId },
        payload: { name: "Renamed Matrix Org" },
      }),
  },
  "PUT /api/organizations/:organizationId/onboarding-goal": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateOnboardingGoal({
        params: { organizationId },
        payload: { onboardingGoal: "transactional_api" },
      }),
  },
  "PUT /api/organizations/:organizationId/postal-address": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updatePostalAddress({
        params: { organizationId },
        payload: { postalAddress: "14 Mill Lane, Bristol" },
      }),
  },
  "PUT /api/organizations/:organizationId/recipient-settings": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateRecipientSettings({
        params: { organizationId },
        payload: {
          legalFooter: "Angaben gemäß § 5 DDG",
          recipientLocale: "de",
        },
      }),
  },
  "GET /api/organizations/:organizationId/consent-manager/secret": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.getConsentManagerSecret({
        params: { organizationId },
      }),
  },
  "POST /api/organizations/:organizationId/consent-manager/secret/rotate": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.rotateConsentManagerSecret({
        params: { organizationId },
      }),
  },
  "GET /api/organizations/:organizationId/security-policy": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.organizations.getTwoFactorPolicy({ params: { organizationId } }),
  },
  "PUT /api/organizations/:organizationId/security-policy": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateTwoFactorPolicy({
        params: { organizationId },
        payload: { requireTwoFactor: false },
      }),
  },
  "PUT /api/organizations/:organizationId/tracking-privacy": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateTrackingPrivacyProfile({
        params: { organizationId },
        payload: { trackingPrivacyProfile: "strict_default_off" },
      }),
  },
  "PUT /api/organizations/:organizationId/transactional-settings": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateTransactionalSettings({
        params: { organizationId },
        payload: { bodyRetentionDays: 14 },
      }),
  },
  "PUT /api/organizations/:organizationId/preference-center": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updatePreferenceCenterSettings({
        params: { organizationId },
        payload: {
          preferenceCenterShowBrandLogo: true,
          preferenceCenterShowFrequency: true,
          snoozePresetsDays: [7, 30, 60],
        },
      }),
  },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.update({
          params: { organizationId, providerConnectionId },
          payload: SAMPLE_SMTP,
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/campaign-default":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.makeCampaignDefault({
          params: { organizationId, providerConnectionId },
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/lettermint-webhooks/secret":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.saveLettermintWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: {
            webhookSecret: Redacted.make("lm_whsec_aaaa_aaaa_aaaa"),
          },
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/signing-key":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.saveMailgunSigningKey({
          params: { organizationId, providerConnectionId },
          payload: { httpSigningKey: Redacted.make("test-sign-aaaa") },
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/secret":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.savePostmarkWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: { webhookSecret: Redacted.make("test-sec-aaaa") },
        }),
    },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/public-key":
    {
      access: "session-only",
      role: "admin",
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
      role: "admin",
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
      role: "admin",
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
      role: "admin",
      call: (client, { organizationId, providerConnectionId }) =>
        client.providerConnections.makeTransactionalDefault({
          params: { organizationId, providerConnectionId },
        }),
    },
  "POST /api/organizations/:organizationId/transactional/send": {
    access: "api-key",
    role: "member",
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
  "POST /api/organizations/:organizationId/transactional/send-batch": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.transactional.sendBatch({
        params: { organizationId },
        payload: {
          messages: [
            {
              html: "<p>Matrix batch transactional</p>",
              subject: "Matrix Batch Transactional",
              to: "recipient@example.com",
            },
          ],
        },
      }),
    scopes: ["transactional:send"],
  },
  "GET /api/organizations/:organizationId/transactional": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId }) =>
      client.transactional.list({
        params: { organizationId },
        query: {},
      }),
    scopes: ["transactional:read"],
  },
  "GET /api/organizations/:organizationId/transactional/:messageId": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, transactionalMessageId }) =>
      client.transactional.get({
        params: { messageId: transactionalMessageId, organizationId },
      }),
    scopes: ["transactional:read"],
  },
  "PATCH /api/organizations/:organizationId/archive-settings": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateArchiveSettings({
        params: { organizationId },
        payload: {
          description: null,
          enabled: false,
          slug: null,
          title: null,
        },
      }),
  },
  "PATCH /api/organizations/:organizationId/campaigns/:campaignId/archive": {
    access: "api-key",
    role: "member",
    call: (client, { campaignId, organizationId }) =>
      client.campaigns.updateArchive({
        params: { campaignId, organizationId },
        payload: { publishedToArchive: false },
      }),
    scopes: ["campaigns:write"],
  },
  "PATCH /api/organizations/:organizationId/campaigns/:campaignId/proofing/comments/:commentId":
    {
      access: "api-key",
      role: "member",
      call: (client, { campaignId, organizationId }) =>
        client.campaigns.resolveProofingComment({
          params: {
            campaignId,
            commentId: SAMPLE_PROOFING_COMMENT_ID,
            organizationId,
          },
          payload: { resolved: true },
        }),
      scopes: ["campaigns:write"],
    },
  "PATCH /api/organizations/:organizationId/templates/:templateId/proofing/comments/:commentId":
    {
      access: "api-key",
      anyOfScopes: ["templates:write", "campaigns:write"],
      role: "member",
      call: (client, { organizationId, templateId }) =>
        client.templates.resolveProofingComment({
          params: {
            commentId: SAMPLE_PROOFING_COMMENT_ID,
            organizationId,
            templateId,
          },
          payload: { resolved: true },
        }),
      scopes: [],
    },
  "PATCH /api/organizations/:organizationId/transactional/:messageId/schedule":
    {
      access: "api-key",
      role: "member",
      call: (client, { organizationId, transactionalMessageId }) =>
        client.transactional.reschedule({
          params: { messageId: transactionalMessageId, organizationId },
          payload: {
            sendAt: DateTime.makeUnsafe("2099-01-01T12:00:00.000Z"),
          },
        }),
      scopes: ["transactional:send"],
    },
  "POST /api/organizations/:organizationId/transactional/:messageId/cancel": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, transactionalMessageId }) =>
      client.transactional.cancel({
        params: { messageId: transactionalMessageId, organizationId },
      }),
    scopes: ["transactional:send"],
  },
  "POST /api/organizations/:organizationId/transactional/:messageId/replay": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, transactionalMessageId }) =>
      client.transactional.replay({
        params: { messageId: transactionalMessageId, organizationId },
      }),
    scopes: ["transactional:send"],
  },
  "PUT /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    role: "member",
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
    anyOfScopes: ["templates:write", "campaigns:write"],
    role: "member",
    call: (client, { organizationId, templateId }) =>
      client.templates.update({
        params: { organizationId, templateId },
        payload: {
          format: "html",
          html: "<p>Updated Template</p>",
          name: "Updated Matrix Template",
        },
      }),
    scopes: [],
  },
  "PUT /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    role: "member",
    call: (client, { organizationId, tagId }) =>
      client.tags.update({
        params: { organizationId, tagId },
        payload: { name: "Updated Matrix Tag" },
      }),
    scopes: ["tags:write"],
  },
  "POST /api/organizations/:organizationId/automations": {
    access: "api-key",
    role: "member",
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
    role: "member",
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
    role: "member",
    call: (client, { automationId, organizationId }) =>
      client.automations.publish({ params: { automationId, organizationId } }),
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/pause": {
    access: "api-key",
    role: "member",
    call: (client, { automationId, organizationId }) =>
      client.automations.pause({ params: { automationId, organizationId } }),
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/resume": {
    access: "api-key",
    role: "member",
    call: (client, { automationId, organizationId }) =>
      client.automations.resume({ params: { automationId, organizationId } }),
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/archive": {
    access: "api-key",
    role: "member",
    call: (client, { automationId, organizationId }) =>
      client.automations.archive({ params: { automationId, organizationId } }),
    destructive: true,
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/simulate":
    {
      access: "api-key",
      role: "member",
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
      role: "member",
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
  "POST /api/organizations/:organizationId/automations/:automationId/clone": {
    access: "session-only",
    role: "admin",
    call: (client, { automationId, organizationId }) =>
      client.automations.clone({
        params: { automationId, organizationId },
        payload: { targetOrganizationId: organizationId },
      }),
  },
  "GET /api/organizations/:organizationId/integrations/address-verification": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.integrations.getAddressVerification({
        params: { organizationId },
      }),
  },
  "PUT /api/organizations/:organizationId/integrations/address-verification": {
    access: "session-only",
    role: "admin",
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
      role: "admin",
      call: (client, { organizationId }) =>
        client.integrations.updateAddressVerification({
          params: { organizationId },
          payload: { enabled: false },
        }),
    },
  "DELETE /api/organizations/:organizationId/integrations/address-verification":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId }) =>
        client.integrations.disconnectAddressVerification({
          params: { organizationId },
        }),
    },
  "GET /api/organizations/:organizationId/integrations/ai-writing": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.integrations.getAiWriting({
        params: { organizationId },
      }),
  },
  "PUT /api/organizations/:organizationId/integrations/ai-writing": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.integrations.saveAiWriting({
        params: { organizationId },
        payload: {
          apiKey: Redacted.make("test-or-0000000000000000"),
          model: "anthropic/claude-sonnet-4",
          provider: "openrouter",
        },
      }),
  },
  "POST /api/organizations/:organizationId/integrations/ai-writing/test": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.integrations.testAiWriting({
        params: { organizationId },
        payload: {
          apiKey: Redacted.make("test-or-0000000000000000"),
          model: "anthropic/claude-sonnet-4",
          provider: "openrouter",
        },
      }),
  },
  "DELETE /api/organizations/:organizationId/integrations/ai-writing": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.integrations.removeAiWriting({
        params: { organizationId },
      }),
  },
  "POST /api/organizations/:organizationId/ai/complete": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.integrations.completeAiWriting({
        params: { organizationId },
        payload: {
          schemaName: "MailquiltRewriteText",
          systemPrompt: "Return JSON only.",
          task: "rewrite-text",
          userPrompt: "Shorten this sentence.",
        },
      }),
  },
  "GET /api/organizations/:organizationId/incoming-webhooks": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.incomingWebhooks.list({ params: { organizationId } }),
  },
  "POST /api/organizations/:organizationId/incoming-webhooks": {
    access: "session-only",
    role: "admin",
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
    role: "admin",
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.get({
        params: { organizationId, webhookId: incomingWebhookId },
      }),
  },
  "PUT /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    access: "session-only",
    role: "admin",
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.update({
        params: { organizationId, webhookId: incomingWebhookId },
        payload: { name: "Updated Matrix Hook" },
      }),
  },
  "DELETE /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    access: "session-only",
    role: "admin",
    call: (client, { incomingWebhookId, organizationId }) =>
      client.incomingWebhooks.remove({
        params: { organizationId, webhookId: incomingWebhookId },
      }),
  },
  "POST /api/organizations/:organizationId/incoming-webhooks/:webhookId/rotate-secret":
    {
      access: "session-only",
      role: "admin",
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.rotateSecret({
          params: { organizationId, webhookId: incomingWebhookId },
          payload: { secret: Redacted.make("rotated_whsec_123456") },
        }),
    },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/samples":
    {
      access: "session-only",
      role: "admin",
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.listSamples({
          params: { organizationId, webhookId: incomingWebhookId },
        }),
    },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/deliveries":
    {
      access: "session-only",
      role: "admin",
      call: (client, { incomingWebhookId, organizationId }) =>
        client.incomingWebhooks.listDeliveries({
          params: { organizationId, webhookId: incomingWebhookId },
        }),
    },
  "GET /api/organizations/:organizationId/settings/address-checks": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.organizations.getAddressCheckSettings({
        params: { organizationId },
      }),
  },
  "PUT /api/organizations/:organizationId/settings/address-checks": {
    access: "session-only",
    role: "admin",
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
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.publishTrackingDomainCloudflareDns({
        params: { organizationId },
        payload: {
          apiToken: Redacted.make("cf_test_token"),
          mode: "preview",
        },
      }),
  },
  "GET /api/organizations/:organizationId/tracking-domain/domain-connect": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.getTrackingDomainConnect({
        params: { organizationId },
      }),
  },
  "POST /api/organizations/:organizationId/tracking-domain/domain-connect/start":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId }) =>
        client.organizations.startTrackingDomainConnect({
          params: { organizationId },
        }),
    },
  "POST /api/organizations/:organizationId/tracking-domain/domain-connect/complete":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId }) =>
        client.organizations.completeTrackingDomainConnect({
          params: { organizationId },
          payload: { state: "invalid-matrix-state" },
        }),
    },
  "GET /api/organizations/:organizationId/sending-domains/:sendingDomainId/domain-connect":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.getDomainConnect({
          params: { organizationId, sendingDomainId },
        }),
    },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/domain-connect/start":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.startDomainConnect({
          params: { organizationId, sendingDomainId },
          payload: { dmarcPolicy: "none" },
        }),
    },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/domain-connect/complete":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId, sendingDomainId }) =>
        client.sendingDomains.completeDomainConnect({
          params: { organizationId, sendingDomainId },
          payload: { state: "invalid-matrix-state" },
        }),
    },
  "POST /api/organizations/:organizationId/tracking-domain/verify": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.verifyTrackingDomain({
        params: { organizationId },
      }),
  },
  "PUT /api/organizations/:organizationId/tracking-domain": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updateTrackingDomain({
        params: { organizationId },
        payload: { trackingDomain: "track.acme.example" },
      }),
  },
  "GET /api/organizations/:organizationId/public-pages-domain": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.organizations.getPublicPagesDomain({
        params: { organizationId },
      }),
  },
  "PUT /api/organizations/:organizationId/public-pages-domain": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.updatePublicPagesDomain({
        params: { organizationId },
        payload: { publicPagesDomain: "pages.acme.example" },
      }),
  },
  "DELETE /api/organizations/:organizationId/public-pages-domain": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.removePublicPagesDomain({
        params: { organizationId },
      }),
  },
  "POST /api/organizations/:organizationId/public-pages-domain/verify": {
    access: "session-only",
    role: "admin",
    call: (client, { organizationId }) =>
      client.organizations.verifyPublicPagesDomain({
        params: { organizationId },
      }),
  },
  "POST /api/organizations/:organizationId/public-pages-domain/cloudflare-dns":
    {
      access: "session-only",
      role: "admin",
      call: (client, { organizationId }) =>
        client.organizations.publishPublicPagesDomainCloudflareDns({
          params: { organizationId },
          payload: {
            apiToken: Redacted.make("cf_test_token"),
            mode: "preview",
          },
        }),
    },
  "GET /api/organizations/:organizationId/billing": {
    access: "session-only",
    role: "member",
    call: (client, { organizationId }) =>
      client.billing.get({ params: { organizationId } }),
  },
  "GET /api/organizations/:organizationId/billing/organizations-health": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
    call: (client, { organizationId }) =>
      client.billing.organizationsHealth({ params: { organizationId } }),
  },
  "POST /api/organizations/:organizationId/billing/checkout": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
    call: (client, { organizationId }) =>
      client.billing.createCheckout({
        params: { organizationId },
        payload: { billingInterval: "monthly", plan: "pro" },
      }),
  },
  "POST /api/organizations/:organizationId/billing/portal": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
    call: (client, { organizationId }) =>
      client.billing.createPortal({ params: { organizationId } }),
  },
  "POST /api/organizations/:organizationId/billing/high-volume-verification-request":
    {
      access: "session-only",
      billingAccountOwnerOnly: true,
      role: "owner",
      call: (client, { organizationId }) =>
        client.billing.requestHighVolumeVerification({
          params: { organizationId },
        }),
    },
  "POST /api/organizations/:organizationId/billing/extend-trial": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
    call: (client, { organizationId }) =>
      client.billing.extendTrial({ params: { organizationId } }),
  },
  "POST /api/organizations/:organizationId/billing/feedback": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
    call: (client, { organizationId }) =>
      client.billing.submitFeedback({
        params: { organizationId },
        payload: {
          context: "trial_expired",
          note: "Testing feedback endpoint",
          reasonCode: "pricing",
        },
      }),
  },
  "PUT /api/organizations/:organizationId/billing/plan": {
    access: "session-only",
    billingAccountOwnerOnly: true,
    role: "owner",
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
  "PUT /api/organizations/:organizationId/billing/organizations/:targetOrganizationId/quota":
    {
      access: "session-only",
      billingAccountOwnerOnly: true,
      role: "owner",
      call: (client, { organizationId }) =>
        client.billing.setOrganizationQuota({
          params: { organizationId, targetOrganizationId: organizationId },
          payload: {
            monthlyHardSendQuota: 50_000,
            monthlySoftSendQuota: 40_000,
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
} as const satisfies Readonly<Record<string, EndpointMatrixEntry>>;

export const allEndpointsInContract = () => {
  const endpoints: string[] = [];

  HttpApi.reflect(MailquiltApi, {
    onEndpoint: ({ endpoint }) => {
      endpoints.push(`${endpoint.method} ${endpoint.path}`);
    },
    onGroup: () => null,
  });

  return endpoints.toSorted();
};

export const tenantEndpointsInContract = () => {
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

export const tenantEndpointMatrixEntries = () => {
  const entries: (readonly [string, TenantEndpointMatrixEntry])[] = [];

  for (const [key, entry] of Object.entries<EndpointMatrixEntry>(
    ENDPOINT_MATRIX
  )) {
    if (entry.role !== undefined) {
      entries.push([key, { ...entry, role: entry.role }]);
    }
  }

  return entries;
};

export const billingMutationEndpointsInContract = () => {
  const endpoints: string[] = [];

  HttpApi.reflect(MailquiltApi, {
    onEndpoint: ({ endpoint }) => {
      const isBillingPath =
        endpoint.path.startsWith(
          "/api/organizations/:organizationId/billing"
        ) &&
        !(
          endpoint.method === "GET" &&
          endpoint.path === "/api/organizations/:organizationId/billing"
        );

      const isOwnershipTransferPath = endpoint.path.startsWith(
        "/api/organizations/:organizationId/ownership-transfer"
      );

      if (isBillingPath || isOwnershipTransferPath) {
        endpoints.push(`${endpoint.method} ${endpoint.path}`);
      }
    },
    onGroup: () => null,
  });

  return endpoints.toSorted();
};

export const billingAccountOwnerOnlyEntries = () => {
  const entries: (readonly [string, EndpointMatrixEntry])[] = [];

  for (const [key, entry] of Object.entries<EndpointMatrixEntry>(
    ENDPOINT_MATRIX
  )) {
    if (entry.access === "session-only" && entry.billingAccountOwnerOnly) {
      entries.push([key, entry]);
    }
  }

  return entries.toSorted(([a], [b]) => a.localeCompare(b));
};

export interface SeedEndpointMatrixTargetOptions {
  readonly memberId?: MemberId;
  readonly organizationId?: OrganizationId;
  readonly organizationName?: string;
}

export const seedEndpointMatrixTarget = (
  owner: MatrixClient,
  options: SeedEndpointMatrixTargetOptions = {}
) =>
  Effect.gen(function* buildEndpointMatrixTarget() {
    const organizationId =
      options.organizationId ??
      (yield* owner.organizations.create({
        payload: { name: options.organizationName ?? "Acme" },
      })).id;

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
      invitation,
      createdApiKey,
      image,
      template,
      contentBlock,
      visualRowBlock,
      incomingWebhook,
      createdOutboundWebhook,
      membersList,
    ] = yield* Effect.all(
      [
        owner.lists.create({
          params,
          payload: { name: "Weekly news" },
        }),
        owner.tags.create({
          params,
          payload: { name: "VIP" },
        }),
        owner.segments.create({
          params,
          payload: {
            definition: {
              match: "all",
              rules: [{ kind: "opted_out", operator: "eq", value: false }],
            },
            name: "Active readers",
          },
        }),
        owner.contactFields.create({
          params,
          payload: { key: "company", name: "Company", type: "text" },
        }),
        owner.contactImports.upload({
          params,
          payload: Stream.make(
            new TextEncoder().encode(`email,company\n${uniqueEmail()},Acme\n`)
          ),
          query: { filename: "contacts.csv" },
        }),
        owner.providerConnections.create({
          params,
          payload: SAMPLE_SMTP,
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
          payload: { name: "CI", scopes: ["contacts:read"] },
        }),
        owner.images.upload({
          params,
          payload: Stream.make(SAMPLE_PNG),
          query: { filename: "logo.png" },
        }),
        owner.templates.create({
          params,
          payload: {
            format: "html",
            html: "<p>Acme template</p>",
            name: "Acme newsletter",
            subject: "Acme news",
          },
        }),
        owner.contentBlocks.create({
          params,
          payload: {
            category: "cta",
            content: "[[Get started]](https://example.com)",
            format: "markdown",
            name: "Primary CTA",
          },
        }),
        owner.contentBlocks.create({
          params,
          payload: {
            category: "footer",
            content: JSON.stringify(SAMPLE_VISUAL_ROW),
            format: "visual",
            kind: "visual_row",
            name: "Synced Footer",
            row: SAMPLE_VISUAL_ROW,
            rowDocumentVersion: 7,
          },
        }),
        owner.incomingWebhooks.create({
          params,
          payload: {
            authMode: "hmac-typeform",
            name: "Acme Hook",
            secret: Redacted.make("acme_webhook_secret"),
          },
        }),
        owner.outboundWebhooks.create({
          params,
          payload: {
            description: "Acme Outbound Hook",
            events: ["contact.created"],
            url: "https://hooks.example.com/acme",
          },
        }),
        owner.members.list({ params }),
      ],
      { concurrency: 8 }
    );

    const [contact, campaign, suppressionsPage, automation, publishedTemplate] =
      yield* Effect.all(
        [
          owner.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              fields: { company: "Acme" },
              listIds: [list.id],
            },
          }),
          owner.campaigns.create({
            params,
            payload: {
              ...SAMPLE_CAMPAIGN,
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
              name: "Acme Welcome",
            },
          }),
          owner.templates.publish({
            params: { organizationId, templateId: template.id },
            payload: { note: "Initial published version" },
          }),
        ],
        { concurrency: 5 }
      );

    const [suppression] = suppressionsPage.suppressions;
    const resolvedMemberId = options.memberId ?? membersList[0]?.id;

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
      contentBlockId: contentBlock.id,
      visualRowBlockId: visualRowBlock.id,
      imageId: image.id,
      incomingWebhookId: incomingWebhook.id,
      invitationId: invitation.id,
      listId: list.id,
      memberId: resolvedMemberId ?? assert.fail(),
      organizationId,
      outboundDeliveryId: OutboundWebhookDeliveryIdSchema.make(
        "owd_01h455vb4pex5vsknk084sn02q"
      ),
      outboundWebhookId: createdOutboundWebhook.webhook.id,
      providerConnectionId: connection.id,
      providerDeliveryId: ProviderWebhookDeliveryIdSchema.make(
        "pwd_01h455vb4pex5vsknk084sn02q"
      ),
      segmentId: segment.id,
      sendingDomainId: sendingDomain.id,
      setupSessionId: setupSession.id,
      suppressionId: suppression?.id ?? assert.fail(),
      tagId: tag.id,
      templateId: template.id,
      templateVersionId: publishedTemplate.publishedVersionId ?? assert.fail(),
      transactionalMessageId: TransactionalMessageIdSchema.make(
        "trx_01h455vb4pex5vsknk084sn02q"
      ),
    } satisfies EndpointMatrixTarget;
  });
