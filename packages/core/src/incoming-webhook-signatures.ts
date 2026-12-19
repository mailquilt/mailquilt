import { INCOMING_WEBHOOK_CALENDLY_REPLAY_WINDOW_SECONDS } from "@repo/domain";
import type { IncomingWebhookAuthMode } from "@repo/domain";
import { DateTime, Effect, Redacted, Result } from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Base64, Hex } from "effect/encoding";

import { encodeUtf8 } from "./utf8.ts";

const SHA256_BYTES = 32;

const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/iu;

const INTEGER_PATTERN = /^\d+$/u;

const BEARER_PREFIX_PATTERN = /^Bearer\s+(?<token>.+)$/iu;

const SHARED_SECRET_COMPARE_KEY = encodeUtf8(
  "mailquilt-incoming-webhook-shared-secret-v1"
);

const DEFAULT_CUSTOM_HMAC_HEADER = "x-webhook-signature";

const DEFAULT_SHARED_SECRET_HEADER = "x-mailquilt-secret";

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "typeform-signature",
  "tally-signature",
  "x-cal-signature-256",
  "calendly-webhook-signature",
  "x-webhook-signature",
  "x-mailquilt-secret",
  "x-api-key",
]);

const SENSITIVE_HEADER_FRAGMENT =
  /(?:secret|token|signature|auth|cookie|key)/iu;

const MAX_SCRUBBED_HEADER_VALUE_LENGTH = 256;

const MAX_SCRUBBED_HEADERS = 32;

const lookupHeader = (
  headers: Readonly<Record<string, string | undefined>>,
  name: string
) => {
  const lower = name.toLowerCase();

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower && value !== undefined) {
      return value.trim();
    }
  }
};

const decodeHexTag = (raw: string) => {
  const cleaned = raw.trim();

  if (!HEX_SHA256_PATTERN.test(cleaned)) {
    return null;
  }

  const decoded = Hex.decode(cleaned.toLowerCase());

  if (
    Result.isFailure(decoded) ||
    decoded.success.byteLength !== SHA256_BYTES
  ) {
    return null;
  }

  return decoded.success;
};

const decodeBase64Tag = (raw: string) => {
  const decoded = Base64.decode(raw.trim());

  if (
    Result.isFailure(decoded) ||
    decoded.success.byteLength !== SHA256_BYTES
  ) {
    return null;
  }

  return decoded.success;
};

const parseCalendlyHeader = (raw: string) => {
  let timestampRaw: string | undefined;
  let signatureRaw: string | undefined;

  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf("=");

    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();

    if (key === "t") {
      timestampRaw = value;
    } else if (key === "v1") {
      signatureRaw = value;
    }
  }

  if (
    timestampRaw === undefined ||
    signatureRaw === undefined ||
    !INTEGER_PATTERN.test(timestampRaw)
  ) {
    return null;
  }

  const timestampSeconds = Number(timestampRaw);

  if (!Number.isSafeInteger(timestampSeconds)) {
    return null;
  }

  const tag = decodeHexTag(signatureRaw);

  if (tag === null) {
    return null;
  }

  return { tag, timestampRaw, timestampSeconds };
};

const verifyHmacTag = (
  secret: string,
  signedPayload: string,
  tag: Uint8Array
) =>
  Effect.gen(function* verifyMac() {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, encodeUtf8(secret));

    return yield* mac.verify(key, tag, encodeUtf8(signedPayload));
  }).pipe(
    Effect.provide(Mac.layerWebCrypto),
    Effect.provide(SecureRandom.layerWebCrypto),
    Effect.orDie
  );

const verifySharedSecretConstantTime = (expected: string, provided: string) =>
  Effect.gen(function* verifySecret() {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, SHARED_SECRET_COMPARE_KEY);
    const expectedTag = yield* mac.sign(key, encodeUtf8(expected));

    return yield* mac.verify(key, expectedTag, encodeUtf8(provided));
  }).pipe(
    Effect.provide(Mac.layerWebCrypto),
    Effect.provide(SecureRandom.layerWebCrypto),
    Effect.orDie
  );

interface SignatureCheckContext {
  readonly authHeader: string | null;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly now: DateTime.Utc;
  readonly rawBody: string;
  readonly secretValue: string;
}

const verifyTypeform = (context: SignatureCheckContext) => {
  const header = lookupHeader(context.headers, "typeform-signature");

  if (header === undefined || !header.startsWith("sha256=")) {
    return Effect.succeed(false);
  }

  const tag = decodeBase64Tag(header.slice("sha256=".length));

  if (tag === null) {
    return Effect.succeed(false);
  }

  return verifyHmacTag(context.secretValue, context.rawBody, tag);
};

const verifyTally = (context: SignatureCheckContext) => {
  const header = lookupHeader(context.headers, "tally-signature");

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const tag = decodeBase64Tag(header);

  if (tag === null) {
    return Effect.succeed(false);
  }

  return verifyHmacTag(context.secretValue, context.rawBody, tag);
};

const verifyCalcom = (context: SignatureCheckContext) => {
  const header = lookupHeader(context.headers, "x-cal-signature-256");

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const tag = decodeHexTag(header);

  if (tag === null) {
    return Effect.succeed(false);
  }

  return verifyHmacTag(context.secretValue, context.rawBody, tag);
};

const verifyCalendly = (context: SignatureCheckContext) => {
  const header = lookupHeader(context.headers, "calendly-webhook-signature");

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const parsed = parseCalendlyHeader(header);

  if (parsed === null) {
    return Effect.succeed(false);
  }

  const nowSeconds = Math.floor(DateTime.toEpochMillis(context.now) / 1000);

  if (
    Math.abs(nowSeconds - parsed.timestampSeconds) >
    INCOMING_WEBHOOK_CALENDLY_REPLAY_WINDOW_SECONDS
  ) {
    return Effect.succeed(false);
  }

  return verifyHmacTag(
    context.secretValue,
    `${parsed.timestampRaw}.${context.rawBody}`,
    parsed.tag
  );
};

const verifyCustomHmac = (context: SignatureCheckContext) => {
  const headerName = context.authHeader ?? DEFAULT_CUSTOM_HMAC_HEADER;
  const header = lookupHeader(context.headers, headerName);

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const stripped = header.startsWith("sha256=")
    ? header.slice("sha256=".length)
    : header;

  const tag = decodeHexTag(stripped);

  if (tag === null) {
    return Effect.succeed(false);
  }

  return verifyHmacTag(context.secretValue, context.rawBody, tag);
};

const readSharedSecretCandidate = (
  headers: Readonly<Record<string, string | undefined>>,
  customHeader: string | null
) => {
  if (customHeader !== null && customHeader.trim() !== "") {
    return lookupHeader(headers, customHeader);
  }

  const headerSecret = lookupHeader(headers, DEFAULT_SHARED_SECRET_HEADER);

  if (headerSecret !== undefined) {
    return headerSecret;
  }

  const auth = lookupHeader(headers, "authorization");

  const bearerMatch =
    auth === undefined ? null : BEARER_PREFIX_PATTERN.exec(auth);

  return bearerMatch?.groups?.token?.trim();
};

const verifySharedSecret = (context: SignatureCheckContext) => {
  const provided = readSharedSecretCandidate(
    context.headers,
    context.authHeader
  );

  if (provided === undefined || provided.length === 0) {
    return Effect.succeed(false);
  }

  return verifySharedSecretConstantTime(context.secretValue, provided);
};

const VERIFIERS_BY_MODE: Record<
  IncomingWebhookAuthMode,
  (context: SignatureCheckContext) => Effect.Effect<boolean>
> = {
  "hmac-calcom": verifyCalcom,
  "hmac-calendly": verifyCalendly,
  "hmac-custom": verifyCustomHmac,
  "hmac-tally": verifyTally,
  "hmac-typeform": verifyTypeform,
  "shared-secret": verifySharedSecret,
};

/**
 * Verifies an Incoming Webhook request's signature or shared secret in constant
 * time using WebCrypto HMAC-SHA256 across all 6 supported authentication modes.
 */
export const verifyIncomingWebhookSignature = (input: {
  readonly authHeader: string | null;
  readonly authMode: IncomingWebhookAuthMode;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly now: DateTime.Utc;
  readonly rawBody: string;
  readonly secret: Redacted.Redacted<string>;
}) =>
  VERIFIERS_BY_MODE[input.authMode]({
    authHeader: input.authHeader,
    headers: input.headers,
    now: input.now,
    rawBody: input.rawBody,
    secretValue: Redacted.value(input.secret),
  });

/**
 * Strips authentication, signature, token, key, and cookie headers before
 * storing request metadata alongside a captured webhook sample.
 */
export const scrubIncomingWebhookHeaders = (
  headers: Readonly<Record<string, string | undefined>>,
  authHeader: string | null
) => {
  const configuredLower = authHeader?.trim().toLowerCase() ?? "";
  const scrubbed: Record<string, string> = {};
  let count = 0;

  for (const [rawKey, rawValue] of Object.entries(headers)) {
    if (count >= MAX_SCRUBBED_HEADERS || rawValue === undefined) {
      continue;
    }

    const lowerKey = rawKey.toLowerCase();

    if (
      lowerKey === configuredLower ||
      SENSITIVE_HEADER_NAMES.has(lowerKey) ||
      SENSITIVE_HEADER_FRAGMENT.test(lowerKey)
    ) {
      continue;
    }

    scrubbed[lowerKey] = rawValue.slice(0, MAX_SCRUBBED_HEADER_VALUE_LENGTH);
    count += 1;
  }

  return scrubbed;
};
