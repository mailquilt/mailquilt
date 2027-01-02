import { OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Evaluates and applies the enabled Automated Sunset Policy for one
 * Organization on the concurrent `run-sunset-policy-org` worker queue.
 */
export class RunSunsetPolicyForOrganization extends Schema.TaggedClass<RunSunsetPolicyForOrganization>()(
  "RunSunsetPolicyForOrganization",
  {
    organizationId: OrganizationIdSchema,
  }
) {}
