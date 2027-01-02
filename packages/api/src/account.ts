import { MailquiltApi } from "@repo/contract";
import {
  confirmAccountStepUp,
  getAccountStepUpStatus,
  getMyOnboardingEmailPreferences,
  getMyUiLocale,
  STEP_UP_USER_LIMIT,
  updateMyOnboardingEmailPreferences,
  updateMyUiLocale,
} from "@repo/core";
import type { RateLimitInfo } from "@repo/core";
import { verifyPassword } from "better-auth/crypto";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * Signed-in account endpoints for confirming sensitive actions in place,
 * managing personal dashboard interface language, and configuring hosted
 * onboarding email preferences.
 */
export const AccountHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "account",
  (handlers) =>
    handlers
      .handle("stepUpStatus", () => getAccountStepUpStatus.pipe(signedIn))
      .handle("confirmStepUp", ({ payload }) =>
        Effect.suspend(() => {
          let limitedInfo: RateLimitInfo | undefined;

          return confirmAccountStepUp({
            onRateLimited: (info) =>
              Effect.sync(() => {
                limitedInfo = info;
              }),
            password: payload.password,
            verifyPassword: (args) =>
              Effect.promise(() => verifyPassword(args)),
          }).pipe(
            Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
              attachRateLimitHeaders(
                limitedInfo ?? {
                  limit: STEP_UP_USER_LIMIT.max,
                  remaining: 0,
                  resetSeconds: retryAfterSeconds,
                  retryAfterSeconds,
                }
              )
            ),
            signedIn
          );
        })
      )
      .handle("getOnboardingEmailPreferences", () =>
        getMyOnboardingEmailPreferences.pipe(signedIn)
      )
      .handle("updateOnboardingEmailPreferences", ({ payload }) =>
        updateMyOnboardingEmailPreferences(payload.enabled).pipe(signedIn)
      )
      .handle("getUiLocale", () => getMyUiLocale.pipe(signedIn))
      .handle("updateUiLocale", ({ payload }) =>
        updateMyUiLocale(payload.uiLocale).pipe(signedIn)
      )
);
