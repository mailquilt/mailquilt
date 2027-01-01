import {
  Campaign,
  CampaignFromTemplateDraft,
  ClonedTemplateResult,
  CloneToOrganizationRequest,
  ContactSearch,
  CreatePublicShareLinkInput,
  CreateTeamProofingCommentInput,
  LinkCheckRequest,
  LinkCheckResponse,
  ProofingCommentIdSchema,
  ProofingCommentItem,
  ProofingStatus,
  PublicShareLinkSummary,
  PublishTemplateRequest,
  ResolveProofingCommentInput,
  RollbackTemplateVersionRequest,
  Template,
  TemplateDraft,
  TemplateIdSchema,
  TemplateImportRequest,
  TemplateImportResult,
  TemplatePage,
  TemplateUpdateDraft,
  TemplateVersion,
  TemplateVersionIdSchema,
  TemplateVersionPage,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  CampaignAbLocaleConflictError,
  CrossOrganizationCloneNotAllowedError,
  InsufficientRoleError,
  InsufficientScopeError,
  InvalidTemplateContentError,
  ListNotFoundError,
  LockedRegionModificationNotAllowedError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  ProofingCommentNotFoundError,
  ProviderConnectionNotFoundError,
  PublicShareLinkNotFoundError,
  RateLimitedError,
  SegmentNotFoundError,
  SignInRequiredError,
  StorageUnavailableError,
  TemplateNotFoundError,
  TemplateRevisionConflictError,
  TemplateVersionNotFoundError,
  TrackingDomainRequiredError,
} from "./errors.ts";
import {
  cursorPageQuery,
  organizationParams,
  singleCursorFilter,
} from "./params.ts";

const templateParams = { ...organizationParams, templateId: TemplateIdSchema };

const templateVersionParams = {
  ...templateParams,
  versionId: TemplateVersionIdSchema,
};

const templateCommentParams = {
  ...templateParams,
  commentId: ProofingCommentIdSchema,
};

const TemplateQuery = Schema.Struct({
  after: Schema.optionalKey(TemplateIdSchema),
  before: Schema.optionalKey(TemplateIdSchema),
  search: Schema.optionalKey(ContactSearch),
}).check(singleCursorFilter);

const TemplateVersionQuery = cursorPageQuery(TemplateVersionIdSchema);

/**
 * An Organization's reusable email Templates (`tpl_…`) and their immutable
 * published versions (`tpv_…`). Each Template is authored in the visual
 * Mailquilt editor (`visual`), raw HTML (`html`), or MJML (`mjml`), and stores
 * its editor document or MJML source alongside rendered HTML, generated plain
 * text, and optional `requiredVariables` validation rules. Publishing freezes
 * an immutable version used by live Transactional Messages while draft edits
 * stay isolated until explicitly published.
 */
export class TemplatesApi extends HttpApiGroup.make("templates")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/templates", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: TemplateQuery,
      success: TemplatePage,
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/templates", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientScopeError,
        BillingAccountReadOnlyError,
        RateLimitedError,
        InvalidTemplateContentError,
      ],
      params: organizationParams,
      payload: TemplateDraft,
      success: Template.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.post(
      "import",
      "/organizations/:organizationId/templates/import",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          InvalidTemplateContentError,
        ],
        params: organizationParams,
        payload: TemplateImportRequest,
        success: TemplateImportResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "checkLinks",
      "/organizations/:organizationId/templates/check-links",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: LinkCheckRequest,
        success: LinkCheckResponse,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/templates/:templateId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          TemplateNotFoundError,
        ],
        params: templateParams,
        success: Template,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/templates/:templateId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
          TemplateRevisionConflictError,
          InvalidTemplateContentError,
          LockedRegionModificationNotAllowedError,
        ],
        params: templateParams,
        payload: TemplateUpdateDraft,
        success: Template,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/templates/:templateId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
        ],
        params: templateParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "publish",
      "/organizations/:organizationId/templates/:templateId/publish",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
          TemplateRevisionConflictError,
        ],
        params: templateParams,
        payload: PublishTemplateRequest,
        success: Template,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "listVersions",
      "/organizations/:organizationId/templates/:templateId/versions",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          TemplateNotFoundError,
        ],
        params: templateParams,
        query: TemplateVersionQuery,
        success: TemplateVersionPage,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getVersion",
      "/organizations/:organizationId/templates/:templateId/versions/:versionId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          TemplateNotFoundError,
          TemplateVersionNotFoundError,
        ],
        params: templateVersionParams,
        success: TemplateVersion,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "rollback",
      "/organizations/:organizationId/templates/:templateId/versions/:versionId/rollback",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
          TemplateVersionNotFoundError,
          TemplateRevisionConflictError,
          LockedRegionModificationNotAllowedError,
        ],
        params: templateVersionParams,
        payload: RollbackTemplateVersionRequest,
        success: Template,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createCampaign",
      "/organizations/:organizationId/templates/:templateId/campaigns",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
          CampaignAbLocaleConflictError,
          InvalidTemplateContentError,
          ListNotFoundError,
          SegmentNotFoundError,
          ProviderConnectionNotFoundError,
          TrackingDomainRequiredError,
        ],
        params: templateParams,
        payload: CampaignFromTemplateDraft,
        success: Campaign.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "clone",
      "/organizations/:organizationId/templates/:templateId/clone",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          CrossOrganizationCloneNotAllowedError,
          RateLimitedError,
          TemplateNotFoundError,
          StorageUnavailableError,
        ],
        params: templateParams,
        payload: CloneToOrganizationRequest,
        success: ClonedTemplateResult.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getProofing",
      "/organizations/:organizationId/templates/:templateId/proofing",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          RateLimitedError,
          TemplateNotFoundError,
        ],
        params: templateParams,
        success: ProofingStatus,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createProofingLink",
      "/organizations/:organizationId/templates/:templateId/proofing/link",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
        ],
        params: templateParams,
        payload: CreatePublicShareLinkInput,
        success: PublicShareLinkSummary.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "revokeProofingLink",
      "/organizations/:organizationId/templates/:templateId/proofing/link",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
          PublicShareLinkNotFoundError,
        ],
        params: templateParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createProofingComment",
      "/organizations/:organizationId/templates/:templateId/proofing/comments",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
          ProofingCommentNotFoundError,
        ],
        params: templateParams,
        payload: CreateTeamProofingCommentInput,
        success: ProofingCommentItem.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.patch(
      "resolveProofingComment",
      "/organizations/:organizationId/templates/:templateId/proofing/comments/:commentId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
          ProofingCommentNotFoundError,
        ],
        params: templateCommentParams,
        payload: ResolveProofingCommentInput,
        success: ProofingCommentItem,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "deleteProofingComment",
      "/organizations/:organizationId/templates/:templateId/proofing/comments/:commentId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
          TemplateNotFoundError,
          ProofingCommentNotFoundError,
        ],
        params: templateCommentParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
