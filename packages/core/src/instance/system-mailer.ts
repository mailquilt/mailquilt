import {
  billingHighVolumeVerificationEmailContent,
  billingPaymentFailedEmailContent,
  billingReadOnlyReminderEmailContent,
  billingUsageAlertEmailContent,
  campaignAutoPausedEmailContent,
  emailVerificationContent,
  invitationEmailContent,
  magicLinkEmailContent,
  organizationSoftQuotaAlertEmailContent,
  organizationTransferCancelledEmailContent,
  organizationTransferCompletedEmailContent,
  organizationTransferRequestEmailContent,
  passwordResetEmailContent,
  securityAlertEmailContent,
  SendFailed,
  sesHealthAlertEmailContent,
  sesTenantDisabledEmailContent,
  systemMailerTestEmailContent,
  TEST_EMAIL_LIMIT,
  TestEmailSent,
} from "@repo/domain";
import type {
  AutoPauseReason,
  BillingStatus,
  CampaignId,
  Plan,
  PlanVolumeLimitScope,
  ReadOnlyReminderDay,
  Role,
  SesEnforcementStatus,
  SesTenantStatusOrigin,
  UsageAlertThreshold,
} from "@repo/domain";
import type { DateTime } from "effect";
import {
  DateTime as DateTimeMod,
  Cause,
  Context,
  Duration,
  Effect,
  FiberSet,
  Layer,
  Option,
} from "effect";

import { scrubLogText } from "../observability/log-scrub.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { sendThrough } from "../providers/provider.ts";
import type { ProviderSendTarget } from "../providers/provider.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { InstanceAdmin } from "./instance-admin.ts";
import { PublicUrl } from "./instance-config.ts";
import { Instance } from "./instance.ts";
import { SystemMailerConfig } from "./system-mailer-config.ts";
import type { SystemMailerTarget } from "./system-mailer-config.ts";

/** One of Mailquilt's own account emails, in plain text with an optional HTML part and headers. */
export interface SystemEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Port: sends Mailquilt's own account emails, such as email verification.
 * Never an Organization's email (ADR 0002).
 */
export class SystemMailer extends Context.Service<
  SystemMailer,
  { readonly send: (email: SystemEmail) => Effect.Effect<void> }
>()("@repo/core/SystemMailer") {}

const toSendTarget = (target: SystemMailerTarget) => {
  if (target.provider === "ses") {
    return {
      credentials: target.credentials,
      provider: "ses" as const,
      ses: {
        authMode: "access-key" as const,
        configurationSetName: null,
        region: target.ses.region,
        roleArn: null,
      },
    } satisfies ProviderSendTarget;
  }

  if (target.provider === "mailgun") {
    return {
      credentials: target.credentials,
      mailgun: target.mailgun,
      provider: "mailgun" as const,
    } satisfies ProviderSendTarget;
  }

  if (target.provider === "postmark") {
    return {
      credentials: target.credentials,
      postmark: target.postmark,
      provider: "postmark" as const,
    } satisfies ProviderSendTarget;
  }

  if (target.provider === "sendgrid") {
    return {
      credentials: target.credentials,
      provider: "sendgrid" as const,
    } satisfies ProviderSendTarget;
  }

  if (target.provider === "lettermint") {
    return {
      credentials: target.credentials,
      lettermint: target.lettermint,
      provider: "lettermint" as const,
    } satisfies ProviderSendTarget;
  }

  return {
    credentials: target.credentials,
    provider: "smtp" as const,
    smtp: target.smtp,
  } satisfies ProviderSendTarget;
};

/**
 * The System Mailer: sends through the provider set by environment
 * variables (SMTP, Amazon SES, Mailgun, Postmark, SendGrid, or Lettermint), or else the
 * one saved in the instance settings. With neither, when the saved one can't
 * be read, or when the provider refuses, the email isn't sent and a warning
 * is logged; sending never fails. Warnings never log the address, subject
 * (which may carry an Organization name), or provider reply.
 */
export const SystemMailerLive = Layer.effect(
  SystemMailer,
  Effect.gen(function* systemMailer() {
    const fromEnvironment = yield* SystemMailerConfig;
    const instance = yield* Instance;
    const smtp = yield* SmtpProvider;
    const ses = yield* SesProvider;
    const mailgun = yield* MailgunProvider;
    const postmark = yield* PostmarkProvider;
    const sendgrid = yield* SendGridProvider;
    const lettermint = yield* LettermintProvider;

    const sendWith = (target: SystemMailerTarget, email: SystemEmail) =>
      sendThrough(toSendTarget(target), {
        ...email,
        from: target.from,
        stream: "transactional",
      }).pipe(
        Effect.provideService(SmtpProvider, smtp),
        Effect.provideService(SesProvider, ses),
        Effect.provideService(MailgunProvider, mailgun),
        Effect.provideService(PostmarkProvider, postmark),
        Effect.provideService(SendGridProvider, sendgrid),
        Effect.provideService(LettermintProvider, lettermint)
      );

    return {
      send: (email) =>
        Effect.gen(function* sendSystemEmail() {
          const mailer = yield* (
            Option.isSome(fromEnvironment)
              ? Effect.succeed(fromEnvironment)
              : instance.systemMailerWithCredentials
          ).pipe(
            catchNonInterruptCause((cause) =>
              Effect.logWarning(
                "System Mailer settings couldn't be read; an account email was not sent",
                { cause: scrubLogText(Cause.pretty(cause)) }
              ).pipe(Effect.as(undefined))
            )
          );

          if (mailer === undefined) {
            return;
          }

          if (Option.isNone(mailer)) {
            return yield* Effect.logWarning(
              "System Mailer is not configured; an account email was not sent"
            );
          }

          yield* sendWith(mailer.value, email).pipe(
            catchNonInterruptCause((cause) => {
              const failure = Cause.findErrorOption(cause);

              if (Option.isSome(failure)) {
                const error = failure.value;

                return Effect.logWarning(
                  "System Mailer couldn't send an account email",
                  {
                    reason:
                      error._tag === "SendFailed"
                        ? error.reason
                        : error.failed.reason,
                  }
                );
              }

              return Effect.logWarning(
                "System Mailer couldn't send an account email",
                { cause: scrubLogText(Cause.pretty(cause)) }
              );
            })
          );
        }),
    };
  })
);

/** How long shutdown waits for in-flight account emails before interrupting them. */
export const SYSTEM_MAILER_DRAIN_TIMEOUT = Duration.seconds(10);

/**
 * Makes a System Mailer's `send` answer at once and send afterwards.
 * Otherwise sign-up answers more slowly for a new address, which is sent a
 * link, than for one that already has an account, which isn't, and the
 * delay reveals who has an account. Relies on the long-lived Node server
 * process outliving the request.
 *
 * Tracks in-flight sends in a scoped `FiberSet` and drains them up to
 * `SYSTEM_MAILER_DRAIN_TIMEOUT` when the layer's scope closes, so graceful
 * shutdown delivers pending account emails before the database and SMTP
 * layers close.
 */
export const SystemMailerAfterResponding = Layer.effect(
  SystemMailer,
  Effect.gen(function* systemMailerAfterResponding() {
    const mailer = yield* SystemMailer;
    const fibers = yield* FiberSet.make();

    yield* Effect.addFinalizer(() =>
      FiberSet.awaitEmpty(fibers).pipe(
        Effect.timeoutOption(SYSTEM_MAILER_DRAIN_TIMEOUT),
        Effect.flatMap((drained) =>
          Option.isSome(drained)
            ? Effect.void
            : Effect.logWarning(
                "Timed out waiting for in-flight System Mailer emails to finish during shutdown"
              )
        )
      )
    );

    return {
      send: (email) =>
        FiberSet.run(fibers, mailer.send(email)).pipe(Effect.asVoid),
    };
  })
);

const resolveAppOrigin = Effect.serviceOption(PublicUrl).pipe(
  Effect.map((publicUrl) =>
    Option.isSome(publicUrl) ? publicUrl.value.origin : null
  )
);

/** Sends the link that verifies a new account's email address. */
export const sendEmailVerification = (to: string, url: string) =>
  Effect.gen(function* sendVerificationLink() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;
    const rendered = emailVerificationContent({ appOrigin, url });

    yield* mailer.send({ ...rendered, to });
  });

/** Sends an invitation to join an Organization through the System Mailer. */
export const sendInvitationEmail = (input: {
  readonly to: string;
  readonly organizationName: string;
  readonly role: Role;
  readonly url: string;
}) =>
  Effect.gen(function* sendInvitationLink() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const rendered = invitationEmailContent({
      appOrigin,
      organizationName: input.organizationName,
      role: input.role,
      url: input.url,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/** Sends an Organization ownership transfer request link to the receiving Billing Account owner. */
export const sendOrganizationTransferRequestEmail = (input: {
  readonly initiatorEmail: string;
  readonly initiatorName: string | null;
  readonly initiatorStaysAsAdmin: boolean;
  readonly organizationName: string;
  readonly to: string;
  readonly url: string;
}) =>
  Effect.gen(function* sendTransferRequest() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const rendered = organizationTransferRequestEmailContent({
      appOrigin,
      initiatorEmail: input.initiatorEmail,
      initiatorName: input.initiatorName,
      initiatorStaysAsAdmin: input.initiatorStaysAsAdmin,
      organizationName: input.organizationName,
      url: input.url,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/** Notifies the receiving Billing Account owner that a pending ownership transfer was cancelled. */
export const sendOrganizationTransferCancelledEmail = (input: {
  readonly cancelledByEmail: string;
  readonly organizationName: string;
  readonly to: string;
}) =>
  Effect.gen(function* sendTransferCancelled() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const rendered = organizationTransferCancelledEmailContent({
      appOrigin,
      cancelledByEmail: input.cancelledByEmail,
      organizationName: input.organizationName,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/** Confirms a completed Organization ownership transfer to either the originating or receiving owner. */
export const sendOrganizationTransferCompletedEmail = (input: {
  readonly initiatorEmail: string;
  readonly initiatorStaysAsAdmin: boolean;
  readonly organizationName: string;
  readonly recipientRole: "initiator" | "target";
  readonly targetOwnerEmail: string;
  readonly to: string;
}) =>
  Effect.gen(function* sendTransferCompleted() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const rendered = organizationTransferCompletedEmailContent({
      appOrigin,
      initiatorEmail: input.initiatorEmail,
      initiatorStaysAsAdmin: input.initiatorStaysAsAdmin,
      organizationName: input.organizationName,
      recipientRole: input.recipientRole,
      targetOwnerEmail: input.targetOwnerEmail,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/** Sends a one-time magic link to sign in through the System Mailer. */
export const sendMagicLinkEmail = (to: string, url: string) =>
  Effect.gen(function* sendMagicLink() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;
    const rendered = magicLinkEmailContent({ appOrigin, url });

    yield* mailer.send({ ...rendered, to });
  });

/** Sends a password reset link through the System Mailer. */
export const sendPasswordResetEmail = (to: string, url: string) =>
  Effect.gen(function* sendPasswordReset() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;
    const rendered = passwordResetEmailContent({ appOrigin, url });

    yield* mailer.send({ ...rendered, to });
  });

/**
 * Sends a security alert email to an Organization owner through the System
 * Mailer. Never includes secrets, passwords, tokens, or credentials.
 */
export const sendSecurityAlertEmail = (input: {
  readonly to: string;
  readonly organizationName: string;
  readonly action: string;
  readonly detail: string;
  readonly actorEmail: string | null;
}) =>
  Effect.gen(function* sendSecurityAlert() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const rendered = securityAlertEmailContent({
      action: input.action,
      actorEmail: input.actorEmail,
      appOrigin,
      detail: input.detail,
      organizationName: input.organizationName,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/**
 * Sends an automatic Campaign pause alert email to an Organization owner
 * through the System Mailer. Never includes Contact addresses or credentials.
 */
export const sendCampaignAutoPausedEmail = (input: {
  readonly campaignId: CampaignId;
  readonly campaignSubject: string;
  readonly detail: string;
  readonly organizationName: string;
  readonly reason: AutoPauseReason;
  readonly remaining: number;
  readonly to: string;
}) =>
  Effect.gen(function* sendCampaignAutoPaused() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const campaignUrl =
      appOrigin === null ? null : `${appOrigin}/campaigns/${input.campaignId}`;

    const rendered = campaignAutoPausedEmailContent({
      appOrigin,
      campaignSubject: input.campaignSubject,
      campaignUrl,
      detail: input.detail,
      organizationName: input.organizationName,
      reason: input.reason,
      remaining: input.remaining,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/**
 * Sends an Amazon SES account health degradation alert (`PROBATION`,
 * `SHUTDOWN`, or `SendingEnabled: false`) to an Organization owner via the
 * System Mailer.
 */
export const sendSesHealthAlertEmail = (input: {
  readonly connectionName: string;
  readonly enforcementStatus: SesEnforcementStatus | null;
  readonly organizationName: string;
  readonly region: string;
  readonly sendingEnabled: boolean | null;
  readonly to: string;
}) =>
  Effect.gen(function* sendSesHealthAlert() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const providersUrl = appOrigin === null ? null : `${appOrigin}/providers`;

    const rendered = sesHealthAlertEmailContent({
      appOrigin,
      connectionName: input.connectionName,
      enforcementStatus: input.enforcementStatus,
      organizationName: input.organizationName,
      providersUrl,
      region: input.region,
      sendingEnabled: input.sendingEnabled,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/**
 * Sends an Amazon SES tenant disabled alert to an Organization owner via the
 * System Mailer when a configured tenant's `SendingStatusAggregate` becomes
 * `DISABLED`.
 */
export const sendSesTenantDisabledEmail = (input: {
  readonly cause: string | null;
  readonly connectionName: string;
  readonly organizationName: string;
  readonly origin: SesTenantStatusOrigin | null;
  readonly region: string;
  readonly tenantName: string;
  readonly to: string;
}) =>
  Effect.gen(function* sendSesTenantDisabled() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const providersUrl = appOrigin === null ? null : `${appOrigin}/providers`;

    const rendered = sesTenantDisabledEmailContent({
      appOrigin,
      cause: input.cause,
      connectionName: input.connectionName,
      organizationName: input.organizationName,
      origin: input.origin,
      providersUrl,
      region: input.region,
      tenantName: input.tenantName,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/**
 * Sends the 7-day payment-failure grace alert email to a Billing Account's
 * owner via the System Mailer.
 */
export const sendBillingPaymentFailedEmail = (input: {
  readonly graceEndsAt: DateTime.Utc;
  readonly to: string;
}) =>
  Effect.gen(function* sendPaymentFailedAlert() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const rendered = billingPaymentFailedEmailContent({
      appOrigin,
      billingUrl: appOrigin === null ? null : `${appOrigin}/billing`,
      graceEndsIso: DateTimeMod.formatIso(input.graceEndsAt),
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/**
 * Sends a Day 1, Day 23, or Day 29 read-only export/deletion reminder email to
 * a Billing Account's owner via the System Mailer.
 */
export const sendBillingReadOnlyReminderEmail = (input: {
  readonly day: ReadOnlyReminderDay;
  readonly deleteAfter: DateTime.Utc;
  readonly to: string;
}) =>
  Effect.gen(function* sendReadOnlyReminder() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const rendered = billingReadOnlyReminderEmailContent({
      appOrigin,
      billingUrl: appOrigin === null ? null : `${appOrigin}/billing`,
      day: input.day,
      deleteAfterIso: DateTimeMod.formatIso(input.deleteAfter),
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/**
 * Sends a once-per-period 80% or 100% monthly send-volume alert email to a
 * hosted Billing Account's owner via the System Mailer with a 1-click link
 * to `/billing`.
 */
export const sendBillingUsageAlertEmail = (input: {
  readonly allowance: number;
  readonly organizationName: string | null;
  readonly plan: Plan;
  readonly scope: PlanVolumeLimitScope;
  readonly sentCount: number;
  readonly softBufferLimit: number;
  readonly status: BillingStatus;
  readonly threshold: UsageAlertThreshold;
  readonly to: string;
}) =>
  Effect.gen(function* sendUsageAlert() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const billingUrl = appOrigin === null ? null : `${appOrigin}/billing`;

    const rendered = billingUsageAlertEmailContent({
      allowance: input.allowance,
      appOrigin,
      billingUrl,
      organizationName: input.organizationName,
      plan: input.plan,
      scope: input.scope,
      sentCount: input.sentCount,
      softBufferLimit: input.softBufferLimit,
      status: input.status,
      threshold: input.threshold,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/**
 * Sends a once-per-period per-Organization monthly soft send quota alert email
 * to the hosted Billing Account owner via the System Mailer with a link to
 * `/billing`.
 */
export const sendOrganizationSoftQuotaAlertEmail = (input: {
  readonly hardSendQuota: number | null;
  readonly organizationName: string;
  readonly sentCount: number;
  readonly softSendQuota: number;
  readonly to: string;
}) =>
  Effect.gen(function* sendOrgSoftQuotaAlert() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const billingUrl = appOrigin === null ? null : `${appOrigin}/billing`;

    const rendered = organizationSoftQuotaAlertEmailContent({
      appOrigin,
      billingUrl,
      hardSendQuota: input.hardSendQuota,
      organizationName: input.organizationName,
      sentCount: input.sentCount,
      softSendQuota: input.softSendQuota,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

/**
 * Sends a >10M/month high-volume verification decision email (`approved`,
 * `declined`, or `revoked`) to a hosted Billing Account's owner via the
 * System Mailer with a link to `/billing`.
 */
export const sendBillingHighVolumeVerificationEmail = (input: {
  readonly outcome: "approved" | "declined" | "revoked";
  readonly to: string;
}) =>
  Effect.gen(function* sendHighVolumeVerificationDecision() {
    const mailer = yield* SystemMailer;
    const appOrigin = yield* resolveAppOrigin;

    const billingUrl = appOrigin === null ? null : `${appOrigin}/billing`;

    const rendered = billingHighVolumeVerificationEmailContent({
      appOrigin,
      billingUrl,
      outcome: input.outcome,
    });

    yield* mailer.send({ ...rendered, to: input.to });
  });

const SYSTEM_MAILER_TEST_EMAIL_RULE = {
  max: TEST_EMAIL_LIMIT.max,
  window: Duration.minutes(TEST_EMAIL_LIMIT.minutes),
};

const systemMailerDetailOf = (target: SystemMailerTarget) => {
  if (target.provider === "ses") {
    return `Amazon SES, ${target.ses.region}`;
  }

  if (target.provider === "mailgun") {
    return `Mailgun (${target.mailgun.region.toUpperCase()}, ${target.mailgun.domain})`;
  }

  if (target.provider === "postmark") {
    return `Postmark (${target.postmark.messageStream})`;
  }

  if (target.provider === "sendgrid") {
    return "SendGrid";
  }

  if (target.provider === "lettermint") {
    return `Lettermint EU (${target.lettermint.transactionalRoute})`;
  }

  return `${target.smtp.host}:${target.smtp.port}`;
};

/**
 * Sends a test email to `to` through the active System Mailer (environment
 * variables take precedence over saved settings). Rate-limited using the
 * shared per-user `TEST_EMAIL_LIMIT` quota.
 */
export const sendSystemMailerTestEmail = (to: string) =>
  Effect.gen(function* sendAccountEmailTest() {
    const admin = yield* InstanceAdmin;

    yield* consumeRateLimit(
      `test-email:user:${admin.id}`,
      SYSTEM_MAILER_TEST_EMAIL_RULE
    );

    const fromEnvironment = yield* SystemMailerConfig;
    const instance = yield* Instance;

    const mailer = yield* Option.isSome(fromEnvironment)
      ? Effect.succeed(fromEnvironment)
      : instance.systemMailerWithCredentials.pipe(
          catchNonInterruptCause(() =>
            Effect.fail(
              new SendFailed({
                detail:
                  "The account-email provider's credentials couldn't be read. Re-enter them and try again.",
                reason: "failed",
              })
            )
          )
        );

    if (Option.isNone(mailer)) {
      return yield* new SendFailed({
        detail:
          "Account emails aren't configured yet. Save a provider or set SYSTEM_MAILER_* environment variables first.",
        reason: "unavailable",
      });
    }

    const appOrigin = yield* resolveAppOrigin;

    const rendered = systemMailerTestEmailContent({
      appOrigin,
      providerDetail: systemMailerDetailOf(mailer.value),
    });

    const sent = yield* sendThrough(toSendTarget(mailer.value), {
      from: mailer.value.from,
      html: rendered.html,
      stream: "transactional",
      subject: rendered.subject,
      text: rendered.text,
      to,
    }).pipe(
      Effect.catchTags({
        SendBounced: ({ failed }) => Effect.fail(failed),
        SendDeferred: ({ failed }) => Effect.fail(failed),
      })
    );

    return new TestEmailSent({ messageId: sent.messageId });
  });
