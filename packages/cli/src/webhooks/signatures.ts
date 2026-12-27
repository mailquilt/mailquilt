import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import {
  isJsonArray,
  isJsonObject,
  isJsonString,
  parseJsonText,
} from "../json.ts";

/** Request header carrying the unique delivery ID for a Mailquilt Outbound Webhook. */
export const MAILQUILT_DELIVERY_ID_HEADER = "x-mailquilt-delivery-id";

/** Request header carrying the Unix timestamp (seconds) signed with a Mailquilt webhook body. */
export const MAILQUILT_TIMESTAMP_HEADER = "x-mailquilt-timestamp";

/** Request header carrying the HMAC-SHA-256 signature (`v1=<64-hex>` or `t=<unix>,v1=<64-hex>`). */
export const MAILQUILT_SIGNATURE_HEADER = "x-mailquilt-signature";

/** Request header naming the webhook event type. */
export const MAILQUILT_EVENT_HEADER = "x-mailquilt-event";

/** Returns true when `eventType` is an inbound SMTP feedback event verified at `/api/webhooks/smtp`. */
export const isSmtpFeedbackEvent = (eventType: string) =>
  eventType === "hard-bounce" ||
  eventType === "soft-bounce" ||
  eventType === "complaint";

const DEFAULT_MAX_SKEW_SECONDS = 900;
const TIMESTAMP_PATTERN = /^\d{1,12}$/u;
const HEX_64_PATTERN = /^[0-9a-f]{64}$/iu;
const MAILQUILT_SIGNATURE_PATTERN = /^(?:v1=)?(?<hex>[0-9a-f]{64})$/iu;
const SHA256_SIGNATURE_PATTERN = /^(?:sha256=)?(?<hex>[0-9a-f]{64})$/iu;

const SENSITIVE_HEADER_FRAGMENT =
  /(?:secret|token|signature|auth|cookie|key)/iu;

/** Result of verifying an incoming webhook request's HMAC-SHA256 signature. */
export interface SignatureVerificationResult {
  readonly reason: string | null;
  readonly scheme: "mailquilt-v1" | "raw-hmac-sha256" | null;
  readonly status: "expired" | "invalid" | "missing" | "skipped" | "verified";
}

const lookupHeader = (headers: Headers, name: string) => {
  const value = headers.get(name);

  return value === null ? undefined : value.trim();
};

const timingSafeHexEqual = (expectedHex: string, actualHex: string) => {
  const expected = Buffer.from(expectedHex.toLowerCase(), "hex");
  const actual = Buffer.from(actualHex.toLowerCase(), "hex");

  if (expected.byteLength !== actual.byteLength) {
    return false;
  }

  return timingSafeEqual(expected, actual);
};

/** Computes Mailquilt HMAC-SHA-256 signatures over `${timestamp}.${rawBody}` (combined and split `v1=`). */
export const signMailquiltWebhook = (
  secret: string,
  rawBody: string,
  timestampSeconds: number
) => {
  const timestamp = String(timestampSeconds);

  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf-8")
    .digest("hex");

  return {
    signature: `t=${timestamp},v1=${digest}`,
    timestamp,
    v1Signature: `v1=${digest}`,
  };
};

const parseCombinedMailquiltSignature = (header: string) => {
  if (!header.includes(",")) {
    return null;
  }

  let timestamp: string | undefined;
  const signatures: string[] = [];

  for (const part of header.split(",")) {
    const trimmed = part.trim();

    if (trimmed.length === 0) {
      continue;
    }

    const eqIndex = trimmed.indexOf("=");

    if (eqIndex <= 0) {
      return { ok: false as const };
    }

    const key = trimmed.slice(0, eqIndex).trim().toLowerCase();
    const value = trimmed.slice(eqIndex + 1).trim();

    if (key === "t") {
      if (timestamp !== undefined || !TIMESTAMP_PATTERN.test(value)) {
        return { ok: false as const };
      }

      timestamp = value;
    } else if (key === "v1") {
      if (!HEX_64_PATTERN.test(value)) {
        return { ok: false as const };
      }

      signatures.push(value);
    }
  }

  if (timestamp === undefined || signatures.length === 0) {
    return { ok: false as const };
  }

  return { ok: true as const, signatures, timestamp };
};

const verifyMailquiltV1 = (input: {
  readonly maxSkewSeconds: number;
  readonly mqSignature: string | undefined;
  readonly mqTimestamp: string | undefined;
  readonly nowSeconds: number;
  readonly rawBody: string;
  readonly secret: string;
}) => {
  const {
    maxSkewSeconds,
    mqSignature,
    mqTimestamp,
    nowSeconds,
    rawBody,
    secret,
  } = input;

  if (mqSignature === undefined) {
    return {
      reason: "Missing X-Mailquilt-Signature header.",
      scheme: "mailquilt-v1",
      status: "missing",
    } satisfies SignatureVerificationResult;
  }

  const combined = parseCombinedMailquiltSignature(mqSignature);
  let resolvedTimestamp: string;
  let candidateHexes: readonly string[];

  if (combined === null) {
    if (mqTimestamp === undefined || !TIMESTAMP_PATTERN.test(mqTimestamp)) {
      return {
        reason: "Missing or malformed X-Mailquilt-Timestamp header.",
        scheme: "mailquilt-v1",
        status: "invalid",
      } satisfies SignatureVerificationResult;
    }

    const match = MAILQUILT_SIGNATURE_PATTERN.exec(mqSignature);
    const hex = match?.groups?.hex;

    if (hex === undefined) {
      return {
        reason: "Malformed X-Mailquilt-Signature header.",
        scheme: "mailquilt-v1",
        status: "invalid",
      } satisfies SignatureVerificationResult;
    }

    resolvedTimestamp = mqTimestamp;
    candidateHexes = [hex];
  } else {
    if (!combined.ok) {
      return {
        reason: "Malformed X-Mailquilt-Signature header.",
        scheme: "mailquilt-v1",
        status: "invalid",
      } satisfies SignatureVerificationResult;
    }

    if (mqTimestamp !== undefined && mqTimestamp !== combined.timestamp) {
      return {
        reason:
          "X-Mailquilt-Timestamp header does not match timestamp in X-Mailquilt-Signature.",
        scheme: "mailquilt-v1",
        status: "invalid",
      } satisfies SignatureVerificationResult;
    }

    resolvedTimestamp = combined.timestamp;
    candidateHexes = combined.signatures;
  }

  const parsedTimestamp = Number(resolvedTimestamp);

  if (
    !Number.isSafeInteger(parsedTimestamp) ||
    Math.abs(nowSeconds - parsedTimestamp) > maxSkewSeconds
  ) {
    return {
      reason: `Timestamp ${resolvedTimestamp} is outside the ±${maxSkewSeconds}s window.`,
      scheme: "mailquilt-v1",
      status: "expired",
    } satisfies SignatureVerificationResult;
  }

  const expectedHex = createHmac("sha256", secret)
    .update(`${resolvedTimestamp}.${rawBody}`, "utf-8")
    .digest("hex");

  const matched = candidateHexes.some((hex) =>
    timingSafeHexEqual(expectedHex, hex)
  );

  if (!matched) {
    return {
      reason: "HMAC-SHA256 digest mismatch.",
      scheme: "mailquilt-v1",
      status: "invalid",
    } satisfies SignatureVerificationResult;
  }

  return {
    reason: null,
    scheme: "mailquilt-v1",
    status: "verified",
  } satisfies SignatureVerificationResult;
};

const verifyFallbackHmac = (
  headers: Headers,
  rawBody: string,
  secret: string
) => {
  const fallbackHeader =
    lookupHeader(headers, "x-webhook-signature") ??
    lookupHeader(headers, "x-cal-signature-256");

  if (fallbackHeader === undefined) {
    return {
      reason: "No supported signature header found.",
      scheme: null,
      status: "missing",
    } satisfies SignatureVerificationResult;
  }

  const fallbackMatch = SHA256_SIGNATURE_PATTERN.exec(fallbackHeader);
  const fallbackHex = fallbackMatch?.groups?.hex;

  if (fallbackHex === undefined) {
    return {
      reason: "Malformed raw HMAC-SHA256 signature header.",
      scheme: "raw-hmac-sha256",
      status: "invalid",
    } satisfies SignatureVerificationResult;
  }

  const expectedRawHex = createHmac("sha256", secret)
    .update(rawBody, "utf-8")
    .digest("hex");

  if (!timingSafeHexEqual(expectedRawHex, fallbackHex)) {
    return {
      reason: "Raw HMAC-SHA256 digest mismatch.",
      scheme: "raw-hmac-sha256",
      status: "invalid",
    } satisfies SignatureVerificationResult;
  }

  return {
    reason: null,
    scheme: "raw-hmac-sha256",
    status: "verified",
  } satisfies SignatureVerificationResult;
};

/** Verifies an incoming webhook's HMAC-SHA256 signature using constant-time comparison. */
export const verifyWebhookSignature = (input: {
  readonly headers: Headers;
  readonly maxSkewSeconds?: number;
  readonly nowSeconds?: number;
  readonly rawBody: string;
  readonly secret: string | undefined;
}) => {
  if (input.secret === undefined || input.secret.length === 0) {
    return {
      reason: null,
      scheme: null,
      status: "skipped",
    } satisfies SignatureVerificationResult;
  }

  const mqSignature = lookupHeader(input.headers, MAILQUILT_SIGNATURE_HEADER);
  const mqTimestamp = lookupHeader(input.headers, MAILQUILT_TIMESTAMP_HEADER);

  if (mqSignature !== undefined || mqTimestamp !== undefined) {
    return verifyMailquiltV1({
      maxSkewSeconds: input.maxSkewSeconds ?? DEFAULT_MAX_SKEW_SECONDS,
      mqSignature,
      mqTimestamp,
      nowSeconds: input.nowSeconds ?? Math.floor(Date.now() / 1000),
      rawBody: input.rawBody,
      secret: input.secret,
    });
  }

  return verifyFallbackHmac(input.headers, input.rawBody, input.secret);
};

/** Returns a safe header summary with auth, secret, token, cookie, and signature headers redacted. */
export const redactHeadersForLog = (headers: Headers) => {
  const entries: [string, string][] = [];

  for (const [key, value] of headers.entries()) {
    const lower = key.toLowerCase();

    entries.push([
      lower,
      SENSITIVE_HEADER_FRAGMENT.test(lower) ? "[REDACTED]" : value,
    ]);
  }

  return Object.fromEntries(entries);
};

/** Extracts a concise event type from headers or JSON body without throwing on non-JSON payloads. */
export const inferWebhookEventType = (headers: Headers, rawBody: string) => {
  const fromHeader = lookupHeader(headers, MAILQUILT_EVENT_HEADER);

  if (fromHeader !== undefined && fromHeader.length > 0) {
    return fromHeader;
  }

  if (rawBody.trim().length === 0) {
    return "unknown";
  }

  const parsed = parseJsonText(rawBody);

  if (!parsed.ok) {
    return "raw";
  }

  if (!isJsonObject(parsed.value)) {
    return "unknown";
  }

  const { event, events, kind, type } = parsed.value;

  if (isJsonString(type) && type.length > 0) {
    return type;
  }

  if (isJsonString(event) && event.length > 0) {
    return event;
  }

  if (isJsonString(kind) && kind.length > 0) {
    return kind;
  }

  if (isJsonArray(events) && events.length > 0) {
    const [first] = events;

    if (isJsonObject(first) && isJsonString(first.kind)) {
      return first.kind;
    }

    if (isJsonObject(first) && isJsonString(first.type)) {
      return first.type;
    }
  }

  return "unknown";
};

/** Builds a realistic Mailquilt test webhook payload for `mailquilt webhooks trigger`. */
export const buildSyntheticWebhookPayload = (input: {
  readonly deliveryId?: string | undefined;
  readonly eventType: string;
  readonly organizationId?: string | undefined;
  readonly recipient: string;
}) => {
  const eventId = `evt_test_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const occurredAt = new Date().toISOString();

  if (isSmtpFeedbackEvent(input.eventType)) {
    return {
      events: [
        {
          eventId,
          kind: input.eventType,
          messageId: `<${eventId}@mailquilt.local>`,
          recipient: input.recipient,
        },
      ],
    };
  }

  return {
    data: {
      email: input.recipient,
      messageId: `<${eventId}@mailquilt.local>`,
      source: "mailquilt-cli-trigger",
    },
    event: input.eventType,
    id: input.deliveryId ?? eventId,
    occurredAt,
    organizationId: input.organizationId ?? "org_00000000000000000000000000",
  };
};
