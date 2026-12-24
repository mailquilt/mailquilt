import { Schema } from "effect";

import { Count } from "../shared/count.ts";
import {
  ContactImportRowNumber,
  ContactImportSkippedRow,
} from "./contact-import-skipped-row.ts";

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
