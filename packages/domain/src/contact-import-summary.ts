import { Schema } from "effect";

import {
  ContactImportFilename,
  ContactImportMappingSchema,
  ContactImportStatusSchema,
} from "./contact-import.ts";
import { Count } from "./count.ts";
import { ContactImportIdSchema, ListIdSchema } from "./ids.ts";

/** Summary of a Contact CSV import job for paginated lists, omitting headers and sample rows. */
export class ContactImportSummary extends Schema.Class<ContactImportSummary>(
  "ContactImportSummary"
)({
  id: ContactImportIdSchema,
  filename: Schema.NullOr(ContactImportFilename),
  status: ContactImportStatusSchema,
  listIds: Schema.Array(ListIdSchema),
  mapping: Schema.NullOr(ContactImportMappingSchema),
  totalRows: Count,
  processedRows: Count,
  createdCount: Count,
  updatedCount: Count,
  skippedCount: Count,
  errorMessage: Schema.NullOr(Schema.String),
  createdAt: Schema.DateTimeUtc,
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
