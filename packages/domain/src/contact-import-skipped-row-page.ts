import { Schema } from "effect";

import {
  ContactImportRowNumber,
  ContactImportSkippedRow,
} from "./contact-import-skipped-row.ts";
import { Count } from "./count.ts";

/** One page of skipped rows for a Contact CSV import, ordered by `rowNumber` ascending. */
export class ContactImportSkippedRowPage extends Schema.Class<ContactImportSkippedRowPage>(
  "ContactImportSkippedRowPage"
)({
  rows: Schema.Array(ContactImportSkippedRow),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(ContactImportRowNumber),
  next: Schema.NullOr(ContactImportRowNumber),
}) {}
