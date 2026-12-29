import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  completeAiWriting,
  connectAddressVerificationIntegration,
  disconnectAddressVerificationIntegration,
  getAddressVerificationIntegration,
  getAiWritingIntegration,
  removeAiWritingIntegration,
  saveAiWritingIntegration,
  testAiWritingIntegration,
  updateAddressVerificationIntegration,
} from "@repo/core";
import {
  AI_WRITING_COMPLETE_LIMIT,
  AI_WRITING_TEST_LIMIT,
  INTEGRATION_VERIFY_LIMIT,
} from "@repo/domain";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * Customer-owned third-party Integrations for an Organization (session-only;
 * members read status/settings and invoke AI writing completions when enabled;
 * admins and owners manage credentials and policies).
 */
export const IntegrationsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "integrations",
  (handlers) =>
    handlers
      .handle("getAddressVerification", ({ params }) =>
        getAddressVerificationIntegration.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("connectAddressVerification", ({ params, payload }) =>
        connectAddressVerificationIntegration(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: INTEGRATION_VERIFY_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updateAddressVerification", ({ params, payload }) =>
        updateAddressVerificationIntegration(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: INTEGRATION_VERIFY_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("disconnectAddressVerification", ({ params }) =>
        disconnectAddressVerificationIntegration.pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("getAiWriting", ({ params }) =>
        getAiWritingIntegration.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("saveAiWriting", ({ params, payload }) =>
        saveAiWritingIntegration(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: AI_WRITING_TEST_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("testAiWriting", ({ params, payload }) =>
        testAiWritingIntegration(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: AI_WRITING_TEST_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("removeAiWriting", ({ params }) =>
        removeAiWritingIntegration.pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("completeAiWriting", ({ params, payload }) =>
        completeAiWriting(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: AI_WRITING_COMPLETE_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
);
