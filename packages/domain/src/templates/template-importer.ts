import { Schema } from "effect";

import {
  CampaignHtml,
  CampaignSubject,
  campaignHtmlBytes,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_CAMPAIGN_SUBJECT_LENGTH,
} from "../campaigns/campaign-content.ts";
import { KNOWN_LIQUID_FILTERS } from "../campaigns/liquid-filters.ts";
import { Count } from "../shared/count.ts";
import {
  decodeHtmlCharRefs,
  escapeHtml,
  findRawTextElementEnd,
  isHtmlWhitespace,
} from "../shared/html-scan.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import {
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  TemplateHtml,
  TemplateMjml,
  TemplateName,
  templateContentBytes,
} from "./template-content.ts";
import { Template } from "./template.ts";

const TEMPLATE_IMPORT_FORMATS = ["html", "mjml"] as const;

const TemplateImportFormatSchema = Schema.Literals(TEMPLATE_IMPORT_FORMATS);

export type TemplateImportFormat = typeof TemplateImportFormatSchema.Type;

const TEMPLATE_IMPORT_PLATFORMS = [
  "auto",
  "mailchimp",
  "klaviyo",
  "generic",
] as const;

const TemplateImportPlatformSchema = Schema.Literals(TEMPLATE_IMPORT_PLATFORMS);

export type TemplateImportPlatform = typeof TemplateImportPlatformSchema.Type;

const TEMPLATE_IMPORT_DETECTED_PLATFORMS = [
  "mailchimp",
  "klaviyo",
  "generic",
] as const;

const TemplateImportDetectedPlatformSchema = Schema.Literals(
  TEMPLATE_IMPORT_DETECTED_PLATFORMS
);

export type TemplateImportDetectedPlatform =
  typeof TemplateImportDetectedPlatformSchema.Type;

const TEMPLATE_IMPORT_WARNING_CODES = [
  "sanitized_content",
  "compliance_footer",
  "external_images",
  "unsupported_tag",
  "preheader_extracted",
  "mjml_fallback_html",
] as const;

const TemplateImportWarningCodeSchema = Schema.Literals(
  TEMPLATE_IMPORT_WARNING_CODES
);

const TEMPLATE_IMPORT_WARNING_SEVERITIES = ["info", "warning"] as const;

const TemplateImportWarningSeveritySchema = Schema.Literals(
  TEMPLATE_IMPORT_WARNING_SEVERITIES
);

/** One transparent conversion, sanitization, or asset warning produced during template import. */
export class TemplateImportWarning extends Schema.Class<TemplateImportWarning>(
  "TemplateImportWarning"
)({
  code: TemplateImportWarningCodeSchema,
  message: Schema.String,
  severity: TemplateImportWarningSeveritySchema,
  tag: Schema.NullOr(Schema.String),
}) {}

/** Output of the pure HTML/MJML migration importer. */
export class TemplateImportReport extends Schema.Class<TemplateImportReport>(
  "TemplateImportReport"
)({
  convertedTagCount: Count,
  detectedPlatform: TemplateImportDetectedPlatformSchema,
  externalImageCount: Count,
  format: TemplateImportFormatSchema,
  html: TemplateHtml,
  mjml: Schema.NullOr(TemplateMjml),
  name: TemplateName,
  preheader: Schema.NullOr(Schema.String),
  strippedElementCount: Count,
  subject: Schema.NullOr(CampaignSubject),
  warnings: Schema.Array(TemplateImportWarning),
}) {}

const TemplateImportSource = Schema.String.check(
  Schema.isNonEmpty({ message: "Paste or upload HTML or MJML source." }),
  noNulCharacters,
  Schema.makeFilter(
    (source) => campaignHtmlBytes(source) <= MAX_TEMPLATE_SOURCE_BYTES,
    {
      message:
        "The template source is too large to import. Keep it under 512 KB.",
    }
  )
);

/** Request body for `POST /api/organizations/:organizationId/templates/import`. */
export const TemplateImportRequest = Schema.Struct({
  compiledHtml: Schema.optionalKey(Schema.NullOr(CampaignHtml)),
  dryRun: Schema.optionalKey(Schema.Boolean),
  format: TemplateImportFormatSchema,
  name: Schema.optionalKey(Schema.NullOr(TemplateName)),
  platform: Schema.optionalKey(TemplateImportPlatformSchema),
  source: TemplateImportSource,
  subject: Schema.optionalKey(Schema.NullOr(CampaignSubject)),
}).check(
  Schema.makeFilter(
    (input) =>
      input.format !== "html" ||
      campaignHtmlBytes(input.source) <= MAX_CAMPAIGN_HTML_BYTES,
    { message: "The HTML source is too large to import. Keep it under 256 KB." }
  ),
  Schema.makeFilter(
    (input) =>
      input.format === "mjml" ||
      input.compiledHtml === undefined ||
      input.compiledHtml === null,
    { message: "Pre-compiled HTML is only accepted for MJML imports." }
  )
);

/** Response body for `POST /api/organizations/:organizationId/templates/import`. */
export class TemplateImportResult extends Schema.Class<TemplateImportResult>(
  "TemplateImportResult"
)({
  report: TemplateImportReport,
  template: Schema.NullOr(Template),
}) {}

const MAX_IMPORT_NAME_LENGTH = 100;
const MAX_IMPORT_PREHEADER_LENGTH = 200;
const MAX_SANITIZE_DEPTH = 4;
const MAX_SANITIZE_PASSES = 5;
const MAX_MAILCHIMP_TAG_LENGTH = 160;
const MAX_KLAVIYO_TAG_LENGTH = 512;

const MALFORMED_MSO_COND_HEADER_PATTERN = /[<>]|--/u;
const DEFAULT_IMPORT_NAME = "Imported template";

const STRIPPED_BLOCK_TAGS = new Set([
  "animate",
  "foreignobject",
  "form",
  "iframe",
  "math",
  "noembed",
  "noframes",
  "noscript",
  "object",
  "script",
  "set",
  "svg",
  "textarea",
  "xmp",
]);

const NESTABLE_STRIPPED_TAGS = new Set([
  "foreignobject",
  "form",
  "math",
  "svg",
]);

const STRIPPED_VOID_TAGS = new Set(["base", "embed"]);
const RAW_TEXT_TAGS = new Set(["mj-style", "style", "title"]);

const HTML_RAW_TEXT_TAGS = new Set([
  "iframe",
  "noembed",
  "noframes",
  "noscript",
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
]);

const SAFE_DATA_IMAGE_PREFIXES = [
  "data:image/png;base64,",
  "data:image/jpeg;base64,",
  "data:image/gif;base64,",
  "data:image/webp;base64,",
] as const;

const BASE64_PAYLOAD = /^[a-z0-9+/]+={0,2}$/u;
const ASCII_UPPER = /[A-Z]+/gu;

const toAsciiLower = (input: string) =>
  input.replaceAll(ASCII_UPPER, (chunk) => chunk.toLowerCase());

const URL_ATTRIBUTES = new Set([
  "action",
  "background",
  "cite",
  "dynsrc",
  "formaction",
  "href",
  "lowsrc",
  "poster",
  "src",
  "srcset",
  "xlink:href",
]);

const MAILCHIMP_CDN_EXACT_HOSTS = new Set([
  "cdn-images.mailchimp.com",
  "gallery.mailchimp.com",
  "mcusercontent.com",
]);

const KLAVIYO_CDN_EXACT_HOSTS = new Set([
  "d3k81ch9hvuctc.cloudfront.net",
  "images.klaviyo.com",
  "static.klaviyo.com",
]);

const MAILCHIMP_FIELD_MAP = new Map<string, string>([
  ["EMAIL", "email"],
  ["FNAME", "first_name"],
  ["LNAME", "last_name"],
]);

const MAILCHIMP_COMPLIANCE_TAGS = new Set([
  "LIST:ADDRESS",
  "LIST:ADDRESSLINE",
  "LIST:ADDRESS_HTML",
  "LIST:ADDRESS_VCARD",
  "LIST:ADDRESS_VCARD_HREF",
  "LIST:DESCRIPTION",
  "REWARDS",
  "REWARDS_TEXT",
  "UNSUB",
  "UPDATE_PROFILE",
]);

const MAILCHIMP_LINK_COMPLIANCE_TAGS = new Set([
  "LIST:ADDRESS_VCARD_HREF",
  "UNSUB",
  "UPDATE_PROFILE",
]);

const KLAVIYO_COMPLIANCE_STATEMENTS = new Set([
  "manage_preferences",
  "manage_preferences_link",
  "unsubscribe",
  "unsubscribe_link",
]);

const KLAVIYO_COMPLIANCE_OUTPUTS = new Set([
  "organization.address",
  "organization.address1",
  "organization.address2",
  "organization.city",
  "organization.country",
  "organization.full_address",
  "organization.state",
  "organization.zip",
]);

const MAILQUILT_LIQUID_STATEMENTS = new Set([
  "else",
  "elsif",
  "endfor",
  "endif",
  "for",
  "if",
]);

const SIMPLE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const SIMPLE_FIELD_KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/u;
const EVENT_HANDLER_ATTR = /^on[a-z]+$/u;

const INVISIBLE_NAMED_ENTITIES =
  /&(?:zwnj|zwj|shy|lrm|rlm|thinsp|ensp|emsp);/giu;

const ZERO_WIDTH_CHARS =
  /(?:\u00A0|\u034F|\u200B|\u200C|\u200D|\u200E|\u200F|\u2028|\u2029|\uFEFF)/gu;

const COLLAPSE_SPACES = /[\t\n\r ]+/gu;
const JAVASCRIPT_SCHEME = ["javascript", ":"].join("");
const VBSCRIPT_SCHEME = ["vbscript", ":"].join("");

const isAsciiLetterCode = (code: number) =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

const isAsciiDigitCode = (code: number) => code >= 0x30 && code <= 0x39;

const isTagNameChar = (char: string) => {
  const code = char.codePointAt(0) ?? 0;

  return (
    isAsciiLetterCode(code) ||
    isAsciiDigitCode(code) ||
    char === "-" ||
    char === ":" ||
    char === "_"
  );
};

const truncateCodePoints = (value: string, maxUnits: number) => {
  if (value.length <= maxUnits) {
    return value;
  }

  let result = "";

  for (const ch of value) {
    if (result.length + ch.length > maxUnits) {
      break;
    }

    result += ch;
  }

  return result.trimEnd();
};

const normalizeSingleLine = (text: string) =>
  decodeHtmlCharRefs(text.replaceAll(INVISIBLE_NAMED_ENTITIES, " "))
    .replaceAll(ZERO_WIDTH_CHARS, " ")
    .replaceAll(COLLAPSE_SPACES, " ")
    .trim();

const stripControlAndWhitespace = (value: string) => {
  let out = "";

  for (let i = 0; i < value.length; i += 1) {
    const code = value.codePointAt(i) ?? 0;

    if (code > 0x20 && code !== 0x7f) {
      out += value[i] ?? "";
    }
  }

  return out;
};

const stripSurroundingBackticks = (compact: string) => {
  let start = 0;

  while (start < compact.length && compact[start] === "`") {
    start += 1;
  }

  let end = compact.length;

  while (end > start && compact[end - 1] === "`") {
    end -= 1;
  }

  return {
    hadBackticks: start > 0 || end < compact.length,
    value: compact.slice(start, end),
  };
};

const isSafeRasterDataImageUrl = (compactLower: string) =>
  SAFE_DATA_IMAGE_PREFIXES.some((prefix) => {
    if (!compactLower.startsWith(prefix)) {
      return false;
    }

    const payload = compactLower.slice(prefix.length);

    return payload.length > 0 && BASE64_PAYLOAD.test(payload);
  });

const dangerousUrlSchemeOf = (
  rawValue: string,
  allowSafeRasterDataImage = false
) => {
  const decoded = decodeHtmlCharRefs(rawValue);

  const stripped = stripSurroundingBackticks(
    stripControlAndWhitespace(decoded).toLowerCase()
  );

  const compact = stripped.value;

  if (compact.startsWith(JAVASCRIPT_SCHEME)) {
    return JAVASCRIPT_SCHEME;
  }

  if (compact.startsWith(VBSCRIPT_SCHEME)) {
    return VBSCRIPT_SCHEME;
  }

  if (compact.startsWith("data:")) {
    if (
      !stripped.hadBackticks &&
      allowSafeRasterDataImage &&
      isSafeRasterDataImageUrl(compact)
    ) {
      return null;
    }

    return "data:";
  }

  return null;
};

const dangerousSrcsetSchemeOf = (rawValue: string) => {
  const candidates = rawValue.split(",");

  for (const candidate of candidates) {
    const trimmed = candidate.trim();

    if (trimmed.length === 0) {
      continue;
    }

    let urlEnd = 0;

    while (
      urlEnd < trimmed.length &&
      !isHtmlWhitespace(trimmed[urlEnd] ?? "")
    ) {
      urlEnd += 1;
    }

    const scheme = dangerousUrlSchemeOf(trimmed.slice(0, urlEnd), false);

    if (scheme !== null) {
      return scheme;
    }
  }

  return null;
};

const extractUrlHost = (rawUrl: string) => {
  const trimmed = decodeHtmlCharRefs(rawUrl).trim();
  const lowerPrefix = trimmed.slice(0, 8).toLowerCase();
  let start = -1;

  if (lowerPrefix === "https://") {
    start = 8;
  } else if (lowerPrefix.startsWith("http://")) {
    start = 7;
  } else if (trimmed.startsWith("//")) {
    start = 2;
  } else {
    return null;
  }

  let end = start;

  while (end < trimmed.length) {
    const ch = trimmed[end];

    if (ch === "/" || ch === "?" || ch === "#" || ch === "\\") {
      break;
    }

    end += 1;
  }

  const authority = trimmed.slice(start, end);
  const atIdx = authority.lastIndexOf("@");
  const hostPort = atIdx === -1 ? authority : authority.slice(atIdx + 1);
  const colonIdx = hostPort.indexOf(":");

  const host = (colonIdx === -1 ? hostPort : hostPort.slice(0, colonIdx))
    .trim()
    .toLowerCase();

  return host.length > 0 ? host : null;
};

const classifyExternalCdnHost = (rawUrl: string) => {
  const host = extractUrlHost(rawUrl);

  if (host === null) {
    return null;
  }

  if (
    MAILCHIMP_CDN_EXACT_HOSTS.has(host) ||
    host.endsWith(".mcusercontent.com")
  ) {
    return "Mailchimp" as const;
  }

  if (KLAVIYO_CDN_EXACT_HOSTS.has(host) || host.endsWith(".klaviyo.com")) {
    return "Klaviyo" as const;
  }

  return null;
};

interface ParsedAttribute {
  readonly lowerName: string;
  readonly rawSpan: string;
  readonly rawValue: string;
}

const skipHtmlSpaces = (input: string, start: number) => {
  let pos = start;

  while (pos < input.length && isHtmlWhitespace(input[pos] ?? "")) {
    pos += 1;
  }

  return pos;
};

const readAttributeValue = (input: string, start: number) => {
  let pos = skipHtmlSpaces(input, start);
  const quote = input[pos];

  if (quote === '"' || quote === "'") {
    const valueStart = pos + 1;
    const closeQuote = input.indexOf(quote, valueStart);

    if (closeQuote === -1) {
      return { end: input.length, rawValue: input.slice(valueStart) };
    }

    return {
      end: closeQuote + 1,
      rawValue: input.slice(valueStart, closeQuote),
    };
  }

  const valueStart = pos;

  while (
    pos < input.length &&
    !isHtmlWhitespace(input[pos] ?? "") &&
    input[pos] !== ">"
  ) {
    pos += 1;
  }

  return { end: pos, rawValue: input.slice(valueStart, pos) };
};

const readSingleAttribute = (input: string, start: number) => {
  let pos = start;

  while (
    pos < input.length &&
    !isHtmlWhitespace(input[pos] ?? "") &&
    input[pos] !== "=" &&
    input[pos] !== ">" &&
    input[pos] !== "/"
  ) {
    pos += 1;
  }

  const attrName = input.slice(start, pos);

  if (attrName.length === 0) {
    return { attribute: null, end: pos + 1 };
  }

  const afterName = skipHtmlSpaces(input, pos);

  if (input[afterName] !== "=") {
    return {
      attribute: {
        lowerName: attrName.toLowerCase(),
        rawSpan: input.slice(start, pos),
        rawValue: "",
      },
      end: pos,
    };
  }

  const value = readAttributeValue(input, afterName + 1);

  return {
    attribute: {
      lowerName: attrName.toLowerCase(),
      rawSpan: input.slice(start, value.end),
      rawValue: value.rawValue,
    },
    end: value.end,
  };
};

const parseOpeningTag = (input: string, start: number) => {
  let pos = start + 1;

  if (pos >= input.length || !isAsciiLetterCode(input.codePointAt(pos) ?? 0)) {
    return null;
  }

  const nameStart = pos;

  while (pos < input.length && isTagNameChar(input[pos] ?? "")) {
    pos += 1;
  }

  const tagName = input.slice(nameStart, pos);
  const lowerTagName = tagName.toLowerCase();
  const attributes: ParsedAttribute[] = [];

  while (pos < input.length) {
    pos = skipHtmlSpaces(input, pos);

    if (pos >= input.length) {
      break;
    }

    if (input[pos] === ">") {
      return {
        attributes,
        end: pos + 1,
        lowerTagName,
        selfClosing: false,
        tagName,
      };
    }

    if (input[pos] === "/" && input[pos + 1] === ">") {
      return {
        attributes,
        end: pos + 2,
        lowerTagName,
        selfClosing: true,
        tagName,
      };
    }

    if (input[pos] === "/") {
      pos += 1;
      continue;
    }

    const parsedAttr = readSingleAttribute(input, pos);

    if (parsedAttr.attribute !== null) {
      attributes.push(parsedAttr.attribute);
    }

    pos = parsedAttr.end;
  }

  return {
    attributes,
    end: pos,
    lowerTagName,
    selfClosing: false,
    tagName,
  };
};

const findHtmlCommentEnd = (input: string, lt: number) => {
  let pos = lt + 4;

  if (pos >= input.length) {
    return input.length;
  }

  if (input[pos] === ">") {
    return pos + 1;
  }

  let state:
    | "comment"
    | "comment-end"
    | "comment-end-bang"
    | "comment-end-dash" = "comment";

  if (input[pos] === "-") {
    pos += 1;

    if (pos >= input.length) {
      return input.length;
    }

    if (input[pos] === ">") {
      return pos + 1;
    }

    if (input[pos] === "-") {
      state = "comment-end";
    }

    pos += 1;
  }

  while (pos < input.length) {
    const ch = input[pos];

    if (state === "comment") {
      if (ch === "-") {
        state = "comment-end-dash";
      }
    } else if (state === "comment-end-dash") {
      state = ch === "-" ? "comment-end" : "comment";
    } else if (state === "comment-end") {
      if (ch === ">") {
        return pos + 1;
      }

      if (ch === "!") {
        state = "comment-end-bang";
      } else if (ch !== "-") {
        state = "comment";
      }
    } else {
      if (ch === ">") {
        return pos + 1;
      }

      state = ch === "-" ? "comment-end-dash" : "comment";
    }

    pos += 1;
  }

  return input.length;
};

const findClosingTagSpan = (
  input: string,
  from: number,
  lowerTagName: string,
  allowNested: boolean
) => {
  let pos = from;
  let depth = 1;

  while (pos < input.length) {
    const lt = input.indexOf("<", pos);

    if (lt === -1) {
      return { closeEnd: input.length, closeStart: input.length };
    }

    if (input[lt + 1] === "/") {
      let namePos = lt + 2;

      while (namePos < input.length && isTagNameChar(input[namePos] ?? "")) {
        namePos += 1;
      }

      const foundName = input.slice(lt + 2, namePos).toLowerCase();

      if (foundName === lowerTagName) {
        const gt = input.indexOf(">", namePos);
        const closeEnd = gt === -1 ? input.length : gt + 1;

        depth -= 1;

        if (depth === 0) {
          return { closeEnd, closeStart: lt };
        }

        pos = closeEnd;
        continue;
      }
    } else if (allowNested) {
      const opened = parseOpeningTag(input, lt);

      if (
        opened !== null &&
        opened.lowerTagName === lowerTagName &&
        !opened.selfClosing
      ) {
        depth += 1;
        pos = opened.end;
        continue;
      }
    }

    pos = lt + 1;
  }

  return { closeEnd: input.length, closeStart: input.length };
};

const findClosingTagEnd = (
  input: string,
  from: number,
  lowerTagName: string,
  allowNested: boolean
) => findClosingTagSpan(input, from, lowerTagName, allowNested).closeEnd;

interface ExternalImagePassTracker {
  externalImageCount: number;
  readonly externalVendors: Set<"Klaviyo" | "Mailchimp">;
}

interface SanitizeTracker {
  readonly externalVendors: Set<"Klaviyo" | "Mailchimp">;
  externalImageCount: number;
  strippedElementCount: number;
  readonly strippedLabels: Set<string>;
}

const isMetaRefreshTag = (parsed: {
  readonly attributes: readonly ParsedAttribute[];
  readonly lowerTagName: string;
}) =>
  parsed.lowerTagName === "meta" &&
  parsed.attributes.some(
    (attr) =>
      attr.lowerName === "http-equiv" &&
      decodeHtmlCharRefs(attr.rawValue).trim().toLowerCase() === "refresh"
  );

const sanitizeTagAttributes = (
  parsed: {
    readonly attributes: readonly ParsedAttribute[];
    readonly lowerTagName: string;
    readonly selfClosing: boolean;
    readonly tagName: string;
  },
  rawTagSlice: string,
  tracker: SanitizeTracker,
  passExternal: ExternalImagePassTracker
) => {
  let modifiedAttr = false;
  const keptAttrs: string[] = [];

  for (const attr of parsed.attributes) {
    if (EVENT_HANDLER_ATTR.test(attr.lowerName)) {
      modifiedAttr = true;
      tracker.strippedElementCount += 1;
      tracker.strippedLabels.add(attr.lowerName);
      continue;
    }

    if (URL_ATTRIBUTES.has(attr.lowerName)) {
      const isImageSrc =
        attr.lowerName === "src" &&
        (parsed.lowerTagName === "img" || parsed.lowerTagName === "mj-image");

      const scheme =
        attr.lowerName === "srcset"
          ? dangerousSrcsetSchemeOf(attr.rawValue)
          : dangerousUrlSchemeOf(attr.rawValue, isImageSrc);

      if (scheme !== null) {
        modifiedAttr = true;
        tracker.strippedElementCount += 1;
        tracker.strippedLabels.add(`${attr.lowerName} (${scheme})`);
        continue;
      }

      if (isImageSrc) {
        const vendor = classifyExternalCdnHost(attr.rawValue);

        if (vendor !== null) {
          passExternal.externalImageCount += 1;
          passExternal.externalVendors.add(vendor);
        }
      }
    }

    keptAttrs.push(attr.rawSpan);
  }

  if (!modifiedAttr) {
    return rawTagSlice;
  }

  const attrText = keptAttrs.length > 0 ? ` ${keptAttrs.join(" ")}` : "";
  const closeText = parsed.selfClosing ? " />" : ">";

  return `<${parsed.tagName}${attrText}${closeText}`;
};

const consumeClosingTag = (
  input: string,
  lt: number,
  tracker: SanitizeTracker
) => {
  let namePos = lt + 2;

  while (namePos < input.length && isTagNameChar(input[namePos] ?? "")) {
    namePos += 1;
  }

  const closingName = input.slice(lt + 2, namePos).toLowerCase();
  const gt = input.indexOf(">", namePos);
  const closeEnd = gt === -1 ? input.length : gt + 1;

  if (
    STRIPPED_BLOCK_TAGS.has(closingName) ||
    STRIPPED_VOID_TAGS.has(closingName)
  ) {
    tracker.strippedElementCount += 1;
    tracker.strippedLabels.add(`<${closingName}>`);

    return { chunk: "", nextPos: closeEnd };
  }

  return { chunk: input.slice(lt, closeEnd), nextPos: closeEnd };
};

const isMsoConditionalStart = (lower: string, lt: number) => {
  if (!lower.startsWith("<!--[if", lt) || lt + 7 >= lower.length) {
    return false;
  }

  const nextChar = lower[lt + 7] ?? "";

  return isHtmlWhitespace(nextChar) || nextChar === "(" || nextChar === "!";
};

const isBlankDownlevelRevealTail = (tail: string) => {
  if (tail === "<!-->") {
    return true;
  }

  if (!tail.startsWith("<!--") || !tail.endsWith("-->") || tail.length < 7) {
    return false;
  }

  const inner = tail.slice(4, -3);

  return (
    inner.trim().length === 0 && !inner.includes("<") && !inner.includes(">")
  );
};

const consumeComment = (
  input: string,
  lower: string,
  lt: number,
  tracker: SanitizeTracker,
  passExternal: ExternalImagePassTracker,
  depth: number,
  sanitizeInner: (
    inner: string,
    innerLower: string,
    t: SanitizeTracker,
    ext: ExternalImagePassTracker,
    d: number
  ) => string
) => {
  const htmlCommentEnd = findHtmlCommentEnd(input, lt);

  if (!isMsoConditionalStart(lower, lt)) {
    return {
      chunk: input.slice(lt, htmlCommentEnd),
      nextPos: htmlCommentEnd,
    };
  }

  const stripMalformedMso = () => {
    tracker.strippedElementCount += 1;
    tracker.strippedLabels.add("<!--[if ...]>");

    return { chunk: "", nextPos: htmlCommentEnd };
  };

  if (depth >= MAX_SANITIZE_DEPTH) {
    return stripMalformedMso();
  }

  const condEnd = input.indexOf("]>", lt + 7);

  if (condEnd === -1 || condEnd + 2 > htmlCommentEnd) {
    return stripMalformedMso();
  }

  const condHeader = input.slice(lt + 7, condEnd);

  if (MALFORMED_MSO_COND_HEADER_PATTERN.test(condHeader)) {
    return stripMalformedMso();
  }

  const afterCond = condEnd + 2;
  const tail = input.slice(afterCond, htmlCommentEnd);

  if (isBlankDownlevelRevealTail(tail)) {
    return {
      chunk: input.slice(lt, htmlCommentEnd),
      nextPos: htmlCommentEnd,
    };
  }

  if (
    htmlCommentEnd < afterCond + 12 ||
    !input.startsWith("-->", htmlCommentEnd - 3)
  ) {
    return stripMalformedMso();
  }

  let beforeClose = htmlCommentEnd - 3;

  while (
    beforeClose > afterCond &&
    isHtmlWhitespace(input[beforeClose - 1] ?? "")
  ) {
    beforeClose -= 1;
  }

  const endIfStart = beforeClose - 9;

  if (endIfStart < afterCond || !lower.startsWith("<![endif]", endIfStart)) {
    return stripMalformedMso();
  }

  const opener = input.slice(lt, afterCond);
  const inner = input.slice(afterCond, endIfStart);
  const innerLower = lower.slice(afterCond, endIfStart);
  const closer = input.slice(endIfStart, htmlCommentEnd);

  return {
    chunk: `${opener}${sanitizeInner(inner, innerLower, tracker, passExternal, depth + 1)}${closer}`,
    nextPos: htmlCommentEnd,
  };
};

const consumeOpeningTag = (
  input: string,
  lt: number,
  tracker: SanitizeTracker,
  passExternal: ExternalImagePassTracker
) => {
  const parsed = parseOpeningTag(input, lt);

  if (parsed === null) {
    return { chunk: "<", nextPos: lt + 1 };
  }

  const ignoresSelfClosing = HTML_RAW_TEXT_TAGS.has(parsed.lowerTagName);

  if (STRIPPED_BLOCK_TAGS.has(parsed.lowerTagName)) {
    tracker.strippedElementCount += 1;
    tracker.strippedLabels.add(`<${parsed.lowerTagName}>`);

    let nextPos: number;

    if (parsed.selfClosing && !ignoresSelfClosing) {
      nextPos = parsed.end;
    } else if (ignoresSelfClosing) {
      nextPos = findRawTextElementEnd(input, parsed.end, parsed.lowerTagName);
    } else {
      nextPos = findClosingTagEnd(
        input,
        parsed.end,
        parsed.lowerTagName,
        NESTABLE_STRIPPED_TAGS.has(parsed.lowerTagName)
      );
    }

    return { chunk: "", nextPos };
  }

  if (STRIPPED_VOID_TAGS.has(parsed.lowerTagName)) {
    tracker.strippedElementCount += 1;
    tracker.strippedLabels.add(`<${parsed.lowerTagName}>`);

    return { chunk: "", nextPos: parsed.end };
  }

  if (isMetaRefreshTag(parsed)) {
    tracker.strippedElementCount += 1;
    tracker.strippedLabels.add("<meta http-equiv=refresh>");

    return { chunk: "", nextPos: parsed.end };
  }

  const tagChunk = sanitizeTagAttributes(
    parsed,
    input.slice(lt, parsed.end),
    tracker,
    passExternal
  );

  if (
    RAW_TEXT_TAGS.has(parsed.lowerTagName) &&
    (!parsed.selfClosing || ignoresSelfClosing)
  ) {
    const rawEnd = findRawTextElementEnd(
      input,
      parsed.end,
      parsed.lowerTagName
    );

    return {
      chunk: `${tagChunk}${input.slice(parsed.end, rawEnd)}`,
      nextPos: rawEnd,
    };
  }

  return { chunk: tagChunk, nextPos: parsed.end };
};

const sanitizeMarkupPass = (
  input: string,
  lower: string,
  tracker: SanitizeTracker,
  passExternal: ExternalImagePassTracker,
  depth: number
) => {
  const parts: string[] = [];
  let pos = 0;

  while (pos < input.length) {
    const lt = input.indexOf("<", pos);

    if (lt === -1) {
      parts.push(input.slice(pos));
      break;
    }

    if (lt > pos) {
      parts.push(input.slice(pos, lt));
    }

    if (input.startsWith("<!--", lt)) {
      const comment = consumeComment(
        input,
        lower,
        lt,
        tracker,
        passExternal,
        depth,
        sanitizeMarkupPass
      );

      parts.push(comment.chunk);
      pos = comment.nextPos;
      continue;
    }

    if (input[lt + 1] === "!" || input[lt + 1] === "?") {
      const gt = input.indexOf(">", lt + 2);
      const end = gt === -1 ? input.length : gt + 1;

      parts.push(input.slice(lt, end));
      pos = end;
      continue;
    }

    if (input[lt + 1] === "/") {
      const closed = consumeClosingTag(input, lt, tracker);

      parts.push(closed.chunk);
      pos = closed.nextPos;
      continue;
    }

    const opened = consumeOpeningTag(input, lt, tracker, passExternal);

    parts.push(opened.chunk);
    pos = opened.nextPos;
  }

  return parts.join("");
};

const sanitizeMarkupFixedPoint = (
  input: string,
  tracker: SanitizeTracker,
  replaceExternalImages: boolean
) => {
  let current = input;

  for (let pass = 0; pass < MAX_SANITIZE_PASSES; pass += 1) {
    const passExternal: ExternalImagePassTracker = {
      externalImageCount: 0,
      externalVendors: new Set(),
    };

    const lower = toAsciiLower(current);
    const next = sanitizeMarkupPass(current, lower, tracker, passExternal, 0);

    if (next === current) {
      if (replaceExternalImages) {
        tracker.externalImageCount = passExternal.externalImageCount;
        tracker.externalVendors.clear();

        for (const vendor of passExternal.externalVendors) {
          tracker.externalVendors.add(vendor);
        }
      }

      return { ok: true as const, output: current };
    }

    current = next;
  }

  return {
    detail:
      "Template markup could not be safely sanitized (excessively nested unsafe tags).",
    ok: false as const,
  };
};

const extractInnerTagText = (
  input: string,
  targetTagNames: readonly string[]
) => {
  const wanted = new Set(targetTagNames);
  let pos = 0;

  while (pos < input.length) {
    const lt = input.indexOf("<", pos);

    if (lt === -1) {
      return null;
    }

    if (input.startsWith("<!--", lt)) {
      pos = findHtmlCommentEnd(input, lt);
      continue;
    }

    const parsed = parseOpeningTag(input, lt);

    if (parsed === null) {
      pos = lt + 1;
      continue;
    }

    if (wanted.has(parsed.lowerTagName) && !parsed.selfClosing) {
      const { closeEnd, closeStart } = findClosingTagSpan(
        input,
        parsed.end,
        parsed.lowerTagName,
        false
      );

      const rawInner =
        closeStart >= parsed.end
          ? input.slice(parsed.end, closeStart)
          : input.slice(parsed.end, closeEnd);

      const text = normalizeSingleLine(rawInner);

      if (text.length > 0) {
        return text;
      }

      pos = closeEnd;
      continue;
    }

    pos = parsed.end;
  }

  return null;
};

const stripAllTags = (fragment: string) => {
  const parts: string[] = [];
  let pos = 0;

  while (pos < fragment.length) {
    const lt = fragment.indexOf("<", pos);

    if (lt === -1) {
      parts.push(fragment.slice(pos));
      break;
    }

    if (lt > pos) {
      parts.push(fragment.slice(pos, lt));
    }

    const gt = fragment.indexOf(">", lt + 1);

    if (gt === -1) {
      break;
    }

    pos = gt + 1;
  }

  return parts.join(" ");
};

const isHiddenPreheaderTag = (parsed: {
  readonly attributes: readonly ParsedAttribute[];
  readonly lowerTagName: string;
}) => {
  if (parsed.lowerTagName !== "div" && parsed.lowerTagName !== "span") {
    return false;
  }

  for (const attr of parsed.attributes) {
    if (attr.lowerName === "data-mailquilt-preheader") {
      return true;
    }

    if (attr.lowerName === "class") {
      const lowerClass = attr.rawValue.toLowerCase();

      if (
        lowerClass.includes("mcnpreviewtext") ||
        lowerClass.includes("preheader") ||
        lowerClass.includes("preview-text")
      ) {
        return true;
      }
    }

    if (attr.lowerName === "style") {
      const compactStyle = stripControlAndWhitespace(
        attr.rawValue
      ).toLowerCase();

      if (
        compactStyle.includes("display:none") &&
        (compactStyle.includes("max-height:0") ||
          compactStyle.includes("overflow:hidden") ||
          compactStyle.includes("font-size:1px") ||
          compactStyle.includes("opacity:0"))
      ) {
        return true;
      }
    }
  }

  return false;
};

const extractPreheaderText = (input: string, format: TemplateImportFormat) => {
  if (format === "mjml") {
    const mjPreview = extractInnerTagText(input, ["mj-preview"]);

    if (mjPreview !== null) {
      return mjPreview;
    }
  }

  const lower = toAsciiLower(input);
  const bodyIdx = lower.indexOf("<body");
  let pos = bodyIdx === -1 ? 0 : bodyIdx;
  let inspectedTags = 0;

  while (pos < input.length && inspectedTags < 16) {
    const lt = input.indexOf("<", pos);

    if (lt === -1) {
      break;
    }

    if (input.startsWith("<!--", lt)) {
      pos = findHtmlCommentEnd(input, lt);
      continue;
    }

    const parsed = parseOpeningTag(input, lt);

    if (parsed === null) {
      pos = lt + 1;
      continue;
    }

    inspectedTags += 1;

    if (isHiddenPreheaderTag(parsed) && !parsed.selfClosing) {
      const { closeEnd, closeStart } = findClosingTagSpan(
        input,
        parsed.end,
        parsed.lowerTagName,
        true
      );

      const inner =
        closeStart >= parsed.end
          ? input.slice(parsed.end, closeStart)
          : input.slice(parsed.end, closeEnd);

      const text = normalizeSingleLine(stripAllTags(inner));

      if (text.length > 0) {
        return text;
      }
    }

    pos = parsed.end;
  }

  return null;
};

const MAILCHIMP_MARKERS = [
  "mc:edit",
  "mcnpreviewtext",
  "mcusercontent.com",
  "gallery.mailchimp.com",
  "cdn-images.mailchimp.com",
] as const;

const KLAVIYO_MARKERS = [
  "person.first_name",
  "person.last_name",
  "person.email",
  "person|lookup:",
  "person | lookup:",
  "organization.full_address",
  "{% unsubscribe",
  "{% manage_preferences",
  "{% catalog",
  "d3k81ch9hvuctc.cloudfront.net",
  "static.klaviyo.com",
] as const;

const detectImportPlatform = (source: string, hint: TemplateImportPlatform) => {
  if (hint !== "auto") {
    return hint satisfies TemplateImportDetectedPlatform;
  }

  const lower = source.toLowerCase();
  let mailchimpScore = 0;
  let klaviyoScore = 0;

  if (source.includes("*|") && source.includes("|*")) {
    mailchimpScore += 3;
  }

  if (MAILCHIMP_MARKERS.some((marker) => lower.includes(marker))) {
    mailchimpScore += 2;
  }

  if (KLAVIYO_MARKERS.some((marker) => lower.includes(marker))) {
    klaviyoScore += 3;
  }

  if (lower.includes("|default:'") || lower.includes('|default:"')) {
    klaviyoScore += 1;
  }

  if (mailchimpScore === 0 && klaviyoScore === 0) {
    return "generic" as const;
  }

  return mailchimpScore >= klaviyoScore
    ? ("mailchimp" as const)
    : ("klaviyo" as const);
};

interface ConversionTracker {
  readonly complianceTags: Set<string>;
  convertedTagCount: number;
  readonly unsupportedTags: Set<string>;
}

const mapMailchimpFieldName = (rawField: string) => {
  const upper = rawField.trim().toUpperCase();
  const mapped = MAILCHIMP_FIELD_MAP.get(upper);

  if (mapped !== undefined) {
    return mapped;
  }

  if (!SIMPLE_IDENTIFIER.test(upper)) {
    return null;
  }

  return upper.toLowerCase();
};

const escapeLiquidDoubleQuoted = (value: string) =>
  value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

const stripOptionalQuotes = (value: string) => {
  const trimmed = value.trim();

  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
};

const convertMailchimpConditional = (
  keyword: "ELSEIF" | "IF" | "IFNOT",
  expression: string
) => {
  const trimmed = expression.trim();

  if (trimmed.length === 0 || trimmed.includes(":")) {
    return null;
  }

  const liquidKeyword = keyword === "ELSEIF" ? "elsif" : "if";
  const neqIdx = trimmed.indexOf("!=");

  if (neqIdx !== -1) {
    const field = mapMailchimpFieldName(trimmed.slice(0, neqIdx));
    const value = stripOptionalQuotes(trimmed.slice(neqIdx + 2));

    if (field === null) {
      return null;
    }

    const op = keyword === "IFNOT" ? "==" : "!=";

    return `{% ${liquidKeyword} ${field} ${op} "${escapeLiquidDoubleQuoted(value)}" %}`;
  }

  const eqIdx = trimmed.indexOf("=");

  if (eqIdx !== -1) {
    const field = mapMailchimpFieldName(trimmed.slice(0, eqIdx));
    const valueStart = trimmed[eqIdx + 1] === "=" ? eqIdx + 2 : eqIdx + 1;
    const value = stripOptionalQuotes(trimmed.slice(valueStart));

    if (field === null) {
      return null;
    }

    const op = keyword === "IFNOT" ? "!=" : "==";

    return `{% ${liquidKeyword} ${field} ${op} "${escapeLiquidDoubleQuoted(value)}" %}`;
  }

  const field = mapMailchimpFieldName(trimmed);

  if (field === null) {
    return null;
  }

  return keyword === "IFNOT"
    ? `{% if not ${field} %}`
    : `{% ${liquidKeyword} ${field} %}`;
};

const MAILCHIMP_CONDITIONAL_PREFIXES = [
  ["IF:", "IF"],
  ["IFNOT:", "IFNOT"],
  ["ELSEIF:", "ELSEIF"],
] as const;

const MAILCHIMP_MODIFIER_PREFIXES = [
  ["TITLE:", "capitalize"],
  ["UPPER:", "upcase"],
  ["LOWER:", "downcase"],
] as const;

const tryConvertMailchimpPrefixTag = (trimmed: string, upper: string) => {
  for (const [prefix, keyword] of MAILCHIMP_CONDITIONAL_PREFIXES) {
    if (upper.startsWith(prefix)) {
      return {
        converted: convertMailchimpConditional(
          keyword,
          trimmed.slice(prefix.length)
        ),
        matched: true,
      };
    }
  }

  for (const [prefix, filter] of MAILCHIMP_MODIFIER_PREFIXES) {
    if (upper.startsWith(prefix)) {
      const field = mapMailchimpFieldName(trimmed.slice(prefix.length));

      return {
        converted: field === null ? null : `{{ ${field} | ${filter} }}`,
        matched: true,
      };
    }
  }

  return { converted: null, matched: false };
};

const isUnsupportedMailchimpName = (upper: string) =>
  upper.includes(":") ||
  upper.startsWith("MC_") ||
  upper === "ARCHIVE" ||
  upper === "FORWARD";

const convertSingleMailchimpTag = (
  rawInner: string,
  fullTag: string,
  tracker: ConversionTracker
) => {
  const trimmed = rawInner.trim();
  const upper = trimmed.toUpperCase();

  if (MAILCHIMP_COMPLIANCE_TAGS.has(upper)) {
    tracker.complianceTags.add(fullTag);

    return MAILCHIMP_LINK_COMPLIANCE_TAGS.has(upper) ? "#" : "";
  }

  if (upper === "ELSE:" || upper === "ELSE") {
    tracker.convertedTagCount += 1;

    return "{% else %}";
  }

  if (upper === "END:IF" || upper === "ENDIF") {
    tracker.convertedTagCount += 1;

    return "{% endif %}";
  }

  const prefixed = tryConvertMailchimpPrefixTag(trimmed, upper);

  if (prefixed.matched) {
    if (prefixed.converted !== null) {
      tracker.convertedTagCount += 1;

      return prefixed.converted;
    }

    tracker.unsupportedTags.add(fullTag);

    return fullTag;
  }

  if (isUnsupportedMailchimpName(upper)) {
    tracker.unsupportedTags.add(fullTag);

    return fullTag;
  }

  const mappedField = mapMailchimpFieldName(trimmed);

  if (mappedField !== null) {
    tracker.convertedTagCount += 1;

    return `{{ ${mappedField} }}`;
  }

  tracker.unsupportedTags.add(fullTag);

  return fullTag;
};

const convertMailchimpTags = (input: string, tracker: ConversionTracker) => {
  if (!input.includes("*|")) {
    return input;
  }

  const parts: string[] = [];
  let pos = 0;

  while (pos < input.length) {
    const open = input.indexOf("*|", pos);

    if (open === -1) {
      parts.push(input.slice(pos));
      break;
    }

    if (open > pos) {
      parts.push(input.slice(pos, open));
    }

    const close = input.indexOf("|*", open + 2);

    if (close === -1 || close - open > MAX_MAILCHIMP_TAG_LENGTH) {
      parts.push("*|");
      pos = open + 2;
      continue;
    }

    const rawInner = input.slice(open + 2, close);

    if (
      rawInner.includes("\n") ||
      rawInner.includes("\r") ||
      rawInner.includes("*|")
    ) {
      parts.push("*|");
      pos = open + 2;
      continue;
    }

    const fullTag = input.slice(open, close + 2);

    parts.push(convertSingleMailchimpTag(rawInner, fullTag, tracker));
    pos = close + 2;
  }

  return parts.join("");
};

const splitOutsideQuotes = (input: string, delimiter: string) => {
  const parts: string[] = [];
  let start = 0;
  let quote: string | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (quote !== null) {
      if (ch === "\\" && i + 1 < input.length) {
        i += 1;
        continue;
      }

      if (ch === quote) {
        quote = null;
      }

      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }

    if (ch === delimiter) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }

  parts.push(input.slice(start));

  return parts;
};

const unquoteStringArg = (raw: string) => {
  const trimmed = raw.trim();

  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith('"') && trimmed.endsWith('"')))
  ) {
    const inner = trimmed.slice(1, -1);

    return inner.replaceAll("\\'", "'").replaceAll('\\"', '"');
  }

  return null;
};

const KLAVIYO_FILTER_RENAMES = new Map<string, string>([
  ["lower", "downcase"],
  ["title", "capitalize"],
  ["upper", "upcase"],
]);

const normalizeKlaviyoFieldKey = (rawField: string) => {
  const trimmed = rawField.trim();

  if (!SIMPLE_FIELD_KEY.test(trimmed)) {
    return null;
  }

  const normalized = trimmed.toLowerCase().replaceAll("-", "_");

  return SIMPLE_IDENTIFIER.test(normalized) ? normalized : null;
};

const resolveKlaviyoBaseExpr = (
  baseRaw: string,
  baseLower: string,
  segments: readonly string[]
) => {
  if (baseLower.startsWith("person.")) {
    const fieldName = normalizeKlaviyoFieldKey(baseRaw.slice("person.".length));

    if (fieldName === null) {
      return null;
    }

    return {
      baseExpr: fieldName,
      changed: true,
      filterStartIndex: 1,
    };
  }

  if (baseLower === "person" && segments.length > 1) {
    const firstFilter = (segments[1] ?? "").trim();
    const colonIdx = firstFilter.indexOf(":");

    if (
      colonIdx === -1 ||
      firstFilter.slice(0, colonIdx).trim().toLowerCase() !== "lookup"
    ) {
      return null;
    }

    const lookupArg = unquoteStringArg(firstFilter.slice(colonIdx + 1));

    if (lookupArg === null) {
      return null;
    }

    const fieldName = normalizeKlaviyoFieldKey(lookupArg);

    if (fieldName === null) {
      return null;
    }

    return {
      baseExpr: fieldName,
      changed: true,
      filterStartIndex: 2,
    };
  }

  return { baseExpr: baseRaw, changed: false, filterStartIndex: 1 };
};

const normalizeKlaviyoFilters = (
  segments: readonly string[],
  startIndex: number
) => {
  const normalizedFilters: string[] = [];
  let changed = false;

  for (let i = startIndex; i < segments.length; i += 1) {
    const rawFilter = (segments[i] ?? "").trim();

    if (rawFilter.length === 0) {
      continue;
    }

    const colonIdx = rawFilter.indexOf(":");

    const rawName = (colonIdx === -1 ? rawFilter : rawFilter.slice(0, colonIdx))
      .trim()
      .toLowerCase();

    const rawArg =
      colonIdx === -1 ? null : rawFilter.slice(colonIdx + 1).trim();

    const renamed = KLAVIYO_FILTER_RENAMES.get(rawName);
    const filterName = renamed ?? rawName;

    if (renamed !== undefined) {
      changed = true;
    }

    if (!KNOWN_LIQUID_FILTERS.has(filterName)) {
      return null;
    }

    if (filterName === "default" && rawArg !== null) {
      const quoted = unquoteStringArg(rawArg);

      normalizedFilters.push(
        quoted === null
          ? `default: ${rawArg}`
          : `default: "${escapeLiquidDoubleQuoted(quoted)}"`
      );
      changed = true;
      continue;
    }

    normalizedFilters.push(
      rawArg === null ? filterName : `${filterName}: ${rawArg}`
    );
  }

  return { changed, normalizedFilters };
};

interface LiquidTrimMarkers {
  readonly trimLeft: boolean;
  readonly trimRight: boolean;
}

const convertKlaviyoOutputTag = (
  rawInner: string,
  fullTag: string,
  trim: LiquidTrimMarkers,
  tracker: ConversionTracker
) => {
  const segments = splitOutsideQuotes(rawInner.trim(), "|");
  const baseRaw = (segments[0] ?? "").trim();

  if (baseRaw.length === 0) {
    return fullTag;
  }

  const baseLower = baseRaw.toLowerCase();

  if (KLAVIYO_COMPLIANCE_OUTPUTS.has(baseLower)) {
    tracker.complianceTags.add(fullTag);

    return "";
  }

  if (
    baseLower.startsWith("organization.") ||
    baseLower.startsWith("feeds.") ||
    baseLower.startsWith("catalog_item.")
  ) {
    tracker.unsupportedTags.add(fullTag);

    return fullTag;
  }

  const resolvedBase = resolveKlaviyoBaseExpr(baseRaw, baseLower, segments);

  if (resolvedBase === null) {
    tracker.unsupportedTags.add(fullTag);

    return fullTag;
  }

  const filters = normalizeKlaviyoFilters(
    segments,
    resolvedBase.filterStartIndex
  );

  if (filters === null) {
    if (
      !resolvedBase.changed &&
      segments.length === 2 &&
      unquoteStringArg(segments[1] ?? "") !== null
    ) {
      return fullTag;
    }

    tracker.unsupportedTags.add(fullTag);

    return fullTag;
  }

  const openDelim = trim.trimLeft ? "{{-" : "{{";
  const closeDelim = trim.trimRight ? "-}}" : "}}";

  const rebuilt =
    filters.normalizedFilters.length === 0
      ? `${openDelim} ${resolvedBase.baseExpr} ${closeDelim}`
      : `${openDelim} ${resolvedBase.baseExpr} | ${filters.normalizedFilters.join(" | ")} ${closeDelim}`;

  if ((resolvedBase.changed || filters.changed) && rebuilt !== fullTag) {
    tracker.convertedTagCount += 1;

    return rebuilt;
  }

  return fullTag;
};

const scanQuotedLiteralEnd = (expr: string, start: number) => {
  const quote = expr[start];

  if (quote !== '"' && quote !== "'") {
    return -1;
  }

  let pos = start + 1;

  while (pos < expr.length) {
    const ch = expr[pos];

    if (ch === "\\" && pos + 1 < expr.length) {
      pos += 2;
      continue;
    }

    if (ch === quote) {
      return pos + 1;
    }

    pos += 1;
  }

  return -1;
};

const tryParsePersonLookupInCondition = (
  expr: string,
  lowerExpr: string,
  afterPerson: number
) => {
  let pos = skipHtmlSpaces(expr, afterPerson);

  if (expr[pos] !== "|") {
    return null;
  }

  pos = skipHtmlSpaces(expr, pos + 1);

  if (!lowerExpr.startsWith("lookup", pos)) {
    return { kind: "unsupported" as const };
  }

  pos = skipHtmlSpaces(expr, pos + 6);

  if (expr[pos] !== ":") {
    return { kind: "unsupported" as const };
  }

  pos = skipHtmlSpaces(expr, pos + 1);

  const quoteEnd = scanQuotedLiteralEnd(expr, pos);

  if (quoteEnd === -1) {
    return { kind: "unsupported" as const };
  }

  const rawKey = unquoteStringArg(expr.slice(pos, quoteEnd));
  const fieldName = rawKey === null ? null : normalizeKlaviyoFieldKey(rawKey);

  if (fieldName === null) {
    return { kind: "unsupported" as const };
  }

  return { end: quoteEnd, fieldName, kind: "converted" as const };
};

const tryRewritePersonRefAt = (
  expr: string,
  lowerExpr: string,
  pos: number
) => {
  if (
    !lowerExpr.startsWith("person", pos) ||
    (pos > 0 && isTagNameChar(expr[pos - 1] ?? ""))
  ) {
    return null;
  }

  const afterPerson = pos + 6;

  if (expr[afterPerson] === ".") {
    let end = afterPerson + 1;

    while (
      end < expr.length &&
      (isAsciiLetterCode(expr.codePointAt(end) ?? 0) ||
        isAsciiDigitCode(expr.codePointAt(end) ?? 0) ||
        expr[end] === "_" ||
        expr[end] === "-")
    ) {
      end += 1;
    }

    const fieldName = normalizeKlaviyoFieldKey(
      expr.slice(afterPerson + 1, end)
    );

    return fieldName === null
      ? { kind: "unsupported" as const }
      : { end, fieldName, kind: "converted" as const };
  }

  if (isTagNameChar(expr[afterPerson] ?? "")) {
    return null;
  }

  return tryParsePersonLookupInCondition(expr, lowerExpr, afterPerson);
};

const rewritePersonRefsInCondition = (expr: string) => {
  const lowerExpr = toAsciiLower(expr);
  let out = "";
  let pos = 0;
  let changed = false;
  let unsupported = false;

  while (pos < expr.length) {
    const ch = expr[pos];

    if (ch === '"' || ch === "'") {
      const quoteEnd = scanQuotedLiteralEnd(expr, pos);

      if (quoteEnd === -1) {
        out += expr.slice(pos);
        break;
      }

      out += expr.slice(pos, quoteEnd);
      pos = quoteEnd;
      continue;
    }

    const rewritten = tryRewritePersonRefAt(expr, lowerExpr, pos);

    if (rewritten !== null) {
      if (rewritten.kind === "converted") {
        out += rewritten.fieldName;
        pos = rewritten.end;
        changed = true;
        continue;
      }

      unsupported = true;
    }

    out += ch ?? "";
    pos += 1;
  }

  return { changed, unsupported, value: out };
};

const convertKlaviyoStatementTag = (
  rawInner: string,
  fullTag: string,
  trim: LiquidTrimMarkers,
  tracker: ConversionTracker
) => {
  const trimmed = rawInner.trim();

  if (trimmed.length === 0) {
    return fullTag;
  }

  let spaceIdx = 0;

  while (
    spaceIdx < trimmed.length &&
    !isHtmlWhitespace(trimmed[spaceIdx] ?? "")
  ) {
    spaceIdx += 1;
  }

  const keyword = trimmed.slice(0, spaceIdx).toLowerCase();
  const rest = trimmed.slice(spaceIdx).trim();

  if (KLAVIYO_COMPLIANCE_STATEMENTS.has(keyword)) {
    tracker.complianceTags.add(fullTag);

    return keyword.endsWith("_link") ? "#" : "";
  }

  const openDelim = trim.trimLeft ? "{%-" : "{%";
  const closeDelim = trim.trimRight ? "-%}" : "%}";

  if (keyword === "elif") {
    const rewritten = rewritePersonRefsInCondition(rest);

    if (rewritten.unsupported) {
      tracker.unsupportedTags.add(fullTag);

      return fullTag;
    }

    tracker.convertedTagCount += 1;

    return `${openDelim} elsif ${rewritten.value} ${closeDelim}`;
  }

  if (keyword === "if" || keyword === "elsif") {
    const rewritten = rewritePersonRefsInCondition(rest);

    if (rewritten.unsupported) {
      tracker.unsupportedTags.add(fullTag);

      return fullTag;
    }

    if (rewritten.changed) {
      tracker.convertedTagCount += 1;

      return `${openDelim} ${keyword} ${rewritten.value} ${closeDelim}`;
    }

    return fullTag;
  }

  if (MAILQUILT_LIQUID_STATEMENTS.has(keyword)) {
    return fullTag;
  }

  tracker.unsupportedTags.add(fullTag);

  return fullTag;
};

const findKlaviyoTagClose = (
  input: string,
  start: number,
  closeDelimiter: string
) => {
  let quote: '"' | "'" | null = null;
  const maxPos = Math.min(input.length - 1, start + MAX_KLAVIYO_TAG_LENGTH);

  for (let i = start; i < maxPos; i += 1) {
    const ch = input[i];

    if (quote !== null) {
      if (ch === "\\" && i + 1 < input.length) {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }

      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === closeDelimiter[0] && input[i + 1] === closeDelimiter[1]) {
      return i;
    }
  }

  return -1;
};

const convertKlaviyoTags = (input: string, tracker: ConversionTracker) => {
  if (!input.includes("{{") && !input.includes("{%")) {
    return input;
  }

  const parts: string[] = [];
  let pos = 0;

  while (pos < input.length) {
    const nextOut = input.indexOf("{{", pos);
    const nextStmt = input.indexOf("{%", pos);
    let open = -1;
    let isOutput = false;

    if (nextOut !== -1 && (nextStmt === -1 || nextOut < nextStmt)) {
      open = nextOut;
      isOutput = true;
    } else if (nextStmt !== -1) {
      open = nextStmt;
      isOutput = false;
    }

    if (open === -1) {
      parts.push(input.slice(pos));
      break;
    }

    if (open > pos) {
      parts.push(input.slice(pos, open));
    }

    const closeDelimiter = isOutput ? "}}" : "%}";
    const close = findKlaviyoTagClose(input, open + 2, closeDelimiter);

    if (close === -1 || close - open > MAX_KLAVIYO_TAG_LENGTH) {
      parts.push(input.slice(open, open + 2));
      pos = open + 2;
      continue;
    }

    const rawInner = input.slice(open + 2, close);
    const fullTag = input.slice(open, close + 2);

    if (rawInner.includes("\n") || rawInner.includes("\r")) {
      parts.push(fullTag);
      pos = close + 2;
      continue;
    }

    const trimLeft = rawInner.startsWith("-");
    const afterLeft = trimLeft ? rawInner.slice(1) : rawInner;
    const trimRight = afterLeft.endsWith("-");
    const cleanInner = trimRight ? afterLeft.slice(0, -1) : afterLeft;
    const trim = { trimLeft, trimRight };

    const converted = isOutput
      ? convertKlaviyoOutputTag(cleanInner, fullTag, trim, tracker)
      : convertKlaviyoStatementTag(cleanInner, fullTag, trim, tracker);

    parts.push(converted);
    pos = close + 2;
  }

  return parts.join("");
};

const extractMjmlTagInner = (
  mjml: string,
  endOfOpen: number,
  tagName: string
) => {
  const { closeEnd, closeStart } = findClosingTagSpan(
    mjml,
    endOfOpen,
    tagName,
    false
  );

  return {
    inner:
      closeStart >= endOfOpen ? mjml.slice(endOfOpen, closeStart).trim() : "",
    nextPos: closeEnd,
  };
};

const renderSingleMjmlBlock = (
  mjml: string,
  parsed: {
    readonly attributes: readonly ParsedAttribute[];
    readonly end: number;
    readonly lowerTagName: string;
    readonly selfClosing: boolean;
  }
) => {
  if (
    (parsed.lowerTagName === "mj-text" || parsed.lowerTagName === "mj-raw") &&
    !parsed.selfClosing
  ) {
    const extracted = extractMjmlTagInner(
      mjml,
      parsed.end,
      parsed.lowerTagName
    );

    return {
      block:
        extracted.inner.length > 0
          ? `<tr><td style="padding:8px 24px;">${extracted.inner}</td></tr>`
          : null,
      nextPos: extracted.nextPos,
    };
  }

  if (parsed.lowerTagName === "mj-button" && !parsed.selfClosing) {
    const extracted = extractMjmlTagInner(mjml, parsed.end, "mj-button");

    const hrefAttr = parsed.attributes.find(
      (attr) => attr.lowerName === "href"
    );

    const href = decodeHtmlCharRefs(hrefAttr?.rawValue ?? "#");

    return {
      block:
        extracted.inner.length > 0
          ? `<tr><td style="padding:12px 24px;"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 20px;background:#111113;color:#ffffff;text-decoration:none;border-radius:6px;">${extracted.inner}</a></td></tr>`
          : null,
      nextPos: extracted.nextPos,
    };
  }

  if (parsed.lowerTagName === "mj-image") {
    const srcAttr = parsed.attributes.find((attr) => attr.lowerName === "src");
    const altAttr = parsed.attributes.find((attr) => attr.lowerName === "alt");

    const src =
      srcAttr === undefined ? "" : decodeHtmlCharRefs(srcAttr.rawValue);

    const alt = decodeHtmlCharRefs(altAttr?.rawValue ?? "");

    return {
      block:
        src.trim().length > 0
          ? `<tr><td style="padding:8px 24px;"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" style="max-width:100%;height:auto;display:block;" /></td></tr>`
          : null,
      nextPos: parsed.end,
    };
  }

  if (parsed.lowerTagName === "mj-divider") {
    return {
      block:
        '<tr><td style="padding:12px 24px;"><hr style="border:0;border-top:1px solid #e4e4e7;" /></td></tr>',
      nextPos: parsed.end,
    };
  }

  return { block: null, nextPos: parsed.end };
};

const renderFallbackHtmlFromMjml = (mjml: string) => {
  const blocks: string[] = [];
  let pos = 0;

  while (pos < mjml.length) {
    const lt = mjml.indexOf("<", pos);

    if (lt === -1) {
      break;
    }

    if (mjml.startsWith("<!--", lt)) {
      pos = findHtmlCommentEnd(mjml, lt);
      continue;
    }

    const parsed = parseOpeningTag(mjml, lt);

    if (parsed === null) {
      pos = lt + 1;
      continue;
    }

    const rendered = renderSingleMjmlBlock(mjml, parsed);

    if (rendered.block !== null) {
      blocks.push(rendered.block);
    }

    pos = rendered.nextPos;
  }

  const bodyRows =
    blocks.length > 0
      ? blocks.join("\n")
      : '<tr><td style="padding:24px;"><p>Imported MJML template</p></td></tr>';

  return `<!doctype html><html><body style="margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0">${bodyRows}</table></td></tr></table></body></html>`;
};

const PLATFORM_DISPLAY_LABELS: Record<TemplateImportDetectedPlatform, string> =
  {
    generic: "Legacy",
    klaviyo: "Klaviyo",
    mailchimp: "Mailchimp",
  };

const buildImportWarnings = (options: {
  readonly complianceTags: ReadonlySet<string>;
  readonly detectedPlatform: TemplateImportDetectedPlatform;
  readonly externalImageCount: number;
  readonly externalVendors: ReadonlySet<"Klaviyo" | "Mailchimp">;
  readonly preheader: string | null;
  readonly strippedElementCount: number;
  readonly strippedLabels: ReadonlySet<string>;
  readonly unsupportedTags: ReadonlySet<string>;
  readonly usedFallbackMjmlHtml: boolean;
}) => {
  const warnings: TemplateImportWarning[] = [];

  if (options.strippedElementCount > 0) {
    const sample = [...options.strippedLabels].slice(0, 6).join(", ");

    const noun =
      options.strippedElementCount === 1
        ? "unsafe element or attribute"
        : "unsafe elements or attributes";

    warnings.push(
      new TemplateImportWarning({
        code: "sanitized_content",
        message: `Stripped ${options.strippedElementCount} ${noun} (${sample}) for email safety.`,
        severity: "warning",
        tag: null,
      })
    );
  }

  if (options.complianceTags.size > 0) {
    const tagList = [...options.complianceTags].slice(0, 5).join(", ");
    const platformLabel = PLATFORM_DISPLAY_LABELS[options.detectedPlatform];
    const [firstTag] = options.complianceTags;
    const message = `${platformLabel} footer tags detected (${tagList}). Mailquilt appends compliant unsubscribe, preferences, and Organization postal-address footers automatically, so review or remove the legacy footer block.`;

    warnings.push(
      new TemplateImportWarning({
        code: "compliance_footer",
        message,
        severity: "warning",
        tag: firstTag ?? null,
      })
    );
  }

  if (options.externalImageCount > 0) {
    const vendorList: string[] = [];

    if (options.externalVendors.has("Klaviyo")) {
      vendorList.push("Klaviyo");
    }

    if (options.externalVendors.has("Mailchimp")) {
      vendorList.push("Mailchimp");
    }

    const vendorText =
      vendorList.length > 0 ? vendorList.join("/") : "Mailchimp/Klaviyo";

    const noun =
      options.externalImageCount === 1
        ? "external image is"
        : "external images are";

    const pronoun = options.externalImageCount === 1 ? "it" : "them";

    warnings.push(
      new TemplateImportWarning({
        code: "external_images",
        message: `${options.externalImageCount} ${noun} still hosted on ${vendorText}. Re-upload ${pronoun} to Mailquilt Images before closing your old account.`,
        severity: "warning",
        tag: null,
      })
    );
  }

  for (const tag of options.unsupportedTags) {
    warnings.push(
      new TemplateImportWarning({
        code: "unsupported_tag",
        message: `Unrecognized vendor tag ${tag} was left unchanged. Replace or remove it before sending.`,
        severity: "warning",
        tag,
      })
    );
  }

  if (options.preheader !== null) {
    warnings.push(
      new TemplateImportWarning({
        code: "preheader_extracted",
        message: `Detected hidden preheader text: "${options.preheader}". You can paste it into a Campaign’s Preheader field when sending.`,
        severity: "info",
        tag: null,
      })
    );
  }

  if (options.usedFallbackMjmlHtml) {
    warnings.push(
      new TemplateImportWarning({
        code: "mjml_fallback_html",
        message:
          "Generated a simplified HTML preview for this MJML import. Open and save the template in Mailquilt’s MJML editor to compile full responsive email tables.",
        severity: "info",
        tag: null,
      })
    );
  }

  return warnings;
};

interface ImportTemplateSourceInput {
  readonly compiledHtml?: string | null | undefined;
  readonly format: TemplateImportFormat;
  readonly name?: string | null | undefined;
  readonly platform?: TemplateImportPlatform | undefined;
  readonly source: string;
  readonly subject?: string | null | undefined;
}

/** Result of `importTemplateSource`: either a ready-to-save report or a validation failure detail. */
export type ImportTemplateSourceOutcome =
  | { readonly ok: true; readonly report: TemplateImportReport }
  | { readonly detail: string; readonly ok: false };

const isPlaceholderMetadata = (value: string) => {
  const upper = value.trim().toUpperCase();

  return (
    upper === "*|MC:SUBJECT|*" ||
    upper === "*|MC_PREVIEW_TEXT|*" ||
    upper === "{{ SUBJECT }}"
  );
};

const convertMetadataText = (
  text: string,
  shouldConvertMailchimp: boolean,
  shouldConvertKlaviyo: boolean
) => {
  const noopTracker: ConversionTracker = {
    complianceTags: new Set(),
    convertedTagCount: 0,
    unsupportedTags: new Set(),
  };

  let out = text;

  if (shouldConvertMailchimp) {
    out = convertMailchimpTags(out, noopTracker);
  }

  if (shouldConvertKlaviyo) {
    out = convertKlaviyoTags(out, noopTracker);
  }

  return out.trim();
};

const resolveImportName = (
  providedName: string,
  extractedTitle: string | null
) => {
  if (providedName.length > 0) {
    return truncateCodePoints(providedName, MAX_IMPORT_NAME_LENGTH);
  }

  if (extractedTitle !== null && extractedTitle.length > 0) {
    return truncateCodePoints(extractedTitle, MAX_IMPORT_NAME_LENGTH);
  }

  return DEFAULT_IMPORT_NAME;
};

const resolveImportSubject = (
  providedSubject: string,
  extractedTitle: string | null
) => {
  if (providedSubject.length > 0) {
    return truncateCodePoints(providedSubject, MAX_CAMPAIGN_SUBJECT_LENGTH);
  }

  if (extractedTitle !== null && extractedTitle.length > 0) {
    return truncateCodePoints(extractedTitle, MAX_CAMPAIGN_SUBJECT_LENGTH);
  }

  return null;
};

const validateImportInputBounds = (input: ImportTemplateSourceInput) => {
  const rawSource = input.source;

  if (rawSource.includes("\0")) {
    return "Template source must not contain NUL characters.";
  }

  if (rawSource.trim().length === 0) {
    return "Paste or upload HTML or MJML source to import.";
  }

  const maxSourceBytes =
    input.format === "html"
      ? MAX_CAMPAIGN_HTML_BYTES
      : MAX_TEMPLATE_SOURCE_BYTES;

  if (campaignHtmlBytes(rawSource) > maxSourceBytes) {
    return input.format === "html"
      ? "The HTML source is too large to import. Keep it under 256 KB."
      : "The MJML source is too large to import. Keep it under 512 KB.";
  }

  if (input.format === "mjml" && !rawSource.toLowerCase().includes("<mjml")) {
    return "MJML imports must include an <mjml> root element. Switch format to HTML if you are importing an HTML email.";
  }

  return null;
};

const validateConvertedOutputBounds = (html: string, mjml: string | null) => {
  if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
    return "The imported HTML exceeds Mailquilt’s 256 KB limit after conversion. Trim inline markup and try again.";
  }

  if (mjml !== null && campaignHtmlBytes(mjml) > MAX_TEMPLATE_SOURCE_BYTES) {
    return "The imported MJML exceeds Mailquilt’s 512 KB limit after conversion.";
  }

  if (templateContentBytes({ html, mjml }) > MAX_TEMPLATE_CONTENT_BYTES) {
    return "The imported template exceeds Mailquilt’s 900 KB combined content limit.";
  }

  return null;
};

const resolveOutputHtmlAndMjml = (options: {
  readonly compiledHtml: string | null | undefined;
  readonly convertedSource: string;
  readonly format: TemplateImportFormat;
  readonly sanitizeTracker: SanitizeTracker;
  readonly shouldConvertKlaviyo: boolean;
  readonly shouldConvertMailchimp: boolean;
}) => {
  if (options.format === "html") {
    return {
      html: options.convertedSource,
      mjml: null,
      ok: true as const,
      usedFallbackMjmlHtml: false,
    };
  }

  if (
    options.compiledHtml !== undefined &&
    options.compiledHtml !== null &&
    options.compiledHtml.trim().length > 0
  ) {
    const initialCompiled = sanitizeMarkupFixedPoint(
      options.compiledHtml,
      options.sanitizeTracker,
      false
    );

    if (!initialCompiled.ok) {
      return {
        detail: initialCompiled.detail,
        ok: false as const,
      };
    }

    if (initialCompiled.output.trim().length === 0) {
      return {
        detail:
          "Compiled MJML HTML had no safe content remaining after sanitization.",
        ok: false as const,
      };
    }

    const convertedCompiled = convertMetadataText(
      initialCompiled.output,
      options.shouldConvertMailchimp,
      options.shouldConvertKlaviyo
    );

    const finalCompiled =
      convertedCompiled === initialCompiled.output
        ? initialCompiled
        : sanitizeMarkupFixedPoint(
            convertedCompiled,
            options.sanitizeTracker,
            false
          );

    if (!finalCompiled.ok) {
      return {
        detail: finalCompiled.detail,
        ok: false as const,
      };
    }

    if (finalCompiled.output.trim().length === 0) {
      return {
        detail:
          "Compiled MJML HTML had no safe content remaining after sanitization.",
        ok: false as const,
      };
    }

    return {
      html: finalCompiled.output,
      mjml: options.convertedSource,
      ok: true as const,
      usedFallbackMjmlHtml: false,
    };
  }

  const fallbackHtml = renderFallbackHtmlFromMjml(options.convertedSource);

  const sanitizedFallback = sanitizeMarkupFixedPoint(
    fallbackHtml,
    options.sanitizeTracker,
    false
  );

  if (!sanitizedFallback.ok) {
    return {
      detail: sanitizedFallback.detail,
      ok: false as const,
    };
  }

  if (sanitizedFallback.output.trim().length === 0) {
    return {
      detail:
        "No safe email content remained after sanitizing the MJML preview.",
      ok: false as const,
    };
  }

  return {
    html: sanitizedFallback.output,
    mjml: options.convertedSource,
    ok: true as const,
    usedFallbackMjmlHtml: true,
  };
};

const extractImportMetadata = (options: {
  readonly format: TemplateImportFormat;
  readonly sanitizedSource: string;
  readonly shouldConvertKlaviyo: boolean;
  readonly shouldConvertMailchimp: boolean;
}) => {
  const rawTitle = extractInnerTagText(
    options.sanitizedSource,
    options.format === "mjml" ? ["mj-title", "title"] : ["title"]
  );

  const rawPreheader = extractPreheaderText(
    options.sanitizedSource,
    options.format
  );

  const extractedTitle =
    rawTitle !== null && !isPlaceholderMetadata(rawTitle)
      ? convertMetadataText(
          rawTitle,
          options.shouldConvertMailchimp,
          options.shouldConvertKlaviyo
        )
      : null;

  const extractedPreheader =
    rawPreheader !== null && !isPlaceholderMetadata(rawPreheader)
      ? truncateCodePoints(
          convertMetadataText(
            rawPreheader,
            options.shouldConvertMailchimp,
            options.shouldConvertKlaviyo
          ),
          MAX_IMPORT_PREHEADER_LENGTH
        )
      : null;

  return {
    cleanedPreheader:
      extractedPreheader !== null && extractedPreheader.length > 0
        ? extractedPreheader
        : null,
    extractedTitle,
  };
};

/**
 * Pure HTML/MJML template migration importer. Sanitizes unsafe XSS markup
 * while preserving email table layouts, `<style>` blocks, media queries, and
 * MSO conditional comments, converts Mailchimp and Klaviyo merge tags to valid
 * Mailquilt Liquid syntax, flags compliance footer tags and vendor-hosted CDN
 * images, and reports every unsupported vendor tag transparently.
 */
export const importTemplateSource = (input: ImportTemplateSourceInput) => {
  const inputError = validateImportInputBounds(input);

  if (inputError !== null) {
    return {
      detail: inputError,
      ok: false,
    } satisfies ImportTemplateSourceOutcome;
  }

  const platformHint = input.platform ?? "auto";
  const detectedPlatform = detectImportPlatform(input.source, platformHint);

  const sanitizeTracker: SanitizeTracker = {
    externalImageCount: 0,
    externalVendors: new Set(),
    strippedElementCount: 0,
    strippedLabels: new Set(),
  };

  const initialSanitized = sanitizeMarkupFixedPoint(
    input.source,
    sanitizeTracker,
    true
  );

  if (!initialSanitized.ok) {
    return {
      detail: initialSanitized.detail,
      ok: false,
    } satisfies ImportTemplateSourceOutcome;
  }

  const sanitizedSource = initialSanitized.output;

  if (sanitizedSource.trim().length === 0) {
    return {
      detail: "No safe email content remained after stripping unsafe elements.",
      ok: false,
    } satisfies ImportTemplateSourceOutcome;
  }

  const shouldConvertMailchimp =
    platformHint === "mailchimp" ||
    (platformHint === "auto" && sanitizedSource.includes("*|"));

  const shouldConvertKlaviyo =
    platformHint === "klaviyo" ||
    (platformHint === "auto" &&
      (sanitizedSource.includes("{{") || sanitizedSource.includes("{%")));

  const conversionTracker: ConversionTracker = {
    complianceTags: new Set(),
    convertedTagCount: 0,
    unsupportedTags: new Set(),
  };

  let convertedSource = sanitizedSource;

  if (shouldConvertMailchimp) {
    convertedSource = convertMailchimpTags(convertedSource, conversionTracker);
  }

  if (shouldConvertKlaviyo) {
    convertedSource = convertKlaviyoTags(convertedSource, conversionTracker);
  }

  let finalSource = convertedSource;

  if (convertedSource !== sanitizedSource) {
    const postSanitized = sanitizeMarkupFixedPoint(
      convertedSource,
      sanitizeTracker,
      true
    );

    if (!postSanitized.ok) {
      return {
        detail: postSanitized.detail,
        ok: false,
      } satisfies ImportTemplateSourceOutcome;
    }

    finalSource = postSanitized.output;

    if (finalSource.trim().length === 0) {
      return {
        detail:
          "No safe email content remained after stripping unsafe elements.",
        ok: false,
      } satisfies ImportTemplateSourceOutcome;
    }
  }

  const { cleanedPreheader, extractedTitle } = extractImportMetadata({
    format: input.format,
    sanitizedSource,
    shouldConvertKlaviyo,
    shouldConvertMailchimp,
  });

  const resolvedOutput = resolveOutputHtmlAndMjml({
    compiledHtml: input.compiledHtml,
    convertedSource: finalSource,
    format: input.format,
    sanitizeTracker,
    shouldConvertKlaviyo,
    shouldConvertMailchimp,
  });

  if (!resolvedOutput.ok) {
    return {
      detail: resolvedOutput.detail,
      ok: false,
    } satisfies ImportTemplateSourceOutcome;
  }

  const outputError = validateConvertedOutputBounds(
    resolvedOutput.html,
    resolvedOutput.mjml
  );

  if (outputError !== null) {
    return {
      detail: outputError,
      ok: false,
    } satisfies ImportTemplateSourceOutcome;
  }

  const warnings = buildImportWarnings({
    complianceTags: conversionTracker.complianceTags,
    detectedPlatform,
    externalImageCount: sanitizeTracker.externalImageCount,
    externalVendors: sanitizeTracker.externalVendors,
    preheader: cleanedPreheader,
    strippedElementCount: sanitizeTracker.strippedElementCount,
    strippedLabels: sanitizeTracker.strippedLabels,
    unsupportedTags: conversionTracker.unsupportedTags,
    usedFallbackMjmlHtml: resolvedOutput.usedFallbackMjmlHtml,
  });

  const report = new TemplateImportReport({
    convertedTagCount: conversionTracker.convertedTagCount,
    detectedPlatform,
    externalImageCount: sanitizeTracker.externalImageCount,
    format: input.format,
    html: resolvedOutput.html,
    mjml: resolvedOutput.mjml,
    name: resolveImportName((input.name ?? "").trim(), extractedTitle),
    preheader: cleanedPreheader,
    strippedElementCount: sanitizeTracker.strippedElementCount,
    subject: resolveImportSubject((input.subject ?? "").trim(), extractedTitle),
    warnings,
  });

  return { ok: true, report } satisfies ImportTemplateSourceOutcome;
};
