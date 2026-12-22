import {
  ContactSearch,
  TemplateIdSchema,
  TransactionalMessageIdSchema,
  TransactionalMessageStatusSchema,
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

const TransactionalSearchInUrl = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(TransactionalMessageIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(TransactionalMessageIdSchema)),
  messageId: Schema.optionalKey(droppedIfInvalid(TransactionalMessageIdSchema)),
  search: Schema.optionalKey(droppedIfInvalid(coercedString(ContactSearch))),
  status: Schema.optionalKey(
    droppedIfInvalid(TransactionalMessageStatusSchema)
  ),
  templateId: Schema.optionalKey(droppedIfInvalid(TemplateIdSchema)),
});

/**
 * URL search state for `/transactional`: active cursor, substring search,
 * delivery status filter, template filter, and selected inspector message ID.
 * Invalid values are dropped instead of breaking the page (ADR 0012).
 */
export type TransactionalSearch = typeof TransactionalSearchInUrl.Type;

const normalizeTransactionalSearch = ({
  after,
  before,
  messageId,
  search,
  status,
  templateId,
}: TransactionalSearch) => {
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
