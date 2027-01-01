import { createHmac } from "node:crypto";

import { assert } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import {
  HibpPasswordBreachCheckerLive,
  hibpSha1PrefixAndSuffix,
} from "@repo/core";
import { SmtpOutbox, SystemMailerOutbox } from "@repo/core/testing";
import type { OrganizationId, Role } from "@repo/domain";
import { VERIFICATION_EMAIL_SUBJECT } from "@repo/domain";
import { Clock, Effect, Layer, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  APP_URL,
  AppFetch,
  AppFetchWithClock,
  InstanceAdminCookie,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

export const PASSWORD = "correct horse battery staple";

export const URL_IN_TEXT = /https?:\/\/\S+/u;

const INVITATION_LINK = /https?:\/\/\S+\/invitations\/accept\?token=\S+/u;

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const EXPIRED_COOKIE = /max-age=0\b/iu;

const ErrorBody = Schema.Struct({ code: Schema.String });

const EnableTwoFactorResponse = Schema.Struct({ totpURI: Schema.String });

const decodeEnableTwoFactor = Schema.decodeUnknownSync(EnableTwoFactorResponse);

let uniqueCounter = 0;

export const uniqueEmail = () => {
  uniqueCounter += 1;

  return `person-${uniqueCounter}@example.com`;
};

export const uniqueIp = () => {
  uniqueCounter += 1;

  return `198.51.100.${uniqueCounter % 250}`;
};

/** A request to the app in process, from the dashboard's origin by default. */
export const send = (
  method: string,
  path: string,
  options: {
    readonly body?: object;
    readonly headers?: Readonly<Record<string, string>>;
  } = {}
) =>
  Effect.gen(function* sendRequest() {
    const fetch = yield* AppFetch;

    return yield* Effect.promise(() =>
      fetch(`${APP_URL}${path}`, {
        body: options.body === undefined ? null : JSON.stringify(options.body),
        headers: {
          "content-type": "application/json",
          origin: APP_URL,
          ...options.headers,
        },
        method,
      })
    );
  });

export const signIn = (
  email: string,
  password: string,
  ip: string,
  headers: Readonly<Record<string, string>> = {}
) =>
  send("POST", "/api/auth/sign-in/email", {
    body: { email, password },
    headers: { [TRUSTED_IP_HEADER]: ip, ...headers },
  });

export const signUp = (email: string) =>
  send("POST", "/api/auth/sign-up/email", {
    body: { email, name: "Ada", password: PASSWORD },
    headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
  });

export const sessionCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

/** Extracts non-expired (`Max-Age != 0`) cookies from a response's `Set-Cookie` headers. */
export const activeCookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .filter((header) => !EXPIRED_COOKIE.test(header))
    .map((header) => header.split(";")[0])
    .join("; ");

/**
 * The verification link the System Mailer sent to `email`: from its outbox,
 * or, where the real System Mailer runs, from what the SMTP Provider sent.
 */
export const verificationLinkFor = (email: string) =>
  Effect.gen(function* verificationLink() {
    const outbox = yield* SystemMailerOutbox;
    const smtp = yield* SmtpOutbox;

    const texts = [
      ...(yield* outbox.sent).filter((sent) => sent.to === email),
      ...(yield* smtp.sent)
        .map((sent) => sent.email)
        .filter((sent) => sent.to === email),
    ].map((sent) => sent.text);

    return texts[0]?.match(URL_IN_TEXT)?.[0];
  });

/** Signs up a new person and verifies their email (auto-signing them in). Returns the session cookie. */
export const signedInPerson = Effect.gen(function* signedInPerson() {
  const email = uniqueEmail();
  yield* signUp(email);

  const link = yield* verificationLinkFor(email);

  if (link === undefined) {
    return yield* Effect.die(new Error("No verification email was sent"));
  }

  const verified = yield* send("GET", link.slice(APP_URL.length));
  const cookie = activeCookies(verified);

  assert.notStrictEqual(cookie, "");

  return cookie;
});

/** Signs up a new person and verifies their email (auto-signing them in). Returns `{ cookie, email }`. */
export const signedInAccount = Effect.gen(function* createSignedInAccount() {
  const email = uniqueEmail();
  yield* signUp(email);

  const link = yield* verificationLinkFor(email);

  if (link === undefined) {
    return yield* Effect.die(new Error("No verification email was sent"));
  }

  const verified = yield* send("GET", link.slice(APP_URL.length));
  const cookie = activeCookies(verified);

  assert.notStrictEqual(cookie, "");

  return { cookie, email };
});

/** The typed client generated from `contract`, sending `cookie` with every request. */
export const clientWithCookie = (cookie: string) =>
  Effect.gen(function* clientWithSession() {
    const fetch = yield* AppFetch;

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("cookie", cookie)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, fetch)
    );
  });

/** The typed client generated from `contract`, authenticating with an Organization API key. */
export const clientWithApiKey = (token: string) =>
  Effect.gen(function* apiKeyClient() {
    const fetch = yield* AppFetch;

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("authorization", `Bearer ${token}`)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, fetch)
    );
  });

/** The typed client generated from `contract`, authenticating with an API key and forwarding the fiber's `TestClock`. */
export const clockedApiClient = (token: string) =>
  Effect.gen(function* makeClockedApiClient() {
    const fetchWithClock = yield* AppFetchWithClock;
    const context = yield* Effect.context<never>();
    const run = Effect.runPromiseWith(context);

    const clockedFetch: typeof globalThis.fetch = (input, init) =>
      run(fetchWithClock(input, init));

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("authorization", `Bearer ${token}`)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, clockedFetch)
    );
  });

/** Initializes `TestClock` to current wall-clock time so tests can advance time cleanly from "now". */
export const startOwnClock = Effect.gen(function* initClock() {
  const now = yield* TestClock.withLive(Clock.currentTimeMillis);

  yield* TestClock.setTime(now);

  return now;
});

/** A newly signed-in person's typed client. */
export const signedInClient = signedInPerson.pipe(
  Effect.flatMap(clientWithCookie)
);

/** The typed client authenticated as the seeded instance admin. */
export const adminClient = Effect.gen(function* makeAdminClient() {
  return yield* clientWithCookie(yield* InstanceAdminCookie);
});

/** A newly signed-in person's typed client, and the path params of an Organization they own. */
export const ownOrganization = Effect.gen(function* ownOrganization() {
  const client = yield* signedInClient;

  const organization = yield* client.organizations.create({
    payload: { name: "Acme" },
  });

  return { client, params: { organizationId: organization.id } };
});

/** Decodes `{ code: string }` from a JSON error response. */
export const errorCode = (response: Response) =>
  Effect.promise(() => response.json()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(ErrorBody)),
    Effect.map((body) => body.code)
  );

/** Signs up `email`, verifies via System Mailer, signs in, and returns `{ client, cookie, email }`. */
export const signUpAndSignIn = (email: string) =>
  Effect.gen(function* createAndSignInAccount() {
    const created = yield* signUp(email);
    assert.strictEqual(created.status, 200);

    const outbox = yield* SystemMailerOutbox;

    const verification = (yield* outbox.sent).find(
      (item) => item.to === email && item.subject === VERIFICATION_EMAIL_SUBJECT
    );

    const link = verification?.text.match(URL_IN_TEXT)?.[0];

    if (link === undefined) {
      return yield* Effect.die(new Error("No verification email was sent"));
    }

    const verified = yield* send("GET", link.slice(APP_URL.length));
    const cookie = activeCookies(verified);

    assert.notStrictEqual(cookie, "");

    const client = yield* clientWithCookie(cookie);

    return { client, cookie, email };
  });

/** Signs up `email`, verifies via System Mailer, signs in, and returns their typed client. */
export const signUpVerified = (email: string) =>
  signUpAndSignIn(email).pipe(Effect.map((account) => account.client));

/** Finds the latest invitation email and its token sent to `email`. */
export const invitationDetailsFor = (email: string) =>
  Effect.gen(function* readInvitationDetails() {
    const outbox = yield* SystemMailerOutbox;

    const sent = (yield* outbox.sent).filter(
      (item) => item.to === email && INVITATION_LINK.test(item.text)
    );

    const latest = sent.at(-1);

    if (latest === undefined) {
      return yield* Effect.die(new Error(`No invitation sent to ${email}`));
    }

    const match = latest.text.match(INVITATION_LINK)?.[0];

    if (match === undefined) {
      return yield* Effect.die(new Error("Invitation email had no link"));
    }

    const token = new URL(match).searchParams.get("token");

    if (token === null) {
      return yield* Effect.die(new Error("Invitation link had no token"));
    }

    return { email: latest, token };
  });

const invitationTokenFor = (email: string) =>
  invitationDetailsFor(email).pipe(Effect.map(({ token }) => token));

type ApiClientInstance = Effect.Success<typeof signedInClient>;

/** Creates, invites, and joins a new user into `organizationId` with `role`. */
export const inviteAndJoin = (
  ownerClient: ApiClientInstance,
  organizationId: OrganizationId,
  role: Role
) =>
  Effect.gen(function* inviteAndJoinOrganization() {
    const email = uniqueEmail();
    const person = yield* signUpAndSignIn(email);

    yield* ownerClient.invitations.create({
      params: { organizationId },
      payload: { email, role },
    });

    const token = yield* invitationTokenFor(email);
    yield* person.client.invitations.accept({ payload: { token } });

    const members = yield* ownerClient.members.list({
      params: { organizationId },
    });

    const member = members.find(
      (item) => item.email.toLowerCase() === email.toLowerCase()
    );

    if (member === undefined) {
      return yield* Effect.die(new Error("Joined member not found"));
    }

    return { ...person, member };
  });

/** Backdates all active sessions for `email` by `minutesAgo` minutes. */
export const ageSessionsForEmail = (email: string, minutesAgo: number) =>
  Effect.gen(function* backdateUserSessions() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      update sessions
      set created_at = now() - (${minutesAgo} * interval '1 minute')
      where user_id = (select id from users where lower(email) = lower(${email}))
    `;
  });

/** Decodes an RFC 4648 Base32 secret string into raw bytes. */
export const decodeBase32 = (input: string) => {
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

/** Computes an RFC 6238 TOTP code from an `otpauth://` URI. */
export const totpFromUri = (uri: string, stepOffset = 0) => {
  const parsed = new URL(uri);
  const rawSecret = parsed.searchParams.get("secret");

  if (rawSecret === null) {
    throw new Error("TOTP URI is missing secret");
  }

  const digits = Number(parsed.searchParams.get("digits") ?? "6");
  const period = Number(parsed.searchParams.get("period") ?? "30");
  const secret = decodeBase32(rawSecret);
  const counter = Math.floor(Date.now() / (period * 1000)) + stepOffset;

  return hotpCode(secret, counter, digits);
};

/** Produces a 6-digit code guaranteed not to match the current, previous, or next TOTP window. */
export const wrongTotpForUri = (uri: string) => {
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

const nextCookie = (response: Response, fallback: string) => {
  const rotated = activeCookies(response);

  return rotated === "" ? fallback : rotated;
};

/** Enables and verifies TOTP 2FA on an existing signed-in session cookie. */
export const enableTwoFactorFor = (cookie: string) =>
  Effect.gen(function* enrolTwoFactor() {
    const enabled = yield* send("POST", "/api/auth/two-factor/enable", {
      body: { password: PASSWORD },
      headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(enabled.status, 200);

    const { totpURI } = decodeEnableTwoFactor(
      yield* Effect.promise(() => enabled.json())
    );

    const verified = yield* send("POST", "/api/auth/two-factor/verify-totp", {
      body: { code: totpFromUri(totpURI) },
      headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(verified.status, 200);

    const updatedCookie = nextCookie(verified, cookie);
    const updatedClient = yield* clientWithCookie(updatedCookie);

    return { client: updatedClient, cookie: updatedCookie, totpURI };
  });

/** Disables TOTP 2FA on an existing signed-in session cookie and returns the rotated client. */
export const disableTwoFactorFor = (cookie: string) =>
  Effect.gen(function* disableTwoFactor() {
    const disabled = yield* send("POST", "/api/auth/two-factor/disable", {
      body: { password: PASSWORD },
      headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(disabled.status, 200);

    const updatedCookie = nextCookie(disabled, cookie);
    const updatedClient = yield* clientWithCookie(updatedCookie);

    return { client: updatedClient, cookie: updatedCookie };
  });

/** Builds a fake HIBP range-API `PasswordBreachChecker` that flags `compromisedPassword`. */
export const mockedHibpChecker = (compromisedPassword: string) =>
  Layer.unwrap(
    Effect.gen(function* buildMockHibp() {
      const { prefix, suffix } =
        yield* hibpSha1PrefixAndSuffix(compromisedPassword);

      const fakeClient = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                request.url.endsWith(`/${prefix}`) ? `${suffix}:999\r\n` : "",
                { status: 200 }
              )
            )
          )
        )
      );

      return HibpPasswordBreachCheckerLive.pipe(Layer.provide(fakeClient));
    })
  );
