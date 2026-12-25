import { cloudflareDnsLayer } from "@repo/providers/cloudflare-dns";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Ephemeral Cloudflare DNS record publishing through `fetch` without following
 * redirects, checking `api.cloudflare.com` through `OutboundGuard` (ADR 0010,
 * ADR 0023).
 */
export const CloudflareDnsLive = cloudflareDnsLayer.pipe(
  Layer.provide(
    Layer.fresh(FetchHttpClient.layer).pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
      )
    )
  ),
  Layer.provide(OutboundGuardFromEnv)
);
