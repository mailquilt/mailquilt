import { emailLinkCheckerLayer } from "@repo/providers/email-link-checker";
import { Layer } from "effect";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * IP-pinned, SSRF-safe server-side email link checker (ADR 0010). Enforces
 * public-IP-only DNS resolution on every hop, `HEAD` with header-only `GET`
 * fallback on `405`/`501`, max 3 redirects, 5-second timeout, and zero body buffering.
 */
export const EmailLinkCheckerLive = emailLinkCheckerLayer().pipe(
  Layer.provide(OutboundGuardFromEnv)
);
