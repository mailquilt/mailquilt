import { Result, Schema, SchemaTransformation } from "effect";
import { Base64 } from "effect/encoding";

import {
  AccessKeyPart,
  MAX_CREDENTIAL_LENGTH,
  providerConnectionFields,
  providerSuppressionSyncResponseField,
} from "./provider-connection.ts";

/** How many SendGrid webhook setup requests a user may run in one window across Organizations. */
export const SENDGRID_WEBHOOK_SETUP_LIMIT = { max: 10, minutes: 10 } as const;

const PEM_PUBLIC_KEY_HEADER = /^\s*-----BEGIN PUBLIC KEY-----/u;

const PEM_PUBLIC_KEY_FOOTER = /-----END PUBLIC KEY-----\s*$/u;

const WHITESPACE = /\s+/gu;

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;

const P256_UNCOMPRESSED_SPKI_LENGTH = 91;

const P256_COMPRESSED_SPKI_LENGTH = 59;

const P256_UNCOMPRESSED_SPKI_PREFIX = [
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  0x04,
] as const;

const P256_COMPRESSED_SPKI_PREFIX = [
  0x30, 0x39, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x22, 0x00,
] as const;

const P256_PRIME =
  0xff_ff_ff_ff_00_00_00_01_00_00_00_00_00_00_00_00_00_00_00_00_ff_ff_ff_ff_ff_ff_ff_ff_ff_ff_ff_ffn;

const P256_A = P256_PRIME - 3n;

const P256_B =
  0x5a_c6_35_d8_aa_3a_93_e7_b3_eb_bd_55_76_98_86_bc_65_1d_06_b0_cc_53_b0_f6_3b_ce_3c_3e_27_d2_60_4bn;

const P256_SQRT_EXP = (P256_PRIME + 1n) / 4n;

const COORDINATE_BYTES = 32;

const BYTE_RADIX = 256n;

const hasPrefix = (bytes: Uint8Array, prefix: readonly number[]) =>
  prefix.every((expected, index) => bytes[index] === expected);

const bytesToBigInt = (bytes: Uint8Array) => {
  let result = 0n;

  for (const byte of bytes) {
    result = result * BYTE_RADIX + BigInt(byte);
  }

  return result;
};

const modPow = (base: bigint, exponent: bigint, modulus: bigint) => {
  let result = 1n;
  let current = base % modulus;
  let remaining = exponent;

  while (remaining > 0n) {
    if (remaining % 2n === 1n) {
      result = (result * current) % modulus;
    }

    current = (current * current) % modulus;
    remaining /= 2n;
  }

  return result;
};

const p256CurveRhs = (x: bigint) =>
  (x * x * x + P256_A * x + P256_B) % P256_PRIME;

const decodeBase64Bytes = (value: string) => {
  if (
    value.length === 0 ||
    value.length % 4 !== 0 ||
    !BASE64_PATTERN.test(value)
  ) {
    return null;
  }

  return Result.getOrNull(Base64.decode(value));
};

/**
 * Strips optional anchored PEM headers/footers and all whitespace from a
 * SendGrid Event Webhook ECDSA public key, returning a single-line base64 SPKI
 * string. Partial or truncated PEM wrappers are left intact so validation
 * rejects them.
 */
export const normalizeSendGridWebhookPublicKey = (raw: string) => {
  const trimmed = raw.trim();

  const unwrapped =
    PEM_PUBLIC_KEY_HEADER.test(trimmed) && PEM_PUBLIC_KEY_FOOTER.test(trimmed)
      ? trimmed
          .replace(PEM_PUBLIC_KEY_HEADER, "")
          .replace(PEM_PUBLIC_KEY_FOOTER, "")
      : trimmed;

  return unwrapped.replaceAll(WHITESPACE, "");
};

const isValidP256SpkiPublicKey = (value: string) => {
  const bytes = decodeBase64Bytes(value);

  if (bytes === null) {
    return false;
  }

  if (
    bytes.length === P256_UNCOMPRESSED_SPKI_LENGTH &&
    hasPrefix(bytes, P256_UNCOMPRESSED_SPKI_PREFIX)
  ) {
    const xStart = P256_UNCOMPRESSED_SPKI_PREFIX.length;
    const yStart = xStart + COORDINATE_BYTES;
    const x = bytesToBigInt(bytes.subarray(xStart, yStart));
    const y = bytesToBigInt(bytes.subarray(yStart, yStart + COORDINATE_BYTES));

    return (
      x < P256_PRIME &&
      y < P256_PRIME &&
      (y * y) % P256_PRIME === p256CurveRhs(x)
    );
  }

  if (
    bytes.length === P256_COMPRESSED_SPKI_LENGTH &&
    hasPrefix(bytes, P256_COMPRESSED_SPKI_PREFIX)
  ) {
    const tag = bytes[P256_COMPRESSED_SPKI_PREFIX.length];

    if (tag !== 0x02 && tag !== 0x03) {
      return false;
    }

    const xStart = P256_COMPRESSED_SPKI_PREFIX.length + 1;
    const x = bytesToBigInt(bytes.subarray(xStart, xStart + COORDINATE_BYTES));

    if (x >= P256_PRIME) {
      return false;
    }

    const rhs = p256CurveRhs(x);
    const root = modPow(rhs, P256_SQRT_EXP, P256_PRIME);

    return (root * root) % P256_PRIME === rhs;
  }

  return false;
};

/**
 * Write-only SendGrid Event Webhook ECDSA verification key (SPKI base64).
 * Accepts either SendGrid's raw base64 public key or a PEM-wrapped
 * `-----BEGIN PUBLIC KEY-----` block, validates that it encodes a valid NIST
 * P-256 ECDSA SPKI public key on the curve, and normalizes it to a single-line
 * base64 string held as `Redacted`.
 */
export const SendGridWebhookPublicKey = Schema.RedactedFromValue(
  Schema.String.pipe(
    Schema.decodeTo(
      Schema.String.check(
        Schema.isNonEmpty({
          message: "Enter the SendGrid Event Webhook verification key.",
        }),
        Schema.isMaxLength(MAX_CREDENTIAL_LENGTH, {
          message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.`,
        }),
        Schema.makeFilter(isValidP256SpkiPublicKey, {
          message:
            "Enter a valid base64 or PEM-encoded SendGrid ECDSA P-256 public key.",
        })
      ),
      SchemaTransformation.transform({
        decode: normalizeSendGridWebhookPublicKey,
        encode: (value) => value,
      })
    )
  )
);

/** Which SendGrid webhook state a SendGrid Provider Connection tracks. Holds no credentials. */
export const SendGridAccount = Schema.Struct({
  webhookConfigured: Schema.Boolean,
  webhookId: Schema.NullOr(Schema.String),
});

/**
 * The SendGrid API key entered when creating or updating a SendGrid Provider
 * Connection. Write-only and held as `Redacted` so it never reaches logs or
 * API responses.
 */
export const SendGridCredentials = Schema.Struct({
  apiKey: AccessKeyPart("Enter the SendGrid API key."),
});

/**
 * Credentials sealed in Postgres for a SendGrid Provider Connection: the API
 * key plus the optional normalized base64 ECDSA SPKI public key used to verify
 * SendGrid Event Webhook signatures.
 */
export const StoredSendGridCredentials = Schema.Struct({
  apiKey: AccessKeyPart("Enter the SendGrid API key."),
  webhookPublicKey: Schema.optionalKey(
    AccessKeyPart("Enter the SendGrid Event Webhook verification key.")
  ),
});

/** Input for saving a SendGrid Event Webhook ECDSA verification key manually. */
export const SendGridWebhookPublicKeyInput = Schema.Struct({
  webhookPublicKey: SendGridWebhookPublicKey,
});

/** Result of attempting to automatically configure a signed SendGrid Event Webhook. */
export const SendGridWebhookSetupResult = Schema.Struct({
  reason: Schema.NullOr(Schema.String),
  webhookConfigured: Schema.Boolean,
  webhookId: Schema.NullOr(Schema.String),
});

/**
 * One Organization's SendGrid account, as the API shows it: its dedicated
 * webhook ID (if created automatically) and whether signed bounce/complaint
 * webhooks are configured, never its API key or ECDSA public key.
 */
export class SendGridConnection extends Schema.Class<SendGridConnection>(
  "SendGridConnection"
)({
  ...providerConnectionFields,
  provider: Schema.Literal("sendgrid"),
  sendgrid: SendGridAccount,
  suppressionSync: providerSuppressionSyncResponseField,
}) {}

/**
 * Where a SendGrid Provider Connection's Event Webhook posts bounces and
 * complaints. The URL carries a signed token naming the connection (ADR 0019).
 */
export class SendGridNotificationsUrl extends Schema.Class<SendGridNotificationsUrl>(
  "SendGridNotificationsUrl"
)({
  url: Schema.String,
}) {}
