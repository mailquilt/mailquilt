import { Schema } from "effect";

import { ContactImportIdSchema, ListIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import {
  ContactImportFilename,
  ContactImportMappingSchema,
  ContactImportSourcePlatformSchema,
  ContactImportStatusSchema,
} from "./contact-import.ts";

/** Summary of a Contact import job for paginated lists, omitting headers and sample rows. */
export class ContactImportSummary extends Schema.Class<ContactImportSummary>(
  "ContactImportSummary"
)({
  id: ContactImportIdSchema,
  filename: Schema.NullOr(ContactImportFilename),
  sourcePlatform: ContactImportSourcePlatformSchema,
  optOutUnsubscribed: Schema.Boolean,
  status: ContactImportStatusSchema,
  listIds: Schema.Array(ListIdSchema),
  mapping: Schema.NullOr(ContactImportMappingSchema),
  totalRows: Count,
  processedRows: Count,
  createdCount: Count,
  updatedCount: Count,
  skippedCount: Count,
  taggedCount: Count,
  unsubscribedCount: Count,
  pendingCount: Count,
  optedOutCount: Count,
  suppressedCount: Count,
  errorMessage: Schema.NullOr(Schema.String),
  createdAt: Schema.DateTimeUtc,
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
