import { MailquiltApi } from "@repo/contract";
import {
  archiveAutomation,
  asMemberOf,
  cloneAutomationToOrganization,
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
  sendAutomationStepTest,
  simulateAutomation,
  updateAutomation,
} from "@repo/core";
import { TEST_EMAIL_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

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
            extraScopes: ["contacts:read"],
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
      .handle("testSend", ({ params, payload }) =>
        sendAutomationStepTest(params.automationId, payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: TEST_EMAIL_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "automations:write",
          })
        )
      )
      .handle("simulate", ({ params, payload }) =>
        simulateAutomation(params.automationId, payload).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: ["contacts:read"],
            role: "member",
            scope: "automations:read",
          })
        )
      )
      .handle("clone", ({ params, payload }) =>
        cloneAutomationToOrganization(
          params.automationId,
          payload.targetOrganizationId
        ).pipe(asMemberOf(params.organizationId, "admin"), signedIn)
      )
);
