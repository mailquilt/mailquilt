import { liveContactImporterLayer } from "@repo/providers/live-contact-importer";
import { Layer } from "effect";

import { noRedirectFetchHttpClientLayer } from "./http-client.ts";
import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Ephemeral live-API contact importer for Mailchimp, Kit, and listmonk.
 * Enforces `OutboundGuard` across all three platforms, disables redirects, and
 * pins listmonk HTTPS connections directly to the guard-checked IP (ADR 0010,
 * ADR 0023).
 */
export const LiveContactImporterLive = liveContactImporterLayer().pipe(
  Layer.provide(noRedirectFetchHttpClientLayer),
  Layer.provide(OutboundGuardFromEnv)
);
