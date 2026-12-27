import { classifyAddress, McpCimdFetcher, OutboundGuard } from "@repo/core";
import type { CimdMetadataDocument } from "@repo/domain";
import {
  MCP_CIMD_MAX_DOCUMENT_BYTES,
  McpOAuthInvalidClient,
  validateCimdClientId,
  validateCimdMetadataDocument,
} from "@repo/domain";
import { Clock, Duration, Effect, Layer, Option, Schema } from "effect";
import { NetAddress } from "effect/net";

import { nodePinnedHttpsRequest } from "./live-import-http.ts";
import type { PinnedHttpsRequest } from "./live-import-http.ts";

const CIMD_REQUEST_TIMEOUT = Duration.seconds(5);
const CIMD_CACHE_TTL_MS = 5 * 60 * 1000;
const CIMD_MAX_CACHE_ENTRIES = 500;
const HTTPS_PORT = 443;

interface CachedCimdEntry {
  readonly document: CimdMetadataDocument;
  readonly expiresAtMs: number;
}

const isJsonContentType = (contentType: string | undefined) => {
  if (contentType === undefined) {
    return false;
  }

  const mediaType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";

  return mediaType === "application/json";
};

const parseCimdPort = (url: URL) => {
  if (url.port === "") {
    return HTTPS_PORT;
  }

  const parsed = Number(url.port);

  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65_535
    ? parsed
    : null;
};

/**
 * Fetches and validates OAuth 2.1 Client ID Metadata Documents (CIMD) over
 * IP-pinned SSRF-safe HTTPS (ADR 0010, ADR 0044):
 * - Enforces `https://`, non-empty path, no credentials/query/fragment.
 * - Resolves host through `OutboundGuard` and requires `classifyAddress === "public"`
 *   even on self-hosted deployments.
 * - Connects directly to the checked IP via `nodePinnedHttpsRequest` (`redirect: "manual"`,
 *   5s timeout, <= 32 KiB body cap, `application/json` Content-Type).
 * - Caches validated metadata documents in memory for 5 minutes.
 */
export const mcpCimdFetcherLayer = (options?: {
  readonly cacheTtlMs?: number | undefined;
  readonly pinnedHttps?: PinnedHttpsRequest | undefined;
}) => {
  const pinnedHttps = options?.pinnedHttps ?? nodePinnedHttpsRequest;
  const cacheTtlMs = options?.cacheTtlMs ?? CIMD_CACHE_TTL_MS;

  return Layer.effect(
    McpCimdFetcher,
    Effect.gen(function* makeMcpCimdFetcher() {
      const guard = yield* OutboundGuard;
      const cache = new Map<string, CachedCimdEntry>();

      return {
        fetchMetadataDocument: (clientId) =>
          Effect.gen(function* fetchCimdDocument() {
            const validated = validateCimdClientId(clientId);

            if (!validated.ok) {
              return yield* new McpOAuthInvalidClient({
                detail: validated.detail,
              });
            }

            const nowMs = yield* Clock.currentTimeMillis;
            const cached = cache.get(clientId);

            if (cached !== undefined && cached.expiresAtMs > nowMs) {
              return cached.document;
            }

            const port = parseCimdPort(validated.url);

            if (port === null) {
              return yield* new McpOAuthInvalidClient({
                detail: "client_id specifies an invalid port.",
              });
            }

            const rawHostname = validated.url.hostname;

            const hostname =
              rawHostname.startsWith("[") && rawHostname.endsWith("]")
                ? rawHostname.slice(1, -1)
                : rawHostname;

            const checked = yield* guard.check(hostname, port).pipe(
              Effect.catchTags({
                HostLookupFailed: () =>
                  Effect.fail(
                    new McpOAuthInvalidClient({
                      detail: "Could not resolve client_id hostname.",
                    })
                  ),
                HostNotFound: () =>
                  Effect.fail(
                    new McpOAuthInvalidClient({
                      detail: "client_id hostname has no DNS address.",
                    })
                  ),
                OutboundBlocked: () =>
                  Effect.fail(
                    new McpOAuthInvalidClient({
                      detail:
                        "client_id hostname resolves to a blocked network address.",
                    })
                  ),
              })
            );

            if (classifyAddress(checked.address) !== "public") {
              return yield* new McpOAuthInvalidClient({
                detail:
                  "client_id must resolve strictly to a public IP address.",
              });
            }

            const checkedIp = NetAddress.formatIp(checked.address);

            const family: 4 | 6 = NetAddress.isIpv6Address(checked.address)
              ? 6
              : 4;

            const response = yield* pinnedHttps({
              checkedIp,
              family,
              headers: {
                accept: "application/json",
              },
              hostname,
              maxBytes: MCP_CIMD_MAX_DOCUMENT_BYTES,
              path: validated.url.pathname,
              port,
              timeoutMs: Duration.toMillis(CIMD_REQUEST_TIMEOUT),
              vendorLabel: "OAuth client metadata",
            }).pipe(
              Effect.timeout(CIMD_REQUEST_TIMEOUT),
              Effect.mapError(
                () =>
                  new McpOAuthInvalidClient({
                    detail:
                      "Could not fetch a valid client metadata document from client_id.",
                  })
              )
            );

            if (response.status < 200 || response.status >= 300) {
              return yield* new McpOAuthInvalidClient({
                detail: `Client metadata document returned HTTP ${response.status}.`,
              });
            }

            if (!isJsonContentType(response.contentType)) {
              return yield* new McpOAuthInvalidClient({
                detail:
                  "Client metadata document must be served with Content-Type application/json.",
              });
            }

            let rawParsed: Schema.Json | undefined;

            try {
              const decoded = Schema.decodeUnknownOption(Schema.Json)(
                JSON.parse(response.body)
              );

              if (Option.isSome(decoded)) {
                rawParsed = decoded.value;
              }
            } catch {
              rawParsed = undefined;
            }

            if (rawParsed === undefined) {
              return yield* new McpOAuthInvalidClient({
                detail: "Client metadata document is not valid JSON.",
              });
            }

            const verified = validateCimdMetadataDocument(clientId, rawParsed);

            if (!verified.ok) {
              return yield* new McpOAuthInvalidClient({
                detail: verified.detail,
              });
            }

            if (cache.size >= CIMD_MAX_CACHE_ENTRIES) {
              const oldestKey = cache.keys().next().value;

              if (oldestKey !== undefined) {
                cache.delete(oldestKey);
              }
            }

            cache.set(clientId, {
              document: verified.document,
              expiresAtMs: nowMs + cacheTtlMs,
            });

            return verified.document;
          }),
      };
    })
  );
};
