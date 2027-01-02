import { MailquiltApi } from "@repo/contract";
import {
  asInstanceAdmin,
  Captcha,
  checkForUpdate,
  DeploymentMode,
  DomainConnectConfig,
  getInstanceSettings,
  instanceStatus,
  listAllBillingAccounts,
  listAllOrganizations,
  PasswordBreachChecker,
  PublicPagesUrl,
  sendSystemMailerTestEmail,
  setBillingAccountBeta,
  setBillingAccountHighVolumeVerification,
  setUpInstance,
  suspendOrganization,
  TrackingDomainConfig,
  unsuspendOrganization,
  updateSignUp,
  updateSystemMailer,
  updateTelemetry,
} from "@repo/core";
import {
  InstanceStatus,
  normalizeLettermintTarget,
  normalizeSender,
  PasswordCompromised,
  SetupClosed,
  TEST_EMAIL_LIMIT,
} from "@repo/domain";
import { hashPassword } from "better-auth/crypto";
import { Effect, Option, Redacted } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { AuthConfig } from "./auth/config.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * The install: its public status, first-run setup, and the settings only
 * the instance admin can see or change. Setup checks it is still open
 * before hashing the password, so a closed one costs no work to ask.
 */
export const InstanceHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "instance",
  (handlers) =>
    handlers
      .handle("status", () =>
        Effect.gen(function* statusWithCapabilities() {
          const base = yield* instanceStatus;
          const authConfig = yield* AuthConfig;
          const captcha = yield* Captcha;
          const { hosted } = yield* DeploymentMode;
          const domainConnectConfig = yield* DomainConnectConfig;
          const publicPagesUrl = yield* PublicPagesUrl;
          const trackingDomainConfig = yield* TrackingDomainConfig;

          const authCaptchaProvider = hosted ? captcha.authProvider : "none";

          const hcaptchaSiteKey =
            hosted && captcha.authProvider === "hcaptcha"
              ? captcha.siteKeys.hcaptcha
              : null;

          const turnstileSiteKey =
            hosted && captcha.authProvider === "turnstile"
              ? captcha.siteKeys.turnstile
              : null;

          return new InstanceStatus({
            ...base,
            authCaptchaProvider,
            domainConnectEnabled: Option.isSome(domainConnectConfig.signing),
            hcaptchaSiteKey,
            hosted,
            publicPagesOrigin:
              hosted || publicPagesUrl.separateDomain
                ? publicPagesUrl.origin
                : null,
            socialProviders: {
              github: Option.isSome(authConfig.socialProviders.github),
              google: Option.isSome(authConfig.socialProviders.google),
            },
            trackingCnameTarget: trackingDomainConfig.cnameTarget,
            turnstileSiteKey,
          });
        })
      )
      .handle("setUp", ({ payload }) =>
        Effect.gen(function* setUp() {
          if ((yield* instanceStatus).setUp) {
            return yield* new SetupClosed();
          }

          const breachChecker = yield* PasswordBreachChecker;
          const password = Redacted.value(payload.password);

          if (yield* breachChecker.isCompromised(password)) {
            return yield* new PasswordCompromised();
          }

          const passwordHash = yield* Effect.promise(() =>
            hashPassword(password)
          );

          yield* setUpInstance({
            email: payload.email.toLowerCase(),
            name: payload.name,
            passwordHash,
            telemetryEnabled: payload.telemetryEnabled,
          });
        })
      )
      .handle("settings", () =>
        getInstanceSettings.pipe(asInstanceAdmin, signedIn)
      )
      .handle("updateSignUp", ({ payload }) =>
        updateSignUp(payload.signUp).pipe(asInstanceAdmin, signedIn)
      )
      .handle("updateSystemMailer", ({ payload }) => {
        const from = normalizeSender(payload.from);

        if (payload.provider === "ses") {
          return updateSystemMailer({
            credentials: payload.credentials ?? "keep",
            from,
            provider: "ses",
            ses: payload.ses,
          }).pipe(asInstanceAdmin, signedIn);
        }

        if (payload.provider === "mailgun") {
          return updateSystemMailer({
            credentials: payload.credentials ?? "keep",
            from,
            mailgun: payload.mailgun,
            provider: "mailgun",
          }).pipe(asInstanceAdmin, signedIn);
        }

        if (payload.provider === "postmark") {
          return updateSystemMailer({
            credentials: payload.credentials ?? "keep",
            from,
            postmark: payload.postmark,
            provider: "postmark",
          }).pipe(asInstanceAdmin, signedIn);
        }

        if (payload.provider === "sendgrid") {
          return updateSystemMailer({
            credentials: payload.credentials ?? "keep",
            from,
            provider: "sendgrid",
          }).pipe(asInstanceAdmin, signedIn);
        }

        if (payload.provider === "lettermint") {
          return updateSystemMailer({
            credentials: payload.credentials ?? "keep",
            from,
            lettermint: normalizeLettermintTarget(payload.lettermint),
            provider: "lettermint",
          }).pipe(asInstanceAdmin, signedIn);
        }

        return updateSystemMailer({
          credentials:
            payload.credentials === undefined
              ? "keep"
              : Option.fromNullishOr(payload.credentials),
          from,
          provider: "smtp",
          smtp: payload.smtp,
        }).pipe(asInstanceAdmin, signedIn);
      })
      .handle("sendSystemMailerTestEmail", ({ payload }) =>
        sendSystemMailerTestEmail(payload.to).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: TEST_EMAIL_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asInstanceAdmin,
          signedIn
        )
      )
      .handle("updateTelemetry", ({ payload }) =>
        updateTelemetry(payload.enabled).pipe(asInstanceAdmin, signedIn)
      )
      .handle("update", () => checkForUpdate.pipe(asInstanceAdmin, signedIn))
      .handle("listOrganizations", () =>
        listAllOrganizations.pipe(asInstanceAdmin, signedIn)
      )
      .handle("suspendOrganization", ({ params, payload }) =>
        suspendOrganization(params.organizationId, payload.reason).pipe(
          asInstanceAdmin,
          signedIn
        )
      )
      .handle("unsuspendOrganization", ({ params }) =>
        unsuspendOrganization(params.organizationId).pipe(
          asInstanceAdmin,
          signedIn
        )
      )
      .handle("listBillingAccounts", ({ query }) =>
        listAllBillingAccounts(query).pipe(asInstanceAdmin, signedIn)
      )
      .handle("setBillingAccountBeta", ({ params, payload }) =>
        setBillingAccountBeta(params.billingAccountId, payload).pipe(
          asInstanceAdmin,
          signedIn
        )
      )
      .handle(
        "setBillingAccountHighVolumeVerification",
        ({ params, payload }) =>
          setBillingAccountHighVolumeVerification(
            params.billingAccountId,
            payload.verified
          ).pipe(asInstanceAdmin, signedIn)
      )
);
