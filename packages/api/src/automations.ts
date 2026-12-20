import { MailquiltApi } from "@repo/contract";
import {
  archiveAutomation,
  createAutomation,
  deleteAutomation,
  getAutomation,
  getAutomationRunSteps,
  getAutomationStepCounts,
  listAutomationRuns,
  listAutomations,
  pauseAutomation,
  publishAutomation,
  resumeAutomation,
  updateAutomation,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Core Automations, for its members or scoped API keys (ADR 0007, ADR 0026). */
export const AutomationsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "automations",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listAutomations.pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "automations:read",
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createAutomation(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "automations:write",
          })
        )
      )
      .handle("get", ({ params }) =>
        getAutomation(params.automationId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "automations:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateAutomation(params.automationId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "automations:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        deleteAutomation(params.automationId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "automations:write",
          })
        )
      )
      .handle("publish", ({ params }) =>
        publishAutomation(params.automationId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "automations:write",
          })
        )
      )
      .handle("pause", ({ params }) =>
        pauseAutomation(params.automationId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "automations:write",
          })
        )
      )
      .handle("resume", ({ params }) =>
        resumeAutomation(params.automationId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "automations:write",
          })
        )
      )
      .handle("archive", ({ params }) =>
        archiveAutomation(params.automationId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "automations:write",
          })
        )
      )
      .handle("listRuns", ({ params, query }) =>
        listAutomationRuns(params.automationId, query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "automations:read",
          })
        )
      )
      .handle("getRunSteps", ({ params }) =>
        getAutomationRunSteps(params.automationId, params.runId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "automations:read",
          })
        )
      )
      .handle("getStepCounts", ({ params, query }) =>
        getAutomationStepCounts(params.automationId, query.versionId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "automations:read",
          })
        )
      )
);
