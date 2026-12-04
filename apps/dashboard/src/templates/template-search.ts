import { TemplateIdSchema } from "@repo/domain";
import { flow, Schema } from "effect";

import { droppedIfInvalid, oneCursor } from "../search-in-url.ts";

const TemplateSearchInUrl = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(TemplateIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(TemplateIdSchema)),
});

/**
 * Which page of Templates the table shows, kept in the page's URL (ADR 0008).
 * A part that doesn't parse, such as an edited ID, is dropped.
 */
export type TemplateSearch = typeof TemplateSearchInUrl.Type;

/**
 * Reads the Templates table's search from the URL, keeping one cursor, the
 * forward one if both are given, as the API accepts.
 */
export const readTemplateSearch = flow(
  Schema.decodeUnknownSync(TemplateSearchInUrl),
  oneCursor
);

const NewCampaignSearchInUrl = Schema.Struct({
  templateId: Schema.optionalKey(droppedIfInvalid(TemplateIdSchema)),
});

/** Optional `templateId` query parameter on `/campaigns/new`. */
export type NewCampaignSearch = typeof NewCampaignSearchInUrl.Type;

/** Decodes the optional `templateId` query parameter for `/campaigns/new`. */
export const readNewCampaignSearch = Schema.decodeUnknownSync(
  NewCampaignSearchInUrl
);

/** In place of a Templates page before the person has an Organization. */
export const TEMPLATES_NEED_AN_ORGANIZATION =
  "Templates belong to an organization. Name yours on Home first.";
