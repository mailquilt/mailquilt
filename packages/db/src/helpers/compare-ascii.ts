/** Compares two strings in deterministic ASCII / UTF-16 code-unit order (independent of locale). */
export const compareAscii = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};
