import { OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Deletes bounded chunks of a tombstoned Organization's rows in independent
 * transactions, removes the deleted image objects from `Storage`, and
 * re-enqueues itself until the Organization row itself is removed (ADR 0050).
 */
export class PurgeOrganization extends Schema.TaggedClass<PurgeOrganization>()(
  "PurgeOrganization",
  {
    organizationId: OrganizationIdSchema,
  }
) {}
