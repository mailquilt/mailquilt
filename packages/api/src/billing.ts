import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  BILLING_FEEDBACK_RATE_LIMIT,
  createBillingCheckout,
  createBillingPortal,
  extendOrganizationTrial,
  getBillingAccountOrganizationsHealth,
  getOrganizationBilling,
  requestHighVolumeVerification,
  setOrganizationSendQuota,
  submitBillingFeedback,
  updateBillingPlan,
} from "@repo/core";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * Organization-scoped hosted Billing Account endpoints (ADR 0007, ADR 0028).
 * Session-only: any member may inspect billing status, while owners create
 * Creem checkout/portal sessions and manage Plan upgrades/add-ons.
 */
export const BillingHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "billing",
  (handlers) =>
    handlers
      .handle("get", ({ params }) =>
        getOrganizationBilling.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("createCheckout", ({ params, payload }) =>
        createBillingCheckout(payload).pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("createPortal", ({ params }) =>
        createBillingPortal.pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("updatePlan", ({ params, payload }) =>
        updateBillingPlan(payload).pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("requestHighVolumeVerification", ({ params }) =>
        requestHighVolumeVerification.pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("extendTrial", ({ params }) =>
        extendOrganizationTrial.pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("organizationsHealth", ({ params }) =>
        getBillingAccountOrganizationsHealth.pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("setOrganizationQuota", ({ params, payload }) =>
        setOrganizationSendQuota(params.targetOrganizationId, payload).pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("submitFeedback", ({ params, payload }) =>
        submitBillingFeedback(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: BILLING_FEEDBACK_RATE_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
);
