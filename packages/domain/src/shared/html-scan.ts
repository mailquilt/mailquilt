const HTML_ESCAPES = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#39;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

const HTML_SPECIAL = /["&'<>]/gu;

const UNQUOTED_ATTR_ESCAPES = new Map([
  ...HTML_ESCAPES,
  ["\t", "&#9;"],
  ["\n", "&#10;"],
  ["\f", "&#12;"],
  ["\r", "&#13;"],
  [" ", "&#32;"],
  ["=", "&#61;"],
  ["`", "&#96;"],
]);

const UNQUOTED_ATTR_SPECIAL = /["&'<>\t\n\f\r =`]/gu;

/** Escapes HTML special characters for safe use in HTML text and quoted attributes. */
export const escapeHtml = (text: string) =>
  text.replaceAll(
    HTML_SPECIAL,
    (character) => HTML_ESCAPES.get(character) ?? character
  );

/**
 * Escapes HTML special characters plus ASCII whitespace, `=`, and backticks so
 * a value placed inside an unquoted HTML attribute cannot break out into new
 * attributes.
 */
export const escapeHtmlUnquotedAttr = (text: string) =>
  text.replaceAll(
    UNQUOTED_ATTR_SPECIAL,
    (character) => UNQUOTED_ATTR_ESCAPES.get(character) ?? character
  );

/** Returns whether `char` is an HTML5 ASCII whitespace character. */
export const isHtmlWhitespace = (char: string) =>
  char === " " ||
  char === "\t" ||
  char === "\n" ||
  char === "\r" ||
  char === "\f";

const isAsciiLetterCode = (code: number) =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

const isAsciiDigitCode = (code: number) => code >= 0x30 && code <= 0x39;

const isAsciiHexDigitCode = (code: number) =>
  isAsciiDigitCode(code) ||
  (code >= 0x41 && code <= 0x46) ||
  (code >= 0x61 && code <= 0x66);

const hexDigitValue = (code: number) => {
  if (isAsciiDigitCode(code)) {
    return code - 0x30;
  }

  if (code >= 0x41 && code <= 0x46) {
    return code - 0x41 + 10;
  }

  return code - 0x61 + 10;
};

const isAsciiAlnumCode = (code: number) =>
  isAsciiLetterCode(code) || isAsciiDigitCode(code);

const decodeNumericCodePoint = (codePoint: number) => {
  if (
    codePoint <= 0 ||
    codePoint > 0x10_ff_ff ||
    (codePoint >= 0xd8_00 && codePoint <= 0xdf_ff)
  ) {
    return "\uFFFD";
  }

  return String.fromCodePoint(codePoint);
};

const NAMED_CHAR_REFS_EXACT_SEMI = new Map([
  ["num", "#"],
  ["quest", "?"],
  ["sol", "/"],
]);

const NAMED_CHAR_REFS_CASE_INSENSITIVE = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["colon", ":"],
  ["gt", ">"],
  ["lt", "<"],
  ["nbsp", "\u00A0"],
  ["newline", "\n"],
  ["quot", '"'],
  ["tab", "\t"],
]);

const NAMED_CHAR_REFS_NO_SEMI = new Map([
  ["amp", "&"],
  ["colon", ":"],
  ["gt", ">"],
  ["lt", "<"],
  ["nbsp", "\u00A0"],
  ["newline", "\n"],
  ["quot", '"'],
  ["tab", "\t"],
]);

const MAX_NAMED_CHAR_REF_LENGTH = 16;
const MAX_ATTR_ENTITY_BUFFER_LENGTH = 24;

const decodeNumericCharRef = (input: string, start: number) => {
  const afterHash = start + 2;
  const indicator = input[afterHash];
  const isHex = indicator === "x" || indicator === "X";
  let pos = isHex ? afterHash + 1 : afterHash;
  const digitStart = pos;
  let codePoint = 0;

  while (pos < input.length) {
    const code = input.codePointAt(pos) ?? 0;

    if (isHex) {
      if (!isAsciiHexDigitCode(code)) {
        break;
      }

      codePoint = Math.min(0x11_00_00, codePoint * 16 + hexDigitValue(code));
    } else {
      if (!isAsciiDigitCode(code)) {
        break;
      }

      codePoint = Math.min(0x11_00_00, codePoint * 10 + (code - 0x30));
    }

    pos += 1;
  }

  if (pos === digitStart) {
    return null;
  }

  if (input[pos] === ";") {
    pos += 1;
  }

  return { decoded: decodeNumericCodePoint(codePoint), end: pos };
};

const decodeNamedCharRef = (input: string, start: number) => {
  let pos = start + 1;
  const limit = Math.min(input.length, pos + MAX_NAMED_CHAR_REF_LENGTH);

  while (pos < limit && isAsciiLetterCode(input.codePointAt(pos) ?? 0)) {
    pos += 1;
  }

  if (pos === start + 1) {
    return null;
  }

  const name = input.slice(start + 1, pos);

  if (input[pos] === ";") {
    const exact = NAMED_CHAR_REFS_EXACT_SEMI.get(name);

    if (exact !== undefined) {
      return { decoded: exact, end: pos + 1 };
    }

    const mapped = NAMED_CHAR_REFS_CASE_INSENSITIVE.get(name.toLowerCase());

    return mapped === undefined ? null : { decoded: mapped, end: pos + 1 };
  }

  const nextCode = input.codePointAt(pos) ?? 0;

  if (nextCode === 0x3d || isAsciiAlnumCode(nextCode)) {
    return null;
  }

  const mapped = NAMED_CHAR_REFS_NO_SEMI.get(name.toLowerCase());

  return mapped === undefined ? null : { decoded: mapped, end: pos };
};

/**
 * Decodes HTML5 numeric and common named character references in a single pass
 * for HTML attribute URL-scheme verification.
 */
export const decodeHtmlCharRefs = (input: string) => {
  if (!input.includes("&")) {
    return input;
  }

  const parts: string[] = [];
  let i = 0;

  while (i < input.length) {
    const amp = input.indexOf("&", i);

    if (amp === -1) {
      parts.push(input.slice(i));
      break;
    }

    if (amp > i) {
      parts.push(input.slice(i, amp));
    }

    const decoded =
      input[amp + 1] === "#"
        ? decodeNumericCharRef(input, amp)
        : decodeNamedCharRef(input, amp);

    if (decoded === null) {
      parts.push("&");
      i = amp + 1;
      continue;
    }

    parts.push(decoded.decoded);
    i = decoded.end;
  }

  return parts.join("");
};

const isAsciiLetterChar = (char: string) => {
  if (char.length === 0) {
    return false;
  }

  return isAsciiLetterCode(char.codePointAt(0) ?? 0);
};

const RAW_TEXT_ELEMENTS = new Set([
  "iframe",
  "noembed",
  "noframes",
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
]);

const MAX_RAW_TEXT_TAG_LENGTH = 8;

const MAX_ATTR_NAME_LENGTH = 16;

const MAX_ATTR_VALUE_PREFIX_LENGTH = 32;

const toRawTextTag = (name: string) =>
  RAW_TEXT_ELEMENTS.has(name) ? name : null;

type HtmlScanMode =
  | "outside"
  | "lt"
  | "end-tag-open"
  | "end-tag-name"
  | "bang"
  | "bogus-comment"
  | "comment-open-dash"
  | "comment-start"
  | "comment-start-dash"
  | "comment"
  | "comment-end-dash"
  | "comment-end"
  | "comment-end-bang"
  | "tag-open"
  | "tag-space"
  | "attr-name"
  | "after-attr-name"
  | "before-attr-value"
  | "dq-attr"
  | "sq-attr"
  | "unquoted-attr"
  | "rawtext"
  | "rawtext-lt"
  | "rawtext-end-tag-open"
  | "rawtext-end-tag-name";

/** Incremental HTML5 tokenizer state tracked across template fragments. */
export interface HtmlScanState {
  readonly attrEntityBuffer: string;
  readonly attrName: string;
  readonly attrValuePrefix: string;
  readonly mode: HtmlScanMode;
  readonly rawTag: string | null;
  readonly tagName: string;
}

/** Starting HTML5 tokenizer state outside any tag, comment, or raw-text element. */
export const INITIAL_HTML_SCAN_STATE: HtmlScanState = {
  attrEntityBuffer: "",
  attrName: "",
  attrValuePrefix: "",
  mode: "outside",
  rawTag: null,
  tagName: "",
};

interface MutableHtmlScanState {
  attrEntityBuffer: string;
  attrName: string;
  attrValuePrefix: string;
  mode: HtmlScanMode;
  rawTag: string | null;
  tagName: string;
}

const resetAttrTracking = (state: MutableHtmlScanState) => {
  state.attrName = "";
  state.attrValuePrefix = "";
  state.attrEntityBuffer = "";
};

const commitDecodedAttrPrefixChar = (
  state: MutableHtmlScanState,
  char: string
) => {
  const code = char.codePointAt(0) ?? 0;

  if (state.attrValuePrefix.length === 0 && code <= 0x20) {
    return;
  }

  if (code === 0x09 || code === 0x0a || code === 0x0d) {
    return;
  }

  if (state.attrValuePrefix.length < MAX_ATTR_VALUE_PREFIX_LENGTH) {
    state.attrValuePrefix += char;
  }
};

const commitDecodedAttrPrefixText = (
  state: MutableHtmlScanState,
  text: string
) => {
  for (const ch of text) {
    commitDecodedAttrPrefixChar(state, ch);
  }
};

const flushAttrEntityBuffer = (
  state: MutableHtmlScanState,
  decodeBuffer: boolean
) => {
  const raw = state.attrEntityBuffer;

  state.attrEntityBuffer = "";

  if (raw.length === 0) {
    return;
  }

  commitDecodedAttrPrefixText(
    state,
    decodeBuffer ? decodeHtmlCharRefs(raw) : raw
  );
};

const appendRawAttrChar = (state: MutableHtmlScanState, char: string) => {
  if (char === "&") {
    state.attrEntityBuffer = "&";

    return;
  }

  commitDecodedAttrPrefixChar(state, char);
};

const stepNumericAttrEntity = (
  state: MutableHtmlScanState,
  buf: string,
  char: string,
  isHex: boolean
) => {
  const code = char.codePointAt(0) ?? 0;

  const isDigitMatch = isHex
    ? isAsciiHexDigitCode(code)
    : isAsciiDigitCode(code);

  if (isDigitMatch) {
    const zeroIndex = isHex ? 3 : 2;

    if (
      buf.length === zeroIndex + 1 &&
      buf[zeroIndex] === "0" &&
      char === "0"
    ) {
      return;
    }

    if (buf.length < MAX_ATTR_ENTITY_BUFFER_LENGTH) {
      state.attrEntityBuffer += char;
    }

    return;
  }

  if (char === ";") {
    state.attrEntityBuffer += ";";
    flushAttrEntityBuffer(state, true);

    return;
  }

  flushAttrEntityBuffer(state, true);
  appendRawAttrChar(state, char);
};

const appendAttrValueChar = (state: MutableHtmlScanState, char: string) => {
  const buf = state.attrEntityBuffer;

  if (buf.length === 0) {
    appendRawAttrChar(state, char);

    return;
  }

  const code = char.codePointAt(0) ?? 0;

  if (buf === "&") {
    if (char === "#" || isAsciiLetterCode(code)) {
      state.attrEntityBuffer += char;

      return;
    }

    flushAttrEntityBuffer(state, false);
    appendRawAttrChar(state, char);

    return;
  }

  if (buf === "&#") {
    if (char === "x" || char === "X" || isAsciiDigitCode(code)) {
      state.attrEntityBuffer += char;

      return;
    }

    flushAttrEntityBuffer(state, false);
    appendRawAttrChar(state, char);

    return;
  }

  if (buf.startsWith("&#x") || buf.startsWith("&#X")) {
    stepNumericAttrEntity(state, buf, char, true);

    return;
  }

  if (buf.startsWith("&#")) {
    stepNumericAttrEntity(state, buf, char, false);

    return;
  }

  if (isAsciiLetterCode(code)) {
    if (buf.length < MAX_ATTR_ENTITY_BUFFER_LENGTH) {
      state.attrEntityBuffer += char;

      return;
    }

    flushAttrEntityBuffer(state, false);
    commitDecodedAttrPrefixChar(state, char);

    return;
  }

  if (char === ";") {
    state.attrEntityBuffer += ";";
    flushAttrEntityBuffer(state, true);

    return;
  }

  const blockedNoSemi = char === "=" || isAsciiDigitCode(code);

  flushAttrEntityBuffer(state, !blockedNoSemi);
  appendRawAttrChar(state, char);
};

const finishTag = (state: MutableHtmlScanState) => {
  state.mode = state.rawTag === null ? "outside" : "rawtext";
  state.tagName = "";
  resetAttrTracking(state);
};

const stepOutside = (state: MutableHtmlScanState, char: string) => {
  if (char === "<") {
    state.mode = "lt";
  }
};

const stepLt = (state: MutableHtmlScanState, char: string) => {
  if (char === "!") {
    state.mode = "bang";

    return;
  }

  if (char === "/") {
    state.mode = "end-tag-open";

    return;
  }

  if (char === "?") {
    state.mode = "bogus-comment";

    return;
  }

  if (char === "<") {
    state.mode = "lt";

    return;
  }

  if (isAsciiLetterChar(char)) {
    state.mode = "tag-open";
    state.rawTag = null;
    state.tagName = char.toLowerCase();

    return;
  }

  state.mode = "outside";
};

const stepEndTagOpen = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    state.mode = "outside";

    return;
  }

  if (isAsciiLetterChar(char)) {
    state.mode = "end-tag-name";
    state.rawTag = null;
    state.tagName = "";

    return;
  }

  state.mode = "bogus-comment";
};

const stepEndTagName = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    state.mode = "outside";

    return;
  }

  if (isHtmlWhitespace(char) || char === "/") {
    state.mode = "tag-space";
  }
};

const stepBang = (state: MutableHtmlScanState, char: string) => {
  if (char === "-") {
    state.mode = "comment-open-dash";

    return;
  }

  state.mode = char === ">" ? "outside" : "bogus-comment";
};

const stepBogusComment = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    state.mode = "outside";
  }
};

const stepCommentOpenDash = (state: MutableHtmlScanState, char: string) => {
  if (char === "-") {
    state.mode = "comment-start";

    return;
  }

  state.mode = char === ">" ? "outside" : "bogus-comment";
};

const stepCommentStart = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    state.mode = "outside";

    return;
  }

  state.mode = char === "-" ? "comment-start-dash" : "comment";
};

const stepCommentStartDash = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    state.mode = "outside";

    return;
  }

  state.mode = char === "-" ? "comment-end" : "comment";
};

const stepComment = (state: MutableHtmlScanState, char: string) => {
  if (char === "-") {
    state.mode = "comment-end-dash";
  }
};

const stepCommentEndDash = (state: MutableHtmlScanState, char: string) => {
  state.mode = char === "-" ? "comment-end" : "comment";
};

const stepCommentEnd = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    state.mode = "outside";

    return;
  }

  if (char === "!") {
    state.mode = "comment-end-bang";

    return;
  }

  if (char !== "-") {
    state.mode = "comment";
  }
};

const stepCommentEndBang = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    state.mode = "outside";

    return;
  }

  state.mode = char === "-" ? "comment-end-dash" : "comment";
};

const stepTagOpen = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    state.rawTag = toRawTextTag(state.tagName);
    finishTag(state);

    return;
  }

  if (isHtmlWhitespace(char) || char === "/") {
    state.rawTag = toRawTextTag(state.tagName);
    state.tagName = "";
    resetAttrTracking(state);
    state.mode = "tag-space";

    return;
  }

  if (state.tagName.length <= MAX_RAW_TEXT_TAG_LENGTH) {
    state.tagName += char.toLowerCase();
  }
};

const stepTagSpace = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    finishTag(state);

    return;
  }

  if (!isHtmlWhitespace(char) && char !== "/") {
    state.mode = "attr-name";
    state.attrName = char.toLowerCase();
    state.attrValuePrefix = "";
    state.attrEntityBuffer = "";
  }
};

const stepAttrName = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    finishTag(state);

    return;
  }

  if (char === "=") {
    state.mode = "before-attr-value";
    state.attrValuePrefix = "";
    state.attrEntityBuffer = "";

    return;
  }

  if (char === "/") {
    state.mode = "tag-space";
    resetAttrTracking(state);

    return;
  }

  if (isHtmlWhitespace(char)) {
    state.mode = "after-attr-name";

    return;
  }

  if (state.attrName.length <= MAX_ATTR_NAME_LENGTH) {
    state.attrName += char.toLowerCase();
  }
};

const stepAfterAttrName = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    finishTag(state);

    return;
  }

  if (char === "=") {
    state.mode = "before-attr-value";
    state.attrValuePrefix = "";
    state.attrEntityBuffer = "";

    return;
  }

  if (char === "/") {
    state.mode = "tag-space";
    resetAttrTracking(state);

    return;
  }

  if (!isHtmlWhitespace(char)) {
    state.mode = "attr-name";
    state.attrName = char.toLowerCase();
    state.attrValuePrefix = "";
    state.attrEntityBuffer = "";
  }
};

const stepBeforeAttrValue = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    finishTag(state);

    return;
  }

  if (isHtmlWhitespace(char)) {
    return;
  }

  if (char === '"') {
    state.mode = "dq-attr";
    state.attrValuePrefix = "";
    state.attrEntityBuffer = "";

    return;
  }

  if (char === "'") {
    state.mode = "sq-attr";
    state.attrValuePrefix = "";
    state.attrEntityBuffer = "";

    return;
  }

  state.mode = "unquoted-attr";
  state.attrValuePrefix = "";
  state.attrEntityBuffer = "";
  appendAttrValueChar(state, char);
};

const stepUnquotedAttr = (state: MutableHtmlScanState, char: string) => {
  if (char === ">") {
    finishTag(state);

    return;
  }

  if (isHtmlWhitespace(char)) {
    state.mode = "tag-space";
    resetAttrTracking(state);

    return;
  }

  appendAttrValueChar(state, char);
};

const stepDqAttr = (state: MutableHtmlScanState, char: string) => {
  if (char === '"') {
    state.mode = "tag-space";
    resetAttrTracking(state);

    return;
  }

  appendAttrValueChar(state, char);
};

const stepSqAttr = (state: MutableHtmlScanState, char: string) => {
  if (char === "'") {
    state.mode = "tag-space";
    resetAttrTracking(state);

    return;
  }

  appendAttrValueChar(state, char);
};

const stepRawText = (state: MutableHtmlScanState, char: string) => {
  if (char === "<") {
    state.mode = "rawtext-lt";
  }
};

const stepRawTextLt = (state: MutableHtmlScanState, char: string) => {
  if (char === "/") {
    state.mode = "rawtext-end-tag-open";
    state.tagName = "";

    return;
  }

  if (char !== "<") {
    state.mode = "rawtext";
  }
};

const stepRawTextEndTagOpen = (state: MutableHtmlScanState, char: string) => {
  if (isAsciiLetterChar(char)) {
    state.mode = "rawtext-end-tag-name";
    state.tagName = char.toLowerCase();

    return;
  }

  state.mode = char === "<" ? "rawtext-lt" : "rawtext";
};

const stepRawTextEndTagName = (state: MutableHtmlScanState, char: string) => {
  if (isAsciiLetterChar(char)) {
    if (state.tagName.length <= MAX_RAW_TEXT_TAG_LENGTH) {
      state.tagName += char.toLowerCase();
    }

    return;
  }

  if (state.tagName === state.rawTag) {
    if (char === ">") {
      state.mode = "outside";
      state.rawTag = null;
      state.tagName = "";

      return;
    }

    if (isHtmlWhitespace(char) || char === "/") {
      state.mode = "tag-space";
      state.rawTag = null;
      state.tagName = "";

      return;
    }
  }

  state.tagName = "";
  state.mode = char === "<" ? "rawtext-lt" : "rawtext";
};

const HTML_STEPPERS: Readonly<
  Record<HtmlScanMode, (state: MutableHtmlScanState, char: string) => void>
> = {
  "after-attr-name": stepAfterAttrName,
  "attr-name": stepAttrName,
  bang: stepBang,
  "before-attr-value": stepBeforeAttrValue,
  "bogus-comment": stepBogusComment,
  comment: stepComment,
  "comment-end": stepCommentEnd,
  "comment-end-bang": stepCommentEndBang,
  "comment-end-dash": stepCommentEndDash,
  "comment-open-dash": stepCommentOpenDash,
  "comment-start": stepCommentStart,
  "comment-start-dash": stepCommentStartDash,
  "dq-attr": stepDqAttr,
  "end-tag-name": stepEndTagName,
  "end-tag-open": stepEndTagOpen,
  lt: stepLt,
  outside: stepOutside,
  rawtext: stepRawText,
  "rawtext-end-tag-name": stepRawTextEndTagName,
  "rawtext-end-tag-open": stepRawTextEndTagOpen,
  "rawtext-lt": stepRawTextLt,
  "sq-attr": stepSqAttr,
  "tag-open": stepTagOpen,
  "tag-space": stepTagSpace,
  "unquoted-attr": stepUnquotedAttr,
};

const stepHtmlChar = (state: MutableHtmlScanState, char: string) => {
  HTML_STEPPERS[state.mode](state, char);
};

/** Advances an HTML5 scan state across `input.slice(from, to)`. */
export const advanceHtmlState = (
  state: HtmlScanState,
  input: string,
  from: number,
  to: number
) => {
  const current: MutableHtmlScanState = {
    attrEntityBuffer: state.attrEntityBuffer,
    attrName: state.attrName,
    attrValuePrefix: state.attrValuePrefix,
    mode: state.mode,
    rawTag: state.rawTag,
    tagName: state.tagName,
  };

  for (let i = from; i < to; i += 1) {
    stepHtmlChar(current, input[i] ?? "");
  }

  return current satisfies HtmlScanState;
};

interface HtmlAttribute {
  readonly name: string;
  readonly start: number;
  readonly end: number;
  readonly value: string | null;
}

interface HtmlOpenTag {
  readonly name: string;
  readonly start: number;
  readonly end: number;
  readonly attributes: readonly HtmlAttribute[];
}

/** Advances past an HTML5 comment body starting right after `<!--`. */
export const skipHtmlComment = (html: string, afterOpen: number) => {
  const state: MutableHtmlScanState = {
    attrEntityBuffer: "",
    attrName: "",
    attrValuePrefix: "",
    mode: "comment-start",
    rawTag: null,
    tagName: "",
  };

  let pos = afterOpen;

  while (pos < html.length && state.mode !== "outside") {
    stepHtmlChar(state, html[pos] ?? "");
    pos += 1;
  }

  return pos;
};

const skipBogusComment = (html: string, start: number) => {
  const close = html.indexOf(">", start);

  return close === -1 ? html.length : close + 1;
};

const scanTagNameEnd = (html: string, start: number, limit = html.length) => {
  let pos = start;

  while (pos < limit) {
    const ch = html[pos] ?? "";

    if (isHtmlWhitespace(ch) || ch === "/" || ch === ">") {
      break;
    }

    pos += 1;
  }

  return pos;
};

const skipWhitespace = (html: string, start: number, limit = html.length) => {
  let pos = start;

  while (pos < limit && isHtmlWhitespace(html[pos] ?? "")) {
    pos += 1;
  }

  return pos;
};

const skipTagSpace = (html: string, start: number, limit = html.length) => {
  let pos = start;

  while (pos < limit) {
    const ch = html[pos] ?? "";

    if (!isHtmlWhitespace(ch) && ch !== "/") {
      break;
    }

    pos += 1;
  }

  return pos;
};

const scanAttrNameEnd = (html: string, start: number, limit = html.length) => {
  let pos = start + 1;

  while (pos < limit) {
    const ch = html[pos] ?? "";

    if (isHtmlWhitespace(ch) || ch === "=" || ch === "/" || ch === ">") {
      break;
    }

    pos += 1;
  }

  return pos;
};

const scanAttrValue = (html: string, start: number, limit = html.length) => {
  const first = html[start] ?? "";

  if (first === '"' || first === "'") {
    const closeQuote = html.indexOf(first, start + 1);

    if (closeQuote === -1 || closeQuote >= limit) {
      return null;
    }

    return {
      end: closeQuote + 1,
      value: html.slice(start + 1, closeQuote),
    };
  }

  let pos = start;

  while (pos < limit) {
    const ch = html[pos] ?? "";

    if (isHtmlWhitespace(ch) || ch === ">") {
      break;
    }

    pos += 1;
  }

  return {
    end: pos,
    value: html.slice(start, pos),
  };
};

const scanTagAttributes = (
  html: string,
  start: number,
  collect: boolean,
  limit = html.length
) => {
  const attributes: HtmlAttribute[] = [];
  let pos = start;

  while (pos < limit) {
    pos = skipTagSpace(html, pos, limit);

    if (pos >= limit) {
      return null;
    }

    if (html[pos] === ">") {
      return { attributes, end: pos + 1 };
    }

    const nameStart = pos;
    const nameEnd = scanAttrNameEnd(html, nameStart, limit);
    const afterName = skipWhitespace(html, nameEnd, limit);

    if (afterName >= limit) {
      return null;
    }

    if (html[afterName] !== "=") {
      if (collect) {
        attributes.push({
          end: nameEnd,
          name: html.slice(nameStart, nameEnd).toLowerCase(),
          start: nameStart,
          value: null,
        });
      }

      pos = afterName;
      continue;
    }

    const valueStart = skipWhitespace(html, afterName + 1, limit);

    if (valueStart >= limit) {
      return null;
    }

    if (html[valueStart] === ">") {
      if (collect) {
        attributes.push({
          end: valueStart,
          name: html.slice(nameStart, nameEnd).toLowerCase(),
          start: nameStart,
          value: "",
        });
      }

      return { attributes, end: valueStart + 1 };
    }

    const scannedValue = scanAttrValue(html, valueStart, limit);

    if (scannedValue === null) {
      return null;
    }

    if (collect) {
      attributes.push({
        end: scannedValue.end,
        name: html.slice(nameStart, nameEnd).toLowerCase(),
        start: nameStart,
        value: scannedValue.value,
      });
    }

    pos = scannedValue.end;
  }

  return null;
};

interface HtmlTagVisitor {
  readonly collectOpenAttributes?: (name: string) => boolean;
  readonly onOpenTag?: (tag: HtmlOpenTag) => void;
  readonly onCloseTag?: (name: string, start: number, end: number) => void;
}

const scanCloseTag = (html: string, pos: number, visitor: HtmlTagVisitor) => {
  if (pos + 2 >= html.length) {
    return html.length;
  }

  const afterSlash = html[pos + 2] ?? "";

  if (afterSlash === ">") {
    return pos + 3;
  }

  if (!isAsciiLetterChar(afterSlash)) {
    return skipBogusComment(html, pos + 2);
  }

  const nameEnd = scanTagNameEnd(html, pos + 2);
  const scanned = scanTagAttributes(html, nameEnd, false);

  if (scanned === null) {
    return html.length;
  }

  visitor.onCloseTag?.(
    html.slice(pos + 2, nameEnd).toLowerCase(),
    pos,
    scanned.end
  );

  return scanned.end;
};

const skipRawTextElement = (
  html: string,
  start: number,
  tagName: string,
  visitor: HtmlTagVisitor
) => {
  let cursor = start;

  while (cursor < html.length) {
    const closeStart = html.indexOf("</", cursor);

    if (closeStart === -1) {
      return html.length;
    }

    const nameStart = closeStart + 2;
    const nameEnd = nameStart + tagName.length;

    if (nameEnd >= html.length) {
      return html.length;
    }

    const afterName = html[nameEnd] ?? "";

    if (
      (afterName === ">" || afterName === "/" || isHtmlWhitespace(afterName)) &&
      html.slice(nameStart, nameEnd).toLowerCase() === tagName
    ) {
      const scanned = scanTagAttributes(html, nameEnd, false);

      if (scanned === null) {
        return html.length;
      }

      visitor.onCloseTag?.(tagName, closeStart, scanned.end);

      return scanned.end;
    }

    cursor = nameStart;
  }

  return html.length;
};

const scanOpenTag = (html: string, pos: number, visitor: HtmlTagVisitor) => {
  const nameEnd = scanTagNameEnd(html, pos + 1);
  const name = html.slice(pos + 1, nameEnd).toLowerCase();
  const collect = visitor.collectOpenAttributes?.(name) ?? false;
  const scanned = scanTagAttributes(html, nameEnd, collect);

  if (scanned === null) {
    return html.length;
  }

  visitor.onOpenTag?.({
    attributes: scanned.attributes,
    end: scanned.end,
    name,
    start: pos,
  });

  if (RAW_TEXT_ELEMENTS.has(name)) {
    return skipRawTextElement(html, scanned.end, name, visitor);
  }

  return scanned.end;
};

const visitHtmlTags = (html: string, visitor: HtmlTagVisitor) => {
  let cursor = 0;

  while (cursor < html.length) {
    const pos = html.indexOf("<", cursor);

    if (pos === -1 || pos + 1 >= html.length) {
      break;
    }

    const next = html[pos + 1] ?? "";

    if (next === "!") {
      cursor = html.startsWith("<!--", pos)
        ? skipHtmlComment(html, pos + 4)
        : skipBogusComment(html, pos + 2);
      continue;
    }

    if (next === "?") {
      cursor = skipBogusComment(html, pos + 2);
      continue;
    }

    if (next === "/") {
      cursor = scanCloseTag(html, pos, visitor);
      continue;
    }

    if (isAsciiLetterChar(next)) {
      cursor = scanOpenTag(html, pos, visitor);
      continue;
    }

    cursor = pos + 1;
  }
};

/**
 * Finds the end index immediately after the matching closing tag for an HTML5
 * RAWTEXT, RCDATA, or SCRIPT element starting at `contentStart`, ignoring
 * comment markers inside the element content. Returns `html.length` when no
 * matching closing tag is found.
 */
export const findRawTextElementEnd = (
  html: string,
  contentStart: number,
  tagName: string
) => skipRawTextElement(html, contentStart, tagName.toLowerCase(), {});

/**
 * Parses a single HTML5 opening tag starting at `start` directly from `html`
 * without truncating the input string. Returns `null` when `start` does not
 * begin an opening tag or when the tag is unclosed before EOF.
 */
export const scanHtmlOpenTagAt = (
  html: string,
  start: number,
  limit = html.length,
  collect = true
) => {
  const endLimit = Math.min(limit, html.length);

  if (
    start < 0 ||
    start + 1 >= endLimit ||
    html[start] !== "<" ||
    !isAsciiLetterChar(html[start + 1] ?? "")
  ) {
    return null;
  }

  const nameEnd = scanTagNameEnd(html, start + 1, endLimit);
  const name = html.slice(start + 1, nameEnd).toLowerCase();
  const scanned = scanTagAttributes(html, nameEnd, collect, endLimit);

  if (scanned === null) {
    return null;
  }

  return {
    attributes: scanned.attributes,
    end: scanned.end,
    name,
    start,
  } satisfies HtmlOpenTag;
};

/**
 * Scans HTML5 opening tags outside comments, other tags' quoted attributes,
 * and RAWTEXT/RCDATA/SCRIPT elements. When `tagName` is given
 * (case-insensitive), returns only matching tags.
 */
export const scanHtmlOpenTags = (html: string, tagName?: string) => {
  const filter = tagName?.toLowerCase();
  const tags: HtmlOpenTag[] = [];

  visitHtmlTags(html, {
    collectOpenAttributes: (name) => filter === undefined || name === filter,
    onOpenTag: (tag) => {
      if (filter === undefined || tag.name === filter) {
        tags.push(tag);
      }
    },
  });

  return tags satisfies readonly HtmlOpenTag[];
};

/**
 * Returns the end index of the first `<body ...>` opening tag outside HTML5
 * comments, tag attribute values, and RAWTEXT/RCDATA/SCRIPT elements, or
 * `undefined` when none exists.
 */
export const findFirstOpeningBodyEndIndex = (html: string) => {
  let firstEnd: number | undefined;

  visitHtmlTags(html, {
    onOpenTag: (tag) => {
      if (firstEnd === undefined && tag.name === "body") {
        firstEnd = tag.end;
      }
    },
  });

  return firstEnd;
};

/**
 * Returns the start index of the last `</body>` closing tag outside HTML5
 * comments, tag attribute values, and RAWTEXT/RCDATA/SCRIPT elements, or
 * `undefined` when none exists.
 */
export const findLastClosingBodyIndex = (html: string) => {
  let lastIndex: number | undefined;

  visitHtmlTags(html, {
    onCloseTag: (name, start) => {
      if (name === "body") {
        lastIndex = start;
      }
    },
  });

  return lastIndex;
};
