import { HttpApi, OpenApi } from "effect/http-api";

import { AccountApi } from "./account.ts";
import { ApiKeysApi } from "./api-keys.ts";
import { AutomationsApi } from "./automations.ts";
import { BillingApi } from "./billing.ts";
import { CampaignsApi } from "./campaigns.ts";
import { ContactFieldsApi } from "./contact-fields.ts";
import { ContactImportsApi } from "./contact-imports.ts";
import { ContactsApi } from "./contacts.ts";
import { EventsApi } from "./events.ts";
import { ImagesApi } from "./images.ts";
import { IncomingWebhooksApi } from "./incoming-webhooks.ts";
import { InstanceApi } from "./instance.ts";
import { IntegrationsApi } from "./integrations.ts";
import { InvitationsApi } from "./invitations.ts";
import { ListsApi } from "./lists.ts";
import { MembersApi } from "./members.ts";
import { OrganizationsApi } from "./organizations.ts";
import { ProviderConnectionsApi } from "./provider-connections.ts";
import { SecurityEventsApi } from "./security-events.ts";
import { SegmentsApi } from "./segments.ts";
import { SendingDomainsApi } from "./sending-domains.ts";
import { SuppressionsApi } from "./suppressions.ts";
import { SystemApi } from "./system.ts";
import { TagsApi } from "./tags.ts";
import { TemplatesApi } from "./templates.ts";
import { TransactionalApi } from "./transactional.ts";

/**
 * The public API. Every group is served under `/api` (ADR 0004): add new
 * groups before `.prefix("/api")`. Only `system` stays at the root, so
 * health checks can reach `/health`.
 */
export class MailquiltApi extends HttpApi.make("mailquilt")
  .add(AccountApi)
  .add(OrganizationsApi)
  .add(BillingApi)
  .add(ApiKeysApi)
  .add(MembersApi)
  .add(InvitationsApi)
  .add(ContactFieldsApi)
  .add(ContactImportsApi)
  .add(ContactsApi)
  .add(EventsApi)
  .add(SuppressionsApi)
  .add(ListsApi)
  .add(SegmentsApi)
  .add(TagsApi)
  .add(ProviderConnectionsApi)
  .add(IntegrationsApi)
  .add(IncomingWebhooksApi)
  .add(SecurityEventsApi)
  .add(SendingDomainsApi)
  .add(CampaignsApi)
  .add(AutomationsApi)
  .add(TransactionalApi)
  .add(TemplatesApi)
  .add(ImagesApi)
  .add(InstanceApi)
  .prefix("/api")
  .add(SystemApi)
  .annotate(OpenApi.Title, "Mailquilt API")
  .annotate(OpenApi.Version, "1.0.0")
  .annotate(
    OpenApi.Description,
    "Mailquilt public HTTP API. Operations declaring `bearerAuth` accept server-to-server requests with `Authorization: Bearer mq_...` using a scoped Organization API key (600 requests/minute per key; CORS disabled) as well as signed-in browser sessions (`cookieAuth`). Session-only endpoints declaring `cookieAuth` (Account, Organization, Billing, Member, Invitation, API Key, Incoming Webhook, Provider Connection, Integration, Sending Domain, Security Event, Instance admin endpoints, `contacts.export`, and `campaigns.testSend`) require a signed-in browser session cookie (`__Secure-mailquilt.session_token`) and reject API keys with `401 SignInRequired`."
  ) {}
