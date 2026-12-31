import { Schema } from "effect";

import { Automation } from "../automations/automation.ts";
import { ImageIdSchema, OrganizationIdSchema } from "../ids.ts";
import type { ImageId, OrganizationId } from "../ids.ts";
import { Segment } from "../segments/segment.ts";
import { isJsonRecord } from "../shared/no-nul-characters.ts";
import type { TemplateDocumentValue } from "../templates/template-document.ts";
import { Template } from "../templates/template.ts";

/** Input payload for cloning a Template, Segment, or Automation into another Organization. */
export const CloneToOrganizationRequest = Schema.Struct({
  targetOrganizationId: OrganizationIdSchema,
}).annotate({ identifier: "CloneToOrganizationRequest" });

const CloneMatchedKindSchema = Schema.Literals([
  "content",
  "list",
  "tag",
  "field",
  "domain",
  "provider",
  "image",
  "locked_region",
  "variable",
]).annotate({ identifier: "CloneMatchedKind" });

const CloneMatchedStatusSchema = Schema.Literals([
  "remapped",
  "copied",
  "preserved",
]).annotate({ identifier: "CloneMatchedStatus" });

const CloneResolutionMatchedItemSchema = Schema.Struct({
  detail: Schema.String,
  kind: CloneMatchedKindSchema,
  label: Schema.String,
  status: CloneMatchedStatusSchema,
}).annotate({ identifier: "CloneResolutionMatchedItem" });

export type CloneResolutionMatchedItem =
  typeof CloneResolutionMatchedItemSchema.Type;

const CloneUnresolvedKindSchema = Schema.Literals([
  "list",
  "tag",
  "field",
  "domain",
  "provider",
  "campaign",
  "image",
]).annotate({ identifier: "CloneUnresolvedKind" });

const CloneResolutionUnresolvedItemSchema = Schema.Struct({
  actionLabel: Schema.String,
  detail: Schema.String,
  kind: CloneUnresolvedKindSchema,
  label: Schema.String,
}).annotate({ identifier: "CloneResolutionUnresolvedItem" });

export type CloneResolutionUnresolvedItem =
  typeof CloneResolutionUnresolvedItemSchema.Type;

const CloneResolutionSummarySchema = Schema.Struct({
  matched: Schema.Array(CloneResolutionMatchedItemSchema),
  unresolved: Schema.Array(CloneResolutionUnresolvedItemSchema),
}).annotate({ identifier: "CloneResolutionSummary" });

export type CloneResolutionSummary = typeof CloneResolutionSummarySchema.Type;

/** Response returned after cloning a Template into another Organization. */
export class ClonedTemplateResult extends Schema.Class<ClonedTemplateResult>(
  "ClonedTemplateResult"
)({
  summary: CloneResolutionSummarySchema,
  targetOrganizationId: OrganizationIdSchema,
  template: Template,
}) {}

/** Response returned after cloning a Segment into another Organization. */
export class ClonedSegmentResult extends Schema.Class<ClonedSegmentResult>(
  "ClonedSegmentResult"
)({
  segment: Segment,
  summary: CloneResolutionSummarySchema,
  targetOrganizationId: OrganizationIdSchema,
}) {}

/** Response returned after cloning an Automation into another Organization. */
export class ClonedAutomationResult extends Schema.Class<ClonedAutomationResult>(
  "ClonedAutomationResult"
)({
  automation: Automation,
  summary: CloneResolutionSummarySchema,
  targetOrganizationId: OrganizationIdSchema,
}) {}

const TYPEID_SUFFIX_LENGTH = 26;
const IMAGE_ID_PREFIX = "img_";
const IMAGE_ID_LENGTH = IMAGE_ID_PREFIX.length + TYPEID_SUFFIX_LENGTH;
const HTTP_ORIGIN_PATTERN = /^https?:\/\/[^/\s"'<>]+$/iu;

const decodeImageId = Schema.decodeUnknownOption(ImageIdSchema);

const isIdBoundaryChar = (char: string | undefined) => {
  if (char === undefined) {
    return true;
  }

  const code = char.codePointAt(0) ?? 0;
  const isLower = code >= 97 && code <= 122;
  const isUpper = code >= 65 && code <= 90;
  const isDigit = code >= 48 && code <= 57;

  return !(isLower || isUpper || isDigit || char === "_");
};

const collectImageIdsForPrefix = (
  text: string,
  prefix: string,
  ids: Set<ImageId>
) => {
  let cursor = 0;

  while (cursor < text.length) {
    const found = text.indexOf(prefix, cursor);

    if (found === -1) {
      return;
    }

    const idStart = found + prefix.length;
    const candidate = text.slice(idStart, idStart + IMAGE_ID_LENGTH);
    const trailing = text[idStart + IMAGE_ID_LENGTH];

    if (candidate.length === IMAGE_ID_LENGTH && isIdBoundaryChar(trailing)) {
      const parsed = decodeImageId(candidate);

      if (parsed._tag === "Some") {
        ids.add(parsed.value);
      }
    }

    cursor = idStart;
  }
};

/**
 * Extracts all unique internal Mailquilt `img_…` IDs belonging to
 * `sourceOrganizationId` from a string (matching both `/images/:orgId/:imgId`
 * and `/api/organizations/:orgId/images/:imgId` without regex backtracking).
 */
export const collectSourceOrganizationImageIds = (
  text: string,
  sourceOrganizationId: OrganizationId
) => {
  const ids = new Set<ImageId>();

  if (text === "") {
    return ids;
  }

  collectImageIdsForPrefix(text, `/images/${sourceOrganizationId}/`, ids);
  collectImageIdsForPrefix(
    text,
    `/api/organizations/${sourceOrganizationId}/images/`,
    ids
  );

  return ids;
};

const isJsonString = Schema.is(Schema.String);

const collectImageIdsFromValue = (
  value: TemplateDocumentValue[string],
  sourceOrganizationId: OrganizationId,
  into: Set<ImageId>
) => {
  if (isJsonString(value)) {
    for (const id of collectSourceOrganizationImageIds(
      value,
      sourceOrganizationId
    )) {
      into.add(id);
    }

    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectImageIdsFromValue(item, sourceOrganizationId, into);
    }

    return;
  }

  if (isJsonRecord(value)) {
    for (const entry of Object.values(value)) {
      collectImageIdsFromValue(entry, sourceOrganizationId, into);
    }
  }
};

/**
 * Recursively collects all unique internal Mailquilt `img_…` IDs belonging to
 * `sourceOrganizationId` across string fields of a visual `BlocksDocument`.
 */
export const collectSourceOrganizationImageIdsInJson = (
  value: TemplateDocumentValue,
  sourceOrganizationId: OrganizationId,
  into = new Set<ImageId>()
) => {
  collectImageIdsFromValue(value, sourceOrganizationId, into);

  return into;
};

const findUrlOriginStart = (text: string, pathStart: number) => {
  let cursor = pathStart;

  while (cursor > 0) {
    const char = text[cursor - 1];

    if (
      char === undefined ||
      char === '"' ||
      char === "'" ||
      char === "(" ||
      char === "<" ||
      char === " " ||
      char === "\t" ||
      char === "\n" ||
      char === "\r"
    ) {
      break;
    }

    cursor -= 1;
  }

  const prefix = text.slice(cursor, pathStart);

  if (HTTP_ORIGIN_PATTERN.test(prefix)) {
    return cursor;
  }

  return pathStart;
};

const findScrubbedUrlEnd = (text: string, idEnd: number) => {
  const next = text[idEnd];

  if (next !== "?" && next !== "#") {
    return idEnd;
  }

  let cursor = idEnd;

  while (cursor < text.length) {
    const char = text[cursor];

    if (
      char === undefined ||
      char === '"' ||
      char === "'" ||
      char === ")" ||
      char === ">" ||
      char === "<" ||
      char === " " ||
      char === "\t" ||
      char === "\n" ||
      char === "\r"
    ) {
      break;
    }

    cursor += 1;
  }

  return cursor;
};

const rewritePrefixOccurrences = (
  text: string,
  sourcePrefix: string,
  targetPrefix: string,
  idMap: ReadonlyMap<ImageId, ImageId>,
  missingIds?: ReadonlySet<ImageId>
) => {
  if (text === "" || !text.includes(sourcePrefix)) {
    return text;
  }

  let output = "";
  let cursor = 0;

  while (cursor < text.length) {
    const found = text.indexOf(sourcePrefix, cursor);

    if (found === -1) {
      output += text.slice(cursor);
      break;
    }

    const idStart = found + sourcePrefix.length;
    const candidate = text.slice(idStart, idStart + IMAGE_ID_LENGTH);
    const trailing = text[idStart + IMAGE_ID_LENGTH];

    const parsed =
      candidate.length === IMAGE_ID_LENGTH && isIdBoundaryChar(trailing)
        ? decodeImageId(candidate)
        : { _tag: "None" as const };

    if (parsed._tag === "Some") {
      const replacement = idMap.get(parsed.value);

      if (replacement !== undefined) {
        output += text.slice(cursor, found);
        output += `${targetPrefix}${replacement}`;
        cursor = idStart + IMAGE_ID_LENGTH;
        continue;
      }

      if (missingIds?.has(parsed.value)) {
        const scrubStart = Math.max(cursor, findUrlOriginStart(text, found));
        output += text.slice(cursor, scrubStart);
        cursor = findScrubbedUrlEnd(text, idStart + IMAGE_ID_LENGTH);
        continue;
      }
    }

    output += text.slice(cursor, idStart);
    cursor = idStart;
  }

  return output;
};

/**
 * Rewrites internal Mailquilt image paths belonging to `sourceOrganizationId`
 * into `targetOrganizationId` using `idMap`, scrubs any missing source-org
 * image URLs listed in `missingIds` so no source Organization ID leaks, and
 * leaves external URLs untouched.
 */
export const rewriteOrganizationImageUrls = (
  text: string,
  sourceOrganizationId: OrganizationId,
  targetOrganizationId: OrganizationId,
  idMap: ReadonlyMap<ImageId, ImageId>,
  missingIds?: ReadonlySet<ImageId>
) => {
  if ((idMap.size === 0 && (missingIds?.size ?? 0) === 0) || text === "") {
    return text;
  }

  const afterPublic = rewritePrefixOccurrences(
    text,
    `/images/${sourceOrganizationId}/`,
    `/images/${targetOrganizationId}/`,
    idMap,
    missingIds
  );

  return rewritePrefixOccurrences(
    afterPublic,
    `/api/organizations/${sourceOrganizationId}/images/`,
    `/api/organizations/${targetOrganizationId}/images/`,
    idMap,
    missingIds
  );
};

const SCRUBBABLE_OPTIONAL_URL_KEYS: ReadonlySet<string> = new Set([
  "href",
  "playThumbnail",
  "src",
  "thumbnail",
  "url",
]);

const isScrubbedToEmpty = (
  value: TemplateDocumentValue[string],
  sourceOrganizationId: OrganizationId,
  targetOrganizationId: OrganizationId,
  idMap: ReadonlyMap<ImageId, ImageId>,
  missingIds?: ReadonlySet<ImageId>
) => {
  if (!isJsonString(value) || value === "") {
    return false;
  }

  const rewritten = rewriteOrganizationImageUrls(
    value,
    sourceOrganizationId,
    targetOrganizationId,
    idMap,
    missingIds
  );

  return rewritten.trim() === "";
};

const isScrubbedRichTextLinkMark = (
  item: TemplateDocumentValue[string],
  sourceOrganizationId: OrganizationId,
  targetOrganizationId: OrganizationId,
  idMap: ReadonlyMap<ImageId, ImageId>,
  missingIds?: ReadonlySet<ImageId>
) => {
  if (!isJsonRecord(item) || item.type !== "link") {
    return false;
  }

  const { attrs } = item;

  if (!isJsonRecord(attrs)) {
    return false;
  }

  return isScrubbedToEmpty(
    attrs.href,
    sourceOrganizationId,
    targetOrganizationId,
    idMap,
    missingIds
  );
};

const isScrubbedFontEntry = (
  item: TemplateDocumentValue[string],
  sourceOrganizationId: OrganizationId,
  targetOrganizationId: OrganizationId,
  idMap: ReadonlyMap<ImageId, ImageId>,
  missingIds?: ReadonlySet<ImageId>
) => {
  if (!isJsonRecord(item) || !isJsonString(item.name)) {
    return false;
  }

  return (
    Object.keys(item).length === 2 &&
    isScrubbedToEmpty(
      item.url,
      sourceOrganizationId,
      targetOrganizationId,
      idMap,
      missingIds
    )
  );
};

const rewriteJsonNode = (
  value: TemplateDocumentValue[string],
  sourceOrganizationId: OrganizationId,
  targetOrganizationId: OrganizationId,
  idMap: ReadonlyMap<ImageId, ImageId>,
  missingIds?: ReadonlySet<ImageId>
) => {
  if (isJsonString(value)) {
    return rewriteOrganizationImageUrls(
      value,
      sourceOrganizationId,
      targetOrganizationId,
      idMap,
      missingIds
    );
  }

  if (Array.isArray(value)) {
    const mapped: TemplateDocumentValue[string][] = [];

    for (const item of value) {
      if (
        isScrubbedRichTextLinkMark(
          item,
          sourceOrganizationId,
          targetOrganizationId,
          idMap,
          missingIds
        ) ||
        isScrubbedFontEntry(
          item,
          sourceOrganizationId,
          targetOrganizationId,
          idMap,
          missingIds
        )
      ) {
        continue;
      }

      mapped.push(
        rewriteJsonNode(
          item,
          sourceOrganizationId,
          targetOrganizationId,
          idMap,
          missingIds
        )
      );
    }

    return mapped;
  }

  if (isJsonRecord(value)) {
    const entries: (readonly [string, TemplateDocumentValue[string]])[] = [];

    for (const [key, entry] of Object.entries(value)) {
      if (
        key === "backgroundImage" &&
        isJsonRecord(entry) &&
        isScrubbedToEmpty(
          entry.url,
          sourceOrganizationId,
          targetOrganizationId,
          idMap,
          missingIds
        )
      ) {
        continue;
      }

      if (
        SCRUBBABLE_OPTIONAL_URL_KEYS.has(key) &&
        isScrubbedToEmpty(
          entry,
          sourceOrganizationId,
          targetOrganizationId,
          idMap,
          missingIds
        )
      ) {
        continue;
      }

      entries.push([
        key,
        rewriteJsonNode(
          entry,
          sourceOrganizationId,
          targetOrganizationId,
          idMap,
          missingIds
        ),
      ]);
    }

    return Object.fromEntries(entries);
  }

  return value;
};

/**
 * Recursively rewrites internal Mailquilt image URLs across every string value
 * inside a visual `BlocksDocument`, omitting optional URL fields (and parent
 * `backgroundImage` objects) whose missing source-org URLs were scrubbed.
 */
export const rewriteOrganizationImageUrlsInJson = (
  value: TemplateDocumentValue,
  sourceOrganizationId: OrganizationId,
  targetOrganizationId: OrganizationId,
  idMap: ReadonlyMap<ImageId, ImageId>,
  missingIds?: ReadonlySet<ImageId>
) => {
  const rewritten = rewriteJsonNode(
    value,
    sourceOrganizationId,
    targetOrganizationId,
    idMap,
    missingIds
  );

  return isJsonRecord(rewritten)
    ? (rewritten satisfies TemplateDocumentValue)
    : ({} satisfies TemplateDocumentValue);
};
