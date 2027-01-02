import { Result } from "effect";
import { Url } from "effect/http";

import { scanOutputTag } from "../campaigns/liquid-parser.ts";
import { hasLiquidSyntax } from "../campaigns/merge-tags.ts";
import type { BrandKit } from "../organizations/brand-kit.ts";
import {
  absolutizePublicAssetUrl,
  resolveBrandKitStyles,
} from "../organizations/brand-kit.ts";
import { escapeHtml } from "../shared/html-scan.ts";

const ALLOWED_LINK_SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);

const ALLOWED_IMAGE_SCHEMES = new Set(["http:", "https:"]);

const LIQUID_PLACEHOLDER_PREFIX = "\uE010LIQ";
const LIQUID_PLACEHOLDER_SUFFIX = "\uE011";

const ORDERED_LIST_PREFIX = /^(?<num>\d{1,4})\.\s+/u;

const UNORDERED_LIST_PREFIX = /^[-*+]\s+/u;

const HEADING_PREFIX = /^(?<hashes>#{1,4})\s+/u;

const HORIZONTAL_RULE_LINE = /^(?:---+|\*\*\*+|___+)$/u;

const TABLE_SEPARATOR_CELL = /^:?-{3,}:?$/u;

const ALLOWED_LIQUID_STATEMENT_KEYWORDS = new Set([
  "else",
  "endfor",
  "endif",
  "elsif",
  "for",
  "if",
]);

const BARE_LIQUID_END_KEYWORDS = new Set(["else", "endfor", "endif"]);

const RAW_HTML_TAG_LOOKALIKE = /<[a-zA-Z/!?]/u;

const MAX_LIQUID_STATEMENT_LENGTH = 2048;

const hasAsciiControl = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const hasAsciiWhitespace = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const isLiquidUrl = (value: string) =>
  value.includes("{{") && value.includes("}}");

const hasValidLiquidUrlStructure = (value: string) => {
  let pos = 0;

  while (pos < value.length) {
    const open = value.indexOf("{{", pos);
    const segmentEnd = open === -1 ? value.length : open;

    if (hasAsciiWhitespace(value.slice(pos, segmentEnd))) {
      return false;
    }

    if (open === -1) {
      return true;
    }

    const parsed = scanOutputTag(value, open);

    if (parsed === null) {
      return false;
    }

    const rawTag = new Set(value.slice(open, parsed.end));

    if (rawTag.has("<") || rawTag.has(">")) {
      return false;
    }

    pos = parsed.end;
  }

  return true;
};

const isSafeLiquidStatementTag = (rawTag: string) => {
  if (
    rawTag.length < 4 ||
    rawTag.length > MAX_LIQUID_STATEMENT_LENGTH ||
    !rawTag.startsWith("{%") ||
    !rawTag.endsWith("%}") ||
    rawTag.indexOf("%}", 2) !== rawTag.length - 2 ||
    rawTag.includes("{{") ||
    rawTag.includes("{%", 2) ||
    rawTag.includes("\r") ||
    rawTag.includes("\n") ||
    RAW_HTML_TAG_LOOKALIKE.test(rawTag)
  ) {
    return false;
  }

  let inner = rawTag.slice(2, -2);

  if (inner.startsWith("-")) {
    inner = inner.slice(1);
  }

  if (inner.endsWith("-")) {
    inner = inner.slice(0, -1);
  }

  const trimmed = inner.trim();

  if (trimmed === "") {
    return false;
  }

  const firstSpace = trimmed.search(/\s/u);

  const keyword = (
    firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)
  ).toLowerCase();

  if (!ALLOWED_LIQUID_STATEMENT_KEYWORDS.has(keyword)) {
    return false;
  }

  if (BARE_LIQUID_END_KEYWORDS.has(keyword)) {
    return firstSpace === -1;
  }

  return firstSpace !== -1 && trimmed.slice(firstSpace).trim() !== "";
};

const sanitizeLiquidMarkdownHref = (trimmed: string) => {
  if (
    trimmed.includes("<") ||
    trimmed.includes(">") ||
    !hasValidLiquidUrlStructure(trimmed)
  ) {
    return null;
  }

  if (trimmed.startsWith("{{")) {
    const first = scanOutputTag(trimmed, 0);

    if (first === null) {
      return null;
    }

    const suffix = trimmed.slice(first.end);

    if (
      suffix === "" ||
      suffix.startsWith("/") ||
      suffix.startsWith("?") ||
      suffix.startsWith("#")
    ) {
      return trimmed;
    }

    return null;
  }

  const lower = trimmed.toLowerCase();

  if (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("tel:")
  ) {
    return trimmed;
  }

  return null;
};

const sanitizeMarkdownHref = (rawUrl: string) => {
  const trimmed = rawUrl.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > 4096 ||
    hasAsciiControl(trimmed) ||
    trimmed.includes("`")
  ) {
    return null;
  }

  if (trimmed.startsWith("#")) {
    return trimmed;
  }

  if (isLiquidUrl(trimmed)) {
    return sanitizeLiquidMarkdownHref(trimmed);
  }

  const parsed = Url.fromString(trimmed);

  if (Result.isFailure(parsed)) {
    return null;
  }

  return ALLOWED_LINK_SCHEMES.has(parsed.success.protocol) ? trimmed : null;
};

const sanitizeMarkdownImageSrc = (
  rawUrl: string,
  publicPagesOrigin?: string | null
) => {
  const trimmed = rawUrl.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > 4096 ||
    hasAsciiControl(trimmed) ||
    trimmed.includes("`")
  ) {
    return null;
  }

  if (trimmed.startsWith("/images/")) {
    return absolutizePublicAssetUrl(trimmed, publicPagesOrigin);
  }

  if (isLiquidUrl(trimmed)) {
    if (
      trimmed.includes("<") ||
      trimmed.includes(">") ||
      !hasValidLiquidUrlStructure(trimmed)
    ) {
      return null;
    }

    const lower = trimmed.toLowerCase();

    return lower.startsWith("https://") || lower.startsWith("http://")
      ? trimmed
      : null;
  }

  const parsed = Url.fromString(trimmed);

  if (Result.isFailure(parsed)) {
    return null;
  }

  return ALLOWED_IMAGE_SCHEMES.has(parsed.success.protocol) ? trimmed : null;
};

const makeUniquePlaceholderPrefix = (input: string) => {
  let prefix = LIQUID_PLACEHOLDER_PREFIX;

  while (input.includes(prefix)) {
    prefix += "_";
  }

  return prefix;
};

const protectLiquidTags = (input: string) => {
  if (!hasLiquidSyntax(input)) {
    const emptyTags: string[] = [];

    return { prefix: LIQUID_PLACEHOLDER_PREFIX, tags: emptyTags, text: input };
  }

  const prefix = makeUniquePlaceholderPrefix(input);
  const tags: string[] = [];
  const parts: string[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    const outIdx = input.indexOf("{{", cursor);
    const stmtIdx = input.indexOf("{%", cursor);

    let nextIdx = -1;
    let isOutput = false;

    if (outIdx !== -1 && (stmtIdx === -1 || outIdx < stmtIdx)) {
      nextIdx = outIdx;
      isOutput = true;
    } else if (stmtIdx !== -1) {
      nextIdx = stmtIdx;
    }

    if (nextIdx === -1) {
      parts.push(input.slice(cursor));
      break;
    }

    if (nextIdx > cursor) {
      parts.push(input.slice(cursor, nextIdx));
    }

    if (isOutput) {
      const parsed = scanOutputTag(input, nextIdx);

      if (parsed !== null) {
        const rawTag = input.slice(nextIdx, parsed.end);

        if (!rawTag.includes("<") && !rawTag.includes(">")) {
          const tokenIndex = tags.length;
          tags.push(rawTag);
          parts.push(`${prefix}${tokenIndex}${LIQUID_PLACEHOLDER_SUFFIX}`);
          cursor = parsed.end;
          continue;
        }
      }

      parts.push("{{");
      cursor = nextIdx + 2;
      continue;
    }

    const closeIdx = input.indexOf("%}", nextIdx + 2);

    if (closeIdx !== -1) {
      const rawTag = input.slice(nextIdx, closeIdx + 2);

      if (isSafeLiquidStatementTag(rawTag)) {
        const tokenIndex = tags.length;
        tags.push(rawTag);
        parts.push(`${prefix}${tokenIndex}${LIQUID_PLACEHOLDER_SUFFIX}`);
        cursor = closeIdx + 2;
        continue;
      }
    }

    parts.push("{%");
    cursor = nextIdx + 2;
  }

  return { prefix, tags, text: parts.join("") };
};

const restoreLiquidTags = (
  input: string,
  tags: readonly string[],
  prefix: string
) => {
  if (tags.length === 0 || !input.includes(prefix)) {
    return input;
  }

  const parts: string[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    const start = input.indexOf(prefix, cursor);

    if (start === -1) {
      parts.push(input.slice(cursor));
      break;
    }

    if (start > cursor) {
      parts.push(input.slice(cursor, start));
    }

    const end = input.indexOf(LIQUID_PLACEHOLDER_SUFFIX, start + prefix.length);

    if (end === -1) {
      parts.push(input.slice(start));
      break;
    }

    const idxStr = input.slice(start + prefix.length, end);
    const idx = Math.trunc(Number(idxStr));
    const restored = tags[idx];

    parts.push(restored ?? input.slice(start, end + 1));
    cursor = end + LIQUID_PLACEHOLDER_SUFFIX.length;
  }

  return parts.join("");
};

interface InlineStyleContext {
  readonly accentColor: string;
  readonly primaryColor: string;
  readonly publicPagesOrigin?: string | null | undefined;
  readonly textColor: string;
}

interface InlineScanCache {
  readonly bracketMatches: ReadonlyMap<number, number>;
  readonly parenMatches: ReadonlyMap<number, number>;
  readonly prefix: string;
  nextDoubleBracket: number;
  nextStar: number;
  nextStarStar: number;
  nextTick: number;
  nextTildeTilde: number;
  nextUnder: number;
  nextUnderUnder: number;
}

const buildPairMap = (text: string, openChar: string, closeChar: string) => {
  const matches = new Map<number, number>();
  const stack: number[] = [];

  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];

    if (ch === "\\" && index + 1 < text.length) {
      index += 1;
      continue;
    }

    if (ch === openChar) {
      stack.push(index);
    } else if (ch === closeChar && stack.length > 0) {
      const openIndex = stack.pop();

      if (openIndex !== undefined) {
        matches.set(openIndex, index);
      }
    }
  }

  return matches;
};

const createInlineScanCache = (text: string, prefix: string) =>
  ({
    bracketMatches: buildPairMap(text, "[", "]"),
    nextDoubleBracket: -2,
    nextStar: -2,
    nextStarStar: -2,
    nextTick: -2,
    nextTildeTilde: -2,
    nextUnder: -2,
    nextUnderUnder: -2,
    parenMatches: buildPairMap(text, "(", ")"),
    prefix,
  }) satisfies InlineScanCache;

const cachedIndexOf = (
  text: string,
  needle: string,
  from: number,
  current: number
) => {
  if (current === -1 || current >= from) {
    return current;
  }

  return text.indexOf(needle, from);
};

const tryRenderInlineCode = (
  text: string,
  cursor: number,
  styles: InlineStyleContext,
  cache: InlineScanCache
) => {
  if (text[cursor] !== "`") {
    return null;
  }

  cache.nextTick = cachedIndexOf(text, "`", cursor + 1, cache.nextTick);

  if (cache.nextTick === -1) {
    return null;
  }

  const codeText = escapeHtml(text.slice(cursor + 1, cache.nextTick));

  return {
    html: `<code style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:0.9em;background:#f4f4f5;color:${styles.textColor};padding:2px 5px;border-radius:3px">${codeText}</code>`,
    nextCursor: cache.nextTick + 1,
  };
};

const tryRenderImage = (
  text: string,
  cursor: number,
  tags: readonly string[],
  styles: InlineStyleContext,
  cache: InlineScanCache
) => {
  if (text[cursor] !== "!" || text[cursor + 1] !== "[") {
    return null;
  }

  const closeBracket = cache.bracketMatches.get(cursor + 1);

  if (closeBracket === undefined || text[closeBracket + 1] !== "(") {
    return null;
  }

  const closeParen = cache.parenMatches.get(closeBracket + 1);

  if (closeParen === undefined) {
    return null;
  }

  const rawAlt = text.slice(cursor + 2, closeBracket);

  const rawSrc = restoreLiquidTags(
    text.slice(closeBracket + 2, closeParen),
    tags,
    cache.prefix
  );

  const safeSrc = sanitizeMarkdownImageSrc(rawSrc, styles.publicPagesOrigin);

  const html =
    safeSrc === null
      ? escapeHtml(rawAlt)
      : `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(restoreLiquidTags(rawAlt, tags, cache.prefix))}" style="max-width:100%;height:auto;display:block;border:0;border-radius:4px;margin:12px 0" />`;

  return { html, nextCursor: closeParen + 1 };
};

type NestedRenderer = (
  segment: string,
  nextDepth: number,
  nextInsideLink?: boolean
) => string;

const tryRenderCtaButton = (
  text: string,
  cursor: number,
  tags: readonly string[],
  styles: InlineStyleContext,
  depth: number,
  insideLink: boolean,
  cache: InlineScanCache,
  renderNested: NestedRenderer
) => {
  if (insideLink || text[cursor] !== "[" || text[cursor + 1] !== "[") {
    return null;
  }

  cache.nextDoubleBracket = cachedIndexOf(
    text,
    "]]",
    cursor + 2,
    cache.nextDoubleBracket
  );

  const closeDouble = cache.nextDoubleBracket;

  if (closeDouble === -1 || text[closeDouble + 2] !== "(") {
    return null;
  }

  const closeParen = cache.parenMatches.get(closeDouble + 2);

  if (closeParen === undefined) {
    return null;
  }

  const label = text.slice(cursor + 2, closeDouble).trim();

  const rawHref = restoreLiquidTags(
    text.slice(closeDouble + 3, closeParen),
    tags,
    cache.prefix
  );

  const safeHref = sanitizeMarkdownHref(rawHref);

  const html =
    safeHref !== null && label.length > 0
      ? `<a href="${escapeHtml(safeHref)}" style="display:inline-block;background:${styles.primaryColor};color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;line-height:1.2;padding:12px 22px;border-radius:6px;margin:4px 0">${renderNested(label, depth + 1, true)}</a>`
      : escapeHtml(label);

  return { html, nextCursor: closeParen + 1 };
};

const tryRenderLink = (
  text: string,
  cursor: number,
  tags: readonly string[],
  styles: InlineStyleContext,
  depth: number,
  insideLink: boolean,
  cache: InlineScanCache,
  renderNested: NestedRenderer
) => {
  if (insideLink || text[cursor] !== "[") {
    return null;
  }

  const closeBracket = cache.bracketMatches.get(cursor);

  if (closeBracket === undefined || text[closeBracket + 1] !== "(") {
    return null;
  }

  const closeParen = cache.parenMatches.get(closeBracket + 1);

  if (closeParen === undefined) {
    return null;
  }

  const rawLabel = text.slice(cursor + 1, closeBracket);

  const rawHref = restoreLiquidTags(
    text.slice(closeBracket + 2, closeParen),
    tags,
    cache.prefix
  );

  const safeHref = sanitizeMarkdownHref(rawHref);
  const inner = renderNested(rawLabel, depth + 1, true);

  const html =
    safeHref === null
      ? inner
      : `<a href="${escapeHtml(safeHref)}" style="color:${styles.accentColor};text-decoration:underline">${inner}</a>`;

  return { html, nextCursor: closeParen + 1 };
};

const tryRenderDoubleMarker = (
  text: string,
  cursor: number,
  depth: number,
  insideLink: boolean,
  cache: InlineScanCache,
  renderNested: NestedRenderer
) => {
  const ch = text[cursor] ?? "";
  const next = text[cursor + 1] ?? "";

  if (ch === "*" && next === "*") {
    cache.nextStarStar = cachedIndexOf(
      text,
      "**",
      cursor + 2,
      cache.nextStarStar
    );

    if (cache.nextStarStar > cursor + 2) {
      return {
        html: `<strong>${renderNested(text.slice(cursor + 2, cache.nextStarStar), depth + 1, insideLink)}</strong>`,
        nextCursor: cache.nextStarStar + 2,
      };
    }
  }

  if (ch === "_" && next === "_") {
    cache.nextUnderUnder = cachedIndexOf(
      text,
      "__",
      cursor + 2,
      cache.nextUnderUnder
    );

    if (cache.nextUnderUnder > cursor + 2) {
      return {
        html: `<strong>${renderNested(text.slice(cursor + 2, cache.nextUnderUnder), depth + 1, insideLink)}</strong>`,
        nextCursor: cache.nextUnderUnder + 2,
      };
    }
  }

  if (ch === "~" && next === "~") {
    cache.nextTildeTilde = cachedIndexOf(
      text,
      "~~",
      cursor + 2,
      cache.nextTildeTilde
    );

    if (cache.nextTildeTilde > cursor + 2) {
      return {
        html: `<del>${renderNested(text.slice(cursor + 2, cache.nextTildeTilde), depth + 1, insideLink)}</del>`,
        nextCursor: cache.nextTildeTilde + 2,
      };
    }
  }

  return null;
};

const tryRenderItalic = (
  text: string,
  cursor: number,
  depth: number,
  insideLink: boolean,
  cache: InlineScanCache,
  renderNested: NestedRenderer
) => {
  const ch = text[cursor] ?? "";

  if (ch !== "*" && ch !== "_") {
    return null;
  }

  const prev = cursor > 0 ? (text[cursor - 1] ?? "") : "";
  const next = text[cursor + 1] ?? "";

  const boundaryOk =
    ch === "*" || (!/[a-zA-Z0-9]/u.test(prev) && next !== "" && next !== " ");

  if (!boundaryOk) {
    return null;
  }

  let close = -1;

  if (ch === "*") {
    cache.nextStar = cachedIndexOf(text, "*", cursor + 1, cache.nextStar);
    close = cache.nextStar;
  } else {
    cache.nextUnder = cachedIndexOf(text, "_", cursor + 1, cache.nextUnder);
    close = cache.nextUnder;
  }

  if (
    close === -1 ||
    close <= cursor + 1 ||
    text[close - 1] === " " ||
    (ch === "_" && /[a-zA-Z0-9]/u.test(text[close + 1] ?? ""))
  ) {
    return null;
  }

  return {
    html: `<em>${renderNested(text.slice(cursor + 1, close), depth + 1, insideLink)}</em>`,
    nextCursor: close + 1,
  };
};

const renderInlineProtected = (
  text: string,
  tags: readonly string[],
  styles: InlineStyleContext,
  prefix: string,
  depth = 0,
  insideLink = false
) => {
  if (depth > 8) {
    return escapeHtml(text);
  }

  const cache = createInlineScanCache(text, prefix);

  const renderNested: NestedRenderer = (
    segment,
    nextDepth,
    nextInsideLink = insideLink
  ) =>
    renderInlineProtected(
      segment,
      tags,
      styles,
      prefix,
      nextDepth,
      nextInsideLink
    );

  const out: string[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const ch = text[cursor] ?? "";

    if (ch === "\\" && cursor + 1 < text.length) {
      out.push(escapeHtml(text[cursor + 1] ?? ""));
      cursor += 2;
      continue;
    }

    const token =
      tryRenderInlineCode(text, cursor, styles, cache) ??
      tryRenderImage(text, cursor, tags, styles, cache) ??
      tryRenderCtaButton(
        text,
        cursor,
        tags,
        styles,
        depth,
        insideLink,
        cache,
        renderNested
      ) ??
      tryRenderLink(
        text,
        cursor,
        tags,
        styles,
        depth,
        insideLink,
        cache,
        renderNested
      ) ??
      tryRenderDoubleMarker(
        text,
        cursor,
        depth,
        insideLink,
        cache,
        renderNested
      ) ??
      tryRenderItalic(text, cursor, depth, insideLink, cache, renderNested);

    if (token !== null) {
      out.push(token.html);
      cursor = token.nextCursor;
      continue;
    }

    out.push(escapeHtml(ch));
    cursor += 1;
  }

  return out.join("");
};

const renderInline = (rawText: string, styles: InlineStyleContext) => {
  const { prefix, tags, text } = protectLiquidTags(rawText);

  return restoreLiquidTags(
    renderInlineProtected(text, tags, styles, prefix),
    tags,
    prefix
  );
};

const splitTableCells = (line: string) => {
  const { prefix, tags, text } = protectLiquidTags(line);
  const trimmed = text.trim();
  const stripped = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;

  const withoutTrailing = stripped.endsWith("|")
    ? stripped.slice(0, -1)
    : stripped;

  return withoutTrailing
    .split("|")
    .map((cell) => restoreLiquidTags(cell.trim(), tags, prefix));
};

const isTableSeparatorRow = (line: string, expectedCols: number) => {
  if (!line.includes("|") && !line.includes("-")) {
    return false;
  }

  const cells = splitTableCells(line);

  if (cells.length !== expectedCols || cells.length === 0) {
    return false;
  }

  return cells.every((cell) => TABLE_SEPARATOR_CELL.test(cell));
};

const isStandaloneLiquidLine = (trimmed: string) =>
  isSafeLiquidStatementTag(trimmed);

const isBlockBoundaryLine = (line: string, nextLine: string | undefined) => {
  const trimmed = line.trim();

  if (trimmed === "") {
    return true;
  }

  if (
    trimmed.startsWith("```") ||
    HEADING_PREFIX.test(trimmed) ||
    HORIZONTAL_RULE_LINE.test(trimmed) ||
    trimmed.startsWith(">") ||
    UNORDERED_LIST_PREFIX.test(trimmed) ||
    ORDERED_LIST_PREFIX.test(trimmed) ||
    isStandaloneLiquidLine(trimmed)
  ) {
    return true;
  }

  if (
    trimmed.includes("|") &&
    nextLine !== undefined &&
    isTableSeparatorRow(nextLine, splitTableCells(trimmed).length)
  ) {
    return true;
  }

  return false;
};

const headingSizeFor = (level: number) => {
  if (level === 1) {
    return "26px";
  }

  if (level === 2) {
    return "21px";
  }

  if (level === 3) {
    return "18px";
  }

  return "16px";
};

const consumeFencedCodeBlock = (
  lines: readonly string[],
  startIndex: number,
  textColor: string
) => {
  const codeLines: string[] = [];
  let index = startIndex + 1;

  while (index < lines.length) {
    const candidate = lines[index] ?? "";

    if (candidate.trim().startsWith("```")) {
      index += 1;
      break;
    }

    codeLines.push(candidate);
    index += 1;
  }

  const escapedCode = escapeHtml(codeLines.join("\n"));

  return {
    html: `<pre style="background:#f4f4f5;color:${textColor};font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.5;padding:14px 16px;border-radius:6px;overflow-x:auto;margin:0 0 16px 0"><code>${escapedCode}</code></pre>`,
    nextIndex: index,
  };
};

const consumeBlockquote = (
  lines: readonly string[],
  startIndex: number,
  inlineContext: InlineStyleContext
) => {
  const quoteLines: string[] = [];
  let index = startIndex;

  while (index < lines.length) {
    const candidate = (lines[index] ?? "").trim();

    if (!candidate.startsWith(">")) {
      break;
    }

    quoteLines.push(candidate.slice(1).trimStart());
    index += 1;
  }

  const inner = quoteLines
    .map((line) => renderInline(line, inlineContext))
    .join("<br />");

  return {
    html: `<blockquote style="margin:0 0 16px 0;padding:8px 16px;border-left:3px solid ${inlineContext.accentColor};color:#52525b;font-style:italic">${inner}</blockquote>`,
    nextIndex: index,
  };
};

const consumeMarkdownTable = (
  lines: readonly string[],
  startIndex: number,
  headerLine: string,
  inlineContext: InlineStyleContext
) => {
  const headerCells = splitTableCells(headerLine);
  let index = startIndex + 2;
  const bodyRows: string[][] = [];

  while (index < lines.length) {
    const rowLine = (lines[index] ?? "").trim();

    if (rowLine === "" || !rowLine.includes("|")) {
      break;
    }

    bodyRows.push(splitTableCells(rowLine));
    index += 1;
  }

  const thead = headerCells
    .map(
      (cell) =>
        `<th style="text-align:left;padding:8px 10px;border-bottom:2px solid #e4e4e7;font-weight:600;color:${inlineContext.primaryColor}">${renderInline(cell, inlineContext)}</th>`
    )
    .join("");

  const tbody = bodyRows
    .map((cells) => {
      const renderedCells = headerCells
        .map(
          (_, colIndex) =>
            `<td style="padding:8px 10px;border-bottom:1px solid #f4f4f5;color:${inlineContext.textColor}">${renderInline(cells[colIndex] ?? "", inlineContext)}</td>`
        )
        .join("");

      return `<tr>${renderedCells}</tr>`;
    })
    .join("");

  return {
    html: `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;margin:0 0 16px 0;font-size:14px"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`,
    nextIndex: index,
  };
};

const consumeMarkdownList = (
  lines: readonly string[],
  startIndex: number,
  prefix: RegExp,
  tag: "ol" | "ul",
  inlineContext: InlineStyleContext
) => {
  const items: string[] = [];
  let index = startIndex;

  while (index < lines.length) {
    const candidate = (lines[index] ?? "").trim();
    const match = prefix.exec(candidate);

    if (match === null) {
      break;
    }

    items.push(candidate.slice(match[0].length));
    index += 1;
  }

  const renderedItems = items
    .map(
      (item) =>
        `<li style="margin:0 0 6px 0">${renderInline(item, inlineContext)}</li>`
    )
    .join("");

  return {
    html: `<${tag} style="margin:0 0 16px 0;padding-left:22px;color:${inlineContext.textColor}">${renderedItems}</${tag}>`,
    nextIndex: index,
  };
};

const consumeParagraph = (
  lines: readonly string[],
  startIndex: number,
  firstLine: string,
  inlineContext: InlineStyleContext
) => {
  const paragraphLines: string[] = [firstLine];
  let index = startIndex + 1;

  while (index < lines.length) {
    const candidate = lines[index] ?? "";

    if (isBlockBoundaryLine(candidate, lines[index + 1])) {
      break;
    }

    paragraphLines.push(candidate.trim());
    index += 1;
  }

  const paragraphHtml = paragraphLines
    .map((line) => renderInline(line, inlineContext))
    .join("<br />");

  return {
    html: `<p style="margin:0 0 16px 0;line-height:1.6;color:${inlineContext.textColor}">${paragraphHtml}</p>`,
    nextIndex: index,
  };
};

const parseNextMarkdownBlock = (
  lines: readonly string[],
  index: number,
  trimmed: string,
  blocksCount: number,
  inlineContext: InlineStyleContext
) => {
  if (isStandaloneLiquidLine(trimmed)) {
    return { html: trimmed, nextIndex: index + 1 };
  }

  if (trimmed.startsWith("```")) {
    return consumeFencedCodeBlock(lines, index, inlineContext.textColor);
  }

  const headingMatch = HEADING_PREFIX.exec(trimmed);

  if (headingMatch !== null) {
    const level = Math.min(4, headingMatch.groups?.["hashes"]?.length ?? 1);
    const headingText = trimmed.slice(headingMatch[0].length).trim();
    const fontSize = headingSizeFor(level);
    const marginTop = blocksCount === 0 ? "0" : "24px";

    return {
      html: `<h${level} style="margin:${marginTop} 0 12px 0;font-size:${fontSize};line-height:1.3;font-weight:700;color:${inlineContext.primaryColor}">${renderInline(headingText, inlineContext)}</h${level}>`,
      nextIndex: index + 1,
    };
  }

  if (HORIZONTAL_RULE_LINE.test(trimmed)) {
    return {
      html: '<hr style="border:0;border-top:1px solid #e4e4e7;margin:24px 0" />',
      nextIndex: index + 1,
    };
  }

  if (trimmed.startsWith(">")) {
    return consumeBlockquote(lines, index, inlineContext);
  }

  const nextLine = lines[index + 1];

  if (
    trimmed.includes("|") &&
    nextLine !== undefined &&
    isTableSeparatorRow(nextLine, splitTableCells(trimmed).length)
  ) {
    return consumeMarkdownTable(lines, index, trimmed, inlineContext);
  }

  if (UNORDERED_LIST_PREFIX.test(trimmed)) {
    return consumeMarkdownList(
      lines,
      index,
      UNORDERED_LIST_PREFIX,
      "ul",
      inlineContext
    );
  }

  if (ORDERED_LIST_PREFIX.test(trimmed)) {
    return consumeMarkdownList(
      lines,
      index,
      ORDERED_LIST_PREFIX,
      "ol",
      inlineContext
    );
  }

  return consumeParagraph(lines, index, trimmed, inlineContext);
};

/**
 * Converts a CommonMark-subset Markdown string into sanitized, inline-styled
 * email body HTML (without an outer `<html>` wrapper). Raw HTML is escaped by
 * default; URL protocols are strictly allowlisted; Mailquilt Liquid tags
 * (`{{ ... }}` / `{% ... %}`) are preserved verbatim.
 */
export const renderMarkdownBodyHtml = (
  markdown: string,
  brandKit?: BrandKit | null,
  options?: {
    readonly publicPagesOrigin?: string | null | undefined;
  }
) => {
  const styles = resolveBrandKitStyles(brandKit);

  const inlineContext: InlineStyleContext = {
    accentColor: styles.accentColor,
    primaryColor: styles.primaryColor,
    publicPagesOrigin: options?.publicPagesOrigin,
    textColor: styles.textColor,
  };

  const lines = markdown
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .split("\n");

  const blocks: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const trimmed = (lines[index] ?? "").trim();

    if (trimmed === "") {
      index += 1;
      continue;
    }

    const next = parseNextMarkdownBlock(
      lines,
      index,
      trimmed,
      blocks.length,
      inlineContext
    );

    blocks.push(next.html);
    index = next.nextIndex;
  }

  return blocks.join("\n");
};

/**
 * Renders Markdown into a full, responsive, XSS-safe email HTML document
 * styled with the Organization's Brand Kit (logo, colors, font stack, social
 * links, and optional brand footer line).
 */
export const renderMarkdownEmailHtml = (
  markdown: string,
  options?: {
    readonly brandKit?: BrandKit | null | undefined;
    readonly organizationName?: string | null | undefined;
    readonly publicPagesOrigin?: string | null | undefined;
  }
) => {
  const styles = resolveBrandKitStyles(options?.brandKit);

  const bodyHtml = renderMarkdownBodyHtml(markdown, options?.brandKit, {
    publicPagesOrigin: options?.publicPagesOrigin,
  });

  const safeOrgName = escapeHtml(options?.organizationName?.trim() || "Brand");

  const resolvedLogoUrl =
    styles.logoUrl === null
      ? null
      : absolutizePublicAssetUrl(styles.logoUrl, options?.publicPagesOrigin);

  const headerSection =
    resolvedLogoUrl === null
      ? ""
      : `<tr><td style="padding:24px 32px 12px 32px;border-bottom:1px solid #f4f4f5"><img src="${escapeHtml(resolvedLogoUrl)}" alt="${safeOrgName}" style="max-height:40px;max-width:180px;width:auto;height:auto;display:block;border:0" /></td></tr>`;

  const socialHtml =
    styles.socialLinks.length === 0
      ? ""
      : `<p style="margin:0 0 8px 0;font-size:13px;line-height:1.5">${styles.socialLinks
          .map(
            (link) =>
              `<a href="${escapeHtml(link.url)}" style="color:${styles.accentColor};text-decoration:none;margin-right:14px">${escapeHtml(link.label)}</a>`
          )
          .join("")}</p>`;

  const addressHtml =
    styles.footerAddress === null
      ? ""
      : `<p style="margin:0;font-size:12px;line-height:1.5;color:#71717a">${escapeHtml(styles.footerAddress)}</p>`;

  const brandFooterSection =
    socialHtml === "" && addressHtml === ""
      ? ""
      : `<tr><td style="padding:16px 32px 24px 32px;border-top:1px solid #f4f4f5">${socialHtml}${addressHtml}</td></tr>`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
</head>
<body style="margin:0;padding:0;background-color:${escapeHtml(styles.backgroundColor)};font-family:${escapeHtml(styles.fontStack)};font-size:15px;line-height:1.6;color:${escapeHtml(styles.textColor)}">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:${escapeHtml(styles.backgroundColor)};padding:24px 12px">
<tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:8px;overflow:hidden">
${headerSection}<tr><td style="padding:28px 32px">${bodyHtml}</td></tr>${brandFooterSection}
</table>
</td></tr>
</table>
</body>
</html>`;
};
