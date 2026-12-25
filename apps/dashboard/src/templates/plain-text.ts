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

const STYLE_ATTR_PATTERN =
  /\bstyle\s*=\s*(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<uq>[^\s"'=<>`]+))/iu;

const DISPLAY_NONE_PATTERN =
  /(?:^|;)\s*display\s*:\s*none(?:\s*!important)?\s*(?:;|$)/iu;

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

const hasDisplayNone = (attributes: string) => {
  const match = STYLE_ATTR_PATTERN.exec(attributes);

  if (match === null) {
    return false;
  }

  const rawStyle =
    match.groups?.["dq"] ?? match.groups?.["sq"] ?? match.groups?.["uq"] ?? "";

  return DISPLAY_NONE_PATTERN.test(decodeHtmlEntities(rawStyle));
};

const readTagInfo = (html: string, start: number) => {
  if (html.startsWith("<!--", start)) {
    const commentEnd = html.indexOf("-->", start + 4);

    return {
      close: commentEnd === -1 ? html.length - 1 : commentEnd + 2,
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

  const hidden = !isClosing && hasDisplayNone(rest);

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
    const tagStart = html.indexOf("<", index);
    const suppressing = state.skippedTag !== null || state.hiddenTag !== null;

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
    .replaceAll(/[ \t]+\n/gu, "\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
};
