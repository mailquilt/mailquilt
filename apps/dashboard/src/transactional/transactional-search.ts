import { TransactionalMessageIdSchema } from "@repo/domain";
import { flow, Schema } from "effect";

import { droppedIfInvalid } from "../search-in-url.ts";

const TransactionalSearchInUrl = Schema.Struct({
  messageId: Schema.optionalKey(droppedIfInvalid(TransactionalMessageIdSchema)),
});

const decodeTransactionalSearch = Schema.decodeUnknownSync(
  TransactionalSearchInUrl
);

const cleanTransactionalSearch = ({
  messageId,
}: typeof TransactionalSearchInUrl.Type) =>
  messageId === undefined
    ? ({} satisfies typeof TransactionalSearchInUrl.Type)
    : ({ messageId } satisfies typeof TransactionalSearchInUrl.Type);

/** Decodes URL search params for `/transactional`, dropping invalid IDs. */
export const readTransactionalSearch = flow(
  decodeTransactionalSearch,
  cleanTransactionalSearch
);
