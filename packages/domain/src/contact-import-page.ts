import { Schema } from "effect";

import { ContactImport } from "./contact-import.ts";
import { Count } from "./count.ts";
import { ContactImportIdSchema } from "./ids.ts";

/** One page of an Organization's Contact CSV imports, newest first (ADR 0008). */
export class ContactImportPage extends Schema.Class<ContactImportPage>(
  "ContactImportPage"
)({
  imports: Schema.Array(ContactImport),
  total: Count,
  start: Count,
  previous: Schema.NullOr(ContactImportIdSchema),
  next: Schema.NullOr(ContactImportIdSchema),
}) {}
