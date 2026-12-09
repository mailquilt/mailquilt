import {
  INVITATION_LIFETIME_DAYS,
  invitationEmailSubject,
  MAGIC_LINK_EMAIL_SUBJECT,
  PASSWORD_RESET_EMAIL_SUBJECT,
  securityAlertEmailSubject,
  VERIFICATION_EMAIL_SUBJECT,
} from "@repo/domain";
import type { Role } from "@repo/domain";
import {
  Cause,
  Context,
  Duration,
  Effect,
  FiberSet,
  Layer,
  Option,
} from "effect";

import { catchNonInterruptCause } from "./catch-non-interrupt.ts";
import { CloudflareEmailProvider } from "./cloudflare-email-provider.ts";
import { Instance } from "./instance.ts";
import { scrubLogText } from "./log-scrub.ts";
import { SesProvider } from "./ses-provider.ts";
import { SmtpProvider } from "./smtp-provider.ts";
import { SystemMailerConfig } from "./system-mailer-config.ts";
import type { SystemMailerTarget } from "./system-mailer-config.ts";

/** One of Mailquilt's own account emails, in plain text. */
export interface SystemEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

/**
 * Port: sends Mailquilt's own account emails, such as email verification.
 * Never an Organization's email (ADR 0002).
 */
export class SystemMailer extends Context.Service<
  SystemMailer,
  { readonly send: (email: SystemEmail) => Effect.Effect<void> }
>()("@repo/core/SystemMailer") {}

/**
 * The System Mailer: sends through the provider set by environment
 * variables (SMTP, Amazon SES, or Cloudflare Email), or else the one saved
 * in the instance settings. With neither, when the saved one can't be read,
 * or when the provider refuses, the email isn't sent and a warning is
 * logged; sending never fails. Warnings never log the address, subject
 * (which may carry an Organization name), or provider reply.
 */
export const SystemMailerLive = Layer.effect(
  SystemMailer,
  Effect.gen(function* systemMailer() {
    const fromEnvironment = yield* SystemMailerConfig;
    const instance = yield* Instance;
    const smtp = yield* SmtpProvider;
    const ses = yield* SesProvider;
    const cloudflare = yield* CloudflareEmailProvider;

    const sendWith = (target: SystemMailerTarget, email: SystemEmail) => {
      const outgoing = { ...email, from: target.from };

      if (target.provider === "cloudflare") {
        return cloudflare.send(
          { account: target.cloudflare, credentials: target.credentials },
          outgoing
        );
      }

      if (target.provider === "ses") {
        return ses.send(
          {
            account: {
              authMode: "access-key",
              configurationSetName: null,
              region: target.ses.region,
              roleArn: null,
            },
            credentials: target.credentials,
          },
          outgoing
        );
      }

      return smtp.send(
        { credentials: target.credentials, server: target.smtp },
        outgoing
      );
    };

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
                      error._tag === "SendDeferred"
                        ? error.failed.reason
                        : error.reason,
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

/** Sends the link that verifies a new account's email address. */
export const sendEmailVerification = (to: string, url: string) =>
  Effect.gen(function* sendVerificationLink() {
    const mailer = yield* SystemMailer;
    yield* mailer.send({
      subject: VERIFICATION_EMAIL_SUBJECT,
      text: [
        "Open this link to verify your email address and finish signing up for Mailquilt:",
        "",
        url,
        "",
        "If you didn't sign up, you can ignore this email.",
      ].join("\n"),
      to,
    });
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
    yield* mailer.send({
      subject: invitationEmailSubject(input.organizationName),
      text: [
        `You've been invited to join ${input.organizationName} on Mailquilt as a ${input.role}.`,
        "",
        "Open this link to accept the invitation:",
        "",
        input.url,
        "",
        `This invitation expires in ${INVITATION_LIFETIME_DAYS} days. If you weren't expecting it, you can ignore this email.`,
      ].join("\n"),
      to: input.to,
    });
  });

/** Sends a one-time magic link to sign in through the System Mailer. */
export const sendMagicLinkEmail = (to: string, url: string) =>
  Effect.gen(function* sendMagicLink() {
    const mailer = yield* SystemMailer;
    yield* mailer.send({
      subject: MAGIC_LINK_EMAIL_SUBJECT,
      text: [
        "Open this link to sign in to Mailquilt:",
        "",
        url,
        "",
        "This link can be used once. If you didn't ask for it, you can ignore this email.",
      ].join("\n"),
      to,
    });
  });

/** Sends a password reset link through the System Mailer. */
export const sendPasswordResetEmail = (to: string, url: string) =>
  Effect.gen(function* sendPasswordReset() {
    const mailer = yield* SystemMailer;
    yield* mailer.send({
      subject: PASSWORD_RESET_EMAIL_SUBJECT,
      text: [
        "Open this link to reset your Mailquilt password:",
        "",
        url,
        "",
        "If you didn't ask to reset your password, you can ignore this email.",
      ].join("\n"),
      to,
    });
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

    const lines = [
      `A security-sensitive action was performed in ${input.organizationName} on Mailquilt:`,
      "",
      `Action: ${input.action}`,
      `Details: ${input.detail}`,
      ...(input.actorEmail === null
        ? []
        : [`Performed by: ${input.actorEmail}`]),
      "",
      "If you didn't expect this change, review your Organization's security event log and active sessions immediately.",
    ];

    yield* mailer.send({
      subject: securityAlertEmailSubject(input.organizationName, input.action),
      text: lines.join("\n"),
      to: input.to,
    });
  });
