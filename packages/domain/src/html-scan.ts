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

const isAsciiLetterChar = (char: string) => {
  if (char.length === 0) {
    return false;
  }

  return isAsciiLetterCode(char.codePointAt(0) ?? 0);
};

/** Incremental HTML5 tokenizer state tracked across template fragments. */
export type HtmlScanState =
  | "outside"
  | "lt"
  | "end-tag-open"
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
  | "unquoted-attr";

const stepOutside = (char: string) =>
  (char === "<" ? "lt" : "outside") satisfies HtmlScanState;

const stepLt = (char: string) => {
  if (char === "!") {
    return "bang" satisfies HtmlScanState;
  }

  if (char === "/") {
    return "end-tag-open" satisfies HtmlScanState;
  }

  if (char === "?") {
    return "bogus-comment" satisfies HtmlScanState;
  }

  if (char === "<") {
    return "lt" satisfies HtmlScanState;
  }

  return (
    isAsciiLetterChar(char) ? "tag-open" : "outside"
  ) satisfies HtmlScanState;
};

const stepEndTagOpen = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  return (
    isAsciiLetterChar(char) ? "tag-open" : "bogus-comment"
  ) satisfies HtmlScanState;
};

const stepBang = (char: string) => {
  if (char === "-") {
    return "comment-open-dash" satisfies HtmlScanState;
  }

  return (char === ">" ? "outside" : "bogus-comment") satisfies HtmlScanState;
};

const stepBogusComment = (char: string) =>
  (char === ">" ? "outside" : "bogus-comment") satisfies HtmlScanState;

const stepCommentOpenDash = (char: string) => {
  if (char === "-") {
    return "comment-start" satisfies HtmlScanState;
  }

  return (char === ">" ? "outside" : "bogus-comment") satisfies HtmlScanState;
};

const stepCommentStart = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  return (
    char === "-" ? "comment-start-dash" : "comment"
  ) satisfies HtmlScanState;
};

const stepCommentStartDash = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  return (char === "-" ? "comment-end" : "comment") satisfies HtmlScanState;
};

const stepComment = (char: string) =>
  (char === "-" ? "comment-end-dash" : "comment") satisfies HtmlScanState;

const stepCommentEndDash = (char: string) =>
  (char === "-" ? "comment-end" : "comment") satisfies HtmlScanState;

const stepCommentEnd = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  if (char === "!") {
    return "comment-end-bang" satisfies HtmlScanState;
  }

  return (char === "-" ? "comment-end" : "comment") satisfies HtmlScanState;
};

const stepCommentEndBang = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  return (
    char === "-" ? "comment-end-dash" : "comment"
  ) satisfies HtmlScanState;
};

const stepTagOpen = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  return (
    isHtmlWhitespace(char) || char === "/" ? "tag-space" : "tag-open"
  ) satisfies HtmlScanState;
};

const stepTagSpace = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  return (
    isHtmlWhitespace(char) || char === "/" ? "tag-space" : "attr-name"
  ) satisfies HtmlScanState;
};

const stepAttrName = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  if (char === "=") {
    return "before-attr-value" satisfies HtmlScanState;
  }

  if (char === "/") {
    return "tag-space" satisfies HtmlScanState;
  }

  return (
    isHtmlWhitespace(char) ? "after-attr-name" : "attr-name"
  ) satisfies HtmlScanState;
};

const stepAfterAttrName = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  if (char === "=") {
    return "before-attr-value" satisfies HtmlScanState;
  }

  if (char === "/") {
    return "tag-space" satisfies HtmlScanState;
  }

  return (
    isHtmlWhitespace(char) ? "after-attr-name" : "attr-name"
  ) satisfies HtmlScanState;
};

const stepBeforeAttrValue = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  if (isHtmlWhitespace(char)) {
    return "before-attr-value" satisfies HtmlScanState;
  }

  if (char === '"') {
    return "dq-attr" satisfies HtmlScanState;
  }

  return (char === "'" ? "sq-attr" : "unquoted-attr") satisfies HtmlScanState;
};

const stepUnquotedAttr = (char: string) => {
  if (char === ">") {
    return "outside" satisfies HtmlScanState;
  }

  return (
    isHtmlWhitespace(char) ? "tag-space" : "unquoted-attr"
  ) satisfies HtmlScanState;
};

const stepDqAttr = (char: string) =>
  (char === '"' ? "tag-space" : "dq-attr") satisfies HtmlScanState;

const stepSqAttr = (char: string) =>
  (char === "'" ? "tag-space" : "sq-attr") satisfies HtmlScanState;

const HTML_STEPPERS: Readonly<
  Record<HtmlScanState, (char: string) => HtmlScanState>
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
  "end-tag-open": stepEndTagOpen,
  lt: stepLt,
  outside: stepOutside,
  "sq-attr": stepSqAttr,
  "tag-open": stepTagOpen,
  "tag-space": stepTagSpace,
  "unquoted-attr": stepUnquotedAttr,
};

const stepHtmlChar = (state: HtmlScanState, char: string) =>
  HTML_STEPPERS[state](char);

/** Advances an HTML5 scan state across `input.slice(from, to)`. */
export const advanceHtmlState = (
  state: HtmlScanState,
  input: string,
  from: number,
  to: number
) => {
  let current = state;

  for (let i = from; i < to; i += 1) {
    current = stepHtmlChar(current, input[i] ?? "");
  }

  return current;
};

/** One parsed attribute on an HTML opening tag. */
export interface HtmlAttribute {
  /** Lowercased attribute name. */
  readonly name: string;
  /** Start offset of the attribute name in the HTML string. */
  readonly start: number;
  /** Exclusive end offset of the attribute (past the closing quote or value). */
  readonly end: number;
  /** Raw attribute value without surrounding quotes, or `null` for a boolean attribute. */
  readonly value: string | null;
}

/** One parsed HTML opening tag outside HTML comments and other tags' attributes. */
export interface HtmlOpenTag {
  /** Lowercased tag name. */
  readonly name: string;
  /** Start offset of `<` in the HTML string. */
  readonly start: number;
  /** Exclusive end offset (one past `>`). */
  readonly end: number;
  /** Parsed attributes in source order. */
  readonly attributes: readonly HtmlAttribute[];
}

const skipHtmlComment = (html: string, afterOpen: number) => {
  let state: HtmlScanState = "comment-start";
  let pos = afterOpen;

  while (pos < html.length && state !== "outside") {
    state = stepHtmlChar(state, html[pos] ?? "");
    pos += 1;
  }

  return pos;
};

const skipBogusComment = (html: string, start: number) => {
  const close = html.indexOf(">", start);

  return close === -1 ? html.length : close + 1;
};

const scanTagNameEnd = (html: string, start: number) => {
  let pos = start;

  while (pos < html.length) {
    const ch = html[pos] ?? "";

    if (isHtmlWhitespace(ch) || ch === "/" || ch === ">") {
      break;
    }

    pos += 1;
  }

  return pos;
};

const skipWhitespace = (html: string, start: number) => {
  let pos = start;

  while (pos < html.length && isHtmlWhitespace(html[pos] ?? "")) {
    pos += 1;
  }

  return pos;
};

const skipTagSpace = (html: string, start: number) => {
  let pos = start;

  while (pos < html.length) {
    const ch = html[pos] ?? "";

    if (!isHtmlWhitespace(ch) && ch !== "/") {
      break;
    }

    pos += 1;
  }

  return pos;
};

const scanAttrNameEnd = (html: string, start: number) => {
  let pos = start + 1;

  while (pos < html.length) {
    const ch = html[pos] ?? "";

    if (isHtmlWhitespace(ch) || ch === "=" || ch === "/" || ch === ">") {
      break;
    }

    pos += 1;
  }

  return pos;
};

const scanAttrValue = (html: string, start: number) => {
  const first = html[start] ?? "";

  if (first === '"' || first === "'") {
    const closeQuote = html.indexOf(first, start + 1);

    if (closeQuote === -1) {
      return null;
    }

    return {
      end: closeQuote + 1,
      value: html.slice(start + 1, closeQuote),
    };
  }

  let pos = start;

  while (pos < html.length) {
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

const scanTagAttributes = (html: string, start: number, collect: boolean) => {
  const attributes: HtmlAttribute[] = [];
  let pos = start;

  while (pos < html.length) {
    pos = skipTagSpace(html, pos);

    if (pos >= html.length) {
      return null;
    }

    if (html[pos] === ">") {
      return { attributes, end: pos + 1 };
    }

    const nameStart = pos;
    const nameEnd = scanAttrNameEnd(html, nameStart);
    const afterName = skipWhitespace(html, nameEnd);

    if (afterName >= html.length) {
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

    const valueStart = skipWhitespace(html, afterName + 1);

    if (valueStart >= html.length) {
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

    const scannedValue = scanAttrValue(html, valueStart);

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
 * Scans HTML5 opening tags outside comments and other tags' quoted attributes.
 * When `tagName` is given (case-insensitive), returns only matching tags.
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
 * Returns the start index of the last `</body>` closing tag outside HTML5
 * comments and tag attribute values, or `undefined` when none exists.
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
