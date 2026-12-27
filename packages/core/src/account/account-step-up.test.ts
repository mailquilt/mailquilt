import { assert, describe, it } from "@effect/vitest";
import { UserIdSchema } from "@repo/domain";
import { DateTime, Duration, Effect, Layer, Option, Redacted } from "effect";

import { RateLimiter } from "../security/rate-limiter.ts";
import type { RateLimitInfo } from "../security/rate-limiter.ts";
import {
  AccountSessions,
  confirmAccountStepUp,
  STEP_UP_IP_LIMIT,
} from "./account-step-up.ts";
import { CurrentUser } from "./current-user.ts";

const USER_ID = UserIdSchema.make("usr_step_up_test");
const STALE = DateTime.makeUnsafe("2026-12-22T07:30:00.000Z");

describe("account step-up re-authentication", () => {
  it.effect(
    "fails with SignInRequired when the session is revoked mid-flight before refreshSessionCreatedAt commits",
    () =>
      Effect.gen(function* rejectMidFlightRevokedSession() {
        const revokedSession = yield* confirmAccountStepUp({
          password: Redacted.make("valid"),
          verifyPassword: () => Effect.succeed(true),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentUser, {
                email: "owner@acme.example",
                id: USER_ID,
                ipAddress: Option.some("203.0.113.5"),
                sessionId: "sess_step_up_1",
                signedInAt: STALE,
              }),
              Layer.succeed(RateLimiter, {
                consume: (_key, rule) =>
                  Effect.succeed({
                    allowed: true as const,
                    limit: rule.max,
                    remaining: rule.max - 1,
                    resetSeconds: Math.ceil(Duration.toSeconds(rule.window)),
                  }),
              }),
              Layer.succeed(AccountSessions, {
                findCredentialPasswordHash: () =>
                  Effect.succeed(Option.some("stored-hash")),
                getStepUpAuthMethods: () =>
                  Effect.succeed({
                    hasPassword: true,
                    socialProviders: [],
                    twoFactorEnabled: false,
                  }),
                refreshSessionCreatedAt: () => Effect.succeed(false),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(revokedSession._tag, "SignInRequired");
      })
  );

  it.effect(
    "reports STEP_UP_IP_LIMIT when the IP rate-limit bucket trips before the user bucket",
    () =>
      Effect.gen(function* reportIpBucketLimit() {
        let reported: RateLimitInfo | undefined;

        const err = yield* confirmAccountStepUp({
          onRateLimited: (info) =>
            Effect.sync(() => {
              reported = info;
            }),
          password: Redacted.make("valid"),
          verifyPassword: () => Effect.succeed(true),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentUser, {
                email: "owner@acme.example",
                id: USER_ID,
                ipAddress: Option.some("203.0.113.5"),
                sessionId: "sess_step_up_1",
                signedInAt: STALE,
              }),
              Layer.succeed(RateLimiter, {
                consume: (key, rule) =>
                  Effect.succeed(
                    key.startsWith("step-up:ip:")
                      ? {
                          allowed: false as const,
                          limit: rule.max,
                          remaining: 0 as const,
                          resetSeconds: 60,
                          retryAfter: Duration.seconds(60),
                        }
                      : {
                          allowed: true as const,
                          limit: rule.max,
                          remaining: rule.max - 1,
                          resetSeconds: 60,
                        }
                  ),
              }),
              Layer.succeed(AccountSessions, {
                findCredentialPasswordHash: () =>
                  Effect.succeed(Option.some("stored-hash")),
                getStepUpAuthMethods: () =>
                  Effect.succeed({
                    hasPassword: true,
                    socialProviders: [],
                    twoFactorEnabled: false,
                  }),
                refreshSessionCreatedAt: () => Effect.succeed(true),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(err._tag, "RateLimited");
        assert.strictEqual(reported?.limit, STEP_UP_IP_LIMIT.max);
        assert.strictEqual(reported?.remaining, 0);
      })
  );
});
