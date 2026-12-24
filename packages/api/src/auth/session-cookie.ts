import { createHmac, timingSafeEqual } from "node:crypto";

import { Option } from "effect";

/**
 * Exact cookie name Better Auth sets when `advanced.cookiePrefix` is
 * `"mailquilt"` and `advanced.useSecureCookies` is `true`.
 */
export const SESSION_COOKIE_NAME = "__Secure-mailquilt.session_token";

const BASE64_SHA256_SIGNATURE_LENGTH = 44;

const tryDecodeCookieValue = (value: string) => {
  if (!value.includes("%")) {
    return value;
  }

  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/**
 * Extracts the first decoded value of `targetName` from an HTTP `Cookie`
 * header, matching `better-call`'s `parseCookies` behavior.
 */
export const extractCookieValue = (
  cookieHeader: string | undefined,
  targetName: string
) => {
  if (cookieHeader === undefined || cookieHeader.length === 0) {
    return Option.none<string>();
  }

  let index = 0;

  while (index < cookieHeader.length) {
    const eqIdx = cookieHeader.indexOf("=", index);

    if (eqIdx === -1) {
      break;
    }

    let endIdx = cookieHeader.indexOf(";", index);

    if (endIdx === -1) {
      endIdx = cookieHeader.length;
    } else if (endIdx < eqIdx) {
      index = cookieHeader.lastIndexOf(";", eqIdx - 1) + 1;
      continue;
    }

    const key = cookieHeader.slice(index, eqIdx).trim();

    if (key === targetName) {
      let val = cookieHeader.slice(eqIdx + 1, endIdx).trim();

      if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
        val = val.slice(1, -1);
      }

      return Option.some(tryDecodeCookieValue(val));
    }

    index = endIdx + 1;
  }

  return Option.none<string>();
};

/**
 * Verifies a Better Auth signed cookie value (`<token>.<base64(HMAC-SHA-256)>`)
 * against `secret` in constant time, matching `better-call`'s
 * `getSignedCookie` and `verifySignature` algorithm.
 */
export const verifySignedCookieValue = (
  decodedValue: string,
  secret: string
) => {
  const signatureStart = decodedValue.lastIndexOf(".");

  if (signatureStart < 1) {
    return Option.none<string>();
  }

  const token = decodedValue.slice(0, signatureStart);
  const signature = decodedValue.slice(signatureStart + 1);

  if (
    signature.length !== BASE64_SHA256_SIGNATURE_LENGTH ||
    !signature.endsWith("=")
  ) {
    return Option.none<string>();
  }

  const expectedSignature = createHmac("sha256", secret)
    .update(token)
    .digest("base64");

  const expectedBytes = Buffer.from(expectedSignature, "utf-8");
  const providedBytes = Buffer.from(signature, "utf-8");

  if (
    providedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(expectedBytes, providedBytes)
  ) {
    return Option.none<string>();
  }

  return Option.some(token);
};

/**
 * Extracts and verifies Mailquilt's Better Auth session cookie from an HTTP
 * `Cookie` header in constant time, returning the raw session token when valid.
 */
export const verifySignedSessionCookie = (
  cookieHeader: string | undefined,
  secret: string
) =>
  extractCookieValue(cookieHeader, SESSION_COOKIE_NAME).pipe(
    Option.flatMap((value) => verifySignedCookieValue(value, secret))
  );
