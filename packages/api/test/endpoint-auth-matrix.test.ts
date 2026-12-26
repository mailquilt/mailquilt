import { assert, layer } from "@effect/vitest";
import { QueueInbox } from "@repo/core/testing";
import { API_KEY_SCOPES, ListIdSchema } from "@repo/domain";
import type { ApiKeyScope } from "@repo/domain";
import { Context, Effect, Layer, Stream } from "effect";

import { clientWithApiKey, signedInClient, uniqueEmail } from "./accounts.ts";
import {
  allEndpointsInContract,
  ENDPOINT_MATRIX,
  seedEndpointMatrixTarget,
} from "./endpoint-matrix.ts";
import type {
  EndpointMatrixEntry,
  EndpointMatrixTarget,
  MatrixClient,
} from "./endpoint-matrix.ts";
import { ApiClient, TestApp } from "./harness.ts";

const toNonEmptyScopes = (scopes: readonly ApiKeyScope[]) => {
  const [first, ...rest] = scopes;

  if (first === undefined) {
    throw new Error("Expected at least one API key scope");
  }

  return [first, ...rest] satisfies readonly [ApiKeyScope, ...ApiKeyScope[]];
};

const AUTH_OR_TRANSPORT_ERRORS = new Set([
  "SignInRequired",
  "InsufficientScope",
  "InsufficientRole",
  "OrganizationNotFound",
  "HttpClientError",
]);

const assertAllowedOutcome = (
  endpointKey: string,
  result: Effect.Effect<unknown, { readonly _tag: string }>
) =>
  Effect.gen(function* checkAllowed() {
    const outcome = yield* Effect.result(result);

    if (outcome._tag === "Failure") {
      assert.isFalse(
        AUTH_OR_TRANSPORT_ERRORS.has(outcome.failure._tag),
        `${endpointKey} should pass API-key auth, but failed with ${outcome.failure._tag}`
      );
    }
  });

type ApiKeyEndpointEntry = Extract<
  EndpointMatrixEntry,
  { readonly access: "api-key" }
>;

interface MatrixFixtureData {
  readonly allScopesClient: MatrixClient;
  readonly anonymous: MatrixClient;
  readonly apiKeyEntries: readonly (readonly [string, ApiKeyEndpointEntry])[];
  readonly clientForScopes: (
    scopes: readonly ApiKeyScope[]
  ) => Effect.Effect<
    MatrixClient,
    unknown,
    Effect.Services<ReturnType<typeof clientWithApiKey>>
  >;
  readonly clientMissingScope: ReadonlyMap<ApiKeyScope, MatrixClient>;
  readonly entries: readonly (readonly [string, EndpointMatrixEntry])[];
  readonly owner: MatrixClient;
  readonly target: EndpointMatrixTarget;
}

class MatrixFixtures extends Context.Service<
  MatrixFixtures,
  MatrixFixtureData
>()("test/MatrixFixtures") {}

const MatrixFixturesLive = Layer.effect(
  MatrixFixtures,
  Effect.gen(function* buildMatrixFixtures() {
    const owner = yield* signedInClient;
    const anonymous = yield* ApiClient;

    const target = yield* seedEndpointMatrixTarget(owner, {
      organizationName: "Matrix Org",
    });

    const params = { organizationId: target.organizationId };

    const allScopesKey = yield* owner.apiKeys.create({
      params,
      payload: { name: "All Scopes", scopes: [...API_KEY_SCOPES] },
    });

    const allScopesClient = yield* clientWithApiKey(allScopesKey.token);

    const clientMissingScope = new Map<ApiKeyScope, MatrixClient>();
    const clientWithOnlyScopes = new Map<string, MatrixClient>();

    for (const withheld of API_KEY_SCOPES) {
      const created = yield* owner.apiKeys.create({
        params,
        payload: {
          name: `Missing ${withheld}`,
          scopes: toNonEmptyScopes(
            API_KEY_SCOPES.filter((scope) => scope !== withheld)
          ),
        },
      });

      clientMissingScope.set(withheld, yield* clientWithApiKey(created.token));
    }

    const clientForScopes = (scopes: readonly ApiKeyScope[]) =>
      Effect.gen(function* getOrCreateScopedClient() {
        const key = [...scopes].toSorted().join(",");
        const cached = clientWithOnlyScopes.get(key);

        if (cached !== undefined) {
          return cached;
        }

        const created = yield* owner.apiKeys.create({
          params,
          payload: {
            name: `Scoped ${clientWithOnlyScopes.size + 1}`,
            scopes: toNonEmptyScopes(scopes),
          },
        });

        const scopedClient = yield* clientWithApiKey(created.token);
        clientWithOnlyScopes.set(key, scopedClient);

        return scopedClient;
      });

    const entries = Object.entries<EndpointMatrixEntry>(ENDPOINT_MATRIX);

    const apiKeyEntries: [string, ApiKeyEndpointEntry][] = [];

    for (const [endpointKey, entry] of entries) {
      if (entry.access === "api-key") {
        apiKeyEntries.push([endpointKey, entry]);
      }
    }

    return {
      allScopesClient,
      anonymous,
      apiKeyEntries,
      clientForScopes,
      clientMissingScope,
      entries,
      owner,
      target,
    };
  })
);

const MatrixApp = MatrixFixturesLive.pipe(Layer.provideMerge(TestApp));

layer(MatrixApp, { timeout: "2 minutes" })(
  "Endpoint API-key and session-only authorization matrix",
  (test) => {
    test.effect(
      "enforces public and session-only access rules across MailquiltApi",
      () =>
        Effect.gen(function* verifyPublicAndSessionOnly() {
          assert.deepStrictEqual(
            Object.keys(ENDPOINT_MATRIX).toSorted(),
            allEndpointsInContract(),
            "Every endpoint in MailquiltApi must be declared in ENDPOINT_MATRIX"
          );

          const { allScopesClient, anonymous, entries, target } =
            yield* MatrixFixtures;

          for (const [endpointKey, entry] of entries) {
            if (entry.access === "public") {
              yield* assertAllowedOutcome(
                endpointKey,
                entry.call(anonymous, target)
              );
              continue;
            }

            if (entry.access === "session-only") {
              const error = yield* Effect.flip(
                entry.call(allScopesClient, target)
              );

              const expectedTag = entry.bearerRejectedTag ?? "SignInRequired";

              assert.strictEqual(
                error._tag,
                expectedTag,
                `session-only endpoint ${endpointKey} must reject API keys with ${expectedTag}`
              );
            }
          }
        })
    );

    test.effect(
      "denies API keys missing any required scope across MailquiltApi",
      () =>
        Effect.gen(function* verifyAllApiKeyDenials() {
          const { apiKeyEntries, clientForScopes, clientMissingScope, target } =
            yield* MatrixFixtures;

          for (const [endpointKey, entry] of apiKeyEntries) {
            if (
              entry.anyOfScopes !== undefined &&
              entry.anyOfScopes.length > 0
            ) {
              const missingAll = API_KEY_SCOPES.filter(
                (scope) => !entry.anyOfScopes?.includes(scope)
              );

              const deniedClient = yield* clientForScopes(missingAll);

              const error = yield* Effect.flip(
                entry.call(deniedClient, target)
              );

              assert.strictEqual(
                error._tag,
                "InsufficientScope",
                `${endpointKey} must reject API keys missing all of ${entry.anyOfScopes.join(", ")}`
              );
            }

            for (const requiredScope of entry.scopes) {
              const deniedClient =
                clientMissingScope.get(requiredScope) ?? assert.fail();

              const error = yield* Effect.flip(
                entry.call(deniedClient, target)
              );

              assert.strictEqual(
                error._tag,
                "InsufficientScope",
                `${endpointKey} must reject API keys missing ${requiredScope}`
              );
              assert.strictEqual(
                "required" in error ? error.required : undefined,
                requiredScope,
                `${endpointKey} must report required scope ${requiredScope}`
              );
            }

            for (const conditional of entry.conditionalCases ?? []) {
              const deniedClient =
                clientMissingScope.get(conditional.required) ?? assert.fail();

              const error = yield* Effect.flip(
                conditional.call(deniedClient, target)
              );

              assert.strictEqual(
                error._tag,
                "InsufficientScope",
                `${endpointKey} conditional call must reject API keys missing ${conditional.required}`
              );
              assert.strictEqual(
                "required" in error ? error.required : undefined,
                conditional.required
              );
            }
          }
        })
    );

    test.effect(
      "allows API keys with the declared scopes across MailquiltApi",
      () =>
        Effect.gen(function* verifyAllApiKeyAllows() {
          const { apiKeyEntries, clientForScopes, target } =
            yield* MatrixFixtures;

          const orderedApiKeyEntries = [
            ...apiKeyEntries.filter(([, entry]) => !entry.destructive),
            ...apiKeyEntries.filter(([, entry]) => entry.destructive === true),
          ];

          for (const [endpointKey, entry] of orderedApiKeyEntries) {
            if (
              entry.anyOfScopes !== undefined &&
              entry.anyOfScopes.length > 0
            ) {
              for (const acceptedScope of entry.anyOfScopes) {
                const scopedClient = yield* clientForScopes([
                  ...entry.scopes,
                  acceptedScope,
                ]);

                yield* assertAllowedOutcome(
                  `${endpointKey} (${acceptedScope})`,
                  entry.call(scopedClient, target)
                );
              }
            } else {
              const scopedClient = yield* clientForScopes(entry.scopes);

              yield* assertAllowedOutcome(
                endpointKey,
                entry.call(scopedClient, target)
              );
            }

            for (const conditional of entry.conditionalCases ?? []) {
              const conditionalClient = yield* clientForScopes([
                ...entry.scopes,
                conditional.required,
              ]);

              yield* assertAllowedOutcome(
                `${endpointKey} (+${conditional.required})`,
                conditional.call(conditionalClient, target)
              );
            }
          }
        })
    );

    test.effect(
      "rejects missing List IDs with InsufficientScope instead of ListNotFound without side effects",
      () =>
        Effect.gen(function* verifyMissingListNonExistenceOracle() {
          const missingListId = ListIdSchema.make(
            "lst_01h455vb4pex5vsknk084sn02z"
          );

          const { clientForScopes, owner, target } = yield* MatrixFixtures;
          const inbox = yield* QueueInbox;
          const params = { organizationId: target.organizationId };

          const contactsReadOnly = yield* clientForScopes(["contacts:read"]);
          const contactsWriteOnly = yield* clientForScopes(["contacts:write"]);

          const listDenied = yield* Effect.flip(
            contactsReadOnly.contacts.list({
              params,
              query: { listId: missingListId },
            })
          );

          assert.strictEqual(listDenied._tag, "InsufficientScope");

          if (listDenied._tag === "InsufficientScope") {
            assert.strictEqual(listDenied.required, "lists:read");
          }

          yield* inbox.takeAll;
          const probeEmail = uniqueEmail();

          const createDenied = yield* Effect.flip(
            contactsWriteOnly.contacts.create({
              params,
              payload: {
                email: probeEmail,
                listIds: [missingListId],
              },
            })
          );

          assert.strictEqual(createDenied._tag, "InsufficientScope");

          if (createDenied._tag === "InsufficientScope") {
            assert.strictEqual(createDenied.required, "lists:write");
          }

          assert.strictEqual((yield* inbox.takeAll).length, 0);

          const searched = yield* owner.contacts.list({
            params,
            query: { search: probeEmail },
          });

          assert.strictEqual(searched.contacts.length, 0);

          const upload = yield* contactsWriteOnly.contactImports.upload({
            params,
            payload: Stream.make(
              new TextEncoder().encode(`email\r\n${uniqueEmail()}\r\n`)
            ),
            query: { filename: "missing-list-oracle.csv" },
          });

          const startDenied = yield* Effect.flip(
            contactsWriteOnly.contactImports.start({
              params: { ...params, importId: upload.id },
              payload: {
                listIds: [missingListId],
                mapping: { emailColumn: 0, fields: {} },
              },
            })
          );

          assert.strictEqual(startDenied._tag, "InsufficientScope");

          if (startDenied._tag === "InsufficientScope") {
            assert.strictEqual(startDenied.required, "lists:write");
          }

          const unchanged = yield* owner.contactImports.get({
            params: { ...params, importId: upload.id },
          });

          assert.strictEqual(unchanged.status, "pending_mapping");
        })
    );
  }
);
