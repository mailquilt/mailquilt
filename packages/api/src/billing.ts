import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createBillingCheckout,
  createBillingPortal,
  extendOrganizationTrial,
  getOrganizationBilling,
  requestHighVolumeVerification,
  updateBillingPlan,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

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
);
