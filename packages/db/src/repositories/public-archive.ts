import { PublicArchive } from "@repo/core";
import type {
  PublicArchiveIndexData,
  PublicArchiveIssueData,
  PublicArchiveOrganization,
} from "@repo/core";
import {
  CampaignIdSchema,
  OrganizationIdSchema,
  resolveRecipientLocale,
} from "@repo/domain";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";

import { Database } from "../database.ts";
import { campaigns, lists, organizations } from "../schema.ts";

const decodeOrganizationId = Schema.decodeUnknownSync(OrganizationIdSchema);
const decodeCampaignId = Schema.decodeUnknownSync(CampaignIdSchema);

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
              description: organizations.publicArchiveDescription,
              id: organizations.id,
              name: organizations.name,
              recipientLocale: organizations.recipientLocale,
              slug: organizations.publicArchiveSlug,
              title: organizations.publicArchiveTitle,
            })
            .from(organizations)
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
              orgRecipientLocale: organizations.recipientLocale,
              orgSlug: organizations.publicArchiveSlug,
              orgTitle: organizations.publicArchiveTitle,
            })
            .from(organizations)
            .innerJoin(
              campaigns,
              eq(campaigns.organizationId, organizations.id)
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
