import { describe, expect, it } from "vitest";

import { logMessage } from "./log-message.ts";

describe("Better Auth log messages", () => {
  it.each([
    [
      "Invalid callbackURL: https://untrusted.example/?email=ada@example.com",
      "Invalid callbackURL",
    ],
    ["Invalid origin: https://ada@example.com", "Invalid origin"],
    ["Failed to create user", "Failed to create user"],
    [
      "duplicate key value violates unique constraint (email)=(ada@example.com)",
      "duplicate key value violates unique constraint (email)=([redacted-email])",
    ],
    [
      'Content-Type "text/plain; email=ada@example.com" is not allowed. Allowed types: application/json',
      'Content-Type "text/plain; [redacted-email]" is not allowed. Allowed types',
    ],
    [
      "Auth failed Bearer tok_secret with mq_live_secret and ?token=1.a.b",
      "Auth failed Bearer [redacted] with [redacted] and ?token=[redacted]",
    ],
  ])("logs %j as %j", (message, logged) => {
    expect(logMessage(message)).toBe(logged);
  });

  it.each<[unknown, string]>([
    [new Error("duplicate key (email)=(ada@example.com)"), "Error"],
    [new TypeError("invalid token mq_live_secret"), "TypeError"],
    [Object.assign(new Error("ada@example.com"), { name: "" }), "Error"],
    [
      Object.assign(new Error("boom"), {
        name: "DbError for ada@example.com: detail",
      }),
      "DbError for [redacted-email]",
    ],
    [{ email: "ada@example.com", name: "Ada" }, "Error"],
    [null, "Error"],
    [undefined, "Error"],
  ])("handles non-string input %j safely as %j", (input, logged) => {
    expect(logMessage(input)).toBe(logged);
  });
});
