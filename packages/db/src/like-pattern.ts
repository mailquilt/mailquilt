const LIKE_SPECIAL_CHARACTERS = /[\\%_]/gu;

/** Escapes `%`, `_`, and `\` for PostgreSQL `LIKE ... ESCAPE '\'` predicates. */
export const escapeLikePattern = (value: string) =>
  value.replaceAll(LIKE_SPECIAL_CHARACTERS, "\\$&");
