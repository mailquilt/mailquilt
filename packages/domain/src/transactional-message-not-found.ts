import { Schema } from "effect";

/** No Transactional Message with this ID exists in this Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class TransactionalMessageNotFound extends Schema.TaggedError<TransactionalMessageNotFound>()(
  "TransactionalMessageNotFound",
  {}
) {}
