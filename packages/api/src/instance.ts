import { MailquiltApi } from "@repo/contract";
import {
  asInstanceAdmin,
  Captcha,
  checkForUpdate,
  DeploymentMode,
  getInstanceSettings,
  instanceStatus,
  listAllOrganizations,
  PasswordBreachChecker,
  setUpInstance,
  suspendOrganization,
  unsuspendOrganization,
  updateSignUp,
  updateSystemMailer,
} from "@repo/core";
import {
  InstanceStatus,
  normalizeSender,
  PASSWORD_COMPROMISED,
  SetupClosed,
} from "@repo/domain";
import { hashPassword } from "better-auth/crypto";
import { Effect, Option, Redacted } from "effect";
import { HttpServerResponse } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { AuthConfig } from "./auth/config.ts";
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

          const turnstileSiteKey =
            hosted && captcha.challenge.kind === "turnstile"
              ? captcha.challenge.siteKey
              : null;

          return new InstanceStatus({
            ...base,
            hosted,
            socialProviders: {
              github: Option.isSome(authConfig.socialProviders.github),
              google: Option.isSome(authConfig.socialProviders.google),
            },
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
            return HttpServerResponse.jsonUnsafe(
              {
                code: PASSWORD_COMPROMISED,
                message:
                  "This password has appeared in a data breach. Please choose a different password.",
              },
              { status: 400 }
            );
          }

          const passwordHash = yield* Effect.promise(() =>
            hashPassword(password)
          );

          yield* setUpInstance({
            email: payload.email.toLowerCase(),
            name: payload.name,
            passwordHash,
          });
        })
      )
      .handle("settings", () =>
        getInstanceSettings.pipe(asInstanceAdmin, signedIn)
      )
      .handle("updateSignUp", ({ payload }) =>
        updateSignUp(payload.signUp).pipe(asInstanceAdmin, signedIn)
      )
      .handle("updateSystemMailer", ({ payload }) =>
        updateSystemMailer({
          credentials:
            payload.credentials === undefined
              ? "keep"
              : Option.fromNullishOr(payload.credentials),
          from: normalizeSender(payload.from),
          smtp: payload.smtp,
        }).pipe(asInstanceAdmin, signedIn)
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
);
