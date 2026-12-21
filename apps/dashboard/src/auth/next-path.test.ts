import { Option, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import {
  clearSignInReturnPath,
  peekSignInReturnPath,
  SafeNextPath,
  safeNextPath,
  saveSignInReturnPath,
} from "./next-path.ts";

describe("return path validation", () => {
  afterEach(() => {
    clearSignInReturnPath();
  });

  it("allows normalized same-origin relative paths and preserves query strings", () => {
    expect({
      account: safeNextPath("/account?tab=two-factor"),
      invite: safeNextPath("/invitations/accept"),
      root: safeNextPath("/"),
      settings: safeNextPath("/settings?tab=members"),
    }).toStrictEqual({
      account: "/account?tab=two-factor",
      invite: "/invitations/accept",
      root: "/",
      settings: "/settings?tab=members",
    });
  });

  it("rejects open redirects, backslashes, control characters, and auth/api loops", () => {
    const rejected = [
      "",
      "https://evil.example/settings",
      "//evil.example/settings",
      "/\\evil.example",
      "/settings\r\nSet-Cookie: a=1",
      "/sign-in",
      "/sign-in?next=/settings",
      "/sign-up",
      "/setup",
      "/api/auth/get-session",
    ];

    expect(rejected.map((value) => safeNextPath(value))).toStrictEqual(
      rejected.map(() => null)
    );
    expect(
      Option.isNone(Schema.decodeUnknownOption(SafeNextPath)(123))
    ).toBeTruthy();
  });

  it("stores, peeks without mutating, and clears a valid return path", () => {
    const rejected = [
      saveSignInReturnPath("/"),
      saveSignInReturnPath("https://evil.example"),
    ];

    expect(rejected).toStrictEqual([false, false]);
    expect(saveSignInReturnPath("/settings?tab=api-keys")).toBeTruthy();
    expect([peekSignInReturnPath(), peekSignInReturnPath()]).toStrictEqual([
      "/settings?tab=api-keys",
      "/settings?tab=api-keys",
    ]);
    clearSignInReturnPath();
    expect(peekSignInReturnPath()).toBeNull();
  });
});
