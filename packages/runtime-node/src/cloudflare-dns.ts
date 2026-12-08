import { cloudflareDnsLayer } from "@repo/providers/cloudflare-dns";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

/**
 * Ephemeral Cloudflare DNS record publishing through `fetch` to Cloudflare's
 * own API (ADR 0010, ADR 0023).
 */
export const CloudflareDnsLive = cloudflareDnsLayer.pipe(
  Layer.provide(FetchHttpClient.layer)
);
