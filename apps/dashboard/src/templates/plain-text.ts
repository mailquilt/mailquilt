const SKIPPED_TEXT_TAGS = new Set(["noscript", "script", "style", "title"]);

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

const readTagInfo = (html: string, start: number) => {
  const close = html.indexOf(">", start + 1);

  if (close === -1) {
    return null;
  }

  const raw = html.slice(start + 1, close).trim();
  const isClosing = raw.startsWith("/");
  const body = isClosing ? raw.slice(1).trimStart() : raw;
  const nameEnd = body.search(/[\s/>]/u);
  const name = (nameEnd === -1 ? body : body.slice(0, nameEnd)).toLowerCase();

  return { close, isClosing, name };
};

/** Estimates the plain-text body generated from rendered email HTML. */
export const estimatePlainText = (html: string) => {
  if (html.trim() === "") {
    return "";
  }

  const parts: string[] = [];
  let skippedTag: string | null = null;
  let index = 0;

  while (index < html.length) {
    const tagStart = html.indexOf("<", index);

    if (tagStart === -1) {
      if (skippedTag === null) {
        parts.push(html.slice(index));
      }

      break;
    }

    if (skippedTag === null && tagStart > index) {
      parts.push(html.slice(index, tagStart));
    }

    const tag = readTagInfo(html, tagStart);

    if (tag === null) {
      break;
    }

    if (skippedTag !== null) {
      if (tag.isClosing && tag.name === skippedTag) {
        skippedTag = null;
      }
    } else if (!tag.isClosing && SKIPPED_TEXT_TAGS.has(tag.name)) {
      skippedTag = tag.name;
    } else if (BLOCK_TEXT_TAGS.has(tag.name)) {
      parts.push("\n");
    }

    index = tag.close + 1;
  }

  return decodeHtmlEntities(parts.join(""))
    .replaceAll(/[ \t\f\r]+/gu, " ")
    .replaceAll(/\n[ \t]+/gu, "\n")
    .replaceAll(/[ \t]+\n/gu, "\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
};
