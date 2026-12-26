import { OrganizationIdSchema, ProviderConnectionIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Polls one Amazon SES Provider Connection via SESv2 `GetAccount` to persist
 * `EnforcementStatus`, `SendingEnabled`, and `ProductionAccessEnabled` and
 * alert Organization owners once per degradation (ADR 0032).
 */
export class PollSesAccountHealth extends Schema.TaggedClass<PollSesAccountHealth>()(
  "PollSesAccountHealth",
  {
    organizationId: OrganizationIdSchema,
    providerConnectionId: ProviderConnectionIdSchema,
  }
) {}
