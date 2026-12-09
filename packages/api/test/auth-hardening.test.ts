import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { PasswordBreachChecker } from "@repo/core";
import { SystemMailerOutbox } from "@repo/core/testing";
import { PASSWORD_COMPROMISED, SIGN_UP_CLOSED } from "@repo/domain";
import { Clock, Effect, Layer, Logger, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import {
  adminClient,
  clientWithCookie,
  PASSWORD,
  send,
  sessionCookie,
  signIn,
  signUp,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
} from "./accounts.ts";
import {
  APP_URL,
  AppFetch,
  AppFetchWithClock,
  makeTestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const LEAKED_PASSWORD = "correct-horse-breached-example-password";
const PASSWORD_RESET_EMAIL_SUBJECT = "Reset your Mailquilt password";
const URL_IN_EMAIL = /https?:\/\/\S+/u;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const EXPIRED_COOKIE = /max-age=0\b/iu;

const ErrorCodeBody = Schema.Struct({ code: Schema.String });
const decodeErrorCode = Schema.decodeUnknownOption(ErrorCodeBody);

const EnableTwoFactorResponse = Schema.Struct({
  backupCodes: Schema.Array(Schema.String),
  totpURI: Schema.String,
});

const TwoFactorRedirectResponse = Schema.Struct({
  twoFactorRedirect: Schema.Literal(true),
});

const decodeBase32 = (input: string) => {
  const cleaned = input.replaceAll("=", "").toUpperCase();
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;

  for (const char of cleaned) {
    const value = BASE32_ALPHABET.indexOf(char);

    if (value === -1) {
      throw new Error(`Invalid base32 character: ${char}`);
    }

    buffer = buffer * 32 + value;
    bits += 5;

    if (bits >= 8) {
      bits -= 8;

      const byte = Math.floor(buffer / 2 ** bits);
      bytes.push(byte);
      buffer -= byte * 2 ** bits;
    }
  }

  return Buffer.from(bytes);
};

const hotpCode = (secret: Buffer, counter: number, digits: number) => {
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter), 0);

  const digest = createHmac("sha1", secret).update(counterBytes).digest();
  const offset = (digest.at(-1) ?? 0) % 16;
  const binary = digest.readUInt32BE(offset) % 0x80_00_00_00;

  return String(binary % 10 ** digits).padStart(digits, "0");
};

const totpFromUri = (uri: string, stepOffset = 0) => {
  const parsed = new URL(uri);
  const secret = parsed.searchParams.get("secret");

  if (secret === null) {
    throw new Error("TOTP URI is missing secret");
  }

  const digits = Number(parsed.searchParams.get("digits") ?? "6");
  const period = Number(parsed.searchParams.get("period") ?? "30");
  const counter = Math.floor(Date.now() / (period * 1000)) + stepOffset;

  return hotpCode(decodeBase32(secret), counter, digits);
};

const wrongTotpForUri = (uri: string) => {
  const valid = new Set([
    totpFromUri(uri, -1),
    totpFromUri(uri, 0),
    totpFromUri(uri, 1),
  ]);

  for (let candidate = 0; candidate <= 9; candidate += 1) {
    const code = String(candidate).repeat(6);

    if (!valid.has(code)) {
      return code;
    }
  }

  throw new Error("No distinct wrong TOTP code found");
};

const activeCookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .filter((header) => !EXPIRED_COOKIE.test(header))
    .map((header) => header.split(";")[0])
    .join("; ");

const namedCookieFrom = (response: Response, nameFragment: string) =>
  response.headers
    .getSetCookie()
    .filter((header) => !EXPIRED_COOKIE.test(header))
    .map((header) => header.split(";")[0] ?? "")
    .find((pair) => pair.includes(nameFragment));

const assertAuthResponseSecurityHeaders = (response: Response) => {
  assert.strictEqual(response.headers.get("cache-control"), "no-store");
  assert.strictEqual(response.headers.get("referrer-policy"), "no-referrer");
  assert.strictEqual(
    response.headers.get("content-security-policy"),
    "default-src 'none'; frame-ancestors 'none'"
  );
  assert.strictEqual(response.headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
};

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

const sendWithClock = (
  method: string,
  path: string,
  options: {
    readonly body?: object;
    readonly headers?: Readonly<Record<string, string>>;
  } = {}
) =>
  Effect.gen(function* sendRequestWithClock() {
    const fetchWithClock = yield* AppFetchWithClock;

    return yield* fetchWithClock(`${APP_URL}${path}`, {
      body: options.body === undefined ? null : JSON.stringify(options.body),
      headers: {
        "content-type": "application/json",
        origin: APP_URL,
        ...options.headers,
      },
      method,
    });
  });

const linkInEmailsFor = (email: string, subject: string) =>
  Effect.gen(function* latestLink() {
    const outbox = yield* SystemMailerOutbox;
    const sent = yield* outbox.sent;

    const match = sent.findLast(
      (item) => item.to === email && item.subject === subject
    );

    return match?.text.match(URL_IN_EMAIL)?.[0];
  });

const requestResetTokenFor = (email: string) =>
  Effect.gen(function* requestToken() {
    yield* send("POST", "/api/auth/request-password-reset", {
      body: { email, redirectTo: `${APP_URL}/reset-password` },
      headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    const resetLink = yield* linkInEmailsFor(
      email,
      PASSWORD_RESET_EMAIL_SUBJECT
    );

    if (resetLink === undefined) {
      return yield* Effect.die(new Error("No password reset email was sent"));
    }

    const callback = yield* send("GET", resetLink.slice(APP_URL.length), {
      headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    const token = new URL(
      callback.headers.get("location") ?? ""
    ).searchParams.get("token");

    if (!token) {
      return yield* Effect.die(
        new Error("Password reset redirect lacks token")
      );
    }

    return token;
  });

const enrolledOwnerAccount = Effect.gen(function* createEnrolledOwner() {
  const email = uniqueEmail();
  yield* signUp(email);

  const link = yield* verificationLinkFor(email);

  if (link === undefined) {
    return yield* Effect.die(new Error("No verification email was sent"));
  }

  yield* send("GET", link.slice(APP_URL.length));

  const signedIn = yield* signIn(email, PASSWORD, uniqueIp());
  const initialCookie = sessionCookie(signedIn);

  const client = yield* clientWithCookie(initialCookie);

  const organization = yield* client.organizations.create({
    payload: { name: "Audit Org" },
  });

  const enabled = yield* send("POST", "/api/auth/two-factor/enable", {
    body: { password: PASSWORD },
    headers: { cookie: initialCookie, [TRUSTED_IP_HEADER]: uniqueIp() },
  });

  assert.strictEqual(enabled.status, 200);

  const enrolment = yield* Effect.promise(() => enabled.json()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(EnableTwoFactorResponse))
  );

  const verified = yield* send("POST", "/api/auth/two-factor/verify-totp", {
    body: { code: totpFromUri(enrolment.totpURI) },
    headers: { cookie: initialCookie, [TRUSTED_IP_HEADER]: uniqueIp() },
  });

  assert.strictEqual(verified.status, 200);

  const session = activeCookies(verified);
  const ownerClient = yield* clientWithCookie(session);

  return {
    backupCodes: enrolment.backupCodes,
    client: ownerClient,
    cookie: session,
    email,
    params: { organizationId: organization.id },
    totpURI: enrolment.totpURI,
  };
});

const mintTrustedDeviceCookie = (email: string, totpURI: string) =>
  Effect.gen(function* mintTrustedDevice() {
    const challenge = yield* signIn(email, PASSWORD, uniqueIp());
    assert.strictEqual(challenge.status, 200);

    const twoFactorCookie = activeCookies(challenge);

    const verified = yield* send("POST", "/api/auth/two-factor/verify-totp", {
      body: { code: totpFromUri(totpURI), trustDevice: true },
      headers: { cookie: twoFactorCookie, [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(verified.status, 200);

    const trustCookie = namedCookieFrom(verified, "trust_device");

    if (trustCookie === undefined) {
      return yield* Effect.die(new Error("Expected trust_device cookie"));
    }

    return trustCookie;
  });

let breachCheckCalls = 0;

const capturedLogs: string[] = [];

const captureLogger = Logger.make((options) => {
  capturedLogs.push(Logger.formatJson.log(options));
});

const countingBreachChecker = Layer.succeed(PasswordBreachChecker, {
  isCompromised: (password) =>
    Effect.sync(() => {
      breachCheckCalls += 1;

      return password === LEAKED_PASSWORD;
    }),
});

layer(
  makeTestApp({
    logger: Logger.layer([captureLogger]),
    passwordBreachChecker: countingBreachChecker,
  }),
  {
    timeout: "2 minutes",
  }
)("Auth password-reset throttling and 2FA security audit hardening", (test) => {
  test.effect(
    "skips breach checks when /reset-password token is missing, blank, unknown, or expired, and runs them for valid tokens",
    () =>
      Effect.gen(function* resetPasswordTokenGuard() {
        const sql = yield* SqlClient.SqlClient;
        const email = uniqueEmail();
        yield* signUp(email);

        const verifyLink = yield* verificationLinkFor(email);
        yield* send("GET", (verifyLink ?? "").slice(APP_URL.length));

        breachCheckCalls = 0;

        const missingToken = yield* send("POST", "/api/auth/reset-password", {
          body: { newPassword: LEAKED_PASSWORD },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(missingToken.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => missingToken.json()))
          )?.code,
          "INVALID_TOKEN"
        );
        assert.strictEqual(breachCheckCalls, 0);

        const blankToken = yield* send("POST", "/api/auth/reset-password", {
          body: { newPassword: LEAKED_PASSWORD, token: "   " },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(blankToken.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => blankToken.json()))
          )?.code,
          "INVALID_TOKEN"
        );
        assert.strictEqual(breachCheckCalls, 0);

        const invalidToken = yield* send("POST", "/api/auth/reset-password", {
          body: { newPassword: LEAKED_PASSWORD, token: "x".repeat(32) },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(invalidToken.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => invalidToken.json()))
          )?.code,
          "INVALID_TOKEN"
        );
        assert.strictEqual(breachCheckCalls, 0);

        const expiredToken = yield* requestResetTokenFor(email);

        yield* sql`
          update verifications
          set expires_at = now() - interval '5 minutes'
          where identifier = ${`reset-password:${expiredToken}`}
        `;

        const expiredResponse = yield* send(
          "POST",
          "/api/auth/reset-password",
          {
            body: { newPassword: LEAKED_PASSWORD, token: expiredToken },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(expiredResponse.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => expiredResponse.json()))
          )?.code,
          "INVALID_TOKEN"
        );
        assert.strictEqual(breachCheckCalls, 0);

        const validToken = yield* requestResetTokenFor(email);

        const leakedViaQuery = yield* send(
          "POST",
          `/api/auth/reset-password?token=${encodeURIComponent(validToken)}`,
          {
            body: { newPassword: LEAKED_PASSWORD },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(leakedViaQuery.status, 400);
        assert.strictEqual(
          Option.getOrNull(
            decodeErrorCode(yield* Effect.promise(() => leakedViaQuery.json()))
          )?.code,
          PASSWORD_COMPROMISED
        );
        assert.strictEqual(breachCheckCalls, 1);

        const strongReset = yield* send("POST", "/api/auth/reset-password", {
          body: {
            newPassword: "another strong unique passphrase",
            token: validToken,
          },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(strongReset.status, 200);
        assert.strictEqual(breachCheckCalls, 2);
      })
  );

  test.effect(
    "rate-limits POST /api/auth/reset-password per IP to 5 attempts per minute",
    () =>
      Effect.gen(function* resetPasswordRateLimit() {
        const ip = uniqueIp();

        for (let attempt = 0; attempt < 5; attempt += 1) {
          const response = yield* send("POST", "/api/auth/reset-password", {
            body: { newPassword: PASSWORD },
            headers: { [TRUSTED_IP_HEADER]: ip },
          });

          assert.strictEqual(response.status, 400);
        }

        const limited = yield* send("POST", "/api/auth/reset-password", {
          body: { newPassword: PASSWORD },
          headers: { [TRUSTED_IP_HEADER]: ip },
        });

        assert.strictEqual(limited.status, 429);
        assert.isAbove(Number(limited.headers.get("x-retry-after")), 0);
      })
  );

  test.effect(
    "rate-limits GET /api/auth/reset-password/:token per IP to 5 attempts per minute in one shared bucket across distinct tokens",
    () =>
      Effect.gen(function* resetPasswordTokenCallbackRateLimit() {
        const sql = yield* SqlClient.SqlClient;
        const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
        yield* TestClock.setTime(startMs);

        const ipA = "203.0.113.10";
        const ipB = "203.0.113.11";
        const callbackQuery = `callbackURL=${encodeURIComponent(`${APP_URL}/reset-password`)}`;

        for (let attempt = 1; attempt <= 5; attempt += 1) {
          const response = yield* sendWithClock(
            "GET",
            `/api/auth/reset-password/distinct-token-${attempt}?${callbackQuery}`,
            { headers: { [TRUSTED_IP_HEADER]: ipA } }
          );

          assert.strictEqual(response.status, 302);
        }

        const limited = yield* sendWithClock(
          "GET",
          `/api/auth/reset-password/distinct-token-6?${callbackQuery}`,
          { headers: { [TRUSTED_IP_HEADER]: ipA } }
        );

        assert.strictEqual(limited.status, 429);
        assertRetryAfterInRange(limited, 60);

        const rows = yield* sql<{ readonly key: string }>`
          select key
          from rate_limits
          where key like ${`${ipA}|/reset-password%`}
        `;

        assert.deepStrictEqual(
          rows.map((row) => row.key),
          [`${ipA}|/reset-password/:token`]
        );

        const otherIp = yield* sendWithClock(
          "GET",
          `/api/auth/reset-password/distinct-token-other-ip?${callbackQuery}`,
          { headers: { [TRUSTED_IP_HEADER]: ipB } }
        );

        assert.strictEqual(otherIp.status, 302);

        yield* TestClock.adjust("59 seconds");

        const stillLimited = yield* sendWithClock(
          "GET",
          `/api/auth/reset-password/distinct-token-59s?${callbackQuery}`,
          { headers: { [TRUSTED_IP_HEADER]: ipA } }
        );

        assert.strictEqual(stillLimited.status, 429);

        yield* TestClock.adjust("1 second");

        const afterWindow = yield* sendWithClock(
          "GET",
          `/api/auth/reset-password/distinct-token-60s?${callbackQuery}`,
          { headers: { [TRUSTED_IP_HEADER]: ipA } }
        );

        assert.strictEqual(afterWindow.status, 302);
      }).pipe(Effect.provide(TestClock.layer()))
  );

  test.effect(
    "rate-limits POST /api/auth/sign-in/magic-link per IP to 3 attempts per 10 seconds across distinct emails",
    () =>
      Effect.gen(function* magicLinkPerIpRateLimit() {
        const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
        yield* TestClock.setTime(startMs);

        const ipA = "203.0.113.20";
        const ipB = "203.0.113.21";

        for (let attempt = 1; attempt <= 3; attempt += 1) {
          const response = yield* sendWithClock(
            "POST",
            "/api/auth/sign-in/magic-link",
            {
              body: { email: uniqueEmail() },
              headers: { [TRUSTED_IP_HEADER]: ipA },
            }
          );

          assert.strictEqual(response.status, 200);
        }

        const limited = yield* sendWithClock(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { email: uniqueEmail() },
            headers: { [TRUSTED_IP_HEADER]: ipA },
          }
        );

        assert.strictEqual(limited.status, 429);
        assertRetryAfterInRange(limited, 10);

        const otherIp = yield* sendWithClock(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { email: uniqueEmail() },
            headers: { [TRUSTED_IP_HEADER]: ipB },
          }
        );

        assert.strictEqual(otherIp.status, 200);

        yield* TestClock.adjust("9 seconds");

        const stillLimited = yield* sendWithClock(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { email: uniqueEmail() },
            headers: { [TRUSTED_IP_HEADER]: ipA },
          }
        );

        assert.strictEqual(stillLimited.status, 429);

        yield* TestClock.adjust("1 second");

        const afterWindow = yield* sendWithClock(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { email: uniqueEmail() },
            headers: { [TRUSTED_IP_HEADER]: ipA },
          }
        );

        assert.strictEqual(afterWindow.status, 200);
      }).pipe(Effect.provide(TestClock.layer()))
  );

  test.effect(
    "does not log a sign_in security event when a revoked, expired, or foreign trust_device cookie triggers a 2FA challenge, and logs once on valid trust_device or completed 2FA",
    () =>
      Effect.gen(function* trustDeviceAuditAccuracy() {
        const sql = yield* SqlClient.SqlClient;
        const ownerA = yield* enrolledOwnerAccount;
        const ownerB = yield* enrolledOwnerAccount;

        const revokedTrustCookie = yield* mintTrustedDeviceCookie(
          ownerA.email,
          ownerA.totpURI
        );

        const countSignIns = (
          client: typeof ownerA.client,
          params: typeof ownerA.params
        ) =>
          client.securityEvents
            .list({ params, query: { kind: "sign_in" } })
            .pipe(Effect.map((page) => page.events.length));

        const baselineA = yield* countSignIns(ownerA.client, ownerA.params);
        const baselineB = yield* countSignIns(ownerB.client, ownerB.params);

        yield* sql`
          delete from verifications
          where identifier like 'trust-device-%'
        `;

        const revokedSignIn = yield* signIn(
          ownerA.email,
          PASSWORD,
          uniqueIp(),
          { cookie: revokedTrustCookie }
        );

        assert.strictEqual(revokedSignIn.status, 200);
        assert.isTrue(
          Schema.is(TwoFactorRedirectResponse)(
            yield* Effect.promise(() => revokedSignIn.json())
          )
        );
        assert.strictEqual(
          yield* countSignIns(ownerA.client, ownerA.params),
          baselineA
        );

        const completedAfterRevoked = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: totpFromUri(ownerA.totpURI), trustDevice: true },
            headers: {
              cookie: activeCookies(revokedSignIn),
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(completedAfterRevoked.status, 200);
        assert.strictEqual(
          yield* countSignIns(ownerA.client, ownerA.params),
          baselineA + 1
        );

        const expiredTrustCookie = namedCookieFrom(
          completedAfterRevoked,
          "trust_device"
        );

        assert.isDefined(expiredTrustCookie);

        yield* sql`
          update verifications
          set expires_at = now() - interval '5 minutes'
          where identifier like 'trust-device-%'
        `;

        const expiredSignIn = yield* signIn(
          ownerA.email,
          PASSWORD,
          uniqueIp(),
          { cookie: expiredTrustCookie ?? "" }
        );

        assert.strictEqual(expiredSignIn.status, 200);
        assert.isTrue(
          Schema.is(TwoFactorRedirectResponse)(
            yield* Effect.promise(() => expiredSignIn.json())
          )
        );
        assert.strictEqual(
          yield* countSignIns(ownerA.client, ownerA.params),
          baselineA + 1
        );

        const ownerAValidTrustCookie = yield* mintTrustedDeviceCookie(
          ownerA.email,
          ownerA.totpURI
        );

        const afterMintA = yield* countSignIns(ownerA.client, ownerA.params);

        const foreignSignIn = yield* signIn(
          ownerB.email,
          PASSWORD,
          uniqueIp(),
          { cookie: ownerAValidTrustCookie }
        );

        assert.strictEqual(foreignSignIn.status, 200);
        assert.isTrue(
          Schema.is(TwoFactorRedirectResponse)(
            yield* Effect.promise(() => foreignSignIn.json())
          )
        );
        assert.strictEqual(
          yield* countSignIns(ownerB.client, ownerB.params),
          baselineB
        );

        const trustedSignIn = yield* signIn(
          ownerA.email,
          PASSWORD,
          uniqueIp(),
          { cookie: ownerAValidTrustCookie }
        );

        assert.strictEqual(trustedSignIn.status, 200);
        assert.isFalse(
          Schema.is(TwoFactorRedirectResponse)(
            yield* Effect.promise(() => trustedSignIn.json())
          )
        );
        assert.strictEqual(
          yield* countSignIns(ownerA.client, ownerA.params),
          afterMintA + 1
        );
      })
  );

  test.effect(
    "attributes failed two-factor TOTP and backup-code sign-in attempts to the targeted account email",
    () =>
      Effect.gen(function* failedTwoFactorActorEmail() {
        const owner = yield* enrolledOwnerAccount;

        const challenge = yield* signIn(owner.email, PASSWORD, uniqueIp());
        assert.strictEqual(challenge.status, 200);
        const challengeCookie = activeCookies(challenge);

        const failedTotp = yield* send(
          "POST",
          "/api/auth/two-factor/verify-totp",
          {
            body: { code: wrongTotpForUri(owner.totpURI) },
            headers: {
              cookie: challengeCookie,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(failedTotp.status, 401);

        const failedBackup = yield* send(
          "POST",
          "/api/auth/two-factor/verify-backup-code",
          {
            body: { code: "invalid-backup-code" },
            headers: {
              cookie: challengeCookie,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          }
        );

        assert.strictEqual(failedBackup.status, 401);

        const failedEvents = yield* owner.client.securityEvents.list({
          params: owner.params,
          query: { kind: "sign_in_failed" },
        });

        assert.strictEqual(failedEvents.events.length, 2);

        for (const event of failedEvents.events) {
          assert.strictEqual(event.actorEmail, owner.email);
          assert.isNotNull(event.actorUserId);
        }
      })
  );

  test.effect(
    "routes Better Auth router-level APIErrors through scrubbed Effect logging without console.error and preserves HTTP responses",
    () =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          capturedLogs.length = 0;

          return vi.spyOn(console, "error");
        }),
        (consoleErrorSpy) =>
          Effect.gen(function* routerLevelAuthErrors() {
            const fetch = yield* AppFetch;
            const admin = yield* adminClient;
            const leakedEmail = "ada@example.com";

            const unsupportedType = yield* Effect.promise(() =>
              fetch(`${APP_URL}/api/auth/sign-in/email`, {
                body: `email=${leakedEmail}`,
                headers: {
                  "content-type": `text/plain; email=${leakedEmail}`,
                  origin: APP_URL,
                  [TRUSTED_IP_HEADER]: uniqueIp(),
                },
                method: "POST",
              })
            );

            assert.strictEqual(unsupportedType.status, 415);
            assert.strictEqual(
              Option.getOrNull(
                decodeErrorCode(
                  yield* Effect.promise(() => unsupportedType.json())
                )
              )?.code,
              "UNSUPPORTED_MEDIA_TYPE"
            );
            assert.strictEqual(consoleErrorSpy.mock.calls.length, 0);
            assert.isAbove(capturedLogs.length, 0);

            const unsupportedOutput = capturedLogs.join("\n");
            assert.notInclude(unsupportedOutput, leakedEmail);
            assert.include(unsupportedOutput, "[redacted-email]");

            capturedLogs.length = 0;

            yield* admin.instance.updateSignUp({
              payload: { signUp: "invite-only" },
            });

            const closedSignUp = yield* signUp(leakedEmail).pipe(
              Effect.ensuring(
                admin.instance
                  .updateSignUp({ payload: { signUp: "open" } })
                  .pipe(Effect.ignore)
              )
            );

            assert.strictEqual(closedSignUp.status, 403);
            assert.strictEqual(
              Option.getOrNull(
                decodeErrorCode(
                  yield* Effect.promise(() => closedSignUp.json())
                )
              )?.code,
              SIGN_UP_CLOSED
            );
            assert.strictEqual(consoleErrorSpy.mock.calls.length, 0);
            assert.isAbove(capturedLogs.length, 0);

            const closedOutput = capturedLogs.join("\n");
            assert.notInclude(closedOutput, leakedEmail);
            assert.include(
              closedOutput,
              "Sign-up is invite-only on this Mailquilt."
            );

            capturedLogs.length = 0;

            const invalidMagicLink = yield* send(
              "GET",
              "/api/auth/magic-link/verify?token=invalid-token",
              {
                headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
              }
            );

            assert.strictEqual(invalidMagicLink.status, 302);
            assert.strictEqual(
              invalidMagicLink.headers.get("location"),
              `${APP_URL}/sign-in?error=INVALID_TOKEN`
            );
            assert.strictEqual(consoleErrorSpy.mock.calls.length, 0);
            assert.strictEqual(capturedLogs.length, 0);
          }),
        (consoleErrorSpy) =>
          Effect.sync(() => {
            consoleErrorSpy.mockRestore();
          })
      )
  );

  test.effect(
    "attaches Cache-Control: no-store and Referrer-Policy: no-referrer to every auth route response",
    () =>
      Effect.gen(function* authRouteSecurityHeaders() {
        const email = uniqueEmail();
        yield* signUp(email);

        const verificationLink = yield* verificationLinkFor(email);

        if (verificationLink === undefined) {
          return yield* Effect.die(new Error("No verification email was sent"));
        }

        const verifiedEmail = yield* send(
          "GET",
          verificationLink.slice(APP_URL.length)
        );

        assert.strictEqual(verifiedEmail.status, 302);
        assertAuthResponseSecurityHeaders(verifiedEmail);

        const signedIn = yield* signIn(email, PASSWORD, uniqueIp());

        assert.strictEqual(signedIn.status, 200);
        assertAuthResponseSecurityHeaders(signedIn);

        const cookie = sessionCookie(signedIn);

        const session = yield* send("GET", "/api/auth/get-session", {
          headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(session.status, 200);
        assertAuthResponseSecurityHeaders(session);

        const listedSessions = yield* send("GET", "/api/auth/list-sessions", {
          headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(listedSessions.status, 200);
        assertAuthResponseSecurityHeaders(listedSessions);

        const enabledTwoFactor = yield* send(
          "POST",
          "/api/auth/two-factor/enable",
          {
            body: { password: PASSWORD },
            headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(enabledTwoFactor.status, 200);
        assertAuthResponseSecurityHeaders(enabledTwoFactor);

        const invalidMagicLink = yield* send(
          "GET",
          "/api/auth/magic-link/verify?token=invalid-token",
          {
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(invalidMagicLink.status, 302);
        assertAuthResponseSecurityHeaders(invalidMagicLink);

        yield* send("POST", "/api/auth/request-password-reset", {
          body: { email, redirectTo: `${APP_URL}/reset-password` },
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        const resetLink = yield* linkInEmailsFor(
          email,
          PASSWORD_RESET_EMAIL_SUBJECT
        );

        if (resetLink === undefined) {
          return yield* Effect.die(
            new Error("No password reset email was sent")
          );
        }

        const resetCallback = yield* send(
          "GET",
          resetLink.slice(APP_URL.length),
          {
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(resetCallback.status, 302);
        assertAuthResponseSecurityHeaders(resetCallback);

        const disallowed = yield* send("GET", "/api/auth/ok", {
          headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
        });

        assert.strictEqual(disallowed.status, 404);
        assertAuthResponseSecurityHeaders(disallowed);
      })
  );
});
