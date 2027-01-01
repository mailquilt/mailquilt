import { Schema } from "effect";

import { SecurityEventIdSchema, UserIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";

/** How many days security events are kept before the daily maintenance job prunes them. */
export const SECURITY_EVENT_RETENTION_DAYS = 90;

/**
 * The kinds of security events recorded in an Organization's security event
 * log: sign-ins, failed sign-ins, two-factor changes, API key and Provider
 * Connection changes, exports, role/member changes, and Organization deletion.
 */
export const SecurityEventKindSchema = Schema.Literals([
  "sign_in",
  "sign_in_failed",
  "two_factor_enabled",
  "two_factor_disabled",
  "two_factor_backup_codes_generated",
  "provider_connection_created",
  "provider_connection_updated",
  "provider_connection_deleted",
  "provider_connection_default_changed",
  "sending_domain_dns_published",
  "tracking_domain_dns_published",
  "api_key_created",
  "api_key_revoked",
  "mcp_grant_created",
  "mcp_grant_revoked",
  "mcp_approval_approved",
  "mcp_approval_rejected",
  "incoming_webhook_created",
  "incoming_webhook_secret_rotated",
  "incoming_webhook_deleted",
  "contacts_exported",
  "member_invited",
  "member_role_changed",
  "member_removed",
  "invitation_revoked",
  "organization_deleted",
  "organization_suspended",
  "organization_two_factor_required_disabled",
  "organization_two_factor_required_enabled",
  "organization_unsuspended",
  "organization_transfer_initiated",
  "organization_transfer_cancelled",
  "organization_transfer_completed",
]);

export type SecurityEventKind = typeof SecurityEventKindSchema.Type;

/**
 * One recorded security event visible to an Organization's owners. Summaries
 * never hold passwords, tokens, or Provider Connection credentials.
 */
export class SecurityEvent extends Schema.Class<SecurityEvent>("SecurityEvent")(
  {
    id: SecurityEventIdSchema,
    kind: SecurityEventKindSchema,
    actorUserId: Schema.NullOr(UserIdSchema),
    actorEmail: Schema.NullOr(Schema.String),
    ipAddress: Schema.NullOr(Schema.String),
    summary: Schema.String,
    occurredAt: Schema.DateTimeUtc,
  }
) {}

/**
 * One page of an Organization's security events, newest first (ADR 0008).
 * `total` counts every matching event, and `start` is how many come before
 * this page. `previous` and `next` are the cursors for the pages either side,
 * or null at either end.
 */
export class SecurityEventPage extends Schema.Class<SecurityEventPage>(
  "SecurityEventPage"
)({
  events: Schema.Array(SecurityEvent),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(SecurityEventIdSchema),
  next: Schema.NullOr(SecurityEventIdSchema),
}) {}
