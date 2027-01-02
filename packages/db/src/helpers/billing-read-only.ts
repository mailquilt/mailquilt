import type { OrganizationId } from "@repo/domain";
import {
  BillingStatusSchema,
  organizationLimitFor,
  PlanSchema,
} from "@repo/domain";
import { eq, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect, Schema } from "effect";

import { billingAccounts, organizations } from "../schema.ts";

const decodeBillingPlan = Schema.decodeUnknownEffect(PlanSchema);
const decodeBillingStatus = Schema.decodeUnknownEffect(BillingStatusSchema);

const STARTER_ORG_LIMIT = organizationLimitFor("starter", 0, "active");
const PRO_ORG_LIMIT = organizationLimitFor("pro", 0, "active");
const SCALE_ORG_LIMIT = organizationLimitFor("scale", 0, "active");
const AGENCY_ORG_LIMIT = organizationLimitFor("agency", 0, "active");

/**
 * SQL predicate that holds iff an Organization joined to its `billing_accounts`
 * row is NOT read-only — excluding both account-wide `status = 'read_only'` and
 * hosted excess/downgraded Organizations whose `(created_at, id)` rank meets or
 * exceeds `organizationLimitFor(plan, extraOrganizations, status)`.
 */
export const organizationNotBillingReadOnlyWhere = () => sql`(
  ${billingAccounts.id} is null
  or ${billingAccounts.status} in ('trialing', 'beta')
  or (
    ${billingAccounts.status} <> 'read_only'
    and (
      select count(*)::int
      from organizations as sibling
      where sibling.billing_account_id = ${organizations.billingAccountId}
        and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
    ) < (
      case ${billingAccounts.plan}
        when 'agency' then ${AGENCY_ORG_LIMIT} + ${billingAccounts.extraOrganizations}
        when 'scale' then ${SCALE_ORG_LIMIT} + ${billingAccounts.extraOrganizations}
        when 'pro' then ${PRO_ORG_LIMIT} + ${billingAccounts.extraOrganizations}
        else ${STARTER_ORG_LIMIT}
      end
    )
  )
)`;

/**
 * Raw-SQL alias variant of `organizationNotBillingReadOnlyWhere` for queries
 * using explicit table aliases (e.g. `o` for `organizations`, `ba` for
 * `billing_accounts`).
 */
export const organizationNotBillingReadOnlyAliasSql = (
  organizationAlias: string,
  billingAccountAlias: string
) => {
  const o = sql.raw(organizationAlias);
  const ba = sql.raw(billingAccountAlias);

  return sql`(
    ${ba}.id is null
    or ${ba}.status in ('trialing', 'beta')
    or (
      ${ba}.status <> 'read_only'
      and (
        select count(*)::int
        from organizations as sibling
        where sibling.billing_account_id = ${o}.billing_account_id
          and (sibling.created_at, sibling.id) < (${o}.created_at, ${o}.id)
      ) < (
        case ${ba}.plan
          when 'agency' then ${AGENCY_ORG_LIMIT} + ${ba}.extra_organizations
          when 'scale' then ${SCALE_ORG_LIMIT} + ${ba}.extra_organizations
          when 'pro' then ${PRO_ORG_LIMIT} + ${ba}.extra_organizations
          else ${STARTER_ORG_LIMIT}
        end
      )
    )
  )`;
};

/**
 * Checks inside the current database connection/transaction whether
 * `organizationId` is in hosted billing read-only mode, covering both
 * account-wide `billing_accounts.status = 'read_only'` and hosted excess
 * Organizations whose rank meets or exceeds `organizationLimitFor(...)`.
 */
export const isOrganizationBillingReadOnlyInTx = (
  db: EffectPgDatabase,
  organizationId: OrganizationId
) =>
  Effect.gen(function* checkOrgBillingReadOnlyInTx() {
    const [row] = yield* db
      .select({
        extraOrganizations: billingAccounts.extraOrganizations,
        plan: billingAccounts.plan,
        rankIndex: sql<number>`case when ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
          select count(*)::int
          from organizations as sibling
          where sibling.billing_account_id = ${organizations.billingAccountId}
            and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
        ) end`,
        status: billingAccounts.status,
      })
      .from(organizations)
      .innerJoin(
        billingAccounts,
        eq(billingAccounts.id, organizations.billingAccountId)
      )
      .where(eq(organizations.id, organizationId))
      .limit(1)
      .pipe(Effect.orDie);

    if (row === undefined) {
      return false;
    }

    if (row.status === "read_only") {
      return true;
    }

    const status = yield* decodeBillingStatus(row.status).pipe(Effect.orDie);

    if (status === "trialing" || status === "beta") {
      return false;
    }

    const plan = yield* decodeBillingPlan(row.plan).pipe(Effect.orDie);

    const limit = organizationLimitFor(plan, row.extraOrganizations, status);

    return Number(row.rankIndex) >= limit;
  });
