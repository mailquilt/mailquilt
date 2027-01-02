import { Schema } from "effect";

import { DomainName } from "../sending-domains/sending-domain.ts";
import { TrackingDomainCheck } from "./organization.ts";

const RESERVED_PUBLIC_PAGES_DOMAIN_TLDS = new Set([
  "arpa",
  "internal",
  "local",
  "localhost",
]);

const isReservedPublicPagesDomainTld = (hostname: string) => {
  const lastDot = hostname.lastIndexOf(".");

  if (lastDot === -1) {
    return true;
  }

  const tld = hostname.slice(lastDot + 1).toLowerCase();

  return RESERVED_PUBLIC_PAGES_DOMAIN_TLDS.has(tld);
};

/**
 * Validated custom hostname for an Organization's public pages (`/subscribe/*`,
 * `/preferences`, `/unsubscribe`, `/confirm`, `/reconfirm`, `/archive/*`).
 * Enforces lowercase ASCII FQDN (rejecting single-label hostnames like
 * `localhost` and IPv4/IPv6 literals via `DomainName`) and rejects reserved
 * local/internal TLDs (`.local`, `.internal`, `.localhost`, `.arpa`).
 */
export const PublicPagesDomainName = DomainName.check(
  Schema.makeFilter((value) => !isReservedPublicPagesDomainTld(value), {
    message:
      "Enter a public domain name (local or internal hostnames are not allowed).",
  })
);

const PublicPagesDomainStateSchema = Schema.Literals([
  "not_configured",
  "pending",
  "verified",
]);

export type PublicPagesDomainState = typeof PublicPagesDomainStateSchema.Type;

/**
 * Current configuration, verification state, and expected CNAME target for an
 * Organization's custom public pages domain.
 */
export class PublicPagesDomainStatus extends Schema.Class<PublicPagesDomainStatus>(
  "PublicPagesDomainStatus"
)({
  cnameTarget: Schema.String,
  lastCheck: Schema.NullOr(TrackingDomainCheck),
  publicPagesDomain: Schema.NullOr(DomainName),
  status: PublicPagesDomainStateSchema,
  verifiedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
