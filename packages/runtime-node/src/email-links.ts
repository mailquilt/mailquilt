import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

import {
  AbuseContact,
  DeploymentMode,
  InvalidToken,
  normalizeDnsHostname,
  OperatorPostalAddress,
  parseEncryptionKeys,
  PublicPagesUrl,
  PublicUrl,
  SignedTokens,
  TlsAllowConfig,
  TrackingDomainConfig,
} from "@repo/core";
import type { TokenPurpose } from "@repo/core";
import { DomainName, EmailAddress } from "@repo/domain";
import {
  Config,
  DateTime,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Base64Url } from "effect/encoding";

const VERSION = /^[1-9]\d{0,8}$/u;

const EXPIRY = /^(?<expires>\d*):/u;

const KEY_BYTES = 32;

const NO_SALT = new Uint8Array(KEY_BYTES);

const COMPACT_BASE32 = "0123456789abcdefghjkmnpqrstvwxyz";

const COMPACT_TAG_BYTES = 10;

const COMPACT_TAG_LENGTH = 16;

const COMPACT_TAG_PATTERN = /^[0-9a-hjkmnp-tv-z]{16}$/u;

const COMPACT_BASE32_RADIX = 32n;

const encodeCompactTag = (bytes: Uint8Array) => {
  let value = 0n;

  for (let index = 0; index < COMPACT_TAG_BYTES; index += 1) {
    value = value * 256n + BigInt(bytes[index] ?? 0);
  }

  let encoded = "";

  for (let index = COMPACT_TAG_LENGTH - 1; index >= 0; index -= 1) {
    const digit = Number(
      (value / COMPACT_BASE32_RADIX ** BigInt(index)) % COMPACT_BASE32_RADIX
    );

    encoded += COMPACT_BASE32[digit] ?? "";
  }

  return encoded;
};

const decodeCompactTag = (text: string) => {
  if (!COMPACT_TAG_PATTERN.test(text)) {
    return null;
  }

  let value = 0n;

  for (const char of text) {
    const digit = COMPACT_BASE32.indexOf(char);

    if (digit === -1) {
      return null;
    }

    value = value * COMPACT_BASE32_RADIX + BigInt(digit);
  }

  const out = Buffer.allocUnsafe(COMPACT_TAG_BYTES);

  for (let index = COMPACT_TAG_BYTES - 1; index >= 0; index -= 1) {
    out[index] = Number(value % 256n);
    value /= 256n;
  }

  return out;
};

/**
 * Fast synchronous `node:crypto` implementation of `SignedTokens`, 100%
 * wire-compatible with `@repo/core`'s WebCrypto `signedTokensLayer` (same
 * HKDF-SHA-256 derived keys, versioned payload format, and compact tags) while
 * avoiding per-token WebCrypto Promise and microtask overhead on high-volume
 * campaign batches.
 */
export const nodeSignedTokensLayer = (keys: Redacted.Redacted<string>) =>
  Layer.effect(
    SignedTokens,
    Effect.gen(function* nodeSignedTokens() {
      const { byVersion, newestVersion } = yield* parseEncryptionKeys(
        Redacted.value(keys)
      );

      const derived = new Map<string, Buffer>();

      const keyFor = (version: number, purpose: TokenPurpose) => {
        const id = `${version}:${purpose}`;
        const cached = derived.get(id);

        if (cached !== undefined) {
          return cached;
        }

        const secret = byVersion.get(version);

        if (secret === undefined) {
          return null;
        }

        const rawKey = Buffer.from(
          hkdfSync(
            "sha256",
            secret,
            NO_SALT,
            Buffer.from(`mailquilt token ${purpose}`, "utf-8"),
            KEY_BYTES
          )
        );

        derived.set(id, rawKey);

        return rawKey;
      };

      return {
        sign: (purpose, payload, options = {}) => {
          const key = keyFor(newestVersion, purpose);

          if (key === null) {
            return Effect.die(new Error("No key to sign with"));
          }

          const expires =
            options.expiresAt === undefined
              ? ""
              : String(DateTime.toEpochMillis(options.expiresAt));

          const encodedBody = Buffer.from(
            `${expires}:${payload}`,
            "utf-8"
          ).toString("base64url");

          const signed = `${newestVersion}.${encodedBody}`;

          const tag = createHmac("sha256", key)
            .update(signed, "utf-8")
            .digest("base64url");

          return Effect.succeed(`${signed}.${tag}`);
        },

        signCompact: (purpose, payload) => {
          const key = keyFor(newestVersion, purpose);

          if (key === null) {
            return Effect.die(new Error("No key to sign with"));
          }

          const normalized = payload.toLowerCase();

          const digest = createHmac("sha256", key)
            .update(`${newestVersion}:${normalized}`, "utf-8")
            .digest();

          return Effect.succeed(
            `${newestVersion}-${normalized}-${encodeCompactTag(digest)}`
          );
        },

        verify: (purpose, token) =>
          Effect.gen(function* verifyNodeToken() {
            const [version, body, tag, ...rest] = token.split(".");

            if (
              version === undefined ||
              !VERSION.test(version) ||
              body === undefined ||
              tag === undefined ||
              rest.length > 0
            ) {
              return yield* new InvalidToken();
            }

            const key = keyFor(Number(version), purpose);
            const tagBytes = Base64Url.decode(tag);

            if (key === null || Result.isFailure(tagBytes)) {
              return yield* new InvalidToken();
            }

            const expected = createHmac("sha256", key)
              .update(`${version}.${body}`, "utf-8")
              .digest();

            if (
              tagBytes.success.byteLength !== expected.byteLength ||
              !timingSafeEqual(expected, tagBytes.success)
            ) {
              return yield* new InvalidToken();
            }

            const decoded = Base64Url.decode(body);

            if (Result.isFailure(decoded)) {
              return yield* new InvalidToken();
            }

            const text = Buffer.from(
              decoded.success.buffer,
              decoded.success.byteOffset,
              decoded.success.byteLength
            ).toString("utf-8");

            const expires = EXPIRY.exec(text);

            if (expires === null) {
              return yield* new InvalidToken();
            }

            const expiresAt = expires.groups?.expires ?? "";
            const now = yield* DateTime.now;

            if (
              expiresAt !== "" &&
              DateTime.toEpochMillis(now) >= Number(expiresAt)
            ) {
              return yield* new InvalidToken();
            }

            return text.slice(expires[0].length);
          }),

        verifyCompact: (purpose, token) => {
          const lower = token.toLowerCase();
          const firstDash = lower.indexOf("-");
          const lastDash = lower.lastIndexOf("-");

          if (firstDash <= 0 || lastDash <= firstDash + 1) {
            return Effect.fail(new InvalidToken());
          }

          const version = lower.slice(0, firstDash);
          const payload = lower.slice(firstDash + 1, lastDash);
          const tag = lower.slice(lastDash + 1);

          if (!VERSION.test(version)) {
            return Effect.fail(new InvalidToken());
          }

          const key = keyFor(Number(version), purpose);
          const tagBytes = decodeCompactTag(tag);

          if (key === null || tagBytes === null) {
            return Effect.fail(new InvalidToken());
          }

          const expected = createHmac("sha256", key)
            .update(`${version}:${payload}`, "utf-8")
            .digest();

          if (
            !timingSafeEqual(expected.subarray(0, COMPACT_TAG_BYTES), tagBytes)
          ) {
            return Effect.fail(new InvalidToken());
          }

          return Effect.succeed(payload);
        },
      };
    })
  );

const isValidEmailAddress = Schema.is(EmailAddress);

const decodeDomainName = Schema.decodeUnknownOption(DomainName);

const parseHttpUrl = (value: string, name: string) => {
  const trimmed = value.trim();

  if (trimmed === "") {
    return Effect.die(
      new Error(`${name} must be an absolute http or https URL`)
    );
  }

  const parsed = URL.parse(trimmed);

  if (
    parsed === null ||
    (parsed.protocol !== "https:" && parsed.protocol !== "http:")
  ) {
    return Effect.die(
      new Error(`${name} must be an absolute http or https URL`)
    );
  }

  return Effect.succeed(parsed);
};

const parseOptionalAbuseEmail = (raw: Option.Option<string>) => {
  const trimmed = raw.pipe(
    Option.map((value) => value.trim()),
    Option.filter((value) => value.length > 0)
  );

  if (Option.isSome(trimmed) && !isValidEmailAddress(trimmed.value)) {
    return Effect.die(new Error("ABUSE_EMAIL must be a valid email address"));
  }

  return Effect.succeed(trimmed);
};

const parseTrackingCnameTarget = (
  raw: Option.Option<string>,
  fallbackHostname: string
) => {
  if (Option.isNone(raw)) {
    return Effect.succeed(normalizeDnsHostname(fallbackHostname));
  }

  const normalized = normalizeDnsHostname(raw.value);

  if (normalized === "") {
    return Effect.die(
      new Error("TRACKING_CNAME_TARGET must be a valid hostname")
    );
  }

  const decoded = decodeDomainName(normalized);

  if (Option.isNone(decoded)) {
    return Effect.die(
      new Error("TRACKING_CNAME_TARGET must be a valid hostname")
    );
  }

  return Effect.succeed(decoded.value);
};

const parseOptionalTlsAllowSecret = (
  raw: Option.Option<Redacted.Redacted<string>>
) => {
  if (Option.isNone(raw)) {
    return Effect.succeed(Option.none<Redacted.Redacted<string>>());
  }

  const value = Redacted.value(raw.value);

  if (value === "") {
    return Effect.succeed(Option.none<Redacted.Redacted<string>>());
  }

  const trimmed = value.trim();

  if (trimmed === "") {
    return Effect.die(
      new Error("TLS_ALLOW_SECRET must not be blank whitespace")
    );
  }

  return Effect.succeed(Option.some(Redacted.make(trimmed)));
};

/**
 * What links in emails, public pages, and custom Tracking Domains need:
 * `SignedTokens` keyed from `ENCRYPTION_KEYS` (ADR 0016), `PublicUrl` from
 * `APP_URL`, `PublicPagesUrl` from optional `PUBLIC_PAGES_URL` (falling back
 * to `APP_URL`, or required with a distinct hostname when
 * `MAILQUILT_HOSTED=true`), `TrackingDomainConfig` from optional
 * `TRACKING_CNAME_TARGET` (defaulting to `PUBLIC_PAGES_URL` hostname),
 * `TlsAllowConfig` from optional `TLS_ALLOW_SECRET`, and optional
 * `AbuseContact` from `ABUSE_EMAIL`.
 */
export const EmailLinksFromEnv = Layer.unwrap(
  Effect.gen(function* emailLinksFromEnv() {
    const keys = yield* Config.Redacted("ENCRYPTION_KEYS");
    const { hosted } = yield* DeploymentMode;

    const appUrl = yield* parseHttpUrl(
      yield* Config.NonEmptyString("APP_URL"),
      "APP_URL"
    );

    const rawPublicPagesUrl = yield* Config.option(
      Config.NonEmptyString("PUBLIC_PAGES_URL")
    );

    const publicPagesUrl = Option.isSome(rawPublicPagesUrl)
      ? yield* parseHttpUrl(rawPublicPagesUrl.value, "PUBLIC_PAGES_URL")
      : appUrl;

    // WARNING: cookies are scoped by hostname, not port (RFC 6265), so compare hostnames rather than origins.
    const separateDomain =
      publicPagesUrl.hostname.toLowerCase() !== appUrl.hostname.toLowerCase();

    if (hosted && !separateDomain) {
      return yield* Effect.die(
        new Error(
          "MAILQUILT_HOSTED=true requires PUBLIC_PAGES_URL to be set to a distinct hostname from APP_URL"
        )
      );
    }

    const rawTrackingCnameTarget = yield* Config.option(
      Config.NonEmptyString("TRACKING_CNAME_TARGET")
    );

    const cnameTarget = yield* parseTrackingCnameTarget(
      rawTrackingCnameTarget,
      publicPagesUrl.hostname
    );

    const rawTlsAllowSecret = yield* Config.option(
      Config.Redacted("TLS_ALLOW_SECRET")
    );

    const tlsAllowSecret =
      yield* parseOptionalTlsAllowSecret(rawTlsAllowSecret);

    const rawAbuseEmail = yield* Config.option(
      Config.NonEmptyString("ABUSE_EMAIL")
    );

    const abuseEmail = yield* parseOptionalAbuseEmail(rawAbuseEmail);

    const rawOperatorPostalAddress = yield* Config.option(
      Config.NonEmptyString("OPERATOR_POSTAL_ADDRESS")
    );

    const operatorPostalAddress = rawOperatorPostalAddress.pipe(
      Option.map((value) => value.trim()),
      Option.filter((value) => value.length > 0)
    );

    return Layer.mergeAll(
      nodeSignedTokensLayer(keys),
      Layer.succeed(PublicUrl, { origin: appUrl.origin }),
      Layer.succeed(PublicPagesUrl, {
        origin: publicPagesUrl.origin,
        separateDomain,
      }),
      Layer.succeed(TrackingDomainConfig, { cnameTarget }),
      Layer.succeed(TlsAllowConfig, { secret: tlsAllowSecret }),
      Layer.succeed(AbuseContact, { email: abuseEmail }),
      Layer.succeed(OperatorPostalAddress, { address: operatorPostalAddress })
    );
  })
);
