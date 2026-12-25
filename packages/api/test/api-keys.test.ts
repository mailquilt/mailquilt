import { assert, layer } from "@effect/vitest";
import { MailquiltApi, mailquiltOpenApiDocument } from "@repo/contract";
import { hashApiKeyToken } from "@repo/core";
import { SystemMailerOutbox } from "@repo/core/testing";
import type { ApiKeyScope } from "@repo/domain";
import {
  API_KEY_RATE_LIMIT,
  API_KEY_SCOPES,
  API_KEY_TOKEN_PREFIX,
  DASHBOARD_API_RATE_LIMIT,
  securityAlertEmailSubject,
} from "@repo/domain";
import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApi, HttpApiClient } from "effect/http-api";
import type { OpenApi } from "effect/http-api";
import { SqlClient } from "effect/sql";

import {
  ownOrganization,
  signUpAndSignIn,
  signedInClient,
  uniqueEmail,
} from "./accounts.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

const clientWithApiKey = (token: string) =>
  Effect.gen(function* apiKeyClient() {
    const fetch = yield* AppFetch;

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("authorization", `Bearer ${token}`)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, fetch)
    );
  });

const rawApiKeyFetch = (
  method: string,
  path: string,
  token: string,
  headers: Readonly<Record<string, string>> = {}
) =>
  Effect.gen(function* fetchWithApiKey() {
    const fetch = yield* AppFetch;

    return yield* Effect.promise(() =>
      fetch(`${APP_URL}${path}`, {
        headers: {
          authorization: `Bearer ${token}`,
          ...headers,
        },
        method,
      })
    );
  });

const decodeOpenApi = Schema.decodeUnknownSync(
  Schema.Struct({
    components: Schema.Struct({
      securitySchemes: Schema.Struct({
        bearerAuth: Schema.Struct({
          scheme: Schema.String,
          type: Schema.String,
        }),
      }),
    }),
    info: Schema.Struct({
      title: Schema.String,
      version: Schema.String,
    }),
    openapi: Schema.String,
    paths: Schema.Record(Schema.String, Schema.Unknown),
  })
);

type EndpointAuth =
  | { readonly access: "public" }
  | { readonly access: "session-only" }
  | {
      readonly access: "api-key";
      readonly anyOfScopes?: readonly ApiKeyScope[];
      readonly scopes: readonly ApiKeyScope[];
      readonly conditionalScopes?: readonly ApiKeyScope[];
    };

const API_ENDPOINT_AUTH = {
  "DELETE /api/organizations/:organizationId": { access: "session-only" },
  "DELETE /api/organizations/:organizationId/api-keys/:apiKeyId": {
    access: "session-only",
  },
  "DELETE /api/organizations/:organizationId/automations/:automationId": {
    access: "api-key",
    scopes: ["automations:write"],
  },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/campaigns/:campaignId/schedule": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contact-imports/:importId": {
    access: "api-key",
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contacts/:contactId": {
    access: "api-key",
    scopes: ["contacts:write"],
  },
  "DELETE /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": {
    access: "api-key",
    anyOfScopes: ["contacts:write", "tags:write"],
    scopes: [],
  },
  "DELETE /api/organizations/:organizationId/images/:imageId": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "DELETE /api/organizations/:organizationId/invitations/:invitationId": {
    access: "session-only",
  },
  "DELETE /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    scopes: ["lists:write"],
  },
  "DELETE /api/organizations/:organizationId/members/:memberId": {
    access: "session-only",
  },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    { access: "session-only" },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    { access: "session-only" },
  "DELETE /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    { access: "session-only" },
  "DELETE /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    scopes: ["segments:write"],
  },
  "DELETE /api/organizations/:organizationId/sending-domains/:sendingDomainId":
    {
      access: "session-only",
    },
  "DELETE /api/organizations/:organizationId/suppressions/:suppressionId": {
    access: "api-key",
    scopes: ["suppressions:write"],
  },
  "DELETE /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    scopes: ["tags:write"],
  },
  "DELETE /api/organizations/:organizationId/templates/:templateId": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "GET /api/account/onboarding-emails": { access: "session-only" },
  "GET /api/account/step-up": { access: "session-only" },
  "GET /api/instance": { access: "public" },
  "GET /api/instance/billing-accounts": { access: "session-only" },
  "GET /api/instance/organizations": { access: "session-only" },
  "GET /api/instance/settings": { access: "session-only" },
  "GET /api/instance/update": { access: "session-only" },
  "GET /api/invitations/pending": { access: "session-only" },
  "GET /api/invitations/preview": { access: "public" },
  "GET /api/organizations": { access: "session-only" },
  "GET /api/organizations/:organizationId": { access: "session-only" },
  "GET /api/organizations/:organizationId/sidebar-counts": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/api-keys": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/automations": {
    access: "api-key",
    scopes: ["automations:read"],
  },
  "GET /api/organizations/:organizationId/automations/:automationId": {
    access: "api-key",
    scopes: ["automations:read"],
  },
  "GET /api/organizations/:organizationId/automations/:automationId/runs": {
    access: "api-key",
    scopes: ["automations:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/automations/:automationId/runs/:runId/steps":
    {
      access: "api-key",
      scopes: ["automations:read"],
    },
  "GET /api/organizations/:organizationId/automations/:automationId/step-counts":
    {
      access: "api-key",
      scopes: ["automations:read"],
    },
  "GET /api/organizations/:organizationId/campaigns": {
    access: "api-key",
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId": {
    access: "api-key",
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/issues": {
    access: "api-key",
    scopes: ["campaigns:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/:campaignId/report": {
    access: "api-key",
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/overview": {
    access: "api-key",
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/campaigns/recipient-count": {
    access: "api-key",
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/contact-fields": {
    access: "api-key",
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports": {
    access: "api-key",
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports/:importId": {
    access: "api-key",
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contact-imports/:importId/skipped-rows":
    { access: "api-key", scopes: ["contacts:read"] },
  "GET /api/organizations/:organizationId/contact-imports/:importId/verification-estimate":
    { access: "api-key", scopes: ["contacts:read"] },
  "GET /api/organizations/:organizationId/contacts": {
    access: "api-key",
    conditionalScopes: ["lists:read", "tags:read"],
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId": {
    access: "api-key",
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/consent-events": {
    access: "api-key",
    scopes: ["contacts:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/events": {
    access: "api-key",
    scopes: ["events:read"],
  },
  "GET /api/organizations/:organizationId/events/names": {
    access: "api-key",
    scopes: ["events:read"],
  },
  "GET /api/organizations/:organizationId/contacts/:contactId/export": {
    access: "api-key",
    scopes: ["contacts:read", "events:read"],
  },
  "GET /api/organizations/:organizationId/contacts/export": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/images": {
    access: "api-key",
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/invitations": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/lists": {
    access: "api-key",
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/lists/:listId/signup-form": {
    access: "api-key",
    scopes: ["lists:read"],
  },
  "GET /api/organizations/:organizationId/members": { access: "session-only" },
  "GET /api/organizations/:organizationId/provider-connections": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-notifications-url":
    { access: "session-only" },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-notifications-url":
    { access: "session-only" },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-notifications-url":
    { access: "session-only" },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-notifications-url":
    { access: "session-only" },
  "GET /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-notifications-url":
    { access: "session-only" },
  "GET /api/organizations/:organizationId/security-events": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/segments": {
    access: "api-key",
    scopes: ["segments:read"],
  },
  "GET /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    scopes: ["segments:read"],
  },
  "GET /api/organizations/:organizationId/segments/:segmentId/contacts": {
    access: "api-key",
    scopes: ["segments:read", "contacts:read"],
  },
  "GET /api/organizations/:organizationId/sending-domains": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/sending-domains/:sendingDomainId": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/ses-setup-sessions/:setupSessionId": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/suppressions": {
    access: "api-key",
    scopes: ["suppressions:read"],
  },
  "GET /api/organizations/:organizationId/tags": {
    access: "api-key",
    scopes: ["tags:read"],
  },
  "GET /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    scopes: ["tags:read"],
  },
  "GET /api/organizations/:organizationId/templates": {
    access: "api-key",
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/templates/:templateId": {
    access: "api-key",
    scopes: ["campaigns:read"],
  },
  "GET /api/organizations/:organizationId/transactional": {
    access: "api-key",
    scopes: ["transactional:read"],
  },
  "GET /api/organizations/:organizationId/transactional/:messageId": {
    access: "api-key",
    scopes: ["transactional:read"],
  },
  "GET /health": { access: "public" },
  "POST /api/account/step-up": { access: "session-only" },
  "POST /api/instance/organizations/:organizationId/suspend": {
    access: "session-only",
  },
  "POST /api/instance/organizations/:organizationId/unsuspend": {
    access: "session-only",
  },
  "POST /api/instance/settings/system-mailer/test": {
    access: "session-only",
  },
  "POST /api/instance/setup": { access: "public" },
  "POST /api/invitations/accept": { access: "session-only" },
  "POST /api/invitations/accept-new-account": { access: "public" },
  "POST /api/invitations/pending/:invitationId/accept": {
    access: "session-only",
  },
  "POST /api/organizations": { access: "session-only" },
  "POST /api/organizations/:organizationId/api-keys": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/automations": {
    access: "api-key",
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/archive": {
    access: "api-key",
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/pause": {
    access: "api-key",
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/publish": {
    access: "api-key",
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/resume": {
    access: "api-key",
    scopes: ["automations:write"],
  },
  "POST /api/organizations/:organizationId/automations/:automationId/simulate":
    {
      access: "api-key",
      scopes: ["automations:read", "contacts:read"],
    },
  "POST /api/organizations/:organizationId/automations/:automationId/test-send":
    {
      access: "api-key",
      scopes: ["automations:write"],
    },
  "POST /api/organizations/:organizationId/campaigns": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/cancel": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/duplicate": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/pause": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/preview": {
    access: "api-key",
    conditionalScopes: ["contacts:read"],
    scopes: ["campaigns:read"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/resume": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/send": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/campaigns/:campaignId/test-send": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/contact-fields": {
    access: "api-key",
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contact-imports": {
    access: "api-key",
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contact-imports/:importId/start": {
    access: "api-key",
    conditionalScopes: ["lists:write"],
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contacts": {
    access: "api-key",
    conditionalScopes: ["lists:write"],
    scopes: ["contacts:write"],
  },
  "POST /api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/unsubscribe":
    {
      access: "api-key",
      scopes: ["contacts:write"],
    },
  "POST /api/organizations/:organizationId/contacts/:contactId/tags/:tagId": {
    access: "api-key",
    anyOfScopes: ["contacts:write", "tags:write"],
    scopes: [],
  },
  "POST /api/organizations/:organizationId/contacts/tags/attach": {
    access: "api-key",
    anyOfScopes: ["contacts:write", "tags:write"],
    scopes: [],
  },
  "POST /api/organizations/:organizationId/contacts/tags/detach": {
    access: "api-key",
    anyOfScopes: ["contacts:write", "tags:write"],
    scopes: [],
  },
  "POST /api/organizations/:organizationId/events": {
    access: "api-key",
    scopes: ["events:write"],
  },
  "POST /api/organizations/:organizationId/images": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/invitations": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/invitations/:invitationId/resend": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/lists": {
    access: "api-key",
    scopes: ["lists:write"],
  },
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions": {
    access: "api-key",
    scopes: ["lists:write"],
  },
  "POST /api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation":
    {
      access: "api-key",
      scopes: ["lists:write"],
    },
  "POST /api/organizations/:organizationId/provider-connections": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/provider-connections/inspect": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/provider-connections/postmark/broadcast-stream":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/setup":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/setup":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/setup":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-identities":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/poll":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox/verify":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/test-emails":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/segments": {
    access: "api-key",
    scopes: ["segments:write"],
  },
  "POST /api/organizations/:organizationId/segments/preview": {
    access: "api-key",
    scopes: ["segments:read", "contacts:read"],
  },
  "POST /api/organizations/:organizationId/sending-domains": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/check":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/sending-domains/:sendingDomainId/cloudflare-dns":
    { access: "session-only" },
  "POST /api/organizations/:organizationId/ses-setup-sessions": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/suppressions": {
    access: "api-key",
    scopes: ["suppressions:write"],
  },
  "POST /api/organizations/:organizationId/tags": {
    access: "api-key",
    scopes: ["tags:write"],
  },
  "POST /api/organizations/:organizationId/templates": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/templates/:templateId/campaigns": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "POST /api/organizations/:organizationId/tracking-domain/cloudflare-dns": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/tracking-domain/verify": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/transactional/send": {
    access: "api-key",
    scopes: ["transactional:send"],
  },
  "PUT /api/account/onboarding-emails": { access: "session-only" },
  "PUT /api/instance/settings/sign-up": { access: "session-only" },
  "PUT /api/instance/settings/system-mailer": { access: "session-only" },
  "PUT /api/instance/settings/telemetry": { access: "session-only" },
  "PUT /api/organizations/:organizationId/automations/:automationId": {
    access: "api-key",
    scopes: ["automations:write"],
  },
  "PUT /api/organizations/:organizationId/campaigns/:campaignId": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "PUT /api/organizations/:organizationId/campaigns/:campaignId/schedule": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "PUT /api/organizations/:organizationId/contact-fields/:contactFieldId": {
    access: "api-key",
    scopes: ["contacts:write"],
  },
  "PUT /api/organizations/:organizationId/contacts/:contactId": {
    access: "api-key",
    scopes: ["contacts:write"],
  },
  "PUT /api/organizations/:organizationId/lists/:listId": {
    access: "api-key",
    scopes: ["lists:write"],
  },
  "PUT /api/organizations/:organizationId/lists/:listId/signup-form": {
    access: "api-key",
    scopes: ["lists:write"],
  },
  "PUT /api/organizations/:organizationId/members/:memberId/role": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/name": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/onboarding-goal": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/postal-address": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId":
    { access: "session-only" },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/campaign-default":
    { access: "session-only" },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/mailgun-webhooks/signing-key":
    { access: "session-only" },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/postmark-webhooks/secret":
    { access: "session-only" },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/sendgrid-webhooks/public-key":
    { access: "session-only" },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-bounce-mailbox":
    { access: "session-only" },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/smtp-webhooks/signing-secret":
    { access: "session-only" },
  "PUT /api/organizations/:organizationId/provider-connections/:providerConnectionId/transactional-default":
    { access: "session-only" },
  "PUT /api/organizations/:organizationId/segments/:segmentId": {
    access: "api-key",
    scopes: ["segments:write"],
  },
  "PUT /api/organizations/:organizationId/sending-domains/:sendingDomainId": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/tags/:tagId": {
    access: "api-key",
    scopes: ["tags:write"],
  },
  "PUT /api/organizations/:organizationId/templates/:templateId": {
    access: "api-key",
    scopes: ["campaigns:write"],
  },
  "GET /api/organizations/:organizationId/integrations/address-verification": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/integrations/address-verification": {
    access: "session-only",
  },
  "PATCH /api/organizations/:organizationId/integrations/address-verification":
    {
      access: "session-only",
    },
  "DELETE /api/organizations/:organizationId/integrations/address-verification":
    {
      access: "session-only",
    },
  "GET /api/organizations/:organizationId/incoming-webhooks": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/incoming-webhooks": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    access: "session-only",
  },
  "DELETE /api/organizations/:organizationId/incoming-webhooks/:webhookId": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/incoming-webhooks/:webhookId/rotate-secret":
    {
      access: "session-only",
    },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/deliveries":
    {
      access: "session-only",
    },
  "GET /api/organizations/:organizationId/incoming-webhooks/:webhookId/samples":
    {
      access: "session-only",
    },
  "GET /api/organizations/:organizationId/settings/address-checks": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/settings/address-checks": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/tracking-domain": {
    access: "session-only",
  },
  "GET /api/organizations/:organizationId/billing": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/billing/checkout": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/billing/portal": {
    access: "session-only",
  },
  "POST /api/organizations/:organizationId/billing/high-volume-verification-request":
    {
      access: "session-only",
    },
  "POST /api/organizations/:organizationId/billing/extend-trial": {
    access: "session-only",
  },
  "PUT /api/organizations/:organizationId/billing/plan": {
    access: "session-only",
  },
  "PUT /api/instance/billing-accounts/:billingAccountId/beta": {
    access: "session-only",
  },
  "PUT /api/instance/billing-accounts/:billingAccountId/high-volume-verification":
    {
      access: "session-only",
    },
} as const satisfies Readonly<Record<string, EndpointAuth>>;

const OPENAPI_HTTP_METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
] as const satisfies readonly OpenApi.OpenAPISpecMethodName[];

const OPENAPI_PATH_PARAM = /:(?<param>[A-Za-z0-9_]+)/gu;

const toOpenApiEndpointKey = (endpointKey: string) =>
  endpointKey.replaceAll(OPENAPI_PATH_PARAM, "{$<param>}");

const collectOpenApiOperationsByEndpoint = (spec: OpenApi.OpenAPISpec) => {
  const operations = new Map<string, OpenApi.OpenAPISpecOperation>();

  for (const [path, pathItem] of Object.entries(spec.paths)) {
    for (const method of OPENAPI_HTTP_METHODS) {
      const operation = pathItem[method];

      if (!operation) {
        continue;
      }

      operations.set(`${method.toUpperCase()} ${path}`, operation);
    }
  }

  return operations;
};

const extractDocumentedScopes = (description: string | undefined) =>
  API_KEY_SCOPES.filter((scope) =>
    (description ?? "").includes(`\`${scope}\``)
  );

const allEndpointsInContract = () => {
  const endpoints: string[] = [];

  HttpApi.reflect(MailquiltApi, {
    onEndpoint: ({ endpoint }) => {
      endpoints.push(`${endpoint.method} ${endpoint.path}`);
    },
    onGroup: () => null,
  });

  return endpoints.toSorted();
};

layer(TestApp, { timeout: "2 minutes" })(
  "API keys and OpenAPI reference",
  (test) => {
    test("declares the API key scope or session-only rule for every endpoint in MailquiltApi", () => {
      assert.deepStrictEqual(
        Object.keys(API_ENDPOINT_AUTH).toSorted(),
        allEndpointsInContract()
      );
    });

    test("keeps mailquiltOpenApiDocument() in sync with API_ENDPOINT_AUTH for every endpoint", () => {
      const spec = mailquiltOpenApiDocument();
      const operations = collectOpenApiOperationsByEndpoint(spec);

      const expectedKeys = Object.keys(API_ENDPOINT_AUTH)
        .map(toOpenApiEndpointKey)
        .toSorted();

      assert.deepStrictEqual([...operations.keys()].toSorted(), expectedKeys);

      for (const [endpointKey, auth] of Object.entries(API_ENDPOINT_AUTH)) {
        const openApiKey = toOpenApiEndpointKey(endpointKey);
        const operation = operations.get(openApiKey);

        assert.isDefined(
          operation,
          `Missing OpenAPI operation for ${openApiKey}`
        );

        if (auth.access === "api-key") {
          assert.deepStrictEqual(
            operation.security,
            [{ bearerAuth: [] }],
            `${openApiKey} must declare bearerAuth`
          );

          const expectedScopes = [
            ...auth.scopes,
            ...("anyOfScopes" in auth ? auth.anyOfScopes : []),
            ...("conditionalScopes" in auth ? auth.conditionalScopes : []),
          ].toSorted();

          assert.deepStrictEqual(
            extractDocumentedScopes(operation.description).toSorted(),
            expectedScopes,
            `${openApiKey} must document exact API key scopes (${expectedScopes.join(", ")})`
          );
          assert.isFalse(
            (operation.description ?? "").includes("Session-only"),
            `${openApiKey} must not be documented as Session-only`
          );
        } else if (auth.access === "session-only") {
          assert.deepStrictEqual(
            operation.security,
            [],
            `${openApiKey} is session-only and must omit bearerAuth`
          );
          assert.include(
            operation.description ?? "",
            "Session-only",
            `${openApiKey} must be documented as Session-only`
          );
          assert.deepStrictEqual(
            extractDocumentedScopes(operation.description),
            [],
            `${openApiKey} is session-only and must not list API key scopes`
          );
        } else {
          assert.deepStrictEqual(
            operation.security,
            [],
            `${openApiKey} is public and must omit bearerAuth`
          );
          assert.isFalse(
            (operation.description ?? "").includes("Session-only"),
            `${openApiKey} is public and must omit Session-only`
          );
          assert.deepStrictEqual(
            extractDocumentedScopes(operation.description),
            [],
            `${openApiKey} is public and must not list API key scopes`
          );
        }
      }
    });

    test.effect(
      "creates a hashed mq_ key shown once, alerts owners, records security events, tracks lastUsedAt, enforces scopes and revokes",
      () =>
        Effect.gen(function* apiKeyLifecycle() {
          const { client: owner, params } = yield* ownOrganization;
          const outbox = yield* SystemMailerOutbox;
          const sql = yield* SqlClient.SqlClient;

          const created = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Sync worker",
              scopes: ["contacts:read", "lists:read"],
            },
          });

          assert.isTrue(created.token.startsWith(API_KEY_TOKEN_PREFIX));
          assert.strictEqual(created.apiKey.name, "Sync worker");
          assert.strictEqual(
            created.apiKey.prefix,
            created.token.slice(0, created.apiKey.prefix.length)
          );
          assert.deepStrictEqual(created.apiKey.scopes, [
            "contacts:read",
            "lists:read",
          ]);
          assert.isNull(created.apiKey.lastUsedAt);
          assert.isNull(created.apiKey.revokedAt);

          const expectedHash = yield* hashApiKeyToken(created.token);

          const storedRows = yield* sql<{
            readonly prefix: string;
            readonly token_hash: string;
          }>`
            select prefix, token_hash
            from api_keys
            where id = ${created.apiKey.id}
          `;

          assert.strictEqual(storedRows.length, 1);
          assert.strictEqual(storedRows[0]?.token_hash, expectedHash);
          assert.notStrictEqual(storedRows[0]?.token_hash, created.token);
          assert.notStrictEqual(storedRows[0]?.prefix, created.token);

          const listed = yield* owner.apiKeys.list({ params });
          assert.strictEqual(listed.length, 1);
          assert.strictEqual(listed[0]?.id, created.apiKey.id);
          assert.isFalse("token" in (listed[0] ?? {}));

          const sentAlerts = (yield* outbox.sent).filter(
            (email) =>
              email.subject ===
              securityAlertEmailSubject("Acme", "API key created")
          );

          assert.isAbove(sentAlerts.length, 0);
          assert.isFalse(
            sentAlerts.some((email) => email.text.includes(created.token))
          );

          const eventsAfterCreate = yield* owner.securityEvents.list({
            params,
            query: { kind: "api_key_created" },
          });

          assert.strictEqual(eventsAfterCreate.events.length, 1);
          assert.isFalse(
            eventsAfterCreate.events[0]?.summary.includes(created.token)
          );

          const apiKeyClient = yield* clientWithApiKey(created.token);

          const missingScopeBeforeUse = yield* Effect.flip(
            apiKeyClient.contacts.create({
              params,
              payload: { email: "blocked-before-use@example.com" },
            })
          );

          assert.strictEqual(missingScopeBeforeUse._tag, "InsufficientScope");

          const afterUnauthorized = yield* owner.apiKeys.list({ params });
          assert.isNull(afterUnauthorized[0]?.lastUsedAt);

          const contactsPage = yield* apiKeyClient.contacts.list({
            params,
            query: {},
          });

          assert.deepStrictEqual(contactsPage.contacts, []);

          const afterUse = yield* owner.apiKeys.list({ params });
          assert.isNotNull(afterUse[0]?.lastUsedAt);

          const missingScope = yield* Effect.flip(
            apiKeyClient.contacts.create({
              params,
              payload: { email: "blocked@example.com" },
            })
          );

          assert.strictEqual(missingScope._tag, "InsufficientScope");

          yield* owner.apiKeys.revoke({
            params: { ...params, apiKeyId: created.apiKey.id },
          });

          const eventsAfterRevoke = yield* owner.securityEvents.list({
            params,
            query: { kind: "api_key_revoked" },
          });

          assert.strictEqual(eventsAfterRevoke.events.length, 1);

          const afterRevoke = yield* Effect.flip(
            apiKeyClient.contacts.list({ params, query: {} })
          );

          assert.strictEqual(afterRevoke._tag, "SignInRequired");

          const revokeAgain = yield* Effect.flip(
            owner.apiKeys.revoke({
              params: { ...params, apiKeyId: created.apiKey.id },
            })
          );

          assert.strictEqual(revokeAgain._tag, "ApiKeyNotFound");
        })
    );

    test.effect(
      "requires both campaigns:read and contacts:read to preview a Campaign for a Contact, while campaigns:read alone suffices for a sample preview",
      () =>
        Effect.gen(function* campaignPreviewScopes() {
          const { client: owner, params } = yield* ownOrganization;

          const list = yield* owner.lists.create({
            params,
            payload: { name: "Newsletter" },
          });

          const connection = yield* owner.providerConnections.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme News" },
              name: "SMTP Relay",
              smtp: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
              },
            },
          });

          const contact = yield* owner.contacts.create({
            params,
            payload: {
              email: "grace@example.com",
              listIds: [list.id],
            },
          });

          const campaign = yield* owner.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: "<p>Hello {{ email }}</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Hello {{ email }}",
            },
          });

          const campaignsOnlyKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Campaigns read only",
              scopes: ["campaigns:read"],
            },
          });

          const campaignsAndContactsKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Campaigns and contacts read",
              scopes: ["campaigns:read", "contacts:read"],
            },
          });

          const campaignsOnlyClient = yield* clientWithApiKey(
            campaignsOnlyKey.token
          );

          const bothScopesClient = yield* clientWithApiKey(
            campaignsAndContactsKey.token
          );

          const samplePreview = yield* campaignsOnlyClient.campaigns.preview({
            params: { ...params, campaignId: campaign.id },
            payload: { email: "sample@example.com" },
          });

          assert.isTrue(samplePreview.html.includes("sample@example.com"));

          const deniedContactPreview = yield* Effect.flip(
            campaignsOnlyClient.campaigns.preview({
              params: { ...params, campaignId: campaign.id },
              payload: { contactId: contact.id },
            })
          );

          assert.strictEqual(deniedContactPreview._tag, "InsufficientScope");

          if (deniedContactPreview._tag === "InsufficientScope") {
            assert.strictEqual(deniedContactPreview.required, "contacts:read");
          }

          const allowedContactPreview =
            yield* bothScopesClient.campaigns.preview({
              params: { ...params, campaignId: campaign.id },
              payload: { contactId: contact.id },
            });

          assert.isTrue(
            allowedContactPreview.html.includes("grace@example.com")
          );
        })
    );

    test.effect(
      "requires both contacts:read and events:read scopes for single-Contact GDPR exports",
      () =>
        Effect.gen(function* exportContactRequiresEventsScope() {
          const owner = yield* signedInClient;

          const org = yield* owner.organizations.create({
            payload: { name: "GDPR Scope Org" },
          });

          const params = { organizationId: org.id };

          const contact = yield* owner.contacts.create({
            params,
            payload: { email: "gdpr-scope@example.com" },
          });

          const contactsOnlyKey = yield* owner.apiKeys.create({
            params,
            payload: { name: "Contacts only", scopes: ["contacts:read"] },
          });

          const contactsAndEventsKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Contacts and events",
              scopes: ["contacts:read", "events:read"],
            },
          });

          const contactsOnlyClient = yield* clientWithApiKey(
            contactsOnlyKey.token
          );

          const bothClient = yield* clientWithApiKey(
            contactsAndEventsKey.token
          );

          const denied = yield* Effect.flip(
            contactsOnlyClient.contacts.exportContact({
              params: { ...params, contactId: contact.id },
            })
          );

          assert.strictEqual(denied._tag, "InsufficientScope");

          if (denied._tag === "InsufficientScope") {
            assert.strictEqual(denied.required, "events:read");
          }

          const allowed = yield* bothClient.contacts.exportContact({
            params: { ...params, contactId: contact.id },
          });

          assert.strictEqual(allowed.body.contact.id, contact.id);
        })
    );

    test.effect(
      "requires a recent sign-in within 10 minutes to create an API key",
      () =>
        Effect.gen(function* recentSignInForApiKey() {
          const { client: owner, params } = yield* ownOrganization;
          const sql = yield* SqlClient.SqlClient;

          const members = yield* owner.members.list({ params });
          const ownerEmail = members[0]?.email ?? "";

          yield* sql`
            update sessions
            set created_at = now() - interval '11 minutes'
            where user_id = (select id from users where lower(email) = lower(${ownerEmail}))
          `;

          const stale = yield* Effect.flip(
            owner.apiKeys.create({
              params,
              payload: {
                name: "Stale session key",
                scopes: ["contacts:read"],
              },
            })
          );

          assert.strictEqual(stale._tag, "RecentSignInRequired");
        })
    );

    test.effect(
      "refuses cross-Organization access and session-only sensitive endpoints with an API key",
      () =>
        Effect.gen(function* crossTenantAndSessionOnly() {
          const orgA = yield* ownOrganization;
          const orgB = yield* ownOrganization;

          const created = yield* orgA.client.apiKeys.create({
            params: orgA.params,
            payload: {
              name: "Org A full public key",
              scopes: [
                "contacts:read",
                "contacts:write",
                "lists:read",
                "lists:write",
                "campaigns:read",
                "campaigns:write",
                "suppressions:read",
                "suppressions:write",
              ],
            },
          });

          const apiKeyClient = yield* clientWithApiKey(created.token);

          const crossTenant = yield* Effect.flip(
            apiKeyClient.contacts.list({
              params: orgB.params,
              query: {},
            })
          );

          assert.strictEqual(crossTenant._tag, "OrganizationNotFound");

          const createKeyWithKey = yield* Effect.flip(
            apiKeyClient.apiKeys.create({
              params: orgA.params,
              payload: { name: "Nested", scopes: ["contacts:read"] },
            })
          );

          assert.strictEqual(createKeyWithKey._tag, "SignInRequired");

          const deleteOrgWithKey = yield* Effect.flip(
            apiKeyClient.organizations.delete({ params: orgA.params })
          );

          assert.strictEqual(deleteOrgWithKey._tag, "SignInRequired");

          const inviteWithKey = yield* Effect.flip(
            apiKeyClient.invitations.create({
              params: orgA.params,
              payload: { email: "nope@example.com", role: "member" },
            })
          );

          assert.strictEqual(inviteWithKey._tag, "SignInRequired");

          const securityEventsWithKey = yield* Effect.flip(
            apiKeyClient.securityEvents.list({
              params: orgA.params,
              query: {},
            })
          );

          assert.strictEqual(securityEventsWithKey._tag, "SignInRequired");

          const exportWithKey = yield* Effect.flip(
            apiKeyClient.contacts.export({
              params: orgA.params,
              query: {},
            })
          );

          assert.strictEqual(exportWithKey._tag, "SignInRequired");

          const membersWithKey = yield* Effect.flip(
            apiKeyClient.members.list({ params: orgA.params })
          );

          assert.strictEqual(membersWithKey._tag, "SignInRequired");

          const providersWithKey = yield* Effect.flip(
            apiKeyClient.providerConnections.list({ params: orgA.params })
          );

          assert.strictEqual(providersWithKey._tag, "SignInRequired");

          const domainsWithKey = yield* Effect.flip(
            apiKeyClient.sendingDomains.list({ params: orgA.params })
          );

          assert.strictEqual(domainsWithKey._tag, "SignInRequired");

          const otherUser = yield* signedInClient;

          const otherCreate = yield* Effect.flip(
            otherUser.apiKeys.create({
              params: orgA.params,
              payload: { name: "Intruder", scopes: ["contacts:read"] },
            })
          );

          assert.strictEqual(otherCreate._tag, "OrganizationNotFound");
        })
    );

    test.effect(
      "enforces Authorization precedence and isolation when both Authorization and session Cookie are sent",
      () =>
        Effect.gen(function* authPrecedenceWithCookie() {
          const fetch = yield* AppFetch;
          const ownerA = yield* signUpAndSignIn(uniqueEmail());
          const ownerB = yield* signUpAndSignIn(uniqueEmail());

          const orgA = yield* ownerA.client.organizations.create({
            payload: { name: "Org A Precedence" },
          });

          const orgB = yield* ownerB.client.organizations.create({
            payload: { name: "Org B Precedence" },
          });

          const orgAParams = { organizationId: orgA.id };
          const orgBParams = { organizationId: orgB.id };

          const readOnlyKeyA = yield* ownerA.client.apiKeys.create({
            params: orgAParams,
            payload: {
              name: "Org A read-only",
              scopes: ["contacts:read"],
            },
          });

          const keyB = yield* ownerB.client.apiKeys.create({
            params: orgBParams,
            payload: {
              name: "Org B read-only",
              scopes: ["contacts:read"],
            },
          });

          const contactsPath = `/api/organizations/${orgA.id}/contacts`;
          const apiKeysPath = `/api/organizations/${orgA.id}/api-keys`;

          const validKeyWithOwnerCookie = yield* rawApiKeyFetch(
            "GET",
            contactsPath,
            readOnlyKeyA.token,
            { cookie: ownerA.cookie }
          );

          assert.strictEqual(validKeyWithOwnerCookie.status, 200);
          assert.strictEqual(
            validKeyWithOwnerCookie.headers.get("ratelimit-limit"),
            String(API_KEY_RATE_LIMIT.max)
          );

          const keysAfterUse = yield* ownerA.client.apiKeys.list({
            params: orgAParams,
          });

          assert.isNotNull(
            keysAfterUse.find((item) => item.id === readOnlyKeyA.apiKey.id)
              ?.lastUsedAt
          );

          const validKeyWithForeignCookie = yield* rawApiKeyFetch(
            "GET",
            contactsPath,
            readOnlyKeyA.token,
            { cookie: ownerB.cookie }
          );

          assert.strictEqual(validKeyWithForeignCookie.status, 200);
          assert.strictEqual(
            validKeyWithForeignCookie.headers.get("ratelimit-limit"),
            String(API_KEY_RATE_LIMIT.max)
          );

          const insufficientScopeWithOwnerCookie = yield* Effect.promise(() =>
            fetch(`${APP_URL}${contactsPath}`, {
              body: JSON.stringify({ email: "blocked-by-scope@example.com" }),
              headers: {
                authorization: `Bearer ${readOnlyKeyA.token}`,
                "content-type": "application/json",
                cookie: ownerA.cookie,
              },
              method: "POST",
            })
          );

          assert.strictEqual(insufficientScopeWithOwnerCookie.status, 403);
          assert.deepStrictEqual(
            yield* Effect.promise(() =>
              insufficientScopeWithOwnerCookie.json()
            ),
            {
              _tag: "InsufficientScope",
              required: "contacts:write",
            }
          );

          const invalidKeyWithOwnerCookie = yield* rawApiKeyFetch(
            "GET",
            contactsPath,
            `${API_KEY_TOKEN_PREFIX}not-a-real-token`,
            { cookie: ownerA.cookie }
          );

          assert.strictEqual(invalidKeyWithOwnerCookie.status, 401);
          assert.deepStrictEqual(
            yield* Effect.promise(() => invalidKeyWithOwnerCookie.json()),
            { _tag: "SignInRequired" }
          );

          const foreignKeyWithOwnerCookie = yield* rawApiKeyFetch(
            "GET",
            contactsPath,
            keyB.token,
            { cookie: ownerA.cookie }
          );

          assert.strictEqual(foreignKeyWithOwnerCookie.status, 404);
          assert.deepStrictEqual(
            yield* Effect.promise(() => foreignKeyWithOwnerCookie.json()),
            { _tag: "OrganizationNotFound" }
          );

          const sessionOnlyWithValidBearerAndCookie = yield* rawApiKeyFetch(
            "GET",
            apiKeysPath,
            readOnlyKeyA.token,
            { cookie: ownerA.cookie }
          );

          assert.strictEqual(sessionOnlyWithValidBearerAndCookie.status, 401);
          assert.deepStrictEqual(
            yield* Effect.promise(() =>
              sessionOnlyWithValidBearerAndCookie.json()
            ),
            { _tag: "SignInRequired" }
          );

          const sessionOnlyWithMalformedAuthAndCookie = yield* Effect.promise(
            () =>
              fetch(`${APP_URL}${apiKeysPath}`, {
                headers: {
                  authorization: "Basic dXNlcjpwYXNz",
                  cookie: ownerA.cookie,
                },
                method: "GET",
              })
          );

          assert.strictEqual(sessionOnlyWithMalformedAuthAndCookie.status, 401);
          assert.deepStrictEqual(
            yield* Effect.promise(() =>
              sessionOnlyWithMalformedAuthAndCookie.json()
            ),
            { _tag: "SignInRequired" }
          );

          const sessionOnlyCookieControl = yield* Effect.promise(() =>
            fetch(`${APP_URL}${apiKeysPath}`, {
              headers: { cookie: ownerA.cookie },
              method: "GET",
            })
          );

          assert.strictEqual(sessionOnlyCookieControl.status, 200);
          assert.strictEqual(
            sessionOnlyCookieControl.headers.get("ratelimit-limit"),
            String(DASHBOARD_API_RATE_LIMIT.max)
          );
        })
    );

    test.effect(
      "enforces 600 requests/minute per key with RateLimit-* and Retry-After headers and resets after the window",
      () =>
        Effect.gen(function* perKeyRateLimit() {
          const { client: owner, params } = yield* ownOrganization;
          const sql = yield* SqlClient.SqlClient;

          const created = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Rate limited key",
              scopes: ["contacts:read"],
            },
          });

          const path = `/api/organizations/${params.organizationId}/contacts`;

          const first = yield* rawApiKeyFetch("GET", path, created.token);
          assert.strictEqual(first.status, 200);
          assert.strictEqual(
            first.headers.get("ratelimit-limit"),
            String(API_KEY_RATE_LIMIT.max)
          );
          assert.strictEqual(
            first.headers.get("ratelimit-remaining"),
            String(API_KEY_RATE_LIMIT.max - 1)
          );
          assert.isNotNull(first.headers.get("ratelimit-reset"));
          assert.isNull(first.headers.get("retry-after"));

          const rateLimitKey = `api-key:${created.apiKey.id}`;

          yield* sql`
            update rate_limits
            set count = ${API_KEY_RATE_LIMIT.max}
            where key = ${rateLimitKey}
          `;

          const blocked = yield* rawApiKeyFetch("GET", path, created.token);
          assert.strictEqual(blocked.status, 429);
          assert.strictEqual(
            blocked.headers.get("ratelimit-limit"),
            String(API_KEY_RATE_LIMIT.max)
          );
          assert.strictEqual(blocked.headers.get("ratelimit-remaining"), "0");
          assert.isNotNull(blocked.headers.get("ratelimit-reset"));
          assert.isAbove(Number(blocked.headers.get("retry-after")), 0);

          yield* sql`
            update rate_limits
            set reset_at = now() - interval '1 second'
            where key = ${rateLimitKey}
          `;

          const recovered = yield* rawApiKeyFetch("GET", path, created.token);
          assert.strictEqual(recovered.status, 200);
          assert.strictEqual(
            recovered.headers.get("ratelimit-remaining"),
            String(API_KEY_RATE_LIMIT.max - 1)
          );
        })
    );

    test.effect(
      "denies CORS and refuses browser cross-origin API-key requests",
      () =>
        Effect.gen(function* denyCorsForApiKeys() {
          const { client: owner, params } = yield* ownOrganization;
          const fetch = yield* AppFetch;

          const created = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Server key",
              scopes: ["contacts:read"],
            },
          });

          const path = `/api/organizations/${params.organizationId}/contacts`;

          const serverResponse = yield* rawApiKeyFetch(
            "GET",
            path,
            created.token
          );

          assert.strictEqual(serverResponse.status, 200);
          assert.isNull(
            serverResponse.headers.get("access-control-allow-origin")
          );

          const browserResponse = yield* rawApiKeyFetch(
            "GET",
            path,
            created.token,
            { origin: "https://evil.example" }
          );

          assert.strictEqual(browserResponse.status, 401);
          assert.isNull(
            browserResponse.headers.get("access-control-allow-origin")
          );

          const preflight = yield* Effect.promise(() =>
            fetch(`${APP_URL}${path}`, {
              headers: {
                "access-control-request-headers": "authorization",
                "access-control-request-method": "GET",
                origin: "https://evil.example",
              },
              method: "OPTIONS",
            })
          );

          assert.isNull(preflight.headers.get("access-control-allow-origin"));
          assert.isNull(preflight.headers.get("access-control-allow-headers"));
        })
    );

    test.effect(
      "serves the generated OpenAPI 3.1 document at GET /api/openapi.json",
      () =>
        Effect.gen(function* openApiSpec() {
          const fetch = yield* AppFetch;

          const response = yield* Effect.promise(() =>
            fetch(`${APP_URL}/api/openapi.json`)
          );

          assert.strictEqual(response.status, 200);
          assert.include(
            response.headers.get("content-type") ?? "",
            "application/json"
          );
          assert.strictEqual(response.headers.get("vary"), "Accept-Encoding");

          const rawEtag = response.headers.get("etag");

          assert.isNotNull(rawEtag);

          const body = yield* Effect.promise(() => response.json());
          const spec = decodeOpenApi(body);

          assert.strictEqual(spec.openapi, "3.1.0");
          assert.strictEqual(spec.info.title, "Mailquilt API");
          assert.strictEqual(
            spec.components.securitySchemes.bearerAuth.type,
            "http"
          );
          assert.strictEqual(
            spec.components.securitySchemes.bearerAuth.scheme,
            "bearer"
          );
          assert.isDefined(
            spec.paths["/api/organizations/{organizationId}/api-keys"]
          );
          assert.isDefined(
            spec.paths["/api/organizations/{organizationId}/contacts"]
          );
          assert.isDefined(
            spec.paths["/api/organizations/{organizationId}/campaigns"]
          );

          const brResponse = yield* Effect.promise(() =>
            fetch(`${APP_URL}/api/openapi.json`, {
              headers: { "accept-encoding": "br, gzip" },
            })
          );

          assert.strictEqual(brResponse.status, 200);
          assert.strictEqual(brResponse.headers.get("content-encoding"), "br");
          assert.strictEqual(brResponse.headers.get("vary"), "Accept-Encoding");

          const brEtag = brResponse.headers.get("etag") ?? "";

          assert.include(brEtag, "-br");
          assert.notStrictEqual(brEtag, rawEtag);

          const notModified = yield* Effect.promise(() =>
            fetch(`${APP_URL}/api/openapi.json`, {
              headers: {
                "accept-encoding": "br",
                "if-none-match": brEtag,
              },
            })
          );

          assert.strictEqual(notModified.status, 304);
          assert.strictEqual(
            notModified.headers.get("vary"),
            "Accept-Encoding"
          );
          assert.strictEqual(notModified.headers.get("etag"), brEtag);
        })
    );
  }
);
