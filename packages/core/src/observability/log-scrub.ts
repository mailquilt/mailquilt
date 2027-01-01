const URL_CREDENTIALS_PATTERN =
  /(?<![a-z0-9+.-])(?<scheme>[a-z][a-z0-9+.-]{0,31}:\/\/)[^/\s?#"<>\\[\]{}`]+@/giu;

const BEARER_TOKEN_PATTERN = /\bBearer\s+\S+/giu;

const API_KEY_PATTERN = /\bmq[atr]?_[A-Za-z0-9_-]+/gu;

const WEBHOOK_SECRET_PATTERN = /\bwhsec_[A-Za-z0-9_-]+/gu;

const CONSENT_MANAGER_SECRET_PATTERN = /\bcmsec_[A-Za-z0-9_-]+/gu;

const AWS_CREDENTIAL_PATTERN = /\bCredential=[^\s,/"]+/giu;

const TOKEN_QUERY_PATTERN = /(?<param>[?&;]token=)[^&#;\s"')]+/giu;

const RESET_PASSWORD_PATH_TOKEN_PATTERN =
  /(?<prefix>(?<!\/)\/+api\/+auth\/+reset-password\/+)[^/?#;\s"')]+/giu;

const INCOMING_WEBHOOK_PATH_TOKEN_PATTERN =
  /(?<prefix>(?<!\/)\/+api\/+webhooks\/+incoming\/+)[^/?#;\s"')]+/giu;

const PROOF_PATH_TOKEN_PATTERN =
  /(?<prefix>(?<![/:])\/+proof\/+)[^/?#;\s"')]+/giu;

const REPORT_PATH_TOKEN_PATTERN =
  /(?<prefix>(?<![/:])\/+report\/+)[^/?#;\s"')]+/giu;

const EMAIL_ADDRESS_PATTERN =
  /(?<![A-Z0-9._-])[A-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Z0-9-]{1,63}\.)+[A-Z]{2,63}\b/giu;

const URL_QUERY_OR_HASH_DELIMITER = /[?#;]/u;

const MIN_BEARER_TOKEN_LENGTH = 8;

const ASCII_UPPER_A = 65;
const ASCII_UPPER_Z = 90;
const ASCII_CASE_DELTA = 32;

const scrubbedErrors = new WeakSet<Error>();

const toAsciiLowerCode = (code: number) =>
  code >= ASCII_UPPER_A && code <= ASCII_UPPER_Z
    ? code + ASCII_CASE_DELTA
    : code;

const containsAsciiIgnoreCase = (haystack: string, lowerNeedle: string) => {
  const needleLength = lowerNeedle.length;
  const maxStart = haystack.length - needleLength;

  if (maxStart < 0) {
    return false;
  }

  const firstLower = lowerNeedle.codePointAt(0) ?? -1;

  for (let start = 0; start <= maxStart; start += 1) {
    if (toAsciiLowerCode(haystack.codePointAt(start) ?? -1) !== firstLower) {
      continue;
    }

    let matched = true;

    for (let offset = 1; offset < needleLength; offset += 1) {
      if (
        toAsciiLowerCode(haystack.codePointAt(start + offset) ?? -1) !==
        (lowerNeedle.codePointAt(offset) ?? -1)
      ) {
        matched = false;
        break;
      }
    }

    if (matched) {
      return true;
    }
  }

  return false;
};

const hasMailquiltTokenPrefix = (text: string) =>
  text.includes("mq_") ||
  text.includes("mqa_") ||
  text.includes("mqt_") ||
  text.includes("mqr_");

const scrubPathTokens = (text: string) => {
  if (!text.includes("/")) {
    return text;
  }

  let output = text;

  if (containsAsciiIgnoreCase(output, "reset-password/")) {
    output = output.replaceAll(
      RESET_PASSWORD_PATH_TOKEN_PATTERN,
      "$<prefix>[redacted]"
    );
  }

  if (containsAsciiIgnoreCase(output, "incoming/")) {
    output = output.replaceAll(
      INCOMING_WEBHOOK_PATH_TOKEN_PATTERN,
      "$<prefix>[redacted]"
    );
  }

  if (containsAsciiIgnoreCase(output, "proof/")) {
    output = output.replaceAll(PROOF_PATH_TOKEN_PATTERN, "$<prefix>[redacted]");
  }

  if (containsAsciiIgnoreCase(output, "report/")) {
    output = output.replaceAll(
      REPORT_PATH_TOKEN_PATTERN,
      "$<prefix>[redacted]"
    );
  }

  return output;
};

/**
 * Redacts credentials, bearer tokens, Mailquilt API keys, MCP OAuth tokens,
 * webhook signing secrets, Consent Manager secrets, AWS credential scopes,
 * signed token query parameters, password-reset, incoming-webhook, proof, and
 * report path tokens, and email addresses from text before writing it to logs
 * or trace spans. Cheap literal prechecks skip regex evaluation on clean
 * strings while preserving exact scrubbing semantics.
 */
export const scrubLogText = (text: string) => {
  if (text.length === 0) {
    return text;
  }

  let output = text;
  const hasAt = output.includes("@");

  if (hasAt && output.includes("://")) {
    output = output.replaceAll(URL_CREDENTIALS_PATTERN, "$<scheme>[redacted]@");
  }

  if (
    output.length >= MIN_BEARER_TOKEN_LENGTH &&
    containsAsciiIgnoreCase(output, "bearer")
  ) {
    output = output.replaceAll(BEARER_TOKEN_PATTERN, "Bearer [redacted]");
  }

  if (hasMailquiltTokenPrefix(output)) {
    output = output.replaceAll(API_KEY_PATTERN, "[redacted]");
  }

  if (output.includes("whsec_")) {
    output = output.replaceAll(WEBHOOK_SECRET_PATTERN, "[redacted]");
  }

  if (output.includes("cmsec_")) {
    output = output.replaceAll(CONSENT_MANAGER_SECRET_PATTERN, "[redacted]");
  }

  const hasEquals = output.includes("=");

  if (hasEquals && containsAsciiIgnoreCase(output, "credential=")) {
    output = output.replaceAll(AWS_CREDENTIAL_PATTERN, "Credential=[redacted]");
  }

  if (hasEquals && containsAsciiIgnoreCase(output, "token=")) {
    output = output.replaceAll(TOKEN_QUERY_PATTERN, "$<param>[redacted]");
  }

  output = scrubPathTokens(output);

  if (hasAt && output.includes(".")) {
    output = output.replaceAll(EMAIL_ADDRESS_PATTERN, "[redacted-email]");
  }

  return output;
};

/**
 * Returns `true` if `value` is an `Error` already produced by `scrubErrorOnce`,
 * allowing downstream log/span layers to avoid redundant `Cause.prettyErrors`
 * and regex scrubbing passes.
 */
export const isScrubbedError = (value: unknown): value is Error =>
  value instanceof Error && scrubbedErrors.has(value);

/**
 * Returns a scrubbed copy of `error` (or `error` itself when already scrubbed),
 * marking the returned `Error` so downstream layers do not scrub it again.
 */
export const scrubErrorOnce = (error: Error) => {
  if (scrubbedErrors.has(error)) {
    return error;
  }

  const scrubbed = new Error(scrubLogText(error.message));

  scrubbed.name = scrubLogText(error.name);
  scrubbed.stack = scrubLogText(
    error.stack ?? `${scrubbed.name}: ${scrubbed.message}`
  );

  scrubbedErrors.add(scrubbed);

  return scrubbed;
};

/**
 * Strips query strings, fragments, and semicolon-delimited parameters from a
 * URL or path and redacts embedded credentials, tokens, and email addresses.
 */
export const scrubUrl = (url: string) => {
  const index = url.search(URL_QUERY_OR_HASH_DELIMITER);
  const base = index === -1 ? url : url.slice(0, index);

  return scrubLogText(base);
};
