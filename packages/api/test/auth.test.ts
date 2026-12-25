import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { createRequire } from "node:module";
import { formatWithOptions } from "node:util";

import { assert, layer } from "@effect/vitest";
import { SystemMailerOutbox, TelemetryOutbox } from "@repo/core/testing";
import {
  EmailAddress,
  MAGIC_LINK_EMAIL_SUBJECT,
  MailAddress,
  MAX_EMAIL_LENGTH,
  MAX_PERSON_NAME_LENGTH,
  PASSWORD_COMPROMISED,
  PASSWORD_RESET_EMAIL_SUBJECT,
  SIGN_UP_CLOSED,
  VERIFICATION_EMAIL_SUBJECT,
} from "@repo/domain";
import { Effect, Fiber, Option, pipe, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { http, HttpResponse } from "msw";
import { defineNetwork, InterceptorSource } from "msw/experimental";
import { AsyncHandlersController } from "msw/node";
import { vi } from "vitest";

import {
  activeCookies,
  clientWithCookie,
  decodeBase32,
  mockedHibpChecker,
  PASSWORD,
  send,
  sessionCookie,
  signedInAccount,
  signedInPerson,
  signIn,
  signUp,
  totpFromUri,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
  wrongTotpForUri,
} from "./accounts.ts";
import { betterAuthEndpoints } from "./better-auth-endpoints.ts";
import {
  APP_URL,
  AppFetch,
  InstanceAdminCookie,
  makeTestApp,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const ENDPOINTS_MAILQUILT_USES = new Set([
  "POST /sign-up/email",
  "POST /sign-in/email",
  "POST /sign-in/magic-link",
  "GET /magic-link/verify",
  "POST /sign-in/social",
  "GET /callback/:id",
  "POST /sign-out",
  "GET /get-session",
  "GET /list-sessions",
  "POST /revoke-session",
  "POST /revoke-other-sessions",
  "GET /verify-email",
  "POST /send-verification-email",
  "POST /request-password-reset",
  "GET /reset-password/:token",
  "POST /reset-password",
  "POST /two-factor/enable",
  "POST /two-factor/verify-totp",
  "POST /two-factor/verify-backup-code",
  "POST /two-factor/generate-backup-codes",
  "POST /two-factor/disable",
]);

// WARNING: every row passes the browser's email check; all but the first fail a different part of Better Auth's, so an upgrade that moves its rule fails here.
const ACCOUNT_EMAILS = [
  "Ada.Lovelace+news@Example.com",
  "admin@localhost",
  "a!b@example.com",
  "a.@example.com",
  "ada@example.c",
];

const SIGN_UPS = 3;

const OTHER_SITE = "https://elsewhere.example";

const decodeErrorCode = Schema.decodeUnknownOption(
  Schema.Struct({ code: Schema.String })
);

const CONSOLE_METHODS = ["debug", "error", "info", "log", "warn"] as const;

const withConsoleOutput = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      CONSOLE_METHODS.map((method) => vi.spyOn(console, method))
    ),
    (spies) =>
      effect.pipe(
        Effect.map((result) => {
          const printed = spies.flatMap((spy) =>
            spy.mock.calls.map((args) =>
              formatWithOptions({ depth: 10 }, ...args)
            )
          );

          return [result, printed.join("\n")] as const;
        })
      ),
    (spies) =>
      Effect.sync(() => {
        for (const spy of spies) {
          spy.mockRestore();
        }
      })
  );

const Session = Schema.NullOr(
  Schema.Struct({
    user: Schema.Struct({
      email: Schema.String,
      id: Schema.String,
      twoFactorEnabled: Schema.NullOr(Schema.Boolean),
    }),
  })
);

const EnableTwoFactorResponse = Schema.Struct({
  backupCodes: Schema.Array(Schema.String),
  method: Schema.Literal("totp"),
  totpURI: Schema.String,
});

const TwoFactorRedirectResponse = Schema.Struct({
  twoFactorMethods: Schema.Array(Schema.String),
  twoFactorRedirect: Schema.Literal(true),
});

const BackupCodesResponse = Schema.Struct({
  backupCodes: Schema.Array(Schema.String),
  status: Schema.Literal(true),
});

const ListedSession = Schema.Struct({
  id: Schema.String,
  ipAddress: Schema.NullOr(Schema.String),
  token: Schema.String,
  userAgent: Schema.NullOr(Schema.String),
});

const ListedSessionsResponse = Schema.Array(ListedSession);

const SocialSignInResponse = Schema.Struct({
  redirect: Schema.Boolean,
  url: Schema.String,
});

const SignUpResponse = Schema.Struct({
  token: Schema.NullOr(Schema.String),
  user: Schema.Struct({
    email: Schema.String,
    name: Schema.String,
  }),
});

const URL_IN_EMAIL = /https?:\/\/\S+/u;

const linkInEmailsFor = (email: string, subject: string) =>
  Effect.gen(function* findEmailLink() {
    const outbox = yield* SystemMailerOutbox;
    const sent = yield* outbox.sent;

    const match = sent.findLast(
      (item) => item.to === email && item.subject === subject
    );

    return match?.text.match(URL_IN_EMAIL)?.[0];
  });

const assertRetryAfterInRange = (response: Response, maxSeconds: number) => {
  const raw =
    response.headers.get("retry-after") ??
    response.headers.get("x-retry-after");

  assert.isNotNull(raw, "Expected Retry-After or X-Retry-After header");

  const seconds = Number(raw);

  assert.isTrue(Number.isFinite(seconds));
  assert.isAbove(seconds, 0);
  assert.isAtMost(seconds, maxSeconds);
};

const emailSha256 = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex");

const signGoogleIdToken = (
  privateKey: ReturnType<typeof generateKeyPairSync>["privateKey"],
  claims: {
    readonly aud: string;
    readonly email: string;
    readonly email_verified: boolean;
    readonly name: string;
    readonly sub: string;
  }
) => {
  const nowSeconds = Math.floor(Date.now() / 1000);

  const header = Buffer.from(
    JSON.stringify({ alg: "RS256", kid: "test-google-kid", typ: "JWT" })
  ).toString("base64url");

  const payload = Buffer.from(
    JSON.stringify({
      ...claims,
      exp: nowSeconds + 3600,
      iat: nowSeconds,
      iss: "https://accounts.google.com",
    })
  ).toString("base64url");

  const signingInput = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");

  signer.update(signingInput);

  const signature = signer.sign(privateKey).toString("base64url");

  return `${signingInput}.${signature}`;
};

const enrolledTwoFactorAccount = Effect.gen(
  function* enrolledTwoFactorAccount() {
    const account = yield* signedInAccount;

    const enabled = yield* send("POST", "/api/auth/two-factor/enable", {
      body: { password: PASSWORD },
      headers: { cookie: account.cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(enabled.status, 200);

    const enrolment = yield* Effect.promise(() => enabled.json()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(EnableTwoFactorResponse))
    );

    const verified = yield* send("POST", "/api/auth/two-factor/verify-totp", {
      body: { code: totpFromUri(enrolment.totpURI) },
      headers: { cookie: account.cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(verified.status, 200);

    return {
      backupCodes: enrolment.backupCodes,
      cookie: activeCookies(verified),
      email: account.email,
      totpURI: enrolment.totpURI,
    };
  }
);

const signInWithForm = (email: string, password: string, ip: string) =>
  Effect.gen(function* signInWithFormBody() {
    const fetch = yield* AppFetch;

    return yield* Effect.promise(() =>
      fetch(`${APP_URL}/api/auth/sign-in/email`, {
        body: new URLSearchParams({ email, password }),
        headers: { origin: APP_URL, [TRUSTED_IP_HEADER]: ip },
        method: "POST",
      })
    );
  });

const sessionFor = (cookie: string) =>
  Effect.gen(function* readSession() {
    const response = yield* send("GET", "/api/auth/get-session", {
      headers: { cookie },
    });

    return yield* Effect.promise(() => response.json()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Session))
    );
  });

layer(TestApp, { timeout: "2 minutes" })("authentication", (test) => {
  test.effect(
    "returns 404 for every Better Auth endpoint Mailquilt doesn't use",
    () =>
      Effect.gen(function* outsideAllowList() {
        const unused = betterAuthEndpoints().filter(
          ({ method, path }) =>
            !ENDPOINTS_MAILQUILT_USES.has(`${method} ${path}`)
        );

        assert.isAbove(unused.length, 0);

        for (const { method, path } of unused) {
          const response = yield* send(
            method,
            `/api/auth${path.replaceAll(/:\w+/gu, "x")}`,
            method === "GET" ? {} : { body: {} }
          );

          assert.strictEqual(response.status, 404, `${method} ${path}`);
        }
      })
  );

  test.effect(
    "blocks sign-in until the email is verified through the System Mailer",
    () =>
      Effect.gen(function* verification() {
        const email = uniqueEmail();

        assert.strictEqual((yield* signUp(email)).status, 200);

        const unverified = yield* signIn(email, PASSWORD, uniqueIp());

        assert.strictEqual(unverified.status, 403);
        assert.strictEqual(sessionCookie(unverified), "");

        const link = yield* verificationLinkFor(email);

        assert.isDefined(link);
        assert.isTrue(link.startsWith(`${APP_URL}/api/auth/verify-email?`));

        const verified = yield* send("GET", link.slice(APP_URL.length));

        assert.strictEqual(verified.status, 302);

        const signedIn = yield* signIn(email, PASSWORD, uniqueIp());
        const cookie = sessionCookie(signedIn);

        assert.strictEqual(signedIn.status, 200);
        assert.strictEqual((yield* sessionFor(cookie))?.user.email, email);

        const signedOut = yield* send("POST", "/api/auth/sign-out", {
          body: {},
          headers: { cookie },
        });

        assert.strictEqual(signedOut.status, 200);
        assert.isNull(yield* sessionFor(cookie));
      })
  );

  test.effect(
    "refuses a signed-in change from another site, such as a sign-out, and keeps the session",
    () =>
      Effect.gen(function* crossSiteSignOut() {
        const cookie = yield* signedInPerson;

        const signedOut = yield* send("POST", "/api/auth/sign-out", {
          body: {},
          headers: { cookie, origin: OTHER_SITE },
        });

        assert.strictEqual(signedOut.status, 403);
        assert.isNotNull(yield* sessionFor(cookie));
      })
  );

  test.effect(
    "sends a person back only to this Mailquilt after signing in",
    () =>
      Effect.gen(function* callbackUrls() {
        const email = uniqueEmail();
        yield* signUp(email);
        const link = yield* verificationLinkFor(email);
        yield* send("GET", (link ?? "").slice(APP_URL.length));

        const elsewhere = yield* send("POST", "/api/auth/sign-in/email", {
          body: { callbackURL: `${OTHER_SITE}/`, email, password: PASSWORD },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(elsewhere.status, 403);
        assert.strictEqual(sessionCookie(elsewhere), "");

        const here = yield* send("POST", "/api/auth/sign-in/email", {
          body: { callbackURL: `${APP_URL}/`, email, password: PASSWORD },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(here.status, 200);
      })
  );

  test.effect(
    "limits sign-in to 5 a minute per IP address, ignoring a forged X-Forwarded-For",
    () =>
      Effect.gen(function* perIp() {
        const ip = uniqueIp();

        for (let attempt = 1; attempt <= 5; attempt += 1) {
          const response = yield* signIn(uniqueEmail(), "wrong password", ip, {
            "x-forwarded-for": `203.0.113.${attempt}`,
          });

          assert.strictEqual(response.status, 401);
        }

        const forged = yield* signIn(uniqueEmail(), "wrong password", ip, {
          "x-forwarded-for": "203.0.113.99",
        });

        assert.strictEqual(forged.status, 429);
        assertRetryAfterInRange(forged, 60);

        const otherClient = yield* signIn(
          uniqueEmail(),
          "wrong password",
          uniqueIp()
        );

        assert.strictEqual(otherClient.status, 401);

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update rate_limits
          set reset_at = reset_at - interval '61 seconds'
          where key like ${`%${ip}%`}
        `;

        const afterWindow = yield* signIn(uniqueEmail(), "wrong password", ip);

        assert.strictEqual(afterWindow.status, 401);
      })
  );

  test.effect("limits sign-in to 20 an hour per account, from any IP", () =>
    Effect.gen(function* perAccount() {
      const email = uniqueEmail();

      const allowed = yield* Effect.forEach(
        Array.from({ length: 20 }, uniqueIp),
        (ip) => signIn(email, "wrong password", ip),
        { concurrency: "unbounded" }
      );

      assert.deepStrictEqual(
        allowed.map((response) => response.status),
        Array.from({ length: 20 }, () => 401)
      );

      const limited = yield* signIn(
        email.toUpperCase(),
        "wrong password",
        uniqueIp()
      );

      const limitedForm = yield* signInWithForm(
        email,
        "wrong password",
        uniqueIp()
      );

      assert.strictEqual(limited.status, 429);
      assertRetryAfterInRange(limited, 3600);
      assert.strictEqual(limitedForm.status, 429);
      assertRetryAfterInRange(limitedForm, 3600);

      const sql = yield* SqlClient.SqlClient;

      yield* sql`
        update rate_limits
        set reset_at = reset_at - interval '61 minutes'
        where key like ${`%:${emailSha256(email)}`}
      `;

      const afterWindow = yield* signIn(email, "wrong password", uniqueIp());

      assert.strictEqual(afterWindow.status, 401);
    })
  );

  test.effect(
    "accepts an account email exactly when Better Auth signs in with it",
    () =>
      Effect.gen(function* accountEmailRule() {
        for (const email of ACCOUNT_EMAILS) {
          const response = yield* signIn(email, "wrong password", uniqueIp());
          const betterAuthSignsIn = response.status !== 400;

          assert.strictEqual(
            Schema.is(EmailAddress)(email),
            betterAuthSignsIn,
            email
          );
          assert.isTrue(Schema.is(MailAddress)(email), email);
        }
      })
  );

  test.effect("never logs the address when two sign-ups for it race", () =>
    Effect.gen(function* racingSignUps() {
      const email = uniqueEmail();
      const sql = yield* SqlClient.SqlClient;

      const blockedUserInserts = sql<{ readonly count: number }>`
        select count(*)::int as count from pg_locks
        where relation = 'users'::regclass
          and mode = 'RowExclusiveLock'
          and not granted
      `.pipe(Effect.map(([row]) => row?.count ?? 0));

      // WARNING: the lock holds every insert until all three sign-ups have found the address free, so two of them always fail on the unique index.
      const racing = yield* sql.withTransaction(
        Effect.gen(function* holdUserInserts() {
          yield* sql`lock table users in share mode`;

          const signUps = yield* withConsoleOutput(
            Effect.all(
              Array.from({ length: SIGN_UPS }, () => signUp(email)),
              { concurrency: "unbounded" }
            )
          ).pipe(Effect.forkDetach);

          yield* blockedUserInserts.pipe(
            Effect.repeat({ until: (count) => count === SIGN_UPS })
          );

          return signUps;
        })
      );

      const [responses, output] = yield* Fiber.join(racing);

      const codes = yield* pipe(
        responses,
        Effect.forEach((response) =>
          Effect.promise(() => response.json()).pipe(
            Effect.map((body) => Option.getOrNull(decodeErrorCode(body)))
          )
        )
      );

      assert.isTrue(
        codes.some((body) => body?.code === "FAILED_TO_CREATE_USER"),
        "no two sign-ups reached the insert at once"
      );
      assert.include(output, "Failed to create user");
      assert.include(output, "UniqueViolation");
      assert.notInclude(output, email);
      assert.notInclude(output, "already exists");
    })
  );

  test.effect(
    "doesn't count sign-ins the per-IP limit stopped against the account",
    () =>
      Effect.gen(function* stoppedByIp() {
        const email = uniqueEmail();
        const ip = uniqueIp();

        for (let attempt = 1; attempt <= 25; attempt += 1) {
          yield* signIn(email, "wrong password", ip);
        }

        const fromAnotherIp = yield* signIn(
          email,
          "wrong password",
          uniqueIp()
        );

        assert.strictEqual(fromAnotherIp.status, 401);
      })
  );

  test.effect(
    "refuses a sign-in body larger than 64 KiB without reading it",
    () =>
      Effect.gen(function* oversizedBody() {
        const response = yield* signIn(
          uniqueEmail(),
          "x".repeat(65 * 1024),
          uniqueIp()
        );

        assert.strictEqual(response.status, 413);
      })
  );

  test.effect(
    "validates two-factor enrolment requests and keeps sign-in open until verified",
    () =>
      Effect.gen(function* validateTwoFactorEnrolment() {
        const { cookie, email } = yield* signedInAccount;

        const wrongPassword = yield* send(
          "POST",
          "/api/auth/two-factor/enable",
          {
            body: { password: "wrong password" },
            headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(wrongPassword.status, 400);

        const otpMethod = yield* send("POST", "/api/auth/two-factor/enable", {
          body: { method: "otp", password: PASSWORD },
          headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(otpMethod.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => otpMethod.json()))
          )?.code,
          "OTP_NOT_CONFIGURED"
        );

        const firstEnable = yield* send("POST", "/api/auth/two-factor/enable", {
          body: { password: PASSWORD },
          headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(firstEnable.status, 200);

        const firstEnrolment = yield* Effect.promise(() =>
          firstEnable.json()
        ).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(EnableTwoFactorResponse))
        );

        assert.isTrue(
          firstEnrolment.totpURI.startsWith("otpauth://totp/Mailquilt:")
        );
        assert.lengthOf(firstEnrolment.backupCodes, 10);

        assert.strictEqual(
          (yield* sessionFor(cookie))?.user.twoFactorEnabled,
          false
        );

        const signInBeforeVerify = yield* signIn(email, PASSWORD, uniqueIp());

        assert.strictEqual(signInBeforeVerify.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(signInBeforeVerify)))?.user.email,
          email
        );
      })
  );

  test.effect(
    "rotates an unverified TOTP secret, encrypts secrets at rest, and rejects re-enrolment",
    () =>
      Effect.gen(function* verifyAndEncryptTwoFactorSecrets() {
        const { cookie } = yield* signedInAccount;

        const firstEnable = yield* send("POST", "/api/auth/two-factor/enable", {
          body: { password: PASSWORD },
          headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(firstEnable.status, 200);

        const firstEnrolment = yield* Effect.promise(() =>
          firstEnable.json()
        ).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(EnableTwoFactorResponse))
        );

        const secondEnable = yield* send(
          "POST",
          "/api/auth/two-factor/enable",
          {
            body: { password: PASSWORD },
            headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(secondEnable.status, 200);

        const enrolment = yield* Effect.promise(() => secondEnable.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(EnableTwoFactorResponse))
        );

        assert.notStrictEqual(enrolment.totpURI, firstEnrolment.totpURI);

        const wrongVerify = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: wrongTotpForUri(enrolment.totpURI) },
            headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(wrongVerify.status, 401);
        assert.strictEqual(
          (yield* sessionFor(cookie))?.user.twoFactorEnabled,
          false
        );

        const verified = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(enrolment.totpURI) },
            headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(verified.status, 200);

        const verifiedCookie = activeCookies(verified);
        const verifiedSession = yield* sessionFor(verifiedCookie);

        assert.strictEqual(verifiedSession?.user.twoFactorEnabled, true);

        const sql = yield* SqlClient.SqlClient;

        const [stored] = yield* sql<{
          readonly backup_codes: string;
          readonly secret: string;
        }>`
          select secret, backup_codes from two_factors
          where user_id = ${verifiedSession?.user.id ?? ""}
        `;

        assert.isDefined(stored);

        const rawSecret =
          new URL(enrolment.totpURI).searchParams.get("secret") ?? "";

        assert.notInclude(stored.secret, rawSecret);
        assert.notInclude(
          stored.secret,
          decodeBase32(rawSecret).toString("utf-8")
        );

        for (const code of enrolment.backupCodes) {
          assert.notInclude(stored.backup_codes, code);
        }

        const alreadyEnabled = yield* send(
          "POST",
          "/api/auth/two-factor/enable",
          {
            body: { password: PASSWORD },
            headers: {
              cookie: verifiedCookie,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(alreadyEnabled.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => alreadyEnabled.json()))
          )?.code,
          "TOTP_ALREADY_ENABLED"
        );
      })
  );

  test.effect(
    "requires the second factor to complete sign-in once TOTP is enrolled",
    () =>
      Effect.gen(function* requireSecondFactorOnSignIn() {
        const { email, totpURI } = yield* enrolledTwoFactorAccount;

        const passwordStep = yield* signIn(email, PASSWORD, uniqueIp());

        assert.strictEqual(passwordStep.status, 200);

        const challengeBody = yield* Effect.promise(() =>
          passwordStep.json()
        ).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(TwoFactorRedirectResponse))
        );

        assert.deepStrictEqual(challengeBody.twoFactorMethods, ["totp"]);

        const twoFactorCookieHeader = passwordStep.headers
          .getSetCookie()
          .find((header) => header.includes("mailquilt.two_factor="));

        assert.isDefined(twoFactorCookieHeader);
        assert.include(twoFactorCookieHeader.toLowerCase(), "httponly");
        assert.include(twoFactorCookieHeader.toLowerCase(), "secure");
        assert.include(twoFactorCookieHeader.toLowerCase(), "samesite=lax");

        const challengeCookie = activeCookies(passwordStep);

        assert.isNull(yield* sessionFor(challengeCookie));

        const clientBeforeSecondFactor =
          yield* clientWithCookie(challengeCookie);

        const denied = yield* clientBeforeSecondFactor.organizations
          .list()
          .pipe(Effect.flip);

        assert.strictEqual(denied._tag, "SignInRequired");

        const wrongSecondFactor = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: wrongTotpForUri(totpURI) },
            headers: {
              cookie: challengeCookie,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(wrongSecondFactor.status, 401);
        assert.isNull(yield* sessionFor(challengeCookie));

        const completed = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(totpURI) },
            headers: {
              cookie: challengeCookie,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(completed.status, 200);

        const signedInCookie = activeCookies(completed);

        assert.strictEqual(
          (yield* sessionFor(signedInCookie))?.user.email,
          email
        );

        const signedInApi = yield* clientWithCookie(signedInCookie);
        assert.deepStrictEqual(yield* signedInApi.organizations.list(), []);

        const replay = yield* send("POST", "/api/auth/two-factor/verify-totp", {
          body: { code: totpFromUri(totpURI) },
          headers: {
            cookie: challengeCookie,
            [TRUSTED_IP_HEADER]: uniqueIp(),
          },
        });

        assert.strictEqual(replay.status, 401);
      })
  );

  test.effect(
    "lets a backup code complete sign-in once and rejects reuse",
    () =>
      Effect.gen(function* backupCodesSingleUse() {
        const { backupCodes: initialCodes, email } =
          yield* enrolledTwoFactorAccount;

        const firstCode = initialCodes[0] ?? assert.fail();
        const secondCode = initialCodes[1] ?? assert.fail();

        const firstChallenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        const wrongCode = yield* send(
          "POST",
          "/api/auth/two-factor/verify-backup-code",
          {
            body: { code: "00000-00000" },
            headers: {
              cookie: firstChallenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(wrongCode.status, 401);
        assert.isNull(yield* sessionFor(firstChallenge));

        const firstUse = yield* send(
          "POST",
          "/api/auth/two-factor/verify-backup-code",
          {
            body: { code: firstCode },
            headers: {
              cookie: firstChallenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(firstUse.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(firstUse)))?.user.email,
          email
        );

        const secondChallenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        const reused = yield* send(
          "POST",
          "/api/auth/two-factor/verify-backup-code",
          {
            body: { code: firstCode },
            headers: {
              cookie: secondChallenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(reused.status, 401);
        assert.isNull(yield* sessionFor(secondChallenge));

        const anotherCode = yield* send(
          "POST",
          "/api/auth/two-factor/verify-backup-code",
          {
            body: { code: secondCode },
            headers: {
              cookie: secondChallenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(anotherCode.status, 200);
      })
  );

  test.effect(
    "keeps existing backup codes when regeneration fails password verification",
    () =>
      Effect.gen(function* backupCodesRegenerationRequiresPassword() {
        const {
          backupCodes: initialCodes,
          cookie,
          email,
        } = yield* enrolledTwoFactorAccount;

        const existingCode = initialCodes[0] ?? assert.fail();

        const wrongPasswordRegen = yield* send(
          "POST",
          "/api/auth/two-factor/generate-backup-codes",
          {
            body: { password: "wrong password" },
            headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(wrongPasswordRegen.status, 400);

        const afterFailedRegenChallenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        const originalStillUsable = yield* send(
          "POST",
          "/api/auth/two-factor/verify-backup-code",
          {
            body: { code: existingCode },
            headers: {
              cookie: afterFailedRegenChallenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(originalStillUsable.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(originalStillUsable)))?.user.email,
          email
        );
      })
  );

  test.effect(
    "replaces old backup codes with a fresh set when regenerated",
    () =>
      Effect.gen(function* regenerateBackupCodes() {
        const {
          backupCodes: initialCodes,
          cookie,
          email,
        } = yield* enrolledTwoFactorAccount;

        const unusedOldCode = initialCodes[0] ?? assert.fail();

        const regenerated = yield* send(
          "POST",
          "/api/auth/two-factor/generate-backup-codes",
          {
            body: { password: PASSWORD },
            headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(regenerated.status, 200);

        const { backupCodes: newCodes } = yield* Effect.promise(() =>
          regenerated.json()
        ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(BackupCodesResponse)));

        assert.lengthOf(newCodes, 10);

        const challenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        const oldRejected = yield* send(
          "POST",
          "/api/auth/two-factor/verify-backup-code",
          {
            body: { code: unusedOldCode },
            headers: {
              cookie: challenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(oldRejected.status, 401);

        const newAccepted = yield* send(
          "POST",
          "/api/auth/two-factor/verify-backup-code",
          {
            body: { code: newCodes[0] ?? assert.fail() },
            headers: {
              cookie: challenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(newAccepted.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(newAccepted)))?.user.email,
          email
        );
      })
  );

  test.effect(
    "disables two-factor sign-in with the password, refusing cross-site requests",
    () =>
      Effect.gen(function* disableTwoFactor() {
        const { cookie, email } = yield* enrolledTwoFactorAccount;

        const crossSite = yield* send("POST", "/api/auth/two-factor/disable", {
          body: { password: PASSWORD },
          headers: {
            cookie,
            origin: OTHER_SITE,
            [TRUSTED_IP_HEADER]: uniqueIp(),
          },
        });

        assert.strictEqual(crossSite.status, 403);
        assert.strictEqual(
          (yield* sessionFor(cookie))?.user.twoFactorEnabled,
          true
        );

        const wrongPassword = yield* send(
          "POST",
          "/api/auth/two-factor/disable",
          {
            body: { password: "wrong password" },
            headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(wrongPassword.status, 400);
        assert.strictEqual(
          (yield* sessionFor(cookie))?.user.twoFactorEnabled,
          true
        );

        const disabled = yield* send("POST", "/api/auth/two-factor/disable", {
          body: { password: PASSWORD },
          headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(disabled.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(disabled)))?.user.twoFactorEnabled,
          false
        );

        const directSignIn = yield* signIn(email, PASSWORD, uniqueIp());

        assert.strictEqual(directSignIn.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(directSignIn)))?.user.email,
          email
        );
      })
  );

  test.effect(
    "rate-limits two-factor verification per IP and locks the account after 10 failed tries",
    () =>
      Effect.gen(function* twoFactorLimits() {
        const startMs = Date.now();
        vi.useFakeTimers({ now: startMs, toFake: ["Date"] });

        const { email, totpURI } = yield* enrolledTwoFactorAccount;
        const wrongCode = wrongTotpForUri(totpURI);

        const firstChallenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        const ip = uniqueIp();

        for (let attempt = 1; attempt <= 3; attempt += 1) {
          const response = yield* send(
            "POST",
            "/api/auth/two-factor/verify-totp",
            {
              body: { code: wrongCode },
              headers: {
                cookie: firstChallenge,
                [TRUSTED_IP_HEADER]: ip,
                "x-forwarded-for": `203.0.113.${attempt}`,
              },
            }
          );

          assert.strictEqual(response.status, 401);
        }

        const ipLimited = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: wrongCode },
            headers: {
              cookie: firstChallenge,
              [TRUSTED_IP_HEADER]: ip,
              "x-forwarded-for": "203.0.113.99",
            },
          }
        );

        assert.strictEqual(ipLimited.status, 429);

        for (let attempt = 4; attempt <= 5; attempt += 1) {
          const response = yield* send(
            "POST",
            "/api/auth/two-factor/verify-totp",
            {
              body: { code: wrongCode },
              headers: {
                cookie: firstChallenge,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(response.status, 401);
        }

        const challengeExhausted = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: wrongCode },
            headers: {
              cookie: firstChallenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(challengeExhausted.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(
              yield* Effect.promise(() => challengeExhausted.json())
            )
          )?.code,
          "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"
        );

        const secondChallenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        for (let attempt = 6; attempt <= 10; attempt += 1) {
          const response = yield* send(
            "POST",
            "/api/auth/two-factor/verify-totp",
            {
              body: { code: wrongCode },
              headers: {
                cookie: secondChallenge,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(response.status, 401);
        }

        const lockedAtMs = Date.now();
        const lockoutMs = 15 * 60 * 1000;

        const thirdChallenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        const locked = yield* send("POST", "/api/auth/two-factor/verify-totp", {
          body: { code: totpFromUri(totpURI) },
          headers: {
            cookie: thirdChallenge,
            [TRUSTED_IP_HEADER]: uniqueIp(),
          },
        });

        assert.strictEqual(locked.status, 429);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => locked.json()))
          )?.code,
          "ACCOUNT_TEMPORARILY_LOCKED"
        );
        assert.isNull(yield* sessionFor(activeCookies(locked)));

        vi.setSystemTime(lockedAtMs + lockoutMs - 1000);

        const beforeExpiryChallenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        const stillLocked = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(totpURI) },
            headers: {
              cookie: beforeExpiryChallenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(stillLocked.status, 429);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => stillLocked.json()))
          )?.code,
          "ACCOUNT_TEMPORARILY_LOCKED"
        );
        assert.isNull(yield* sessionFor(activeCookies(stillLocked)));

        vi.setSystemTime(lockedAtMs + lockoutMs);

        const afterExpiryChallenge = activeCookies(
          yield* signIn(email, PASSWORD, uniqueIp())
        );

        const unlocked = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(totpURI) },
            headers: {
              cookie: afterExpiryChallenge,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(unlocked.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(unlocked)))?.user.email,
          email
        );
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            vi.useRealTimers();
          })
        )
      )
  );

  test.effect(
    "signs in with a single-use magic link via System Mailer and hashes the token at rest",
    () =>
      Effect.gen(function* magicLinkSignIn() {
        const { email } = yield* signedInAccount;

        const requested = yield* send("POST", "/api/auth/sign-in/magic-link", {
          body: { callbackURL: `${APP_URL}/`, email },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(requested.status, 200);

        const link = yield* linkInEmailsFor(email, MAGIC_LINK_EMAIL_SUBJECT);

        assert.isDefined(link);
        assert.isTrue(
          link.startsWith(`${APP_URL}/api/auth/magic-link/verify?`)
        );

        const rawToken = new URL(link).searchParams.get("token") ?? "";

        assert.isAbove(rawToken.length, 0);

        const sql = yield* SqlClient.SqlClient;

        const storedRows = yield* sql<{ readonly identifier: string }>`
          select identifier from verifications
          where identifier like 'magic-link:%'
        `;

        assert.isAbove(storedRows.length, 0);
        assert.isTrue(
          storedRows.every((row) => !row.identifier.includes(rawToken))
        );

        const untrusted = yield* send(
          "GET",
          `/api/auth/magic-link/verify?token=${encodeURIComponent(rawToken)}&callbackURL=${encodeURIComponent(`${OTHER_SITE}/`)}`,
          { headers: { [TRUSTED_IP_HEADER]: uniqueIp() } }
        );

        assert.strictEqual(untrusted.status, 403);
        assert.strictEqual(sessionCookie(untrusted), "");

        const verified = yield* send("GET", link.slice(APP_URL.length), {
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(verified.status, 302);

        const cookie = activeCookies(verified);

        assert.strictEqual((yield* sessionFor(cookie))?.user.email, email);

        const replayed = yield* send("GET", link.slice(APP_URL.length), {
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(replayed.status, 302);

        const replayedLocation = new URL(
          replayed.headers.get("location") ?? "",
          APP_URL
        );

        assert.strictEqual(replayedLocation.origin, new URL(APP_URL).origin);
        assert.strictEqual(replayedLocation.pathname, "/sign-in");
        assert.strictEqual(
          replayedLocation.searchParams.get("error"),
          "INVALID_TOKEN"
        );
        assert.strictEqual(activeCookies(replayed), "");
      })
  );

  test.effect(
    "returns PASSWORD_NOT_SET when a passwordless magic-link account attempts to enable two-factor authentication",
    () =>
      Effect.gen(function* passwordlessTwoFactorEnable() {
        const email = uniqueEmail();

        const requested = yield* send("POST", "/api/auth/sign-in/magic-link", {
          body: { callbackURL: `${APP_URL}/`, email },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(requested.status, 200);

        const link = yield* linkInEmailsFor(email, MAGIC_LINK_EMAIL_SUBJECT);

        assert.isDefined(link);

        const verified = yield* send("GET", link.slice(APP_URL.length), {
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(verified.status, 302);

        const cookie = activeCookies(verified);

        assert.strictEqual((yield* sessionFor(cookie))?.user.email, email);

        const refused = yield* send("POST", "/api/auth/two-factor/enable", {
          body: { password: "not-a-real-password" },
          headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(refused.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => refused.json()))
          )?.code,
          "PASSWORD_NOT_SET"
        );
      })
  );

  test.effect(
    "requires the second factor before magic-link sign-in grants a session for an enrolled user",
    () =>
      Effect.gen(function* magicLinkRequiresTwoFactor() {
        const { email, totpURI } = yield* enrolledTwoFactorAccount;

        const requestedWithCallback = yield* send(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { callbackURL: `${APP_URL}/`, email },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(requestedWithCallback.status, 200);

        const callbackLink = yield* linkInEmailsFor(
          email,
          MAGIC_LINK_EMAIL_SUBJECT
        );

        assert.isDefined(callbackLink);

        const redirected = yield* send(
          "GET",
          callbackLink.slice(APP_URL.length),
          {
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(redirected.status, 302);
        assert.strictEqual(
          redirected.headers.get("location"),
          `${APP_URL}/sign-in?twoFactorRedirect=true`
        );

        const redirectCookies = activeCookies(redirected);

        assert.isNull(yield* sessionFor(redirectCookies));

        const requestedJson = yield* send(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { email },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(requestedJson.status, 200);

        const jsonLink = yield* linkInEmailsFor(
          email,
          MAGIC_LINK_EMAIL_SUBJECT
        );

        assert.isDefined(jsonLink);

        const rawJsonToken = new URL(jsonLink).searchParams.get("token") ?? "";

        const verified = yield* send(
          "GET",
          `/api/auth/magic-link/verify?token=${encodeURIComponent(rawJsonToken)}`,
          {
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(verified.status, 200);

        const challenge = yield* Effect.promise(() => verified.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(TwoFactorRedirectResponse))
        );

        assert.strictEqual(challenge.twoFactorRedirect, true);
        assert.deepStrictEqual(challenge.twoFactorMethods, ["totp"]);

        const pendingCookies = activeCookies(verified);

        assert.isNull(yield* sessionFor(pendingCookies));

        const completed = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(totpURI) },
            headers: {
              cookie: pendingCookies,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(completed.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(completed)))?.user.email,
          email
        );
      })
  );

  test.effect(
    "rate-limits magic link requests to 3 per hour per email across IPs",
    () =>
      Effect.gen(function* magicLinkRateLimit() {
        const email = uniqueEmail();

        for (let attempt = 1; attempt <= 3; attempt += 1) {
          const response = yield* send("POST", "/api/auth/sign-in/magic-link", {
            body: { email },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          });

          assert.strictEqual(response.status, 200);
        }

        const limited = yield* send("POST", "/api/auth/sign-in/magic-link", {
          body: { email: email.toUpperCase() },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(limited.status, 429);
        assertRetryAfterInRange(limited, 3600);

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update rate_limits
          set reset_at = reset_at - interval '61 minutes'
          where key like ${`%:${emailSha256(email)}`}
        `;

        const afterWindow = yield* send(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { email },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(afterWindow.status, 200);
      })
  );

  test.effect(
    "rate-limits verification email requests to 3 per hour per email across IPs",
    () =>
      Effect.gen(function* verificationEmailRateLimit() {
        const email = uniqueEmail();
        const signedUp = yield* signUp(email);

        assert.strictEqual(signedUp.status, 200);

        for (let attempt = 1; attempt <= 2; attempt += 1) {
          const response = yield* send(
            "POST",
            "/api/auth/send-verification-email",
            {
              body: { email },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }
          );

          assert.strictEqual(response.status, 200);
        }

        const limited = yield* send(
          "POST",
          "/api/auth/send-verification-email",
          {
            body: { email: email.toUpperCase() },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(limited.status, 429);
        assertRetryAfterInRange(limited, 3600);

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update rate_limits
          set reset_at = reset_at - interval '61 minutes'
          where key like ${`%:${emailSha256(email)}`}
        `;

        const afterWindow = yield* send(
          "POST",
          "/api/auth/send-verification-email",
          {
            body: { email },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(afterWindow.status, 200);
      })
  );

  test.effect("does not reveal whether an account exists on sign-in", () =>
    Effect.gen(function* nonEnumeratingSignIn() {
      const verifiedEmail = uniqueEmail();
      yield* signUp(verifiedEmail);

      const verificationLink = yield* verificationLinkFor(verifiedEmail);

      if (verificationLink === undefined) {
        return yield* Effect.die(new Error("No verification email was sent"));
      }

      yield* send("GET", verificationLink.slice(APP_URL.length));

      const unverifiedEmail = uniqueEmail();
      yield* signUp(unverifiedEmail);
      const missingEmail = uniqueEmail();

      const [wrongForVerified, wrongForUnverified, wrongForMissing] =
        yield* Effect.all([
          signIn(verifiedEmail, "wrong password", uniqueIp()),
          signIn(unverifiedEmail, "wrong password", uniqueIp()),
          signIn(missingEmail, "wrong password", uniqueIp()),
        ]);

      assert.strictEqual(wrongForVerified.status, 401);
      assert.strictEqual(wrongForUnverified.status, 401);
      assert.strictEqual(wrongForMissing.status, 401);

      const [bodyVerified, bodyUnverified, bodyMissing] = yield* Effect.all([
        Effect.promise(() => wrongForVerified.text()),
        Effect.promise(() => wrongForUnverified.text()),
        Effect.promise(() => wrongForMissing.text()),
      ]);

      assert.strictEqual(bodyVerified, bodyMissing);
      assert.strictEqual(bodyUnverified, bodyMissing);
    })
  );

  test.effect(
    "does not reveal whether an account exists on password reset, and rate-limits resets to 3 per hour per email",
    () =>
      Effect.gen(function* nonEnumeratingPasswordReset() {
        const verified = yield* signedInAccount;
        const missingEmail = uniqueEmail();

        const resetExisting = yield* send(
          "POST",
          "/api/auth/request-password-reset",
          {
            body: {
              email: verified.email,
              redirectTo: `${APP_URL}/reset-password`,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        const resetMissing = yield* send(
          "POST",
          "/api/auth/request-password-reset",
          {
            body: {
              email: missingEmail,
              redirectTo: `${APP_URL}/reset-password`,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(resetExisting.status, 200);
        assert.strictEqual(resetMissing.status, 200);
        assert.strictEqual(
          yield* Effect.promise(() => resetExisting.text()),
          yield* Effect.promise(() => resetMissing.text())
        );

        const resetLink = yield* linkInEmailsFor(
          verified.email,
          PASSWORD_RESET_EMAIL_SUBJECT
        );

        const missingResetLink = yield* linkInEmailsFor(
          missingEmail,
          PASSWORD_RESET_EMAIL_SUBJECT
        );

        assert.isDefined(resetLink);
        assert.isUndefined(missingResetLink);

        const callback = yield* send("GET", resetLink.slice(APP_URL.length), {
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(callback.status, 302);

        const location = callback.headers.get("location") ?? "";
        const resetToken = new URL(location).searchParams.get("token") ?? "";

        assert.isAbove(resetToken.length, 0);

        const newPassword = "a brand new strong passphrase";

        assert.isNotNull(yield* sessionFor(verified.cookie));

        const reset = yield* send("POST", "/api/auth/reset-password", {
          body: { newPassword, token: resetToken },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(reset.status, 200);
        assert.isNull(yield* sessionFor(verified.cookie));

        const oldRejected = yield* signIn(verified.email, PASSWORD, uniqueIp());

        const newAccepted = yield* signIn(
          verified.email,
          newPassword,
          uniqueIp()
        );

        assert.strictEqual(oldRejected.status, 401);
        assert.strictEqual(newAccepted.status, 200);

        for (let attempt = 2; attempt <= 3; attempt += 1) {
          const allowed = yield* send(
            "POST",
            "/api/auth/request-password-reset",
            {
              body: { email: missingEmail },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }
          );

          assert.strictEqual(allowed.status, 200);
        }

        const resetLimited = yield* send(
          "POST",
          "/api/auth/request-password-reset",
          {
            body: { email: missingEmail.toUpperCase() },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(resetLimited.status, 429);
        assertRetryAfterInRange(resetLimited, 3600);

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update rate_limits
          set reset_at = reset_at - interval '61 minutes'
          where key like ${`%:${emailSha256(missingEmail)}`}
        `;

        const afterResetWindow = yield* send(
          "POST",
          "/api/auth/request-password-reset",
          {
            body: { email: missingEmail },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(afterResetWindow.status, 200);
      })
  );

  test.effect(
    "lists active sessions and revokes individual or other sessions without affecting another user",
    () =>
      Effect.gen(function* sessionManagement() {
        const unauthenticated = yield* send("GET", "/api/auth/list-sessions");

        assert.strictEqual(unauthenticated.status, 401);

        const account = yield* signedInAccount;

        const secondSignIn = yield* signIn(
          account.email,
          PASSWORD,
          uniqueIp(),
          { "user-agent": "Mailquilt-Second-Browser/1.0" }
        );

        const thirdSignIn = yield* signIn(account.email, PASSWORD, uniqueIp(), {
          "user-agent": "Mailquilt-Third-Browser/1.0",
        });

        assert.strictEqual(secondSignIn.status, 200);
        assert.strictEqual(thirdSignIn.status, 200);

        const secondCookie = sessionCookie(secondSignIn);
        const thirdCookie = sessionCookie(thirdSignIn);

        const listed = yield* send("GET", "/api/auth/list-sessions", {
          headers: { cookie: account.cookie },
        });

        assert.strictEqual(listed.status, 200);

        const sessions = yield* Effect.promise(() => listed.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ListedSessionsResponse))
        );

        assert.lengthOf(sessions, 3);

        const secondSession = sessions.find(
          (entry) => entry.userAgent === "Mailquilt-Second-Browser/1.0"
        );

        assert.isDefined(secondSession);

        const crossSiteRevoke = yield* send(
          "POST",
          "/api/auth/revoke-session",
          {
            body: { token: secondSession.token },
            headers: { cookie: account.cookie, origin: OTHER_SITE },
          }
        );

        assert.strictEqual(crossSiteRevoke.status, 403);
        assert.isNotNull(yield* sessionFor(secondCookie));

        const otherUser = yield* signedInAccount;

        const crossUserRevoke = yield* send(
          "POST",
          "/api/auth/revoke-session",
          {
            body: { token: secondSession.token },
            headers: { cookie: otherUser.cookie },
          }
        );

        assert.strictEqual(crossUserRevoke.status, 200);
        assert.isNotNull(yield* sessionFor(secondCookie));

        const revoked = yield* send("POST", "/api/auth/revoke-session", {
          body: { token: secondSession.token },
          headers: { cookie: account.cookie },
        });

        assert.strictEqual(revoked.status, 200);
        assert.isNull(yield* sessionFor(secondCookie));
        assert.isNotNull(yield* sessionFor(account.cookie));
        assert.isNotNull(yield* sessionFor(thirdCookie));

        const revokedOther = yield* send(
          "POST",
          "/api/auth/revoke-other-sessions",
          {
            body: {},
            headers: { cookie: account.cookie },
          }
        );

        assert.strictEqual(revokedOther.status, 200);
        assert.isNotNull(yield* sessionFor(account.cookie));
        assert.isNull(yield* sessionFor(thirdCookie));

        const afterRevoke = yield* send("GET", "/api/auth/list-sessions", {
          headers: { cookie: account.cookie },
        });

        const remaining = yield* Effect.promise(() => afterRevoke.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ListedSessionsResponse))
        );

        assert.lengthOf(remaining, 1);
      })
  );

  test.effect(
    "lists active sessions after a session is older than 24 hours",
    () =>
      Effect.gen(function* listSessionsAfter24Hours() {
        const account = yield* signedInAccount;
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update sessions
          set created_at = now() - interval '25 hours'
          where user_id = (
            select id from users where lower(email) = lower(${account.email})
          )
        `;

        const listed = yield* send("GET", "/api/auth/list-sessions", {
          headers: { cookie: account.cookie },
        });

        assert.strictEqual(listed.status, 200);

        const sessions = yield* Effect.promise(() => listed.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ListedSessionsResponse))
        );

        assert.isAbove(sessions.length, 0);
      })
  );

  test.effect(
    "returns 404 for unconfigured OAuth providers and disallowed OAuth callbacks",
    () =>
      Effect.gen(function* unconfiguredSocial() {
        const google = yield* send("POST", "/api/auth/sign-in/social", {
          body: { disableRedirect: true, provider: "google" },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(google.status, 404);

        const appleCallback = yield* send("GET", "/api/auth/callback/apple");

        const postGoogleCallback = yield* send(
          "POST",
          "/api/auth/callback/google",
          { body: {} }
        );

        assert.strictEqual(appleCallback.status, 404);
        assert.strictEqual(postGoogleCallback.status, 404);
      })
  );

  test.effect(
    "intercepts auto-sign-in after /verify-email for a 2FA user and requires TOTP before issuing a session",
    () =>
      Effect.gen(function* verifyEmailInterceptsTwoFactor() {
        const sql = yield* SqlClient.SqlClient;
        const { email, totpURI } = yield* enrolledTwoFactorAccount;

        yield* sql`
          update users set email_verified = false
          where lower(email) = lower(${email})
        `;

        const resent = yield* send(
          "POST",
          "/api/auth/send-verification-email",
          {
            body: { callbackURL: `${APP_URL}/email-verified`, email },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(resent.status, 200);

        const verifyLink = yield* linkInEmailsFor(
          email,
          VERIFICATION_EMAIL_SUBJECT
        );

        assert.isDefined(verifyLink);

        const verified = yield* send("GET", verifyLink.slice(APP_URL.length), {
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(verified.status, 302);
        assert.strictEqual(
          verified.headers.get("location"),
          `${APP_URL}/sign-in?twoFactorRedirect=true&next=%2Femail-verified`
        );

        const challengeCookies = activeCookies(verified);

        assert.include(challengeCookies, "two_factor=");
        assert.isNull(yield* sessionFor(challengeCookies));

        const completed = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(totpURI) },
            headers: {
              cookie: challengeCookies,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(completed.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(completed)))?.user.email,
          email
        );
      })
  );

  test.effect(
    "auto-signs in via /verify-email for a non-2FA user, logs a sign-in event, and redirects invalid tokens to error",
    () =>
      Effect.gen(function* verifyEmailAutoSignInStandard() {
        const sql = yield* SqlClient.SqlClient;
        const nonTwoFactor = yield* signedInAccount;
        const client = yield* clientWithCookie(nonTwoFactor.cookie);

        const org = yield* client.organizations.create({
          payload: { name: "Verify Email Audit Org" },
        });

        const baselineSignIns = (yield* client.securityEvents.list({
          params: { organizationId: org.id },
          query: { kind: "sign_in" },
        })).events.length;

        const invalidVerify = yield* send(
          "GET",
          `/api/auth/verify-email?token=not-a-real-token&callbackURL=${encodeURIComponent(`${APP_URL}/email-verified`)}`,
          { headers: { [TRUSTED_IP_HEADER]: uniqueIp() } }
        );

        assert.strictEqual(invalidVerify.status, 302);

        const invalidLocation = new URL(
          invalidVerify.headers.get("location") ?? "",
          APP_URL
        );

        assert.strictEqual(invalidLocation.pathname, "/email-verified");
        assert.strictEqual(
          invalidLocation.searchParams.get("error"),
          "INVALID_TOKEN"
        );
        assert.strictEqual(activeCookies(invalidVerify), "");

        yield* sql`
          update users set email_verified = false
          where lower(email) = lower(${nonTwoFactor.email})
        `;

        const resentNonTwoFactor = yield* send(
          "POST",
          "/api/auth/send-verification-email",
          {
            body: {
              callbackURL: `${APP_URL}/email-verified`,
              email: nonTwoFactor.email,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(resentNonTwoFactor.status, 200);

        const nonTwoFactorLink = yield* linkInEmailsFor(
          nonTwoFactor.email,
          VERIFICATION_EMAIL_SUBJECT
        );

        assert.isDefined(nonTwoFactorLink);

        const verifiedNonTwoFactor = yield* send(
          "GET",
          nonTwoFactorLink.slice(APP_URL.length),
          { headers: { [TRUSTED_IP_HEADER]: uniqueIp() } }
        );

        assert.strictEqual(verifiedNonTwoFactor.status, 302);
        assert.strictEqual(
          verifiedNonTwoFactor.headers.get("location"),
          `${APP_URL}/email-verified`
        );

        const verifiedCookies = activeCookies(verifiedNonTwoFactor);

        assert.notStrictEqual(verifiedCookies, "");
        assert.strictEqual(
          (yield* sessionFor(verifiedCookies))?.user.email,
          nonTwoFactor.email
        );

        const signInEvents = yield* client.securityEvents.list({
          params: { organizationId: org.id },
          query: { kind: "sign_in" },
        });

        assert.strictEqual(signInEvents.events.length, baselineSignIns + 1);
      })
  );

  test.effect(
    "rejects email/password and magic-link sign-up over email or name length limits and trims valid names",
    () =>
      Effect.gen(function* signUpFieldLimits() {
        const sql = yield* SqlClient.SqlClient;
        const domain = "@example.com";
        const overLimitEmail = `${"a".repeat(MAX_EMAIL_LENGTH + 1 - domain.length)}${domain}`;
        const atLimitEmail = `${"b".repeat(MAX_EMAIL_LENGTH - domain.length)}${domain}`;
        const longNameEmail = uniqueEmail();
        const blankNameEmail = uniqueEmail();

        const oversizedEmailResponse = yield* send(
          "POST",
          "/api/auth/sign-up/email",
          {
            body: {
              email: overLimitEmail,
              name: "Ada",
              password: PASSWORD,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(oversizedEmailResponse.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(
              yield* Effect.promise(() => oversizedEmailResponse.json())
            )
          )?.code,
          "INVALID_EMAIL"
        );

        const oversizedNameResponse = yield* send(
          "POST",
          "/api/auth/sign-up/email",
          {
            body: {
              email: longNameEmail,
              name: "n".repeat(MAX_PERSON_NAME_LENGTH + 1),
              password: PASSWORD,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(oversizedNameResponse.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(
              yield* Effect.promise(() => oversizedNameResponse.json())
            )
          )?.code,
          "INVALID_NAME"
        );

        const blankNameResponse = yield* send(
          "POST",
          "/api/auth/sign-up/email",
          {
            body: {
              email: blankNameEmail,
              name: "   ",
              password: PASSWORD,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(blankNameResponse.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(
              yield* Effect.promise(() => blankNameResponse.json())
            )
          )?.code,
          "INVALID_NAME"
        );

        const oversizedMagicLink = yield* send(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { email: overLimitEmail },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(oversizedMagicLink.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(
              yield* Effect.promise(() => oversizedMagicLink.json())
            )
          )?.code,
          "INVALID_EMAIL"
        );
        assert.isUndefined(
          yield* linkInEmailsFor(overLimitEmail, MAGIC_LINK_EMAIL_SUBJECT)
        );

        const [persistedRejected] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count from users
          where lower(email) in (
            lower(${overLimitEmail}),
            lower(${longNameEmail}),
            lower(${blankNameEmail})
          )
        `;

        assert.isDefined(persistedRejected);
        assert.strictEqual(persistedRejected.count, 0);

        const paddedAtLimitName = `  ${"m".repeat(MAX_PERSON_NAME_LENGTH)}  `;

        const acceptedSignUp = yield* send("POST", "/api/auth/sign-up/email", {
          body: {
            email: atLimitEmail,
            name: paddedAtLimitName,
            password: PASSWORD,
          },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(acceptedSignUp.status, 200);

        const verifyLink = yield* verificationLinkFor(atLimitEmail);

        assert.isDefined(verifyLink);
        yield* send("GET", verifyLink.slice(APP_URL.length));

        const signedIn = yield* signIn(atLimitEmail, PASSWORD, uniqueIp());

        assert.strictEqual(signedIn.status, 200);

        const client = yield* clientWithCookie(activeCookies(signedIn));

        const organization = yield* client.organizations.create({
          payload: { name: "Boundary Sign-Up Org" },
        });

        const members = yield* client.members.list({
          params: { organizationId: organization.id },
        });

        assert.lengthOf(members, 1);
        assert.strictEqual(members[0]?.email, atLimitEmail);
        assert.strictEqual(
          members[0]?.name,
          "m".repeat(MAX_PERSON_NAME_LENGTH)
        );
      })
  );

  test.effect(
    "returns the same trimmed name on sign-up whether or not a verified account already exists",
    () =>
      Effect.gen(function* signUpTrimmedNameParity() {
        const email = uniqueEmail();

        const firstResponse = yield* send("POST", "/api/auth/sign-up/email", {
          body: { email, name: " Ada ", password: PASSWORD },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(firstResponse.status, 200);

        const firstBody = yield* Effect.promise(() =>
          firstResponse.json()
        ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(SignUpResponse)));

        assert.strictEqual(firstBody.user.name, "Ada");

        const verifyLink = yield* verificationLinkFor(email);

        assert.isDefined(verifyLink);

        const verified = yield* send("GET", verifyLink.slice(APP_URL.length));

        assert.strictEqual(verified.status, 302);

        const duplicateResponse = yield* send(
          "POST",
          "/api/auth/sign-up/email",
          {
            body: { email, name: " Ada ", password: PASSWORD },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(duplicateResponse.status, 200);

        const duplicateBody = yield* Effect.promise(() =>
          duplicateResponse.json()
        ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(SignUpResponse)));

        assert.strictEqual(duplicateBody.user.name, "Ada");
        assert.strictEqual(duplicateBody.user.name, firstBody.user.name);
      })
  );

  test.effect(
    "direct signed session cookie verification matches Better Auth across tampering, expiry, revocation, instanceAdmin, and updateAge refreshes",
    () =>
      Effect.gen(function* directSessionFastPathContract() {
        const sql = yield* SqlClient.SqlClient;
        const adminCookie = yield* InstanceAdminCookie;
        const account = yield* signedInAccount;

        assert.include(adminCookie, "__Secure-mailquilt.session_token=");
        assert.include(account.cookie, "__Secure-mailquilt.session_token=");

        const adminClient = yield* clientWithCookie(adminCookie);
        const userClient = yield* clientWithCookie(account.cookie);

        const adminSettings = yield* adminClient.instance.settings();
        assert.strictEqual(adminSettings.signUp, "open");

        const nonAdminError = yield* Effect.flip(
          userClient.instance.settings()
        );

        assert.strictEqual(nonAdminError._tag, "InstanceAdminRequired");

        const tamperedCookie = account.cookie.replace(
          /(?<prefix>__Secure-mailquilt\.session_token=[^.;]+)/u,
          "$<prefix>tampered"
        );

        const tamperedClient = yield* clientWithCookie(tamperedCookie);

        const tamperedError = yield* Effect.flip(
          tamperedClient.organizations.list()
        );

        assert.strictEqual(tamperedError._tag, "SignInRequired");

        const [userSession] = yield* sql<{
          readonly expires_at: Date;
          readonly token: string;
        }>`
          select s.token, s.expires_at
          from sessions as s
          inner join users as u on u.id = s.user_id
          where lower(u.email) = lower(${account.email})
          order by s.created_at desc
          limit 1
        `;

        assert.isDefined(userSession);

        yield* sql`
          update sessions
          set expires_at = now() + interval '5 days'
          where token = ${userSession.token}
        `;

        const refreshResponse = yield* send("GET", "/api/auth/get-session", {
          headers: { cookie: account.cookie },
        });

        assert.strictEqual(refreshResponse.status, 200);

        const [afterRefresh] = yield* sql<{ readonly expires_at: Date }>`
          select expires_at from sessions where token = ${userSession.token}
        `;

        assert.isDefined(afterRefresh);
        assert.isAbove(
          afterRefresh.expires_at.getTime(),
          Date.now() + 6 * 24 * 60 * 60 * 1000
        );

        const refreshedCookie =
          activeCookies(refreshResponse) || account.cookie;

        const refreshedClient = yield* clientWithCookie(refreshedCookie);
        const orgsAfterRefresh = yield* refreshedClient.organizations.list();

        assert.isArray(orgsAfterRefresh);

        const expiredSignIn = yield* signIn(
          account.email,
          PASSWORD,
          uniqueIp()
        );

        assert.strictEqual(expiredSignIn.status, 200);
        const expiredCookie = sessionCookie(expiredSignIn);

        const [expiredSession] = yield* sql<{ readonly token: string }>`
          select s.token
          from sessions as s
          inner join users as u on u.id = s.user_id
          where lower(u.email) = lower(${account.email})
            and s.token <> ${userSession.token}
          order by s.created_at desc
          limit 1
        `;

        assert.isDefined(expiredSession);

        yield* sql`
          update sessions
          set expires_at = now() - interval '1 minute'
          where token = ${expiredSession.token}
        `;

        const expiredClient = yield* clientWithCookie(expiredCookie);

        const expiredError = yield* Effect.flip(
          expiredClient.organizations.list()
        );

        assert.strictEqual(expiredError._tag, "SignInRequired");

        const revokeResponse = yield* send("POST", "/api/auth/revoke-session", {
          body: { token: userSession.token },
          headers: { cookie: account.cookie },
        });

        assert.strictEqual(revokeResponse.status, 200);

        const revokedError = yield* Effect.flip(
          userClient.organizations.list()
        );

        assert.strictEqual(revokedError._tag, "SignInRequired");
      })
  );
});

const localRequire = createRequire(import.meta.url);
const mswRequire = createRequire(localRequire.resolve("msw/package.json"));

// SAFETY: `@mswjs/interceptors/fetch/web` is a direct dependency of `msw` and exposes the web `FetchInterceptor`, avoiding Node-internal `_wrapHandle` / `ClientRequestInterceptor` hooks that fail under Bun.
const { FetchInterceptor } = mswRequire("@mswjs/interceptors/fetch/web") as {
  readonly FetchInterceptor: new () => ConstructorParameters<
    typeof InterceptorSource
  >[0]["interceptors"][number];
};

const setupFetchServer = (
  ...handlers: ConstructorParameters<typeof AsyncHandlersController>[0]
) =>
  defineNetwork({
    context: { quiet: true },
    handlers: new AsyncHandlersController(handlers),
    onUnhandledFrame: "error",
    sources: [
      new InterceptorSource({ interceptors: [new FetchInterceptor()] }),
    ],
  });

const withFetchServer = <A, E, R>(
  handlers: ConstructorParameters<typeof AsyncHandlersController>[0],
  effect: Effect.Effect<A, E, R>
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const server = setupFetchServer(...handlers);

      server.enable();

      return server;
    }),
    () => effect,
    (server) =>
      Effect.sync(() => {
        server.disable();
      })
  );

const runGithubCallback = (
  email: string,
  githubId: number,
  name = "OAuth Invitee"
) =>
  Effect.gen(function* githubFlow() {
    const started = yield* send("POST", "/api/auth/sign-in/social", {
      body: {
        callbackURL: `${APP_URL}/`,
        disableRedirect: true,
        provider: "github",
      },
      headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(started.status, 200);

    const startedBody = yield* Effect.promise(() => started.json()).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(SocialSignInResponse))
    );

    const state = new URL(startedBody.url).searchParams.get("state") ?? "";

    assert.notStrictEqual(state, "");

    const stateCookies = activeCookies(started);

    const callbackHeaders =
      stateCookies === ""
        ? { [TRUSTED_IP_HEADER]: uniqueIp() }
        : { cookie: stateCookies, [TRUSTED_IP_HEADER]: uniqueIp() };

    return yield* withFetchServer(
      [
        http.post("https://github.com/login/oauth/access_token", () =>
          HttpResponse.json({
            access_token: "test-github-access",
            scope: "read:user,user:email",
            token_type: "bearer",
          })
        ),
        http.get("https://api.github.com/user", () =>
          HttpResponse.json({
            avatar_url: null,
            email,
            id: githubId,
            login: `user-${githubId}`,
            name,
          })
        ),
        http.get("https://api.github.com/user/emails", () =>
          HttpResponse.json([{ email, primary: true, verified: true }])
        ),
      ],
      send(
        "GET",
        `/api/auth/callback/github?code=code-${githubId}&state=${encodeURIComponent(state)}`,
        { headers: callbackHeaders }
      )
    );
  });

layer(
  makeTestApp({
    install: "invite-only",
    socialProviders: {
      github: Option.some({
        clientId: "github-invite-only-client-id",
        clientSecret: Redacted.make("g".repeat(32)),
      }),
      google: Option.none(),
    },
  }),
  { timeout: "2 minutes" }
)("invite-only magic link and OAuth", (test) => {
  test.effect(
    "returns 200 without sending an email for uninvited addresses, and signs up invited addresses",
    () =>
      Effect.gen(function* inviteOnlyMagicLink() {
        const uninvitedEmail = uniqueEmail();

        const uninvitedResponse = yield* send(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { email: uninvitedEmail },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(uninvitedResponse.status, 200);
        assert.isUndefined(
          yield* linkInEmailsFor(uninvitedEmail, MAGIC_LINK_EMAIL_SUBJECT)
        );

        const adminCookie = yield* InstanceAdminCookie;
        const adminClient = yield* clientWithCookie(adminCookie);

        const organization = yield* adminClient.organizations.create({
          payload: { name: "Invited Org" },
        });

        const invitedEmail = uniqueEmail();
        yield* adminClient.invitations.create({
          params: { organizationId: organization.id },
          payload: { email: invitedEmail, role: "member" },
        });

        const invitedResponse = yield* send(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: {
              callbackURL: `${APP_URL}/`,
              email: invitedEmail,
              name: "Invited Person",
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(invitedResponse.status, 200);

        const link = yield* linkInEmailsFor(
          invitedEmail,
          MAGIC_LINK_EMAIL_SUBJECT
        );

        assert.isDefined(link);

        const verified = yield* send("GET", link.slice(APP_URL.length), {
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(verified.status, 302);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(verified)))?.user.email,
          invitedEmail
        );
      })
  );

  test.effect(
    "refuses uninvited OAuth sign-ups on an invite-only install while allowing invited addresses",
    () =>
      Effect.gen(function* inviteOnlyOAuth() {
        const sql = yield* SqlClient.SqlClient;
        const uninvitedEmail = uniqueEmail();
        const invitedEmail = uniqueEmail();

        const adminCookie = yield* InstanceAdminCookie;
        const admin = yield* clientWithCookie(adminCookie);

        const organization = yield* admin.organizations.create({
          payload: { name: "Invite-Only OAuth Org" },
        });

        yield* admin.invitations.create({
          params: { organizationId: organization.id },
          payload: { email: invitedEmail, role: "member" },
        });

        const refusedCallback = yield* runGithubCallback(
          uninvitedEmail,
          777_001
        );

        assert.strictEqual(refusedCallback.status, 302);

        const refusedLocation = new URL(
          refusedCallback.headers.get("location") ?? "",
          APP_URL
        );

        assert.strictEqual(refusedLocation.pathname, "/sign-in");
        assert.strictEqual(
          refusedLocation.searchParams.get("error"),
          SIGN_UP_CLOSED
        );
        assert.isNull(yield* sessionFor(activeCookies(refusedCallback)));

        const [uninvitedRow] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from users
            where lower(email) = lower(${uninvitedEmail})
          `;

        assert.isDefined(uninvitedRow);
        assert.strictEqual(uninvitedRow.count, 0);

        const telemetry = yield* TelemetryOutbox;
        yield* telemetry.clear;

        const allowedCallback = yield* runGithubCallback(invitedEmail, 777_002);

        assert.strictEqual(allowedCallback.status, 302);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(allowedCallback)))?.user.email,
          invitedEmail
        );

        const capturedEvents = yield* telemetry.events;

        const signUpTelemetry = capturedEvents.find(
          (entry) => entry.event === "account_signed_up"
        );

        assert.isDefined(signUpTelemetry);
        assert.strictEqual(signUpTelemetry.properties.auth_method, "github");
        assert.strictEqual(signUpTelemetry.properties.via_invitation, true);
      })
  );
});

const LEAKED_PASSWORD = "leaked-password-12345";

layer(
  makeTestApp({
    passwordBreachChecker: mockedHibpChecker(LEAKED_PASSWORD),
    socialProviders: {
      github: Option.some({
        clientId: "github-test-client-id",
        clientSecret: Redacted.make("g".repeat(32)),
      }),
      google: Option.some({
        clientId: "google-test-client-id",
        clientSecret: Redacted.make("g".repeat(32)),
      }),
    },
  }),
  { timeout: "2 minutes" }
)("HIBP password check and Google/GitHub OAuth", (test) => {
  test.effect(
    "rejects breached passwords on sign-up and password reset while allowing strong passwords",
    () =>
      Effect.gen(function* hibpCheck() {
        const email = uniqueEmail();

        const leakedSignUp = yield* send("POST", "/api/auth/sign-up/email", {
          body: { email, name: "Ada", password: LEAKED_PASSWORD },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(leakedSignUp.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => leakedSignUp.json()))
          )?.code,
          PASSWORD_COMPROMISED
        );

        const strongSignUp = yield* signUp(email);

        assert.strictEqual(strongSignUp.status, 200);

        const verifyLink = yield* verificationLinkFor(email);
        yield* send("GET", (verifyLink ?? "").slice(APP_URL.length));

        yield* send("POST", "/api/auth/request-password-reset", {
          body: { email, redirectTo: `${APP_URL}/reset-password` },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        const resetLink = yield* linkInEmailsFor(
          email,
          PASSWORD_RESET_EMAIL_SUBJECT
        );

        assert.isDefined(resetLink);

        const callback = yield* send("GET", resetLink.slice(APP_URL.length), {
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        const token =
          new URL(callback.headers.get("location") ?? "").searchParams.get(
            "token"
          ) ?? "";

        const leakedReset = yield* send("POST", "/api/auth/reset-password", {
          body: { newPassword: LEAKED_PASSWORD, token },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(leakedReset.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => leakedReset.json()))
          )?.code,
          PASSWORD_COMPROMISED
        );

        const strongReset = yield* send("POST", "/api/auth/reset-password", {
          body: { newPassword: "another strong unique passphrase", token },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(strongReset.status, 200);
      })
  );

  test.effect(
    "starts Google and GitHub OAuth sign-in flows and forwards only their callbacks",
    () =>
      Effect.gen(function* socialOAuth() {
        const google = yield* send("POST", "/api/auth/sign-in/social", {
          body: {
            callbackURL: `${APP_URL}/`,
            disableRedirect: true,
            provider: "google",
          },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(google.status, 200);

        const googleBody = yield* Effect.promise(() => google.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(SocialSignInResponse))
        );

        const googleUrl = new URL(googleBody.url);

        assert.strictEqual(googleUrl.origin, "https://accounts.google.com");
        assert.strictEqual(
          googleUrl.searchParams.get("client_id"),
          "google-test-client-id"
        );
        assert.strictEqual(
          googleUrl.searchParams.get("redirect_uri"),
          `${APP_URL}/api/auth/callback/google`
        );

        const github = yield* send("POST", "/api/auth/sign-in/social", {
          body: {
            callbackURL: `${APP_URL}/`,
            disableRedirect: true,
            provider: "github",
          },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(github.status, 200);

        const githubBody = yield* Effect.promise(() => github.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(SocialSignInResponse))
        );

        const githubUrl = new URL(githubBody.url);

        assert.strictEqual(githubUrl.origin, "https://github.com");
        assert.strictEqual(
          githubUrl.searchParams.get("client_id"),
          "github-test-client-id"
        );
        assert.strictEqual(
          githubUrl.searchParams.get("redirect_uri"),
          `${APP_URL}/api/auth/callback/github`
        );

        const googleCallback = yield* send("GET", "/api/auth/callback/google");
        const githubCallback = yield* send("GET", "/api/auth/callback/github");
        const appleCallback = yield* send("GET", "/api/auth/callback/apple");

        assert.strictEqual(googleCallback.status, 302);

        const googleErrorUrl = new URL(
          googleCallback.headers.get("location") ?? "",
          APP_URL
        );

        assert.strictEqual(googleErrorUrl.origin, new URL(APP_URL).origin);
        assert.strictEqual(googleErrorUrl.pathname, "/sign-in");
        assert.strictEqual(
          googleErrorUrl.searchParams.get("error"),
          "state_not_found"
        );

        assert.strictEqual(githubCallback.status, 302);

        const githubErrorUrl = new URL(
          githubCallback.headers.get("location") ?? "",
          APP_URL
        );

        assert.strictEqual(githubErrorUrl.origin, new URL(APP_URL).origin);
        assert.strictEqual(githubErrorUrl.pathname, "/sign-in");
        assert.strictEqual(
          githubErrorUrl.searchParams.get("error"),
          "state_not_found"
        );
        assert.strictEqual(appleCallback.status, 404);
      })
  );

  test.effect(
    "requires the second factor before OAuth callback grants a session for an enrolled user",
    () =>
      Effect.gen(function* oauthRequiresTwoFactor() {
        const { email, totpURI } = yield* enrolledTwoFactorAccount;

        const started = yield* send("POST", "/api/auth/sign-in/social", {
          body: {
            callbackURL: `${APP_URL}/`,
            disableRedirect: true,
            provider: "github",
          },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(started.status, 200);

        const startedBody = yield* Effect.promise(() => started.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(SocialSignInResponse))
        );

        const state = new URL(startedBody.url).searchParams.get("state") ?? "";

        assert.notStrictEqual(state, "");

        const stateCookies = activeCookies(started);

        const callbackHeaders =
          stateCookies === ""
            ? { [TRUSTED_IP_HEADER]: uniqueIp() }
            : { cookie: stateCookies, [TRUSTED_IP_HEADER]: uniqueIp() };

        const callback = yield* withFetchServer(
          [
            http.post("https://github.com/login/oauth/access_token", () =>
              HttpResponse.json({
                access_token: "gho_test_token",
                scope: "read:user,user:email",
                token_type: "bearer",
              })
            ),
            http.get("https://api.github.com/user", () =>
              HttpResponse.json({
                avatar_url: null,
                email,
                id: 987_654_321,
                login: "ada-2fa",
                name: "Ada",
              })
            ),
            http.get("https://api.github.com/user/emails", () =>
              HttpResponse.json([{ email, primary: true, verified: true }])
            ),
          ],
          send(
            "GET",
            `/api/auth/callback/github?code=test-oauth-code&state=${encodeURIComponent(state)}`,
            { headers: callbackHeaders }
          )
        );

        assert.strictEqual(callback.status, 302);
        assert.strictEqual(
          callback.headers.get("location"),
          `${APP_URL}/sign-in?twoFactorRedirect=true`
        );

        const challengeCookies = activeCookies(callback);

        assert.include(challengeCookies, "two_factor=");
        assert.isNull(yield* sessionFor(challengeCookies));

        const completed = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(totpURI) },
            headers: {
              cookie: challengeCookies,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(completed.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(completed)))?.user.email,
          email
        );
      })
  );

  test.effect(
    "preserves safe relative and same-origin callbackURLs across 2FA redirects and drops unsafe ones",
    () =>
      Effect.gen(function* twoFactorPreservesSafeNextPath() {
        const { email } = yield* enrolledTwoFactorAccount;

        const verifyWithCallback = (callbackURL: string) =>
          Effect.gen(function* checkCallback() {
            const requested = yield* send(
              "POST",
              "/api/auth/sign-in/magic-link",
              {
                body: { callbackURL: `${APP_URL}/`, email },
                headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
              }
            );

            assert.strictEqual(requested.status, 200);

            const link = yield* linkInEmailsFor(
              email,
              MAGIC_LINK_EMAIL_SUBJECT
            );

            assert.isDefined(link);

            const token = new URL(link).searchParams.get("token") ?? "";

            const redirected = yield* send(
              "GET",
              `/api/auth/magic-link/verify?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(callbackURL)}`,
              { headers: { [TRUSTED_IP_HEADER]: uniqueIp() } }
            );

            assert.strictEqual(redirected.status, 302);

            return redirected.headers.get("location");
          });

        assert.strictEqual(
          yield* verifyWithCallback("/settings?tab=api-keys"),
          `${APP_URL}/sign-in?twoFactorRedirect=true&next=%2Fsettings%3Ftab%3Dapi-keys`
        );
        assert.strictEqual(
          yield* verifyWithCallback(`${APP_URL}/settings?tab=api-keys`),
          `${APP_URL}/sign-in?twoFactorRedirect=true&next=%2Fsettings%3Ftab%3Dapi-keys`
        );

        const second = yield* enrolledTwoFactorAccount;

        const verifyUnsafe = (callbackURL: string) =>
          Effect.gen(function* checkUnsafeCallback() {
            const requested = yield* send(
              "POST",
              "/api/auth/sign-in/magic-link",
              {
                body: { callbackURL: `${APP_URL}/`, email: second.email },
                headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
              }
            );

            assert.strictEqual(requested.status, 200);

            const link = yield* linkInEmailsFor(
              second.email,
              MAGIC_LINK_EMAIL_SUBJECT
            );

            assert.isDefined(link);

            const token = new URL(link).searchParams.get("token") ?? "";

            const redirected = yield* send(
              "GET",
              `/api/auth/magic-link/verify?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(callbackURL)}`,
              { headers: { [TRUSTED_IP_HEADER]: uniqueIp() } }
            );

            return {
              location: redirected.headers.get("location"),
              status: redirected.status,
            };
          });

        assert.deepStrictEqual(
          yield* verifyUnsafe("https://evil.com/settings"),
          { location: null, status: 403 }
        );

        const protocolRelative = yield* verifyUnsafe("//evil.com/settings");

        assert.isTrue(
          protocolRelative.status === 403 ||
            (protocolRelative.status === 302 &&
              protocolRelative.location ===
                `${APP_URL}/sign-in?twoFactorRedirect=true`)
        );

        const backslash = yield* verifyUnsafe("/\\evil.com/settings");

        assert.isTrue(
          backslash.status === 403 ||
            (backslash.status === 302 &&
              backslash.location ===
                `${APP_URL}/sign-in?twoFactorRedirect=true`)
        );

        const signInLoop = yield* verifyWithCallback("/sign-in?next=/settings");

        assert.strictEqual(
          signInLoop,
          `${APP_URL}/sign-in?twoFactorRedirect=true`
        );
      })
  );

  test.effect(
    "refuses unverified OAuth emails without creating a user or session",
    () =>
      Effect.gen(function* oauthRejectsUnverifiedEmail() {
        const sql = yield* SqlClient.SqlClient;
        const unverifiedEmail = uniqueEmail();

        const started = yield* send("POST", "/api/auth/sign-in/social", {
          body: {
            callbackURL: `${APP_URL}/`,
            disableRedirect: true,
            provider: "github",
          },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(started.status, 200);

        const startedBody = yield* Effect.promise(() => started.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(SocialSignInResponse))
        );

        const state = new URL(startedBody.url).searchParams.get("state") ?? "";

        assert.notStrictEqual(state, "");

        const stateCookies = activeCookies(started);

        const callbackHeaders =
          stateCookies === ""
            ? { [TRUSTED_IP_HEADER]: uniqueIp() }
            : { cookie: stateCookies, [TRUSTED_IP_HEADER]: uniqueIp() };

        const callback = yield* withFetchServer(
          [
            http.post("https://github.com/login/oauth/access_token", () =>
              HttpResponse.json({
                access_token: "gho_unverified_token",
                scope: "read:user,user:email",
                token_type: "bearer",
              })
            ),
            http.get("https://api.github.com/user", () =>
              HttpResponse.json({
                avatar_url: null,
                email: unverifiedEmail,
                id: 123_456_789,
                login: "unverified-user",
                name: "Unverified",
              })
            ),
            http.get("https://api.github.com/user/emails", () =>
              HttpResponse.json([
                { email: unverifiedEmail, primary: true, verified: false },
              ])
            ),
          ],
          send(
            "GET",
            `/api/auth/callback/github?code=test-unverified-code&state=${encodeURIComponent(state)}`,
            { headers: callbackHeaders }
          )
        );

        assert.strictEqual(callback.status, 302);

        const callbackLocation = new URL(
          callback.headers.get("location") ?? "",
          APP_URL
        );

        assert.strictEqual(callbackLocation.origin, new URL(APP_URL).origin);
        assert.strictEqual(callbackLocation.pathname, "/sign-in");
        assert.strictEqual(
          callbackLocation.searchParams.get("error"),
          "EMAIL_NOT_VERIFIED"
        );
        assert.isNull(yield* sessionFor(activeCookies(callback)));

        const [created] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count from users
          where lower(email) = lower(${unverifiedEmail})
        `;

        assert.isDefined(created);
        assert.strictEqual(created.count, 0);
      })
  );

  test.effect(
    "enforces 2FA and refuses unverified emails on direct Google ID-token sign-in",
    () =>
      Effect.gen(function* directIdTokenSignIn() {
        const sql = yield* SqlClient.SqlClient;
        const { email, totpURI } = yield* enrolledTwoFactorAccount;
        const unverifiedEmail = uniqueEmail();

        const { privateKey, publicKey } = generateKeyPairSync("rsa", {
          modulusLength: 2048,
        });

        const publicJwk = {
          ...publicKey.export({ format: "jwk" }),
          alg: "RS256",
          kid: "test-google-kid",
          use: "sig",
        };

        const enrolledIdToken = signGoogleIdToken(privateKey, {
          aud: "google-test-client-id",
          email,
          email_verified: true,
          name: "Ada 2FA",
          sub: `google-sub-2fa-${Date.now()}`,
        });

        const unverifiedIdToken = signGoogleIdToken(privateKey, {
          aud: "google-test-client-id",
          email: unverifiedEmail,
          email_verified: false,
          name: "Unverified Google",
          sub: `google-sub-unverified-${Date.now()}`,
        });

        const [enrolledRes, unverifiedRes] = yield* withFetchServer(
          [
            http.get("https://www.googleapis.com/oauth2/v3/certs", () =>
              HttpResponse.json({ keys: [publicJwk] })
            ),
          ],
          Effect.all([
            send("POST", "/api/auth/sign-in/social", {
              body: {
                idToken: { token: enrolledIdToken },
                provider: "google",
              },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }),
            send("POST", "/api/auth/sign-in/social", {
              body: {
                idToken: { token: unverifiedIdToken },
                provider: "google",
              },
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            }),
          ])
        );

        assert.strictEqual(enrolledRes.status, 200);

        const challenge = yield* Effect.promise(() => enrolledRes.json()).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(TwoFactorRedirectResponse))
        );

        assert.strictEqual(challenge.twoFactorRedirect, true);
        assert.deepStrictEqual(challenge.twoFactorMethods, ["totp"]);

        const pendingCookies = activeCookies(enrolledRes);

        assert.include(pendingCookies, "two_factor=");
        assert.isNull(yield* sessionFor(pendingCookies));

        const completed = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(totpURI) },
            headers: {
              cookie: pendingCookies,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(completed.status, 200);
        assert.strictEqual(
          (yield* sessionFor(activeCookies(completed)))?.user.email,
          email
        );

        assert.strictEqual(unverifiedRes.status, 403);
        assert.isNull(yield* sessionFor(activeCookies(unverifiedRes)));

        const [unverifiedRow] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count from users
          where lower(email) = lower(${unverifiedEmail})
        `;

        assert.isDefined(unverifiedRow);
        assert.strictEqual(unverifiedRow.count, 0);
      })
  );

  test.effect(
    "truncates over-100-character OAuth display names cleanly for member listing and rejects over-254-character OAuth emails",
    () =>
      Effect.gen(function* oauthFieldLimits() {
        const sql = yield* SqlClient.SqlClient;
        const email = uniqueEmail();
        const overlongSurrogateName = `  ${"A".repeat(MAX_PERSON_NAME_LENGTH - 1)}${"😀".repeat(30)}`;

        const callback = yield* runGithubCallback(
          email,
          888_001,
          overlongSurrogateName
        );

        assert.strictEqual(callback.status, 302);

        const oauthCookie = activeCookies(callback);

        assert.strictEqual((yield* sessionFor(oauthCookie))?.user.email, email);

        const client = yield* clientWithCookie(oauthCookie);

        const organization = yield* client.organizations.create({
          payload: { name: "Long OAuth Name Org" },
        });

        const members = yield* client.members.list({
          params: { organizationId: organization.id },
        });

        assert.lengthOf(members, 1);
        assert.strictEqual(members[0]?.email, email);
        assert.strictEqual(
          members[0]?.name,
          "A".repeat(MAX_PERSON_NAME_LENGTH - 1)
        );
        assert.isTrue(members[0]?.name?.isWellFormed() ?? false);

        const domain = "@example.com";
        const overLimitEmail = `${"z".repeat(MAX_EMAIL_LENGTH + 1 - domain.length)}${domain}`;

        const rejectedCallback = yield* runGithubCallback(
          overLimitEmail,
          888_002,
          "Valid Name"
        );

        assert.strictEqual(rejectedCallback.status, 302);

        const rejectedLocation = new URL(
          rejectedCallback.headers.get("location") ?? "",
          APP_URL
        );

        assert.strictEqual(rejectedLocation.pathname, "/sign-in");
        assert.strictEqual(
          rejectedLocation.searchParams.get("error"),
          "INVALID_EMAIL"
        );
        assert.isNull(yield* sessionFor(activeCookies(rejectedCallback)));

        const [rejectedRow] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count from users
          where lower(email) = lower(${overLimitEmail})
        `;

        assert.isDefined(rejectedRow);
        assert.strictEqual(rejectedRow.count, 0);
      })
  );
});
