import type { CimdMetadataDocument } from "@repo/domain";
import {
  McpOAuthInvalidClient,
  validateCimdClientId,
  validateCimdMetadataDocument,
} from "@repo/domain";
import { Context, Effect, Layer, Ref } from "effect";
import type { Schema } from "effect";

import { McpCimdFetcher } from "./mcp-ports.ts";

/** Test helper registry mapping CIMD `client_id` URLs to metadata JSON documents. */
export class McpCimdFixtureStore extends Context.Service<
  McpCimdFixtureStore,
  {
    readonly register: (
      clientId: string,
      document: Schema.Json
    ) => Effect.Effect<void>;
    readonly clear: Effect.Effect<void>;
    readonly fetchedClientIds: Effect.Effect<readonly string[]>;
  }
>()("@repo/core/testing/McpCimdFixtureStore") {}

/** Deterministic in-memory `McpCimdFetcher` for core and API tests. */
export const RecordingMcpCimdFetcherLive = Layer.effectContext(
  Effect.gen(function* makeRecordingMcpCimdFetcher() {
    const documents = yield* Ref.make<ReadonlyMap<string, Schema.Json>>(
      new Map()
    );

    const fetched = yield* Ref.make<readonly string[]>([]);

    return Context.make(McpCimdFetcher, {
      fetchMetadataDocument: (clientId) =>
        Effect.gen(function* fetchFixtureCimd() {
          const validated = validateCimdClientId(clientId);

          if (!validated.ok) {
            return yield* new McpOAuthInvalidClient({
              detail: validated.detail,
            });
          }

          yield* Ref.update(fetched, (list) => [...list, clientId]);
          const map = yield* Ref.get(documents);

          const doc = map.get(clientId);

          if (doc === undefined) {
            return yield* new McpOAuthInvalidClient({
              detail: "No client metadata document found for client_id.",
            });
          }

          const checked = validateCimdMetadataDocument(clientId, doc);

          if (!checked.ok) {
            return yield* new McpOAuthInvalidClient({ detail: checked.detail });
          }

          return checked.document satisfies CimdMetadataDocument;
        }),
    }).pipe(
      Context.add(McpCimdFixtureStore, {
        clear: Ref.set(documents, new Map()).pipe(
          Effect.andThen(Ref.set(fetched, []))
        ),
        fetchedClientIds: Ref.get(fetched),
        register: (clientId, document) =>
          Ref.update(documents, (current) => {
            const next = new Map(current);
            next.set(clientId, document);

            return next;
          }),
      })
    );
  })
);
