import { Schema } from "effect";

import { EventIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { ContactEvent } from "./contact-event.ts";

/**
 * One page of a Contact's retained Events, newest first (ADR 0008). `total`
 * counts every retained Event for the Contact, and `start` is how many come
 * before this page. `previous` and `next` are the cursors for the pages either
 * side, or `null` at either end.
 */
export class ContactEventPage extends Schema.Class<ContactEventPage>(
  "ContactEventPage"
)({
  events: Schema.Array(ContactEvent),
  next: Schema.NullOr(EventIdSchema),
  previous: Schema.NullOr(EventIdSchema),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}
