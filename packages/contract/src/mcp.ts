import {
  McpApprovalDecisionInput,
  McpApprovalRequest,
  McpApprovalRequestIdSchema,
  McpOAuthAuthorizeDecisionInput,
  McpOAuthAuthorizeDecisionResult,
  McpOAuthAuthorizePreview,
  McpOAuthGrant,
  McpOAuthGrantIdSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  AbTestAudienceTooSmallError,
  AbTestClickTrackingRequiredError,
  AutomationArchivedError,
  AutomationInvalidDefinitionError,
  AutomationNotFoundError,
  AutomationNotPublishableError,
  BillingAccountReadOnlyError,
  CampaignAbLocaleConflictError,
  CampaignAudienceRequiredError,
  CampaignNotDraftError,
  CampaignNotFoundError,
  CampaignSenderRequiredError,
  ContactFieldNotFoundError,
  DnsLookupFailedError,
  InsufficientRoleError,
  InvalidSegmentDefinitionError,
  ListNotFoundError,
  McpApprovalAlreadyDecidedError,
  McpApprovalExpiredError,
  McpApprovalNotFoundError,
  McpApprovalTargetModifiedError,
  McpGrantNotFoundError,
  McpHumanApprovalRequiredError,
  McpOAuthInvalidClientError,
  McpOAuthInvalidRequestError,
  McpOAuthInvalidScopeError,
  NoSubscribedContactsError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  PlanVolumeLimitReachedError,
  PostalAddressRequiredError,
  ProviderConnectionNotFoundError,
  RateLimitedError,
  ScheduleInPastError,
  SendingDomainNotReadyError,
  SendingDomainRequiredError,
  SignInRequiredError,
  TagNotFoundError,
  TrackingDomainRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const grantParams = {
  ...organizationParams,
  grantId: McpOAuthGrantIdSchema,
};

const approvalParams = {
  ...organizationParams,
  approvalId: McpApprovalRequestIdSchema,
};

const AuthorizePreviewQuery = Schema.Struct({
  client_id: Schema.String,
  code_challenge: Schema.String,
  code_challenge_method: Schema.String,
  redirect_uri: Schema.String,
  resource: Schema.optionalKey(Schema.String),
  response_type: Schema.String,
  scope: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
});

/**
 * Remote MCP OAuth 2.1 consent, Organization token grants, and mandatory human
 * approval gates (ADR 0044). Every endpoint in this group is strictly
 * session-only so an agent or API key can never self-authorize or self-approve.
 */
export class McpApi extends HttpApiGroup.make("mcp")
  .add(
    HttpApiEndpoint.get("previewAuthorize", "/oauth/authorize/preview", {
      error: [
        SignInRequiredError,
        McpOAuthInvalidRequestError,
        McpOAuthInvalidClientError,
        McpOAuthInvalidScopeError,
        RateLimitedError,
      ],
      query: AuthorizePreviewQuery,
      success: McpOAuthAuthorizePreview,
    })
  )
  .add(
    HttpApiEndpoint.post("decideAuthorize", "/oauth/authorize/decision", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientRoleError,
        BillingAccountReadOnlyError,
        OrganizationSuspendedError,
        McpOAuthInvalidRequestError,
        McpOAuthInvalidClientError,
        McpOAuthInvalidScopeError,
        RateLimitedError,
      ],
      payload: McpOAuthAuthorizeDecisionInput,
      success: McpOAuthAuthorizeDecisionResult,
    })
  )
  .add(
    HttpApiEndpoint.get(
      "listGrants",
      "/organizations/:organizationId/mcp/grants",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.Array(McpOAuthGrant),
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "revokeGrant",
      "/organizations/:organizationId/mcp/grants/:grantId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          McpGrantNotFoundError,
          RateLimitedError,
        ],
        params: grantParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "listApprovals",
      "/organizations/:organizationId/mcp/approvals",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.Array(McpApprovalRequest),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "approveApproval",
      "/organizations/:organizationId/mcp/approvals/:approvalId/approve",
      {
        error: [
          SignInRequiredError,
          McpHumanApprovalRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          OrganizationSuspendedError,
          McpApprovalNotFoundError,
          McpApprovalAlreadyDecidedError,
          McpApprovalExpiredError,
          McpApprovalTargetModifiedError,
          CampaignNotFoundError,
          CampaignNotDraftError,
          CampaignSenderRequiredError,
          CampaignAudienceRequiredError,
          InvalidSegmentDefinitionError,
          AbTestAudienceTooSmallError,
          AbTestClickTrackingRequiredError,
          CampaignAbLocaleConflictError,
          ScheduleInPastError,
          NoSubscribedContactsError,
          PostalAddressRequiredError,
          ProviderConnectionNotFoundError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          PlanVolumeLimitReachedError,
          AutomationNotFoundError,
          AutomationArchivedError,
          AutomationInvalidDefinitionError,
          AutomationNotPublishableError,
          ListNotFoundError,
          TagNotFoundError,
          ContactFieldNotFoundError,
          TrackingDomainRequiredError,
          RateLimitedError,
        ],
        params: approvalParams,
        payload: McpApprovalDecisionInput,
        success: McpApprovalRequest,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "rejectApproval",
      "/organizations/:organizationId/mcp/approvals/:approvalId/reject",
      {
        error: [
          SignInRequiredError,
          McpHumanApprovalRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          McpApprovalNotFoundError,
          McpApprovalAlreadyDecidedError,
          McpApprovalExpiredError,
          RateLimitedError,
        ],
        params: approvalParams,
        payload: McpApprovalDecisionInput,
        success: McpApprovalRequest,
      }
    )
  ) {}
