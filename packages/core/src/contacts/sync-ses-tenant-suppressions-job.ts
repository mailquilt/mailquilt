import { OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Best-effort asynchronous sync of newly added or removed manual
 * Suppressions to any Amazon SES Provider Connections in the Organization
 * that have an SES `tenantName` configured.
 */
export class SyncSesTenantSuppressions extends Schema.TaggedClass<SyncSesTenantSuppressions>()(
  "SyncSesTenantSuppressions",
  {
    action: Schema.Literals(["add", "remove"]),
    emails: Schema.Array(Schema.String),
    organizationId: OrganizationIdSchema,
  }
) {}
