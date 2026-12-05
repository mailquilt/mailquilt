import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import { hashApiKeyToken } from "@repo/core";
import { SystemMailerOutbox } from "@repo/core/testing";
import {
  API_KEY_RATE_LIMIT,
  API_KEY_TOKEN_PREFIX,
  securityAlertEmailSubject,
} from "@repo/domain";
import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { ownOrganization, signedInClient } from "./accounts.ts";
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

layer(TestApp, { timeout: "2 minutes" })(
  "API keys and OpenAPI reference",
  (test) => {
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
        })
    );
  }
);
