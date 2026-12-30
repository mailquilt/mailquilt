import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  asWritableOrganizationMemberOf,
  checkEmailLinks,
  cloneTemplateToOrganization,
  createCampaignFromTemplate,
  createTemplate,
  createTemplateProofingComment,
  createTemplateProofingLink,
  deleteTemplate,
  deleteTemplateProofingComment,
  getTemplate,
  getTemplateProofingStatus,
  getTemplateVersion,
  importTemplate,
  listTemplates,
  listTemplateVersions,
  publishTemplate,
  resolveTemplateProofingComment,
  revokeTemplateProofingLink,
  rollbackTemplateVersion,
  updateTemplate,
} from "@repo/core";
import { LINK_CHECK_RATE_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

const TEMPLATE_READ_SCOPE = {
  anyOf: ["templates:read", "campaigns:read"],
} as const;

const TEMPLATE_WRITE_SCOPE = {
  anyOf: ["templates:write", "campaigns:write"],
} as const;

/** An Organization's Templates and immutable published versions, for its members or scoped API keys (ADR 0007, ADR 0036). */
export const TemplatesHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "templates",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listTemplates(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: TEMPLATE_READ_SCOPE,
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createTemplate(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("import", ({ params, payload }) =>
        importTemplate(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("checkLinks", ({ params, payload }) =>
        checkEmailLinks(payload.urls).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: LINK_CHECK_RATE_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableOrganizationMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("get", ({ params }) =>
        getTemplate(params.templateId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: TEMPLATE_READ_SCOPE,
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateTemplate(params.templateId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("remove", ({ params }) =>
        deleteTemplate(params.templateId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("publish", ({ params, payload }) =>
        publishTemplate(params.templateId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("listVersions", ({ params, query }) =>
        listTemplateVersions(params.templateId, query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: TEMPLATE_READ_SCOPE,
          })
        )
      )
      .handle("getVersion", ({ params }) =>
        getTemplateVersion(params.templateId, params.versionId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: TEMPLATE_READ_SCOPE,
          })
        )
      )
      .handle("rollback", ({ params, payload }) =>
        rollbackTemplateVersion(
          params.templateId,
          params.versionId,
          payload
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("createCampaign", ({ params, payload }) =>
        createCampaignFromTemplate(params.templateId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("clone", ({ params, payload }) =>
        cloneTemplateToOrganization(
          params.templateId,
          payload.targetOrganizationId
        ).pipe(asMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("getProofing", ({ params }) =>
        getTemplateProofingStatus(params.templateId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: TEMPLATE_READ_SCOPE,
          })
        )
      )
      .handle("createProofingLink", ({ params, payload }) =>
        createTemplateProofingLink(params.templateId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("revokeProofingLink", ({ params }) =>
        revokeTemplateProofingLink(params.templateId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("createProofingComment", ({ params, payload }) =>
        createTemplateProofingComment(params.templateId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("resolveProofingComment", ({ params, payload }) =>
        resolveTemplateProofingComment(
          params.templateId,
          params.commentId,
          payload
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
      .handle("deleteProofingComment", ({ params }) =>
        deleteTemplateProofingComment(params.templateId, params.commentId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: TEMPLATE_WRITE_SCOPE,
          })
        )
      )
);
