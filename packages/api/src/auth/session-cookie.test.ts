import { createHmac } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { Option } from "effect";

import {
  extractCookieValue,
  SESSION_COOKIE_NAME,
  verifySignedCookieValue,
  verifySignedSessionCookie,
} from "./session-cookie.ts";

const TEST_SIGNING_KEY = "a".repeat(32);

const signAsBetterAuth = (token: string, secret: string) => {
  const sig = createHmac("sha256", secret).update(token).digest("base64");

  return encodeURIComponent(`${token}.${sig}`);
};

describe("Better Auth session cookie verification", () => {
  it("extracts and verifies a valid signed session cookie matching Better Auth's format", () => {
    const token = "example-session-value";
    const encoded = signAsBetterAuth(token, TEST_SIGNING_KEY);
    const header = `other=1; ${SESSION_COOKIE_NAME}=${encoded}; trailing=2`;

    const verified = verifySignedSessionCookie(header, TEST_SIGNING_KEY);

    assert.isTrue(Option.isSome(verified));
    assert.strictEqual(Option.getOrUndefined(verified), token);
  });

  it("handles quoted values, tokens containing dots, and first-cookie-wins precedence", () => {
    const token = "part1.part2.part3";
    const encoded = signAsBetterAuth(token, TEST_SIGNING_KEY);
    const header = `${SESSION_COOKIE_NAME}="${encoded}"; ${SESSION_COOKIE_NAME}=forged.AAAA`;

    const verified = verifySignedSessionCookie(header, TEST_SIGNING_KEY);

    assert.strictEqual(Option.getOrUndefined(verified), token);
  });

  it("rejects tampered tokens, tampered signatures, wrong secrets, and non-session cookies", () => {
    const token = "example-original-value";

    const sig = createHmac("sha256", TEST_SIGNING_KEY)
      .update(token)
      .digest("base64");

    const tamperedSig = `${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`;

    assert.isTrue(
      Option.isNone(verifySignedSessionCookie(undefined, TEST_SIGNING_KEY))
    );
    assert.isTrue(
      Option.isNone(
        verifySignedSessionCookie(
          "__Secure-mailquilt.two_factor=pending.token",
          TEST_SIGNING_KEY
        )
      )
    );
    assert.isTrue(
      Option.isNone(
        verifySignedSessionCookie(
          `mailquilt.session_token=${signAsBetterAuth(token, TEST_SIGNING_KEY)}`,
          TEST_SIGNING_KEY
        )
      )
    );
    assert.isTrue(
      Option.isNone(
        verifySignedCookieValue(`${token}.${tamperedSig}`, TEST_SIGNING_KEY)
      )
    );
    assert.isTrue(
      Option.isNone(verifySignedCookieValue(`other.${sig}`, TEST_SIGNING_KEY))
    );
    assert.isTrue(
      Option.isNone(verifySignedCookieValue(`${token}.${sig}`, "b".repeat(32)))
    );
    assert.isTrue(
      Option.isNone(
        verifySignedCookieValue(`${token}.short=`, TEST_SIGNING_KEY)
      )
    );
    assert.isTrue(
      Option.isNone(extractCookieValue("no-equals-sign", SESSION_COOKIE_NAME))
    );
  });
});
