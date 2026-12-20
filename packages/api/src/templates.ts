import { MailquiltApi } from "@repo/contract";
import {
  createCampaignFromTemplate,
  createTemplate,
  deleteTemplate,
  getTemplate,
  listTemplates,
  updateTemplate,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Templates, for its members or scoped API keys (ADR 0007). */
export const TemplatesHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "templates",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listTemplates(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createTemplate(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("get", ({ params }) =>
        getTemplate(params.templateId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateTemplate(params.templateId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        deleteTemplate(params.templateId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "campaigns:write",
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
);
