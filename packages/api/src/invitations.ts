import {
  CAPTCHA_TOKEN_HEADER,
  MailquiltApi,
  TURNSTILE_TOKEN_HEADER,
} from "@repo/contract";
import {
  acceptInvitation,
  acceptInvitationWithNewAccount,
  acceptPendingInvitation,
  asMemberOf,
  consumeRateLimit,
  inviteMember,
  listInvitations,
  listPendingInvitations,
  previewInvitation,
  resendInvitation,
  revokeInvitation,
  verifyInvitationForSignUp,
} from "@repo/core";
import {
  INVITATION_PREVIEW_LIMIT,
  INVITATION_SEND_LIMIT,
  INVITATION_SIGN_UP_LIMIT,
} from "@repo/domain";
import { hashPassword } from "better-auth/crypto";
import { Duration, Effect, Option, Redacted } from "effect";
import {
  Cookies,
  HttpEffect,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { CLIENT_IP_HEADER, resolveBetterAuth } from "./auth/better-auth.ts";
import { AuthConfig } from "./auth/config.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";
import { clientIpFromHeaderOrPeer } from "./client-ip.ts";

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
} as const;

const INVITATION_PREVIEW_RULE = {
  max: INVITATION_PREVIEW_LIMIT.max,
  window: Duration.minutes(INVITATION_PREVIEW_LIMIT.minutes),
};

const sessionHeadersForRequest = (
  request: HttpServerRequest.HttpServerRequest,
  clientIp: Option.Option<string>
) => {
  const headers = new Headers();

  if (request.headers["user-agent"] !== undefined) {
    headers.set("user-agent", request.headers["user-agent"]);
  }

  if (Option.isSome(clientIp)) {
    headers.set(CLIENT_IP_HEADER, clientIp.value);
  }

  return headers;
};

/** Invitations to join an Organization: owner management, token preview/accept, one-step invite sign-up, and signed-in pending inbox. */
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
          asWritableMemberOf(params.organizationId, "owner"),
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
          asWritableMemberOf(params.organizationId, "owner"),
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
            HttpServerResponse.setHeaders(response, NO_STORE_HEADERS)
          )
        ).pipe(
          Effect.andThen(
            Effect.gen(function* previewInvitationHandler() {
              const request = yield* HttpServerRequest.HttpServerRequest;
              const authConfig = yield* AuthConfig;

              const clientIp = clientIpFromHeaderOrPeer(
                request,
                authConfig.clientIpHeader
              );

              const ipKey = Option.getOrNull(clientIp)?.trim() || "unknown";

              yield* consumeRateLimit(
                `invitation:preview:ip:${ipKey}`,
                INVITATION_PREVIEW_RULE,
                attachRateLimitHeaders
              );

              return yield* previewInvitation(query.token);
            })
          )
        )
      )
      .handle("accept", ({ payload }) =>
        acceptInvitation(payload.token).pipe(signedIn)
      )
      .handle("acceptNewAccount", ({ payload }) =>
        HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(
            HttpServerResponse.setHeaders(response, NO_STORE_HEADERS)
          )
        ).pipe(
          Effect.andThen(
            Effect.gen(function* acceptInvitationNewAccountHandler() {
              const request = yield* HttpServerRequest.HttpServerRequest;
              const authConfig = yield* AuthConfig;

              const clientIp = clientIpFromHeaderOrPeer(
                request,
                authConfig.clientIpHeader
              );

              const headerToken =
                request.headers[CAPTCHA_TOKEN_HEADER] ??
                request.headers[TURNSTILE_TOKEN_HEADER] ??
                "";

              const bodyToken =
                payload.captchaToken ?? payload.turnstileToken ?? "";

              const turnstileToken = headerToken.trim() || bodyToken.trim();
              const password = Redacted.value(payload.password);

              const invitationId = yield* verifyInvitationForSignUp({
                clientIp: Option.getOrNull(clientIp),
                password,
                token: payload.token,
                turnstileToken,
              }).pipe(
                Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
                  attachRateLimitHeaders({
                    limit: INVITATION_SIGN_UP_LIMIT.max,
                    remaining: 0,
                    resetSeconds: retryAfterSeconds,
                    retryAfterSeconds,
                  })
                )
              );

              const passwordHash = yield* Effect.promise(() =>
                hashPassword(password)
              );

              const accepted = yield* acceptInvitationWithNewAccount({
                invitationId,
                name: payload.name,
                passwordHash,
              });

              const auth = yield* resolveBetterAuth;

              const setCookieHeaders = yield* auth.issueSessionCookiesEffect({
                email: accepted.email,
                headers: sessionHeadersForRequest(request, clientIp),
                password,
              });

              const cookies = Cookies.fromSetCookie(setCookieHeaders);

              yield* HttpEffect.appendPreResponseHandler((_req, response) =>
                Effect.succeed(
                  HttpServerResponse.mergeCookies(response, cookies)
                )
              );

              return accepted.organization;
            })
          )
        )
      )
      .handle("listPending", () => listPendingInvitations.pipe(signedIn))
      .handle("acceptPending", ({ params }) =>
        acceptPendingInvitation(params.invitationId).pipe(signedIn)
      )
);
