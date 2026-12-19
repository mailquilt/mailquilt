import {
  ContactFieldFilterOperatorSchema,
  ContactFieldFilterValue,
  ContactFieldKey,
  ContactIdSchema,
  ContactSearch as ContactEmailSearch,
  ListIdSchema,
  SubscriptionStatusSchema,
  TagIdSchema,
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

const ContactSearchInUrl = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(ContactIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(ContactIdSchema)),
  fieldKey: Schema.optionalKey(
    droppedIfInvalid(coercedString(ContactFieldKey))
  ),
  fieldOp: Schema.optionalKey(
    droppedIfInvalid(ContactFieldFilterOperatorSchema)
  ),
  fieldValue: Schema.optionalKey(
    droppedIfInvalid(coercedString(ContactFieldFilterValue))
  ),
  listId: Schema.optionalKey(droppedIfInvalid(ListIdSchema)),
  search: Schema.optionalKey(
    droppedIfInvalid(coercedString(ContactEmailSearch))
  ),
  status: Schema.optionalKey(droppedIfInvalid(SubscriptionStatusSchema)),
  tagId: Schema.optionalKey(droppedIfInvalid(TagIdSchema)),
});

/**
 * What the Contacts table shows, kept in the page's URL so a reload, the back
 * button or a shared link shows the same thing: the List it's filtered by, the
 * status on that List, email search, custom field filter, and which page
 * (ADR 0008). A part that doesn't parse, such as an edited or out-of-date ID,
 * is dropped rather than failing.
 */
export type ContactSearch = typeof ContactSearchInUrl.Type;

/** Reads the Contacts table's search from the URL. */
export const decodeContactSearch = Schema.decodeUnknownSync(ContactSearchInUrl);

/**
 * Keeps a search the API accepts: a status only with its List, a custom field
 * filter only when complete, and one cursor, the forward one if both are given.
 */
export const consistentSearch = ({
  after,
  before,
  fieldKey,
  fieldOp,
  fieldValue,
  listId,
  search: emailQuery,
  status,
  tagId,
}: ContactSearch) => {
  const result: Types.Mutable<ContactSearch> = {};

  if (listId !== undefined) {
    result.listId = listId;

    if (status !== undefined) {
      result.status = status;
    }
  }

  if (tagId !== undefined) {
    result.tagId = tagId;
  }

  if (emailQuery !== undefined) {
    result.search = emailQuery;
  }

  if (fieldKey !== undefined) {
    if (fieldOp === "exists") {
      result.fieldKey = fieldKey;
      result.fieldOp = "exists";
    } else if (fieldValue !== undefined) {
      result.fieldKey = fieldKey;

      if (fieldOp !== undefined) {
        result.fieldOp = fieldOp;
      }

      result.fieldValue = fieldValue;
    }
  }

  return { ...result, ...oneCursor({ after, before }) } satisfies ContactSearch;
};
