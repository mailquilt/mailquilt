import { HttpApi, OpenApi } from "effect/http-api";
import type { HttpApiGroup } from "effect/http-api";

import { AccountApi } from "./account.ts";
import { AnalyticsApi } from "./analytics.ts";
import { ApiKeysApi } from "./api-keys.ts";
import { AutomationsApi } from "./automations.ts";
import { BillingApi } from "./billing.ts";
import { CampaignsApi } from "./campaigns.ts";
import { ContactFieldsApi } from "./contact-fields.ts";
import { ContactImportsApi } from "./contact-imports.ts";
import { ContactsApi } from "./contacts.ts";
import { ContentBlocksApi } from "./content-blocks.ts";
import { EventsApi } from "./events.ts";
import { ImagesApi } from "./images.ts";
import { IncomingWebhooksApi } from "./incoming-webhooks.ts";
import { InstanceApi } from "./instance.ts";
import { IntegrationsApi } from "./integrations.ts";
import { InvitationsApi } from "./invitations.ts";
import { ListsApi } from "./lists.ts";
import { McpApi } from "./mcp.ts";
import { MembersApi } from "./members.ts";
import { OperationsApi } from "./operations.ts";
import { OrganizationTransfersApi } from "./organization-transfers.ts";
import { OrganizationsApi } from "./organizations.ts";
import { OutboundWebhooksApi } from "./outbound-webhooks.ts";
import { ProviderConnectionsApi } from "./provider-connections.ts";
import { SecurityEventsApi } from "./security-events.ts";
import { SegmentsApi } from "./segments.ts";
import { SendingDomainsApi } from "./sending-domains.ts";
import { SunsetPoliciesApi } from "./sunset-policies.ts";
import { SuppressionsApi } from "./suppressions.ts";
import { SystemApi } from "./system.ts";
import { TagsApi } from "./tags.ts";
import { TemplatesApi } from "./templates.ts";
import { TransactionalApi } from "./transactional.ts";

type ApiGroupUnderPrefix =
  | typeof AccountApi
  | typeof AnalyticsApi
  | typeof OrganizationsApi
  | typeof OrganizationTransfersApi
  | typeof BillingApi
  | typeof ApiKeysApi
  | typeof MembersApi
  | typeof InvitationsApi
  | typeof ContactFieldsApi
  | typeof ContactImportsApi
  | typeof ContactsApi
  | typeof EventsApi
  | typeof SuppressionsApi
  | typeof ListsApi
  | typeof McpApi
  | typeof SegmentsApi
  | typeof TagsApi
  | typeof ProviderConnectionsApi
  | typeof IntegrationsApi
  | typeof IncomingWebhooksApi
  | typeof OutboundWebhooksApi
  | typeof OperationsApi
  | typeof SecurityEventsApi
  | typeof SendingDomainsApi
  | typeof SunsetPoliciesApi
  | typeof CampaignsApi
  | typeof AutomationsApi
  | typeof TransactionalApi
  | typeof TemplatesApi
  | typeof ContentBlocksApi
  | typeof ImagesApi
  | typeof InstanceApi;

type MailquiltApiGroups =
  | HttpApiGroup.AddPrefix<ApiGroupUnderPrefix, "/api">
  | typeof SystemApi;

/**
 * The public API. Every group is served under `/api` (ADR 0004): add new
 * groups before `.prefix("/api")`. Only `system` stays at the root, so
 * health checks can reach `/health`.
 */
export const MailquiltApi: HttpApi.HttpApi<"mailquilt", MailquiltApiGroups> =
  HttpApi.make("mailquilt")
    .add(AccountApi)
    .add(AnalyticsApi)
    .add(OrganizationsApi)
    .add(OrganizationTransfersApi)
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
    .add(McpApi)
    .add(SegmentsApi)
    .add(TagsApi)
    .add(ProviderConnectionsApi)
    .add(IntegrationsApi)
    .add(IncomingWebhooksApi)
    .add(OutboundWebhooksApi)
    .add(OperationsApi)
    .add(SecurityEventsApi)
    .add(SendingDomainsApi)
    .add(SunsetPoliciesApi)
    .add(CampaignsApi)
    .add(AutomationsApi)
    .add(TransactionalApi)
    .add(TemplatesApi)
    .add(ContentBlocksApi)
    .add(ImagesApi)
    .add(InstanceApi)
    .prefix("/api")
    .add(SystemApi)
    .annotate(OpenApi.Title, "Mailquilt API")
    .annotate(OpenApi.Version, "1.0.0")
    .annotate(
      OpenApi.Description,
      "Mailquilt public HTTP API. Operations declaring `bearerAuth` accept server-to-server requests with `Authorization: Bearer mq_...` using a scoped Organization API key (600 requests/minute per key; CORS disabled) as well as signed-in browser sessions (`cookieAuth`). Session-only endpoints declaring `cookieAuth` (Account, Organization, Organization Transfer, Billing, Member, Invitation, API Key, MCP, Incoming Webhook, Operations, Provider Connection, Integration, Sending Domain, Security Event, Instance admin endpoints, `automations.clone`, `segments.clone`, `templates.clone`, `contactImports.liveLists`, `contactImports.livePull`, `contacts.export`, `campaigns.testSend`, and `templates.checkLinks`) require a signed-in browser session cookie (`__Secure-mailquilt.session_token`) and reject API keys with `401 SignInRequired` (except `mcp.approveApproval` and `mcp.rejectApproval`, which reject API keys and OAuth tokens with `403 McpHumanApprovalRequired`)."
    );
