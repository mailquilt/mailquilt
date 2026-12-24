import { Schema } from "effect";

import { OrganizationIdSchema } from "../ids.ts";
import {
  OrganizationName,
  PostalAddress,
  SuspensionReason,
} from "../organizations/organization.ts";
import { DomainName } from "../sending-domains/sending-domain.ts";

/** An Organization, as an instance admin sees it (no tenant role or data). */
export class InstanceOrganization extends Schema.Class<InstanceOrganization>(
  "InstanceOrganization"
)({
  id: OrganizationIdSchema,
  name: OrganizationName,
  postalAddress: Schema.NullOr(PostalAddress),
  trackingDomain: Schema.NullOr(DomainName),
  suspendedAt: Schema.NullOr(Schema.DateTimeUtc),
  suspendedReason: Schema.NullOr(SuspensionReason),
  createdAt: Schema.DateTimeUtc,
}) {}
