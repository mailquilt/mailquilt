import { Schema } from "effect";

import { DkimSelector, DomainName } from "../sending-domains/sending-domain.ts";
import {
  LettermintRouteId,
  LettermintRouteTypeSchema,
} from "./lettermint-connection.ts";
import { MailgunRegionSchema } from "./mailgun-connection.ts";
import {
  PostmarkMessageStreamId,
  PostmarkStreamTypeSchema,
  PostmarkUnsubscribeHandlingSchema,
} from "./postmark-connection.ts";
import { SesEnforcementStatusSchema } from "./provider-connection.ts";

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
  enforcementStatus: Schema.NullOr(SesEnforcementStatusSchema),
  identities: Schema.Array(SesDiscoveredIdentity),
  max24HourSend: Schema.Number,
  maxSendRate: Schema.Number,
  productionAccessEnabled: Schema.Boolean,
  provider: Schema.Literal("ses"),
  sendingEnabled: Schema.Boolean,
  sentLast24Hours: Schema.Number,
});

/** One Mailgun domain discovered from `GET /v4/domains` and `GET /v4/domains/{domain}`. */
export const MailgunDiscoveredDomain = Schema.Struct({
  dkimSelectors: Schema.Array(DkimSelector),
  domain: DomainName,
  state: Schema.String,
  verified: Schema.Boolean,
});

/** What Mailquilt learned by inspecting a Mailgun API key before saving. */
export const MailgunAccountInspection = Schema.Struct({
  canConfigureWebhooks: Schema.Boolean,
  canListDomains: Schema.Boolean,
  domains: Schema.Array(MailgunDiscoveredDomain),
  provider: Schema.Literal("mailgun"),
  region: MailgunRegionSchema,
});

/** One Postmark Message Stream discovered from `GET /message-streams`. */
export const PostmarkDiscoveredStream = Schema.Struct({
  id: PostmarkMessageStreamId,
  name: Schema.String,
  streamType: PostmarkStreamTypeSchema,
  unsubscribeHandling: Schema.NullOr(PostmarkUnsubscribeHandlingSchema),
});

/** What Mailquilt learned by inspecting a Postmark Server API token before saving. */
export const PostmarkAccountInspection = Schema.Struct({
  canConfigureWebhooks: Schema.Boolean,
  hasBroadcastStream: Schema.Boolean,
  provider: Schema.Literal("postmark"),
  serverName: Schema.String,
  streams: Schema.Array(PostmarkDiscoveredStream),
});

/** One SendGrid authenticated domain discovered from `GET /v3/whitelabel/domains`. */
export const SendGridDiscoveredDomain = Schema.Struct({
  dkimSelectors: Schema.Array(DkimSelector),
  domain: DomainName,
  verified: Schema.Boolean,
});

/** What Mailquilt learned by inspecting a SendGrid API key's scopes and domains before saving. */
export const SendGridAccountInspection = Schema.Struct({
  canConfigureWebhooks: Schema.Boolean,
  canListDomains: Schema.Boolean,
  canSend: Schema.Boolean,
  domains: Schema.Array(SendGridDiscoveredDomain),
  provider: Schema.Literal("sendgrid"),
});

/** One Lettermint route discovered from `GET /v1/routes`. */
export const LettermintDiscoveredRoute = Schema.Struct({
  id: LettermintRouteId,
  isDefault: Schema.Boolean,
  name: Schema.String,
  routeType: LettermintRouteTypeSchema,
});

const LettermintDomainDnsCheck = Schema.Struct({
  dkim: Schema.Boolean,
  dmarc: Schema.Boolean,
  spf: Schema.Boolean,
});

/** One Lettermint sending domain discovered from `GET /v1/domains`. */
export const LettermintDiscoveredDomain = Schema.Struct({
  dkimSelectors: Schema.Array(DkimSelector),
  dns: LettermintDomainDnsCheck,
  domain: DomainName,
  returnPath: Schema.NullOr(DomainName),
  state: Schema.String,
  verified: Schema.Boolean,
});

/** What Mailquilt learned by inspecting a Lettermint API token before saving. */
export const LettermintAccountInspection = Schema.Struct({
  canListDomains: Schema.Boolean,
  canListRoutes: Schema.Boolean,
  domains: Schema.Array(LettermintDiscoveredDomain),
  hasBroadcastRoute: Schema.Boolean,
  hasSandboxRoute: Schema.Boolean,
  provider: Schema.Literal("lettermint"),
  routes: Schema.Array(LettermintDiscoveredRoute),
});

const SmtpInspection = Schema.Struct({
  ok: Schema.Literal(true),
  provider: Schema.Literal("smtp"),
});

/** The result of inspecting candidate Provider Connection credentials before saving. */
export const ProviderInspectionResult = Schema.Union([
  SesAccountInspection,
  MailgunAccountInspection,
  PostmarkAccountInspection,
  SendGridAccountInspection,
  LettermintAccountInspection,
  SmtpInspection,
]);

/** A domain identity created in Amazon SES, with the DKIM selectors SES generated for it. */
export const SesCreatedIdentity = Schema.Struct({
  dkimSelectors: Schema.NonEmptyArray(DkimSelector),
  domain: DomainName,
  returnPath: Schema.NullOr(DomainName),
});
