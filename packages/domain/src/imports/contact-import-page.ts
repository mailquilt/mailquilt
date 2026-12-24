import { Schema } from "effect";

import { ContactImportIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { ContactImportSummary } from "./contact-import-summary.ts";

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
