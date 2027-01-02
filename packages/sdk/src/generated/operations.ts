/**
 * Auto-generated from apps/docs/public/specs/openapi.json (bearerAuth operations only).
 * Do not edit manually; run `bun --filter @mailquilt/sdk generate`.
 */

import type { MailquiltOperationId, MailquiltOperations } from "./types.ts";

/** Runtime descriptor for one generated OpenAPI operation. @public */
export interface OperationDescriptor {
  readonly hasOrganizationIdPathParam: boolean;
  readonly headerParamNames: readonly string[];
  readonly method: "DELETE" | "GET" | "HEAD" | "OPTIONS" | "PATCH" | "POST" | "PUT";
  readonly methodName: string;
  readonly operationId: MailquiltOperationId;
  readonly path: string;
  readonly pathParamNames: readonly string[];
  readonly queryParamNames: readonly string[];
  readonly requestContentTypes: readonly string[];
  readonly requestKind: "binary" | "json" | "none";
  readonly responseKind: "json" | "text" | "void";
  readonly tag: string;
}

/** Runtime descriptors for all OpenAPI operations keyed by `operationId`. @public */
export const OPERATION_DESCRIPTORS: Readonly<Record<MailquiltOperationId, OperationDescriptor>> = {
  "analytics.growth": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "growth",
    operationId: "analytics.growth",
    path: "/api/organizations/{organizationId}/analytics/growth",
    pathParamNames: ["organizationId"],
    queryParamNames: ["days", "from", "listId", "to", "tz"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "analytics",
  },
  "analytics.transactional": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "transactional",
    operationId: "analytics.transactional",
    path: "/api/organizations/{organizationId}/analytics/transactional",
    pathParamNames: ["organizationId"],
    queryParamNames: ["days", "from", "to", "tz"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "analytics",
  },
  "automations.archive": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "archive",
    operationId: "automations.archive",
    path: "/api/organizations/{organizationId}/automations/{automationId}/archive",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "automations.create",
    path: "/api/organizations/{organizationId}/automations",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "automations",
  },
  "automations.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "automations.get",
    path: "/api/organizations/{organizationId}/automations/{automationId}",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.getRunSteps": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "getRunSteps",
    operationId: "automations.getRunSteps",
    path: "/api/organizations/{organizationId}/automations/{automationId}/runs/{runId}/steps",
    pathParamNames: ["automationId", "organizationId", "runId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.getStepCounts": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "getStepCounts",
    operationId: "automations.getStepCounts",
    path: "/api/organizations/{organizationId}/automations/{automationId}/step-counts",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: ["versionId"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "automations.list",
    path: "/api/organizations/{organizationId}/automations",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.listRuns": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "listRuns",
    operationId: "automations.listRuns",
    path: "/api/organizations/{organizationId}/automations/{automationId}/runs",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: ["after", "before", "email", "status", "stepId", "versionId"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.pause": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "pause",
    operationId: "automations.pause",
    path: "/api/organizations/{organizationId}/automations/{automationId}/pause",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.publish": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "publish",
    operationId: "automations.publish",
    path: "/api/organizations/{organizationId}/automations/{automationId}/publish",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "automations.remove",
    path: "/api/organizations/{organizationId}/automations/{automationId}",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "automations",
  },
  "automations.resume": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "resume",
    operationId: "automations.resume",
    path: "/api/organizations/{organizationId}/automations/{automationId}/resume",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "automations",
  },
  "automations.simulate": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "simulate",
    operationId: "automations.simulate",
    path: "/api/organizations/{organizationId}/automations/{automationId}/simulate",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "automations",
  },
  "automations.testSend": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "testSend",
    operationId: "automations.testSend",
    path: "/api/organizations/{organizationId}/automations/{automationId}/test-send",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "automations",
  },
  "automations.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "automations.update",
    path: "/api/organizations/{organizationId}/automations/{automationId}",
    pathParamNames: ["automationId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "automations",
  },
  "campaigns.cancel": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "cancel",
    operationId: "campaigns.cancel",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/cancel",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.cancelSchedule": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "cancelSchedule",
    operationId: "campaigns.cancelSchedule",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/schedule",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.countRecipients": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "countRecipients",
    operationId: "campaigns.countRecipients",
    path: "/api/organizations/{organizationId}/campaigns/recipient-count",
    pathParamNames: ["organizationId"],
    queryParamNames: ["emailFrequency", "excludedListIds", "excludedSegmentIds", "listIds", "segmentIds"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "campaigns.create",
    path: "/api/organizations/{organizationId}/campaigns",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.createLiveReportLink": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "createLiveReportLink",
    operationId: "campaigns.createLiveReportLink",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/report/link",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.createProofingComment": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "createProofingComment",
    operationId: "campaigns.createProofingComment",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/comments",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.createProofingLink": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "createProofingLink",
    operationId: "campaigns.createProofingLink",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/link",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.delete": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "delete",
    operationId: "campaigns.delete",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "campaigns",
  },
  "campaigns.deleteProofingComment": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "deleteProofingComment",
    operationId: "campaigns.deleteProofingComment",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/comments/{commentId}",
    pathParamNames: ["campaignId", "commentId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "campaigns",
  },
  "campaigns.duplicate": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "duplicate",
    operationId: "campaigns.duplicate",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/duplicate",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "campaigns.get",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.getProofing": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "getProofing",
    operationId: "campaigns.getProofing",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.issues": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "issues",
    operationId: "campaigns.issues",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/issues",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: ["after", "before", "type"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "campaigns.list",
    path: "/api/organizations/{organizationId}/campaigns",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before", "search"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.overview": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "overview",
    operationId: "campaigns.overview",
    path: "/api/organizations/{organizationId}/campaigns/overview",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.pause": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "pause",
    operationId: "campaigns.pause",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/pause",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.pickAbWinner": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "pickAbWinner",
    operationId: "campaigns.pickAbWinner",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/ab-winner",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.preflight": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "preflight",
    operationId: "campaigns.preflight",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/preflight",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.preview": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "preview",
    operationId: "campaigns.preview",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/preview",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.report": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "report",
    operationId: "campaigns.report",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/report",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.resolveProofingComment": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PATCH",
    methodName: "resolveProofingComment",
    operationId: "campaigns.resolveProofingComment",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/comments/{commentId}",
    pathParamNames: ["campaignId", "commentId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.resume": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "resume",
    operationId: "campaigns.resume",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/resume",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.revokeLiveReportLink": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "revokeLiveReportLink",
    operationId: "campaigns.revokeLiveReportLink",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/report/link",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "campaigns",
  },
  "campaigns.revokeProofingLink": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "revokeProofingLink",
    operationId: "campaigns.revokeProofingLink",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/proofing/link",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "campaigns",
  },
  "campaigns.schedule": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "schedule",
    operationId: "campaigns.schedule",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/schedule",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.send": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "send",
    operationId: "campaigns.send",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/send",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "campaigns.update",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "campaigns.updateArchive": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PATCH",
    methodName: "updateArchive",
    operationId: "campaigns.updateArchive",
    path: "/api/organizations/{organizationId}/campaigns/{campaignId}/archive",
    pathParamNames: ["campaignId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "campaigns",
  },
  "contactFields.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "contactFields.create",
    path: "/api/organizations/{organizationId}/contact-fields",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contactFields",
  },
  "contactFields.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "contactFields.get",
    path: "/api/organizations/{organizationId}/contact-fields/{contactFieldId}",
    pathParamNames: ["contactFieldId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contactFields",
  },
  "contactFields.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "contactFields.list",
    path: "/api/organizations/{organizationId}/contact-fields",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contactFields",
  },
  "contactFields.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "contactFields.remove",
    path: "/api/organizations/{organizationId}/contact-fields/{contactFieldId}",
    pathParamNames: ["contactFieldId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "contactFields",
  },
  "contactFields.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "contactFields.update",
    path: "/api/organizations/{organizationId}/contact-fields/{contactFieldId}",
    pathParamNames: ["contactFieldId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contactFields",
  },
  "contactImports.discard": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "discard",
    operationId: "contactImports.discard",
    path: "/api/organizations/{organizationId}/contact-imports/{importId}",
    pathParamNames: ["importId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "contactImports",
  },
  "contactImports.exportSkippedRows": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "exportSkippedRows",
    operationId: "contactImports.exportSkippedRows",
    path: "/api/organizations/{organizationId}/contact-imports/{importId}/skipped-rows/export",
    pathParamNames: ["importId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "text",
    tag: "contactImports",
  },
  "contactImports.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "contactImports.get",
    path: "/api/organizations/{organizationId}/contact-imports/{importId}",
    pathParamNames: ["importId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contactImports",
  },
  "contactImports.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "contactImports.list",
    path: "/api/organizations/{organizationId}/contact-imports",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contactImports",
  },
  "contactImports.skippedRows": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "skippedRows",
    operationId: "contactImports.skippedRows",
    path: "/api/organizations/{organizationId}/contact-imports/{importId}/skipped-rows",
    pathParamNames: ["importId", "organizationId"],
    queryParamNames: ["after", "before"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contactImports",
  },
  "contactImports.start": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "start",
    operationId: "contactImports.start",
    path: "/api/organizations/{organizationId}/contact-imports/{importId}/start",
    pathParamNames: ["importId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contactImports",
  },
  "contactImports.upload": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "upload",
    operationId: "contactImports.upload",
    path: "/api/organizations/{organizationId}/contact-imports",
    pathParamNames: ["organizationId"],
    queryParamNames: ["filename", "sourcePlatform"],
    requestContentTypes: ["application/octet-stream", "application/x-zip-compressed", "application/zip", "text/csv", "text/plain"],
    requestKind: "binary",
    responseKind: "json",
    tag: "contactImports",
  },
  "contactImports.verificationEstimate": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "verificationEstimate",
    operationId: "contactImports.verificationEstimate",
    path: "/api/organizations/{organizationId}/contact-imports/{importId}/verification-estimate",
    pathParamNames: ["importId", "organizationId"],
    queryParamNames: ["emailColumn"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contactImports",
  },
  "contacts.addTag": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "addTag",
    operationId: "contacts.addTag",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/tags/{tagId}",
    pathParamNames: ["contactId", "organizationId", "tagId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.attachTags": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "attachTags",
    operationId: "contacts.attachTags",
    path: "/api/organizations/{organizationId}/contacts/tags/attach",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.consentEvents": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "consentEvents",
    operationId: "contacts.consentEvents",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/consent-events",
    pathParamNames: ["contactId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "contacts.create",
    path: "/api/organizations/{organizationId}/contacts",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.detachTags": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "detachTags",
    operationId: "contacts.detachTags",
    path: "/api/organizations/{organizationId}/contacts/tags/detach",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.exportContact": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "exportContact",
    operationId: "contacts.exportContact",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/export",
    pathParamNames: ["contactId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "contacts.get",
    path: "/api/organizations/{organizationId}/contacts/{contactId}",
    pathParamNames: ["contactId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.identify": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "identify",
    operationId: "contacts.identify",
    path: "/api/organizations/{organizationId}/identify",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "contacts.list",
    path: "/api/organizations/{organizationId}/contacts",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before", "fieldKey", "fieldOp", "fieldValue", "listId", "search", "status", "tagId"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "contacts.remove",
    path: "/api/organizations/{organizationId}/contacts/{contactId}",
    pathParamNames: ["contactId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "contacts",
  },
  "contacts.removeTag": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "removeTag",
    operationId: "contacts.removeTag",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/tags/{tagId}",
    pathParamNames: ["contactId", "organizationId", "tagId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.sendReconfirmation": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "sendReconfirmation",
    operationId: "contacts.sendReconfirmation",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/lists/{listId}/reconfirm",
    pathParamNames: ["contactId", "listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "contacts",
  },
  "contacts.timeline": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "timeline",
    operationId: "contacts.timeline",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/timeline",
    pathParamNames: ["contactId", "organizationId"],
    queryParamNames: ["cursor", "kind", "limit"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.unsubscribe": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "unsubscribe",
    operationId: "contacts.unsubscribe",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/subscriptions/{listId}/unsubscribe",
    pathParamNames: ["contactId", "listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "contacts.update",
    path: "/api/organizations/{organizationId}/contacts/{contactId}",
    pathParamNames: ["contactId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contacts",
  },
  "contacts.updateSubscriptionConsent": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "updateSubscriptionConsent",
    operationId: "contacts.updateSubscriptionConsent",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/subscriptions/{listId}/consent",
    pathParamNames: ["contactId", "listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contacts",
  },
  "contentBlocks.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "contentBlocks.create",
    path: "/api/organizations/{organizationId}/blocks",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contentBlocks",
  },
  "contentBlocks.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "contentBlocks.get",
    path: "/api/organizations/{organizationId}/blocks/{blockId}",
    pathParamNames: ["blockId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contentBlocks",
  },
  "contentBlocks.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "contentBlocks.list",
    path: "/api/organizations/{organizationId}/blocks",
    pathParamNames: ["organizationId"],
    queryParamNames: ["category"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contentBlocks",
  },
  "contentBlocks.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "contentBlocks.remove",
    path: "/api/organizations/{organizationId}/blocks/{blockId}",
    pathParamNames: ["blockId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "contentBlocks",
  },
  "contentBlocks.sync": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "sync",
    operationId: "contentBlocks.sync",
    path: "/api/organizations/{organizationId}/blocks/{blockId}/sync",
    pathParamNames: ["blockId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contentBlocks",
  },
  "contentBlocks.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "contentBlocks.update",
    path: "/api/organizations/{organizationId}/blocks/{blockId}",
    pathParamNames: ["blockId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "contentBlocks",
  },
  "contentBlocks.usage": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "usage",
    operationId: "contentBlocks.usage",
    path: "/api/organizations/{organizationId}/blocks/{blockId}/usage",
    pathParamNames: ["blockId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "contentBlocks",
  },
  "events.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "events.create",
    path: "/api/organizations/{organizationId}/events",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "events",
  },
  "events.listForContact": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "listForContact",
    operationId: "events.listForContact",
    path: "/api/organizations/{organizationId}/contacts/{contactId}/events",
    pathParamNames: ["contactId", "organizationId"],
    queryParamNames: ["after", "before"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "events",
  },
  "events.listNames": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "listNames",
    operationId: "events.listNames",
    path: "/api/organizations/{organizationId}/events/names",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "events",
  },
  "events.track": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "track",
    operationId: "events.track",
    path: "/api/organizations/{organizationId}/track",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "events",
  },
  "images.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "images.list",
    path: "/api/organizations/{organizationId}/images",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "images",
  },
  "images.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "images.remove",
    path: "/api/organizations/{organizationId}/images/{imageId}",
    pathParamNames: ["imageId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "images",
  },
  "images.upload": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "upload",
    operationId: "images.upload",
    path: "/api/organizations/{organizationId}/images",
    pathParamNames: ["organizationId"],
    queryParamNames: ["filename"],
    requestContentTypes: ["application/octet-stream", "image/gif", "image/jpeg", "image/png", "image/webp"],
    requestKind: "binary",
    responseKind: "json",
    tag: "images",
  },
  "lists.addContacts": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "addContacts",
    operationId: "lists.addContacts",
    path: "/api/organizations/{organizationId}/lists/{listId}/subscriptions",
    pathParamNames: ["listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "lists",
  },
  "lists.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "lists.create",
    path: "/api/organizations/{organizationId}/lists",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "lists",
  },
  "lists.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "lists.get",
    path: "/api/organizations/{organizationId}/lists/{listId}",
    pathParamNames: ["listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "lists",
  },
  "lists.getSignupForm": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "getSignupForm",
    operationId: "lists.getSignupForm",
    path: "/api/organizations/{organizationId}/lists/{listId}/signup-form",
    pathParamNames: ["listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "lists",
  },
  "lists.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "lists.list",
    path: "/api/organizations/{organizationId}/lists",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "lists",
  },
  "lists.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "lists.remove",
    path: "/api/organizations/{organizationId}/lists/{listId}",
    pathParamNames: ["listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "lists",
  },
  "lists.resendConfirmation": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "resendConfirmation",
    operationId: "lists.resendConfirmation",
    path: "/api/organizations/{organizationId}/lists/{listId}/subscriptions/{contactId}/resend-confirmation",
    pathParamNames: ["contactId", "listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "lists",
  },
  "lists.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "lists.update",
    path: "/api/organizations/{organizationId}/lists/{listId}",
    pathParamNames: ["listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "lists",
  },
  "lists.updateSignupForm": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "updateSignupForm",
    operationId: "lists.updateSignupForm",
    path: "/api/organizations/{organizationId}/lists/{listId}/signup-form",
    pathParamNames: ["listId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "lists",
  },
  "outboundWebhooks.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "outboundWebhooks.create",
    path: "/api/organizations/{organizationId}/outbound-webhooks",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "outboundWebhooks",
  },
  "outboundWebhooks.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "outboundWebhooks.get",
    path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}",
    pathParamNames: ["organizationId", "outboundWebhookId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "outboundWebhooks",
  },
  "outboundWebhooks.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "outboundWebhooks.list",
    path: "/api/organizations/{organizationId}/outbound-webhooks",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "outboundWebhooks",
  },
  "outboundWebhooks.listDeliveries": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "listDeliveries",
    operationId: "outboundWebhooks.listDeliveries",
    path: "/api/organizations/{organizationId}/outbound-webhooks/deliveries",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before", "outboundWebhookId", "status"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "outboundWebhooks",
  },
  "outboundWebhooks.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "outboundWebhooks.remove",
    path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}",
    pathParamNames: ["organizationId", "outboundWebhookId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "outboundWebhooks",
  },
  "outboundWebhooks.retryDelivery": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "retryDelivery",
    operationId: "outboundWebhooks.retryDelivery",
    path: "/api/organizations/{organizationId}/outbound-webhooks/deliveries/{outboundDeliveryId}/retry",
    pathParamNames: ["organizationId", "outboundDeliveryId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "outboundWebhooks",
  },
  "outboundWebhooks.rotateSecret": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "rotateSecret",
    operationId: "outboundWebhooks.rotateSecret",
    path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}/rotate-secret",
    pathParamNames: ["organizationId", "outboundWebhookId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "outboundWebhooks",
  },
  "outboundWebhooks.test": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "test",
    operationId: "outboundWebhooks.test",
    path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}/test",
    pathParamNames: ["organizationId", "outboundWebhookId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "outboundWebhooks",
  },
  "outboundWebhooks.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "outboundWebhooks.update",
    path: "/api/organizations/{organizationId}/outbound-webhooks/{outboundWebhookId}",
    pathParamNames: ["organizationId", "outboundWebhookId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "outboundWebhooks",
  },
  "segments.contacts": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "contacts",
    operationId: "segments.contacts",
    path: "/api/organizations/{organizationId}/segments/{segmentId}/contacts",
    pathParamNames: ["organizationId", "segmentId"],
    queryParamNames: ["after", "before"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "segments",
  },
  "segments.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "segments.create",
    path: "/api/organizations/{organizationId}/segments",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "segments",
  },
  "segments.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "segments.get",
    path: "/api/organizations/{organizationId}/segments/{segmentId}",
    pathParamNames: ["organizationId", "segmentId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "segments",
  },
  "segments.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "segments.list",
    path: "/api/organizations/{organizationId}/segments",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "segments",
  },
  "segments.preview": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "preview",
    operationId: "segments.preview",
    path: "/api/organizations/{organizationId}/segments/preview",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before"],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "segments",
  },
  "segments.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "segments.remove",
    path: "/api/organizations/{organizationId}/segments/{segmentId}",
    pathParamNames: ["organizationId", "segmentId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "segments",
  },
  "segments.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "segments.update",
    path: "/api/organizations/{organizationId}/segments/{segmentId}",
    pathParamNames: ["organizationId", "segmentId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "segments",
  },
  "sunsetPolicies.createWinBackAutomation": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "createWinBackAutomation",
    operationId: "sunsetPolicies.createWinBackAutomation",
    path: "/api/organizations/{organizationId}/sunset-policy/win-back-automation",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "sunsetPolicies",
  },
  "sunsetPolicies.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "sunsetPolicies.get",
    path: "/api/organizations/{organizationId}/sunset-policy",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "sunsetPolicies",
  },
  "sunsetPolicies.preview": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "preview",
    operationId: "sunsetPolicies.preview",
    path: "/api/organizations/{organizationId}/sunset-policy/preview",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "sunsetPolicies",
  },
  "sunsetPolicies.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "sunsetPolicies.update",
    path: "/api/organizations/{organizationId}/sunset-policy",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "sunsetPolicies",
  },
  "suppressions.add": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "add",
    operationId: "suppressions.add",
    path: "/api/organizations/{organizationId}/suppressions",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "suppressions",
  },
  "suppressions.export": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "export",
    operationId: "suppressions.export",
    path: "/api/organizations/{organizationId}/suppressions/export",
    pathParamNames: ["organizationId"],
    queryParamNames: ["reason", "search"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "text",
    tag: "suppressions",
  },
  "suppressions.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "suppressions.list",
    path: "/api/organizations/{organizationId}/suppressions",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before", "reason", "search"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "suppressions",
  },
  "suppressions.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "suppressions.remove",
    path: "/api/organizations/{organizationId}/suppressions/{suppressionId}",
    pathParamNames: ["organizationId", "suppressionId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "suppressions",
  },
  "tags.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "tags.create",
    path: "/api/organizations/{organizationId}/tags",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "tags",
  },
  "tags.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "tags.get",
    path: "/api/organizations/{organizationId}/tags/{tagId}",
    pathParamNames: ["organizationId", "tagId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "tags",
  },
  "tags.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "tags.list",
    path: "/api/organizations/{organizationId}/tags",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "tags",
  },
  "tags.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "tags.remove",
    path: "/api/organizations/{organizationId}/tags/{tagId}",
    pathParamNames: ["organizationId", "tagId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "tags",
  },
  "tags.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "tags.update",
    path: "/api/organizations/{organizationId}/tags/{tagId}",
    pathParamNames: ["organizationId", "tagId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "tags",
  },
  "templates.create": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "create",
    operationId: "templates.create",
    path: "/api/organizations/{organizationId}/templates",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "templates.createCampaign": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "createCampaign",
    operationId: "templates.createCampaign",
    path: "/api/organizations/{organizationId}/templates/{templateId}/campaigns",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "templates.createProofingComment": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "createProofingComment",
    operationId: "templates.createProofingComment",
    path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/comments",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "templates.createProofingLink": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "createProofingLink",
    operationId: "templates.createProofingLink",
    path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/link",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "templates.deleteProofingComment": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "deleteProofingComment",
    operationId: "templates.deleteProofingComment",
    path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/comments/{commentId}",
    pathParamNames: ["commentId", "organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "templates",
  },
  "templates.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "templates.get",
    path: "/api/organizations/{organizationId}/templates/{templateId}",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "templates",
  },
  "templates.getProofing": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "getProofing",
    operationId: "templates.getProofing",
    path: "/api/organizations/{organizationId}/templates/{templateId}/proofing",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "templates",
  },
  "templates.getVersion": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "getVersion",
    operationId: "templates.getVersion",
    path: "/api/organizations/{organizationId}/templates/{templateId}/versions/{versionId}",
    pathParamNames: ["organizationId", "templateId", "versionId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "templates",
  },
  "templates.import": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "import",
    operationId: "templates.import",
    path: "/api/organizations/{organizationId}/templates/import",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "templates.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "templates.list",
    path: "/api/organizations/{organizationId}/templates",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before", "search"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "templates",
  },
  "templates.listVersions": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "listVersions",
    operationId: "templates.listVersions",
    path: "/api/organizations/{organizationId}/templates/{templateId}/versions",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: ["after", "before"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "templates",
  },
  "templates.publish": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "publish",
    operationId: "templates.publish",
    path: "/api/organizations/{organizationId}/templates/{templateId}/publish",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "templates.remove": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "remove",
    operationId: "templates.remove",
    path: "/api/organizations/{organizationId}/templates/{templateId}",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "templates",
  },
  "templates.resolveProofingComment": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PATCH",
    methodName: "resolveProofingComment",
    operationId: "templates.resolveProofingComment",
    path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/comments/{commentId}",
    pathParamNames: ["commentId", "organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "templates.revokeProofingLink": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "DELETE",
    methodName: "revokeProofingLink",
    operationId: "templates.revokeProofingLink",
    path: "/api/organizations/{organizationId}/templates/{templateId}/proofing/link",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "void",
    tag: "templates",
  },
  "templates.rollback": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "rollback",
    operationId: "templates.rollback",
    path: "/api/organizations/{organizationId}/templates/{templateId}/versions/{versionId}/rollback",
    pathParamNames: ["organizationId", "templateId", "versionId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "templates.update": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PUT",
    methodName: "update",
    operationId: "templates.update",
    path: "/api/organizations/{organizationId}/templates/{templateId}",
    pathParamNames: ["organizationId", "templateId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "templates",
  },
  "transactional.cancel": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "cancel",
    operationId: "transactional.cancel",
    path: "/api/organizations/{organizationId}/transactional/{messageId}/cancel",
    pathParamNames: ["messageId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "transactional",
  },
  "transactional.get": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "get",
    operationId: "transactional.get",
    path: "/api/organizations/{organizationId}/transactional/{messageId}",
    pathParamNames: ["messageId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "transactional",
  },
  "transactional.list": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "GET",
    methodName: "list",
    operationId: "transactional.list",
    path: "/api/organizations/{organizationId}/transactional",
    pathParamNames: ["organizationId"],
    queryParamNames: ["after", "before", "search", "status", "templateId"],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "transactional",
  },
  "transactional.replay": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "replay",
    operationId: "transactional.replay",
    path: "/api/organizations/{organizationId}/transactional/{messageId}/replay",
    pathParamNames: ["messageId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: [],
    requestKind: "none",
    responseKind: "json",
    tag: "transactional",
  },
  "transactional.reschedule": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "PATCH",
    methodName: "reschedule",
    operationId: "transactional.reschedule",
    path: "/api/organizations/{organizationId}/transactional/{messageId}/schedule",
    pathParamNames: ["messageId", "organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "transactional",
  },
  "transactional.send": {
    hasOrganizationIdPathParam: true,
    headerParamNames: ["idempotency-key"],
    method: "POST",
    methodName: "send",
    operationId: "transactional.send",
    path: "/api/organizations/{organizationId}/transactional/send",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "transactional",
  },
  "transactional.sendBatch": {
    hasOrganizationIdPathParam: true,
    headerParamNames: [],
    method: "POST",
    methodName: "sendBatch",
    operationId: "transactional.sendBatch",
    path: "/api/organizations/{organizationId}/transactional/send-batch",
    pathParamNames: ["organizationId"],
    queryParamNames: [],
    requestContentTypes: ["application/json"],
    requestKind: "json",
    responseKind: "json",
    tag: "transactional",
  },
} as const;

/** Tag-grouped mapping from resource namespace and method name to `operationId`. @public */
export const TAG_OPERATIONS = {
  analytics: {
    growth: "analytics.growth",
    transactional: "analytics.transactional",
  },
  automations: {
    archive: "automations.archive",
    create: "automations.create",
    get: "automations.get",
    getRunSteps: "automations.getRunSteps",
    getStepCounts: "automations.getStepCounts",
    list: "automations.list",
    listRuns: "automations.listRuns",
    pause: "automations.pause",
    publish: "automations.publish",
    remove: "automations.remove",
    resume: "automations.resume",
    simulate: "automations.simulate",
    testSend: "automations.testSend",
    update: "automations.update",
  },
  campaigns: {
    cancel: "campaigns.cancel",
    cancelSchedule: "campaigns.cancelSchedule",
    countRecipients: "campaigns.countRecipients",
    create: "campaigns.create",
    createLiveReportLink: "campaigns.createLiveReportLink",
    createProofingComment: "campaigns.createProofingComment",
    createProofingLink: "campaigns.createProofingLink",
    delete: "campaigns.delete",
    deleteProofingComment: "campaigns.deleteProofingComment",
    duplicate: "campaigns.duplicate",
    get: "campaigns.get",
    getProofing: "campaigns.getProofing",
    issues: "campaigns.issues",
    list: "campaigns.list",
    overview: "campaigns.overview",
    pause: "campaigns.pause",
    pickAbWinner: "campaigns.pickAbWinner",
    preflight: "campaigns.preflight",
    preview: "campaigns.preview",
    report: "campaigns.report",
    resolveProofingComment: "campaigns.resolveProofingComment",
    resume: "campaigns.resume",
    revokeLiveReportLink: "campaigns.revokeLiveReportLink",
    revokeProofingLink: "campaigns.revokeProofingLink",
    schedule: "campaigns.schedule",
    send: "campaigns.send",
    update: "campaigns.update",
    updateArchive: "campaigns.updateArchive",
  },
  contactFields: {
    create: "contactFields.create",
    get: "contactFields.get",
    list: "contactFields.list",
    remove: "contactFields.remove",
    update: "contactFields.update",
  },
  contactImports: {
    discard: "contactImports.discard",
    exportSkippedRows: "contactImports.exportSkippedRows",
    get: "contactImports.get",
    list: "contactImports.list",
    skippedRows: "contactImports.skippedRows",
    start: "contactImports.start",
    upload: "contactImports.upload",
    verificationEstimate: "contactImports.verificationEstimate",
  },
  contacts: {
    addTag: "contacts.addTag",
    attachTags: "contacts.attachTags",
    consentEvents: "contacts.consentEvents",
    create: "contacts.create",
    detachTags: "contacts.detachTags",
    exportContact: "contacts.exportContact",
    get: "contacts.get",
    identify: "contacts.identify",
    list: "contacts.list",
    remove: "contacts.remove",
    removeTag: "contacts.removeTag",
    sendReconfirmation: "contacts.sendReconfirmation",
    timeline: "contacts.timeline",
    unsubscribe: "contacts.unsubscribe",
    update: "contacts.update",
    updateSubscriptionConsent: "contacts.updateSubscriptionConsent",
  },
  contentBlocks: {
    create: "contentBlocks.create",
    get: "contentBlocks.get",
    list: "contentBlocks.list",
    remove: "contentBlocks.remove",
    sync: "contentBlocks.sync",
    update: "contentBlocks.update",
    usage: "contentBlocks.usage",
  },
  events: {
    create: "events.create",
    listForContact: "events.listForContact",
    listNames: "events.listNames",
    track: "events.track",
  },
  images: {
    list: "images.list",
    remove: "images.remove",
    upload: "images.upload",
  },
  lists: {
    addContacts: "lists.addContacts",
    create: "lists.create",
    get: "lists.get",
    getSignupForm: "lists.getSignupForm",
    list: "lists.list",
    remove: "lists.remove",
    resendConfirmation: "lists.resendConfirmation",
    update: "lists.update",
    updateSignupForm: "lists.updateSignupForm",
  },
  outboundWebhooks: {
    create: "outboundWebhooks.create",
    get: "outboundWebhooks.get",
    list: "outboundWebhooks.list",
    listDeliveries: "outboundWebhooks.listDeliveries",
    remove: "outboundWebhooks.remove",
    retryDelivery: "outboundWebhooks.retryDelivery",
    rotateSecret: "outboundWebhooks.rotateSecret",
    test: "outboundWebhooks.test",
    update: "outboundWebhooks.update",
  },
  segments: {
    contacts: "segments.contacts",
    create: "segments.create",
    get: "segments.get",
    list: "segments.list",
    preview: "segments.preview",
    remove: "segments.remove",
    update: "segments.update",
  },
  sunsetPolicies: {
    createWinBackAutomation: "sunsetPolicies.createWinBackAutomation",
    get: "sunsetPolicies.get",
    preview: "sunsetPolicies.preview",
    update: "sunsetPolicies.update",
  },
  suppressions: {
    add: "suppressions.add",
    export: "suppressions.export",
    list: "suppressions.list",
    remove: "suppressions.remove",
  },
  tags: {
    create: "tags.create",
    get: "tags.get",
    list: "tags.list",
    remove: "tags.remove",
    update: "tags.update",
  },
  templates: {
    create: "templates.create",
    createCampaign: "templates.createCampaign",
    createProofingComment: "templates.createProofingComment",
    createProofingLink: "templates.createProofingLink",
    deleteProofingComment: "templates.deleteProofingComment",
    get: "templates.get",
    getProofing: "templates.getProofing",
    getVersion: "templates.getVersion",
    import: "templates.import",
    list: "templates.list",
    listVersions: "templates.listVersions",
    publish: "templates.publish",
    remove: "templates.remove",
    resolveProofingComment: "templates.resolveProofingComment",
    revokeProofingLink: "templates.revokeProofingLink",
    rollback: "templates.rollback",
    update: "templates.update",
  },
  transactional: {
    cancel: "transactional.cancel",
    get: "transactional.get",
    list: "transactional.list",
    replay: "transactional.replay",
    reschedule: "transactional.reschedule",
    send: "transactional.send",
    sendBatch: "transactional.sendBatch",
  },
} as const;

/** Typed resource-namespace method signature derived from `MailquiltOperations`. @public */
export type OperationMethod<TId extends MailquiltOperationId, TOptions> =
  MailquiltOperations[TId]["hasRequiredParams"] extends true
    ? (params: MailquiltOperations[TId]["params"], options?: TOptions) => Promise<MailquiltOperations[TId]["response"]>
    : (params?: MailquiltOperations[TId]["params"], options?: TOptions) => Promise<MailquiltOperations[TId]["response"]>;

/** Typed resource namespaces covering all 17 bearer-authenticated OpenAPI tag groups. @public */
export interface MailquiltResources<TOptions> {
  readonly analytics: {
    /** Get audience growth and engagement analytics */
    readonly growth: OperationMethod<"analytics.growth", TOptions>;
    /** Get live transactional delivery analytics */
    readonly transactional: OperationMethod<"analytics.transactional", TOptions>;
  };
  readonly automations: {
    /** Archive an Automation */
    readonly archive: OperationMethod<"automations.archive", TOptions>;
    /** Create an Automation */
    readonly create: OperationMethod<"automations.create", TOptions>;
    /** Get an Automation */
    readonly get: OperationMethod<"automations.get", TOptions>;
    /** Get Automation Run step history */
    readonly getRunSteps: OperationMethod<"automations.getRunSteps", TOptions>;
    /** Get Automation per-step counts */
    readonly getStepCounts: OperationMethod<"automations.getStepCounts", TOptions>;
    /** List Automations */
    readonly list: OperationMethod<"automations.list", TOptions>;
    /** List Automation Runs */
    readonly listRuns: OperationMethod<"automations.listRuns", TOptions>;
    /** Pause an Automation */
    readonly pause: OperationMethod<"automations.pause", TOptions>;
    /** Publish an Automation */
    readonly publish: OperationMethod<"automations.publish", TOptions>;
    /** Delete a draft Automation */
    readonly remove: OperationMethod<"automations.remove", TOptions>;
    /** Resume an Automation */
    readonly resume: OperationMethod<"automations.resume", TOptions>;
    /** Simulate an Automation for a Contact */
    readonly simulate: OperationMethod<"automations.simulate", TOptions>;
    /** Send a test email for an Automation step */
    readonly testSend: OperationMethod<"automations.testSend", TOptions>;
    /** Update an Automation draft */
    readonly update: OperationMethod<"automations.update", TOptions>;
  };
  readonly campaigns: {
    /** Cancel a Campaign */
    readonly cancel: OperationMethod<"campaigns.cancel", TOptions>;
    /** Cancel a Campaign schedule */
    readonly cancelSchedule: OperationMethod<"campaigns.cancelSchedule", TOptions>;
    /** Count Campaign recipients */
    readonly countRecipients: OperationMethod<"campaigns.countRecipients", TOptions>;
    /** Create a Campaign */
    readonly create: OperationMethod<"campaigns.create", TOptions>;
    /** Create Campaign live report link */
    readonly createLiveReportLink: OperationMethod<"campaigns.createLiveReportLink", TOptions>;
    /** Post Campaign review comment */
    readonly createProofingComment: OperationMethod<"campaigns.createProofingComment", TOptions>;
    /** Create Campaign client proofing link */
    readonly createProofingLink: OperationMethod<"campaigns.createProofingLink", TOptions>;
    /** Delete a draft Campaign */
    readonly delete: OperationMethod<"campaigns.delete", TOptions>;
    /** Delete Campaign comment */
    readonly deleteProofingComment: OperationMethod<"campaigns.deleteProofingComment", TOptions>;
    /** Duplicate a Campaign */
    readonly duplicate: OperationMethod<"campaigns.duplicate", TOptions>;
    /** Get a Campaign */
    readonly get: OperationMethod<"campaigns.get", TOptions>;
    /** Get Campaign proofing and share status */
    readonly getProofing: OperationMethod<"campaigns.getProofing", TOptions>;
    /** List Campaign delivery issues */
    readonly issues: OperationMethod<"campaigns.issues", TOptions>;
    /** List Campaigns */
    readonly list: OperationMethod<"campaigns.list", TOptions>;
    /** Get Campaign overview */
    readonly overview: OperationMethod<"campaigns.overview", TOptions>;
    /** Pause a Campaign */
    readonly pause: OperationMethod<"campaigns.pause", TOptions>;
    /** Pick A/B test winner */
    readonly pickAbWinner: OperationMethod<"campaigns.pickAbWinner", TOptions>;
    /** Run Campaign preflight audit */
    readonly preflight: OperationMethod<"campaigns.preflight", TOptions>;
    /** Preview a Campaign */
    readonly preview: OperationMethod<"campaigns.preview", TOptions>;
    /** Get Campaign report */
    readonly report: OperationMethod<"campaigns.report", TOptions>;
    /** Resolve or reopen Campaign comment */
    readonly resolveProofingComment: OperationMethod<"campaigns.resolveProofingComment", TOptions>;
    /** Resume a Campaign */
    readonly resume: OperationMethod<"campaigns.resume", TOptions>;
    /** Revoke Campaign live report link */
    readonly revokeLiveReportLink: OperationMethod<"campaigns.revokeLiveReportLink", TOptions>;
    /** Revoke Campaign client proofing link */
    readonly revokeProofingLink: OperationMethod<"campaigns.revokeProofingLink", TOptions>;
    /** Schedule a Campaign */
    readonly schedule: OperationMethod<"campaigns.schedule", TOptions>;
    /** Send a Campaign now */
    readonly send: OperationMethod<"campaigns.send", TOptions>;
    /** Update a Campaign */
    readonly update: OperationMethod<"campaigns.update", TOptions>;
    /** Update Campaign public archive status */
    readonly updateArchive: OperationMethod<"campaigns.updateArchive", TOptions>;
  };
  readonly contactFields: {
    /** Create a Contact field */
    readonly create: OperationMethod<"contactFields.create", TOptions>;
    /** Get a Contact field */
    readonly get: OperationMethod<"contactFields.get", TOptions>;
    /** List Contact fields */
    readonly list: OperationMethod<"contactFields.list", TOptions>;
    /** Delete a Contact field */
    readonly remove: OperationMethod<"contactFields.remove", TOptions>;
    /** Rename a Contact field */
    readonly update: OperationMethod<"contactFields.update", TOptions>;
  };
  readonly contactImports: {
    /** Discard a pending Contact import */
    readonly discard: OperationMethod<"contactImports.discard", TOptions>;
    /** Export skipped import rows as CSV */
    readonly exportSkippedRows: OperationMethod<"contactImports.exportSkippedRows", TOptions>;
    /** Get a Contact import */
    readonly get: OperationMethod<"contactImports.get", TOptions>;
    /** List Contact imports */
    readonly list: OperationMethod<"contactImports.list", TOptions>;
    /** List skipped import rows */
    readonly skippedRows: OperationMethod<"contactImports.skippedRows", TOptions>;
    /** Start a Contact import */
    readonly start: OperationMethod<"contactImports.start", TOptions>;
    /** Upload a Contact import file */
    readonly upload: OperationMethod<"contactImports.upload", TOptions>;
    /** Estimate import address verification */
    readonly verificationEstimate: OperationMethod<"contactImports.verificationEstimate", TOptions>;
  };
  readonly contacts: {
    /** Attach a Tag to a Contact */
    readonly addTag: OperationMethod<"contacts.addTag", TOptions>;
    /** Bulk attach Tags to Contacts */
    readonly attachTags: OperationMethod<"contacts.attachTags", TOptions>;
    /** List Contact consent events */
    readonly consentEvents: OperationMethod<"contacts.consentEvents", TOptions>;
    /** Create a Contact */
    readonly create: OperationMethod<"contacts.create", TOptions>;
    /** Bulk detach Tags from Contacts */
    readonly detachTags: OperationMethod<"contacts.detachTags", TOptions>;
    /** Export a Contact's data (JSON) */
    readonly exportContact: OperationMethod<"contacts.exportContact", TOptions>;
    /** Get a Contact */
    readonly get: OperationMethod<"contacts.get", TOptions>;
    /** Identify (upsert) a Contact (Segment-compatible) */
    readonly identify: OperationMethod<"contacts.identify", TOptions>;
    /** List Contacts */
    readonly list: OperationMethod<"contacts.list", TOptions>;
    /** Delete a Contact */
    readonly remove: OperationMethod<"contacts.remove", TOptions>;
    /** Detach a Tag from a Contact */
    readonly removeTag: OperationMethod<"contacts.removeTag", TOptions>;
    /** Send a consent re-confirmation email */
    readonly sendReconfirmation: OperationMethod<"contacts.sendReconfirmation", TOptions>;
    /** List Contact activity timeline */
    readonly timeline: OperationMethod<"contacts.timeline", TOptions>;
    /** Unsubscribe a Contact from a List */
    readonly unsubscribe: OperationMethod<"contacts.unsubscribe", TOptions>;
    /** Update a Contact */
    readonly update: OperationMethod<"contacts.update", TOptions>;
    /** Update Subscription consent */
    readonly updateSubscriptionConsent: OperationMethod<"contacts.updateSubscriptionConsent", TOptions>;
  };
  readonly contentBlocks: {
    /** Create a Saved Content Block */
    readonly create: OperationMethod<"contentBlocks.create", TOptions>;
    /** Get a Saved Content Block */
    readonly get: OperationMethod<"contentBlocks.get", TOptions>;
    /** List Saved Content Blocks */
    readonly list: OperationMethod<"contentBlocks.list", TOptions>;
    /** Delete a Saved Content Block */
    readonly remove: OperationMethod<"contentBlocks.remove", TOptions>;
    /** Update and propagate a synced visual block across drafts */
    readonly sync: OperationMethod<"contentBlocks.sync", TOptions>;
    /** Update a Saved Content Block */
    readonly update: OperationMethod<"contentBlocks.update", TOptions>;
    /** Preview drafts using a synced visual block */
    readonly usage: OperationMethod<"contentBlocks.usage", TOptions>;
  };
  readonly events: {
    /** Record a Contact Event */
    readonly create: OperationMethod<"events.create", TOptions>;
    /** List Contact Events */
    readonly listForContact: OperationMethod<"events.listForContact", TOptions>;
    /** List Event names */
    readonly listNames: OperationMethod<"events.listNames", TOptions>;
    /** Track a Contact Event (Segment-compatible) */
    readonly track: OperationMethod<"events.track", TOptions>;
  };
  readonly images: {
    /** List images */
    readonly list: OperationMethod<"images.list", TOptions>;
    /** Delete an image */
    readonly remove: OperationMethod<"images.remove", TOptions>;
    /** Upload an image */
    readonly upload: OperationMethod<"images.upload", TOptions>;
  };
  readonly lists: {
    /** Add Contacts to a List */
    readonly addContacts: OperationMethod<"lists.addContacts", TOptions>;
    /** Create a List */
    readonly create: OperationMethod<"lists.create", TOptions>;
    /** Get a List */
    readonly get: OperationMethod<"lists.get", TOptions>;
    /** Get List signup form */
    readonly getSignupForm: OperationMethod<"lists.getSignupForm", TOptions>;
    /** List Lists */
    readonly list: OperationMethod<"lists.list", TOptions>;
    /** Delete a List */
    readonly remove: OperationMethod<"lists.remove", TOptions>;
    /** Resend double opt-in confirmation */
    readonly resendConfirmation: OperationMethod<"lists.resendConfirmation", TOptions>;
    /** Update a List */
    readonly update: OperationMethod<"lists.update", TOptions>;
    /** Update List signup form */
    readonly updateSignupForm: OperationMethod<"lists.updateSignupForm", TOptions>;
  };
  readonly outboundWebhooks: {
    /** Create an Outbound Webhook */
    readonly create: OperationMethod<"outboundWebhooks.create", TOptions>;
    /** Get an Outbound Webhook */
    readonly get: OperationMethod<"outboundWebhooks.get", TOptions>;
    /** List Outbound Webhooks */
    readonly list: OperationMethod<"outboundWebhooks.list", TOptions>;
    /** List Outbound Webhook deliveries */
    readonly listDeliveries: OperationMethod<"outboundWebhooks.listDeliveries", TOptions>;
    /** Delete an Outbound Webhook */
    readonly remove: OperationMethod<"outboundWebhooks.remove", TOptions>;
    /** Retry a failed Outbound Webhook delivery */
    readonly retryDelivery: OperationMethod<"outboundWebhooks.retryDelivery", TOptions>;
    /** Rotate Outbound Webhook signing secret */
    readonly rotateSecret: OperationMethod<"outboundWebhooks.rotateSecret", TOptions>;
    /** Send Outbound Webhook test ping */
    readonly test: OperationMethod<"outboundWebhooks.test", TOptions>;
    /** Update an Outbound Webhook */
    readonly update: OperationMethod<"outboundWebhooks.update", TOptions>;
  };
  readonly segments: {
    /** List Contacts matching a Segment */
    readonly contacts: OperationMethod<"segments.contacts", TOptions>;
    /** Create a Segment */
    readonly create: OperationMethod<"segments.create", TOptions>;
    /** Get a Segment */
    readonly get: OperationMethod<"segments.get", TOptions>;
    /** List Segments */
    readonly list: OperationMethod<"segments.list", TOptions>;
    /** Preview Segment rules */
    readonly preview: OperationMethod<"segments.preview", TOptions>;
    /** Delete a Segment */
    readonly remove: OperationMethod<"segments.remove", TOptions>;
    /** Update a Segment */
    readonly update: OperationMethod<"segments.update", TOptions>;
  };
  readonly sunsetPolicies: {
    /** Create starter sunset win-back Automation */
    readonly createWinBackAutomation: OperationMethod<"sunsetPolicies.createWinBackAutomation", TOptions>;
    /** Get Sunset Policy and recent runs */
    readonly get: OperationMethod<"sunsetPolicies.get", TOptions>;
    /** Preview Sunset Policy impact */
    readonly preview: OperationMethod<"sunsetPolicies.preview", TOptions>;
    /** Update Sunset Policy */
    readonly update: OperationMethod<"sunsetPolicies.update", TOptions>;
  };
  readonly suppressions: {
    /** Add manual Suppressions */
    readonly add: OperationMethod<"suppressions.add", TOptions>;
    /** Export Suppressions as CSV */
    readonly export: OperationMethod<"suppressions.export", TOptions>;
    /** List Suppressions */
    readonly list: OperationMethod<"suppressions.list", TOptions>;
    /** Remove a manual Suppression */
    readonly remove: OperationMethod<"suppressions.remove", TOptions>;
  };
  readonly tags: {
    /** Create a Tag */
    readonly create: OperationMethod<"tags.create", TOptions>;
    /** Get a Tag */
    readonly get: OperationMethod<"tags.get", TOptions>;
    /** List Tags */
    readonly list: OperationMethod<"tags.list", TOptions>;
    /** Delete a Tag */
    readonly remove: OperationMethod<"tags.remove", TOptions>;
    /** Rename a Tag */
    readonly update: OperationMethod<"tags.update", TOptions>;
  };
  readonly templates: {
    /** Create a Template */
    readonly create: OperationMethod<"templates.create", TOptions>;
    /** Create Campaign from Template */
    readonly createCampaign: OperationMethod<"templates.createCampaign", TOptions>;
    /** Post Template review comment */
    readonly createProofingComment: OperationMethod<"templates.createProofingComment", TOptions>;
    /** Create Template client proofing link */
    readonly createProofingLink: OperationMethod<"templates.createProofingLink", TOptions>;
    /** Delete Template comment */
    readonly deleteProofingComment: OperationMethod<"templates.deleteProofingComment", TOptions>;
    /** Get a Template */
    readonly get: OperationMethod<"templates.get", TOptions>;
    /** Get Template proofing and share status */
    readonly getProofing: OperationMethod<"templates.getProofing", TOptions>;
    /** Get a Template version */
    readonly getVersion: OperationMethod<"templates.getVersion", TOptions>;
    /** Import an HTML or MJML Template */
    readonly import: OperationMethod<"templates.import", TOptions>;
    /** List Templates */
    readonly list: OperationMethod<"templates.list", TOptions>;
    /** List Template versions */
    readonly listVersions: OperationMethod<"templates.listVersions", TOptions>;
    /** Publish a Template version */
    readonly publish: OperationMethod<"templates.publish", TOptions>;
    /** Delete a Template */
    readonly remove: OperationMethod<"templates.remove", TOptions>;
    /** Resolve or reopen Template comment */
    readonly resolveProofingComment: OperationMethod<"templates.resolveProofingComment", TOptions>;
    /** Revoke Template client proofing link */
    readonly revokeProofingLink: OperationMethod<"templates.revokeProofingLink", TOptions>;
    /** Roll back a Template to a version */
    readonly rollback: OperationMethod<"templates.rollback", TOptions>;
    /** Update a Template */
    readonly update: OperationMethod<"templates.update", TOptions>;
  };
  readonly transactional: {
    /** Cancel a scheduled Transactional Message */
    readonly cancel: OperationMethod<"transactional.cancel", TOptions>;
    /** Get a Transactional Message */
    readonly get: OperationMethod<"transactional.get", TOptions>;
    /** List Transactional Messages */
    readonly list: OperationMethod<"transactional.list", TOptions>;
    /** Replay a failed Transactional Message */
    readonly replay: OperationMethod<"transactional.replay", TOptions>;
    /** Reschedule a Transactional Message */
    readonly reschedule: OperationMethod<"transactional.reschedule", TOptions>;
    /** Send a Transactional Message */
    readonly send: OperationMethod<"transactional.send", TOptions>;
    /** Send a batch of Transactional Messages */
    readonly sendBatch: OperationMethod<"transactional.sendBatch", TOptions>;
  };
}
