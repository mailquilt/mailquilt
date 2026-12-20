import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  connectAddressVerificationIntegration,
  disconnectAddressVerificationIntegration,
  getAddressVerificationIntegration,
  updateAddressVerificationIntegration,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * Customer-owned third-party Integrations for an Organization (session-only;
 * members read status/settings, admins and owners manage credentials and
 * policies).
 */
export const IntegrationsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "integrations",
  (handlers) =>
    handlers
      .handle("getAddressVerification", ({ params }) =>
        getAddressVerificationIntegration.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("connectAddressVerification", ({ params, payload }) =>
        connectAddressVerificationIntegration(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updateAddressVerification", ({ params, payload }) =>
        updateAddressVerificationIntegration(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("disconnectAddressVerification", ({ params }) =>
        disconnectAddressVerificationIntegration.pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
);
