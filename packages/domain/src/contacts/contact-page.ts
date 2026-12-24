import { Schema } from "effect";

import { ContactIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { Contact } from "./contact.ts";

/** How many items one page of a long collection holds (ADR 0008). */
export const PAGE_SIZE = 50;

/**
 * Maximum exact row count computed for cursor-paged collections (ADR 0008).
 * Collections with more than `PAGE_TOTAL_CAP` matching rows report
 * `total: PAGE_TOTAL_CAP` and `totalCapped: true`.
 */
export const PAGE_TOTAL_CAP = 10_000;

/**
 * One page of an Organization's Contacts, newest first (ADR 0008). `total`
 * counts matching Contacts up to `PAGE_TOTAL_CAP` (setting `totalCapped: true`
 * when more rows match), and `start` is how many of them come before this page.
 * `previous` and `next` are the cursors for the pages either side, or null at
 * either end.
 */
export class ContactPage extends Schema.Class<ContactPage>("ContactPage")({
  contacts: Schema.Array(Contact),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(ContactIdSchema),
  next: Schema.NullOr(ContactIdSchema),
}) {}
