import { Schema } from "effect";

import { CloudflareAccountId } from "./provider-connection.ts";
import { DkimSelector, DomainName } from "./sending-domain.ts";

/** How many Provider credential inspections a user may run in one window across Organizations. */
export const PROVIDER_INSPECT_LIMIT = { max: 20, minutes: 10 } as const;

/** How many SES domain identities a user may create through Mailquilt in one window. */
export const SES_IDENTITY_CREATE_LIMIT = { max: 10, minutes: 10 } as const;

/** One SES identity discovered from `ses:ListEmailIdentities` and `ses:GetEmailIdentity`. */
export const SesDiscoveredIdentity = Schema.Struct({
  dkimSelectors: Schema.Array(DkimSelector),
  dkimStatus: Schema.NullOr(Schema.String),
  identity: Schema.String,
  mailFromDomain: Schema.NullOr(DomainName),
  mailFromStatus: Schema.NullOr(Schema.String),
  type: Schema.Literals(["DOMAIN", "EMAIL_ADDRESS"]),
  verified: Schema.Boolean,
});

/** What Mailquilt learned by inspecting an SES account's credentials before saving. */
export const SesAccountInspection = Schema.Struct({
  canListIdentities: Schema.Boolean,
  identities: Schema.Array(SesDiscoveredIdentity),
  max24HourSend: Schema.Number,
  maxSendRate: Schema.Number,
  productionAccessEnabled: Schema.Boolean,
  provider: Schema.Literal("ses"),
  sendingEnabled: Schema.Boolean,
  sentLast24Hours: Schema.Number,
});

/** One Cloudflare account returned by `GET /accounts` for an API token. */
export const CloudflareAccountSummary = Schema.Struct({
  id: CloudflareAccountId,
  name: Schema.String,
});

/** What Mailquilt learned by inspecting a Cloudflare API token before saving. */
export const CloudflareInspection = Schema.Struct({
  accountLookupAllowed: Schema.Boolean,
  accounts: Schema.Array(CloudflareAccountSummary),
  provider: Schema.Literal("cloudflare"),
  selectedAccountId: Schema.NullOr(CloudflareAccountId),
  sendingReady: Schema.Boolean,
});

const SmtpInspection = Schema.Struct({
  ok: Schema.Literal(true),
  provider: Schema.Literal("smtp"),
});

/** The result of inspecting candidate Provider Connection credentials before saving. */
export const ProviderInspectionResult = Schema.Union([
  SesAccountInspection,
  CloudflareInspection,
  SmtpInspection,
]);

/** A domain identity created in Amazon SES, with the DKIM selectors SES generated for it. */
export const SesCreatedIdentity = Schema.Struct({
  dkimSelectors: Schema.NonEmptyArray(DkimSelector),
  domain: DomainName,
  returnPath: Schema.NullOr(DomainName),
});
