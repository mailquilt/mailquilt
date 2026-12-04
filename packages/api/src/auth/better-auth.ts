import type {
  Instance,
  Invitations,
  RateLimitDecision,
  SystemMailer,
} from "@repo/core";
import {
  hasPendingInvitationForEmail,
  PasswordBreachChecker,
  RateLimiter,
  sendEmailVerification,
  sendMagicLinkEmail,
  sendPasswordResetEmail,
  setUpAndSignUp,
} from "@repo/core";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PASSWORD_COMPROMISED,
  SIGN_UP_CLOSED,
} from "@repo/domain";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";
import { magicLink } from "better-auth/plugins/magic-link";
import { twoFactor } from "better-auth/plugins/two-factor";
import { Duration, Effect, Option, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { AUTH_BASE_PATH, DISABLED_AUTH_PATHS } from "./allow-list.ts";
import { AuthConfig } from "./config.ts";
import { kyselyOnSqlClient } from "./kysely.ts";
import { logMessage } from "./log-message.ts";

/**
 * The only header Better Auth reads the client IP from. Our router sets it
 * on every request it forwards, replacing any value the client sent.
 */
export const CLIENT_IP_HEADER = "x-mailquilt-client-ip";

const SIGN_IN_PER_IP = { max: 5, window: 60 };

const PASSWORD_RESET_PER_IP = { max: 5, window: 60 };

const SIGN_IN_PER_ACCOUNT_ANY_IP = { max: 20, window: Duration.hours(1) };

const EMAIL_LINK_PER_ADDRESS = { max: 3, window: Duration.hours(1) };

const EmailBody = Schema.Struct({ email: Schema.String });
const SignUpPasswordBody = Schema.Struct({ password: Schema.String });
const ResetPasswordBody = Schema.Struct({ newPassword: Schema.String });

const TwoFactorUser = Schema.Struct({
  twoFactorEnabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
});

const TWO_FACTOR_COOKIE_MAX_AGE_SECONDS = 600;

const sha256Hex = (text: string) =>
  Effect.promise(() =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  ).pipe(
    Effect.map((digest) =>
      Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0")
      ).join("")
    )
  );

const consumeForEmail = (
  prefix: string,
  email: string,
  rule: { readonly max: number; readonly window: Duration.Duration }
) =>
  Effect.gen(function* consumeForEmailHash() {
    const rateLimiter = yield* RateLimiter;
    const account = yield* sha256Hex(email.trim().toLowerCase());

    return yield* rateLimiter.consume(`${prefix}:${account}`, rule);
  });

const retryAfterSeconds = (retryAfter: Duration.Duration) =>
  Math.ceil(Duration.toSeconds(retryAfter));

const assertRateLimitAllowed = (decision: RateLimitDecision) => {
  if (!decision.allowed) {
    throw new APIError(
      "TOO_MANY_REQUESTS",
      { message: "Too many requests. Please try again later." },
      { "X-Retry-After": String(retryAfterSeconds(decision.retryAfter)) }
    );
  }
};

const isWithinPasswordLength = (password: string) =>
  password.length >= MIN_PASSWORD_LENGTH &&
  password.length <= MAX_PASSWORD_LENGTH;

const LOG_SEVERITY = {
  debug: "Debug",
  error: "Error",
  info: "Info",
  warn: "Warn",
} as const;

const ErrorKind = Schema.Union([
  Schema.Struct({
    _tag: Schema.String,
    reason: Schema.optionalKey(Schema.Struct({ _tag: Schema.String })),
  }),
  Schema.instanceOf(Error),
]);

const decodeErrorKind = Schema.decodeUnknownOption(ErrorKind);

const kindName = (kind: typeof ErrorKind.Type) => {
  if (!("_tag" in kind)) {
    return kind.name;
  }

  return kind.reason === undefined
    ? kind._tag
    : `${kind._tag}: ${kind.reason._tag}`;
};

interface BetterAuthSocialProvider {
  readonly clientId: string;
  readonly clientSecret: string;
}

interface BetterAuthSocialProviders {
  github?: BetterAuthSocialProvider;
  google?: BetterAuthSocialProvider;
}

interface MailquiltAuth {
  readonly api: {
    readonly getSession: (input: {
      readonly headers: Headers;
      readonly query: { readonly disableRefresh: boolean };
    }) => Promise<{ readonly user: { readonly id: string } } | null>;
  };
  readonly handler: (request: Request) => Promise<Response>;
}

/**
 * Better Auth for one request, on that request's ports. Building it is cheap:
 * Better Auth builds its router for every request anyway.
 */
export const makeAuth: Effect.Effect<
  MailquiltAuth,
  never,
  | AuthConfig
  | Instance
  | Invitations
  | PasswordBreachChecker
  | RateLimiter
  | SqlClient.SqlClient
  | SystemMailer
> = Effect.gen(function* makeAuth() {
  const config = yield* AuthConfig;
  const sql = yield* SqlClient.SqlClient;
  const rateLimiter = yield* RateLimiter;
  const breachChecker = yield* PasswordBreachChecker;

  const context = yield* Effect.context<
    Instance | Invitations | PasswordBreachChecker | RateLimiter | SystemMailer
  >();

  const runPromise = Effect.runPromiseWith(context);
  const runFork = Effect.runForkWith(context);

  const userExistsByEmail = (email: string) =>
    sql<{ readonly exists: boolean }>`
      select exists(
        select 1 from users where lower(email) = lower(${email})
      ) as exists
    `.pipe(Effect.map(([row]) => row?.exists === true));

  const checkNewAccountAllowed = async (email: string | undefined) => {
    const status = await runPromise(setUpAndSignUp);

    if (!status.setUp) {
      throw new APIError("FORBIDDEN", {
        code: SIGN_UP_CLOSED,
        message:
          "This Mailquilt isn’t set up yet. Its first-run setup makes the first account.",
      });
    }

    if (status.signUp !== "open") {
      const invited =
        email === undefined
          ? false
          : await runPromise(hasPendingInvitationForEmail(email));

      if (!invited) {
        throw new APIError("FORBIDDEN", {
          code: SIGN_UP_CLOSED,
          message: "Sign-up is invite-only on this Mailquilt.",
        });
      }
    }
  };

  const checkPasswordNotCompromised = async (password: string) => {
    if (!isWithinPasswordLength(password)) {
      return;
    }

    const compromised = await runPromise(breachChecker.isCompromised(password));

    if (compromised) {
      throw new APIError("BAD_REQUEST", {
        code: PASSWORD_COMPROMISED,
        message:
          "This password has appeared in a data breach. Please choose a different password.",
      });
    }
  };

  const socialProviders: BetterAuthSocialProviders = {};

  if (Option.isSome(config.socialProviders.github)) {
    socialProviders.github = {
      clientId: config.socialProviders.github.value.clientId,
      clientSecret: Redacted.value(
        config.socialProviders.github.value.clientSecret
      ),
    };
  }

  if (Option.isSome(config.socialProviders.google)) {
    socialProviders.google = {
      clientId: config.socialProviders.google.value.clientId,
      clientSecret: Redacted.value(
        config.socialProviders.google.value.clientSecret
      ),
    };
  }

  return betterAuth({
    account: { modelName: "accounts" },
    advanced: {
      cookiePrefix: "mailquilt",
      database: { validateSchema: false },
      // WARNING: Better Auth turns both checks off by default when NODE_ENV is "test" or TEST is set, so they're pinned on for every run and every install.
      disableCSRFCheck: false,
      disableOriginCheck: false,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: true,
      },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      useSecureCookies: true,
    },
    appName: "Mailquilt",
    baseURL: config.appUrl,
    basePath: AUTH_BASE_PATH,
    database: {
      db: kyselyOnSqlClient(sql, runPromise),
      transaction: true,
      type: "postgres",
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            await checkNewAccountAllowed(user.email);

            return { data: user };
          },
        },
      },
    },
    disabledPaths: DISABLED_AUTH_PATHS,
    emailAndPassword: {
      enabled: true,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      requireEmailVerification: true,
      sendResetPassword: ({ url, user }) =>
        runPromise(sendPasswordResetEmail(user.email, url)),
    },
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/magic-link/verify") {
          return;
        }

        const sessionData = ctx.context.newSession;

        if (!sessionData) {
          return;
        }

        const twoFactorUser = Schema.decodeUnknownOption(TwoFactorUser)(
          sessionData.user
        );

        if (
          Option.isNone(twoFactorUser) ||
          twoFactorUser.value.twoFactorEnabled !== true
        ) {
          return;
        }

        deleteSessionCookie(ctx, true);
        await ctx.context.internalAdapter.deleteSession(
          sessionData.session.token
        );
        ctx.context.setNewSession(null);

        const maxAge = TWO_FACTOR_COOKIE_MAX_AGE_SECONDS;

        const twoFactorCookie = ctx.context.createAuthCookie("two_factor", {
          maxAge,
        });

        const identifier = `2fa-${generateRandomString(20)}`;
        const expiresAt = new Date(Date.now() + maxAge * 1000);

        await ctx.context.internalAdapter.createVerificationValue({
          expiresAt,
          identifier,
          value: sessionData.user.id,
        });
        await ctx.context.internalAdapter.createVerificationValue({
          expiresAt,
          identifier: `2fa-attempts-${identifier}`,
          value: "0",
        });
        await ctx.setSignedCookie(
          twoFactorCookie.name,
          identifier,
          ctx.context.secret,
          twoFactorCookie.attributes
        );

        const hasCallbackUrl =
          Schema.is(Schema.Struct({ callbackURL: Schema.String }))(ctx.query) &&
          ctx.query.callbackURL.length > 0;

        if (hasCallbackUrl) {
          throw ctx.redirect(`${config.appUrl}/sign-in?twoFactorRedirect=true`);
        }

        return ctx.json({
          twoFactorMethods: ["totp"],
          twoFactorRedirect: true,
        });
      }),
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          const email = Schema.decodeUnknownOption(EmailBody)(ctx.body);
          await checkNewAccountAllowed(
            Option.isSome(email) ? email.value.email : undefined
          );

          const password = Schema.decodeUnknownOption(SignUpPasswordBody)(
            ctx.body
          );

          if (Option.isSome(password)) {
            await checkPasswordNotCompromised(password.value.password);
          }

          return;
        }

        if (ctx.path === "/reset-password") {
          const reset = Schema.decodeUnknownOption(ResetPasswordBody)(ctx.body);

          if (Option.isSome(reset)) {
            await checkPasswordNotCompromised(reset.value.newPassword);
          }

          return;
        }

        const emailBody = Schema.decodeUnknownOption(EmailBody)(ctx.body);

        if (Option.isNone(emailBody)) {
          return;
        }

        if (ctx.path === "/sign-in/email") {
          const decision = await runPromise(
            consumeForEmail(
              "sign-in-account",
              emailBody.value.email,
              SIGN_IN_PER_ACCOUNT_ANY_IP
            )
          );

          assertRateLimitAllowed(decision);

          return;
        }

        if (ctx.path === "/sign-in/magic-link") {
          const decision = await runPromise(
            consumeForEmail(
              "magic-link-email",
              emailBody.value.email,
              EMAIL_LINK_PER_ADDRESS
            )
          );

          assertRateLimitAllowed(decision);

          return;
        }

        if (ctx.path === "/request-password-reset") {
          const decision = await runPromise(
            consumeForEmail(
              "password-reset-email",
              emailBody.value.email,
              EMAIL_LINK_PER_ADDRESS
            )
          );

          assertRateLimitAllowed(decision);
        }
      }),
    },
    emailVerification: {
      autoSignInAfterVerification: true,
      sendOnSignUp: true,
      sendVerificationEmail: ({ user, url }) =>
        runPromise(sendEmailVerification(user.email, url)),
    },
    // WARNING: Better Auth logs email addresses below error level, logs its errors whole, quoting rows the database refused, and quotes request values in its messages (#149). Our logs must never hold them.
    logger: {
      level: "error",
      log: (level, message, ...args) => {
        runFork(
          Effect.logWithLevel(LOG_SEVERITY[level])(logMessage(message), {
            errors: args.map((arg) =>
              decodeErrorKind(arg).pipe(Option.map(kindName), Option.getOrNull)
            ),
          })
        );
      },
    },
    plugins: [
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          const exists = await runPromise(userExistsByEmail(email));

          if (exists) {
            await runPromise(sendMagicLinkEmail(email, url));

            return;
          }

          const status = await runPromise(setUpAndSignUp);

          if (!status.setUp) {
            return;
          }

          if (
            status.signUp === "open" ||
            (await runPromise(hasPendingInvitationForEmail(email)))
          ) {
            await runPromise(sendMagicLinkEmail(email, url));
          }
        },
        storeToken: "hashed",
      }),
      twoFactor({
        accountLockout: {
          durationSeconds: 900,
          enabled: true,
          maxFailedAttempts: 10,
        },
        backupCodeOptions: { storeBackupCodes: "encrypted" },
        issuer: "Mailquilt",
        schema: { twoFactor: { modelName: "two_factors" } },
        skipVerificationOnEnable: false,
      }),
    ],
    rateLimit: {
      customRules: {
        "/request-password-reset": PASSWORD_RESET_PER_IP,
        "/sign-in/email": SIGN_IN_PER_IP,
      },
      customStorage: {
        consume: (key, rule) =>
          runPromise(
            rateLimiter.consume(key, {
              max: rule.max,
              window: Duration.seconds(rule.window),
            })
          ).then((decision) =>
            decision.allowed
              ? { allowed: true, retryAfter: null }
              : {
                  allowed: false,
                  retryAfter: retryAfterSeconds(decision.retryAfter),
                }
          ),
      },
      enabled: true,
    },
    secret: Redacted.value(config.secret),
    session: { modelName: "sessions" },
    socialProviders,
    telemetry: { enabled: false },
    trustedOrigins: [new URL(config.appUrl).origin],
    user: {
      additionalFields: {
        instanceAdmin: { defaultValue: false, input: false, type: "boolean" },
      },
      modelName: "users",
    },
    verification: { modelName: "verifications" },
  });
});
