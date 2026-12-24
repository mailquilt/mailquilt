import { Schema } from "effect";

import { AddressVerificationVendorSchema } from "../address-checks/integration.ts";
import { Count } from "../shared/count.ts";

/** Pre-import billable address verification estimate for a staged CSV import. */
export class ContactImportVerificationEstimate extends Schema.Class<ContactImportVerificationEstimate>(
  "ContactImportVerificationEstimate"
)({
  alreadyMailedCount: Count,
  billableCount: Count,
  cachedCount: Count,
  enabled: Schema.Boolean,
  onlyUnmailed: Schema.Boolean,
  totalUniqueCount: Count,
  vendor: Schema.NullOr(AddressVerificationVendorSchema),
}) {}
