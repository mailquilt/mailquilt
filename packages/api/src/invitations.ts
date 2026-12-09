import { MailquiltApi } from "@repo/contract";
import {
  acceptInvitation,
  asMemberOf,
  inviteMember,
  listInvitations,
  previewInvitation,
  resendInvitation,
  revokeInvitation,
} from "@repo/core";
import { INVITATION_SEND_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/** Invitations to join an Organization: owner management plus token preview and accept. */
export const InvitationsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "invitations",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listInvitations.pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) =>
        inviteMember(payload.email, payload.role).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: INVITATION_SEND_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("resend", ({ params }) =>
        resendInvitation(params.invitationId).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: INVITATION_SEND_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("revoke", ({ params }) =>
        revokeInvitation(params.invitationId).pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("preview", ({ query }) =>
        HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(
            HttpServerResponse.setHeaders(response, {
              "cache-control": "no-store",
              "referrer-policy": "no-referrer",
            })
          )
        ).pipe(Effect.andThen(previewInvitation(query.token)))
      )
      .handle("accept", ({ payload }) =>
        acceptInvitation(payload.token).pipe(signedIn)
      )
);
