import {
  INCOMING_WEBHOOK_REPLAY_WINDOW_SECONDS,
  isSensitiveIncomingWebhookHeader,
} from "@repo/domain";
import type { IncomingWebhookAuthMode } from "@repo/domain";
import { DateTime, Effect, Redacted, Result } from "effect";
import { Base64, Hex } from "effect/encoding";

import {
  verifyHmacSha256,
  verifyHmacSha256Bytes,
  verifySharedSecretSha256,
} from "../security/hmac-sha256.ts";
import { encodeUtf8 } from "../shared/utf8.ts";

const SHA256_BYTES = 32;

const MAX_SIGNATURE_CANDIDATES = 10;

const MAX_SIGNATURE_HEADER_LENGTH = 4096;

const MAX_SIGNATURE_HEADER_PARTS = 32;

const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/iu;

const INTEGER_PATTERN = /^(?:0|[1-9]\d*)$/u;

const STRICT_BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;

const BEARER_PREFIX_PATTERN = /^Bearer\s+(?<token>.+)$/iu;

const STANDARD_WEBHOOKS_SECRET_PREFIXES = ["v1,whsec_", "whsec_"] as const;

const DEFAULT_CUSTOM_HMAC_HEADER = "x-webhook-signature";

const DEFAULT_SHARED_SECRET_HEADER = "x-mailquilt-secret";

const SENSITIVE_HEADER_FRAGMENT =
  /(?:secret|token|signature|auth|cookie|key|hmac)/iu;

const MAX_SCRUBBED_HEADER_VALUE_LENGTH = 256;

const MAX_SCRUBBED_HEADERS = 32;

/** Case-insensitive lookup for a trimmed HTTP header value. */
export const lookupIncomingWebhookHeader = (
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

const isWithinReplayWindow = (now: DateTime.Utc, timestampSeconds: number) => {
  const nowSeconds = Math.floor(DateTime.toEpochMillis(now) / 1000);

  return (
    Math.abs(nowSeconds - timestampSeconds) <=
    INCOMING_WEBHOOK_REPLAY_WINDOW_SECONDS
  );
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

const decodeStrictBase64 = (raw: string, allowUnpadded: boolean) => {
  const cleaned = raw.trim();

  if (cleaned.length === 0 || !STRICT_BASE64_PATTERN.test(cleaned)) {
    return null;
  }

  const hasPadding = cleaned.includes("=");
  const remainder = cleaned.length % 4;

  if (remainder === 1 || (hasPadding && remainder !== 0)) {
    return null;
  }

  if (remainder !== 0 && !allowUnpadded) {
    return null;
  }

  const padded =
    remainder === 0 ? cleaned : `${cleaned}${"=".repeat(4 - remainder)}`;

  const decoded = Base64.decode(padded);

  if (Result.isFailure(decoded)) {
    return null;
  }

  return decoded.success;
};

const decodeBase64Tag = (raw: string) => {
  const decoded = decodeStrictBase64(raw, false);

  if (decoded === null || decoded.byteLength !== SHA256_BYTES) {
    return null;
  }

  return decoded;
};

const parseDelimitedTimestampedHexHeader = (
  raw: string,
  delimiter: "," | ";",
  timestampKey: string,
  signatureKey: string
) => {
  if (raw.length > MAX_SIGNATURE_HEADER_LENGTH) {
    return null;
  }

  let timestampRaw: string | undefined;
  const tags: Uint8Array[] = [];
  let scannedParts = 0;

  for (const part of raw.split(delimiter)) {
    scannedParts += 1;

    if (scannedParts > MAX_SIGNATURE_HEADER_PARTS) {
      return null;
    }

    const trimmed = part.trim();
    const separator = trimmed.indexOf("=");

    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();

    if (key === timestampKey) {
      if (timestampRaw !== undefined && timestampRaw !== value) {
        return null;
      }

      timestampRaw = value;
    } else if (key === signatureKey) {
      if (tags.length >= MAX_SIGNATURE_CANDIDATES) {
        continue;
      }

      const tag = decodeHexTag(value);

      if (tag !== null) {
        tags.push(tag);
      }
    }
  }

  if (
    timestampRaw === undefined ||
    tags.length === 0 ||
    !INTEGER_PATTERN.test(timestampRaw)
  ) {
    return null;
  }

  const timestampSeconds = Number(timestampRaw);

  if (!Number.isSafeInteger(timestampSeconds)) {
    return null;
  }

  return { tags, timestampRaw, timestampSeconds };
};

const decodeStandardWebhooksSecretBytes = (
  secret: Redacted.Redacted<string>
) => {
  const raw = Redacted.value(secret);

  for (const prefix of STANDARD_WEBHOOKS_SECRET_PREFIXES) {
    if (raw.startsWith(prefix)) {
      const encoded = raw.slice(prefix.length);
      const decoded = decodeStrictBase64(encoded, true);

      return decoded !== null && decoded.byteLength > 0 ? decoded : null;
    }
  }

  const decoded = decodeStrictBase64(raw, false);

  if (decoded !== null && decoded.byteLength > 0) {
    return decoded;
  }

  const utf8 = encodeUtf8(raw);

  return utf8.byteLength > 0 ? utf8 : null;
};

const parseStandardWebhooksSignatures = (raw: string) => {
  if (raw.length > MAX_SIGNATURE_HEADER_LENGTH) {
    return [];
  }

  const tags: Uint8Array[] = [];
  let scannedTokens = 0;

  for (const token of raw.split(/\s+/u)) {
    scannedTokens += 1;

    if (
      scannedTokens > MAX_SIGNATURE_HEADER_PARTS ||
      tags.length >= MAX_SIGNATURE_CANDIDATES
    ) {
      break;
    }

    if (!token.startsWith("v1,")) {
      continue;
    }

    const candidate = token.slice("v1,".length);

    if (candidate.includes(",")) {
      continue;
    }

    const tag = decodeBase64Tag(candidate);

    if (tag !== null) {
      tags.push(tag);
    }
  }

  return tags;
};

const verifyAnyHmacTag = (
  secret: Redacted.Redacted<string>,
  payload: string,
  tags: readonly Uint8Array[]
) =>
  Effect.gen(function* checkCandidateTags() {
    let matched = false;

    for (const tag of tags) {
      const valid = yield* verifyHmacSha256(secret, payload, tag);

      if (valid) {
        matched = true;
      }
    }

    return matched;
  });

interface SignatureCheckContext {
  readonly authHeader: string | null;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly now: DateTime.Utc;
  readonly rawBody: string;
  readonly secret: Redacted.Redacted<string>;
}

const verifyTypeform = (context: SignatureCheckContext) => {
  const header = lookupIncomingWebhookHeader(
    context.headers,
    "typeform-signature"
  );

  if (header === undefined || !header.startsWith("sha256=")) {
    return Effect.succeed(false);
  }

  const tag = decodeBase64Tag(header.slice("sha256=".length));

  if (tag === null) {
    return Effect.succeed(false);
  }

  return verifyHmacSha256(context.secret, context.rawBody, tag);
};

const verifyTally = (context: SignatureCheckContext) => {
  const header = lookupIncomingWebhookHeader(
    context.headers,
    "tally-signature"
  );

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const tag = decodeBase64Tag(header);

  if (tag === null) {
    return Effect.succeed(false);
  }

  return verifyHmacSha256(context.secret, context.rawBody, tag);
};

const verifyCalcom = (context: SignatureCheckContext) => {
  const header = lookupIncomingWebhookHeader(
    context.headers,
    "x-cal-signature-256"
  );

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const tag = decodeHexTag(header);

  if (tag === null) {
    return Effect.succeed(false);
  }

  return verifyHmacSha256(context.secret, context.rawBody, tag);
};

const verifyCalendly = (context: SignatureCheckContext) => {
  const header = lookupIncomingWebhookHeader(
    context.headers,
    "calendly-webhook-signature"
  );

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const parsed = parseDelimitedTimestampedHexHeader(header, ",", "t", "v1");

  if (
    parsed === null ||
    !isWithinReplayWindow(context.now, parsed.timestampSeconds)
  ) {
    return Effect.succeed(false);
  }

  return verifyAnyHmacTag(
    context.secret,
    `${parsed.timestampRaw}.${context.rawBody}`,
    parsed.tags
  );
};

type IncomingWebhookSignatureVerification =
  | { readonly valid: false }
  | {
      readonly headerFamily: "svix" | "webhook" | null;
      readonly valid: true;
      readonly webhookId: string | null;
    };

const INVALID_SIGNATURE: IncomingWebhookSignatureVerification = {
  valid: false,
};

const VALID_SIGNATURE: IncomingWebhookSignatureVerification = {
  headerFamily: null,
  valid: true,
  webhookId: null,
};

const toVerificationResult = (valid: boolean) =>
  valid ? VALID_SIGNATURE : INVALID_SIGNATURE;

const hasAnyStandardWebhooksHeader = (
  headers: Readonly<Record<string, string | undefined>>,
  prefix: "svix" | "webhook"
) =>
  lookupIncomingWebhookHeader(headers, `${prefix}-id`) !== undefined ||
  lookupIncomingWebhookHeader(headers, `${prefix}-timestamp`) !== undefined ||
  lookupIncomingWebhookHeader(headers, `${prefix}-signature`) !== undefined;

const readStandardWebhooksHeaderSet = (
  headers: Readonly<Record<string, string | undefined>>,
  prefix: "svix" | "webhook"
) => {
  const webhookId = lookupIncomingWebhookHeader(headers, `${prefix}-id`);

  const timestampRaw = lookupIncomingWebhookHeader(
    headers,
    `${prefix}-timestamp`
  );

  const signatureHeader = lookupIncomingWebhookHeader(
    headers,
    `${prefix}-signature`
  );

  if (
    webhookId === undefined ||
    webhookId.length === 0 ||
    timestampRaw === undefined ||
    signatureHeader === undefined
  ) {
    return null;
  }

  return { prefix, signatureHeader, timestampRaw, webhookId };
};

const verifyStandardWebhooks = (context: SignatureCheckContext) => {
  const hasWebhook = hasAnyStandardWebhooksHeader(context.headers, "webhook");
  const hasSvix = hasAnyStandardWebhooksHeader(context.headers, "svix");

  if (hasWebhook && hasSvix) {
    return Effect.succeed(INVALID_SIGNATURE);
  }

  let selectedPrefix: "svix" | "webhook" | null = null;

  if (hasWebhook) {
    selectedPrefix = "webhook";
  } else if (hasSvix) {
    selectedPrefix = "svix";
  }

  const headerSet =
    selectedPrefix === null
      ? null
      : readStandardWebhooksHeaderSet(context.headers, selectedPrefix);

  if (headerSet === null || !INTEGER_PATTERN.test(headerSet.timestampRaw)) {
    return Effect.succeed(INVALID_SIGNATURE);
  }

  const { prefix, signatureHeader, timestampRaw, webhookId } = headerSet;

  const timestampSeconds = Number(timestampRaw);

  if (
    !Number.isSafeInteger(timestampSeconds) ||
    !isWithinReplayWindow(context.now, timestampSeconds)
  ) {
    return Effect.succeed(INVALID_SIGNATURE);
  }

  const keyBytes = decodeStandardWebhooksSecretBytes(context.secret);

  if (keyBytes === null) {
    return Effect.succeed(INVALID_SIGNATURE);
  }

  const tags = parseStandardWebhooksSignatures(signatureHeader);

  if (tags.length === 0) {
    return Effect.succeed(INVALID_SIGNATURE);
  }

  const signedPayload = `${webhookId}.${timestampRaw}.${context.rawBody}`;

  return Effect.gen(function* checkStandardWebhookTags() {
    let matched = false;

    for (const tag of tags) {
      const valid = yield* verifyHmacSha256Bytes(keyBytes, signedPayload, tag);

      if (valid) {
        matched = true;
      }
    }

    if (!matched) {
      return INVALID_SIGNATURE;
    }

    return {
      headerFamily: prefix,
      valid: true,
      webhookId,
    } satisfies IncomingWebhookSignatureVerification;
  });
};

const verifyStripe = (context: SignatureCheckContext) => {
  const header = lookupIncomingWebhookHeader(
    context.headers,
    "stripe-signature"
  );

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const parsed = parseDelimitedTimestampedHexHeader(header, ",", "t", "v1");

  if (
    parsed === null ||
    !isWithinReplayWindow(context.now, parsed.timestampSeconds)
  ) {
    return Effect.succeed(false);
  }

  return verifyAnyHmacTag(
    context.secret,
    `${parsed.timestampRaw}.${context.rawBody}`,
    parsed.tags
  );
};

const verifyPaddle = (context: SignatureCheckContext) => {
  const header = lookupIncomingWebhookHeader(
    context.headers,
    "paddle-signature"
  );

  if (header === undefined) {
    return Effect.succeed(false);
  }

  const parsed = parseDelimitedTimestampedHexHeader(header, ";", "ts", "h1");

  if (
    parsed === null ||
    !isWithinReplayWindow(context.now, parsed.timestampSeconds)
  ) {
    return Effect.succeed(false);
  }

  return verifyAnyHmacTag(
    context.secret,
    `${parsed.timestampRaw}:${context.rawBody}`,
    parsed.tags
  );
};

const verifyCustomHmac = (context: SignatureCheckContext) => {
  const headerName = context.authHeader ?? DEFAULT_CUSTOM_HMAC_HEADER;
  const header = lookupIncomingWebhookHeader(context.headers, headerName);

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

  return verifyHmacSha256(context.secret, context.rawBody, tag);
};

const readSharedSecretCandidate = (
  headers: Readonly<Record<string, string | undefined>>,
  customHeader: string | null
) => {
  if (customHeader !== null && customHeader.trim() !== "") {
    return lookupIncomingWebhookHeader(headers, customHeader);
  }

  const headerSecret = lookupIncomingWebhookHeader(
    headers,
    DEFAULT_SHARED_SECRET_HEADER
  );

  if (headerSecret !== undefined) {
    return headerSecret;
  }

  const auth = lookupIncomingWebhookHeader(headers, "authorization");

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

  return verifySharedSecretSha256(context.secret, provided);
};

const wrapBooleanVerifier =
  (verifier: (context: SignatureCheckContext) => Effect.Effect<boolean>) =>
  (context: SignatureCheckContext) =>
    verifier(context).pipe(Effect.map(toVerificationResult));

const VERIFIERS_BY_MODE: Record<
  IncomingWebhookAuthMode,
  (
    context: SignatureCheckContext
  ) => Effect.Effect<IncomingWebhookSignatureVerification>
> = {
  "hmac-calcom": wrapBooleanVerifier(verifyCalcom),
  "hmac-calendly": wrapBooleanVerifier(verifyCalendly),
  "hmac-custom": wrapBooleanVerifier(verifyCustomHmac),
  "hmac-paddle": wrapBooleanVerifier(verifyPaddle),
  "hmac-stripe": wrapBooleanVerifier(verifyStripe),
  "hmac-tally": wrapBooleanVerifier(verifyTally),
  "hmac-typeform": wrapBooleanVerifier(verifyTypeform),
  "shared-secret": wrapBooleanVerifier(verifySharedSecret),
  "standard-webhooks": verifyStandardWebhooks,
};

/**
 * Verifies an Incoming Webhook request's signature or shared secret in constant
 * time using HMAC-SHA256 across all 9 supported authentication modes, returning
 * the authenticated header family and message ID for `standard-webhooks`.
 */
export const verifyIncomingWebhookRequest = (input: {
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
    secret: input.secret,
  });

/**
 * Verifies an Incoming Webhook request's signature or shared secret in constant
 * time using HMAC-SHA256 across all 9 supported authentication modes.
 */
export const verifyIncomingWebhookSignature = (input: {
  readonly authHeader: string | null;
  readonly authMode: IncomingWebhookAuthMode;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly now: DateTime.Utc;
  readonly rawBody: string;
  readonly secret: Redacted.Redacted<string>;
}) =>
  verifyIncomingWebhookRequest(input).pipe(
    Effect.map((result) => result.valid)
  );

/**
 * Strips authentication, signature, token, key, and cookie headers before
 * storing request metadata alongside a captured webhook sample.
 */
export const scrubIncomingWebhookHeaders = (
  headers: Readonly<Record<string, string | undefined>>,
  authHeader: string | null
) => {
  const scrubbed: Record<string, string> = {};
  let count = 0;

  for (const [rawKey, rawValue] of Object.entries(headers)) {
    if (count >= MAX_SCRUBBED_HEADERS || rawValue === undefined) {
      continue;
    }

    const lowerKey = rawKey.toLowerCase();

    if (
      isSensitiveIncomingWebhookHeader(lowerKey, authHeader) ||
      SENSITIVE_HEADER_FRAGMENT.test(lowerKey)
    ) {
      continue;
    }

    scrubbed[lowerKey] = rawValue.slice(0, MAX_SCRUBBED_HEADER_VALUE_LENGTH);
    count += 1;
  }

  return scrubbed;
};
