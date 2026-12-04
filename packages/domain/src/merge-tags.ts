import { Schema } from "effect";

import type { ContactFieldValue } from "./contact-field.ts";

const isString = Schema.is(Schema.String);

/**
 * Contact values available when personalizing a Campaign's subject, HTML, or
 * plain-text body with merge tags.
 */
export interface MergeTagContext {
  readonly email?: string | null | undefined;
  readonly fields?:
    | Readonly<Record<string, ContactFieldValue | null | undefined>>
    | undefined;
}

interface ParsedTag {
  readonly end: number;
  readonly explicitField: boolean;
  readonly fallback: string | null;
  readonly key: string;
}

const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const HTML_ESCAPES = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#39;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

const HTML_SPECIAL = /["&'<>]/gu;

const LINE_BREAKS = /[\r\n]+/gu;

const escapeHtml = (text: string) =>
  text.replaceAll(
    HTML_SPECIAL,
    (character) => HTML_ESCAPES.get(character) ?? character
  );

const isSpace = (code: number) => code === 0x20 || code === 0x09;

const isAsciiLetter = (code: number) =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

const isAsciiIdentifierChar = (code: number) =>
  isAsciiLetter(code) || (code >= 0x30 && code <= 0x39) || code === 0x5f;

const skipSpaces = (input: string, start: number) => {
  let pos = start;

  while (pos < input.length && isSpace(input.codePointAt(pos) ?? 0)) {
    pos += 1;
  }

  return pos;
};

const scanIdentifier = (input: string, start: number) => {
  if (start >= input.length) {
    return null;
  }

  const firstCode = input.codePointAt(start) ?? 0;

  if (!isAsciiLetter(firstCode) && firstCode !== 0x5f) {
    return null;
  }

  let pos = start + 1;

  while (
    pos < input.length &&
    isAsciiIdentifierChar(input.codePointAt(pos) ?? 0)
  ) {
    pos += 1;
  }

  return {
    end: pos,
    value: input.slice(start, pos).toLowerCase(),
  };
};

const scanQuotedFallback = (input: string, start: number, quote: string) => {
  let pos = start + 1;
  const parts: string[] = [];

  while (pos < input.length) {
    const ch = input[pos];

    if (ch === "\\" && pos + 1 < input.length) {
      const next = input[pos + 1];

      if (next === quote || next === "\\") {
        parts.push(next);
        pos += 2;
        continue;
      }
    }

    if (ch === quote) {
      return { end: pos + 1, value: parts.join("") };
    }

    if (ch === "\r" || ch === "\n") {
      return null;
    }

    parts.push(ch ?? "");
    pos += 1;
  }

  return null;
};

const scanUnquotedFallback = (input: string, start: number) => {
  let pos = start;

  while (pos < input.length) {
    if (input.startsWith("}}", pos)) {
      return {
        end: pos,
        value: input.slice(start, pos).trimEnd(),
      };
    }

    if (input.startsWith("{{", pos)) {
      return null;
    }

    const ch = input[pos];

    if (ch === "\r" || ch === "\n") {
      return null;
    }

    pos += 1;
  }

  return null;
};

const DEFAULT_KEYWORD = "default:";

const skipDefaultKeyword = (input: string, start: number) => {
  const slice = input.slice(start, start + DEFAULT_KEYWORD.length);

  if (slice.toLowerCase() !== DEFAULT_KEYWORD) {
    return start;
  }

  return skipSpaces(input, start + DEFAULT_KEYWORD.length);
};

const scanTag = (input: string, openIndex: number) => {
  let pos = skipSpaces(input, openIndex + 2);
  const first = scanIdentifier(input, pos);

  if (first === null) {
    return null;
  }

  let key = first.value;
  let explicitField = false;
  pos = first.end;

  if (key === "field" && input[pos] === ".") {
    const nested = scanIdentifier(input, pos + 1);

    if (nested === null) {
      return null;
    }

    key = nested.value;
    explicitField = true;
    pos = nested.end;
  }

  pos = skipSpaces(input, pos);

  if (input.startsWith("}}", pos)) {
    return {
      end: pos + 2,
      explicitField,
      fallback: null,
      key,
    };
  }

  if (input[pos] !== "|") {
    return null;
  }

  pos = skipSpaces(input, pos + 1);
  pos = skipDefaultKeyword(input, pos);

  const quote = input[pos];
  let fallback: string;

  if (quote === '"' || quote === "'") {
    const quoted = scanQuotedFallback(input, pos, quote);

    if (quoted === null) {
      return null;
    }

    fallback = quoted.value;
    pos = skipSpaces(input, quoted.end);
  } else {
    const unquoted = scanUnquotedFallback(input, pos);

    if (unquoted === null) {
      return null;
    }

    fallback = unquoted.value;
    pos = unquoted.end;
  }

  if (!input.startsWith("}}", pos)) {
    return null;
  }

  return {
    end: pos + 2,
    explicitField,
    fallback,
    key,
  };
};

const formatValue = (value: ContactFieldValue | null | undefined) => {
  if (value === null || value === undefined) {
    return null;
  }

  if (isString(value)) {
    return value.trim().length === 0 ? null : value;
  }

  return String(value);
};

const resolveTagValue = (tag: ParsedTag, context: MergeTagContext) => {
  if (!tag.explicitField && tag.key === "email") {
    const email = formatValue(context.email);

    return email ?? tag.fallback ?? "";
  }

  if (PROTOTYPE_KEYS.has(tag.key)) {
    return tag.fallback ?? "";
  }

  const { fields } = context;

  if (fields !== undefined && Object.hasOwn(fields, tag.key)) {
    const resolved = formatValue(fields[tag.key]);

    if (resolved !== null) {
      return resolved;
    }
  }

  return tag.fallback ?? "";
};

const renderMergeTags = (
  template: string,
  context: MergeTagContext,
  formatOutput: (value: string) => string
) => {
  if (!template.includes("{{")) {
    return template;
  }

  const parts: string[] = [];
  let cursor = 0;

  while (cursor < template.length) {
    const open = template.indexOf("{{", cursor);

    if (open === -1) {
      parts.push(template.slice(cursor));
      break;
    }

    const parsed = scanTag(template, open);

    if (parsed === null) {
      parts.push(template.slice(cursor, open + 2));
      cursor = open + 2;
      continue;
    }

    if (open > cursor) {
      parts.push(template.slice(cursor, open));
    }

    parts.push(formatOutput(resolveTagValue(parsed, context)));
    cursor = parsed.end;
  }

  return parts.join("");
};

/**
 * Renders non-executable merge tags in an HTML email body. Every substituted
 * Contact value and fallback string is HTML-escaped to prevent XSS and HTML
 * injection. Supported syntax: `{{ email }}`, `{{ first_name }}`,
 * `{{ field.first_name }}`, and optional fallbacks such as
 * `{{ first_name | default: "there" }}` or `{{ first_name | "there" }}`.
 */
export const renderMergeTagsHtml = (
  template: string,
  context: MergeTagContext
) => renderMergeTags(template, context, escapeHtml);

/**
 * Renders non-executable merge tags in a plain-text email body without HTML
 * escaping.
 */
export const renderMergeTagsText = (
  template: string,
  context: MergeTagContext
) => renderMergeTags(template, context, (value) => value);

/**
 * Renders non-executable merge tags in an email subject line without HTML
 * escaping, stripping all CR/LF characters to prevent SMTP header injection.
 */
export const renderMergeTagsSubject = (
  template: string,
  context: MergeTagContext
) =>
  renderMergeTags(template, context, (value) => value).replaceAll(
    LINE_BREAKS,
    ""
  );
