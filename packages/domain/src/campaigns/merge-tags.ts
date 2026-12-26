import { Schema } from "effect";

import type { ContactFieldValue } from "../contacts/contact-field.ts";
import {
  advanceHtmlState,
  escapeHtml,
  escapeHtmlUnquotedAttr,
  INITIAL_HTML_SCAN_STATE,
  isHtmlWhitespace,
} from "../shared/html-scan.ts";
import type { HtmlScanState } from "../shared/html-scan.ts";

const isString = Schema.is(Schema.String);
const isNumber = Schema.is(Schema.Number);
const isBoolean = Schema.is(Schema.Boolean);

/** Scalar, array, or nested record value carried by an Event payload for `{{ event.* }}` merge tags. */
export type MergeTagEventValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly MergeTagEventValue[]
  | { readonly [key: string]: MergeTagEventValue };

/** Event properties object available to `{{ event.* }}` merge tags. */
export interface MergeTagEventData {
  readonly [key: string]: MergeTagEventValue;
}

const isEventRecord = (value: MergeTagEventValue): value is MergeTagEventData =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const FORBIDDEN_EVENT_PATH_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/**
 * Contact and Event values available when personalizing a Campaign or
 * Automation email's subject, preheader, HTML, or plain-text body with merge
 * tags.
 */
export interface MergeTagContext {
  readonly email?: string | null | undefined;
  readonly event?: MergeTagEventData | null | undefined;
  readonly fields?:
    | Readonly<Record<string, ContactFieldValue | null | undefined>>
    | undefined;
}

interface ParsedTag {
  readonly end: number;
  readonly eventPath?: readonly string[] | undefined;
  readonly explicitField: boolean;
  readonly fallback: string | null;
  readonly key: string;
}

const LINE_BREAKS = /[\r\n]+/gu;

/** Maximum number of merge tags substituted in a single render pass. */
export const MAX_MERGE_TAG_SUBSTITUTIONS = 500;

/**
 * Maximum rendered length (in UTF-16 code units) permitted when expanding
 * merge tags in an HTML body. Well above any normal newsletter (Campaign HTML
 * is capped at 256 KiB UTF-8 JSON) while preventing multi-megabyte amplification.
 */
export const MAX_MERGE_TAG_HTML_LENGTH = 512 * 1024;

/**
 * Maximum rendered length (in UTF-16 code units) permitted when expanding
 * merge tags in an email subject line.
 */
export const MAX_MERGE_TAG_SUBJECT_LENGTH = 1000;

interface MergeTagLimits {
  readonly maxOutputLength: number;
  readonly maxSubstitutions: number;
}

const HTML_LIMITS: MergeTagLimits = {
  maxOutputLength: MAX_MERGE_TAG_HTML_LENGTH,
  maxSubstitutions: MAX_MERGE_TAG_SUBSTITUTIONS,
};

const SUBJECT_LIMITS: MergeTagLimits = {
  maxOutputLength: MAX_MERGE_TAG_SUBJECT_LENGTH,
  maxSubstitutions: MAX_MERGE_TAG_SUBSTITUTIONS,
};

const TEXT_LIMITS: MergeTagLimits = {
  maxOutputLength: MAX_MERGE_TAG_HTML_LENGTH,
  maxSubstitutions: MAX_MERGE_TAG_SUBSTITUTIONS,
};

const isSpace = (code: number) => code === 0x20 || code === 0x09;

const isAsciiLetter = (code: number) =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

const isAsciiIdentifierChar = (code: number) =>
  isAsciiLetter(code) || (code >= 0x30 && code <= 0x39) || code === 0x5f;

const isEventSegmentChar = (code: number) =>
  isAsciiIdentifierChar(code) || code === 0x2d;

const MAX_EVENT_PATH_SEGMENTS = 8;

const scanEventSegment = (input: string, start: number) => {
  if (start >= input.length) {
    return null;
  }

  const firstCode = input.codePointAt(start) ?? 0;

  if (
    !isAsciiLetter(firstCode) &&
    firstCode !== 0x5f &&
    !(firstCode >= 0x30 && firstCode <= 0x39)
  ) {
    return null;
  }

  let pos = start + 1;

  while (
    pos < input.length &&
    isEventSegmentChar(input.codePointAt(pos) ?? 0)
  ) {
    pos += 1;
  }

  return {
    end: pos,
    value: input.slice(start, pos),
  };
};

const scanEventPath = (input: string, start: number) => {
  const segments: string[] = [];
  let pos = start;

  while (segments.length < MAX_EVENT_PATH_SEGMENTS) {
    const seg = scanEventSegment(input, pos);

    if (seg === null) {
      return null;
    }

    segments.push(seg.value);
    pos = seg.end;

    if (input[pos] !== ".") {
      return { end: pos, segments };
    }

    pos += 1;
  }

  return null;
};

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
  let eventPath: readonly string[] | undefined;
  pos = first.end;

  if (key === "field" && input[pos] === ".") {
    const nested = scanIdentifier(input, pos + 1);

    if (nested === null) {
      return null;
    }

    key = nested.value;
    explicitField = true;
    pos = nested.end;
  } else if (key === "event" && input[pos] === ".") {
    const scannedPath = scanEventPath(input, pos + 1);

    if (scannedPath === null) {
      return null;
    }

    eventPath = scannedPath.segments;
    key = scannedPath.segments.join(".");
    pos = scannedPath.end;
  }

  pos = skipSpaces(input, pos);

  if (input.startsWith("}}", pos)) {
    return {
      end: pos + 2,
      eventPath,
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
    eventPath,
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

const formatEventValue = (value: MergeTagEventValue) => {
  if (value === null || value === undefined) {
    return null;
  }

  if (isString(value)) {
    return value.trim().length === 0 ? null : value;
  }

  if (isNumber(value)) {
    return Number.isFinite(value) ? String(value) : null;
  }

  if (isBoolean(value)) {
    return String(value);
  }

  return null;
};

const lookupOwnProperty = (record: MergeTagEventData, segment: string) => {
  if (FORBIDDEN_EVENT_PATH_KEYS.has(segment)) {
    return { found: false as const, value: undefined };
  }

  if (Object.hasOwn(record, segment)) {
    return { found: true as const, value: record[segment] };
  }

  const lower = segment.toLowerCase();

  for (const key of Object.keys(record)) {
    if (!FORBIDDEN_EVENT_PATH_KEYS.has(key) && key.toLowerCase() === lower) {
      return { found: true as const, value: record[key] };
    }
  }

  return { found: false as const, value: undefined };
};

const resolveEventPathValue = (
  event: MergeTagEventData | null | undefined,
  path: readonly string[]
) => {
  if (event === null || event === undefined || path.length === 0) {
    return null;
  }

  for (const segment of path) {
    if (
      FORBIDDEN_EVENT_PATH_KEYS.has(segment) ||
      FORBIDDEN_EVENT_PATH_KEYS.has(segment.toLowerCase())
    ) {
      return null;
    }
  }

  if (path.length > 1) {
    const joined = path.join(".");
    const direct = lookupOwnProperty(event, joined);

    if (direct.found) {
      return formatEventValue(direct.value);
    }
  }

  let current: MergeTagEventValue = event;

  for (const segment of path) {
    if (!isEventRecord(current)) {
      return null;
    }

    const next = lookupOwnProperty(current, segment);

    if (!next.found) {
      return null;
    }

    current = next.value;
  }

  return formatEventValue(current);
};

const resolveTagValue = (tag: ParsedTag, context: MergeTagContext) => {
  if (tag.eventPath !== undefined) {
    const resolved = resolveEventPathValue(context.event, tag.eventPath);

    return resolved ?? tag.fallback ?? "";
  }

  if (!tag.explicitField && tag.key === "email") {
    const email = formatValue(context.email);

    return email ?? tag.fallback ?? "";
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

interface RenderHtmlState {
  emptyBeforeAttrValue: boolean;
  htmlState: HtmlScanState;
}

const renderMergeTags = (
  template: string,
  context: MergeTagContext,
  formatOutput: (value: string, state: HtmlScanState) => string,
  limits: MergeTagLimits,
  trackHtmlState = false
) => {
  if (!template.includes("{{")) {
    return template;
  }

  const parts: string[] = [];
  let cursor = 0;
  let outputLength = 0;
  let substitutions = 0;
  let expansionLimitReached = false;

  const tracker: RenderHtmlState = {
    emptyBeforeAttrValue: false,
    htmlState: INITIAL_HTML_SCAN_STATE,
  };

  const pushPart = (chunk: string) => {
    if (chunk.length === 0) {
      return;
    }

    parts.push(chunk);
    outputLength += chunk.length;
  };

  const emitLiteral = (from: number, to: number) => {
    if (to <= from) {
      return;
    }

    if (trackHtmlState && tracker.emptyBeforeAttrValue) {
      const nextChar = template[from] ?? "";

      if (isHtmlWhitespace(nextChar) || nextChar === ">" || nextChar === "/") {
        pushPart('""');
        tracker.htmlState = advanceHtmlState(tracker.htmlState, '""', 0, 2);
      }

      tracker.emptyBeforeAttrValue = false;
    }

    if (trackHtmlState) {
      tracker.htmlState = advanceHtmlState(
        tracker.htmlState,
        template,
        from,
        to
      );
    }

    pushPart(template.slice(from, to));
  };

  const renderParsedTag = (parsed: ParsedTag) => {
    if (expansionLimitReached || substitutions >= limits.maxSubstitutions) {
      expansionLimitReached = true;

      return "";
    }

    const candidate = formatOutput(
      resolveTagValue(parsed, context),
      tracker.htmlState
    );

    const remainingTemplateLength = template.length - parsed.end;

    if (
      outputLength + candidate.length + remainingTemplateLength >
      limits.maxOutputLength
    ) {
      expansionLimitReached = true;

      return "";
    }

    substitutions += 1;

    return candidate;
  };

  while (cursor < template.length) {
    const open = template.indexOf("{{", cursor);

    if (open === -1) {
      emitLiteral(cursor, template.length);
      break;
    }

    const parsed = scanTag(template, open);

    if (parsed === null) {
      emitLiteral(cursor, open + 1);
      cursor = open + 1;
      continue;
    }

    emitLiteral(cursor, open);

    const formatted = renderParsedTag(parsed);

    pushPart(formatted);

    if (trackHtmlState) {
      if (formatted.length > 0) {
        tracker.htmlState = advanceHtmlState(
          tracker.htmlState,
          formatted,
          0,
          formatted.length
        );
        tracker.emptyBeforeAttrValue = false;
      } else if (tracker.htmlState.mode === "before-attr-value") {
        tracker.emptyBeforeAttrValue = true;
      }
    }

    cursor = parsed.end;
  }

  if (trackHtmlState && tracker.emptyBeforeAttrValue) {
    pushPart('""');
  }

  return parts.join("");
};

/**
 * Renders non-executable merge tags in an HTML email body. Every substituted
 * Contact value and fallback string is HTML-escaped to prevent XSS and HTML
 * injection, and values placed inside unquoted HTML attributes also escape
 * whitespace, `=`, and backticks so they cannot break out into new attributes.
 * Supported syntax: `{{ email }}`, `{{ first_name }}`,
 * `{{ field.first_name }}`, and optional fallbacks such as
 * `{{ first_name | default: "there" }}` or `{{ first_name | "there" }}`.
 *
 * At most `MAX_MERGE_TAG_SUBSTITUTIONS` tags are substituted and expansion
 * stops once substituting a tag would push the rendered HTML (including the
 * remaining template) past `MAX_MERGE_TAG_HTML_LENGTH`; subsequent tags
 * resolve to empty strings while literal markup and HTML attribute state stay
 * intact.
 */
export const renderMergeTagsHtml = (
  template: string,
  context: MergeTagContext
) =>
  renderMergeTags(
    template,
    context,
    (value, state) =>
      state.mode === "before-attr-value" || state.mode === "unquoted-attr"
        ? escapeHtmlUnquotedAttr(value)
        : escapeHtml(value),
    HTML_LIMITS,
    true
  );

/**
 * Renders non-executable merge tags in an email subject line without HTML
 * escaping, stripping all CR/LF characters to prevent SMTP header injection.
 *
 * At most `MAX_MERGE_TAG_SUBSTITUTIONS` tags are substituted and expansion
 * stops once substituting a tag would push the rendered subject (including the
 * remaining template) past `MAX_MERGE_TAG_SUBJECT_LENGTH`.
 */
export const renderMergeTagsSubject = (
  template: string,
  context: MergeTagContext
) =>
  renderMergeTags(
    template,
    context,
    (value) => value.replaceAll(LINE_BREAKS, ""),
    SUBJECT_LIMITS
  ).replaceAll(LINE_BREAKS, "");

/**
 * Renders non-executable merge tags in a plain-text email body using raw
 * unescaped Contact values (preserving line breaks).
 *
 * At most `MAX_MERGE_TAG_SUBSTITUTIONS` tags are substituted and expansion
 * stops once substituting a tag would push the rendered text (including the
 * remaining template) past `MAX_MERGE_TAG_HTML_LENGTH`.
 */
export const renderMergeTagsText = (
  template: string,
  context: MergeTagContext
) => renderMergeTags(template, context, (value) => value, TEXT_LIMITS);

const STATE_INVARIANT_HTML_MODES = new Set<HtmlScanState["mode"]>([
  "dq-attr",
  "outside",
  "sq-attr",
  "unquoted-attr",
]);

/** One pre-parsed merge tag span inside an HTML template, with its HTML5 attribute context. */
export interface CompiledHtmlMergeTag {
  readonly end: number;
  readonly eventPath?: readonly string[] | undefined;
  readonly explicitField: boolean;
  readonly fallback: string | null;
  readonly key: string;
  readonly start: number;
  readonly unquotedAttr: boolean;
}

/** Pre-parsed merge-tag spans for an HTML template, computed once and reused across recipients. */
export interface CompiledHtmlMergeTemplate {
  readonly stateInvariant: boolean;
  readonly tags: readonly CompiledHtmlMergeTag[];
}

/**
 * Pre-parses merge-tag spans and HTML5 tokenizer states once for an HTML
 * template. When every tag sits in an HTML5 state-invariant position
 * (`outside`, `dq-attr`, `sq-attr`, or `unquoted-attr`), per-recipient
 * rendering avoids re-scanning HTML5 states and tag syntax.
 */
export const compileHtmlMergeTags = (template: string) => {
  if (!template.includes("{{")) {
    return {
      stateInvariant: true,
      tags: [],
    } satisfies CompiledHtmlMergeTemplate;
  }

  const tags: CompiledHtmlMergeTag[] = [];
  let cursor = 0;
  let htmlState = INITIAL_HTML_SCAN_STATE;

  while (cursor < template.length) {
    const open = template.indexOf("{{", cursor);

    if (open === -1) {
      break;
    }

    const parsed = scanTag(template, open);

    if (parsed === null) {
      htmlState = advanceHtmlState(htmlState, template, cursor, open + 1);
      cursor = open + 1;
      continue;
    }

    htmlState = advanceHtmlState(htmlState, template, cursor, open);

    if (!STATE_INVARIANT_HTML_MODES.has(htmlState.mode)) {
      return {
        stateInvariant: false,
        tags: [],
      } satisfies CompiledHtmlMergeTemplate;
    }

    tags.push({
      end: parsed.end,
      eventPath: parsed.eventPath,
      explicitField: parsed.explicitField,
      fallback: parsed.fallback,
      key: parsed.key,
      start: open,
      unquotedAttr: htmlState.mode === "unquoted-attr",
    });

    cursor = parsed.end;
  }

  return {
    stateInvariant: true,
    tags,
  } satisfies CompiledHtmlMergeTemplate;
};

/** Resolves one pre-parsed HTML merge tag to its unescaped plain-text value. */
export const resolveCompiledHtmlMergeTagValue = (
  tag: CompiledHtmlMergeTag,
  context: MergeTagContext
) => resolveTagValue(tag, context);

/** Resolves and HTML-escapes one pre-parsed HTML merge tag for a Contact context. */
export const resolveCompiledHtmlMergeTag = (
  tag: CompiledHtmlMergeTag,
  context: MergeTagContext
) => {
  const value = resolveTagValue(tag, context);

  return tag.unquotedAttr ? escapeHtmlUnquotedAttr(value) : escapeHtml(value);
};

/**
 * Renders a pre-compiled HTML merge-tag template for one Contact context with
 * exact parity against `renderMergeTagsHtml`, including substitution and
 * output-length limits.
 */
export const renderCompiledHtmlMergeTags = (
  template: string,
  compiled: CompiledHtmlMergeTemplate,
  context: MergeTagContext
) => {
  if (!compiled.stateInvariant) {
    return renderMergeTagsHtml(template, context);
  }

  if (compiled.tags.length === 0) {
    return template;
  }

  const parts: string[] = [];
  let cursor = 0;
  let outputLength = 0;
  let substitutions = 0;
  let expansionLimitReached = false;

  for (const tag of compiled.tags) {
    if (tag.start > cursor) {
      const literal = template.slice(cursor, tag.start);

      parts.push(literal);
      outputLength += literal.length;
    }

    if (
      !expansionLimitReached &&
      substitutions < HTML_LIMITS.maxSubstitutions
    ) {
      const candidate = resolveCompiledHtmlMergeTag(tag, context);
      const remainingTemplateLength = template.length - tag.end;

      if (
        outputLength + candidate.length + remainingTemplateLength <=
        HTML_LIMITS.maxOutputLength
      ) {
        substitutions += 1;

        if (candidate.length > 0) {
          parts.push(candidate);
          outputLength += candidate.length;
        }
      } else {
        expansionLimitReached = true;
      }
    } else {
      expansionLimitReached = true;
    }

    cursor = tag.end;
  }

  if (cursor < template.length) {
    parts.push(template.slice(cursor));
  }

  return parts.join("");
};

/** One pre-parsed merge tag span inside a subject line template. */
interface CompiledSubjectMergeTag {
  readonly end: number;
  readonly eventPath?: readonly string[] | undefined;
  readonly explicitField: boolean;
  readonly fallback: string | null;
  readonly key: string;
  readonly start: number;
}

/** Pre-parsed subject merge-tag template, computed once and reused across recipients. */
export interface CompiledSubjectMergeTemplate {
  readonly tags: readonly CompiledSubjectMergeTag[];
}

/** Pre-parsed plain-text merge-tag template, computed once and reused across recipients. */
export interface CompiledTextMergeTemplate {
  readonly tags: readonly CompiledSubjectMergeTag[];
}

const compilePlainMergeTags = (template: string) => {
  if (!template.includes("{{")) {
    return { tags: [] };
  }

  const tags: CompiledSubjectMergeTag[] = [];
  let cursor = 0;

  while (cursor < template.length) {
    const open = template.indexOf("{{", cursor);

    if (open === -1) {
      break;
    }

    const parsed = scanTag(template, open);

    if (parsed === null) {
      cursor = open + 1;
      continue;
    }

    tags.push({
      end: parsed.end,
      eventPath: parsed.eventPath,
      explicitField: parsed.explicitField,
      fallback: parsed.fallback,
      key: parsed.key,
      start: open,
    });

    cursor = parsed.end;
  }

  return { tags };
};

const renderCompiledPlainMergeTags = (
  template: string,
  tags: readonly CompiledSubjectMergeTag[],
  context: MergeTagContext,
  limits: MergeTagLimits,
  formatValueText: (value: string) => string
) => {
  const parts: string[] = [];
  let cursor = 0;
  let outputLength = 0;
  let substitutions = 0;
  let expansionLimitReached = false;

  for (const tag of tags) {
    if (tag.start > cursor) {
      const literal = template.slice(cursor, tag.start);

      parts.push(literal);
      outputLength += literal.length;
    }

    if (!expansionLimitReached && substitutions < limits.maxSubstitutions) {
      const candidate = formatValueText(resolveTagValue(tag, context));
      const remainingTemplateLength = template.length - tag.end;

      if (
        outputLength + candidate.length + remainingTemplateLength <=
        limits.maxOutputLength
      ) {
        substitutions += 1;

        if (candidate.length > 0) {
          parts.push(candidate);
          outputLength += candidate.length;
        }
      } else {
        expansionLimitReached = true;
      }
    } else {
      expansionLimitReached = true;
    }

    cursor = tag.end;
  }

  if (cursor < template.length) {
    parts.push(template.slice(cursor));
  }

  return parts.join("");
};

/** Pre-parses merge-tag spans once for an email subject line template. */
export const compileSubjectMergeTags = (template: string) =>
  compilePlainMergeTags(template) satisfies CompiledSubjectMergeTemplate;

/**
 * Renders a pre-compiled subject merge-tag template for one Contact context
 * with exact parity against `renderMergeTagsSubject`.
 */
export const renderCompiledSubjectMergeTags = (
  template: string,
  compiled: CompiledSubjectMergeTemplate,
  context: MergeTagContext
) => {
  if (compiled.tags.length === 0) {
    return template.replaceAll(LINE_BREAKS, "");
  }

  return renderCompiledPlainMergeTags(
    template,
    compiled.tags,
    context,
    SUBJECT_LIMITS,
    (value) => value.replaceAll(LINE_BREAKS, "")
  ).replaceAll(LINE_BREAKS, "");
};

/** Pre-parses merge-tag spans once for an explicit plain-text email template. */
export const compileTextMergeTags = (template: string) =>
  compilePlainMergeTags(template) satisfies CompiledTextMergeTemplate;

/**
 * Renders a pre-compiled plain-text merge-tag template for one Contact
 * context with exact parity against `renderMergeTagsText`.
 */
export const renderCompiledTextMergeTags = (
  template: string,
  compiled: CompiledTextMergeTemplate,
  context: MergeTagContext
) => {
  if (compiled.tags.length === 0) {
    return template;
  }

  return renderCompiledPlainMergeTags(
    template,
    compiled.tags,
    context,
    TEXT_LIMITS,
    (value) => value
  );
};
