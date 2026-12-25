import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { Effect, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

/** Send a double opt-in confirmation email for a Contact's pending Subscription to a List. */
export class SendConfirmationEmail extends Schema.TaggedClass<SendConfirmationEmail>()(
  "SendConfirmationEmail",
  {
    bulk: Schema.optionalKey(Schema.Boolean),
    claimId: Schema.optionalKey(Schema.String),
    contactId: ContactIdSchema,
    listId: ListIdSchema,
    organizationId: OrganizationIdSchema,
  }
) {}

/** Generates a unique deduplication claim ID for one queued `SendConfirmationEmail` job. */
export const newConfirmationClaimId = Effect.gen(function* generateClaimId() {
  const random = yield* SecureRandom.SecureRandom;

  return yield* random.uuidV7({ format: "string" });
}).pipe(Effect.provide(SecureRandom.layerWebCrypto));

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
