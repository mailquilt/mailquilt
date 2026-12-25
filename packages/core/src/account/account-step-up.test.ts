import { assert, describe, it } from "@effect/vitest";
import { UserIdSchema } from "@repo/domain";
import { DateTime, Duration, Effect, Layer, Option, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { RateLimiter } from "../security/rate-limiter.ts";
import type { RateLimitRule } from "../security/rate-limiter.ts";
import {
  AccountSessions,
  confirmAccountStepUp,
  getAccountStepUpStatus,
  STEP_UP_USER_LIMIT,
} from "./account-step-up.ts";
import { CurrentUser } from "./current-user.ts";

const USER_ID = UserIdSchema.make("usr_step_up_test");
const NOW = DateTime.makeUnsafe("2026-12-22T08:00:00.000Z");
const STALE = DateTime.makeUnsafe("2026-12-22T07:30:00.000Z");

const makeLimiterLayer = () => {
  const counts = new Map<string, number>();

  return Layer.succeed(RateLimiter, {
    consume: (key: string, rule: RateLimitRule) =>
      Effect.sync(() => {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);

        if (next <= rule.max) {
          return {
            allowed: true as const,
            limit: rule.max,
            remaining: rule.max - next,
            resetSeconds: Math.ceil(Duration.toSeconds(rule.window)),
          };
        }

        return {
          allowed: false as const,
          limit: rule.max,
          remaining: 0 as const,
          resetSeconds: Math.ceil(Duration.toSeconds(rule.window)),
          retryAfter: rule.window,
        };
      }),
  });
};

const userLayer = (
  overrides: {
    readonly ipAddress?: Option.Option<string>;
    readonly sessionId?: string | undefined;
  } = {}
) =>
  Layer.succeed(CurrentUser, {
    email: "owner@acme.example",
    id: USER_ID,
    ipAddress: overrides.ipAddress ?? Option.some("203.0.113.5"),
    sessionId:
      "sessionId" in overrides ? overrides.sessionId : "sess_step_up_1",
    signedInAt: STALE,
  });

describe("account step-up re-authentication", () => {
  it.effect(
    "returns available authentication methods for the signed-in user",
    () =>
      Effect.gen(function* checkStatus() {
        const status = yield* getAccountStepUpStatus;

        assert.isTrue(status.hasPassword);
        assert.deepStrictEqual(status.socialProviders, ["github", "google"]);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            userLayer(),
            Layer.succeed(AccountSessions, {
              findCredentialPasswordHash: () => Effect.succeed(Option.none()),
              getStepUpAuthMethods: () =>
                Effect.succeed({
                  hasPassword: true,
                  socialProviders: ["github", "google"],
                  twoFactorEnabled: false,
                }),
              refreshSessionCreatedAt: () => Effect.succeed(true),
            })
          )
        )
      )
  );

  it.effect("refreshes signedInAt when the current password matches", () =>
    Effect.gen(function* confirmValid() {
      yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

      const refreshed: {
        now: DateTime.Utc;
        sessionId: string;
        userId: string;
      }[] = [];

      const confirmed = yield* confirmAccountStepUp({
        password: Redacted.make(" correct horse "),
        verifyPassword: ({ hash, password }) =>
          Effect.succeed(
            hash === "stored-hash" && password === " correct horse "
          ),
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            userLayer(),
            makeLimiterLayer(),
            Layer.succeed(AccountSessions, {
              findCredentialPasswordHash: () =>
                Effect.succeed(Option.some("stored-hash")),
              getStepUpAuthMethods: () =>
                Effect.succeed({
                  hasPassword: true,
                  socialProviders: [],
                  twoFactorEnabled: false,
                }),
              refreshSessionCreatedAt: (input) => {
                refreshed.push(input);

                return Effect.succeed(true);
              },
            })
          )
        )
      );

      assert.strictEqual(
        DateTime.formatIso(confirmed.signedInAt),
        DateTime.formatIso(NOW)
      );
      assert.deepStrictEqual(refreshed, [
        { now: NOW, sessionId: "sess_step_up_1", userId: USER_ID },
      ]);
    })
  );

  it.effect(
    "fails with InvalidPassword without refreshing when password is wrong",
    () =>
      Effect.gen(function* rejectWrong() {
        let calledRefresh = false;

        const error = yield* confirmAccountStepUp({
          password: Redacted.make("wrong-password"),
          verifyPassword: () => Effect.succeed(false),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              userLayer(),
              makeLimiterLayer(),
              Layer.succeed(AccountSessions, {
                findCredentialPasswordHash: () =>
                  Effect.succeed(Option.some("stored-hash")),
                getStepUpAuthMethods: () =>
                  Effect.succeed({
                    hasPassword: true,
                    socialProviders: [],
                    twoFactorEnabled: false,
                  }),
                refreshSessionCreatedAt: () => {
                  calledRefresh = true;

                  return Effect.succeed(true);
                },
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(error._tag, "InvalidPassword");
        assert.isFalse(calledRefresh);
      })
  );

  it.effect(
    "fails with PasswordNotSet when the account has no password hash",
    () =>
      Effect.gen(function* rejectPasswordless() {
        const error = yield* confirmAccountStepUp({
          password: Redacted.make("anything"),
          verifyPassword: () => Effect.succeed(true),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              userLayer(),
              makeLimiterLayer(),
              Layer.succeed(AccountSessions, {
                findCredentialPasswordHash: () => Effect.succeed(Option.none()),
                getStepUpAuthMethods: () =>
                  Effect.succeed({
                    hasPassword: false,
                    socialProviders: ["google"],
                    twoFactorEnabled: false,
                  }),
                refreshSessionCreatedAt: () => Effect.succeed(true),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(error._tag, "PasswordNotSet");
      })
  );

  it.effect(
    "fails with SignInRequired when sessionId is missing or session was revoked",
    () =>
      Effect.gen(function* rejectMissingOrRevoked() {
        const missingSession = yield* confirmAccountStepUp({
          password: Redacted.make("valid"),
          verifyPassword: () => Effect.succeed(true),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              userLayer({ sessionId: undefined }),
              makeLimiterLayer(),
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

        assert.strictEqual(missingSession._tag, "SignInRequired");

        const revokedSession = yield* confirmAccountStepUp({
          password: Redacted.make("valid"),
          verifyPassword: () => Effect.succeed(true),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              userLayer(),
              makeLimiterLayer(),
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

  it.effect("enforces the per-user rate limit across repeated attempts", () =>
    Effect.gen(function* enforceRateLimit() {
      const sharedLimiter = makeLimiterLayer();

      const sessions = Layer.succeed(AccountSessions, {
        findCredentialPasswordHash: () =>
          Effect.succeed(Option.some("stored-hash")),
        getStepUpAuthMethods: () =>
          Effect.succeed({
            hasPassword: true,
            socialProviders: [],
            twoFactorEnabled: false,
          }),
        refreshSessionCreatedAt: () => Effect.succeed(true),
      });

      const env = Layer.mergeAll(userLayer(), sharedLimiter, sessions);

      for (let i = 0; i < STEP_UP_USER_LIMIT.max; i += 1) {
        const failure = yield* confirmAccountStepUp({
          password: Redacted.make("wrong"),
          verifyPassword: () => Effect.succeed(false),
        }).pipe(Effect.provide(env), Effect.flip);

        assert.strictEqual(failure._tag, "InvalidPassword");
      }

      const limited = yield* confirmAccountStepUp({
        password: Redacted.make("wrong"),
        verifyPassword: () => Effect.succeed(false),
      }).pipe(Effect.provide(env), Effect.flip);

      assert.strictEqual(limited._tag, "RateLimited");
    })
  );

  it.effect(
    "refuses password-only step-up with TwoFactorSignInRequired without refreshing or checking the password when 2FA is enabled",
    () =>
      Effect.gen(function* rejectPasswordOnlyForTwoFactor() {
        let calledVerify = false;
        let calledRefresh = false;

        const env = Layer.mergeAll(
          userLayer(),
          makeLimiterLayer(),
          Layer.succeed(AccountSessions, {
            findCredentialPasswordHash: () =>
              Effect.succeed(Option.some("stored-hash")),
            getStepUpAuthMethods: () =>
              Effect.succeed({
                hasPassword: true,
                socialProviders: [],
                twoFactorEnabled: true,
              }),
            refreshSessionCreatedAt: () => {
              calledRefresh = true;

              return Effect.succeed(true);
            },
          })
        );

        const status = yield* getAccountStepUpStatus.pipe(Effect.provide(env));
        assert.isTrue(status.twoFactorEnabled);

        const error = yield* confirmAccountStepUp({
          password: Redacted.make("correct-password"),
          verifyPassword: () => {
            calledVerify = true;

            return Effect.succeed(true);
          },
        }).pipe(Effect.provide(env), Effect.flip);

        assert.strictEqual(error._tag, "TwoFactorSignInRequired");
        assert.isFalse(calledVerify);
        assert.isFalse(calledRefresh);
      })
  );
});
