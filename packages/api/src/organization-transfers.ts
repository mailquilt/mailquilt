import { MailquiltApi } from "@repo/contract";
import {
  acceptOrganizationTransfer,
  asMemberOf,
  cancelOrganizationTransfer,
  getPendingOrganizationTransfer,
  initiateOrganizationTransfer,
  previewOrganizationTransfer,
} from "@repo/core";
import { ORGANIZATION_TRANSFER_SEND_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
} as const;

/**
 * Hosted Organization ownership transfer endpoints. Session-only across all
 * routes; source endpoints require Organization owner + Billing Account owner,
 * and recipient preview/accept routes verify the signed-in receiving owner.
 */
export const OrganizationTransfersHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "organizationTransfers",
  (handlers) =>
    handlers
      .handle("getPending", ({ params }) =>
        getPendingOrganizationTransfer.pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) =>
        initiateOrganizationTransfer(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: ORGANIZATION_TRANSFER_SEND_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("cancel", ({ params }) =>
        cancelOrganizationTransfer(params.transferId).pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("preview", ({ query }) =>
        HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(
            HttpServerResponse.setHeaders(response, NO_STORE_HEADERS)
          )
        ).pipe(
          Effect.andThen(
            previewOrganizationTransfer(query.token).pipe(signedIn)
          )
        )
      )
      .handle("accept", ({ payload }) =>
        HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(
            HttpServerResponse.setHeaders(response, NO_STORE_HEADERS)
          )
        ).pipe(
          Effect.andThen(
            acceptOrganizationTransfer(payload.token).pipe(signedIn)
          )
        )
      )
);
