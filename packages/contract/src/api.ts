import { HttpApi } from "effect/http-api";

import { CampaignsApi } from "./campaigns.ts";
import { ContactFieldsApi } from "./contact-fields.ts";
import { ContactImportsApi } from "./contact-imports.ts";
import { ContactsApi } from "./contacts.ts";
import { InstanceApi } from "./instance.ts";
import { InvitationsApi } from "./invitations.ts";
import { ListsApi } from "./lists.ts";
import { MembersApi } from "./members.ts";
import { OrganizationsApi } from "./organizations.ts";
import { ProviderConnectionsApi } from "./provider-connections.ts";
import { SecurityEventsApi } from "./security-events.ts";
import { SendingDomainsApi } from "./sending-domains.ts";
import { SuppressionsApi } from "./suppressions.ts";
import { SystemApi } from "./system.ts";

/**
 * The public API. Every group is served under `/api` (ADR 0004): add new
 * groups before `.prefix("/api")`. Only `system` stays at the root, so
 * health checks can reach `/health`.
 */
export class MailquiltApi extends HttpApi.make("mailquilt")
  .add(OrganizationsApi)
  .add(MembersApi)
  .add(InvitationsApi)
  .add(ContactFieldsApi)
  .add(ContactImportsApi)
  .add(ContactsApi)
  .add(SuppressionsApi)
  .add(ListsApi)
  .add(ProviderConnectionsApi)
  .add(SecurityEventsApi)
  .add(SendingDomainsApi)
  .add(CampaignsApi)
  .add(InstanceApi)
  .prefix("/api")
  .add(SystemApi) {}
