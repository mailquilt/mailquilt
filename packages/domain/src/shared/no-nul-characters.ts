import { Schema } from "effect";

/** Validation message returned when a string or JSONB value contains a NUL (`\0`) byte. */
export const NO_NUL_CHARACTERS_MESSAGE = "Text cannot contain NUL characters.";

/** Whether `value` contains no NUL (`\0`) bytes, which Postgres rejects in `text` and `jsonb` columns. */
export const hasNoNulCharacters = (value: string) => !value.includes("\0");

/**
 * Reusable schema filter rejecting strings containing a NUL (`\0`) byte so
 * invalid input fails at request decoding instead of Postgres (`22021` / `22P05`).
 */
export const noNulCharacters = Schema.makeFilter(hasNoNulCharacters, {
  message: NO_NUL_CHARACTERS_MESSAGE,
});

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Unknown);

type JsonRecord = typeof JsonRecordSchema.Type;

const isString = Schema.is(Schema.String);

/** Type guard matching plain string-keyed JSON record objects. */
export const isJsonRecord = Schema.is(JsonRecordSchema);

const isRecord = isJsonRecord;

const hasNoNulInRecord = (root: JsonRecord) => {
  const stack: unknown[] = [root];
  const seen = new Set<object>();

  while (stack.length > 0) {
    const current = stack.pop();

    if (isString(current)) {
      if (!hasNoNulCharacters(current)) {
        return false;
      }

      continue;
    }

    if (Array.isArray(current)) {
      if (seen.has(current)) {
        continue;
      }

      seen.add(current);

      for (const item of current) {
        stack.push(item);
      }

      continue;
    }

    if (isRecord(current)) {
      if (seen.has(current)) {
        continue;
      }

      seen.add(current);

      for (const [key, value] of Object.entries(current)) {
        if (!hasNoNulCharacters(key)) {
          return false;
        }

        stack.push(value);
      }
    }
  }

  return true;
};

/**
 * Schema filter rejecting JSON objects containing a NUL (`\0`) byte in any
 * object key or nested string value (Postgres rejects `\u0000` in `jsonb` with `22P05`).
 */
export const noNulCharactersInJson = Schema.makeFilter(hasNoNulInRecord, {
  message: NO_NUL_CHARACTERS_MESSAGE,
});
