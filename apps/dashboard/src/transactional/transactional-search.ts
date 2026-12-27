import {
  calendarDaysBetweenInclusive,
  ContactSearch,
  formatCalendarDayInTimeZone,
  GrowthAnalyticsWindowParamSchema,
  MAX_GROWTH_ANALYTICS_RANGE_DAYS,
  TemplateIdSchema,
  TransactionalMessageIdSchema,
  TransactionalMessageStatusSchema,
  UtcDateStringSchema,
} from "@repo/domain";
import { flow, Schema } from "effect";
import type { Types } from "effect";

import { detectViewerTimeZone } from "../layout/date-range-picker.tsx";
import {
  coercedString,
  droppedIfInvalid,
  oneCursor,
} from "../search-in-url.ts";

const TransactionalTabParamSchema = Schema.Literals(["recent", "analytics"]);

const TransactionalSearchInUrl = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(TransactionalMessageIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(TransactionalMessageIdSchema)),
  days: Schema.optionalKey(
    droppedIfInvalid(coercedString(GrowthAnalyticsWindowParamSchema))
  ),
  from: Schema.optionalKey(droppedIfInvalid(UtcDateStringSchema)),
  messageId: Schema.optionalKey(droppedIfInvalid(TransactionalMessageIdSchema)),
  search: Schema.optionalKey(droppedIfInvalid(coercedString(ContactSearch))),
  status: Schema.optionalKey(
    droppedIfInvalid(TransactionalMessageStatusSchema)
  ),
  tab: Schema.optionalKey(droppedIfInvalid(TransactionalTabParamSchema)),
  templateId: Schema.optionalKey(droppedIfInvalid(TemplateIdSchema)),
  to: Schema.optionalKey(droppedIfInvalid(UtcDateStringSchema)),
});

type DecodedTransactionalSearch = typeof TransactionalSearchInUrl.Type;

/**
 * URL search state for `/transactional`: active tab (`"analytics"` or omitted
 * for default `"recent"`), analytics window (`days` or custom `from`/`to`),
 * and Recent sends cursor, search, status, template, and inspector selection.
 * Invalid values are dropped instead of breaking the page (ADR 0012).
 */
export interface TransactionalSearch {
  readonly after?: DecodedTransactionalSearch["after"];
  readonly before?: DecodedTransactionalSearch["before"];
  readonly days?: DecodedTransactionalSearch["days"];
  readonly from?: DecodedTransactionalSearch["from"];
  readonly messageId?: DecodedTransactionalSearch["messageId"];
  readonly search?: DecodedTransactionalSearch["search"];
  readonly status?: DecodedTransactionalSearch["status"];
  readonly tab?: "analytics" | undefined;
  readonly templateId?: DecodedTransactionalSearch["templateId"];
  readonly to?: DecodedTransactionalSearch["to"];
}

const isValidCustomRange = (
  from: DecodedTransactionalSearch["from"],
  to: DecodedTransactionalSearch["to"]
) => {
  if (from === undefined || to === undefined || from > to) {
    return false;
  }

  if (
    calendarDaysBetweenInclusive(from, to) > MAX_GROWTH_ANALYTICS_RANGE_DAYS
  ) {
    return false;
  }

  const today = formatCalendarDayInTimeZone(new Date(), detectViewerTimeZone());

  return to <= today;
};

const normalizeTransactionalSearch = ({
  after,
  before,
  days,
  from,
  messageId,
  search,
  status,
  tab,
  templateId,
  to,
}: DecodedTransactionalSearch) => {
  if (tab === "analytics") {
    const analyticsSearch: Types.Mutable<TransactionalSearch> = {
      tab: "analytics",
    };

    if (
      from !== undefined &&
      to !== undefined &&
      isValidCustomRange(from, to)
    ) {
      analyticsSearch.from = from;
      analyticsSearch.to = to;
    } else if (days !== undefined && days !== "30") {
      analyticsSearch.days = days;
    }

    return analyticsSearch satisfies TransactionalSearch;
  }

  const result: Types.Mutable<TransactionalSearch> = {};

  if (messageId !== undefined) {
    result.messageId = messageId;
  }

  if (search !== undefined) {
    result.search = search;
  }

  if (status !== undefined) {
    result.status = status;
  }

  if (templateId !== undefined) {
    result.templateId = templateId;
  }

  return {
    ...result,
    ...oneCursor({ after, before }),
  } satisfies TransactionalSearch;
};

/** Decodes URL search params for `/transactional`, dropping invalid values and keeping one cursor. */
export const readTransactionalSearch = flow(
  Schema.decodeUnknownSync(TransactionalSearchInUrl),
  normalizeTransactionalSearch
);
