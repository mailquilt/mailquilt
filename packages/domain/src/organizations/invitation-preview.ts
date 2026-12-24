import { Schema } from "effect";

import { OrganizationName, RoleSchema } from "./organization.ts";

/** Public summary of a pending invitation, returned from its signed token without exposing personal data. */
export class InvitationPreview extends Schema.Class<InvitationPreview>(
  "InvitationPreview"
)({
  organizationName: OrganizationName,
  role: RoleSchema,
  expiresAt: Schema.DateTimeUtc,
}) {}
