import { DeploymentMode, PublicArchive } from "@repo/core";
import type {
  PublicArchiveIndexData,
  PublicArchiveIssueData,
  PublicArchiveOrganization,
} from "@repo/core";
import {
  BillingStatusSchema,
  CampaignIdSchema,
  OrganizationIdSchema,
  organizationLimitFor,
  PlanSchema,
  resolveRecipientLocale,
} from "@repo/domain";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";

import { Database } from "../database.ts";
import { billingAccounts, campaigns, lists, organizations } from "../schema.ts";

const decodeOrganizationId = Schema.decodeUnknownSync(OrganizationIdSchema);
const decodeCampaignId = Schema.decodeUnknownSync(CampaignIdSchema);
const decodeBillingStatus = Schema.decodeUnknownEffect(BillingStatusSchema);
const decodeBillingPlan = Schema.decodeUnknownEffect(PlanSchema);

const isBillingRowReadOnly = (row: {
  readonly billingExtraOrganizations: number | null;
  readonly billingId: string | null;
  readonly billingPlan: string | null;
  readonly billingStatus: string | null;
  readonly rankIndex: number;
}) =>
  Effect.gen(function* evaluateArchiveBillingReadOnly() {
    if (row.billingId === null || row.billingStatus === null) {
      return false;
    }

    if (row.billingStatus === "read_only") {
      return true;
    }

    const status = yield* decodeBillingStatus(row.billingStatus).pipe(
      Effect.orDie
    );

    if (status === "trialing" || status === "beta") {
      return false;
    }

    if (row.billingPlan === null) {
      return false;
    }

    const plan = yield* decodeBillingPlan(row.billingPlan).pipe(Effect.orDie);

    const limit = organizationLimitFor(
      plan,
      row.billingExtraOrganizations ?? 0,
      status
    );

    return Number(row.rankIndex) >= limit;
  });

/**
 * Postgres implementation of `PublicArchive`. Returns `Option.none()` for any
 * missing, disabled, or suspended Organization, or any non-sent or unpublished
 * Campaign, preventing existence leaks across tenants.
 */
export const PublicArchiveLive = Layer.effect(
  PublicArchive,
  Effect.gen(function* publicArchiveRepository() {
    const db = yield* Database;

    const findSignupSlugForOrganization = (organizationId: string) =>
      db
        .select({ slug: lists.signupFormSlug })
        .from(lists)
        .where(
          and(
            eq(lists.organizationId, organizationId),
            eq(lists.signupFormEnabled, true),
            isNotNull(lists.signupFormSlug)
          )
        )
        .orderBy(asc(lists.createdAt), asc(lists.id))
        .limit(1)
        .pipe(
          Effect.map(([row]) => row?.slug ?? null),
          Effect.orDie
        );

    return {
      findOrganizationIndex: (orgSlug, limit) =>
        Effect.gen(function* loadArchiveIndex() {
          const normalizedSlug = orgSlug.trim().toLowerCase();

          if (normalizedSlug.length === 0) {
            return Option.none<PublicArchiveIndexData>();
          }

          const [orgRow] = yield* db
            .select({
              billingExtraOrganizations: billingAccounts.extraOrganizations,
              billingId: billingAccounts.id,
              billingPlan: billingAccounts.plan,
              billingStatus: billingAccounts.status,
              description: organizations.publicArchiveDescription,
              id: organizations.id,
              name: organizations.name,
              publicPagesDomain: organizations.publicPagesDomain,
              publicPagesDomainVerifiedAt:
                organizations.publicPagesDomainVerifiedAt,
              rankIndex: sql<number>`case when ${billingAccounts.id} is null or ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
                select count(*)::int
                from organizations as sibling
                where sibling.billing_account_id = ${organizations.billingAccountId}
                  and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
              ) end`,
              recipientLocale: organizations.recipientLocale,
              slug: organizations.publicArchiveSlug,
              title: organizations.publicArchiveTitle,
            })
            .from(organizations)
            .leftJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(
              and(
                sql`lower(${organizations.publicArchiveSlug}) = ${normalizedSlug}`,
                eq(organizations.publicArchiveEnabled, true),
                isNull(organizations.suspendedAt)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (orgRow === undefined || orgRow.slug === null) {
            return Option.none<PublicArchiveIndexData>();
          }

          const deployment = yield* Effect.serviceOption(DeploymentMode);
          const hosted = Option.isSome(deployment) && deployment.value.hosted;

          if (hosted && (yield* isBillingRowReadOnly(orgRow))) {
            return Option.none<PublicArchiveIndexData>();
          }

          const [signupFormSlug, issueRows] = yield* Effect.all([
            findSignupSlugForOrganization(orgRow.id),
            db
              .select({
                html: campaigns.html,
                id: campaigns.id,
                preheader: campaigns.preheader,
                sentAt: campaigns.sentAt,
                slug: campaigns.archiveSlug,
                subject: campaigns.subject,
                updatedAt: campaigns.updatedAt,
              })
              .from(campaigns)
              .where(
                and(
                  eq(campaigns.organizationId, orgRow.id),
                  eq(campaigns.status, "sent"),
                  eq(campaigns.publishedToArchive, true),
                  isNotNull(campaigns.archiveSlug)
                )
              )
              .orderBy(desc(campaigns.sentAt), desc(campaigns.id))
              .limit(Math.max(1, Math.min(50, limit)))
              .pipe(Effect.orDie),
          ]);

          const organization: PublicArchiveOrganization = {
            description: orgRow.description,
            id: decodeOrganizationId(orgRow.id),
            name: orgRow.name,
            publicPagesDomain:
              orgRow.publicPagesDomain !== null &&
              orgRow.publicPagesDomainVerifiedAt !== null
                ? orgRow.publicPagesDomain
                : null,
            recipientLocale: resolveRecipientLocale(orgRow.recipientLocale),
            signupFormSlug,
            slug: orgRow.slug,
            title: orgRow.title,
          };

          const issues = issueRows.flatMap((row) =>
            row.slug === null
              ? []
              : [
                  {
                    html: row.html,
                    id: decodeCampaignId(row.id),
                    preheader: row.preheader,
                    sentAt: DateTime.fromDateUnsafe(
                      row.sentAt ?? row.updatedAt
                    ),
                    slug: row.slug,
                    subject: row.subject,
                  },
                ]
          );

          return Option.some<PublicArchiveIndexData>({
            issues,
            organization,
          });
        }),

      findIssueBySlug: (orgSlug, issueSlug) =>
        Effect.gen(function* loadArchiveIssue() {
          const normalizedOrgSlug = orgSlug.trim().toLowerCase();
          const normalizedIssueSlug = issueSlug.trim().toLowerCase();

          if (
            normalizedOrgSlug.length === 0 ||
            normalizedIssueSlug.length === 0
          ) {
            return Option.none<PublicArchiveIssueData>();
          }

          const [row] = yield* db
            .select({
              billingExtraOrganizations: billingAccounts.extraOrganizations,
              billingId: billingAccounts.id,
              billingPlan: billingAccounts.plan,
              billingStatus: billingAccounts.status,
              campaignHtml: campaigns.html,
              campaignId: campaigns.id,
              campaignPreheader: campaigns.preheader,
              campaignSentAt: campaigns.sentAt,
              campaignSlug: campaigns.archiveSlug,
              campaignSubject: campaigns.subject,
              campaignUpdatedAt: campaigns.updatedAt,
              orgDescription: organizations.publicArchiveDescription,
              orgId: organizations.id,
              orgName: organizations.name,
              orgPublicPagesDomain: organizations.publicPagesDomain,
              orgPublicPagesDomainVerifiedAt:
                organizations.publicPagesDomainVerifiedAt,
              orgRecipientLocale: organizations.recipientLocale,
              orgSlug: organizations.publicArchiveSlug,
              orgTitle: organizations.publicArchiveTitle,
              rankIndex: sql<number>`case when ${billingAccounts.id} is null or ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
                select count(*)::int
                from organizations as sibling
                where sibling.billing_account_id = ${organizations.billingAccountId}
                  and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
              ) end`,
            })
            .from(organizations)
            .innerJoin(
              campaigns,
              eq(campaigns.organizationId, organizations.id)
            )
            .leftJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(
              and(
                sql`lower(${organizations.publicArchiveSlug}) = ${normalizedOrgSlug}`,
                eq(organizations.publicArchiveEnabled, true),
                isNull(organizations.suspendedAt),
                sql`lower(${campaigns.archiveSlug}) = ${normalizedIssueSlug}`,
                eq(campaigns.status, "sent"),
                eq(campaigns.publishedToArchive, true)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (
            row === undefined ||
            row.orgSlug === null ||
            row.campaignSlug === null
          ) {
            return Option.none<PublicArchiveIssueData>();
          }

          const deployment = yield* Effect.serviceOption(DeploymentMode);
          const hosted = Option.isSome(deployment) && deployment.value.hosted;

          if (hosted && (yield* isBillingRowReadOnly(row))) {
            return Option.none<PublicArchiveIssueData>();
          }

          const signupFormSlug = yield* findSignupSlugForOrganization(
            row.orgId
          );

          return Option.some<PublicArchiveIssueData>({
            issue: {
              html: row.campaignHtml,
              id: decodeCampaignId(row.campaignId),
              preheader: row.campaignPreheader,
              sentAt: DateTime.fromDateUnsafe(
                row.campaignSentAt ?? row.campaignUpdatedAt
              ),
              slug: row.campaignSlug,
              subject: row.campaignSubject,
            },
            organization: {
              description: row.orgDescription,
              id: decodeOrganizationId(row.orgId),
              name: row.orgName,
              publicPagesDomain:
                row.orgPublicPagesDomain !== null &&
                row.orgPublicPagesDomainVerifiedAt !== null
                  ? row.orgPublicPagesDomain
                  : null,
              recipientLocale: resolveRecipientLocale(row.orgRecipientLocale),
              signupFormSlug,
              slug: row.orgSlug,
              title: row.orgTitle,
            },
          });
        }),
    };
  })
);
