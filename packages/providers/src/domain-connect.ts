import {
  classifyAddress,
  DomainConnect,
  normalizeDnsHostname,
  OutboundGuard,
  validateDomainConnectSyncUxUrl,
  validateDomainConnectUrlApi,
} from "@repo/core";
import type { DomainConnectSettings } from "@repo/core";
import { Clock, Duration, Effect, Layer, Option, Schema } from "effect";
import { Dns, NetAddress } from "effect/net";

import { nodePinnedHttpsRequest } from "./live-import-http.ts";
import type { PinnedHttpsRequest } from "./live-import-http.ts";

const DISCOVERY_TIMEOUT = Duration.seconds(5);
const DISCOVERY_MAX_BYTES = 32 * 1024;
const DISCOVERY_CACHE_TTL_MS = 5 * 60 * 1000;
const DISCOVERY_MAX_CACHE_ENTRIES = 500;
const MAX_ZONE_WALK_LABELS = 5;
const HTTPS_PORT = 443;

const SettingsResponseSchema = Schema.Struct({
  providerId: Schema.String,
  providerName: Schema.String,
  urlSyncUX: Schema.optionalKey(Schema.String),
});

const decodeSettingsJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(SettingsResponseSchema)
);

interface CachedDiscoveryEntry {
  readonly expiresAtMs: number;
  readonly value: Option.Option<DomainConnectSettings>;
}

const isJsonContentType = (contentType: string | undefined) => {
  if (contentType === undefined) {
    return false;
  }

  const mediaType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";

  return mediaType === "application/json";
};

const candidateZonesOf = (domain: string) => {
  const normalized = normalizeDnsHostname(domain);
  const labels = normalized.split(".").filter((label) => label !== "");

  if (labels.length < 2) {
    return [];
  }

  const maxSteps = Math.min(labels.length - 1, MAX_ZONE_WALK_LABELS);

  return Array.from({ length: maxSteps }, (_, offset) =>
    labels.slice(offset).join(".")
  );
};

/**
 * Live Domain Connect discovery adapter (ADR 0010, ADR 0046):
 * - Walks parent labels safely resolving `_domainconnect.<zone>` TXT via Effect `Dns`.
 * - Validates `urlAPI` as a bare domain hostname before outbound resolution.
 * - Fetches `GET https://<urlAPI>/v2/<zone>/settings` through `OutboundGuard`
 *   requiring `classifyAddress === "public"` even on self-hosted installs,
 *   connecting directly to the checked IP via `nodePinnedHttpsRequest`
 *   (`redirect: "manual"`, 5s timeout, 32 KiB body cap, `application/json`).
 * - Validates `urlSyncUX` as strict `https://` and caches results for 5 minutes.
 * - Fails open to `Option.none()` on any DNS, SSRF, network, TLS, or schema failure.
 */
export const domainConnectLayer = (options?: {
  readonly cacheTtlMs?: number | undefined;
  readonly pinnedHttps?: PinnedHttpsRequest | undefined;
}) => {
  const pinnedHttps = options?.pinnedHttps ?? nodePinnedHttpsRequest;
  const cacheTtlMs = options?.cacheTtlMs ?? DISCOVERY_CACHE_TTL_MS;

  return Layer.effect(
    DomainConnect,
    Effect.gen(function* makeDomainConnect() {
      const dns = yield* Dns.Dns;
      const guard = yield* OutboundGuard;
      const cache = new Map<string, CachedDiscoveryEntry>();

      const resolveUrlApi = (domain: string) =>
        Effect.gen(function* walkDomainConnectTxt() {
          for (const candidate of candidateZonesOf(domain)) {
            const records = yield* dns
              .resolve(`_domainconnect.${candidate}`, "TXT")
              .pipe(Effect.orElseSucceed(() => []));

            for (const record of records) {
              const urlApi = validateDomainConnectUrlApi(
                record.chunks.join("")
              );

              if (urlApi !== null) {
                return Option.some({ urlApi, zoneDomain: candidate });
              }
            }
          }

          return Option.none();
        });

      const fetchSettings = (urlApi: string, zoneDomain: string) =>
        Effect.gen(function* fetchDomainConnectSettings() {
          const checked = yield* guard
            .check(urlApi, HTTPS_PORT)
            .pipe(Effect.option);

          if (Option.isNone(checked)) {
            return Option.none();
          }

          if (classifyAddress(checked.value.address) !== "public") {
            return Option.none();
          }

          const checkedIp = NetAddress.formatIp(checked.value.address);

          const family: 4 | 6 = NetAddress.isIpv6Address(checked.value.address)
            ? 6
            : 4;

          const response = yield* pinnedHttps({
            checkedIp,
            family,
            headers: {
              accept: "application/json",
            },
            hostname: urlApi,
            maxBytes: DISCOVERY_MAX_BYTES,
            path: `/v2/${encodeURIComponent(zoneDomain)}/settings`,
            port: HTTPS_PORT,
            timeoutMs: Duration.toMillis(DISCOVERY_TIMEOUT),
            vendorLabel: "Domain Connect",
          }).pipe(Effect.timeout(DISCOVERY_TIMEOUT), Effect.option);

          if (Option.isNone(response)) {
            return Option.none();
          }

          const { body, contentType, status } = response.value;

          if (
            status < 200 ||
            status >= 300 ||
            !isJsonContentType(contentType)
          ) {
            return Option.none();
          }

          const decoded = decodeSettingsJson(body);

          if (Option.isNone(decoded)) {
            return Option.none();
          }

          const providerId = decoded.value.providerId.trim();
          const providerName = decoded.value.providerName.trim();

          const urlSyncUX =
            decoded.value.urlSyncUX === undefined
              ? null
              : validateDomainConnectSyncUxUrl(decoded.value.urlSyncUX);

          if (providerId === "" || providerName === "" || urlSyncUX === null) {
            return Option.none();
          }

          return Option.some({
            providerId,
            providerName,
            urlSyncUX,
            zoneDomain,
          } satisfies DomainConnectSettings);
        });

      return {
        discover: (domain) =>
          Effect.gen(function* discoverDomainConnect() {
            const discoveredTxt = yield* resolveUrlApi(domain);

            if (Option.isNone(discoveredTxt)) {
              return Option.none();
            }

            const { urlApi, zoneDomain } = discoveredTxt.value;
            const cacheKey = `${urlApi}:${zoneDomain}`;
            const nowMs = yield* Clock.currentTimeMillis;
            const cached = cache.get(cacheKey);

            if (cached !== undefined && cached.expiresAtMs > nowMs) {
              return cached.value;
            }

            const fetched = yield* fetchSettings(urlApi, zoneDomain);

            if (cache.size >= DISCOVERY_MAX_CACHE_ENTRIES) {
              const oldestKey = cache.keys().next().value;

              if (oldestKey !== undefined) {
                cache.delete(oldestKey);
              }
            }

            cache.set(cacheKey, {
              expiresAtMs: nowMs + cacheTtlMs,
              value: fetched,
            });

            return fetched;
          }),
      };
    })
  );
};
