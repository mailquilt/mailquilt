import { Schema } from "effect";

import { CampaignPauseReasonSchema } from "../campaigns/campaign-guardrails.ts";
import { MailboxProviderSchema } from "../campaigns/mailbox-provider.ts";
import {
  BillingAccountIdSchema,
  CampaignIdSchema,
  OrganizationIdSchema,
} from "../ids.ts";
import { RoleSchema } from "../organizations/organization.ts";
import { ProviderKindSchema } from "../providers/provider-connection-schema.ts";
import {
  SesEnforcementStatusSchema,
  SesTenantStatusSchema,
} from "../providers/provider-connection.ts";
import {
  BillingStatusSchema,
  NonNegativeInt,
  OrganizationMonthlySendQuota,
  PlanSchema,
  PositiveInt,
} from "./billing.ts";

/** Per-mailbox-provider rolling 30-day spike surfaced on the Multi-Org Health dashboard. */
export class OrganizationHealthIspAnomaly extends Schema.Class<OrganizationHealthIspAnomaly>(
  "OrganizationHealthIspAnomaly"
)({
  bounceDenominator: NonNegativeInt,
  complained: NonNegativeInt,
  complaintSpike: Schema.Boolean,
  hardBounced: NonNegativeInt,
  hardBounceSpike: Schema.Boolean,
  provider: MailboxProviderSchema,
  sent: NonNegativeInt,
}) {}

const OrganizationHealthDnsStatusSchema = Schema.Literals([
  "passing",
  "warning",
  "failing",
  "unconfigured",
]);

export type OrganizationHealthDnsStatus =
  typeof OrganizationHealthDnsStatusSchema.Type;

const OrganizationHealthDnsIssueKindSchema = Schema.Literals([
  "dmarc-missing",
  "dmarc-invalid",
  "dkim-failing",
  "dmarc-policy-none",
  "spf-warning",
  "unchecked",
]);

export type OrganizationHealthDnsIssueKind =
  typeof OrganizationHealthDnsIssueKindSchema.Type;

/** Summary of Sending Domain DNS and DMARC readiness for one Organization. */
export class OrganizationHealthDnsSummary extends Schema.Class<OrganizationHealthDnsSummary>(
  "OrganizationHealthDnsSummary"
)({
  dmarcFailingDomains: NonNegativeInt,
  failingDomains: NonNegativeInt,
  primaryIssueDomain: Schema.NullOr(Schema.String),
  primaryIssueKind: Schema.NullOr(OrganizationHealthDnsIssueKindSchema),
  status: OrganizationHealthDnsStatusSchema,
  totalDomains: NonNegativeInt,
  warningDomains: NonNegativeInt,
}) {}

/** Currently paused Campaign surfaced in the Multi-Org Health dashboard. */
export class OrganizationHealthPausedCampaign extends Schema.Class<OrganizationHealthPausedCampaign>(
  "OrganizationHealthPausedCampaign"
)({
  id: CampaignIdSchema,
  pauseDetail: Schema.NullOr(Schema.String),
  pauseReason: Schema.NullOr(CampaignPauseReasonSchema),
  subject: Schema.String,
}) {}

/** Primary sending provider and Amazon SES tenant health summary for one Organization. */
export class OrganizationHealthProviderSummary extends Schema.Class<OrganizationHealthProviderSummary>(
  "OrganizationHealthProviderSummary"
)({
  primaryProvider: Schema.NullOr(ProviderKindSchema),
  sesEnforcementStatus: Schema.NullOr(SesEnforcementStatusSchema),
  sesTenantStatus: Schema.NullOr(SesTenantStatusSchema),
}) {}

/** Health and monthly quota snapshot for one Organization in a hosted Billing Account. */
export class OrganizationHealthRow extends Schema.Class<OrganizationHealthRow>(
  "OrganizationHealthRow"
)({
  bounced30d: NonNegativeInt,
  complained30d: NonNegativeInt,
  dns: OrganizationHealthDnsSummary,
  hardBounced30d: NonNegativeInt,
  ispAnomalies: Schema.Array(OrganizationHealthIspAnomaly),
  monthlyHardSendQuota: Schema.NullOr(OrganizationMonthlySendQuota),
  monthlySentCount: NonNegativeInt,
  monthlySoftSendQuota: Schema.NullOr(OrganizationMonthlySendQuota),
  organizationId: OrganizationIdSchema,
  organizationName: Schema.String,
  orgSoftQuotaAlertSentAt: Schema.NullOr(Schema.DateTimeUtc),
  pausedCampaigns: Schema.Array(OrganizationHealthPausedCampaign),
  provider: OrganizationHealthProviderSummary,
  role: Schema.NullOr(RoleSchema),
  sent30d: NonNegativeInt,
  suspended: Schema.Boolean,
}) {}

/** Billing-Account-wide multi-Organization health and send-quota response (Billing Account owner only). */
export class BillingAccountOrganizationsHealth extends Schema.Class<BillingAccountOrganizationsHealth>(
  "BillingAccountOrganizationsHealth"
)({
  billingAccountId: BillingAccountIdSchema,
  combinedAllowance: PositiveInt,
  combinedSentCount: NonNegativeInt,
  organizations: Schema.Array(OrganizationHealthRow),
  periodEnd: Schema.DateTimeUtc,
  periodStart: Schema.DateTimeUtc,
  plan: PlanSchema,
  status: BillingStatusSchema,
}) {}

/** Updated per-Organization monthly send quota settings returned after `PUT .../quota`. */
export class OrganizationSendQuota extends Schema.Class<OrganizationSendQuota>(
  "OrganizationSendQuota"
)({
  monthlyHardSendQuota: Schema.NullOr(OrganizationMonthlySendQuota),
  monthlySoftSendQuota: Schema.NullOr(OrganizationMonthlySendQuota),
  organizationId: OrganizationIdSchema,
  orgSoftQuotaAlertSentAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
