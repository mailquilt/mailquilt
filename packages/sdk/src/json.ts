/** Recursive JSON value union representing any parsed JSON payload. @public */
export type JsonValue =
  | boolean
  | JsonObject
  | null
  | number
  | readonly JsonValue[]
  | string;

/** Named JSON object contract with typed `JsonValue` properties. @public */
export interface JsonObject {
  readonly [key: string]: JsonValue | undefined;
}

/** Scalar or array query parameter value accepted by Mailquilt endpoints. @public */
export type QueryParamValue =
  | boolean
  | number
  | readonly (boolean | number | string | undefined)[]
  | string
  | undefined;

/** Named dictionary of query parameters. @public */
export interface QueryParams {
  readonly [key: string]: QueryParamValue;
}

/** Narrowing guard for strings without raw `typeof` checks. */
export const isStringValue = (
  value: JsonValue | QueryParamValue | unknown
): value is string =>
  Object.prototype.toString.call(value) === "[object String]";

/** Narrowing guard for finite numbers. */
export const isNumberValue = (
  value: JsonValue | QueryParamValue | unknown
): value is number =>
  Object.prototype.toString.call(value) === "[object Number]" &&
  Number.isFinite(value);

/** Narrowing guard for booleans. */
export const isBooleanValue = (
  value: JsonValue | QueryParamValue | unknown
): value is boolean =>
  Object.prototype.toString.call(value) === "[object Boolean]";

/** Narrowing guard for plain objects (`JsonObject`). */
export const isJsonObject = (value: JsonValue | unknown): value is JsonObject =>
  Object.prototype.toString.call(value) === "[object Object]";

/** Parses raw JSON text into a typed `JsonValue`. */
export const parseJsonText = (raw: string) => {
  try {
    // SAFETY: JSON.parse output is by definition a JSON value tree.
    const value = JSON.parse(raw) as JsonValue;

    return { ok: true as const, value };
  } catch {
    return { ok: false as const };
  }
};
