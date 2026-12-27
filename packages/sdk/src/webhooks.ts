import { isStringValue } from "./json.ts";

/**
 * Canonical Mailquilt webhook HTTP header names. Outbound Webhooks send
 * `deliveryId`, `event`, and `signature`; `timestamp` is used by split-header
 * inbound SMTP feedback webhooks and CLI verification.
 * @public
 */
export const MAILQUILT_WEBHOOK_HEADERS = {
  deliveryId: "x-mailquilt-delivery-id",
  event: "x-mailquilt-event",
  signature: "x-mailquilt-signature",
  timestamp: "x-mailquilt-timestamp",
} as const;

const DEFAULT_TOLERANCE_SECONDS = 300;
const MAX_V1_SIGNATURES = 10;
const TIMESTAMP_PATTERN = /^\d{1,12}$/u;
const HEX_64_PATTERN = /^[0-9a-f]{64}$/iu;

const encoder = new TextEncoder();

/** Options for verifying an inbound Mailquilt Outbound Webhook signature. @public */
export interface VerifyWebhookSignatureOptions {
  /**
   * Optional current Unix timestamp in seconds (defaults to `Math.floor(Date.now() / 1000)`).
   * Useful for deterministic unit tests.
   */
  readonly nowSeconds?: number | undefined;
  /** Raw UTF-8 request body string or exact wire bytes (never `JSON.stringify(req.body)`). */
  readonly payload: ArrayBuffer | string | Uint8Array;
  /** Signing secret (`whsec_...`) from your Mailquilt Outbound Webhook configuration. */
  readonly secret: string;
  /**
   * Value of the `X-Mailquilt-Signature` header (`t=<unix>,v1=<hex>` for
   * Outbound Webhooks, or `v1=<hex>` when paired with `timestampHeader`).
   */
  readonly signatureHeader: string | null | undefined;
  /**
   * Optional `X-Mailquilt-Timestamp` header value when verifying split-header
   * CLI/SMTP feedback webhooks.
   */
  readonly timestampHeader?: string | null | undefined;
  /**
   * Maximum allowed clock skew in seconds (defaults to `300`, i.e. ±5 minutes).
   * Rejects negative or non-finite values; set to `0` to disable timestamp freshness enforcement.
   */
  readonly toleranceSeconds?: number | undefined;
}

/** Result returned by `verifyWebhookSignature`. @public */
export type VerifyWebhookSignatureResult =
  | {
      readonly ok: true;
      readonly timestampSeconds: number;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "expired"
        | "invalid_format"
        | "invalid_secret"
        | "invalid_signature"
        | "invalid_tolerance"
        | "missing_signature";
    };

/** Backward-compatible alias for `VerifyWebhookSignatureOptions`. @public */
export type VerifyOutboundWebhookOptions = VerifyWebhookSignatureOptions;

/** Backward-compatible alias for `VerifyWebhookSignatureResult`. @public */
export type VerifyOutboundWebhookResult = VerifyWebhookSignatureResult;

const importHmacKey = async (secret: string) =>
  await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );

const bytesToLowerHex = (bytes: Uint8Array) => {
  let out = "";

  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }

  return out;
};

const hexToBytes = (hex: string) => {
  const bytes = new Uint8Array(hex.length / 2);

  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }

  return bytes;
};

const constantTimeEqualBytes = (expected: Uint8Array, actual: Uint8Array) => {
  if (expected.byteLength !== actual.byteLength) {
    return false;
  }

  let diffSum = 0;

  for (let index = 0; index < expected.byteLength; index += 1) {
    const delta = (expected[index] ?? 0) - (actual[index] ?? 0);

    diffSum += delta * delta;
  }

  return diffSum === 0;
};

const toPayloadBytes = (payload: ArrayBuffer | string | Uint8Array) => {
  if (isStringValue(payload)) {
    return encoder.encode(payload);
  }

  if (payload instanceof ArrayBuffer) {
    return new Uint8Array(payload);
  }

  return payload;
};

const concatSignedBytes = (
  timestamp: string,
  payload: ArrayBuffer | string | Uint8Array
) => {
  const prefix = encoder.encode(`${timestamp}.`);
  const body = toPayloadBytes(payload);
  const combined = new Uint8Array(prefix.byteLength + body.byteLength);

  combined.set(prefix, 0);
  combined.set(body, prefix.byteLength);

  return combined;
};

const computeHmacBytes = async (
  secret: string,
  timestamp: string,
  payload: ArrayBuffer | string | Uint8Array
) => {
  const key = await importHmacKey(secret);
  const signedBytes = concatSignedBytes(timestamp, payload);
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, signedBytes);

  return new Uint8Array(signatureBuffer);
};

const parseSignaturePart = (rawPart: string) => {
  const part = rawPart.trim();

  if (part === "") {
    return null;
  }

  const eqIndex = part.indexOf("=");

  if (eqIndex <= 0 || eqIndex === part.length - 1) {
    return null;
  }

  const key = part.slice(0, eqIndex).trim();
  const value = part.slice(eqIndex + 1).trim();

  if (key === "" || value === "") {
    return null;
  }

  return { key, value };
};

const resolveTimestamp = (
  headerTimestamp: string | null,
  timestampHeader: string | null | undefined
) => {
  const fallback = timestampHeader?.trim() ?? "";

  if (fallback !== "") {
    if (headerTimestamp !== null && headerTimestamp !== fallback) {
      return null;
    }

    return headerTimestamp ?? fallback;
  }

  return headerTimestamp;
};

const parseSignatureHeader = (
  signatureHeader: string,
  timestampHeader: string | null | undefined
) => {
  const trimmed = signatureHeader.trim();

  if (trimmed === "") {
    return null;
  }

  let headerTimestamp: string | null = null;
  const signatures: Uint8Array[] = [];

  for (const rawPart of trimmed.split(",")) {
    const parsedPart = parseSignaturePart(rawPart);

    if (parsedPart === null) {
      return null;
    }

    if (parsedPart.key === "t") {
      if (headerTimestamp !== null) {
        return null;
      }

      headerTimestamp = parsedPart.value;
    } else if (parsedPart.key === "v1") {
      if (
        !HEX_64_PATTERN.test(parsedPart.value) ||
        signatures.length >= MAX_V1_SIGNATURES
      ) {
        return null;
      }

      signatures.push(hexToBytes(parsedPart.value.toLowerCase()));
    }
  }

  const timestamp = resolveTimestamp(headerTimestamp, timestampHeader);

  if (
    timestamp === null ||
    !TIMESTAMP_PATTERN.test(timestamp) ||
    signatures.length === 0
  ) {
    return null;
  }

  const timestampSeconds = Number(timestamp);

  if (!Number.isSafeInteger(timestampSeconds)) {
    return null;
  }

  return {
    signatures,
    timestamp,
    timestampSeconds,
  };
};

/**
 * Computes a Mailquilt Outbound Webhook `X-Mailquilt-Signature` header value
 * (`t=<unix>,v1=<64-hex>`) using Web Crypto HMAC-SHA256 over `${timestamp}.${rawBody}`.
 * @public
 */
export const signWebhookPayload = async (input: {
  readonly payload: ArrayBuffer | string | Uint8Array;
  readonly secret: string;
  readonly timestampSeconds?: number | undefined;
}) => {
  if (input.secret.trim() === "") {
    throw new Error("Webhook signing secret must not be empty.");
  }

  const timestampSeconds =
    input.timestampSeconds ?? Math.floor(Date.now() / 1000);

  if (!Number.isSafeInteger(timestampSeconds) || timestampSeconds < 0) {
    throw new Error("timestampSeconds must be a non-negative safe integer.");
  }

  const timestamp = String(timestampSeconds);

  if (!TIMESTAMP_PATTERN.test(timestamp)) {
    throw new Error(
      "timestampSeconds must be a Unix timestamp in seconds (at most 12 digits)."
    );
  }

  const macBytes = await computeHmacBytes(
    input.secret,
    timestamp,
    input.payload
  );

  return `t=${timestamp},v1=${bytesToLowerHex(macBytes)}`;
};

/** Backward-compatible alias for `signWebhookPayload`. @public */
export const signOutboundWebhookPayload = signWebhookPayload;

/**
 * Verifies a Mailquilt Outbound Webhook `X-Mailquilt-Signature` header
 * (`t=<unix>,v1=<64-hex>`) using Web Crypto HMAC-SHA256 over `${timestamp}.${rawBody}`
 * and constant-time byte comparison. Supports multiple `v1=` signatures during
 * secret rotation and split `X-Mailquilt-Timestamp` + `v1=<hex>` headers.
 * @public
 */
export const verifyWebhookSignature = async (
  options: VerifyWebhookSignatureOptions
) => {
  if (options.secret.trim() === "") {
    return {
      ok: false,
      reason: "invalid_secret",
    } satisfies VerifyWebhookSignatureResult;
  }

  const toleranceSeconds =
    options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;

  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);

  if (
    !Number.isFinite(toleranceSeconds) ||
    toleranceSeconds < 0 ||
    !Number.isFinite(nowSeconds)
  ) {
    return {
      ok: false,
      reason: "invalid_tolerance",
    } satisfies VerifyWebhookSignatureResult;
  }

  if (
    options.signatureHeader === null ||
    options.signatureHeader === undefined ||
    options.signatureHeader.trim() === ""
  ) {
    return {
      ok: false,
      reason: "missing_signature",
    } satisfies VerifyWebhookSignatureResult;
  }

  const parsed = parseSignatureHeader(
    options.signatureHeader,
    options.timestampHeader
  );

  if (parsed === null) {
    return {
      ok: false,
      reason: "invalid_format",
    } satisfies VerifyWebhookSignatureResult;
  }

  if (
    toleranceSeconds > 0 &&
    Math.abs(nowSeconds - parsed.timestampSeconds) > toleranceSeconds
  ) {
    return {
      ok: false,
      reason: "expired",
    } satisfies VerifyWebhookSignatureResult;
  }

  const expectedBytes = await computeHmacBytes(
    options.secret,
    parsed.timestamp,
    options.payload
  );

  let matched = false;

  for (const candidateBytes of parsed.signatures) {
    if (constantTimeEqualBytes(expectedBytes, candidateBytes)) {
      matched = true;
    }
  }

  if (!matched) {
    return {
      ok: false,
      reason: "invalid_signature",
    } satisfies VerifyWebhookSignatureResult;
  }

  return {
    ok: true,
    timestampSeconds: parsed.timestampSeconds,
  } satisfies VerifyWebhookSignatureResult;
};

/** Backward-compatible alias for `verifyWebhookSignature`. @public */
export const verifyOutboundWebhookSignature = verifyWebhookSignature;
