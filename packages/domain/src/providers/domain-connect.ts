import { Schema } from "effect";

import { Organization } from "../organizations/organization.ts";
import { SendingDomain } from "../sending-domains/sending-domain.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** How many Domain Connect discovery/start/complete requests a user may run in one window. */
export const DOMAIN_CONNECT_LIMIT = { max: 20, minutes: 10 } as const;

/** Lifetime of a signed Domain Connect return `state` token, in minutes. */
export const DOMAIN_CONNECT_STATE_TTL_MINUTES = 30;

/** Domain Connect template `serviceId` for custom Tracking Domain CNAME records. */
export const DOMAIN_CONNECT_TRACKING_SERVICE_ID = "tracking-cname";

/** Domain Connect template `serviceId` for Sending Domain DKIM, DMARC, SPF (SPFM), and return-path records. */
export const DOMAIN_CONNECT_SENDING_SERVICE_ID = "sending-domain";

/** Signed Domain Connect callback `state` parameter returned by the DNS provider. */
export const DomainConnectStateToken = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Missing Domain Connect state." }),
  Schema.isMaxLength(2048, { message: "Domain Connect state is too long." }),
  noNulCharacters
);

/** Whether Domain Connect Sync UX is available for a domain and which DNS provider advertises it. */
export const DomainConnectDiscovery = Schema.Struct({
  available: Schema.Boolean,
  providerName: Schema.NullOr(Schema.String),
});

/** Signed HTTPS Domain Connect Sync UX redirect URL for one-click DNS consent. */
export const DomainConnectStartResult = Schema.Struct({
  providerName: Schema.String,
  url: Schema.String,
});

/** Result of verifying a Domain Connect return callback and running a live Tracking Domain DNS check. */
export const TrackingDomainConnectCompleteResult = Schema.Struct({
  organization: Organization,
  providerName: Schema.String,
});

/** Result of verifying a Domain Connect return callback and running a live Sending Domain DNS check. */
export const SendingDomainConnectCompleteResult = Schema.Struct({
  domain: SendingDomain,
  providerName: Schema.String,
});
