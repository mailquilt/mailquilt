import {
  ContactSearch,
  SuppressionIdSchema,
  SuppressionReasonSchema,
} from "@repo/domain";
import { flow, Schema, SchemaTransformation } from "effect";
import type { Types } from "effect";

import { droppedIfInvalid, oneCursor } from "../search-in-url.ts";

const coercedString = <S extends Schema.Codec<string, string>>(schema: S) =>
  Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]).pipe(
    Schema.decodeTo(
      schema,
      SchemaTransformation.transform({
        decode: (value) => `${value}`,
        encode: (value) => value,
      })
    )
  );

const SuppressionSearchInUrl = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(SuppressionIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(SuppressionIdSchema)),
  reason: Schema.optionalKey(droppedIfInvalid(SuppressionReasonSchema)),
  search: Schema.optionalKey(droppedIfInvalid(coercedString(ContactSearch))),
});

/**
 * Which page and filters of Suppressions the table shows, kept in the page's
 * URL (ADR 0008, ADR 0012). A part that doesn't parse, such as an edited ID
 * or unknown reason, is dropped.
 */
export type SuppressionSearch = typeof SuppressionSearchInUrl.Type;

const normalizeSuppressionSearch = ({
  after,
  before,
  reason,
  search,
}: SuppressionSearch) => {
  const result: Types.Mutable<SuppressionSearch> = {};

  if (reason !== undefined) {
    result.reason = reason;
  }

  if (search !== undefined) {
    result.search = search;
  }

  return {
    ...result,
    ...oneCursor({ after, before }),
  } satisfies SuppressionSearch;
};

/**
 * Reads the Suppressions table's search from the URL, preserving valid search
 * and reason filters and keeping one cursor, the forward one if both are
 * given, as the API accepts.
 */
export const readSuppressionSearch = flow(
  Schema.decodeUnknownSync(SuppressionSearchInUrl),
  normalizeSuppressionSearch
);
