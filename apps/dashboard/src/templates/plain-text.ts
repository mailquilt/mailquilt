const SKIPPED_TEXT_TAGS = new Set(["noscript", "script", "style", "title"]);

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const BLOCK_TEXT_TAGS = new Set([
  "br",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "p",
  "table",
  "td",
  "th",
  "tr",
]);

const NAMED_ENTITIES = new Map<string, string>([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["nbsp", " "],
  ["quot", '"'],
]);

const ENTITY_PATTERN =
  /&(?:#(?<dec>\d+)|#x(?<hex>[0-9a-fA-F]+)|(?<named>[a-zA-Z]+));/gu;

const IMPORTANT_SUFFIX = "!important";

const isWhitespace = (ch: string) =>
  ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";

const isRawTagBoundary = (ch: string | undefined) =>
  ch === ">" || ch === "/" || (ch !== undefined && isWhitespace(ch));

const skipWhitespace = (input: string, start: number) => {
  let cursor = start;

  while (cursor < input.length && isWhitespace(input[cursor] ?? "")) {
    cursor += 1;
  }

  return cursor;
};

const decodeNumericEntity = (raw: string, radix: number, fallback: string) => {
  const code = Number.parseInt(raw, radix);

  if (!Number.isFinite(code) || code < 0 || code > 0x10_ff_ff) {
    return fallback;
  }

  return String.fromCodePoint(code);
};

const decodeHtmlEntities = (value: string) =>
  value.replaceAll(
    ENTITY_PATTERN,
    (match, dec?: string, hex?: string, named?: string) => {
      if (dec !== undefined) {
        return decodeNumericEntity(dec, 10, match);
      }

      if (hex !== undefined) {
        return decodeNumericEntity(hex, 16, match);
      }

      if (named !== undefined) {
        return NAMED_ENTITIES.get(named.toLowerCase()) ?? match;
      }

      return match;
    }
  );

const findTagEnd = (html: string, start: number) => {
  let quote: '"' | "'" | null = null;

  for (let index = start + 1; index < html.length; index += 1) {
    const ch = html[index];

    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return index;
    }
  }

  return -1;
};

const readAttrValue = (input: string, start: number) => {
  const first = input[start];

  if (first === '"' || first === "'") {
    const end = input.indexOf(first, start + 1);

    if (end === -1) {
      return { next: input.length, value: input.slice(start + 1) };
    }

    return { next: end + 1, value: input.slice(start + 1, end) };
  }

  let end = start;

  while (end < input.length && !isWhitespace(input[end] ?? "")) {
    end += 1;
  }

  return { next: end, value: input.slice(start, end) };
};

const styleDeclaresDisplayNone = (rawStyle: string) => {
  const declarations = decodeHtmlEntities(rawStyle).split(";");

  for (const declaration of declarations) {
    const colon = declaration.indexOf(":");

    if (colon === -1) {
      continue;
    }

    const property = declaration.slice(0, colon).trim().toLowerCase();

    if (property !== "display") {
      continue;
    }

    let value = declaration
      .slice(colon + 1)
      .trim()
      .toLowerCase();

    if (value.endsWith(IMPORTANT_SUFFIX)) {
      value = value.slice(0, -IMPORTANT_SUFFIX.length).trim();
    }

    if (value === "none") {
      return true;
    }
  }

  return false;
};

const hasDisplayNone = (attributes: string) => {
  let index = 0;

  while (index < attributes.length) {
    const nameStart = skipWhitespace(attributes, index);

    if (nameStart >= attributes.length) {
      break;
    }

    let nameEnd = nameStart;

    while (nameEnd < attributes.length) {
      const ch = attributes[nameEnd] ?? "";

      if (ch === "=" || ch === "/" || isWhitespace(ch)) {
        break;
      }

      nameEnd += 1;
    }

    if (nameEnd === nameStart) {
      index = nameStart + 1;
      continue;
    }

    const name = attributes.slice(nameStart, nameEnd).toLowerCase();

    if (name === "data-mailquilt-preheader") {
      return true;
    }

    const afterName = skipWhitespace(attributes, nameEnd);

    if (attributes[afterName] !== "=") {
      index = afterName;
      continue;
    }

    const valueStart = skipWhitespace(attributes, afterName + 1);
    const { next, value } = readAttrValue(attributes, valueStart);

    if (name === "style" && styleDeclaresDisplayNone(value)) {
      return true;
    }

    index = next;
  }

  return false;
};

const findClosingRawTagEnd = (html: string, start: number, tagName: string) => {
  let searchFrom = start;

  while (searchFrom < html.length) {
    const candidate = html.indexOf("</", searchFrom);

    if (candidate === -1) {
      return -1;
    }

    const nameStart = candidate + 2;
    const nameEnd = nameStart + tagName.length;

    if (
      nameEnd < html.length &&
      html.slice(nameStart, nameEnd).toLowerCase() === tagName &&
      isRawTagBoundary(html[nameEnd])
    ) {
      const close = html.indexOf(">", nameEnd);

      return close === -1 ? -1 : close + 1;
    }

    searchFrom = nameStart;
  }

  return -1;
};

const readCommentEnd = (html: string, start: number) => {
  if (html.startsWith("<!-->", start)) {
    return start + 4;
  }

  if (html.startsWith("<!--->", start)) {
    return start + 5;
  }

  const standardEnd = html.indexOf("-->", start + 4);
  const bangEnd = html.indexOf("--!>", start + 4);

  if (standardEnd === -1 && bangEnd === -1) {
    return html.length - 1;
  }

  if (standardEnd === -1) {
    return bangEnd + 3;
  }

  if (bangEnd === -1) {
    return standardEnd + 2;
  }

  return standardEnd < bangEnd ? standardEnd + 2 : bangEnd + 3;
};

const readTagInfo = (html: string, start: number) => {
  if (html.startsWith("<!--", start)) {
    return {
      close: readCommentEnd(html, start),
      hidden: false,
      isClosing: false,
      isComment: true,
      isSelfClosing: true,
      name: "",
    };
  }

  const close = findTagEnd(html, start);

  if (close === -1) {
    return null;
  }

  const raw = html.slice(start + 1, close).trim();
  const isClosing = raw.startsWith("/");
  const body = isClosing ? raw.slice(1).trimStart() : raw;
  const nameEnd = body.search(/[\s/>]/u);
  const name = (nameEnd === -1 ? body : body.slice(0, nameEnd)).toLowerCase();
  const rest = nameEnd === -1 ? "" : body.slice(nameEnd);

  const isSelfClosing =
    !isClosing && (raw.endsWith("/") || VOID_TAGS.has(name));

  const trimmedRest =
    !isClosing && raw.endsWith("/") ? rest.slice(0, -1) : rest;

  const hidden = !isClosing && hasDisplayNone(trimmedRest);

  return { close, hidden, isClosing, isComment: false, isSelfClosing, name };
};

interface PlainTextState {
  hiddenDepth: number;
  hiddenTag: string | null;
  readonly parts: string[];
  skippedTag: string | null;
}

const advanceHiddenTag = (
  state: PlainTextState,
  tag: {
    readonly isClosing: boolean;
    readonly isSelfClosing: boolean;
    readonly name: string;
  }
) => {
  if (tag.name !== state.hiddenTag) {
    return;
  }

  if (tag.isClosing) {
    state.hiddenDepth -= 1;

    if (state.hiddenDepth <= 0) {
      state.hiddenTag = null;
      state.hiddenDepth = 0;
    }

    return;
  }

  if (!tag.isSelfClosing) {
    state.hiddenDepth += 1;
  }
};

const applyPlainTextTag = (
  state: PlainTextState,
  tag: NonNullable<ReturnType<typeof readTagInfo>>
) => {
  if (tag.isComment) {
    return;
  }

  if (state.skippedTag !== null) {
    if (tag.isClosing && tag.name === state.skippedTag) {
      state.skippedTag = null;
    }

    return;
  }

  if (state.hiddenTag !== null) {
    advanceHiddenTag(state, tag);

    return;
  }

  if (!tag.isClosing && SKIPPED_TEXT_TAGS.has(tag.name)) {
    if (!tag.isSelfClosing) {
      state.skippedTag = tag.name;
    }

    return;
  }

  if (tag.hidden) {
    if (!tag.isSelfClosing) {
      state.hiddenTag = tag.name;
      state.hiddenDepth = 1;
    }

    return;
  }

  if (BLOCK_TEXT_TAGS.has(tag.name)) {
    state.parts.push("\n");
  }
};

/** Estimates the plain-text body generated from rendered email HTML. */
export const estimatePlainText = (html: string) => {
  if (html.trim() === "") {
    return "";
  }

  const state: PlainTextState = {
    hiddenDepth: 0,
    hiddenTag: null,
    parts: [],
    skippedTag: null,
  };

  let index = 0;

  while (index < html.length) {
    if (state.skippedTag !== null) {
      const closeEnd = findClosingRawTagEnd(html, index, state.skippedTag);

      if (closeEnd === -1) {
        break;
      }

      state.skippedTag = null;
      index = closeEnd;
      continue;
    }

    const tagStart = html.indexOf("<", index);
    const suppressing = state.hiddenTag !== null;

    if (tagStart === -1) {
      if (!suppressing) {
        state.parts.push(html.slice(index));
      }

      break;
    }

    if (!suppressing && tagStart > index) {
      state.parts.push(html.slice(index, tagStart));
    }

    const tag = readTagInfo(html, tagStart);

    if (tag === null) {
      break;
    }

    applyPlainTextTag(state, tag);
    index = tag.close + 1;
  }

  return decodeHtmlEntities(state.parts.join(""))
    .replaceAll(/[ \t\f\r]+/gu, " ")
    .replaceAll(/\n[ \t]+/gu, "\n")
    .replaceAll(" \n", "\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
};
