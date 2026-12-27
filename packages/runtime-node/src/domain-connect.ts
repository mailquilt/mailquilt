import { domainConnectLayer } from "@repo/providers/domain-connect";
import { Layer } from "effect";

import { DnsFromEnv } from "./dns.ts";
import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Live Domain Connect discovery layer (ADR 0010, ADR 0046): resolves
 * `_domainconnect.<zone>` TXT records via Effect `Dns` and fetches settings
 * over IP-pinned HTTPS through `OutboundGuard` (strictly public IPs only).
 */
export const DomainConnectLive = domainConnectLayer().pipe(
  Layer.provide(DnsFromEnv),
  Layer.provide(OutboundGuardFromEnv)
);
