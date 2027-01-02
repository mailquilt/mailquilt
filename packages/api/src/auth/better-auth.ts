import { AsyncLocalStorage } from "node:async_hooks";

import { CAPTCHA_TOKEN_HEADER, TURNSTILE_TOKEN_HEADER } from "@repo/contract";
import type {
  BillingAccounts,
  Instance,
  Invitations,
  OnboardingEmails,
  Organizations,
  PublicPagesUrl,
  RateLimitDecision,
  SignedTokens,
  SystemMailer,
  TelemetryCaptureInput,
} from "@repo/core";
import {
  Captcha,
  DeploymentMode,
  hasPendingInvitationForEmail,
  HCAPTCHA_RESPONSE_FIELD,
  notifyOwnersOfUserOrganizations,
  PasswordBreachChecker,
  RateLimiter,
  SecurityEvents,
  sendEmailVerification,
  sendMagicLinkEmail,
  sendPasswordResetEmail,
  sendWelcomeOnboardingEmail,
  setUpAndSignUp,
  Telemetry,
  TURNSTILE_RESPONSE_FIELD,
} from "@repo/core";
import {
  CAPTCHA_FAILED,
  EmailAddress,
  MAX_EMAIL_LENGTH,
  MAX_PASSWORD_LENGTH,
  MAX_PERSON_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  PASSWORD_COMPROMISED,
  PersonName,
  RECENT_SIGN_IN_REQUIRED,
  RECENT_SIGN_IN_WINDOW_MINUTES,
  SIGN_UP_CLOSED,
  UserIdSchema,
} from "@repo/domain";
import type { BetterAuthPlugin } from "better-auth";
import { betterAuth } from "better-auth";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError,
} from "better-auth/api";
import { deleteSessionCookie, expireCookie } from "better-auth/cookies";
import { generateRandomString, hashPassword } from "better-auth/crypto";
import { magicLink } from "better-auth/plugins/magic-link";
import { twoFactor } from "better-auth/plugins/two-factor";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  Scope,
  Tracer,
} from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";
import type { HttpServerResponse } from "effect/http";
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

const MAX_NEXT_PATH_LENGTH = 512;
const MAX_ASCII_CONTROL_CODE = 0x1f;
const ASCII_DEL_CODE = 0x7f;
const DUMMY_NEXT_ORIGIN = "http://mailquilt.invalid";

const BLOCKED_NEXT_PREFIXES = [
  "/sign-in",
  "/sign-up",
  "/setup",
  "/api/",
] as const;

const hasControlCharacter = (value: string) => {
  for (const char of value) {
    const code = char.codePointAt(0);

    if (
      code !== undefined &&
      (code <= MAX_ASCII_CONTROL_CODE || code === ASCII_DEL_CODE)
    ) {
      return true;
    }
  }

  return false;
};

const safeNextPath = (value: string) => {
  if (value.length === 0 || value.length > MAX_NEXT_PATH_LENGTH) {
    return null;
  }

  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    hasControlCharacter(value)
  ) {
    return null;
  }

  const parsed = URL.parse(value, DUMMY_NEXT_ORIGIN);

  if (
    parsed === null ||
    parsed.origin !== DUMMY_NEXT_ORIGIN ||
    !parsed.pathname.startsWith("/") ||
    parsed.pathname.startsWith("//")
  ) {
    return null;
  }

  if (
    BLOCKED_NEXT_PREFIXES.some(
      (prefix) =>
        parsed.pathname === prefix ||
        (prefix.endsWith("/")
          ? parsed.pathname.startsWith(prefix)
          : parsed.pathname.startsWith(`${prefix}/`))
    )
  ) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
};

const safeCallbackNextPath = (callbackUrl: string, appUrl: string) => {
  if (callbackUrl.length === 0 || hasControlCharacter(callbackUrl)) {
    return null;
  }

  const appParsed = URL.parse(appUrl);

  if (
    appParsed !== null &&
    callbackUrl.startsWith(appParsed.origin) &&
    !callbackUrl.includes("\\")
  ) {
    const candidate = URL.parse(callbackUrl);

    if (candidate !== null && candidate.origin === appParsed.origin) {
      return safeNextPath(
        `${candidate.pathname}${candidate.search}${candidate.hash}`
      );
    }
  }

  return safeNextPath(callbackUrl);
};

const SIGN_IN_PER_IP = { max: 5, window: 60 };

const MAGIC_LINK_SIGN_IN_PER_IP = { max: 3, window: 10 };

const PASSWORD_RESET_PER_IP = { max: 5, window: 60 };

const RESET_PASSWORD_TOKEN_PATH_PREFIX = "/reset-password/";

const normalizeBetterAuthRateLimitKey = (key: string) => {
  const separatorIndex = key.indexOf("|");

  if (separatorIndex === -1) {
    return key;
  }

  const path = key.slice(separatorIndex + 1);

  if (path.startsWith(RESET_PASSWORD_TOKEN_PATH_PREFIX)) {
    return `${key.slice(0, separatorIndex)}|/reset-password/:token`;
  }

  return key;
};

const SIGN_IN_PER_ACCOUNT_ANY_IP = { max: 20, window: Duration.hours(1) };

const EMAIL_LINK_PER_ADDRESS = { max: 3, window: Duration.hours(1) };

const EmailBody = Schema.Struct({ email: Schema.String });
const SignUpNameBody = Schema.Struct({ name: Schema.String });
const SignUpPasswordBody = Schema.Struct({ password: Schema.String });

const isEmailAddress = Schema.is(EmailAddress);
const decodePersonName = Schema.decodeUnknownOption(PersonName);

const assertValidEmailAddress = (email: string) => {
  if (!isEmailAddress(email)) {
    throw new APIError("BAD_REQUEST", {
      code: "INVALID_EMAIL",
      message: `Enter a valid email address of at most ${MAX_EMAIL_LENGTH} characters.`,
    });
  }
};

const parseSignUpPersonName = (name: string) => {
  const parsed = decodePersonName(name);

  if (Option.isNone(parsed)) {
    throw new APIError("BAD_REQUEST", {
      code: "INVALID_NAME",
      message: `Enter a name of at most ${MAX_PERSON_NAME_LENGTH} characters.`,
    });
  }

  return parsed.value;
};

const truncatePersonName = (raw: string) => {
  const trimmed = raw.replaceAll("\0", "").trim();

  if (trimmed.length <= MAX_PERSON_NAME_LENGTH) {
    return trimmed;
  }

  let result = "";

  for (const char of trimmed) {
    if (result.length + char.length > MAX_PERSON_NAME_LENGTH) {
      break;
    }

    result += char;
  }

  return result.trimEnd();
};

const ResetPasswordBody = Schema.Struct({
  newPassword: Schema.String,
  token: Schema.optionalKey(Schema.String),
});

const ResetPasswordQuery = Schema.Struct({
  token: Schema.optionalKey(Schema.String),
});

const extractResetPasswordToken = (ctx: {
  readonly body?: unknown;
  readonly query?: unknown;
}) => {
  const body = Schema.decodeUnknownOption(ResetPasswordBody)(ctx.body);
  const query = Schema.decodeUnknownOption(ResetPasswordQuery)(ctx.query);

  const bodyToken = Option.isSome(body) ? body.value.token : undefined;
  const queryToken = Option.isSome(query) ? query.value.token : undefined;
  const token = bodyToken || queryToken;

  return token && token.trim().length > 0 ? token : null;
};

const CaptchaBody = Schema.Struct({
  [HCAPTCHA_RESPONSE_FIELD]: Schema.optionalKey(Schema.String),
  [TURNSTILE_RESPONSE_FIELD]: Schema.optionalKey(Schema.String),
  captchaToken: Schema.optionalKey(Schema.String),
  turnstileToken: Schema.optionalKey(Schema.String),
});

const OAuthCallbackParams = Schema.Struct({
  id: Schema.String,
});

const TwoFactorUser = Schema.Struct({
  twoFactorEnabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
});

const TWO_FACTOR_VERIFY_PATHS = new Set([
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
]);

const TrustDeviceBody = Schema.Struct({
  trustDevice: Schema.Literal(true),
});

const stripCookieFromHeader = (cookieHeader: string, cookieName: string) => {
  let removed = false;
  const kept: string[] = [];

  for (const rawPart of cookieHeader.split(";")) {
    const part = rawPart.trim();

    if (part.length === 0) {
      continue;
    }

    const equalsIndex = part.indexOf("=");

    const name = (
      equalsIndex === -1 ? part : part.slice(0, equalsIndex)
    ).trim();

    if (name === cookieName) {
      removed = true;
      continue;
    }

    kept.push(part);
  }

  return removed ? kept.join("; ") : null;
};

const TWO_FACTOR_COOKIE_MAX_AGE_SECONDS = 600;

const RECENT_SIGN_IN_WINDOW = Duration.minutes(RECENT_SIGN_IN_WINDOW_MINUTES);

const isRecentSession = (createdAt: Date, now: DateTime.Utc) => {
  const freshUntil = DateTime.addDuration(
    DateTime.fromDateUnsafe(createdAt),
    RECENT_SIGN_IN_WINDOW
  );

  return !DateTime.isLessThan(freshUntil, now);
};

const requiresHostedCaptchaBefore = (
  path: string,
  skipInternalSignInChecks: boolean
) =>
  (path === "/sign-in/email" && !skipInternalSignInChecks) ||
  path === "/sign-in/magic-link" ||
  path === "/sign-in/social" ||
  path === "/request-password-reset" ||
  path === "/send-verification-email";

const clientIpFromHeaders = (headers: Headers | undefined) =>
  headers?.get(CLIENT_IP_HEADER) ?? null;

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

const assertSignUpPasswordLength = (password: string) => {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new APIError("BAD_REQUEST", {
      code: "PASSWORD_TOO_SHORT",
      message: "Password too short",
    });
  }

  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new APIError("BAD_REQUEST", {
      code: "PASSWORD_TOO_LONG",
      message: "Password too long",
    });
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
  readonly requireEmailVerification: true;
}

interface BetterAuthSocialProviders {
  github?: BetterAuthSocialProvider;
  google?: BetterAuthSocialProvider;
}

export interface MailquiltAuth {
  readonly api: {
    readonly getSession: (input: {
      readonly headers: Headers;
      readonly query: { readonly disableRefresh: boolean };
    }) => Promise<{
      readonly session: { readonly createdAt: Date; readonly id: string };
      readonly user: {
        readonly email: string;
        readonly id: string;
        readonly instanceAdmin?: boolean | undefined;
        readonly uiLocale?: string | null | undefined;
      };
    } | null>;
  };
  /** Effect wrapper around `api.getSession` that propagates the caller fiber's live Clock/Logger/Tracer context. */
  readonly getSessionEffect: (input: {
    readonly headers: Headers;
    readonly query?: { readonly disableRefresh?: boolean };
  }) => Effect.Effect<{
    readonly session: { readonly createdAt: Date; readonly id: string };
    readonly user: {
      readonly email: string;
      readonly id: string;
      readonly instanceAdmin?: boolean | undefined;
      readonly twoFactorEnabled?: boolean | null | undefined;
      readonly uiLocale?: string | null | undefined;
    };
  } | null>;
  readonly handler: (request: Request) => Promise<Response>;
  /** Handles an incoming `/api/auth/*` web Request while propagating the caller fiber's live Clock/Logger/Tracer context. */
  readonly handleRequest: (request: Request) => Effect.Effect<Response>;
  /** Issues Better Auth session Set-Cookie headers for a newly created invited account whose captcha and rate limit were already checked. */
  readonly issueSessionCookies: (input: {
    readonly email: string;
    readonly headers: Headers;
    readonly password: string;
  }) => Promise<readonly string[]>;
  /** Effect wrapper around `issueSessionCookies` that propagates the caller fiber's live Clock/Logger/Tracer context. */
  readonly issueSessionCookiesEffect: (input: {
    readonly email: string;
    readonly headers: Headers;
    readonly password: string;
  }) => Effect.Effect<readonly string[]>;
}

type AuthBaseServices =
  | BillingAccounts
  | Captcha
  | DeploymentMode
  | Instance
  | Invitations
  | OnboardingEmails
  | Organizations
  | PasswordBreachChecker
  | PublicPagesUrl
  | RateLimiter
  | SecurityEvents
  | SignedTokens
  | SystemMailer;

/**
 * Shared Better Auth singleton built once per server or router instance on
 * the process's `SqlClient` and ports (ADR 0005).
 */
export class BetterAuth extends Context.Service<BetterAuth, MailquiltAuth>()(
  "@repo/api/BetterAuth"
) {}

interface BetterAuthSlotHolder {
  instance: MailquiltAuth | undefined;
}

const BetterAuthSlot = Context.Service<BetterAuthSlotHolder>(
  "@repo/api/BetterAuthSlot"
);

const makeAuth: Effect.Effect<
  MailquiltAuth,
  never,
  AuthConfig | AuthBaseServices | SqlClient.SqlClient
> = Effect.gen(function* makeAuth() {
  const config = yield* AuthConfig;
  const captcha = yield* Captcha;
  const { hosted } = yield* DeploymentMode;
  const sql = yield* SqlClient.SqlClient;
  const rateLimiter = yield* RateLimiter;
  const breachChecker = yield* PasswordBreachChecker;
  const securityEvents = yield* SecurityEvents;
  const telemetry = yield* Effect.serviceOption(Telemetry);

  const baseContext = (yield* Effect.context<AuthBaseServices>()).pipe(
    Context.omit(Scope.Scope),
    Context.omit(HttpServerRequest.HttpServerRequest),
    Context.omit(Tracer.ParentSpan)
  );

  interface AuthRequestStore {
    readonly context: Context.Context<AuthBaseServices>;
    prehashedSignUp:
      | {
          readonly hash: string;
          readonly password: string;
        }
      | undefined;
  }

  const requestContextStorage = new AsyncLocalStorage<AuthRequestStore>();

  const effectiveContext = () =>
    requestContextStorage.getStore()?.context ?? baseContext;

  const runPromise = <A, E>(effect: Effect.Effect<A, E, AuthBaseServices>) =>
    Effect.runPromiseWith(effectiveContext())(effect);

  const runFork = <A, E>(effect: Effect.Effect<A, E, AuthBaseServices>) =>
    Effect.runForkWith(effectiveContext())(effect);

  const captureAuthTelemetry = (input: TelemetryCaptureInput) => {
    if (Option.isSome(telemetry) && telemetry.value.enabled) {
      runFork(telemetry.value.capture(input));
    }
  };

  const logBetterAuth = (
    level: keyof typeof LOG_SEVERITY,
    message: string,
    ...args: readonly unknown[]
  ) => {
    runFork(
      Effect.logWithLevel(LOG_SEVERITY[level])(logMessage(message), {
        errors: args.map((arg) =>
          decodeErrorKind(arg).pipe(Option.map(kindName), Option.getOrNull)
        ),
      })
    );
  };

  const userExistsByEmail = (email: string) =>
    sql<{ readonly exists: boolean }>`
      select exists(
        select 1 from users where lower(email) = lower(${email})
      ) as exists
    `.pipe(Effect.map(([row]) => row?.exists === true));

  const revokeUnprovenUnverifiedUser = (email: string) =>
    runPromise(
      Effect.gen(function* revokeUnprovenUnverified() {
        const candidates = yield* sql<{ readonly id: string }>`
          select u.id
          from users u
          where lower(u.email) = lower(${email})
            and u.email_verified = false
            and u.instance_admin = false
            and u.two_factor_enabled = false
            and not exists (select 1 from sessions s where s.user_id = u.id)
            and not exists (select 1 from members m where m.user_id = u.id)
            and not exists (select 1 from two_factors tf where tf.user_id = u.id)
            and not exists (
              select 1 from accounts a
              where a.user_id = u.id and a.provider_id <> 'credential'
            )
        `;

        for (const candidate of candidates) {
          yield* sql`
            delete from users u
            where u.id = ${candidate.id}
              and u.email_verified = false
              and u.instance_admin = false
              and u.two_factor_enabled = false
              and not exists (select 1 from sessions s where s.user_id = u.id)
              and not exists (select 1 from members m where m.user_id = u.id)
              and not exists (select 1 from two_factors tf where tf.user_id = u.id)
              and not exists (
                select 1 from accounts a
                where a.user_id = u.id and a.provider_id <> 'credential'
              )
          `;
        }
      })
    );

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

  const verifyHostedCaptcha = async (ctx: {
    readonly body?: unknown;
    readonly headers?: Headers | undefined;
  }) => {
    if (!hosted) {
      return;
    }

    const headerToken =
      ctx.headers?.get(CAPTCHA_TOKEN_HEADER) ??
      ctx.headers?.get(TURNSTILE_TOKEN_HEADER) ??
      "";

    const parsedBody = Schema.decodeUnknownOption(CaptchaBody)(ctx.body);

    const bodyToken = Option.isSome(parsedBody)
      ? (parsedBody.value.captchaToken ??
        parsedBody.value[HCAPTCHA_RESPONSE_FIELD] ??
        parsedBody.value[TURNSTILE_RESPONSE_FIELD] ??
        parsedBody.value.turnstileToken ??
        "")
      : "";

    const token = headerToken.trim() || bodyToken.trim();
    const expectedHostname = new URL(config.appUrl).hostname;

    const verified = await runPromise(
      captcha.verify({
        expectedHostname,
        honeypot: "",
        remoteIp: clientIpFromHeaders(ctx.headers),
        token,
      })
    );

    if (!verified) {
      throw new APIError("FORBIDDEN", {
        code: CAPTCHA_FAILED,
        message: "Complete the verification challenge and try again.",
      });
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
      requireEmailVerification: true,
    };
  }

  if (Option.isSome(config.socialProviders.google)) {
    socialProviders.google = {
      clientId: config.socialProviders.google.value.clientId,
      clientSecret: Redacted.value(
        config.socialProviders.google.value.clientSecret
      ),
      requireEmailVerification: true,
    };
  }

  const recordSignIn = (
    userId: string,
    email: string,
    ipAddress: string | null,
    summary: string
  ) => {
    const id = UserIdSchema.make(userId);

    return runPromise(
      securityEvents.recordForUserOrganizations(id, {
        actorEmail: email,
        actorUserId: id,
        ipAddress,
        kind: "sign_in",
        summary,
      })
    );
  };

  type AfterAuthContext = Parameters<
    Parameters<typeof createAuthMiddleware>[0]
  >[0];

  const interceptTwoFactorSignIn = async (
    ctx: AfterAuthContext,
    alwaysRedirect: boolean
  ) => {
    const sessionData = ctx.context.newSession;

    if (!sessionData) {
      return null;
    }

    const twoFactorUser = Schema.decodeUnknownOption(TwoFactorUser)(
      sessionData.user
    );

    if (
      Option.isNone(twoFactorUser) ||
      twoFactorUser.value.twoFactorEnabled !== true
    ) {
      return null;
    }

    deleteSessionCookie(ctx, true);
    await ctx.context.internalAdapter.deleteSession(sessionData.session.token);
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

    const callbackUrl = Schema.is(
      Schema.Struct({ callbackURL: Schema.String })
    )(ctx.query)
      ? ctx.query.callbackURL
      : "";

    const hasCallbackUrl = callbackUrl.length > 0;

    if (alwaysRedirect || hasCallbackUrl) {
      const safePath = safeCallbackNextPath(callbackUrl, config.appUrl);

      const redirectUrl =
        safePath === null || safePath === "/"
          ? `${config.appUrl}/sign-in?twoFactorRedirect=true`
          : `${config.appUrl}/sign-in?twoFactorRedirect=true&next=${encodeURIComponent(safePath)}`;

      throw ctx.redirect(redirectUrl);
    }

    return ctx.json({
      twoFactorMethods: ["totp"],
      twoFactorRedirect: true,
    });
  };

  const handleMagicLinkAfter = async (
    ctx: AfterAuthContext,
    ipAddress: string | null
  ) => {
    const intercepted = await interceptTwoFactorSignIn(ctx, false);

    if (intercepted !== null) {
      return intercepted;
    }

    const sessionData = ctx.context.newSession;

    if (!sessionData) {
      return;
    }

    await recordSignIn(
      sessionData.user.id,
      sessionData.user.email,
      ipAddress,
      "Signed in with magic link."
    );
  };

  const handleVerifyEmailAfter = async (
    ctx: AfterAuthContext,
    ipAddress: string | null
  ) => {
    const intercepted = await interceptTwoFactorSignIn(ctx, false);

    if (intercepted !== null) {
      return intercepted;
    }

    const sessionData = ctx.context.newSession;

    if (!sessionData) {
      return;
    }

    await recordSignIn(
      sessionData.user.id,
      sessionData.user.email,
      ipAddress,
      "Signed in via email verification."
    );
  };

  const handleSocialSignInAfter = async (
    ctx: AfterAuthContext,
    ipAddress: string | null,
    alwaysRedirect: boolean
  ) => {
    const intercepted = await interceptTwoFactorSignIn(ctx, alwaysRedirect);

    if (intercepted !== null) {
      return intercepted;
    }

    const sessionData = ctx.context.newSession;

    if (!sessionData) {
      return;
    }

    await recordSignIn(
      sessionData.user.id,
      sessionData.user.email,
      ipAddress,
      "Signed in with social provider."
    );
  };

  const handleEmailSignInAfter = async (
    ctx: AfterAuthContext,
    ipAddress: string | null
  ) => {
    const { newSession, returned } = ctx.context;

    if (newSession) {
      await recordSignIn(
        newSession.user.id,
        newSession.user.email,
        ipAddress,
        "Signed in with email and password."
      );

      return;
    }

    if (
      returned instanceof APIError &&
      (returned.statusCode === 401 || returned.statusCode === 403)
    ) {
      const emailBody = Schema.decodeUnknownOption(EmailBody)(ctx.body);

      if (Option.isSome(emailBody)) {
        await runPromise(
          securityEvents.recordForEmailOrganizations(emailBody.value.email, {
            actorEmail: emailBody.value.email,
            ipAddress,
            kind: "sign_in_failed",
            summary: "Failed sign-in attempt with email and password.",
          })
        );
      }
    }
  };

  // WARNING: must follow twoFactor(...) in plugins so twoFactor clears newSession before email sign-in auditing runs.
  const emailSignInAuditPlugin: BetterAuthPlugin = {
    hooks: {
      after: [
        {
          handler: createAuthMiddleware(async (ctx) => {
            await handleEmailSignInAfter(ctx, clientIpFromHeaders(ctx.headers));
          }),
          matcher: (ctx) => ctx.path === "/sign-in/email",
        },
      ],
    },
    id: "mailquilt-email-sign-in-audit",
  };

  const handleTwoFactorFailure = async (
    ctx: AfterAuthContext,
    ipAddress: string | null
  ) => {
    if (ctx.context.session) {
      const userId = UserIdSchema.make(ctx.context.session.user.id);
      await runPromise(
        securityEvents.recordForUserOrganizations(userId, {
          actorEmail: ctx.context.session.user.email,
          actorUserId: userId,
          ipAddress,
          kind: "sign_in_failed",
          summary: "Failed two-factor verification attempt.",
        })
      );

      return;
    }

    const twoFactorCookie = ctx.context.createAuthCookie("two_factor");

    const identifier = await ctx.getSignedCookie(
      twoFactorCookie.name,
      ctx.context.secret
    );

    if (identifier === null || identifier === false) {
      return;
    }

    const verification =
      await ctx.context.internalAdapter.findVerificationValue(identifier);

    if (verification !== null) {
      const userId = UserIdSchema.make(verification.value);

      const user = await ctx.context.internalAdapter.findUserById(
        verification.value
      );

      await runPromise(
        securityEvents.recordForUserOrganizations(userId, {
          actorEmail: user?.email ?? null,
          actorUserId: userId,
          ipAddress,
          kind: "sign_in_failed",
          summary: "Failed two-factor sign-in attempt.",
        })
      );
    }
  };

  const handleTwoFactorVerifyAfter = async (
    ctx: AfterAuthContext,
    ipAddress: string | null
  ) => {
    const { newSession, returned, session } = ctx.context;

    if (returned instanceof APIError) {
      await handleTwoFactorFailure(ctx, ipAddress);

      return;
    }

    if (ctx.path === "/two-factor/verify-totp" && session) {
      const sessionTwoFactor = Schema.decodeUnknownOption(TwoFactorUser)(
        session.user
      );

      if (
        Option.isNone(sessionTwoFactor) ||
        sessionTwoFactor.value.twoFactorEnabled !== true
      ) {
        const userId = UserIdSchema.make(session.user.id);
        await runPromise(
          securityEvents.recordForUserOrganizations(userId, {
            actorEmail: session.user.email,
            actorUserId: userId,
            ipAddress,
            kind: "two_factor_enabled",
            summary: "Enabled two-factor sign-in.",
          })
        );
        captureAuthTelemetry({
          event: "two_factor_toggled",
          properties: { enabled: true },
        });
      }

      return;
    }

    if (newSession) {
      await recordSignIn(
        newSession.user.id,
        newSession.user.email,
        ipAddress,
        "Signed in with two-factor authentication."
      );
    }
  };

  const revokeTrustedDevicesForUser = (userId: string) =>
    runPromise(
      sql`
        delete from verifications
        where identifier like 'trust-device-%'
          and value = ${userId}
      `
    );

  const stripTrustDeviceFromBody = (ctx: AfterAuthContext) => {
    if (!Schema.is(TrustDeviceBody)(ctx.body)) {
      return;
    }

    return {
      context: {
        body: {
          ...ctx.body,
          trustDevice: false,
        },
      },
    };
  };

  const stripTrustDeviceCookieOnSignIn = (ctx: AfterAuthContext) => {
    const cookieHeader = ctx.headers?.get("cookie");

    if (!cookieHeader) {
      return;
    }

    const trustDeviceCookie = ctx.context.createAuthCookie("trust_device");

    const filtered = stripCookieFromHeader(
      cookieHeader,
      trustDeviceCookie.name
    );

    if (filtered === null) {
      return;
    }

    expireCookie(ctx, trustDeviceCookie);

    const headers = new Headers();
    headers.set("cookie", filtered);

    return {
      context: {
        headers,
      },
    };
  };

  const handleRevokeSessionsAfter = async (ctx: AfterAuthContext) => {
    if (ctx.context.returned instanceof APIError) {
      return;
    }

    const session = ctx.context.session ?? (await getSessionFromCtx(ctx));

    if (session === null) {
      return;
    }

    await revokeTrustedDevicesForUser(session.user.id);
  };

  const handleTwoFactorDisableAfter = async (
    ctx: AfterAuthContext,
    ipAddress: string | null
  ) => {
    if (ctx.context.returned instanceof APIError) {
      return;
    }

    const session = ctx.context.session ?? (await getSessionFromCtx(ctx));

    if (session === null) {
      return;
    }

    await revokeTrustedDevicesForUser(session.user.id);

    const userId = UserIdSchema.make(session.user.id);
    const detail = "Two-factor sign-in was turned off for this account.";

    await runPromise(
      Effect.all([
        securityEvents.recordForUserOrganizations(userId, {
          actorEmail: session.user.email,
          actorUserId: userId,
          ipAddress,
          kind: "two_factor_disabled",
          summary: detail,
        }),
        notifyOwnersOfUserOrganizations({
          action: "Two-factor sign-in turned off",
          actorEmail: session.user.email,
          detail,
          userId,
        }),
      ])
    );
    captureAuthTelemetry({
      event: "two_factor_toggled",
      properties: { enabled: false },
    });
  };

  const handleBackupCodesAfter = async (
    ctx: AfterAuthContext,
    ipAddress: string | null
  ) => {
    if (ctx.context.returned instanceof APIError) {
      return;
    }

    const session = ctx.context.session ?? (await getSessionFromCtx(ctx));

    if (session === null) {
      return;
    }

    const userId = UserIdSchema.make(session.user.id);
    const detail = "Generated new two-factor backup codes.";

    await runPromise(
      Effect.all([
        securityEvents.recordForUserOrganizations(userId, {
          actorEmail: session.user.email,
          actorUserId: userId,
          ipAddress,
          kind: "two_factor_backup_codes_generated",
          summary: detail,
        }),
        notifyOwnersOfUserOrganizations({
          action: "Two-factor backup codes regenerated",
          actorEmail: session.user.email,
          detail,
          userId,
        }),
      ])
    );
  };

  const defaultMagicLinkErrorCallback = (ctx: AfterAuthContext) => {
    const hasErrorCallback =
      Schema.is(Schema.Struct({ errorCallbackURL: Schema.String }))(
        ctx.query
      ) && ctx.query.errorCallbackURL.length > 0;

    if (hasErrorCallback) {
      return;
    }

    return {
      context: {
        query: {
          ...ctx.query,
          errorCallbackURL: `${config.appUrl}/sign-in`,
        },
      },
    };
  };

  const assertUserHasPasswordForTwoFactor = async (ctx: AfterAuthContext) => {
    const session = await getSessionFromCtx(ctx);

    if (session === null) {
      return;
    }

    const credentialAccount =
      await ctx.context.internalAdapter.findCredentialAccount(session.user.id);

    if (!credentialAccount?.password) {
      throw new APIError("BAD_REQUEST", {
        code: "PASSWORD_NOT_SET",
        message:
          "Two-factor authentication requires an account password, which isn’t set on accounts created with a social provider or magic link.",
      });
    }
  };

  const checkResetPasswordBefore = async (ctx: AfterAuthContext) => {
    const reset = Schema.decodeUnknownOption(ResetPasswordBody)(ctx.body);

    if (Option.isNone(reset)) {
      return;
    }

    const token = extractResetPasswordToken(ctx);

    if (token === null) {
      return;
    }

    const verification =
      await ctx.context.internalAdapter.findVerificationValue(
        `reset-password:${token}`
      );

    if (
      verification !== null &&
      verification.expiresAt.getTime() >= Date.now()
    ) {
      await checkPasswordNotCompromised(reset.value.newPassword);
    }
  };

  const assertRecentSignInForTwoFactor = async (ctx: AfterAuthContext) => {
    const session = await getSessionFromCtx(ctx);

    if (session === null) {
      return;
    }

    const now = await runPromise(DateTime.now);

    if (!isRecentSession(session.session.createdAt, now)) {
      throw new APIError("FORBIDDEN", {
        code: RECENT_SIGN_IN_REQUIRED,
        message: "This action requires a sign-in within the last 10 minutes.",
      });
    }
  };

  const handleSignInEmailBefore = async (
    ctx: AfterAuthContext,
    email: string,
    skipInternalSignInChecks: boolean
  ) => {
    if (!skipInternalSignInChecks) {
      const decision = await runPromise(
        consumeForEmail("sign-in-account", email, SIGN_IN_PER_ACCOUNT_ANY_IP)
      );

      assertRateLimitAllowed(decision);
    }

    return stripTrustDeviceCookieOnSignIn(ctx);
  };

  const buildBetterAuth = (skipInternalSignInChecks: boolean) =>
    betterAuth({
      account: { modelName: "accounts" },
      advanced: {
        cookiePrefix: "mailquilt",
        database: { joins: true, validateSchema: false },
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
            after: async (user, ctx) => {
              const path = ctx?.path ?? "";

              const isVerifiedOnCreation =
                path.startsWith("/callback/") ||
                path === "/sign-in/social" ||
                path === "/magic-link/verify";

              if (
                hosted &&
                isVerifiedOnCreation &&
                user.emailVerified === true
              ) {
                await runPromise(
                  sendWelcomeOnboardingEmail(UserIdSchema.make(user.id))
                );
              }

              if (Option.isNone(telemetry) || !telemetry.value.enabled) {
                return;
              }

              const viaInvitation = await runPromise(
                hasPendingInvitationForEmail(user.email)
              ).catch(() => false);

              let authMethod: "password" | "magic_link" | "google" | "github" =
                "password";

              if (path.includes("magic-link")) {
                authMethod = "magic_link";
              } else if (path === "/callback/:id") {
                const callbackParams = Schema.decodeUnknownOption(
                  OAuthCallbackParams
                )(ctx?.params);

                if (Option.isSome(callbackParams)) {
                  if (callbackParams.value.id === "google") {
                    authMethod = "google";
                  } else if (callbackParams.value.id === "github") {
                    authMethod = "github";
                  }
                }
              }

              captureAuthTelemetry({
                event: "account_signed_up",
                properties: {
                  auth_method: authMethod,
                  via_invitation: viaInvitation,
                },
                userId: hosted ? UserIdSchema.make(user.id) : undefined,
              });
            },
            before: async (user, ctx) => {
              const path = ctx?.path ?? "";

              const isOAuthCreation =
                path.startsWith("/callback/") || path === "/sign-in/social";

              if (isOAuthCreation && user.emailVerified !== true) {
                throw new APIError("FORBIDDEN", {
                  code: "EMAIL_NOT_VERIFIED",
                  message:
                    "Your social provider account must have a verified email address.",
                });
              }

              assertValidEmailAddress(user.email);

              if (path === "/sign-up/email") {
                const name = parseSignUpPersonName(user.name);
                await checkNewAccountAllowed(user.email);

                return {
                  data: {
                    ...user,
                    name,
                  },
                };
              }

              await checkNewAccountAllowed(user.email);

              return {
                data: {
                  ...user,
                  name: truncatePersonName(user.name),
                },
              };
            },
          },
        },
      },
      disabledPaths: DISABLED_AUTH_PATHS,
      emailAndPassword: {
        enabled: true,
        maxPasswordLength: MAX_PASSWORD_LENGTH,
        minPasswordLength: MIN_PASSWORD_LENGTH,
        onPasswordReset: async ({ user }) => {
          await revokeTrustedDevicesForUser(user.id);
        },
        password: {
          hash: (password) => {
            const store = requestContextStorage.getStore();

            if (
              store?.prehashedSignUp !== undefined &&
              store.prehashedSignUp.password === password
            ) {
              const { hash } = store.prehashedSignUp;

              store.prehashedSignUp = undefined;

              return Promise.resolve(hash);
            }

            return hashPassword(password);
          },
        },
        requireEmailVerification: true,
        revokeSessionsOnPasswordReset: true,
        sendResetPassword: ({ url, user }) =>
          runPromise(sendPasswordResetEmail(user.email, url)),
      },
      hooks: {
        after: createAuthMiddleware(async (ctx) => {
          const ipAddress = clientIpFromHeaders(ctx.headers);

          if (ctx.path === "/magic-link/verify") {
            return handleMagicLinkAfter(ctx, ipAddress);
          }

          if (ctx.path === "/verify-email") {
            return handleVerifyEmailAfter(ctx, ipAddress);
          }

          if (ctx.path.startsWith("/callback/")) {
            return handleSocialSignInAfter(ctx, ipAddress, true);
          }

          if (ctx.path === "/sign-in/social") {
            return handleSocialSignInAfter(ctx, ipAddress, false);
          }

          if (
            ctx.path === "/two-factor/verify-totp" ||
            ctx.path === "/two-factor/verify-backup-code"
          ) {
            await handleTwoFactorVerifyAfter(ctx, ipAddress);

            return;
          }

          if (ctx.path === "/two-factor/disable") {
            await handleTwoFactorDisableAfter(ctx, ipAddress);

            return;
          }

          if (
            ctx.path === "/revoke-other-sessions" ||
            ctx.path === "/revoke-sessions"
          ) {
            await handleRevokeSessionsAfter(ctx);

            return;
          }

          if (ctx.path === "/two-factor/generate-backup-codes") {
            await handleBackupCodesAfter(ctx, ipAddress);
          }
        }),
        before: createAuthMiddleware(async (ctx) => {
          if (ctx.path === "/magic-link/verify") {
            return defaultMagicLinkErrorCallback(ctx);
          }

          if (ctx.path === "/two-factor/enable") {
            await assertUserHasPasswordForTwoFactor(ctx);

            return;
          }

          if (TWO_FACTOR_VERIFY_PATHS.has(ctx.path)) {
            return stripTrustDeviceFromBody(ctx);
          }

          if (
            ctx.path === "/two-factor/disable" ||
            ctx.path === "/two-factor/generate-backup-codes"
          ) {
            await assertRecentSignInForTwoFactor(ctx);

            return;
          }

          if (ctx.path === "/sign-up/email") {
            await verifyHostedCaptcha(ctx);
            const email = Schema.decodeUnknownOption(EmailBody)(ctx.body);

            if (Option.isNone(email)) {
              throw new APIError("BAD_REQUEST", {
                code: "INVALID_EMAIL",
                message: `Enter a valid email address of at most ${MAX_EMAIL_LENGTH} characters.`,
              });
            }

            assertValidEmailAddress(email.value.email);

            const name = Schema.decodeUnknownOption(SignUpNameBody)(ctx.body);

            if (Option.isNone(name)) {
              throw new APIError("BAD_REQUEST", {
                code: "INVALID_NAME",
                message: `Enter a name of at most ${MAX_PERSON_NAME_LENGTH} characters.`,
              });
            }

            const trimmedName = parseSignUpPersonName(name.value.name);

            const password = Schema.decodeUnknownOption(SignUpPasswordBody)(
              ctx.body
            );

            if (Option.isNone(password)) {
              throw new APIError("BAD_REQUEST", {
                code: "INVALID_PASSWORD",
                message: "Invalid password",
              });
            }

            assertSignUpPasswordLength(password.value.password);
            await checkPasswordNotCompromised(password.value.password);
            await checkNewAccountAllowed(email.value.email);

            const verificationDecision = await runPromise(
              consumeForEmail(
                "verification-email",
                email.value.email,
                EMAIL_LINK_PER_ADDRESS
              )
            );

            assertRateLimitAllowed(verificationDecision);
            await revokeUnprovenUnverifiedUser(email.value.email);

            // WARNING: pre-hash outside Better Auth's sign-up database transaction so scrypt (33-150ms) never holds a Postgres pool connection; single-use and scoped strictly to this request's AsyncLocalStorage store.
            const store = requestContextStorage.getStore();

            if (store !== undefined) {
              store.prehashedSignUp = {
                hash: await hashPassword(password.value.password),
                password: password.value.password,
              };
            }

            return {
              context: {
                body: {
                  ...ctx.body,
                  name: trimmedName,
                },
              },
            };
          }

          if (ctx.path === "/reset-password") {
            await checkResetPasswordBefore(ctx);

            return;
          }

          if (requiresHostedCaptchaBefore(ctx.path, skipInternalSignInChecks)) {
            await verifyHostedCaptcha(ctx);
          }

          const emailBody = Schema.decodeUnknownOption(EmailBody)(ctx.body);

          if (Option.isNone(emailBody)) {
            return;
          }

          if (ctx.path === "/sign-in/email") {
            return handleSignInEmailBefore(
              ctx,
              emailBody.value.email,
              skipInternalSignInChecks
            );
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
            assertValidEmailAddress(emailBody.value.email);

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

            return;
          }

          if (ctx.path === "/send-verification-email") {
            const decision = await runPromise(
              consumeForEmail(
                "verification-email",
                emailBody.value.email,
                EMAIL_LINK_PER_ADDRESS
              )
            );

            assertRateLimitAllowed(decision);
          }
        }),
      },
      emailVerification: {
        afterEmailVerification: async (user) => {
          captureAuthTelemetry({
            dedupKey: user.id,
            event: "email_verified",
            properties: {},
            userId: hosted ? UserIdSchema.make(user.id) : undefined,
          });

          if (hosted) {
            await runPromise(
              sendWelcomeOnboardingEmail(UserIdSchema.make(user.id))
            );
          }
        },
        autoSignInAfterVerification: true,
        sendOnSignUp: true,
        sendVerificationEmail: ({ user, url }) =>
          runPromise(sendEmailVerification(user.email, url)),
      },
      // WARNING: Better Auth logs email addresses below error level, logs its errors whole, quoting rows the database refused, and quotes request values in its messages (#149). Our logs must never hold them.
      logger: {
        level: "error",
        log: (level, message, ...args) => {
          logBetterAuth(level, message, ...args);
        },
      },
      onAPIError: {
        errorURL: `${config.appUrl}/sign-in`,
        onError: (error) => {
          const message = isAPIError(error)
            ? error.message || String(error.status)
            : logMessage(error);

          logBetterAuth("error", message, error);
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
        emailSignInAuditPlugin,
      ],
      rateLimit: {
        customRules: {
          "/request-password-reset": PASSWORD_RESET_PER_IP,
          "/reset-password": PASSWORD_RESET_PER_IP,
          "/reset-password/*": PASSWORD_RESET_PER_IP,
          "/sign-in/email": SIGN_IN_PER_IP,
          "/sign-in/magic-link": MAGIC_LINK_SIGN_IN_PER_IP,
        },
        customStorage: {
          consume: (key, rule) => {
            if (skipInternalSignInChecks) {
              return Promise.resolve({ allowed: true, retryAfter: null });
            }

            return runPromise(
              rateLimiter.consume(normalizeBetterAuthRateLimitKey(key), {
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
            );
          },
        },
        enabled: true,
      },
      secret: Redacted.value(config.secret),
      session: {
        // WARNING: Better Auth's 24-hour freshAge default blocks /list-sessions on 7-day sessions; Mailquilt enforces 10-minute re-confirmation explicitly via checkRecentSignIn.
        freshAge: 0,
        modelName: "sessions",
      },
      socialProviders,
      telemetry: { enabled: false },
      trustedOrigins: [new URL(config.appUrl).origin],
      user: {
        additionalFields: {
          instanceAdmin: { defaultValue: false, input: false, type: "boolean" },
          uiLocale: {
            defaultValue: null,
            input: false,
            required: false,
            type: "string",
          },
        },
        modelName: "users",
      },
      verification: { modelName: "verifications" },
    });

  const auth = buildBetterAuth(false);
  let internalAuth: ReturnType<typeof buildBetterAuth> | undefined;

  const getInternalAuth = () => {
    internalAuth ??= buildBetterAuth(true);

    return internalAuth;
  };

  const runWithFiberContext = <A>(operation: () => Promise<A>) =>
    Effect.context<never>().pipe(
      Effect.flatMap((fiberContext) => {
        const mergedContext = Context.merge(
          baseContext,
          Context.omit(Scope.Scope)(fiberContext)
        );

        const store: AuthRequestStore = {
          context: mergedContext,
          prehashedSignUp: undefined,
        };

        return Effect.promise(() =>
          requestContextStorage.run(store, async () => {
            try {
              return await operation();
            } finally {
              store.prehashedSignUp = undefined;
            }
          })
        );
      })
    );

  const issueSessionCookies = async ({
    email,
    headers,
    password,
  }: {
    readonly email: string;
    readonly headers: Headers;
    readonly password: string;
  }) => {
    const response = await getInternalAuth().api.signInEmail({
      asResponse: true,
      body: { email, password },
      headers,
    });

    if (!response.ok) {
      throw new Error(
        `Could not issue session after invite sign-up (${response.status})`
      );
    }

    return response.headers.getSetCookie();
  };

  return {
    api: auth.api,
    getSessionEffect: (input) =>
      runWithFiberContext(() => auth.api.getSession(input)),
    handleRequest: (request) =>
      runWithFiberContext(() => auth.handler(request)),
    handler: auth.handler,
    issueSessionCookies,
    issueSessionCookiesEffect: (input) =>
      runWithFiberContext(() => issueSessionCookies(input)),
  };
});

/**
 * Layer that builds the Better Auth singleton once per server or test app
 * build (ADR 0005).
 */
export const BetterAuthLive = Layer.effect(BetterAuth, makeAuth);

/**
 * Returns the shared `BetterAuth` singleton from context when provided, or
 * lazily memoizes one inside the router's `BetterAuthSlot`.
 */
export const resolveBetterAuth = Effect.gen(function* getOrBuildBetterAuth() {
  const existing = yield* Effect.serviceOption(BetterAuth);

  if (Option.isSome(existing)) {
    return existing.value;
  }

  const slot = yield* Effect.serviceOption(BetterAuthSlot);

  if (Option.isSome(slot) && slot.value.instance !== undefined) {
    return slot.value.instance;
  }

  const built = yield* makeAuth;

  if (Option.isSome(slot)) {
    slot.value.instance = built;
  }

  return built;
});

export const DefaultBetterAuthMiddleware = HttpRouter.middleware(
  Effect.sync(() => {
    const slot: BetterAuthSlotHolder = { instance: undefined };

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) => httpEffect.pipe(Effect.provideService(BetterAuthSlot, slot));
  })
).layer;
