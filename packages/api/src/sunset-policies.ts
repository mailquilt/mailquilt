import { MailquiltApi } from "@repo/contract";
import {
  createSunsetWinBackAutomation,
  getSunsetPolicyState,
  previewSunsetPolicy,
  requireBillingAccountWritable,
  updateSunsetPolicy,
} from "@repo/core";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
  requireListScopes,
  requireTagScopes,
} from "./auth/authorize.ts";

const hasSameListIds = (left: readonly string[], right: readonly string[]) => {
  if (left.length !== right.length) {
    return false;
  }

  const leftSorted = [...left].toSorted();
  const rightSorted = [...right].toSorted();

  return leftSorted.every((id, index) => id === rightSorted[index]);
};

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
      .handle("update", ({ params, payload }) => {
        const extraScopes = [
          ...requireListScopes("read", {
            listIds: payload.excludedListIds,
          }),
          ...requireTagScopes("read", {
            tagId: payload.tagId ?? undefined,
          }),
        ];

        if (payload.enabled) {
          return updateSunsetPolicy(payload).pipe(
            authorizeOrganizationWrite(params.organizationId, {
              extraScopes,
              role: "admin",
              scope: "contacts:write",
            })
          );
        }

        return Effect.gen(function* disableOrUpdateSunsetPolicy() {
          const existing = yield* getSunsetPolicyState;
          const { policy } = existing;

          const effectivePayloadTagId =
            payload.action === "tag_only" ? payload.tagId : null;

          const effectivePolicyTagId =
            policy.action === "tag_only" ? policy.tagId : null;

          const mutatesRules =
            payload.inactivityDays !== policy.inactivityDays ||
            payload.minEmailsDelivered !== policy.minEmailsDelivered ||
            payload.engagementBasis !== policy.engagementBasis ||
            payload.warningDaysBefore !== policy.warningDaysBefore ||
            payload.action !== policy.action ||
            effectivePayloadTagId !== effectivePolicyTagId ||
            !hasSameListIds(payload.excludedListIds, policy.excludedListIds);

          if (!policy.enabled || mutatesRules) {
            yield* requireBillingAccountWritable;
          }

          return yield* updateSunsetPolicy(payload);
        }).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes,
            role: "admin",
            scope: "contacts:write",
          })
        );
      })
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
