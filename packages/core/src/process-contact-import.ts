import { ContactImportIdSchema, OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Queue message asking a worker to process batches of a started Contact CSV
 * import (ADR 0014). Carries only IDs; rows and progress live in Postgres so
 * retries and multi-delivery continuation are idempotent.
 */
export class ProcessContactImport extends Schema.TaggedClass<ProcessContactImport>()(
  "ProcessContactImport",
  {
    importId: ContactImportIdSchema,
    organizationId: OrganizationIdSchema,
  }
) {}
