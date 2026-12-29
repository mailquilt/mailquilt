import { TemplateIdSchema } from "@repo/domain";
import { flow, Schema } from "effect";

import { droppedIfInvalid, oneCursor } from "../search-in-url.ts";

const STARTER_SEARCH_VALUES = [1, "1", "transactional"] as const;

export type StartersSearchParam = (typeof STARTER_SEARCH_VALUES)[number];

const TemplateSearchInUrl = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(TemplateIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(TemplateIdSchema)),
  starters: Schema.optionalKey(
    droppedIfInvalid(Schema.Literals(STARTER_SEARCH_VALUES))
  ),
});

/**
 * Which page of Templates the table shows, kept in the page's URL (ADR 0008).
 * A part that doesn't parse, such as an edited ID, is dropped.
 */
export type TemplateSearch = typeof TemplateSearchInUrl.Type;

/**
 * Reads the Templates table's search from the URL, keeping one cursor, the
 * forward one if both are given, as the API accepts, and any valid `starters`
 * flag that opens the starter browser.
 */
export const readTemplateSearch = flow(
  Schema.decodeUnknownSync(TemplateSearchInUrl),
  ({ after, before, starters }) => {
    const next: {
      after?: typeof TemplateIdSchema.Type;
      before?: typeof TemplateIdSchema.Type;
      starters?: StartersSearchParam;
    } = oneCursor({ after, before });

    if (starters !== undefined) {
      next.starters = starters;
    }

    return next satisfies TemplateSearch;
  }
);

const NewCampaignSearchInUrl = Schema.Struct({
  starter: Schema.optionalKey(droppedIfInvalid(Schema.Literals([1, "1"]))),
  templateId: Schema.optionalKey(droppedIfInvalid(TemplateIdSchema)),
});

/** Decodes the optional `templateId` and `starter` query parameters for `/campaigns/new`. */
export const readNewCampaignSearch = Schema.decodeUnknownSync(
  NewCampaignSearchInUrl
);

/** In place of a Templates page before the person has an Organization. */
export const TEMPLATES_NEED_AN_ORGANIZATION =
  "Templates belong to an organization. Name yours on Home first.";
