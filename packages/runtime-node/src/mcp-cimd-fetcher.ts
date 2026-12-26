import { mcpCimdFetcherLayer } from "@repo/providers/mcp-cimd-fetcher";
import { Layer } from "effect";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * IP-pinned, SSRF-safe OAuth 2.1 CIMD metadata document fetcher (ADR 0010,
 * ADR 0044). Enforces public-IP-only DNS resolution, disables redirects, caps
 * bodies at 32 KiB, requires `application/json`, and caches documents for 5 min.
 */
export const McpCimdFetcherLive = mcpCimdFetcherLayer().pipe(
  Layer.provide(OutboundGuardFromEnv)
);
