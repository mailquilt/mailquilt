import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  configureMailgunWebhooks,
  configurePostmarkWebhooks,
  configureSendGridWebhooks,
  createPostmarkBroadcastStream,
  createProviderConnection,
  createSesDomainIdentity,
  createSesSetupSession,
  deleteProviderConnection,
  getSesSetupSession,
  inspectProviderConnection,
  lettermintNotificationsUrl,
  listProviderConnections,
  mailgunNotificationsUrl,
  makeCampaignDefault,
  makeTransactionalDefault,
  postmarkNotificationsUrl,
  removeLettermintWebhookSecret,
  removeSmtpBounceMailbox,
  removeSmtpWebhookSigningSecret,
  runSesBouncePreflight,
  saveLettermintWebhookSecret,
  saveMailgunWebhookSigningKey,
  savePostmarkWebhookSecret,
  saveSendGridWebhookPublicKey,
  saveSmtpBounceMailbox,
  saveSmtpWebhookSigningSecret,
  sendGridNotificationsUrl,
  sendTestEmail,
  sesNotificationsUrl,
  smtpNotificationsUrl,
  triggerSmtpBounceMailboxPoll,
  updateProviderConnection,
  verifySmtpBounceMailbox,
} from "@repo/core";
import type { SesAccountInput } from "@repo/core";
import {
  LettermintNotificationsUrl,
  MAILGUN_WEBHOOK_SETUP_LIMIT,
  MailgunNotificationsUrl,
  normalizeLettermintTarget,
  normalizeSender,
  POSTMARK_STREAM_CREATE_LIMIT,
  POSTMARK_WEBHOOK_SETUP_LIMIT,
  PostmarkNotificationsUrl,
  PROVIDER_INSPECT_LIMIT,
  SENDGRID_WEBHOOK_SETUP_LIMIT,
  SendGridNotificationsUrl,
  SES_BOUNCE_PREFLIGHT_LIMIT,
  SES_IDENTITY_CREATE_LIMIT,
  SES_SETUP_SESSION_LIMIT,
  SesNotificationsUrl,
  SMTP_BOUNCE_MAILBOX_POLL_LIMIT,
  SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT,
  SmtpNotificationsUrl,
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
        readonly tenantName?: string | null;
      }
    | {
        readonly authMode: "iam-role";
        readonly configurationSetName?: string | null;
        readonly region: string;
        readonly roleArn: string;
        readonly tenantName?: string | null;
      }
) =>
  ({
    authMode: ses.authMode,
    configurationSetName: ses.configurationSetName ?? null,
    region: ses.region,
    roleArn: ses.authMode === "iam-role" ? ses.roleArn : null,
    tenantName: ses.tenantName ?? null,
  }) satisfies SesAccountInput;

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

        if (payload.provider === "ses") {
          return createProviderConnection({
            ...basics,
            credentials: payload.credentials,
            provider: "ses",
            ses: normalizeSesAccount(payload.ses),
            setupSessionId: payload.setupSessionId,
            suppressionSync: payload.suppressionSync,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "mailgun") {
          return createProviderConnection({
            ...basics,
            autoConfigureWebhook: payload.autoConfigureWebhook,
            credentials: payload.credentials,
            mailgun: payload.mailgun,
            provider: "mailgun",
            suppressionSync: payload.suppressionSync,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "postmark") {
          return createProviderConnection({
            ...basics,
            autoConfigureWebhook: payload.autoConfigureWebhook,
            credentials: payload.credentials,
            postmark: payload.postmark,
            provider: "postmark",
            suppressionSync: payload.suppressionSync,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "sendgrid") {
          return createProviderConnection({
            ...basics,
            autoConfigureWebhook: payload.autoConfigureWebhook,
            credentials: payload.credentials,
            provider: "sendgrid",
            suppressionSync: payload.suppressionSync,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "lettermint") {
          return createProviderConnection({
            ...basics,
            credentials: payload.credentials,
            lettermint: normalizeLettermintTarget(payload.lettermint),
            provider: "lettermint",
            webhookSecret: payload.webhookSecret,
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

        if (payload.provider === "ses") {
          return updateProviderConnection(params.providerConnectionId, {
            ...basics,
            credentials: payload.credentials ?? "keep",
            provider: "ses",
            ses: normalizeSesAccount(payload.ses),
            suppressionSync: payload.suppressionSync,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "mailgun") {
          return updateProviderConnection(params.providerConnectionId, {
            ...basics,
            credentials: payload.credentials ?? "keep",
            mailgun: payload.mailgun,
            provider: "mailgun",
            suppressionSync: payload.suppressionSync,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "postmark") {
          return updateProviderConnection(params.providerConnectionId, {
            ...basics,
            credentials: payload.credentials ?? "keep",
            postmark: payload.postmark,
            provider: "postmark",
            suppressionSync: payload.suppressionSync,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "sendgrid") {
          return updateProviderConnection(params.providerConnectionId, {
            ...basics,
            credentials: payload.credentials ?? "keep",
            provider: "sendgrid",
            suppressionSync: payload.suppressionSync,
          }).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn);
        }

        if (payload.provider === "lettermint") {
          return updateProviderConnection(params.providerConnectionId, {
            ...basics,
            credentials: payload.credentials ?? "keep",
            lettermint: normalizeLettermintTarget(payload.lettermint),
            provider: "lettermint",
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
          asMemberOf(params.organizationId, "admin"),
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
      .handle("runSesBouncePreflight", ({ params }) =>
        runSesBouncePreflight(params.providerConnectionId).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: SES_BOUNCE_PREFLIGHT_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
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
      .handle("mailgunNotificationsUrl", ({ params }) =>
        mailgunNotificationsUrl(params.providerConnectionId).pipe(
          Effect.map((url) => new MailgunNotificationsUrl({ url })),
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("configureMailgunWebhooks", ({ params }) =>
        configureMailgunWebhooks(params.providerConnectionId).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: MAILGUN_WEBHOOK_SETUP_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("saveMailgunSigningKey", ({ params, payload }) =>
        saveMailgunWebhookSigningKey(
          params.providerConnectionId,
          payload.httpSigningKey
        ).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("createPostmarkBroadcastStream", ({ params, payload }) =>
        createPostmarkBroadcastStream({
          id: payload.id,
          name: payload.name,
          serverToken: payload.credentials.serverToken,
        }).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: POSTMARK_STREAM_CREATE_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("postmarkNotificationsUrl", ({ params }) =>
        postmarkNotificationsUrl(params.providerConnectionId).pipe(
          Effect.map((url) => new PostmarkNotificationsUrl({ url })),
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("configurePostmarkWebhooks", ({ params }) =>
        configurePostmarkWebhooks(params.providerConnectionId).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: POSTMARK_WEBHOOK_SETUP_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("savePostmarkWebhookSecret", ({ params, payload }) =>
        savePostmarkWebhookSecret(
          params.providerConnectionId,
          payload.webhookSecret
        ).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("sendGridNotificationsUrl", ({ params }) =>
        sendGridNotificationsUrl(params.providerConnectionId).pipe(
          Effect.map((url) => new SendGridNotificationsUrl({ url })),
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("configureSendGridWebhooks", ({ params }) =>
        configureSendGridWebhooks(params.providerConnectionId).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: SENDGRID_WEBHOOK_SETUP_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("saveSendGridPublicKey", ({ params, payload }) =>
        saveSendGridWebhookPublicKey(
          params.providerConnectionId,
          payload.webhookPublicKey
        ).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("lettermintNotificationsUrl", ({ params }) =>
        lettermintNotificationsUrl(params.providerConnectionId).pipe(
          Effect.map((url) => new LettermintNotificationsUrl({ url })),
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("saveLettermintWebhookSecret", ({ params, payload }) =>
        saveLettermintWebhookSecret(
          params.providerConnectionId,
          payload.webhookSecret
        ).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("removeLettermintWebhookSecret", ({ params }) =>
        removeLettermintWebhookSecret(params.providerConnectionId).pipe(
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

          if (payload.provider === "mailgun") {
            return inspectProviderConnection({
              credentials: payload.credentials,
              mailgun: payload.mailgun,
              provider: "mailgun",
            });
          }

          if (payload.provider === "postmark") {
            return inspectProviderConnection({
              credentials: payload.credentials,
              provider: "postmark",
            });
          }

          if (payload.provider === "sendgrid") {
            return inspectProviderConnection({
              credentials: payload.credentials,
              provider: "sendgrid",
            });
          }

          if (payload.provider === "lettermint") {
            return inspectProviderConnection({
              credentials: payload.credentials,
              provider: "lettermint",
            });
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
      .handle("saveSmtpBounceMailbox", ({ params, payload }) =>
        saveSmtpBounceMailbox(params.providerConnectionId, payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("removeSmtpBounceMailbox", ({ params }) =>
        removeSmtpBounceMailbox(params.providerConnectionId).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("verifySmtpBounceMailbox", ({ params, payload }) =>
        verifySmtpBounceMailbox(params.providerConnectionId, payload).pipe(
          Effect.tap(({ rateLimit }) => attachRateLimitHeaders(rateLimit)),
          Effect.map(({ inspection }) => inspection),
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("pollSmtpBounceMailbox", ({ params }) =>
        triggerSmtpBounceMailboxPoll(params.providerConnectionId).pipe(
          Effect.tap(({ rateLimit }) => attachRateLimitHeaders(rateLimit)),
          Effect.map(({ result }) => result),
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: SMTP_BOUNCE_MAILBOX_POLL_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("smtpNotificationsUrl", ({ params }) =>
        smtpNotificationsUrl(params.providerConnectionId).pipe(
          Effect.map((url) => new SmtpNotificationsUrl({ url })),
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("saveSmtpWebhookSecret", ({ params, payload }) =>
        saveSmtpWebhookSigningSecret(
          params.providerConnectionId,
          payload.signingSecret
        ).pipe(asWritableMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("removeSmtpWebhookSecret", ({ params }) =>
        removeSmtpWebhookSigningSecret(params.providerConnectionId).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
);
