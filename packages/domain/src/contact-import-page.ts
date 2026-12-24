import { Schema } from "effect";

import { ContactImportSummary } from "./contact-import-summary.ts";
import { Count } from "./count.ts";
import { ContactImportIdSchema } from "./ids.ts";

/** One page of an Organization's Contact CSV imports, newest first (ADR 0008). */
export class ContactImportPage extends Schema.Class<ContactImportPage>(
  "ContactImportPage"
)({
  imports: Schema.Array(ContactImportSummary),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(ContactImportIdSchema),
  next: Schema.NullOr(ContactImportIdSchema),
}) {}
