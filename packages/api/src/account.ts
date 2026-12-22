import { MailquiltApi } from "@repo/contract";
import {
  confirmAccountStepUp,
  getAccountStepUpStatus,
  STEP_UP_USER_LIMIT,
} from "@repo/core";
import { verifyPassword } from "better-auth/crypto";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * Signed-in account endpoints for confirming sensitive actions in place
 * without leaving the current page.
 */
export const AccountHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "account",
  (handlers) =>
    handlers
      .handle("stepUpStatus", () => getAccountStepUpStatus.pipe(signedIn))
      .handle("confirmStepUp", ({ payload }) =>
        confirmAccountStepUp({
          password: payload.password,
          verifyPassword: (args) => Effect.promise(() => verifyPassword(args)),
        }).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: STEP_UP_USER_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          signedIn
        )
      )
);
