import {
  INVITATION_LIFETIME_DAYS,
  invitationEmailSubject,
  MAGIC_LINK_EMAIL_SUBJECT,
  PASSWORD_RESET_EMAIL_SUBJECT,
  securityAlertEmailSubject,
  VERIFICATION_EMAIL_SUBJECT,
} from "@repo/domain";
import type { Role } from "@repo/domain";
import { Cause, Context, Effect, Layer, Option } from "effect";

import { Instance } from "./instance.ts";
import { SmtpProvider } from "./smtp-provider.ts";
import { SystemMailerConfig } from "./system-mailer-config.ts";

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

const URL_CREDENTIALS_PATTERN =
  /(?<scheme>[a-z][a-z0-9+.-]*:\/\/)(?:[^/\s@]+)@/giu;

const BEARER_TOKEN_PATTERN = /\bBearer\s+\S+/giu;

const API_KEY_PATTERN = /\bmq_[A-Za-z0-9_-]+/gu;

const AWS_CREDENTIAL_PATTERN = /\bCredential=[^\s,/"]+/giu;

const EMAIL_ADDRESS_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;

const scrubLogText = (text: string) =>
  text
    .replaceAll(URL_CREDENTIALS_PATTERN, "$<scheme>[redacted]@")
    .replaceAll(BEARER_TOKEN_PATTERN, "Bearer [redacted]")
    .replaceAll(API_KEY_PATTERN, "[redacted]")
    .replaceAll(AWS_CREDENTIAL_PATTERN, "Credential=[redacted]")
    .replaceAll(EMAIL_ADDRESS_PATTERN, "[redacted-email]");

/**
 * The System Mailer: sends through the SMTP server set by environment
 * variables, or else the one saved in the instance settings. With neither,
 * when the saved one can't be read, or when the server refuses, the email
 * isn't sent and a warning is logged; sending never fails. Warnings never
 * log the address, subject (which may carry an Organization name), or server
 * reply.
 */
export const SystemMailerLive = Layer.effect(
  SystemMailer,
  Effect.gen(function* systemMailer() {
    const fromEnvironment = yield* SystemMailerConfig;
    const instance = yield* Instance;
    const smtp = yield* SmtpProvider;

    return {
      send: (email) =>
        Effect.gen(function* sendSystemEmail() {
          const mailer = yield* (
            Option.isSome(fromEnvironment)
              ? Effect.succeed(fromEnvironment)
              : instance.systemMailerWithCredentials
          ).pipe(
            Effect.catchCause((cause) =>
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

          yield* smtp
            .send(
              {
                credentials: mailer.value.credentials,
                server: mailer.value.smtp,
              },
              { ...email, from: mailer.value.from }
            )
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning(
                  "System Mailer couldn't send an account email",
                  {
                    reason:
                      error._tag === "SendDeferred"
                        ? error.failed.reason
                        : error.reason,
                  }
                )
              )
            );
        }),
    };
  })
);

/**
 * Makes a System Mailer's `send` answer at once and send afterwards.
 * Otherwise sign-up answers more slowly for a new address, which is sent a
 * link, than for one that already has an account, which isn't, and the
 * delay reveals who has an account. Only for a runtime whose process
 * outlives the request, such as Node; a Worker's connections close with its
 * response.
 */
export const SystemMailerAfterResponding = Layer.effect(
  SystemMailer,
  Effect.gen(function* systemMailerAfterResponding() {
    const mailer = yield* SystemMailer;

    return {
      send: (email) =>
        mailer.send(email).pipe(Effect.forkDetach, Effect.asVoid),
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
