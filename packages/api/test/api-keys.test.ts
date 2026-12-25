import { assert, layer } from "@effect/vitest";
import { mailquiltOpenApiDocument } from "@repo/contract";
import { hashApiKeyToken } from "@repo/core";
import { SystemMailerOutbox } from "@repo/core/testing";
import {
  API_KEY_RATE_LIMIT,
  API_KEY_SCOPES,
  API_KEY_TOKEN_PREFIX,
  DASHBOARD_API_RATE_LIMIT,
  securityAlertEmailSubject,
} from "@repo/domain";
import { Effect, Schema } from "effect";
import type { OpenApi } from "effect/http-api";
import { SqlClient } from "effect/sql";

import {
  clientWithApiKey,
  ownOrganization,
  signUpAndSignIn,
  uniqueEmail,
} from "./accounts.ts";
import { allEndpointsInContract, ENDPOINT_MATRIX } from "./endpoint-matrix.ts";
import type { EndpointMatrixEntry } from "./endpoint-matrix.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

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

layer(TestApp, { timeout: "2 minutes" })(
  "API keys and OpenAPI reference",
  (test) => {
    test("declares the API key scope or session-only rule for every endpoint in MailquiltApi", () => {
      assert.deepStrictEqual(
        Object.keys(ENDPOINT_MATRIX).toSorted(),
        allEndpointsInContract()
      );
    });

    test("keeps mailquiltOpenApiDocument() in sync with ENDPOINT_MATRIX for every endpoint", () => {
      const spec = mailquiltOpenApiDocument();
      const operations = collectOpenApiOperationsByEndpoint(spec);

      const expectedKeys = Object.keys(ENDPOINT_MATRIX)
        .map(toOpenApiEndpointKey)
        .toSorted();

      assert.deepStrictEqual([...operations.keys()].toSorted(), expectedKeys);

      for (const [endpointKey, auth] of Object.entries<EndpointMatrixEntry>(
        ENDPOINT_MATRIX
      )) {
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
            ...(auth.anyOfScopes ?? []),
            ...(auth.conditionalCases?.map((item) => item.required) ?? []),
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
            [{ cookieAuth: [] }],
            `${openApiKey} is session-only and must require cookieAuth`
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
