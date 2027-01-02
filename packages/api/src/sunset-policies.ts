import { MailquiltApi } from "@repo/contract";
import {
  createSunsetWinBackAutomation,
  getSunsetPolicyState,
  previewSunsetPolicy,
  updateSunsetPolicy,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
  requireListScopes,
  requireTagScopes,
} from "./auth/authorize.ts";

/**
 * Per-Organization Automated Sunset Policy (`sun_…`), live dry-run preview,
 * run history (`snr_…`), and 1-click win-back Automation starter (ADR 0007).
 * Restricted to Organization owners and admins over a session or scoped API
 * keys (`contacts:read` / `contacts:write` / `automations:write`).
 */
export const SunsetPoliciesHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "sunsetPolicies",
  (handlers) =>
    handlers
      .handle("get", ({ params }) =>
        getSunsetPolicyState.pipe(
          authorizeOrganization(params.organizationId, {
            role: "admin",
            scope: "contacts:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateSunsetPolicy(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            extraScopes: [
              ...requireListScopes("read", {
                listIds: payload.excludedListIds,
              }),
              ...requireTagScopes("read", {
                tagId: payload.tagId ?? undefined,
              }),
            ],
            role: "admin",
            scope: "contacts:write",
          })
        )
      )
      .handle("preview", ({ params, payload }) =>
        previewSunsetPolicy(payload).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: [
              ...requireListScopes("read", {
                listIds: payload.excludedListIds,
              }),
              ...requireTagScopes("read", {
                tagId: payload.tagId ?? undefined,
              }),
            ],
            role: "admin",
            scope: "contacts:read",
          })
        )
      )
      .handle("createWinBackAutomation", ({ params }) =>
        createSunsetWinBackAutomation.pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "admin",
            scope: "automations:write",
          })
        )
      )
);
