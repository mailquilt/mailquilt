import { MailquiltApi } from "@repo/contract";
import {
  approveMcpApproval,
  approveMcpAuthorization,
  asMemberOf,
  denyMcpAuthorization,
  listMcpApprovals,
  listMcpGrants,
  previewMcpAuthorization,
  rejectMcpApproval,
  revokeMcpGrant,
} from "@repo/core";
import { McpHumanApprovalRequired, McpOAuthInvalidRequest } from "@repo/domain";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "../auth/authorize.ts";
import { signedIn } from "../auth/signed-in.ts";

const rejectBearerTokenForHumanApproval = Effect.gen(
  function* ensureNoBearerTokenOnApproval() {
    const request = yield* HttpServerRequest.HttpServerRequest;

    if (request.headers.authorization !== undefined) {
      return yield* new McpHumanApprovalRequired();
    }
  }
);

/**
 * Session-only MCP OAuth consent, Organization token grant management, and
 * mandatory human approval gate handlers (ADR 0044).
 */
export const McpHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "mcp",
  (handlers) =>
    handlers
      .handle("previewAuthorize", ({ query }) =>
        previewMcpAuthorization({
          clientId: query.client_id,
          codeChallenge: query.code_challenge,
          codeChallengeMethod: query.code_challenge_method,
          redirectUri: query.redirect_uri,
          resource: query.resource,
          responseType: query.response_type,
          scope: query.scope,
          state: query.state,
        }).pipe(signedIn)
      )
      .handle("decideAuthorize", ({ payload }) => {
        if (payload.decision === "deny") {
          return denyMcpAuthorization({
            clientId: payload.clientId,
            codeChallenge: payload.codeChallenge,
            codeChallengeMethod: payload.codeChallengeMethod,
            redirectUri: payload.redirectUri,
            resource: payload.resource,
            responseType: payload.responseType,
            scope: payload.scope,
            state: payload.state,
          }).pipe(signedIn);
        }

        const { organizationId } = payload;

        if (organizationId === undefined) {
          return Effect.fail(
            new McpOAuthInvalidRequest({
              detail: "Select an Organization before approving access.",
            })
          ).pipe(signedIn);
        }

        return approveMcpAuthorization({
          clientId: payload.clientId,
          codeChallenge: payload.codeChallenge,
          codeChallengeMethod: payload.codeChallengeMethod,
          organizationId,
          redirectUri: payload.redirectUri,
          resource: payload.resource,
          responseType: payload.responseType,
          scope: payload.scope,
          state: payload.state,
        }).pipe(asWritableMemberOf(organizationId, "member"), signedIn);
      })
      .handle("listGrants", ({ params }) =>
        listMcpGrants.pipe(asMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("revokeGrant", ({ params }) =>
        revokeMcpGrant(params.grantId).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("listApprovals", ({ params }) =>
        listMcpApprovals.pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("approveApproval", ({ params, payload }) =>
        rejectBearerTokenForHumanApproval.pipe(
          Effect.andThen(
            approveMcpApproval(params.approvalId, payload.note ?? null).pipe(
              asWritableMemberOf(params.organizationId, "admin"),
              signedIn
            )
          )
        )
      )
      .handle("rejectApproval", ({ params, payload }) =>
        rejectBearerTokenForHumanApproval.pipe(
          Effect.andThen(
            rejectMcpApproval(params.approvalId, payload.note ?? null).pipe(
              asWritableMemberOf(params.organizationId, "admin"),
              signedIn
            )
          )
        )
      )
);
