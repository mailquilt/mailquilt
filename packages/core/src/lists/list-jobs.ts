import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { Schema } from "effect";

/** Send a double opt-in confirmation email for a Contact's pending Subscription to a List. */
export class SendConfirmationEmail extends Schema.TaggedClass<SendConfirmationEmail>()(
  "SendConfirmationEmail",
  {
    bulk: Schema.optionalKey(Schema.Boolean),
    contactId: ContactIdSchema,
    listId: ListIdSchema,
    organizationId: OrganizationIdSchema,
  }
) {}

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
