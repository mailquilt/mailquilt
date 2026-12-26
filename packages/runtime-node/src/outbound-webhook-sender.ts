import { outboundWebhookSenderLayer } from "@repo/providers/outbound-webhook-sender";
import { Layer } from "effect";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Live Outbound Webhook sender enforcing uncached `OutboundGuard` checks and
 * IP-pinned HTTPS POST delivery (ADR 0010).
 */
export const OutboundWebhookSenderLive = outboundWebhookSenderLayer().pipe(
  Layer.provide(OutboundGuardFromEnv)
);
