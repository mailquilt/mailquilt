import { assert, describe, it } from "@effect/vitest";
import { HttpClientError, HttpClientRequest } from "effect/http";

import { MAX_FAILURE_DETAIL_LENGTH } from "../src/failure-detail.ts";
import { unanswered } from "../src/unanswered.ts";

const REQUEST = HttpClientRequest.post(
  "https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails"
);

const transportError = (cause: unknown) =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({
      cause,
      request: REQUEST,
    }),
  });

describe("unanswered HTTP send errors", () => {
  it("defers ETIMEDOUT only when syscall is connect", () => {
    const connectTimeout = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ETIMEDOUT 54.240.0.1:443"), {
        code: "ETIMEDOUT",
        syscall: "connect",
      }),
    });

    const outcome = unanswered("SES", transportError(connectTimeout));

    assert.strictEqual(outcome._tag, "SendDeferred");

    if (outcome._tag === "SendDeferred") {
      assert.strictEqual(outcome.everyEmail, true);
      assert.strictEqual(outcome.failed.reason, "unreachable");
      assert.strictEqual(
        outcome.failed.detail,
        "SES didn't answer: connect ETIMEDOUT 54.240.0.1:443"
      );
    }
  });

  it("defers dual-stack AggregateError when a nested cause has ETIMEDOUT on connect", () => {
    const dualStackTimeout = new TypeError("fetch failed", {
      cause: new AggregateError(
        [
          Object.assign(new Error("connect ETIMEDOUT 54.240.0.1:443"), {
            code: "ETIMEDOUT",
            syscall: "connect",
          }),
        ],
        // oxlint-disable-next-line unicorn/error-message -- Node's Happy Eyeballs AggregateError has an empty message.
        ""
      ),
    });

    const outcome = unanswered("Cloudflare", transportError(dualStackTimeout));

    assert.strictEqual(outcome._tag, "SendDeferred");

    if (outcome._tag === "SendDeferred") {
      assert.strictEqual(outcome.everyEmail, true);
      assert.strictEqual(outcome.failed.reason, "unreachable");
    }
  });

  it.each([
    {
      cause: Object.assign(new Error("read ETIMEDOUT"), {
        code: "ETIMEDOUT",
        syscall: "read",
      }),
      name: "read syscall",
    },
    {
      cause: Object.assign(new Error("write ETIMEDOUT"), {
        code: "ETIMEDOUT",
        syscall: "write",
      }),
      name: "write syscall",
    },
    {
      cause: Object.assign(new Error("ETIMEDOUT"), {
        code: "ETIMEDOUT",
      }),
      name: "no syscall",
    },
  ])(
    "fails without retrying when ETIMEDOUT occurs after connect ($name)",
    ({ cause }) => {
      const wrapped = new TypeError("fetch failed", { cause });
      const outcome = unanswered("SES", transportError(wrapped));

      assert.strictEqual(outcome._tag, "SendFailed");

      if (outcome._tag === "SendFailed") {
        assert.strictEqual(outcome.reason, "failed");
      }
    }
  );

  it("defers Undici connect timeouts before the socket connects", () => {
    const undiciConnectTimeout = new TypeError("fetch failed", {
      cause: Object.assign(new Error("Connect Timeout Error"), {
        code: "UND_ERR_CONNECT_TIMEOUT",
      }),
    });

    const outcome = unanswered("SES", transportError(undiciConnectTimeout));

    assert.strictEqual(outcome._tag, "SendDeferred");

    if (outcome._tag === "SendDeferred") {
      assert.strictEqual(outcome.everyEmail, true);
      assert.strictEqual(outcome.failed.reason, "unreachable");
    }
  });

  it("scrubs quoted auth headers, URL credentials, tokens, API keys, and emails from details", () => {
    const raw = [
      'header "Bearer tok with spaces"',
      'auth "AWS4-HMAC-SHA256 Credential=EXAMPLE/20261205/us-east-1/ses/aws4_request, Signature=abcdef"',
      "https://user:pass@proxy.example/send?token=1.abc.def",
      "mq_test_aaa_bbb",
      "recipient alice@example.com",
    ].join(" | ");

    const outcome = unanswered("SES", transportError(new Error(raw)));

    assert.strictEqual(outcome._tag, "SendFailed");

    if (outcome._tag === "SendFailed") {
      assert.isFalse(outcome.detail.includes("tok with spaces"));
      assert.isFalse(outcome.detail.includes("Signature=abcdef"));
      assert.isFalse(outcome.detail.includes("user:pass"));
      assert.isFalse(outcome.detail.includes("1.abc.def"));
      assert.isFalse(outcome.detail.includes("mq_test_aaa_bbb"));
      assert.isFalse(outcome.detail.includes("alice@example.com"));
      assert.isTrue(
        outcome.detail.includes("https://[redacted]@proxy.example")
      );
      assert.isTrue(outcome.detail.includes("?token=[redacted]"));
      assert.isTrue(outcome.detail.includes("[redacted-email]"));
    }
  });

  it("truncates oversized transport error details", () => {
    const outcome = unanswered(
      "SES",
      transportError(new Error(`proxy error: ${"x".repeat(4096)}`))
    );

    assert.strictEqual(outcome._tag, "SendFailed");

    if (outcome._tag === "SendFailed") {
      assert.isAtMost(outcome.detail.length, MAX_FAILURE_DETAIL_LENGTH);
      assert.isTrue(outcome.detail.endsWith("…"));
      assert.isTrue(
        outcome.detail.startsWith("SES didn't answer: proxy error: ")
      );
    }
  });
});
