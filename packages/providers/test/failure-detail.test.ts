import { assert, describe, it } from "@effect/vitest";

import {
  formatFailureDetail,
  MAX_FAILURE_DETAIL_LENGTH,
} from "../src/failure-detail.ts";

describe("failure detail formatting", () => {
  it("keeps messages up to the maximum length untouched after trimming", () => {
    const exact = "a".repeat(MAX_FAILURE_DETAIL_LENGTH);

    assert.strictEqual(formatFailureDetail(`  ${exact}  `, "fallback"), exact);
  });

  it("falls back when the provider detail is undefined, empty, or whitespace-only", () => {
    assert.strictEqual(formatFailureDetail(undefined, "fallback"), "fallback");
    assert.strictEqual(formatFailureDetail("", "fallback"), "fallback");
    assert.strictEqual(
      formatFailureDetail("  \r\n\t ", "fallback"),
      "fallback"
    );
  });

  it("truncates oversized messages with an ellipsis and trims trailing whitespace before it", () => {
    const padded = `${"a".repeat(MAX_FAILURE_DETAIL_LENGTH - 10)}${" ".repeat(20)}tail`;
    const result = formatFailureDetail(padded, "fallback");

    assert.strictEqual(
      result,
      `${"a".repeat(MAX_FAILURE_DETAIL_LENGTH - 10)}…`
    );
    assert.isAtMost(result.length, MAX_FAILURE_DETAIL_LENGTH);
  });

  it("avoids splitting a UTF-16 surrogate pair at the truncation boundary", () => {
    const emojiAtBoundary = `${"a".repeat(MAX_FAILURE_DETAIL_LENGTH - 2)}😀tail`;
    const result = formatFailureDetail(emojiAtBoundary, "fallback");

    assert.strictEqual(result, `${"a".repeat(MAX_FAILURE_DETAIL_LENGTH - 2)}…`);
    assert.isTrue(result.isWellFormed());
  });

  it("redacts longer secrets before shorter substrings", () => {
    const result = formatFailureDetail("auth failed for abcdef", "fallback", [
      "abc",
      "abcdef",
    ]);

    assert.strictEqual(result, "auth failed for [redacted]");
  });
});
