import { assert, describe, it } from "@effect/vitest";
import { HttpClientError, HttpClientRequest } from "effect/http";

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
});
