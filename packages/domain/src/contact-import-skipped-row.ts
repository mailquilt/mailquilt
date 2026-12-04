import { Schema } from "effect";

/** Positive 1-based data row number inside an imported CSV (excluding the header). */
export const ContactImportRowNumber = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1)
);

/** One CSV data row skipped during import, with the reason it was skipped. */
export class ContactImportSkippedRow extends Schema.Class<ContactImportSkippedRow>(
  "ContactImportSkippedRow"
)({
  rowNumber: ContactImportRowNumber,
  email: Schema.NullOr(Schema.String),
  reason: Schema.String,
}) {}
