const ELLIPSIS = "…";

const HIGH_SURROGATE_MIN = 0xd8_00;

const HIGH_SURROGATE_MAX = 0xdb_ff;

/** Maximum length in UTF-16 code units kept in `SendFailed.detail`. */
export const MAX_FAILURE_DETAIL_LENGTH = 1024;

const truncateText = (text: string) => {
  if (text.length <= MAX_FAILURE_DETAIL_LENGTH) {
    return text;
  }

  const end = MAX_FAILURE_DETAIL_LENGTH - ELLIPSIS.length;
  const head = text.slice(0, end);
  const lastCodePoint = head.codePointAt(head.length - 1);

  const safeHead =
    lastCodePoint !== undefined &&
    lastCodePoint >= HIGH_SURROGATE_MIN &&
    lastCodePoint <= HIGH_SURROGATE_MAX
      ? head.slice(0, -1)
      : head;

  return `${safeHead.trimEnd()}${ELLIPSIS}`;
};

const redactSecrets = (text: string, secrets: readonly string[]) => {
  let result = text;

  const sortedSecrets = secrets
    .filter((secret) => secret.length > 0)
    .toSorted((left, right) => right.length - left.length);

  for (const secret of sortedSecrets) {
    if (result.includes(secret)) {
      result = result.replaceAll(secret, "[redacted]");
    }
  }

  return result;
};

/**
 * Caps a provider error message for `SendFailed.detail`, falling back when the
 * provider returned an empty or whitespace-only string.
 */
export const formatFailureDetail = (
  detail: string | undefined,
  fallback: string,
  secrets: readonly string[] = []
) => {
  const trimmed = detail?.trim() ?? "";
  const source = trimmed === "" ? fallback.trim() : trimmed;

  return truncateText(
    secrets.length === 0 ? source : redactSecrets(source, secrets)
  );
};
