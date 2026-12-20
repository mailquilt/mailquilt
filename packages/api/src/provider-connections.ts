import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createProviderConnection,
  createSesDomainIdentity,
  createSesSetupSession,
  deleteProviderConnection,
  getSesSetupSession,
  inspectProviderConnection,
  listProviderConnections,
  makeCampaignDefault,
  makeTransactionalDefault,
  sendTestEmail,
  sesNotificationsUrl,
  updateProviderConnection,
} from "@repo/core";
import type { SesAccount } from "@repo/domain";
import {
  normalizeSender,
  PROVIDER_INSPECT_LIMIT,
  SES_IDENTITY_CREATE_LIMIT,
  SES_SETUP_SESSION_LIMIT,
  SesNotificationsUrl,
  TEST_EMAIL_LIMIT,
} from "@repo/domain";
import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

const normalizeSesAccount = (
  ses:
    | {
        readonly authMode: "access-key";
        readonly configurationSetName?: string | null;
        readonly region: string;
        readonly roleArn?: null;
      }
    | {
        readonly authMode: "iam-role";
        readonly configurationSetName?: string | null;
        readonly region: string;
        readonly roleArn: string;
      }
) =>
  ({
    authMode: ses.authMode,
    configurationSetName: ses.configurationSetName ?? null,
    region: ses.region,
    roleArn: ses.authMode === "iam-role" ? ses.roleArn : null,
  }) satisfies typeof SesAccount.Type;

/** An Organization's Provider Connections, for its members (ADR 0007). */
export const ProviderConnectionsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "providerConnections",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listProviderConnections.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) => {
        const basics = {
          emailsPerMinute: Option.fromNullishOr(payload.emailsPerMinute),
          from: normalizeSender(payload.from),
          name: payload.name,
        };

        if (payload.provider === "cloudflare") {
          return createProviderConnection({
            ...basics,
            cloudflare: payload.cloudflare,
            credentials: payload.credentials,
            provider: "cloudflare",
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "ses") {
          return createProviderConnection({
            ...basics,
            credentials: payload.credentials,
            provider: "ses",
            ses: normalizeSesAccount(payload.ses),
            setupSessionId: payload.setupSessionId,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        return createProviderConnection({
          ...basics,
          credentials: Option.fromUndefinedOr(payload.credentials),
          provider: "smtp",
          smtp: payload.smtp,
        }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
      })
      .handle("update", ({ params, payload }) => {
        const basics = {
          emailsPerMinute:
            payload.emailsPerMinute === undefined
              ? ("keep" as const)
              : Option.fromNullishOr(payload.emailsPerMinute),
          from: normalizeSender(payload.from),
          name: payload.name,
        };

        if (payload.provider === "cloudflare") {
          return updateProviderConnection(params.providerConnectionId, {
            ...basics,
            cloudflare: payload.cloudflare,
            credentials: payload.credentials ?? "keep",
            provider: "cloudflare",
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "ses") {
          return updateProviderConnection(params.providerConnectionId, {
            ...basics,
            credentials: payload.credentials ?? "keep",
            provider: "ses",
            ses: normalizeSesAccount(payload.ses),
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        const credentials =
          payload.credentials === undefined
            ? ("keep" as const)
            : Option.fromNullishOr(payload.credentials);

        return updateProviderConnection(params.providerConnectionId, {
          ...basics,
          credentials,
          provider: "smtp",
          smtp: payload.smtp,
        }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
      })
      .handle("delete", ({ params }) =>
        deleteProviderConnection(params.providerConnectionId).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("makeCampaignDefault", ({ params }) =>
        makeCampaignDefault(params.providerConnectionId).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("makeTransactionalDefault", ({ params }) =>
        makeTransactionalDefault(params.providerConnectionId).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("sesNotificationsUrl", ({ params }) =>
        sesNotificationsUrl(params.providerConnectionId).pipe(
          Effect.map((url) => new SesNotificationsUrl({ url })),
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("createSesSetupSession", ({ params, payload }) =>
        createSesSetupSession(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: SES_SETUP_SESSION_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("getSesSetupSession", ({ params }) =>
        getSesSetupSession(params.setupSessionId).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("inspect", ({ params, payload }) => {
        const inspectWithInput = () => {
          if (payload.provider === "smtp") {
            return inspectProviderConnection({
              credentials: Option.fromUndefinedOr(payload.credentials),
              provider: "smtp",
              smtp: payload.smtp,
            });
          }

          if (payload.provider === "cloudflare") {
            return inspectProviderConnection(payload);
          }

          const ses = normalizeSesAccount(payload.ses);

          return inspectProviderConnection(
            payload.credentials === undefined
              ? {
                  provider: "ses",
                  ses,
                  setupSessionId: payload.setupSessionId,
                }
              : {
                  credentials: payload.credentials,
                  provider: "ses",
                  ses,
                }
          );
        };

        return inspectWithInput().pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: PROVIDER_INSPECT_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        );
      })
      .handle("createSesDomainIdentity", ({ params, payload }) =>
        createSesDomainIdentity(
          params.providerConnectionId,
          payload.domain,
          payload.mailFromSubdomain
        ).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: SES_IDENTITY_CREATE_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("sendTestEmail", ({ params, payload }) =>
        sendTestEmail(params.providerConnectionId, payload.to).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: TEST_EMAIL_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
);
