import type { OrganizationId, UserId } from "@repo/domain";
import {
  InvalidPassword,
  PasswordNotSet,
  SignInRequired,
  StepUpConfirmed,
  StepUpStatus,
  TwoFactorSignInRequired,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option, Redacted } from "effect";

import { consumeRateLimit } from "../security/rate-limiter.ts";
import type { RateLimitInfo } from "../security/rate-limiter.ts";
import { CurrentUser } from "./current-user.ts";
import type { PrefetchedOrganizationAccess } from "./current-user.ts";

/** Per-user limit for password step-up confirmation attempts. */
export const STEP_UP_USER_LIMIT = {
  max: 10,
  window: Duration.minutes(15),
} as const;

export const STEP_UP_IP_LIMIT = {
  max: 20,
  window: Duration.minutes(15),
} as const;

/** An active Better Auth session row joined with its owning user and optional Organization access. */
export interface ActiveAccountSession {
  readonly sessionId: string;
  readonly token: string;
  readonly expiresAt: DateTime.Utc;
  readonly createdAt: DateTime.Utc;
  readonly ipAddress: string | null;
  readonly userId: UserId;
  readonly email: string;
  readonly instanceAdmin: boolean;
  readonly twoFactorEnabled?: boolean | undefined;
  readonly organizationAccess?: PrefetchedOrganizationAccess | undefined;
}

/** Port: reads linked auth methods, active sessions, and refreshes a session's `created_at` after step-up confirmation. */
export class AccountSessions extends Context.Service<
  AccountSessions,
  {
    readonly findActiveByToken?: (
      token: string
    ) => Effect.Effect<Option.Option<ActiveAccountSession>>;
    readonly findActiveByTokenForOrganization?: (
      token: string,
      organizationId: OrganizationId,
      options?: { readonly checkBillingReadOnly?: boolean | undefined }
    ) => Effect.Effect<Option.Option<ActiveAccountSession>>;
    readonly getStepUpAuthMethods: (userId: UserId) => Effect.Effect<{
      readonly hasPassword: boolean;
      readonly socialProviders: readonly ("google" | "github")[];
      readonly twoFactorEnabled: boolean;
    }>;
    readonly findCredentialPasswordHash: (
      userId: UserId
    ) => Effect.Effect<Option.Option<string>>;
    readonly refreshSessionCreatedAt: (input: {
      readonly now: DateTime.Utc;
      readonly sessionId: string;
      readonly userId: UserId;
    }) => Effect.Effect<boolean>;
  }
>()("@repo/core/AccountSessions") {}

/** Returns which re-authentication methods the signed-in person can use for step-up confirmation. */
export const getAccountStepUpStatus = Effect.gen(
  function* readAccountStepUpStatus() {
    const user = yield* CurrentUser;
    const accountSessions = yield* AccountSessions;
    const methods = yield* accountSessions.getStepUpAuthMethods(user.id);

    return new StepUpStatus({
      hasPassword: methods.hasPassword,
      socialProviders: [...methods.socialProviders],
      twoFactorEnabled: methods.twoFactorEnabled,
    });
  }
);

/**
 * Verifies the signed-in person's current password and refreshes the active
 * session's `created_at` timestamp so recent-sign-in-gated actions can proceed.
 */
export const confirmAccountStepUp = (input: {
  readonly onRateLimited?:
    | ((info: RateLimitInfo) => Effect.Effect<void>)
    | undefined;
  readonly password: Redacted.Redacted<string>;
  readonly verifyPassword: (args: {
    readonly hash: string;
    readonly password: string;
  }) => Effect.Effect<boolean>;
}) =>
  Effect.gen(function* confirmStepUp() {
    const user = yield* CurrentUser;

    if (user.sessionId === undefined) {
      return yield* new SignInRequired();
    }

    const { onRateLimited } = input;

    const reportRateLimited =
      onRateLimited === undefined
        ? undefined
        : (info: RateLimitInfo) =>
            info.retryAfterSeconds === undefined
              ? Effect.void
              : onRateLimited(info);

    yield* consumeRateLimit(
      `step-up:user:${user.id}`,
      STEP_UP_USER_LIMIT,
      reportRateLimited
    );

    if (Option.isSome(user.ipAddress)) {
      yield* consumeRateLimit(
        `step-up:ip:${user.ipAddress.value}`,
        STEP_UP_IP_LIMIT,
        reportRateLimited
      );
    }

    const accountSessions = yield* AccountSessions;
    const methods = yield* accountSessions.getStepUpAuthMethods(user.id);

    if (methods.twoFactorEnabled) {
      return yield* new TwoFactorSignInRequired();
    }

    const passwordHash = yield* accountSessions.findCredentialPasswordHash(
      user.id
    );

    if (Option.isNone(passwordHash)) {
      return yield* new PasswordNotSet();
    }

    const matches = yield* input.verifyPassword({
      hash: passwordHash.value,
      password: Redacted.value(input.password),
    });

    if (!matches) {
      return yield* new InvalidPassword();
    }

    const now = yield* DateTime.now;

    const refreshed = yield* accountSessions.refreshSessionCreatedAt({
      now,
      sessionId: user.sessionId,
      userId: user.id,
    });

    if (!refreshed) {
      return yield* new SignInRequired();
    }

    return new StepUpConfirmed({ signedInAt: now });
  });
