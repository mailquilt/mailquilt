const URL_CREDENTIALS_PATTERN =
  /(?<![a-z0-9+.-])(?<scheme>[a-z][a-z0-9+.-]{0,31}:\/\/)[^/\s@]+@/giu;

const BEARER_TOKEN_PATTERN = /\bBearer\s+\S+/giu;

const API_KEY_PATTERN = /\bmq_[A-Za-z0-9_-]+/gu;

const AWS_CREDENTIAL_PATTERN = /\bCredential=[^\s,/"]+/giu;

const TOKEN_QUERY_PATTERN = /(?<param>[?&;]token=)[^&#;\s"')]+/giu;

const RESET_PASSWORD_PATH_TOKEN_PATTERN =
  /(?<prefix>\/+api\/+auth\/+reset-password\/+)[^/?#;\s"')]+/giu;

const EMAIL_ADDRESS_PATTERN =
  /(?<![A-Z0-9.!#$%&'*+/=?^_`{|}~-])[A-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Z0-9-]{1,63}\.)+[A-Z]{2,63}\b/giu;

const URL_QUERY_OR_HASH_DELIMITER = /[?#;]/u;

/**
 * Redacts credentials, bearer tokens, Mailquilt API keys, AWS credential
 * scopes, signed token query parameters, password-reset path tokens, and email
 * addresses from text before writing it to logs or trace spans.
 */
export const scrubLogText = (text: string) =>
  text
    .replaceAll(URL_CREDENTIALS_PATTERN, "$<scheme>[redacted]@")
    .replaceAll(BEARER_TOKEN_PATTERN, "Bearer [redacted]")
    .replaceAll(API_KEY_PATTERN, "[redacted]")
    .replaceAll(AWS_CREDENTIAL_PATTERN, "Credential=[redacted]")
    .replaceAll(TOKEN_QUERY_PATTERN, "$<param>[redacted]")
    .replaceAll(RESET_PASSWORD_PATH_TOKEN_PATTERN, "$<prefix>[redacted]")
    .replaceAll(EMAIL_ADDRESS_PATTERN, "[redacted-email]");

/**
 * Strips query strings, fragments, and semicolon-delimited parameters from a
 * URL or path and redacts embedded credentials, tokens, and email addresses.
 */
export const scrubUrl = (url: string) => {
  const index = url.search(URL_QUERY_OR_HASH_DELIMITER);
  const base = index === -1 ? url : url.slice(0, index);

  return scrubLogText(base);
};
