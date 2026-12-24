import { ContactIdSchema, OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Queue message asking a worker to verify a newly signed-up Contact's email
 * address asynchronously through the Organization's configured third-party
 * address verifier (ADR 0014). Carries only IDs, never an email address.
 */
export class VerifySignupAddress extends Schema.TaggedClass<VerifySignupAddress>()(
  "VerifySignupAddress",
  {
    contactId: ContactIdSchema,
    organizationId: OrganizationIdSchema,
  }
) {}
