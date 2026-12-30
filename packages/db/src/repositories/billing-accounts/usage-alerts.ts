import {
  PublicUrl,
  sendBillingUsageAlertEmail,
  sendOrganizationSoftQuotaAlertEmail,
  SystemMailer,
} from "@repo/core";
import type { BillingUsageAlert, OrganizationSoftQuotaAlert } from "@repo/core";
import { hasReachedUsageThreshold, softBufferLimitFor } from "@repo/domain";
import type { OrganizationId, Plan } from "@repo/domain";
import { eq, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Cause, Effect, Option } from "effect";

import { billingAccounts } from "../../schema.ts";
import { AGENCY_COMBINED_ALERT_ORG_ID, decodeStatus } from "./shared.ts";
import type { BillingSharedQueries, RawBillingAccountRow } from "./shared.ts";

export const makeBillingUsageAlerts = (deps: {
  readonly db: EffectPgDatabase;
  readonly shared: BillingSharedQueries;
}) =>
  Effect.gen(function* billingUsageAlerts() {
    const { db, shared } = deps;
    const systemMailer = yield* Effect.serviceOption(SystemMailer);
    const publicUrl = yield* Effect.serviceOption(PublicUrl);

    const claimAccountScopeAlert = (input: {
      readonly accountRow: RawBillingAccountRow;
      readonly allowance: number;
      readonly nowDate: Date;
      readonly periodStart: Date;
      readonly plan: Plan;
      readonly sentCount: number;
      readonly threshold: 80 | 100;
    }) =>
      db
        .transaction(() =>
          Effect.gen(function* claimAccountAlertTx() {
            yield* db
              .select({ id: billingAccounts.id })
              .from(billingAccounts)
              .where(eq(billingAccounts.id, input.accountRow.id))
              .for("no key update")
              .pipe(Effect.orDie);

            const alreadyClaimed =
              input.threshold === 100
                ? yield* db
                    .execute<{ readonly exists: boolean }>(sql`
                    select exists(
                      select 1
                      from billing_usage_periods
                      where billing_account_id = ${input.accountRow.id}
                        and period_start = ${input.periodStart}
                        and alert_100_sent_at is not null
                    ) as exists
                  `)
                    .pipe(
                      Effect.map(({ rows }) => rows[0]?.exists === true),
                      Effect.orDie
                    )
                : yield* db
                    .execute<{ readonly exists: boolean }>(sql`
                    select exists(
                      select 1
                      from billing_usage_periods
                      where billing_account_id = ${input.accountRow.id}
                        and period_start = ${input.periodStart}
                        and alert_80_sent_at is not null
                    ) as exists
                  `)
                    .pipe(
                      Effect.map(({ rows }) => rows[0]?.exists === true),
                      Effect.orDie
                    );

            yield* input.threshold === 100
              ? db
                  .execute(sql`
                  update billing_usage_periods
                  set
                    alert_100_sent_at = coalesce(alert_100_sent_at, ${input.nowDate}),
                    alert_80_sent_at = coalesce(alert_80_sent_at, ${input.nowDate})
                  where billing_account_id = ${input.accountRow.id}
                    and period_start = ${input.periodStart}
                    and (alert_100_sent_at is null or alert_80_sent_at is null)
                `)
                  .pipe(Effect.orDie)
              : db
                  .execute(sql`
                  update billing_usage_periods
                  set alert_80_sent_at = coalesce(alert_80_sent_at, ${input.nowDate})
                  where billing_account_id = ${input.accountRow.id}
                    and period_start = ${input.periodStart}
                    and alert_80_sent_at is null
                `)
                  .pipe(Effect.orDie);

            if (alreadyClaimed) {
              return Option.none<BillingUsageAlert>();
            }

            const ownerEmails = yield* shared.ownerEmailsForBillingAccount(
              input.accountRow.ownerUserId
            );

            const status = yield* decodeStatus(input.accountRow.status).pipe(
              Effect.orDie
            );

            return Option.some<BillingUsageAlert>({
              allowance: input.allowance,
              organizationName: null,
              ownerEmails,
              plan: input.plan,
              scope: "account",
              sentCount: input.sentCount,
              softBufferLimit: softBufferLimitFor(input.allowance),
              status,
              threshold: input.threshold,
            });
          })
        )
        .pipe(Effect.orDie);

    const claimAgencyCombinedAlert = (input: {
      readonly accountRow: RawBillingAccountRow;
      readonly combinedAllowance: number;
      readonly combinedSent: number;
      readonly nowDate: Date;
      readonly periodEnd: Date;
      readonly periodStart: Date;
      readonly plan: Plan;
      readonly threshold: 80 | 100;
    }) =>
      db
        .transaction(() =>
          Effect.gen(function* claimAgencyCombinedTx() {
            const claimed =
              input.threshold === 100
                ? yield* db
                    .execute<{ readonly billing_account_id: string }>(sql`
                    insert into billing_usage_periods (
                      billing_account_id,
                      organization_id,
                      period_start,
                      period_end,
                      sent_count,
                      alert_80_sent_at,
                      alert_100_sent_at
                    )
                    values (
                      ${input.accountRow.id},
                      ${AGENCY_COMBINED_ALERT_ORG_ID},
                      ${input.periodStart},
                      ${input.periodEnd},
                      0,
                      ${input.nowDate},
                      ${input.nowDate}
                    )
                    on conflict (billing_account_id, organization_id, period_start)
                    do update set
                      period_end = greatest(billing_usage_periods.period_end, excluded.period_end),
                      alert_80_sent_at = coalesce(billing_usage_periods.alert_80_sent_at, ${input.nowDate}),
                      alert_100_sent_at = coalesce(billing_usage_periods.alert_100_sent_at, ${input.nowDate})
                    where billing_usage_periods.alert_100_sent_at is null
                    returning billing_account_id
                  `)
                    .pipe(
                      Effect.map(({ rows }) => rows.length > 0),
                      Effect.orDie
                    )
                : yield* db
                    .execute<{ readonly billing_account_id: string }>(sql`
                    insert into billing_usage_periods (
                      billing_account_id,
                      organization_id,
                      period_start,
                      period_end,
                      sent_count,
                      alert_80_sent_at
                    )
                    values (
                      ${input.accountRow.id},
                      ${AGENCY_COMBINED_ALERT_ORG_ID},
                      ${input.periodStart},
                      ${input.periodEnd},
                      0,
                      ${input.nowDate}
                    )
                    on conflict (billing_account_id, organization_id, period_start)
                    do update set
                      period_end = greatest(billing_usage_periods.period_end, excluded.period_end),
                      alert_80_sent_at = coalesce(billing_usage_periods.alert_80_sent_at, ${input.nowDate})
                    where billing_usage_periods.alert_80_sent_at is null
                    returning billing_account_id
                  `)
                    .pipe(
                      Effect.map(({ rows }) => rows.length > 0),
                      Effect.orDie
                    );

            if (!claimed) {
              return Option.none<BillingUsageAlert>();
            }

            const ownerEmails = yield* shared.ownerEmailsForBillingAccount(
              input.accountRow.ownerUserId
            );

            const status = yield* decodeStatus(input.accountRow.status).pipe(
              Effect.orDie
            );

            return Option.some<BillingUsageAlert>({
              allowance: input.combinedAllowance,
              organizationName: null,
              ownerEmails,
              plan: input.plan,
              scope: "account",
              sentCount: input.combinedSent,
              softBufferLimit: softBufferLimitFor(input.combinedAllowance),
              status,
              threshold: input.threshold,
            });
          })
        )
        .pipe(Effect.orDie);

    const claimAgencyPerOrgAlert = (input: {
      readonly accountRow: RawBillingAccountRow;
      readonly nowDate: Date;
      readonly organizationId: string;
      readonly organizationName: string;
      readonly orgSentCount: number;
      readonly periodStart: Date;
      readonly perOrgAllowance: number;
      readonly plan: Plan;
      readonly threshold: 80 | 100;
    }) =>
      Effect.gen(function* claimOrgAlert() {
        const claimed =
          input.threshold === 100
            ? yield* db
                .execute<{ readonly organization_id: string }>(sql`
                update billing_usage_periods
                set
                  alert_100_sent_at = ${input.nowDate},
                  alert_80_sent_at = coalesce(alert_80_sent_at, ${input.nowDate})
                where billing_account_id = ${input.accountRow.id}
                  and organization_id = ${input.organizationId}
                  and period_start = ${input.periodStart}
                  and alert_100_sent_at is null
                returning organization_id
              `)
                .pipe(
                  Effect.map(({ rows }) => rows.length > 0),
                  Effect.orDie
                )
            : yield* db
                .execute<{ readonly organization_id: string }>(sql`
                update billing_usage_periods
                set alert_80_sent_at = ${input.nowDate}
                where billing_account_id = ${input.accountRow.id}
                  and organization_id = ${input.organizationId}
                  and period_start = ${input.periodStart}
                  and alert_80_sent_at is null
                returning organization_id
              `)
                .pipe(
                  Effect.map(({ rows }) => rows.length > 0),
                  Effect.orDie
                );

        if (!claimed) {
          return Option.none<BillingUsageAlert>();
        }

        const ownerEmails =
          yield* shared.ownerEmailsForOrganizationAndBillingAccount(
            input.organizationId,
            input.accountRow.ownerUserId
          );

        const status = yield* decodeStatus(input.accountRow.status).pipe(
          Effect.orDie
        );

        return Option.some<BillingUsageAlert>({
          allowance: input.perOrgAllowance,
          organizationName: input.organizationName,
          ownerEmails,
          plan: input.plan,
          scope: "organization",
          sentCount: input.orgSentCount,
          softBufferLimit: softBufferLimitFor(input.perOrgAllowance),
          status,
          threshold: input.threshold,
        });
      });

    const claimAgencyUsageAlert = (input: {
      readonly account: RawBillingAccountRow;
      readonly alert100SentAt: Date | null;
      readonly alert80SentAt: Date | null;
      readonly combinedAllowance: number;
      readonly combinedSentCount: number;
      readonly nowDate: Date;
      readonly organizationId: OrganizationId;
      readonly organizationName: string;
      readonly orgSentCount: number;
      readonly periodEnd: Date;
      readonly periodStart: Date;
      readonly perOrgAllowance: number;
      readonly plan: Plan;
    }) =>
      Effect.gen(function* evaluateAgencyUsageAlert() {
        if (
          hasReachedUsageThreshold(
            input.combinedSentCount,
            input.combinedAllowance,
            100
          )
        ) {
          const combinedClaim = yield* claimAgencyCombinedAlert({
            accountRow: input.account,
            combinedAllowance: input.combinedAllowance,
            combinedSent: input.combinedSentCount,
            nowDate: input.nowDate,
            periodEnd: input.periodEnd,
            periodStart: input.periodStart,
            plan: input.plan,
            threshold: 100,
          });

          if (Option.isSome(combinedClaim)) {
            return combinedClaim;
          }
        }

        if (
          input.alert100SentAt === null &&
          hasReachedUsageThreshold(
            input.orgSentCount,
            input.perOrgAllowance,
            100
          )
        ) {
          return yield* claimAgencyPerOrgAlert({
            accountRow: input.account,
            nowDate: input.nowDate,
            organizationId: input.organizationId,
            organizationName: input.organizationName,
            orgSentCount: input.orgSentCount,
            periodStart: input.periodStart,
            perOrgAllowance: input.perOrgAllowance,
            plan: input.plan,
            threshold: 100,
          });
        }

        if (
          hasReachedUsageThreshold(
            input.combinedSentCount,
            input.combinedAllowance,
            80
          )
        ) {
          const combinedClaim = yield* claimAgencyCombinedAlert({
            accountRow: input.account,
            combinedAllowance: input.combinedAllowance,
            combinedSent: input.combinedSentCount,
            nowDate: input.nowDate,
            periodEnd: input.periodEnd,
            periodStart: input.periodStart,
            plan: input.plan,
            threshold: 80,
          });

          if (Option.isSome(combinedClaim)) {
            return combinedClaim;
          }
        }

        if (
          input.alert80SentAt === null &&
          hasReachedUsageThreshold(
            input.orgSentCount,
            input.perOrgAllowance,
            80
          )
        ) {
          return yield* claimAgencyPerOrgAlert({
            accountRow: input.account,
            nowDate: input.nowDate,
            organizationId: input.organizationId,
            organizationName: input.organizationName,
            orgSentCount: input.orgSentCount,
            periodStart: input.periodStart,
            perOrgAllowance: input.perOrgAllowance,
            plan: input.plan,
            threshold: 80,
          });
        }

        return Option.none<BillingUsageAlert>();
      });

    const claimOrganizationSoftQuotaAlert = (input: {
      readonly accountRow: RawBillingAccountRow;
      readonly hardSendQuota: number | null;
      readonly nowDate: Date;
      readonly organizationId: string;
      readonly organizationName: string;
      readonly orgSentCount: number;
      readonly periodStart: Date;
      readonly softSendQuota: number;
    }) =>
      Effect.gen(function* claimSoftQuotaAlert() {
        const claimed = yield* db
          .execute<{ readonly organization_id: string }>(sql`
          update billing_usage_periods
          set org_soft_quota_alert_sent_at = ${input.nowDate}
          where billing_account_id = ${input.accountRow.id}
            and organization_id = ${input.organizationId}
            and period_start = ${input.periodStart}
            and org_soft_quota_alert_sent_at is null
          returning organization_id
        `)
          .pipe(
            Effect.map(({ rows }) => rows.length > 0),
            Effect.orDie
          );

        if (!claimed) {
          return Option.none<OrganizationSoftQuotaAlert>();
        }

        const ownerEmails = yield* shared.ownerEmailsForBillingAccount(
          input.accountRow.ownerUserId
        );

        return Option.some<OrganizationSoftQuotaAlert>({
          hardSendQuota: input.hardSendQuota,
          organizationName: input.organizationName,
          ownerEmails,
          sentCount: input.orgSentCount,
          softSendQuota: input.softSendQuota,
        });
      });

    const dispatchClaimedAlertBestEffort = (alert: BillingUsageAlert) => {
      if (Option.isNone(systemMailer)) {
        return Effect.void;
      }

      const mailer = systemMailer.value;

      const sendSoftQuotaEmails = (soft: OrganizationSoftQuotaAlert) =>
        Effect.forEach(
          soft.ownerEmails,
          (to) => {
            const sendEffect = sendOrganizationSoftQuotaAlertEmail({
              hardSendQuota: soft.hardSendQuota,
              organizationName: soft.organizationName,
              sentCount: soft.sentCount,
              softSendQuota: soft.softSendQuota,
              to,
            }).pipe(Effect.provideService(SystemMailer, mailer));

            return Option.isSome(publicUrl)
              ? sendEffect.pipe(
                  Effect.provideService(PublicUrl, publicUrl.value)
                )
              : sendEffect;
          },
          { discard: true }
        );

      const dispatch = (() => {
        if (alert.threshold === "org_soft_quota") {
          return alert.orgSoftQuotaAlert !== null &&
            alert.orgSoftQuotaAlert !== undefined
            ? sendSoftQuotaEmails(alert.orgSoftQuotaAlert)
            : Effect.void;
        }

        const { threshold } = alert;

        return Effect.forEach(
          alert.ownerEmails,
          (to) => {
            const sendEffect = sendBillingUsageAlertEmail({
              allowance: alert.allowance,
              organizationName: alert.organizationName,
              plan: alert.plan,
              scope: alert.scope,
              sentCount: alert.sentCount,
              softBufferLimit: alert.softBufferLimit,
              status: alert.status,
              threshold,
              to,
            }).pipe(Effect.provideService(SystemMailer, mailer));

            return Option.isSome(publicUrl)
              ? sendEffect.pipe(
                  Effect.provideService(PublicUrl, publicUrl.value)
                )
              : sendEffect;
          },
          { discard: true }
        ).pipe(
          Effect.andThen(
            alert.orgSoftQuotaAlert !== null &&
              alert.orgSoftQuotaAlert !== undefined
              ? sendSoftQuotaEmails(alert.orgSoftQuotaAlert)
              : Effect.void
          )
        );
      })();

      return dispatch.pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Effect.logWarning(
                "Failed to dispatch billing usage alert email after coalesced flush"
              )
        )
      );
    };

    return {
      claimAccountScopeAlert,
      claimAgencyUsageAlert,
      claimOrganizationSoftQuotaAlert,
      dispatchClaimedAlertBestEffort,
      hasSystemMailer: Option.isSome(systemMailer),
    };
  });

export type BillingUsageAlerts = Effect.Success<
  ReturnType<typeof makeBillingUsageAlerts>
>;
