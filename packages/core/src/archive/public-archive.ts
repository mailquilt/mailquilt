import type { CampaignId, OrganizationId, RecipientLocale } from "@repo/domain";
import { Context, Effect } from "effect";
import type { DateTime, Option } from "effect";

const PUBLIC_ARCHIVE_MAX_ITEMS = 50;

/** Organization metadata exposed on public web archive pages and RSS feeds. */
export interface PublicArchiveOrganization {
  readonly description: string | null;
  readonly id: OrganizationId;
  readonly name: string;
  readonly publicPagesDomain?: string | null | undefined;
  readonly recipientLocale: RecipientLocale;
  readonly signupFormSlug: string | null;
  readonly slug: string;
  readonly title: string | null;
}

interface PublicArchiveIssue {
  readonly html: string;
  readonly id: CampaignId;
  readonly preheader: string | null;
  readonly sentAt: DateTime.Utc;
  readonly slug: string;
  readonly subject: string;
}

/** Public archive index payload (Organization info + up to 50 latest published issues). */
export interface PublicArchiveIndexData {
  readonly issues: readonly PublicArchiveIssue[];
  readonly organization: PublicArchiveOrganization;
}

/** Single public archive issue payload. */
export interface PublicArchiveIssueData {
  readonly issue: PublicArchiveIssue;
  readonly organization: PublicArchiveOrganization;
}

/**
 * Port: Unauthenticated lookups for opt-in Organization public web archives
 * and RSS feeds. Never returns drafts, paused/cancelled/unpublished Campaigns,
 * disabled archives, or suspended Organizations.
 */
export class PublicArchive extends Context.Service<
  PublicArchive,
  {
    /** Loads an enabled, non-suspended Organization's archive and up to `limit` latest sent published issues. */
    readonly findOrganizationIndex: (
      orgSlug: string,
      limit: number
    ) => Effect.Effect<Option.Option<PublicArchiveIndexData>>;
    /** Loads one sent, archive-published Campaign belonging to an enabled, non-suspended Organization. */
    readonly findIssueBySlug: (
      orgSlug: string,
      issueSlug: string
    ) => Effect.Effect<Option.Option<PublicArchiveIssueData>>;
  }
>()("@repo/core/PublicArchive") {}

/** Loads an Organization's public web archive index and up to 50 latest published issues. */
export const getPublicArchiveIndex = (orgSlug: string) =>
  Effect.gen(function* loadPublicArchiveIndex() {
    const archive = yield* PublicArchive;

    return yield* archive.findOrganizationIndex(
      orgSlug,
      PUBLIC_ARCHIVE_MAX_ITEMS
    );
  });

/** Loads a single published issue from an Organization's public web archive. */
export const getPublicArchiveIssue = (orgSlug: string, issueSlug: string) =>
  Effect.gen(function* loadPublicArchiveIssue() {
    const archive = yield* PublicArchive;

    return yield* archive.findIssueBySlug(orgSlug, issueSlug);
  });
