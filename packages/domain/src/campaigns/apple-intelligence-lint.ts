import { isHtmlWhitespace } from "../shared/html-scan.ts";

type AppleIntelligenceLintCode =
  | "apple-image-only-hero"
  | "apple-view-in-browser-opener";

interface AppleIntelligenceLintWarning {
  readonly code: AppleIntelligenceLintCode;
  readonly message: string;
  readonly title: string;
}

const SKIPPED_SUBTREE_TAGS = new Set([
  "head",
  "noscript",
  "script",
  "style",
  "template",
  "title",
]);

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

const ENTITY_PATTERN =
  /&(?:#(?<dec>\d+)|#x(?<hex>[0-9a-f]+)|(?<named>[a-z]+));/giu;

const NAMED_ENTITIES = new Map<string, string>([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["nbsp", " "],
  ["quot", '"'],
  ["shy", ""],
  ["zwnj", ""],
  ["zwj", ""],
]);

const INVISIBLE_CHARS = /[\u00A0\u200B-\u200F\u2060\uFEFF]/gu;

const COLLAPSE_SPACE = /\s+/gu;

const LEADING_PUNCTUATION = /^[^a-z0-9]+/iu;

const BOILERPLATE_OPENERS: readonly RegExp[] = [
  /^view\s+(?:this\s+)?(?:email|message|newsletter)?\s*in\s+(?:your\s+)?browser\b/iu,
  /^view\s+(?:this\s+)?(?:email|message)\s+as\s+a\s+web\s?page\b/iu,
  /^view\s+as\s+a\s+web\s?page\b/iu,
  /^view\s+(?:the\s+)?web\s+version\b/iu,
  /^(?:view|read|open)\s+online\b/iu,
  /^(?:read|open)\s+(?:this\s+)?(?:email|message)?\s*in\s+(?:your\s+)?browser\b/iu,
  /^(?:if\s+you(?:'re|\s+are)?\s+)?having\s+trouble\s+viewing\b/iu,
  /^trouble\s+viewing\s+this\b/iu,
  /^(?:if\s+you\s+)?(?:can(?:'t|not)|unable\s+to)\s+(?:see|view|read)\s+this\s+(?:email|message)\b/iu,
  /^(?:email|message|images)\s+not\s+(?:displaying|loading|showing)\b/iu,
  /^not\s+displaying\s+correctly\b/iu,
];

const MAX_CAPTURED_TEXT_CHARS = 240;

const MAX_SPACER_DIMENSION_PX = 2;

const MAX_LOGO_WIDTH_PX = 180;

const MAX_LOGO_HEIGHT_PX = 80;

const MAX_SQUARE_ICON_PX = 64;

const CSS_IMPORTANT = "!important";

const PIXEL_VALUE_PATTERN = /^(?<px>\d+(?:\.\d+)?)(?:px)?$/iu;

const PERCENT_VALUE_PATTERN = /^(?<pct>\d+(?:\.\d+)?)%$/u;

const decodeNumericEntity = (raw: string, radix: number) => {
  const code = Number.parseInt(raw, radix);

  if (
    !Number.isSafeInteger(code) ||
    code < 0 ||
    code > 0x10_ff_ff ||
    (code >= 0xd8_00 && code <= 0xdf_ff)
  ) {
    return "";
  }

  return String.fromCodePoint(code);
};

const decodeTextEntities = (text: string) =>
  text.replaceAll(
    ENTITY_PATTERN,
    (
      match,
      dec: string | undefined,
      hex: string | undefined,
      named: string | undefined
    ) => {
      if (dec !== undefined) {
        return decodeNumericEntity(dec, 10);
      }

      if (hex !== undefined) {
        return decodeNumericEntity(hex, 16);
      }

      if (named !== undefined) {
        const resolved = NAMED_ENTITIES.get(named.toLowerCase());

        return resolved ?? match;
      }

      return match;
    }
  );

const normalizeVisibleText = (raw: string) =>
  decodeTextEntities(raw)
    .replaceAll("\u034F", " ")
    .replaceAll(INVISIBLE_CHARS, " ")
    .replaceAll(COLLAPSE_SPACE, " ")
    .trim();

const skipAttrWhitespace = (raw: string, start: number) => {
  let index = start;

  while (index < raw.length && isHtmlWhitespace(raw[index] ?? "")) {
    index += 1;
  }

  return index;
};

const readAttrValue = (raw: string, start: number) => {
  const index = skipAttrWhitespace(raw, start);
  const quote = raw[index];

  if (quote === '"' || quote === "'") {
    const close = raw.indexOf(quote, index + 1);

    return close === -1
      ? { next: raw.length, value: raw.slice(index + 1) }
      : { next: close + 1, value: raw.slice(index + 1, close) };
  }

  let end = index;

  while (end < raw.length && !isHtmlWhitespace(raw[end] ?? "")) {
    end += 1;
  }

  return { next: end, value: raw.slice(index, end) };
};

const parseAttributes = (rawAttributes: string) => {
  const attrs = new Map<string, string>();
  let index = 0;

  while (index < rawAttributes.length) {
    while (
      index < rawAttributes.length &&
      (isHtmlWhitespace(rawAttributes[index] ?? "") ||
        rawAttributes[index] === "/")
    ) {
      index += 1;
    }

    if (index >= rawAttributes.length) {
      break;
    }

    const nameStart = index;

    while (index < rawAttributes.length) {
      const ch = rawAttributes[index] ?? "";

      if (isHtmlWhitespace(ch) || ch === "=" || ch === "/") {
        break;
      }

      index += 1;
    }

    const name = rawAttributes.slice(nameStart, index).toLowerCase();

    if (name === "") {
      index += 1;
      continue;
    }

    index = skipAttrWhitespace(rawAttributes, index);

    if (rawAttributes[index] !== "=") {
      attrs.set(name, "");
      continue;
    }

    const parsed = readAttrValue(rawAttributes, index + 1);
    attrs.set(name, parsed.value);
    index = parsed.next;
  }

  return attrs;
};

const parseStyleDeclarations = (rawStyle: string) => {
  const styles = new Map<string, string>();

  for (const declaration of decodeTextEntities(rawStyle).split(";")) {
    const colon = declaration.indexOf(":");

    if (colon === -1) {
      continue;
    }

    const prop = declaration.slice(0, colon).trim().toLowerCase();

    let value = declaration
      .slice(colon + 1)
      .trim()
      .toLowerCase();

    if (value.endsWith(CSS_IMPORTANT)) {
      value = value.slice(0, -CSS_IMPORTANT.length).trim();
    }

    if (prop !== "" && value !== "") {
      styles.set(prop, value);
    }
  }

  return styles;
};

const isElementHidden = (attrs: ReadonlyMap<string, string>) => {
  if (attrs.has("hidden") || attrs.has("data-mailquilt-preheader")) {
    return true;
  }

  const rawStyle = attrs.get("style");

  if (rawStyle === undefined) {
    return false;
  }

  const styles = parseStyleDeclarations(rawStyle);

  if (
    styles.get("display") === "none" ||
    styles.get("visibility") === "hidden"
  ) {
    return true;
  }

  const maxHeight = styles.get("max-height");
  const overflow = styles.get("overflow");

  if (overflow === "hidden" && (maxHeight === "0" || maxHeight === "0px")) {
    return true;
  }

  return false;
};

const parsePixelDimension = (raw: string | undefined) => {
  if (raw === undefined) {
    return null;
  }

  const trimmed = raw.trim();
  const match = PIXEL_VALUE_PATTERN.exec(trimmed);

  if (match?.groups?.px === undefined) {
    return null;
  }

  const value = Number(match.groups.px);

  return Number.isFinite(value) ? value : null;
};

const isPercentWide = (raw: string | undefined) => {
  if (raw === undefined) {
    return false;
  }

  const match = PERCENT_VALUE_PATTERN.exec(raw.trim());

  if (match?.groups?.pct === undefined) {
    return false;
  }

  return Number(match.groups.pct) >= 50;
};

const resolveDimensionAttr = (
  attrs: ReadonlyMap<string, string>,
  styles: ReadonlyMap<string, string>,
  name: "height" | "width"
) => {
  const attr = attrs.get(name)?.trim() ?? "";

  return attr === "" ? styles.get(name) : attr;
};

const isSmallLogoDimensions = (
  widthPx: number | null,
  heightPx: number | null
) => {
  if (widthPx !== null && heightPx !== null) {
    return (
      (widthPx <= MAX_LOGO_WIDTH_PX && heightPx <= MAX_LOGO_HEIGHT_PX) ||
      (widthPx <= MAX_SQUARE_ICON_PX && heightPx <= MAX_SQUARE_ICON_PX)
    );
  }

  if (widthPx !== null) {
    return widthPx <= MAX_LOGO_WIDTH_PX && widthPx > MAX_SPACER_DIMENSION_PX;
  }

  if (heightPx !== null) {
    return heightPx <= MAX_LOGO_HEIGHT_PX && heightPx > MAX_SPACER_DIMENSION_PX;
  }

  return false;
};

const classifyImage = (attrs: ReadonlyMap<string, string>) => {
  const styles = parseStyleDeclarations(attrs.get("style") ?? "");
  const rawWidth = resolveDimensionAttr(attrs, styles, "width");
  const rawHeight = resolveDimensionAttr(attrs, styles, "height");
  const widthPx = parsePixelDimension(rawWidth);
  const heightPx = parsePixelDimension(rawHeight);

  if (
    (widthPx !== null && widthPx <= MAX_SPACER_DIMENSION_PX) ||
    (heightPx !== null && heightPx <= MAX_SPACER_DIMENSION_PX)
  ) {
    return "spacer" as const;
  }

  if (isPercentWide(rawWidth)) {
    return "hero" as const;
  }

  return isSmallLogoDimensions(widthPx, heightPx)
    ? ("logo" as const)
    : ("hero" as const);
};

const findTagClose = (html: string, start: number) => {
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

const findClosingTagEnd = (html: string, from: number, tagName: string) => {
  let cursor = from;

  while (cursor < html.length) {
    const closeStart = html.indexOf("</", cursor);

    if (closeStart === -1) {
      return html.length;
    }

    const nameStart = closeStart + 2;
    const nameEnd = nameStart + tagName.length;

    if (
      nameEnd < html.length &&
      html.slice(nameStart, nameEnd).toLowerCase() === tagName
    ) {
      const boundary = html[nameEnd] ?? "";

      if (boundary === ">" || boundary === "/" || isHtmlWhitespace(boundary)) {
        const end = html.indexOf(">", nameEnd);

        return end === -1 ? html.length : end + 1;
      }
    }

    cursor = nameStart;
  }

  return html.length;
};

interface OpeningScanResult {
  readonly heroImageBeforeText: boolean;
  readonly nonSpacerImageSeen: boolean;
  readonly openingText: string;
}

interface ParsedTag {
  readonly attrsText: string;
  readonly isClosing: boolean;
  readonly isSelfClosing: boolean;
  readonly tagName: string;
}

const parseTagToken = (rawInside: string) => {
  if (
    rawInside === "" ||
    rawInside.startsWith("!") ||
    rawInside.startsWith("?")
  ) {
    return null;
  }

  const isClosing = rawInside.startsWith("/");
  const body = isClosing ? rawInside.slice(1).trimStart() : rawInside;
  const nameEnd = body.search(/[\s/>]/u);

  const tagName = (
    nameEnd === -1 ? body : body.slice(0, nameEnd)
  ).toLowerCase();

  const rest = nameEnd === -1 ? "" : body.slice(nameEnd);
  const attrsText = rawInside.endsWith("/") ? rest.slice(0, -1) : rest;

  return {
    attrsText,
    isClosing,
    isSelfClosing: rawInside.endsWith("/") || VOID_TAGS.has(tagName),
    tagName,
  } satisfies ParsedTag;
};

const nextHiddenDepth = (
  hiddenTag: string,
  hiddenDepth: number,
  tag: ParsedTag
) => {
  if (tag.tagName !== hiddenTag) {
    return hiddenDepth;
  }

  if (tag.isClosing) {
    return hiddenDepth - 1;
  }

  return tag.isSelfClosing ? hiddenDepth : hiddenDepth + 1;
};

const appendOpeningText = (current: string, raw: string) => {
  if (current.length >= MAX_CAPTURED_TEXT_CHARS) {
    return current;
  }

  const normalized = normalizeVisibleText(raw);

  if (normalized === "") {
    return current;
  }

  const combined = current === "" ? normalized : `${current} ${normalized}`;

  return combined.length > MAX_CAPTURED_TEXT_CHARS
    ? combined.slice(0, MAX_CAPTURED_TEXT_CHARS)
    : combined;
};

const classifyVisibleImage = (
  attrs: ReadonlyMap<string, string>,
  openingText: string
) => {
  const kind = classifyImage(attrs);

  return {
    heroBeforeText: kind === "hero" && openingText === "",
    nonSpacer: kind !== "spacer",
  };
};

const scanOpeningContent = (html: string) => {
  let index = 0;
  let hiddenTag: string | null = null;
  let hiddenDepth = 0;
  let heroImageBeforeText = false;
  let nonSpacerImageSeen = false;
  let openingText = "";

  while (index < html.length) {
    const tagStart = html.indexOf("<", index);

    if (tagStart === -1) {
      if (hiddenTag === null) {
        openingText = appendOpeningText(openingText, html.slice(index));
      }

      break;
    }

    if (hiddenTag === null && tagStart > index) {
      openingText = appendOpeningText(openingText, html.slice(index, tagStart));
    }

    if (html.startsWith("<!--", tagStart)) {
      const commentEnd = html.indexOf("-->", tagStart + 4);
      index = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }

    const tagClose = findTagClose(html, tagStart);

    if (tagClose === -1) {
      break;
    }

    const tag = parseTagToken(html.slice(tagStart + 1, tagClose).trim());
    index = tagClose + 1;

    if (tag === null) {
      continue;
    }

    if (hiddenTag !== null) {
      hiddenDepth = nextHiddenDepth(hiddenTag, hiddenDepth, tag);

      if (hiddenDepth <= 0) {
        hiddenTag = null;
        hiddenDepth = 0;
      }

      continue;
    }

    if (tag.isClosing) {
      continue;
    }

    if (SKIPPED_SUBTREE_TAGS.has(tag.tagName)) {
      if (!tag.isSelfClosing) {
        index = findClosingTagEnd(html, index, tag.tagName);
      }

      continue;
    }

    const attrs = parseAttributes(tag.attrsText);

    if (isElementHidden(attrs)) {
      if (!tag.isSelfClosing) {
        hiddenTag = tag.tagName;
        hiddenDepth = 1;
      }

      continue;
    }

    if (tag.tagName === "img") {
      const img = classifyVisibleImage(attrs, openingText);
      nonSpacerImageSeen ||= img.nonSpacer;
      heroImageBeforeText ||= img.heroBeforeText;
    }
  }

  return {
    heroImageBeforeText,
    nonSpacerImageSeen,
    openingText,
  } satisfies OpeningScanResult;
};

const startsWithViewInBrowserBoilerplate = (openingText: string) => {
  const cleaned = openingText.replace(LEADING_PUNCTUATION, "");

  if (cleaned === "") {
    return false;
  }

  return BOILERPLATE_OPENERS.some((pattern) => pattern.test(cleaned));
};

/**
 * Inspects rendered email HTML for two patterns that degrade Apple Intelligence
 * inbox summaries in Apple Mail:
 * 1. Opening with an image-only hero (no visible live text above it — Apple
 *    Intelligence ignores text embedded in images and `alt` text).
 * 2. Opening visible live text beginning with "View in browser" / "Having
 *    trouble viewing" / "View online" boilerplate.
 */
export const lintAppleIntelligenceOpening = (html: string) => {
  if (html.trim() === "") {
    return [] satisfies readonly AppleIntelligenceLintWarning[];
  }

  const scan = scanOpeningContent(html);
  const warnings: AppleIntelligenceLintWarning[] = [];

  if (
    scan.heroImageBeforeText ||
    (scan.openingText === "" && scan.nonSpacerImageSeen)
  ) {
    warnings.push({
      code: "apple-image-only-hero",
      message:
        "Apple Intelligence ignores text inside images and alt text when summarizing emails. Add a short live-text heading or intro line above your hero image.",
      title: "Starts with an image before any text",
    });
  }

  if (
    scan.openingText !== "" &&
    startsWithViewInBrowserBoilerplate(scan.openingText)
  ) {
    warnings.push({
      code: "apple-view-in-browser-opener",
      message:
        "Apple Mail AI summaries read the first visible text in your email. Move “View in browser” links to the footer or lead with your main message.",
      title: "Opens with “View in browser” boilerplate",
    });
  }

  return warnings satisfies readonly AppleIntelligenceLintWarning[];
};
