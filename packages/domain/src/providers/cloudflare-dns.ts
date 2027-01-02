import { Schema } from "effect";

import { Organization } from "../organizations/organization.ts";
import { SendingDomain } from "../sending-domains/sending-domain.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { AccessKeyPart } from "./provider-connection.ts";

/** How many ephemeral Cloudflare DNS preview/apply requests a user may run in one window. */
export const CLOUDFLARE_DNS_PUSH_LIMIT = { max: 10, minutes: 10 } as const;

/** Ephemeral Cloudflare API token used only for DNS preview/apply and never stored. */
export const CloudflareDnsApiToken = AccessKeyPart("Enter the API token.");

const CloudflareDnsRecordTypeSchema = Schema.Literals(["CNAME", "TXT", "MX"]);

export type CloudflareDnsRecordType = typeof CloudflareDnsRecordTypeSchema.Type;

/** One desired DNS record to preview or publish to Cloudflare DNS. */
export const CloudflareDnsRecordInput = Schema.Struct({
  content: Schema.Trim.check(
    Schema.isNonEmpty({ message: "Enter a record value." }),
    Schema.isMaxLength(2048, { message: "Use at most 2048 characters." }),
    noNulCharacters
  ),
  name: Schema.Trim.check(
    Schema.isNonEmpty({ message: "Enter a record name." }),
    Schema.isMaxLength(253, { message: "Use at most 253 characters." }),
    noNulCharacters
  ),
  priority: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween(
        { maximum: 65_535, minimum: 0 },
        { message: "Enter a priority from 0 to 65535." }
      )
    )
  ),
  type: CloudflareDnsRecordTypeSchema,
});

/** One non-destructive planned action for a Cloudflare DNS record. */
export const PlannedDnsAction = Schema.Struct({
  action: Schema.Literals([
    "create",
    "already-present",
    "skip-existing-conflict",
  ]),
  content: Schema.String,
  name: Schema.String,
  priority: Schema.NullOr(Schema.Int),
  reason: Schema.String,
  type: CloudflareDnsRecordTypeSchema,
});

/** Dry-run diff of Cloudflare DNS changes before applying. */
export const CloudflareDnsPreview = Schema.Struct({
  actions: Schema.Array(PlannedDnsAction),
  mode: Schema.Literal("preview"),
  zoneName: Schema.String,
});

/** Result of applying non-destructive DNS additions to Cloudflare DNS and re-checking DNS. */
export const CloudflareDnsApplied = Schema.Struct({
  actions: Schema.Array(PlannedDnsAction),
  appliedCount: Schema.Int,
  domain: SendingDomain,
  mode: Schema.Literal("apply"),
  skippedCount: Schema.Int,
  zoneName: Schema.String,
});

/** Response from previewing or applying ephemeral Cloudflare DNS records. */
export const CloudflareDnsResult = Schema.Union([
  CloudflareDnsPreview,
  CloudflareDnsApplied,
]);

/** Result of applying a non-destructive Tracking Domain CNAME to Cloudflare DNS and re-checking DNS. */
export const TrackingDomainCloudflareDnsApplied = Schema.Struct({
  actions: Schema.Array(PlannedDnsAction),
  appliedCount: Schema.Int,
  mode: Schema.Literal("apply"),
  organization: Organization,
  skippedCount: Schema.Int,
  zoneName: Schema.String,
});

/** Response from previewing or applying an ephemeral Cloudflare CNAME record for a Tracking Domain. */
export const TrackingDomainCloudflareDnsResult = Schema.Union([
  CloudflareDnsPreview,
  TrackingDomainCloudflareDnsApplied,
]);

/** Result of applying a non-destructive Public Pages Domain CNAME to Cloudflare DNS and re-checking DNS. */
export const PublicPagesDomainCloudflareDnsApplied = Schema.Struct({
  actions: Schema.Array(PlannedDnsAction),
  appliedCount: Schema.Int,
  mode: Schema.Literal("apply"),
  organization: Organization,
  skippedCount: Schema.Int,
  zoneName: Schema.String,
});

/** Response from previewing or applying an ephemeral Cloudflare CNAME record for a Public Pages Domain. */
export const PublicPagesDomainCloudflareDnsResult = Schema.Union([
  CloudflareDnsPreview,
  PublicPagesDomainCloudflareDnsApplied,
]);
