import { Predicate, Schema } from "effect";

import { hasNoNulCharacters, noNulCharacters } from "./no-nul-characters.ts";

/** Maximum character length of a JSON-path expression. */
export const MAX_JSON_PATH_LENGTH = 256;

/** Maximum number of traversal segments in a JSON-path expression. */
export const MAX_JSON_PATH_DEPTH = 16;

const MAX_ARRAY_INDEX = 10_000;

const MAX_FILTER_KEY_SEGMENTS = 6;

const MAX_EXTRACTED_ENTRIES = 200;

const MAX_EXTRACTED_DEPTH = 8;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const IDENTIFIER_START = /^[A-Za-z_$]$/u;

const IDENTIFIER_PART = /^[A-Za-z0-9_$-]$/u;

const SIMPLE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/u;

/** Any parsed JSON value (primitive, array, or object). */
export type JsonValue = Schema.Json;

interface JsonObject {
  readonly [key: string]: JsonValue;
}

type FilterLiteral = string | number | boolean | null;

type JsonPathSegment =
  | { readonly type: "property"; readonly key: string }
  | { readonly type: "index"; readonly index: number }
  | {
      readonly type: "filter";
      readonly keyPath: readonly string[];
      readonly expected: FilterLiteral;
    };

type JsonPathParseResult =
  | { readonly ok: true; readonly segments: readonly JsonPathSegment[] }
  | { readonly ok: false; readonly error: string };

type SegmentStepResult =
  | {
      readonly ok: true;
      readonly segment: JsonPathSegment;
      readonly next: number;
    }
  | { readonly ok: false; readonly error: string };

const failParse = (error: string) =>
  ({ error, ok: false }) satisfies JsonPathParseResult;

const readQuotedString = (input: string, start: number, quote: string) => {
  let cursor = start + 1;
  let value = "";

  while (cursor < input.length) {
    const char = input[cursor];

    if (char === "\\") {
      const escaped = input[cursor + 1];

      if (escaped === undefined) {
        return {
          error: "Unterminated escape sequence in JSON path.",
          ok: false as const,
        };
      }

      value += escaped;
      cursor += 2;
      continue;
    }

    if (char === quote) {
      return { next: cursor + 1, ok: true as const, value };
    }

    value += char;
    cursor += 1;
  }

  return {
    error: "Unterminated quoted string in JSON path.",
    ok: false as const,
  };
};

const readIdentifier = (input: string, start: number) => {
  const first = input[start];

  if (first === undefined || !IDENTIFIER_START.test(first)) {
    return null;
  }

  let cursor = start + 1;

  while (cursor < input.length) {
    const char = input[cursor];

    if (char === undefined || !IDENTIFIER_PART.test(char)) {
      break;
    }

    cursor += 1;
  }

  return { next: cursor, value: input.slice(start, cursor) };
};

const skipWhitespace = (input: string, start: number) => {
  let cursor = start;

  while (
    cursor < input.length &&
    (input[cursor] === " " || input[cursor] === "\t")
  ) {
    cursor += 1;
  }

  return cursor;
};

type FilterLiteralResult =
  | { readonly ok: true; readonly value: FilterLiteral; readonly next: number }
  | { readonly ok: false; readonly error: string };

const readFilterLiteral = (input: string, start: number) => {
  const cursor = skipWhitespace(input, start);
  const first = input[cursor];

  if (first === '"' || first === "'") {
    return readQuotedString(input, cursor, first) satisfies FilterLiteralResult;
  }

  let end = cursor;

  while (
    end < input.length &&
    input[end] !== "]" &&
    input[end] !== " " &&
    input[end] !== "\t"
  ) {
    end += 1;
  }

  const raw = input.slice(cursor, end);

  if (raw === "true") {
    return { next: end, ok: true, value: true } satisfies FilterLiteralResult;
  }

  if (raw === "false") {
    return { next: end, ok: true, value: false } satisfies FilterLiteralResult;
  }

  if (raw === "null") {
    return { next: end, ok: true, value: null } satisfies FilterLiteralResult;
  }

  if (raw.length > 0 && /^-?\d+(?:\.\d+)?$/u.test(raw)) {
    const numeric = Number(raw);

    if (Number.isFinite(numeric)) {
      return {
        next: end,
        ok: true,
        value: numeric,
      } satisfies FilterLiteralResult;
    }
  }

  return {
    error:
      "Expected a quoted string, number, boolean, or null in array filter.",
    ok: false,
  } satisfies FilterLiteralResult;
};

const readFilterSegment = (input: string, start: number) => {
  let cursor = skipWhitespace(input, start);

  if (input[cursor] === "@" && input[cursor + 1] === ".") {
    cursor += 2;
  }

  const keyPath: string[] = [];

  for (;;) {
    const ident = readIdentifier(input, cursor);

    if (ident === null) {
      return {
        error: "Expected a property name in array filter.",
        ok: false,
      } satisfies SegmentStepResult;
    }

    if (FORBIDDEN_KEYS.has(ident.value)) {
      return {
        error: `Property "${ident.value}" is not allowed in a JSON path.`,
        ok: false,
      } satisfies SegmentStepResult;
    }

    keyPath.push(ident.value);

    if (keyPath.length > MAX_FILTER_KEY_SEGMENTS) {
      return {
        error: `Array filter path exceeds ${MAX_FILTER_KEY_SEGMENTS} levels.`,
        ok: false,
      } satisfies SegmentStepResult;
    }

    cursor = ident.next;

    if (input[cursor] === ".") {
      cursor += 1;
      continue;
    }

    break;
  }

  cursor = skipWhitespace(input, cursor);

  if (input[cursor] !== "=" || input[cursor + 1] !== "=") {
    return {
      error: "Array filter must use == comparison.",
      ok: false,
    } satisfies SegmentStepResult;
  }

  const literal = readFilterLiteral(input, cursor + 2);

  if (!literal.ok) {
    return { error: literal.error, ok: false } satisfies SegmentStepResult;
  }

  const closing = skipWhitespace(input, literal.next);

  if (input[closing] !== "]") {
    return {
      error: "Expected closing ']' in array filter.",
      ok: false,
    } satisfies SegmentStepResult;
  }

  return {
    next: closing + 1,
    ok: true,
    segment: { expected: literal.value, keyPath, type: "filter" },
  } satisfies SegmentStepResult;
};

const readBracketSegment = (input: string, start: number) => {
  const inner = start + 1;
  const first = input[inner];

  if (first === undefined) {
    return {
      error: "Unexpected end of JSON path inside brackets.",
      ok: false,
    } satisfies SegmentStepResult;
  }

  if (first === "?") {
    return readFilterSegment(input, inner + 1);
  }

  if (first === '"' || first === "'") {
    const quoted = readQuotedString(input, inner, first);

    if (!quoted.ok) {
      return { error: quoted.error, ok: false } satisfies SegmentStepResult;
    }

    if (input[quoted.next] !== "]") {
      return {
        error: "Expected closing ']' after quoted property.",
        ok: false,
      } satisfies SegmentStepResult;
    }

    if (quoted.value.length === 0) {
      return {
        error: "Quoted property name cannot be empty.",
        ok: false,
      } satisfies SegmentStepResult;
    }

    if (FORBIDDEN_KEYS.has(quoted.value)) {
      return {
        error: `Property "${quoted.value}" is not allowed in a JSON path.`,
        ok: false,
      } satisfies SegmentStepResult;
    }

    return {
      next: quoted.next + 1,
      ok: true,
      segment: { key: quoted.value, type: "property" },
    } satisfies SegmentStepResult;
  }

  let end = inner;

  while (end < input.length && input[end] !== "]") {
    end += 1;
  }

  if (input[end] !== "]") {
    return {
      error: "Expected closing ']' for array index.",
      ok: false,
    } satisfies SegmentStepResult;
  }

  const rawIndex = input.slice(inner, end);

  if (!/^(?:0|[1-9]\d*)$/u.test(rawIndex)) {
    return {
      error: "Array index must be a non-negative integer.",
      ok: false,
    } satisfies SegmentStepResult;
  }

  const index = Number(rawIndex);

  if (!Number.isSafeInteger(index) || index > MAX_ARRAY_INDEX) {
    return {
      error: `Array index must be at most ${MAX_ARRAY_INDEX}.`,
      ok: false,
    } satisfies SegmentStepResult;
  }

  return {
    next: end + 1,
    ok: true,
    segment: { index, type: "index" },
  } satisfies SegmentStepResult;
};

const readRootStart = (path: string) => {
  if (path[0] !== "$") {
    return { cursor: 0, ok: true as const };
  }

  if (path[1] === ".") {
    return { cursor: 2, ok: true as const };
  }

  if (path[1] === "[") {
    return { cursor: 1, ok: true as const };
  }

  return {
    error: "Root '$' must be followed by '.' or '['.",
    ok: false as const,
  };
};

const advanceAfterSeparator = (
  path: string,
  cursor: number,
  allowBracketWithoutDot: boolean
) => {
  if (cursor >= path.length) {
    return { cursor, ok: true as const };
  }

  if (path[cursor] === ".") {
    const next = cursor + 1;

    if (next >= path.length) {
      return { error: "JSON path cannot end with '.'.", ok: false as const };
    }

    return { cursor: next, ok: true as const };
  }

  if (allowBracketWithoutDot && path[cursor] === "[") {
    return { cursor, ok: true as const };
  }

  return {
    error: "Expected '.' or '[' between JSON path segments.",
    ok: false as const,
  };
};

const readNextSegment = (path: string, cursor: number) => {
  if (path[cursor] === "[") {
    const bracket = readBracketSegment(path, cursor);

    if (!bracket.ok) {
      return bracket;
    }

    const nextStep = advanceAfterSeparator(path, bracket.next, true);

    if (!nextStep.ok) {
      return { error: nextStep.error, ok: false } satisfies SegmentStepResult;
    }

    return {
      next: nextStep.cursor,
      ok: true,
      segment: bracket.segment,
    } satisfies SegmentStepResult;
  }

  const ident = readIdentifier(path, cursor);

  if (ident === null) {
    return {
      error: "Invalid syntax in JSON path.",
      ok: false,
    } satisfies SegmentStepResult;
  }

  if (FORBIDDEN_KEYS.has(ident.value)) {
    return {
      error: `Property "${ident.value}" is not allowed in a JSON path.`,
      ok: false,
    } satisfies SegmentStepResult;
  }

  const nextStep = advanceAfterSeparator(path, ident.next, true);

  if (!nextStep.ok) {
    return { error: nextStep.error, ok: false } satisfies SegmentStepResult;
  }

  return {
    next: nextStep.cursor,
    ok: true,
    segment: { key: ident.value, type: "property" },
  } satisfies SegmentStepResult;
};

/**
 * Parses a strict, safe JSON-path expression into traversal segments. Supports
 * dot access (`a.b`), bracket array indices (`answers[0]`), bracket quoted keys
 * (`['field-name']`), and simple equality array filters (`fields[?key=="email"]`).
 * Blocks `__proto__`, `constructor`, and `prototype` at every position.
 */
export const parseJsonPath = (rawPath: string) => {
  const path = rawPath.trim();

  if (path.length === 0) {
    return failParse("Enter a JSON path.");
  }

  if (path.length > MAX_JSON_PATH_LENGTH) {
    return failParse(`Use at most ${MAX_JSON_PATH_LENGTH} characters.`);
  }

  if (!hasNoNulCharacters(path)) {
    return failParse("JSON path cannot contain NUL characters.");
  }

  const root = readRootStart(path);

  if (!root.ok) {
    return failParse(root.error);
  }

  const segments: JsonPathSegment[] = [];
  let { cursor } = root;

  while (cursor < path.length) {
    if (segments.length >= MAX_JSON_PATH_DEPTH) {
      return failParse(
        `JSON path cannot exceed ${MAX_JSON_PATH_DEPTH} segments.`
      );
    }

    const step = readNextSegment(path, cursor);

    if (!step.ok) {
      return failParse(step.error);
    }

    segments.push(step.segment);
    cursor = step.next;
  }

  if (segments.length === 0) {
    return failParse("Enter a JSON path.");
  }

  return { ok: true, segments } satisfies JsonPathParseResult;
};

const isJsonObject = (value: JsonValue | undefined): value is JsonObject =>
  value !== undefined &&
  value !== null &&
  Predicate.isObject(value) &&
  !Array.isArray(value);

const readOwnProperty = (record: JsonObject, key: string) => {
  if (FORBIDDEN_KEYS.has(key) || !Object.hasOwn(record, key)) {
    return;
  }

  return record[key];
};

const readNestedFilterKey = (item: JsonValue, keyPath: readonly string[]) => {
  let current: JsonValue | undefined = item;

  for (const key of keyPath) {
    if (!isJsonObject(current)) {
      return;
    }

    current = readOwnProperty(current, key);
  }

  return current;
};

/**
 * Evaluates a validated JSON-path expression safely against a JSON value using
 * own-property lookup only. Returns `undefined` when the path is invalid or
 * does not resolve to a value.
 */
export const evaluateJsonPath = (payload: JsonValue, rawPath: string) => {
  const parsed = parseJsonPath(rawPath);

  if (!parsed.ok) {
    return;
  }

  let current: JsonValue | undefined = payload;

  for (const segment of parsed.segments) {
    if (segment.type === "property") {
      if (!isJsonObject(current)) {
        return;
      }

      current = readOwnProperty(current, segment.key);
      continue;
    }

    if (segment.type === "index") {
      if (!Array.isArray(current) || segment.index >= current.length) {
        return;
      }

      current = current[segment.index];
      continue;
    }

    if (!Array.isArray(current)) {
      return;
    }

    let matched: JsonValue | undefined;
    let found = false;

    for (const item of current) {
      if (readNestedFilterKey(item, segment.keyPath) === segment.expected) {
        matched = item;
        found = true;
        break;
      }
    }

    if (!found) {
      return;
    }

    current = matched;
  }

  return current;
};

/** A single primitive leaf entry extracted from a sample JSON payload for the visual path picker. */
export interface ExtractedJsonPathEntry {
  readonly path: string;
  readonly value: string | number | boolean | null;
}

const formatChildPath = (parent: string, key: string) => {
  if (SIMPLE_IDENTIFIER.test(key)) {
    return parent === "" ? key : `${parent}.${key}`;
  }

  const escaped = key.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

  return `${parent}["${escaped}"]`;
};

const collectEntries = (
  node: JsonValue | undefined,
  prefix: string,
  depth: number,
  out: ExtractedJsonPathEntry[]
) => {
  if (
    node === undefined ||
    out.length >= MAX_EXTRACTED_ENTRIES ||
    depth > MAX_EXTRACTED_DEPTH
  ) {
    return;
  }

  if (
    node === null ||
    Predicate.isString(node) ||
    Predicate.isNumber(node) ||
    Predicate.isBoolean(node)
  ) {
    if (prefix !== "") {
      out.push({ path: prefix, value: node });
    }

    return;
  }

  if (Array.isArray(node)) {
    for (let index = 0; index < node.length; index += 1) {
      if (out.length >= MAX_EXTRACTED_ENTRIES) {
        return;
      }

      collectEntries(node[index], `${prefix}[${index}]`, depth + 1, out);
    }

    return;
  }

  if (isJsonObject(node)) {
    for (const key of Object.keys(node)) {
      if (out.length >= MAX_EXTRACTED_ENTRIES) {
        return;
      }

      if (key === "" || FORBIDDEN_KEYS.has(key)) {
        continue;
      }

      collectEntries(
        readOwnProperty(node, key),
        formatChildPath(prefix, key),
        depth + 1,
        out
      );
    }
  }
};

/**
 * Walks a sample JSON payload up to bounded depth and entry count, returning
 * selectable leaf paths and their primitive values for the dashboard visual
 * JSON-path picker.
 */
export const extractJsonPathEntries = (payload: JsonValue) => {
  const entries: ExtractedJsonPathEntry[] = [];
  collectEntries(payload, "", 0, entries);

  return entries satisfies readonly ExtractedJsonPathEntry[];
};

/**
 * Effect Schema validating a safe JSON-path string (`form_response.answers[0].email`,
 * `data.fields[?key=="email"].value`, etc.).
 */
export const JsonPath = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a JSON path." }),
  Schema.isMaxLength(MAX_JSON_PATH_LENGTH, {
    message: `Use at most ${MAX_JSON_PATH_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter((value) => parseJsonPath(value).ok, {
    message:
      "Enter a valid JSON path such as form_response.answers[0].email (prototype keys are not allowed).",
  })
);
