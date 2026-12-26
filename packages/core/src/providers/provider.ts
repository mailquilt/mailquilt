import type {
  LettermintConnection,
  LettermintCredentials,
  LettermintTarget,
  MailgunConnection,
  MailgunCredentials,
  MailgunTarget,
  PostmarkConnection,
  PostmarkCredentials,
  PostmarkTarget,
  SendFailed,
  SendGridConnection,
  SendGridCredentials,
  SesConnection,
  SesCredentials,
  SmtpConnection,
  SmtpCredentials,
  SmtpServer,
  StoredLettermintCredentials,
  StoredMailgunCredentials,
  StoredPostmarkCredentials,
  StoredSendGridCredentials,
  StoredSesCredentials,
} from "@repo/domain";
import {
  Cause,
  Clock,
  Duration,
  Effect,
  Exit,
  Option,
  Predicate,
} from "effect";

import { recordEmailSendMetrics } from "../observability/metrics.ts";
import { LettermintProvider } from "./lettermint/lettermint-provider.ts";
import { MailgunProvider } from "./mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "./postmark/postmark-provider.ts";
import type { BatchSendItemResult, OutgoingEmail } from "./provider-port.ts";
import type { SendBounced, SendDeferred } from "./send-errors.ts";
import { SendGridProvider } from "./sendgrid/sendgrid-provider.ts";
import { SesProvider } from "./ses/ses-provider.ts";
import type { SesAccountInput } from "./ses/ses-provider.ts";
import { SmtpProvider } from "./smtp/smtp-provider.ts";

/**
 * A Provider Connection with its credentials opened, for sending only.
 * `provider` repeats the connection's, so checking it tells which
 * credentials these are.
 */
export type ProviderConnectionWithCredentials =
  | {
      readonly provider: "smtp";
      readonly connection: SmtpConnection;
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly connection: SesConnection;
      readonly credentials: typeof StoredSesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly connection: MailgunConnection;
      readonly credentials: typeof StoredMailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly connection: PostmarkConnection;
      readonly credentials: typeof StoredPostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly connection: SendGridConnection;
      readonly credentials: typeof StoredSendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly connection: LettermintConnection;
      readonly credentials: typeof StoredLettermintCredentials.Type;
    };

/**
 * Minimal provider target and opened credentials for sending without an org
 * `ProviderConnection` row (used by `SystemMailer` via `sendThrough`).
 */
export type ProviderSendTarget =
  | {
      readonly provider: "smtp";
      readonly smtp: typeof SmtpServer.Type;
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly ses: SesAccountInput;
      readonly credentials: typeof SesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly mailgun: typeof MailgunTarget.Type;
      readonly credentials: typeof MailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly postmark: typeof PostmarkTarget.Type;
      readonly credentials: typeof PostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly credentials: typeof SendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly lettermint: typeof LettermintTarget.Type;
      readonly credentials: typeof LettermintCredentials.Type;
    };

const dispatchSendThrough = (
  opened: ProviderConnectionWithCredentials | ProviderSendTarget,
  email: OutgoingEmail
) =>
  Effect.gen(function* dispatchProviderSend() {
    if (opened.provider === "ses") {
      const ses = yield* SesProvider;

      return yield* ses.send(
        {
          account: "connection" in opened ? opened.connection.ses : opened.ses,
          credentials: opened.credentials,
        },
        email
      );
    }

    if (opened.provider === "mailgun") {
      const mailgun = yield* MailgunProvider;

      return yield* mailgun.send(
        {
          account:
            "connection" in opened ? opened.connection.mailgun : opened.mailgun,
          credentials: opened.credentials,
        },
        email
      );
    }

    if (opened.provider === "postmark") {
      const postmark = yield* PostmarkProvider;

      return yield* postmark.send(
        {
          account:
            "connection" in opened
              ? opened.connection.postmark
              : opened.postmark,
          credentials: opened.credentials,
        },
        email
      );
    }

    if (opened.provider === "sendgrid") {
      const sendgrid = yield* SendGridProvider;

      return yield* sendgrid.send({ credentials: opened.credentials }, email);
    }

    if (opened.provider === "lettermint") {
      const lettermint = yield* LettermintProvider;

      return yield* lettermint.send(
        {
          account:
            "connection" in opened
              ? opened.connection.lettermint
              : opened.lettermint,
          credentials: opened.credentials,
        },
        email
      );
    }

    const smtp = yield* SmtpProvider;

    return yield* smtp.send(
      {
        credentials: opened.credentials,
        server: "connection" in opened ? opened.connection.smtp : opened.smtp,
      },
      email
    );
  });

const classifyTypedSendError = (
  error: SendFailed | SendDeferred | SendBounced
) => {
  if (error._tag === "SendDeferred") {
    return "deferred" as const;
  }

  if (error._tag === "SendBounced") {
    return "bounced" as const;
  }

  return "failed" as const;
};

const classifySendOutcome = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) {
    return "sent" as const;
  }

  if (Cause.hasInterruptsOnly(exit.cause)) {
    return null;
  }

  const error = Cause.squash(exit.cause);

  if (Predicate.isTagged(error, "SendDeferred")) {
    return "deferred" as const;
  }

  if (Predicate.isTagged(error, "SendBounced")) {
    return "bounced" as const;
  }

  return "failed" as const;
};

const NANOS_PER_MS = 1_000_000;

/**
 * Sends one email through a Provider Connection or minimal send target, with
 * the adapter for its Provider. This is the one place that picks an adapter
 * for sending, so a new Provider adds its case here and the use cases that
 * send (including System Mailer) don't duplicate dispatch (ADR 0015).
 */
export const sendThrough = (
  opened: ProviderConnectionWithCredentials | ProviderSendTarget,
  email: OutgoingEmail
) =>
  Effect.gen(function* sendThroughConnection() {
    const clock = yield* Clock.Clock;
    const startedAt = yield* clock.monotonicTimeNanos;
    const exit = yield* Effect.exit(dispatchSendThrough(opened, email));
    const endedAt = yield* clock.monotonicTimeNanos;
    const durationMs = Math.max(0, Number(endedAt - startedAt) / NANOS_PER_MS);
    const outcome = classifySendOutcome(exit);

    if (outcome !== null) {
      yield* recordEmailSendMetrics({
        durationMs,
        outcome,
        provider: opened.provider,
      });
    }

    return yield* exit;
  });

/** Returns whether `opened`'s active provider adapter supports native batch sending. */
export const supportsBatchSend = (
  opened: ProviderConnectionWithCredentials | ProviderSendTarget
) =>
  Effect.gen(function* checkBatchSendSupport() {
    if (opened.provider === "postmark") {
      const postmark = yield* PostmarkProvider;

      return postmark.sendBatch !== undefined;
    }

    if (opened.provider === "lettermint") {
      const lettermint = yield* LettermintProvider;

      return lettermint.sendBatch !== undefined;
    }

    return false;
  });

/**
 * Sends a batch of independent emails through a Provider adapter's native
 * batch endpoint (currently Postmark `POST /email/batch`), recording exact
 * per-email `mailquilt_email_sends_total` and `mailquilt_provider_send_duration_ms`
 * metrics. Falls back to `sendThrough` when the provider has no native batch API.
 */
export const sendBatchThrough = (
  opened: ProviderConnectionWithCredentials | ProviderSendTarget,
  emails: readonly OutgoingEmail[]
) =>
  Effect.gen(function* sendBatchThroughConnection() {
    if (emails.length === 0) {
      return [] satisfies readonly BatchSendItemResult<SendBounced>[];
    }

    if (opened.provider === "postmark") {
      const postmark = yield* PostmarkProvider;

      if (postmark.sendBatch !== undefined) {
        const clock = yield* Clock.Clock;
        const startedAt = yield* clock.monotonicTimeNanos;

        const exit = yield* Effect.exit(
          postmark.sendBatch(
            {
              account:
                "connection" in opened
                  ? opened.connection.postmark
                  : opened.postmark,
              credentials: opened.credentials,
            },
            emails
          )
        );

        const endedAt = yield* clock.monotonicTimeNanos;

        const durationMs = Math.max(
          0,
          Number(endedAt - startedAt) / NANOS_PER_MS
        );

        const perEmailDurationMs = durationMs / emails.length;

        if (Exit.isSuccess(exit)) {
          for (const item of exit.value) {
            yield* recordEmailSendMetrics({
              durationMs: perEmailDurationMs,
              outcome:
                item._tag === "sent"
                  ? "sent"
                  : classifyTypedSendError(item.error),
              provider: opened.provider,
            });
          }

          return exit.value satisfies readonly BatchSendItemResult<SendBounced>[];
        }

        const batchOutcome = classifySendOutcome(exit);

        if (batchOutcome !== null) {
          for (const _email of emails) {
            yield* recordEmailSendMetrics({
              durationMs: perEmailDurationMs,
              outcome: batchOutcome,
              provider: opened.provider,
            });
          }
        }

        return yield* exit;
      }
    }

    if (opened.provider === "lettermint") {
      const lettermint = yield* LettermintProvider;

      if (lettermint.sendBatch !== undefined) {
        const clock = yield* Clock.Clock;
        const startedAt = yield* clock.monotonicTimeNanos;

        const exit = yield* Effect.exit(
          lettermint.sendBatch(
            {
              account:
                "connection" in opened
                  ? opened.connection.lettermint
                  : opened.lettermint,
              credentials: opened.credentials,
            },
            emails
          )
        );

        const endedAt = yield* clock.monotonicTimeNanos;

        const durationMs = Math.max(
          0,
          Number(endedAt - startedAt) / NANOS_PER_MS
        );

        const perEmailDurationMs = durationMs / emails.length;

        if (Exit.isSuccess(exit)) {
          for (const item of exit.value) {
            yield* recordEmailSendMetrics({
              durationMs: perEmailDurationMs,
              outcome:
                item._tag === "sent"
                  ? "sent"
                  : classifyTypedSendError(item.error),
              provider: opened.provider,
            });
          }

          return exit.value satisfies readonly BatchSendItemResult<SendBounced>[];
        }

        const batchOutcome = classifySendOutcome(exit);

        if (batchOutcome !== null) {
          for (const _email of emails) {
            yield* recordEmailSendMetrics({
              durationMs: perEmailDurationMs,
              outcome: batchOutcome,
              provider: opened.provider,
            });
          }
        }

        return yield* exit;
      }
    }

    const fallbackResults: BatchSendItemResult<SendBounced>[] = [];

    for (const email of emails) {
      const result = yield* sendThrough(opened, email).pipe(
        Effect.match({
          onFailure: (error) =>
            ({
              _tag: "failed",
              error,
            }) satisfies BatchSendItemResult<SendBounced>,
          onSuccess: (sent) =>
            ({
              _tag: "sent",
              sent,
            }) satisfies BatchSendItemResult<SendBounced>,
        })
      );

      fallbackResults.push(result);
    }

    return fallbackResults satisfies readonly BatchSendItemResult<SendBounced>[];
  });

const SECONDS_PER_MINUTE = 60;

/**
 * Minimum send-slot sleep duration before a delivery worker reloads a
 * Provider Connection's credentials from Postgres. Short slot sleeps reuse
 * the already-opened credentials while longer sleeps pick up rotations or
 * deletions promptly.
 */
export const CREDENTIAL_RELOAD_WAIT_THRESHOLD = Duration.seconds(5);

// WARNING: SES gives every account at least 1 email a second, its sandbox's limit, so when the account's limit can't be read this rate never goes over it.
const LOWEST_SES_RATE_PER_SECOND = 1;

/**
 * The most emails a minute that go through a Provider Connection: its own
 * sending rate when it has one; for SES without one, the account's sending
 * limit (cached by the SES adapter for 10 minutes per credential set), or 1 a
 * second when it can't be read; `None` for SMTP without one.
 */
export const sendingRateOf = (opened: ProviderConnectionWithCredentials) =>
  Effect.gen(function* sendingRateOfConnection() {
    const own = Option.fromNullishOr(opened.connection.emailsPerMinute);

    if (Option.isSome(own) || opened.provider !== "ses") {
      return own;
    }

    const ses = yield* SesProvider;

    const perSecond = yield* ses.maxSendRate({
      account: opened.connection.ses,
      credentials: opened.credentials,
    });

    return Option.some(
      Option.getOrElse(perSecond, () => LOWEST_SES_RATE_PER_SECOND) *
        SECONDS_PER_MINUTE
    );
  });
