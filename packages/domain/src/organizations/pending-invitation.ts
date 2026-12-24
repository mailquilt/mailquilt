import { Schema } from "effect";

import { InvitationIdSchema, OrganizationIdSchema } from "../ids.ts";
import { OrganizationName, RoleSchema } from "./organization.ts";

/** A pending, unexpired Organization invitation addressed to the signed-in user's verified email. */
export class PendingInvitation extends Schema.Class<PendingInvitation>(
  "PendingInvitation"
)({
  id: InvitationIdSchema,
  organizationId: OrganizationIdSchema,
  organizationName: OrganizationName,
  role: RoleSchema,
  expiresAt: Schema.DateTimeUtc,
  createdAt: Schema.DateTimeUtc,
}) {}
