import { currentOrganizationId } from "@repo/core";
import {
  BillingAccountOrganizationsHealth,
  billingUsagePeriodFor,
  evaluateIspSpike,
  monthlySendLimitFor,
  OrganizationSendQuota,
  OrganizationTwoFactorRequired,
  SendingDomainCheck,
} from "@repo/domain";
import type {
  BillingAccountId,
  MailboxProvider,
  OrganizationHealthDnsIssueKind,
  OrganizationHealthDnsStatus,
  OrganizationId,
  ProviderKind,
  SesEnforcementStatus,
  SesTenantStatus,
  UserId,
} from "@repo/domain";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Duration, Effect, Option, Schema } from "effect";

import { compareAscii } from "../../helpers/compare-ascii.ts";
import {
  billingAccounts,
  billingUsagePeriods,
  campaigns,
  organizations,
  providerConnections,
  sendingDomains,
} from "../../schema.ts";
import {
  decodePlan,
  decodeStatus,
  toNullableUtc,
  toSafeCount,
} from "./shared.ts";
import type { BillingUsageFlusher } from "./usage-flusher.ts";

const ROLLING_HEALTH_WINDOW_DAYS = 30;

const decodeOrganizationsHealth = Schema.decodeUnknownEffect(
  BillingAccountOrganizationsHealth
);

const decodeOrganizationSendQuota = Schema.decodeUnknownEffect(
  OrganizationSendQuota
);

const StoredSendingDomainCheckJson = Schema.toCodecJson(
  Schema.Struct({
    ...SendingDomainCheck.fields,
    dnsHost: SendingDomainCheck.fields.dnsHost.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed("unknown" as const))
    ),
    dnsZoneApex: SendingDomainCheck.fields.dnsZoneApex.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(null))
    ),
  })
);

const decodeSendingDomainCheck = Schema.decodeUnknownOption(
  StoredSendingDomainCheckJson
);

interface RawDomainCheckRow {
  readonly domain: string;
  readonly lastCheck: unknown;
}

const DNS_ISSUE_PRIORITY: Record<OrganizationHealthDnsIssueKind, number> = {
  "dkim-failing": 2,
  "dmarc-invalid": 1,
  "dmarc-missing": 0,
  "dmarc-policy-none": 4,
  "spf-warning": 5,
  unchecked: 3,
};

/** Summarizes DNS/DMARC readiness across all Sending Domains belonging to one Organization. */
export const summarizeOrganizationDns = (
  rows: readonly RawDomainCheckRow[]
) => {
  if (rows.length === 0) {
    return {
      dmarcFailingDomains: 0,
      failingDomains: 0,
      primaryIssueDomain: null,
      primaryIssueKind: null,
      status: "unconfigured" satisfies OrganizationHealthDnsStatus,
      totalDomains: 0,
      warningDomains: 0,
    };
  }

  let dmarcFailingDomains = 0;
  let failingDomains = 0;
  let warningDomains = 0;
  let primaryIssueDomain: string | null = null;
  let primaryIssueKind: OrganizationHealthDnsIssueKind | null = null;

  const recordIssue = (
    domain: string,
    kind: OrganizationHealthDnsIssueKind
  ) => {
    if (
      primaryIssueKind === null ||
      DNS_ISSUE_PRIORITY[kind] < DNS_ISSUE_PRIORITY[primaryIssueKind] ||
      (DNS_ISSUE_PRIORITY[kind] === DNS_ISSUE_PRIORITY[primaryIssueKind] &&
        primaryIssueDomain !== null &&
        compareAscii(domain, primaryIssueDomain) < 0)
    ) {
      primaryIssueDomain = domain;
      primaryIssueKind = kind;
    }
  };

  for (const row of rows) {
    const decoded =
      row.lastCheck === null
        ? Option.none()
        : decodeSendingDomainCheck(row.lastCheck);

    if (Option.isNone(decoded)) {
      warningDomains += 1;
      recordIssue(row.domain, "unchecked");
      continue;
    }

    const check = decoded.value;

    if (check.dmarc.status === "fail") {
      dmarcFailingDomains += 1;
      failingDomains += 1;
      recordIssue(
        row.domain,
        check.dmarc.problem === "invalid" ? "dmarc-invalid" : "dmarc-missing"
      );
      continue;
    }

    if (check.status === "blocked") {
      failingDomains += 1;
      recordIssue(row.domain, "dkim-failing");
      continue;
    }

    if (check.status === "warning") {
      warningDomains += 1;
      recordIssue(
        row.domain,
        check.dmarc.problem === "policy-none"
          ? "dmarc-policy-none"
          : "spf-warning"
      );
    }
  }

  let status: OrganizationHealthDnsStatus = "passing";

  if (failingDomains > 0) {
    status = "failing";
  } else if (warningDomains > 0) {
    status = "warning";
  }

  return {
    dmarcFailingDomains,
    failingDomains,
    primaryIssueDomain,
    primaryIssueKind,
    status,
    totalDomains: rows.length,
    warningDomains,
  };
};

interface RawProviderSummaryRow {
  readonly defaultForCampaigns: boolean;
  readonly defaultForTransactional: boolean;
  readonly provider: string;
  readonly sesEnforcementStatus: string | null;
  readonly sesTenantStatus: string | null;
}

const SES_TENANT_SEVERITY: Record<SesTenantStatus, number> = {
  DISABLED: 0,
  ENABLED: 2,
  REINSTATED: 1,
};

const SES_ENFORCEMENT_SEVERITY: Record<SesEnforcementStatus, number> = {
  HEALTHY: 2,
  PROBATION: 1,
  SHUTDOWN: 0,
};

const asSesTenantStatus = (value: string | null) =>
  value === "DISABLED" || value === "REINSTATED" || value === "ENABLED"
    ? value
    : null;

const asSesEnforcementStatus = (value: string | null) =>
  value === "SHUTDOWN" || value === "PROBATION" || value === "HEALTHY"
    ? value
    : null;

const asProviderKind = (value: string) =>
  value === "ses" ||
  value === "smtp" ||
  value === "mailgun" ||
  value === "postmark" ||
  value === "sendgrid" ||
  value === "lettermint"
    ? value
    : null;

/** Summarizes primary sending provider and worst-case Amazon SES tenant/enforcement state for one Organization. */
export const summarizeOrganizationProvider = (
  rows: readonly RawProviderSummaryRow[]
) => {
  if (rows.length === 0) {
    return {
      primaryProvider: null,
      sesEnforcementStatus: null,
      sesTenantStatus: null,
    };
  }

  let sesTenantStatus: SesTenantStatus | null = null;
  let sesEnforcementStatus: SesEnforcementStatus | null = null;
  let campaignDefault: ProviderKind | null = null;
  let transactionalDefault: ProviderKind | null = null;
  let firstProvider: ProviderKind | null = null;

  for (const row of rows) {
    const provider = asProviderKind(row.provider);

    if (provider !== null) {
      if (firstProvider === null) {
        firstProvider = provider;
      }

      if (row.defaultForCampaigns && campaignDefault === null) {
        campaignDefault = provider;
      }

      if (row.defaultForTransactional && transactionalDefault === null) {
        transactionalDefault = provider;
      }
    }

    const tenant = asSesTenantStatus(row.sesTenantStatus);

    if (
      tenant !== null &&
      (sesTenantStatus === null ||
        SES_TENANT_SEVERITY[tenant] < SES_TENANT_SEVERITY[sesTenantStatus])
    ) {
      sesTenantStatus = tenant;
    }

    const enforcement = asSesEnforcementStatus(row.sesEnforcementStatus);

    if (
      enforcement !== null &&
      (sesEnforcementStatus === null ||
        SES_ENFORCEMENT_SEVERITY[enforcement] <
          SES_ENFORCEMENT_SEVERITY[sesEnforcementStatus])
    ) {
      sesEnforcementStatus = enforcement;
    }
  }

  const primaryProvider =
    sesTenantStatus === "DISABLED" ||
    sesEnforcementStatus === "SHUTDOWN" ||
    sesEnforcementStatus === "PROBATION"
      ? "ses"
      : (campaignDefault ?? transactionalDefault ?? firstProvider);

  return {
    primaryProvider,
    sesEnforcementStatus,
    sesTenantStatus,
  };
};

interface RawIspAggregateRow {
  readonly bounced: string | number | null;
  readonly complained: string | number | null;
  readonly hard_bounced: string | number | null;
  readonly mailbox_provider: string;
  readonly organization_id: string;
  readonly sent: string | number | null;
  readonly sync_bounced: string | number | null;
}

const asMailboxProvider = (value: string) =>
  value === "gmail" ||
  value === "outlook" ||
  value === "yahoo" ||
  value === "apple" ||
  value === "other"
    ? value
    : null;

/** Evaluates rolling 30-day per-ISP aggregates and returns only providers crossing bounce/complaint guardrail thresholds. */
export const buildIspAnomalies = (
  rows: readonly Omit<RawIspAggregateRow, "organization_id">[]
) => {
  const anomalies: {
    readonly bounceDenominator: number;
    readonly complained: number;
    readonly complaintSpike: boolean;
    readonly hardBounced: number;
    readonly hardBounceSpike: boolean;
    readonly provider: MailboxProvider;
    readonly sent: number;
  }[] = [];

  for (const row of rows) {
    const provider = asMailboxProvider(row.mailbox_provider);

    if (provider === null) {
      continue;
    }

    const sent = toSafeCount(row.sent);
    const bounced = toSafeCount(row.bounced);
    const syncBounced = toSafeCount(row.sync_bounced);
    const hardBounced = toSafeCount(row.hard_bounced);
    const complained = toSafeCount(row.complained);
    const asyncBounced = Math.max(0, bounced - syncBounced);
    const delivered = Math.max(0, sent - asyncBounced);

    const spike = evaluateIspSpike({
      bounced,
      complained,
      delivered,
      hardBounced,
      sent,
    });

    if (!spike.hasSpike) {
      continue;
    }

    anomalies.push({
      bounceDenominator: spike.bounceDenominator,
      complained,
      complaintSpike: spike.complaintSpike,
      hardBounced,
      hardBounceSpike: spike.hardBounceSpike,
      provider,
      sent,
    });
  }

  return anomalies.toSorted((left, right) => {
    const leftRate =
      left.bounceDenominator > 0
        ? left.hardBounced / left.bounceDenominator
        : 0;

    const rightRate =
      right.bounceDenominator > 0
        ? right.hardBounced / right.bounceDenominator
        : 0;

    if (rightRate !== leftRate) {
      return rightRate - leftRate;
    }

    return compareAscii(left.provider, right.provider);
  });
};

export const makeBillingOrganizationsHealthMethods = (deps: {
  readonly coalesceUsage: boolean;
  readonly db: EffectPgDatabase;
  readonly usageFlusher: BillingUsageFlusher;
}) => {
  const { coalesceUsage, db, usageFlusher } = deps;

  const organizationsHealthForCurrentBillingAccount = (
    now: DateTime.Utc,
    actingUserId: UserId
  ) =>
    Effect.gen(function* loadOrganizationsHealth() {
      if (coalesceUsage) {
        yield* usageFlusher.flushPendingUsage;
      }

      const organizationId = yield* currentOrganizationId;

      const [joined] = yield* db
        .select({
          account: billingAccounts,
        })
        .from(organizations)
        .innerJoin(
          billingAccounts,
          eq(billingAccounts.id, organizations.billingAccountId)
        )
        .where(eq(organizations.id, organizationId))
        .pipe(Effect.orDie);

      if (
        joined === undefined ||
        joined.account.ownerUserId === null ||
        joined.account.ownerUserId !== actingUserId
      ) {
        return Option.none<BillingAccountOrganizationsHealth>();
      }

      const { account } = joined;
      const plan = yield* decodePlan(account.plan).pipe(Effect.orDie);
      const status = yield* decodeStatus(account.status).pipe(Effect.orDie);

      const combinedAllowance = monthlySendLimitFor({
        betaMonthlyLimit: account.betaMonthlyLimit,
        extraBurstBlocks: account.extraBurstBlocks,
        extraVolumeBlocks: account.extraVolumeBlocks,
        plan,
        status,
      });

      const period = billingUsagePeriodFor(
        {
          createdAt: account.createdAt,
          status,
          trialEndsAt: account.trialEndsAt,
        },
        now
      );

      const since30d = DateTime.toDateUtc(
        DateTime.subtractDuration(
          now,
          Duration.days(ROLLING_HEALTH_WINDOW_DAYS)
        )
      );

      const { rows: orgRows } = yield* db
        .execute<{
          readonly id: string;
          readonly monthly_hard_send_quota: string | number | null;
          readonly monthly_soft_send_quota: string | number | null;
          readonly name: string;
          readonly org_soft_quota_alert_sent_at: Date | null;
          readonly role: string | null;
          readonly sent_count: string | number | null;
          readonly suspended_at: Date | null;
        }>(sql`
          select
            o.id,
            o.name,
            o.monthly_soft_send_quota,
            o.monthly_hard_send_quota,
            o.suspended_at,
            m.role,
            coalesce(u.sent_count, 0)::bigint as sent_count,
            u.org_soft_quota_alert_sent_at
          from organizations as o
          left join members as m
            on m.organization_id = o.id
            and m.user_id = ${actingUserId}
          left join billing_usage_periods as u
            on u.billing_account_id = o.billing_account_id
            and u.organization_id = o.id
            and u.period_start = ${period.periodStart}
          where o.billing_account_id = ${account.id}
          order by o.created_at asc, o.id asc
        `)
        .pipe(Effect.orDie);

      const orgIds = orgRows.map((row) => row.id);

      const combinedSentResult = yield* db
        .execute<{ readonly total: string | number | null }>(sql`
          select coalesce(sum(sent_count), 0)::bigint as total
          from billing_usage_periods
          where billing_account_id = ${account.id}
            and period_start = ${period.periodStart}
        `)
        .pipe(Effect.orDie);

      const combinedSentCount = toSafeCount(combinedSentResult.rows[0]?.total);

      if (orgIds.length === 0) {
        const empty = yield* decodeOrganizationsHealth({
          billingAccountId: account.id,
          combinedAllowance,
          combinedSentCount,
          organizations: [],
          periodEnd: DateTime.fromDateUnsafe(period.periodEnd),
          periodStart: DateTime.fromDateUnsafe(period.periodStart),
          plan,
          status,
        }).pipe(Effect.orDie);

        return Option.some(empty);
      }

      const orgIdSqlList = sql.join(
        orgIds.map((id) => sql`${id}`),
        sql`, `
      );

      const [
        deliveryTotalsResult,
        ispAggregatesResult,
        pausedCampaignRows,
        domainRows,
        providerRows,
      ] = yield* Effect.all([
        db
          .execute<{
            readonly bounced: string | number | null;
            readonly complained: string | number | null;
            readonly hard_bounced: string | number | null;
            readonly organization_id: string;
            readonly sent: string | number | null;
          }>(sql`
            select
              c.organization_id,
              coalesce(sum(ct.sent), 0)::bigint as sent,
              coalesce(sum(ct.bounced), 0)::bigint as bounced,
              coalesce(sum(ct.hard_bounced), 0)::bigint as hard_bounced,
              coalesce(sum(ct.complained), 0)::bigint as complained
            from campaigns as c
            inner join campaign_totals as ct
              on ct.campaign_id = c.id
              and ct.organization_id = c.organization_id
            where c.organization_id in (${orgIdSqlList})
              and c.status in ('sending', 'paused', 'sent', 'cancelled')
              and coalesce(c.sent_at, c.sending_started_at, c.updated_at) >= ${since30d}
            group by c.organization_id
          `)
          .pipe(Effect.orDie),
        db
          .execute<RawIspAggregateRow>(sql`
            select
              c.organization_id,
              cit.mailbox_provider,
              coalesce(sum(cit.sent), 0)::bigint as sent,
              coalesce(sum(cit.bounced), 0)::bigint as bounced,
              coalesce(sum(cit.sync_bounced), 0)::bigint as sync_bounced,
              coalesce(sum(cit.hard_bounced), 0)::bigint as hard_bounced,
              coalesce(sum(cit.complained), 0)::bigint as complained
            from campaigns as c
            inner join campaign_isp_totals as cit
              on cit.campaign_id = c.id
              and cit.organization_id = c.organization_id
            where c.organization_id in (${orgIdSqlList})
              and c.status in ('sending', 'paused', 'sent', 'cancelled')
              and coalesce(c.sent_at, c.sending_started_at, c.updated_at) >= ${since30d}
            group by c.organization_id, cit.mailbox_provider
          `)
          .pipe(Effect.orDie),
        db
          .select({
            id: campaigns.id,
            organizationId: campaigns.organizationId,
            pauseDetail: campaigns.pauseDetail,
            pauseReason: campaigns.pauseReason,
            subject: campaigns.subject,
          })
          .from(campaigns)
          .where(
            and(
              inArray(campaigns.organizationId, orgIds),
              eq(campaigns.status, "paused")
            )
          )
          .orderBy(desc(campaigns.updatedAt), asc(campaigns.id))
          .pipe(Effect.orDie),
        db
          .select({
            domain: sendingDomains.domain,
            lastCheck: sendingDomains.lastCheck,
            organizationId: sendingDomains.organizationId,
          })
          .from(sendingDomains)
          .where(inArray(sendingDomains.organizationId, orgIds))
          .orderBy(asc(sendingDomains.domain))
          .pipe(Effect.orDie),
        db
          .select({
            defaultForCampaigns: providerConnections.defaultForCampaigns,
            defaultForTransactional:
              providerConnections.defaultForTransactional,
            organizationId: providerConnections.organizationId,
            provider: providerConnections.provider,
            sesEnforcementStatus: providerConnections.sesEnforcementStatus,
            sesTenantStatus: providerConnections.sesTenantStatus,
          })
          .from(providerConnections)
          .where(inArray(providerConnections.organizationId, orgIds))
          .orderBy(
            asc(providerConnections.createdAt),
            asc(providerConnections.id)
          )
          .pipe(Effect.orDie),
      ]);

      const totalsByOrg = new Map<
        string,
        {
          readonly bounced30d: number;
          readonly complained30d: number;
          readonly hardBounced30d: number;
          readonly sent30d: number;
        }
      >();

      for (const row of deliveryTotalsResult.rows) {
        totalsByOrg.set(row.organization_id, {
          bounced30d: toSafeCount(row.bounced),
          complained30d: toSafeCount(row.complained),
          hardBounced30d: toSafeCount(row.hard_bounced),
          sent30d: toSafeCount(row.sent),
        });
      }

      const ispRowsByOrg = new Map<string, RawIspAggregateRow[]>();

      for (const row of ispAggregatesResult.rows) {
        const list = ispRowsByOrg.get(row.organization_id);

        if (list === undefined) {
          ispRowsByOrg.set(row.organization_id, [row]);
        } else {
          list.push(row);
        }
      }

      const pausedByOrg = new Map<
        string,
        {
          readonly id: string;
          readonly pauseDetail: string | null;
          readonly pauseReason: string | null;
          readonly subject: string;
        }[]
      >();

      for (const row of pausedCampaignRows) {
        const list = pausedByOrg.get(row.organizationId);

        const item = {
          id: row.id,
          pauseDetail: row.pauseDetail,
          pauseReason: row.pauseReason,
          subject: row.subject,
        };

        if (list === undefined) {
          pausedByOrg.set(row.organizationId, [item]);
        } else {
          list.push(item);
        }
      }

      const domainsByOrg = new Map<string, RawDomainCheckRow[]>();

      for (const row of domainRows) {
        const list = domainsByOrg.get(row.organizationId);

        const item = { domain: row.domain, lastCheck: row.lastCheck };

        if (list === undefined) {
          domainsByOrg.set(row.organizationId, [item]);
        } else {
          list.push(item);
        }
      }

      const providersByOrg = new Map<string, RawProviderSummaryRow[]>();

      for (const row of providerRows) {
        const list = providersByOrg.get(row.organizationId);

        if (list === undefined) {
          providersByOrg.set(row.organizationId, [row]);
        } else {
          list.push(row);
        }
      }

      const assembledOrgs = orgRows.map((org) => {
        const totals = totalsByOrg.get(org.id) ?? {
          bounced30d: 0,
          complained30d: 0,
          hardBounced30d: 0,
          sent30d: 0,
        };

        const softQuota =
          org.monthly_soft_send_quota === null
            ? null
            : toSafeCount(org.monthly_soft_send_quota);

        const hardQuota =
          org.monthly_hard_send_quota === null
            ? null
            : toSafeCount(org.monthly_hard_send_quota);

        return {
          bounced30d: totals.bounced30d,
          complained30d: totals.complained30d,
          dns: summarizeOrganizationDns(domainsByOrg.get(org.id) ?? []),
          hardBounced30d: totals.hardBounced30d,
          ispAnomalies: buildIspAnomalies(ispRowsByOrg.get(org.id) ?? []),
          monthlyHardSendQuota: hardQuota,
          monthlySentCount: toSafeCount(org.sent_count),
          monthlySoftSendQuota: softQuota,
          organizationId: org.id,
          organizationName: org.name,
          orgSoftQuotaAlertSentAt: toNullableUtc(
            org.org_soft_quota_alert_sent_at
          ),
          pausedCampaigns: pausedByOrg.get(org.id) ?? [],
          provider: summarizeOrganizationProvider(
            providersByOrg.get(org.id) ?? []
          ),
          role: org.role,
          sent30d: totals.sent30d,
          suspended: org.suspended_at !== null,
        };
      });

      const decoded = yield* decodeOrganizationsHealth({
        billingAccountId: account.id,
        combinedAllowance,
        combinedSentCount,
        organizations: assembledOrgs,
        periodEnd: DateTime.fromDateUnsafe(period.periodEnd),
        periodStart: DateTime.fromDateUnsafe(period.periodStart),
        plan,
        status,
      }).pipe(Effect.orDie);

      return Option.some(decoded);
    });

  const setOrganizationSendQuota = (input: {
    readonly actingUserTwoFactorEnabled?: boolean | undefined;
    readonly billingAccountId: BillingAccountId;
    readonly monthlyHardSendQuota: number | null;
    readonly monthlySoftSendQuota: number | null;
    readonly now: DateTime.Utc;
    readonly targetOrganizationId: OrganizationId;
  }) =>
    Effect.gen(function* updateOrganizationSendQuota() {
      if (coalesceUsage) {
        yield* usageFlusher.flushPendingUsage;
      }

      return yield* db
        .transaction(() =>
          Effect.gen(function* updateOrgQuotaTx() {
            const [joined] = yield* db
              .select({
                accountCreatedAt: billingAccounts.createdAt,
                accountStatus: billingAccounts.status,
                accountTrialEndsAt: billingAccounts.trialEndsAt,
                organizationId: organizations.id,
                organizationName: organizations.name,
                requireTwoFactor: organizations.requireTwoFactor,
              })
              .from(organizations)
              .innerJoin(
                billingAccounts,
                eq(billingAccounts.id, organizations.billingAccountId)
              )
              .where(
                and(
                  eq(organizations.id, input.targetOrganizationId),
                  eq(organizations.billingAccountId, input.billingAccountId)
                )
              )
              .for("no key update", { of: organizations })
              .pipe(Effect.orDie);

            if (joined === undefined) {
              return Option.none<OrganizationSendQuota>();
            }

            if (
              input.actingUserTwoFactorEnabled === false &&
              joined.requireTwoFactor
            ) {
              return yield* new OrganizationTwoFactorRequired({
                detail:
                  "This organization requires two-factor authentication. Set up 2FA on your account to continue.",
                organizationId: input.targetOrganizationId,
                organizationName: joined.organizationName,
              });
            }

            const nowDate = DateTime.toDateUtc(input.now);

            yield* db
              .update(organizations)
              .set({
                monthlyHardSendQuota: input.monthlyHardSendQuota,
                monthlySoftSendQuota: input.monthlySoftSendQuota,
                updatedAt: nowDate,
              })
              .where(
                and(
                  eq(organizations.id, input.targetOrganizationId),
                  eq(organizations.billingAccountId, input.billingAccountId)
                )
              )
              .pipe(Effect.orDie);

            const status = yield* decodeStatus(joined.accountStatus).pipe(
              Effect.orDie
            );

            const period = billingUsagePeriodFor(
              {
                createdAt: joined.accountCreatedAt,
                status,
                trialEndsAt: joined.accountTrialEndsAt,
              },
              input.now
            );

            yield* input.monthlySoftSendQuota === null
              ? db
                  .execute(sql`
                    update billing_usage_periods
                    set org_soft_quota_alert_sent_at = null
                    where billing_account_id = ${input.billingAccountId}
                      and organization_id = ${input.targetOrganizationId}
                      and period_start = ${period.periodStart}
                      and org_soft_quota_alert_sent_at is not null
                  `)
                  .pipe(Effect.orDie)
              : db
                  .execute(sql`
                    update billing_usage_periods
                    set org_soft_quota_alert_sent_at = null
                    where billing_account_id = ${input.billingAccountId}
                      and organization_id = ${input.targetOrganizationId}
                      and period_start = ${period.periodStart}
                      and sent_count < ${input.monthlySoftSendQuota}
                      and org_soft_quota_alert_sent_at is not null
                  `)
                  .pipe(Effect.orDie);

            const [usageRow] = yield* db
              .select({
                orgSoftQuotaAlertSentAt:
                  billingUsagePeriods.orgSoftQuotaAlertSentAt,
              })
              .from(billingUsagePeriods)
              .where(
                and(
                  eq(
                    billingUsagePeriods.billingAccountId,
                    input.billingAccountId
                  ),
                  eq(
                    billingUsagePeriods.organizationId,
                    input.targetOrganizationId
                  ),
                  eq(billingUsagePeriods.periodStart, period.periodStart)
                )
              )
              .pipe(Effect.orDie);

            const decoded = yield* decodeOrganizationSendQuota({
              monthlyHardSendQuota: input.monthlyHardSendQuota,
              monthlySoftSendQuota: input.monthlySoftSendQuota,
              organizationId: input.targetOrganizationId,
              orgSoftQuotaAlertSentAt: toNullableUtc(
                usageRow?.orgSoftQuotaAlertSentAt ?? null
              ),
            }).pipe(Effect.orDie);

            return Option.some(decoded);
          })
        )
        .pipe(
          Effect.tap((result) =>
            Effect.sync(() => {
              if (Option.isSome(result)) {
                usageFlusher.invalidateAccountCache(input.billingAccountId);
              }
            })
          ),
          Effect.catchTag("SqlError", Effect.die)
        );
    });

  return {
    organizationsHealthForCurrentBillingAccount,
    setOrganizationSendQuota,
  };
};
