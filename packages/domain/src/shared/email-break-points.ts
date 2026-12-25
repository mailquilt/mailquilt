const AFTER_AT_OR_DOT = /(?<=[@.])/u;

/**
 * Splits an email address or hostname into safe wrapping segments after `"@"`
 * or `"."`, keeping the final dot and TLD together so a line never breaks
 * before the ending.
 */
export const emailBreakPoints = (value: string) => {
  const parts = value.split(AFTER_AT_OR_DOT);

  if (parts.length > 1 && parts.at(-2)?.endsWith(".")) {
    parts.splice(-2, 2, `${parts.at(-2)}${parts.at(-1)}`);
  }

  return parts;
};
