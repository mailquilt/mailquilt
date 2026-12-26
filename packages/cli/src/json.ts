/** Recursive JSON value union representing any parsed JSON payload. */
export type JsonValue =
  | boolean
  | JsonObject
  | null
  | number
  | readonly JsonValue[]
  | string;

/** Named JSON object contract with typed `JsonValue` properties. */
export interface JsonObject {
  readonly [key: string]: JsonValue | undefined;
}

/** Narrowing guard for JSON strings. */
export const isJsonString = (value: JsonValue | undefined): value is string =>
  Object.prototype.toString.call(value) === "[object String]";

/** Narrowing guard for finite JSON numbers. */
export const isJsonNumber = (value: JsonValue | undefined): value is number =>
  Object.prototype.toString.call(value) === "[object Number]" &&
  Number.isFinite(value);

/** Narrowing guard for JSON booleans. */
export const isJsonBoolean = (value: JsonValue | undefined): value is boolean =>
  Object.prototype.toString.call(value) === "[object Boolean]";

/** Narrowing guard for plain JSON objects. */
export const isJsonObject = (
  value: JsonValue | undefined
): value is JsonObject =>
  Object.prototype.toString.call(value) === "[object Object]";

/** Narrowing guard for JSON arrays. */
export const isJsonArray = (
  value: JsonValue | undefined
): value is readonly JsonValue[] => Array.isArray(value);

/** Parses a JSON string into a typed `JsonValue` at an I/O boundary. */
export const parseJsonText = (raw: string) => {
  try {
    // SAFETY: JSON.parse output is by definition a JSON value tree.
    const value = JSON.parse(raw) as JsonValue;

    return { ok: true as const, value };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return { error: message, ok: false as const };
  }
};

/** Recursively sorts object keys for deterministic JSON serialization and hashing. */
export const canonicalizeJsonValue: (value: JsonValue) => JsonValue = (
  value
) => {
  if (isJsonArray(value)) {
    return value.map(canonicalizeJsonValue);
  }

  if (isJsonObject(value)) {
    const entries: [string, JsonValue][] = [];

    for (const key of Object.keys(value).toSorted()) {
      const child = value[key];

      if (child !== undefined) {
        entries.push([key, canonicalizeJsonValue(child)]);
      }
    }

    return Object.fromEntries(entries);
  }

  return value;
};
