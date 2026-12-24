import { scrubLogText, SendDeferred } from "@repo/core";
import { SendFailed } from "@repo/domain";
import { Option, Predicate, Schema } from "effect";
import type { HttpClientError } from "effect/http";

import { formatFailureDetail } from "./failure-detail.ts";

const CONNECT_FAILURE_CODES = new Set([
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const MAX_CAUSE_DEPTH = 5;

const MAX_CAUSES = 32;

const ErrorWithCause = Schema.Struct({
  cause: Schema.optionalKey(Schema.Unknown),
  code: Schema.optionalKey(Schema.String),
  errors: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  message: Schema.optionalKey(Schema.Unknown),
  syscall: Schema.optionalKey(Schema.String),
});

const isConnectFailureCause = ({
  code = "",
  syscall,
}: typeof ErrorWithCause.Type) =>
  CONNECT_FAILURE_CODES.has(code) ||
  (code === "ETIMEDOUT" && syscall === "connect");

const decodeErrorWithCause = Schema.decodeUnknownOption(ErrorWithCause);

const causesOf = (error: HttpClientError.HttpClientError) => {
  const causes: (typeof ErrorWithCause.Type)[] = [];
  const seen = new Set<unknown>();

  const stack: { readonly depth: number; readonly value: unknown }[] = [
    { depth: 0, value: error.reason },
  ];

  let visited = 0;

  while (stack.length > 0 && visited < MAX_CAUSES) {
    const current = stack.pop();

    if (
      current === undefined ||
      current.depth >= MAX_CAUSE_DEPTH ||
      seen.has(current.value)
    ) {
      continue;
    }

    seen.add(current.value);
    visited += 1;

    const decoded = decodeErrorWithCause(current.value);

    if (Option.isNone(decoded)) {
      continue;
    }

    causes.push(decoded.value);

    if (decoded.value.errors !== undefined) {
      for (const nested of [...decoded.value.errors].toReversed()) {
        stack.push({ depth: current.depth + 1, value: nested });
      }
    }

    if (decoded.value.cause !== undefined) {
      stack.push({ depth: current.depth + 1, value: decoded.value.cause });
    }
  }

  return causes;
};

const QUOTED_BEARER_PATTERN = /"Bearer\s[\s\S]*?"/giu;

const QUOTED_AWS_AUTH_PATTERN = /"AWS4-HMAC-SHA256\s[\s\S]*?"/giu;

const sanitizeProviderError = (message: string) =>
  scrubLogText(
    message
      .replaceAll(QUOTED_BEARER_PATTERN, '"[redacted]"')
      .replaceAll(QUOTED_AWS_AUTH_PATTERN, '"[redacted]"')
  );

/** Whether an HTTP client error failed before connecting to the remote host. */
export const isConnectFailure = (error: HttpClientError.HttpClientError) =>
  causesOf(error).some(isConnectFailureCause);

// WARNING: a request that got no answer may have reached the Provider and been sent, so it's failed, never retried; only one that never connected, such as a failed host lookup, is put off.
/**
 * What a send request to a Provider's HTTP API that got no answer means,
 * in the words of its deepest cause.
 */
export const unanswered = (
  provider: string,
  error: HttpClientError.HttpClientError
) => {
  const causes = causesOf(error);

  const deepestMessage = causes.findLast(
    (cause) => Predicate.isString(cause.message) && cause.message.trim() !== ""
  )?.message;

  const message = Predicate.isString(deepestMessage)
    ? deepestMessage
    : error.message;

  const sanitized = sanitizeProviderError(message).trim();
  const fallback = `${provider} didn't answer.`;

  const detail = formatFailureDetail(
    sanitized === "" ? undefined : `${provider} didn't answer: ${sanitized}`,
    fallback
  );

  if (causes.some(isConnectFailureCause)) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({ detail, reason: "unreachable" }),
    });
  }

  return new SendFailed({ detail, reason: "failed" });
};
