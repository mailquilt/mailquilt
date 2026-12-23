import { createHash, timingSafeEqual } from "node:crypto";

const BEARER_PREFIX = "Bearer ";

const sha256 = (value: string) =>
  createHash("sha256").update(value, "utf-8").digest();

/**
 * Verifies an `Authorization: Bearer <secret>` header against an expected
 * internal secret by hashing both inputs with SHA-256 before comparing with
 * `timingSafeEqual`.
 */
export const isInternalBearerAuthorized = (
  authorizationHeader: string | undefined,
  expectedSecret: string
) => {
  if (
    authorizationHeader === undefined ||
    !authorizationHeader.startsWith(BEARER_PREFIX)
  ) {
    return false;
  }

  const provided = authorizationHeader.slice(BEARER_PREFIX.length);

  if (provided === "") {
    return false;
  }

  // WARNING: hash both inputs to a fixed 32-byte digest before `timingSafeEqual` so differing lengths never throw or leak secret length.
  return timingSafeEqual(sha256(provided), sha256(expectedSecret));
};
