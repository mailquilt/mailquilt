import { Schema } from "effect";

const MAX_NEXT_PATH_LENGTH = 512;
const MAX_ASCII_CONTROL_CODE = 0x1f;
const ASCII_DEL_CODE = 0x7f;
const RETURN_PATH_STORAGE_KEY = "mailquilt.signInReturn";
const DUMMY_ORIGIN = "http://mailquilt.invalid";

const BLOCKED_NEXT_PREFIXES = [
  "/sign-in",
  "/sign-up",
  "/setup",
  "/api/",
] as const;

const hasControlCharacter = (value: string) => {
  for (const char of value) {
    const code = char.codePointAt(0);

    if (
      code !== undefined &&
      (code <= MAX_ASCII_CONTROL_CODE || code === ASCII_DEL_CODE)
    ) {
      return true;
    }
  }

  return false;
};

/**
 * Validates that `value` is a safe same-origin relative path (no open redirect,
 * no protocol-relative URLs, no backslashes, no control characters, and no
 * redirect loops onto auth or API routes). Returns the normalized path, query,
 * and hash, or `null` when invalid.
 */
export const safeNextPath = (value: string) => {
  if (value.length === 0 || value.length > MAX_NEXT_PATH_LENGTH) {
    return null;
  }

  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    hasControlCharacter(value)
  ) {
    return null;
  }

  const parsed = URL.parse(value, DUMMY_ORIGIN);

  if (
    parsed === null ||
    parsed.origin !== DUMMY_ORIGIN ||
    !parsed.pathname.startsWith("/") ||
    parsed.pathname.startsWith("//")
  ) {
    return null;
  }

  if (
    BLOCKED_NEXT_PREFIXES.some(
      (prefix) =>
        parsed.pathname === prefix ||
        (prefix.endsWith("/")
          ? parsed.pathname.startsWith(prefix)
          : parsed.pathname.startsWith(`${prefix}/`))
    )
  ) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
};

/** Effect schema matching a normalized, safe same-origin relative return path. */
export const SafeNextPath = Schema.String.check(
  Schema.makeFilter((value) => safeNextPath(value) === value, {
    message: "Return path must be a relative in-app path.",
  })
);

/**
 * Remembers a validated return path in sessionStorage for the current tab so
 * `SignedInApp` preserves `?next=` if its session redirect fires before an
 * explicit sign-out navigation completes.
 */
export const saveSignInReturnPath = (path: string) => {
  const safe = safeNextPath(path);

  if (safe === null || safe === "/") {
    return false;
  }

  try {
    sessionStorage.setItem(RETURN_PATH_STORAGE_KEY, safe);

    return true;
  } catch {
    return false;
  }
};

/** Clears any remembered sign-in return path (for example if sign-out fails). */
export const clearSignInReturnPath = () => {
  try {
    sessionStorage.removeItem(RETURN_PATH_STORAGE_KEY);

    return true;
  } catch {
    return false;
  }
};

/** Reads and removes the one-shot sign-in return path, if a valid one exists. */
export const consumeSignInReturnPath = () => {
  try {
    const raw = sessionStorage.getItem(RETURN_PATH_STORAGE_KEY);

    if (raw === null) {
      return null;
    }

    sessionStorage.removeItem(RETURN_PATH_STORAGE_KEY);

    return safeNextPath(raw);
  } catch {
    return null;
  }
};
