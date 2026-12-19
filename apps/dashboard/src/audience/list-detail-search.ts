import {
  ContactIdSchema,
  ContactSearch as ContactEmailSearch,
  SubscriptionStatusSchema,
} from "@repo/domain";
import { Schema, SchemaTransformation } from "effect";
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

const ListDetailSearchInUrl = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(ContactIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(ContactIdSchema)),
  search: Schema.optionalKey(
    droppedIfInvalid(coercedString(ContactEmailSearch))
  ),
  status: Schema.optionalKey(droppedIfInvalid(SubscriptionStatusSchema)),
});

/**
 * What the List detail page's scoped Contacts table shows, kept in the URL
 * so reloads, back navigation, and shared links restore the same view
 * (ADR 0012): Subscription status tab, email search, and cursor page.
 */
export type ListDetailSearch = typeof ListDetailSearchInUrl.Type;

/** Reads the List detail page's search from the URL, dropping invalid keys. */
export const decodeListDetailSearch = Schema.decodeUnknownSync(
  ListDetailSearchInUrl
);

/** Keeps at most one cursor (forward wins if both are present). */
export const consistentListDetailSearch = ({
  after,
  before,
  search: emailQuery,
  status,
}: ListDetailSearch) => {
  const result: Types.Mutable<ListDetailSearch> = {};

  if (status !== undefined) {
    result.status = status;
  }

  if (emailQuery !== undefined) {
    result.search = emailQuery;
  }

  return {
    ...result,
    ...oneCursor({ after, before }),
  } satisfies ListDetailSearch;
};
