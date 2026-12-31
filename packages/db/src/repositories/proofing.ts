import { createHash } from "node:crypto";

import { currentOrganizationId, DeploymentMode, Proofing } from "@repo/core";
import type {
  ProofingDraftSnapshotInput,
  PublicLiveReportLookupResult,
  PublicProofingLookupResult,
  PublicProofingWriteResult,
  StoredProofingState,
  StoredProofingVersion,
  StoredPublicShareLink,
  VerifiedCampaignLiveReportToken,
  VerifiedClientProofingToken,
} from "@repo/core";
import type {
  Campaign,
  CampaignStatus,
  OrganizationId,
  ProofingAnchorTargetType,
  ProofingAuthorKind,
  ProofingInvalidationReason,
  ProofingTargetKind,
  ProofingVersionId,
  PublicShareLinkId,
  ShareLinkKind,
  Template,
  UserId,
} from "@repo/domain";
import {
  BillingStatusSchema,
  CampaignIdSchema,
  extractProofingBlockAnchors,
  newProofingApprovalId,
  newProofingCommentId,
  newProofingVersionId,
  newPublicShareLinkId,
  OrganizationIdSchema,
  organizationLimitFor,
  PlanSchema,
  ProofingApprovalIdSchema,
  ProofingApprovalSummary,
  ProofingBlockAnchorsSchema,
  ProofingCommentIdSchema,
  ProofingCommentItem,
  ProofingCommentNotFound,
  ProofingInvalidationReasonSchema,
  ProofingNotAvailable,
  ProofingTargetKindSchema,
  proofingVerificationIdOf,
  ProofingVersionIdSchema,
  ProofingVersionSummary,
  PublicShareLinkIdSchema,
  PublicShareLinkNotFound,
  resolveRecipientLocale,
  ShareLinkKindSchema,
  TemplateDocument,
  TemplateLocaleVariant,
  TemplateVariables,
  UserIdSchema,
} from "@repo/domain";
import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  makeJsonbCodec,
  makeKnownLocaleJsonbArrayCodec,
} from "../helpers/jsonb-codec.ts";
import {
  billingAccounts,
  campaigns,
  organizations,
  proofingApprovals,
  proofingComments,
  proofingVersions,
  publicShareLinks,
  templates,
  users,
} from "../schema.ts";
import { makeCampaignLookups } from "./campaigns/shared.ts";

const anchorsCodec = makeJsonbCodec(ProofingBlockAnchorsSchema);

const templateLocaleVariantsCodec = makeKnownLocaleJsonbArrayCodec(
  TemplateLocaleVariant
);

const decodeShareLinkId = Schema.decodeUnknownSync(PublicShareLinkIdSchema);
const decodeCampaignId = Schema.decodeUnknownSync(CampaignIdSchema);
const decodeOrgId = Schema.decodeUnknownSync(OrganizationIdSchema);
const decodeVersionId = Schema.decodeUnknownSync(ProofingVersionIdSchema);
const decodeCommentId = Schema.decodeUnknownSync(ProofingCommentIdSchema);
const decodeApprovalId = Schema.decodeUnknownSync(ProofingApprovalIdSchema);
const decodeUserId = Schema.decodeUnknownSync(UserIdSchema);
const decodeShareKind = Schema.decodeUnknownSync(ShareLinkKindSchema);
const decodeTargetKind = Schema.decodeUnknownSync(ProofingTargetKindSchema);
const decodeBillingStatus = Schema.decodeUnknownEffect(BillingStatusSchema);
const decodeBillingPlan = Schema.decodeUnknownEffect(PlanSchema);
const decodeRequiredVariables = Schema.decodeUnknownEffect(TemplateVariables);
const decodeTemplateDocument = Schema.decodeUnknownEffect(TemplateDocument);
const EMPTY_REQUIRED_VARIABLES: Template["requiredVariables"] = [];

const decodeInvalidationReason = Schema.decodeUnknownSync(
  ProofingInvalidationReasonSchema
);

const computeProofingContentSha256 = (input: {
  readonly abTest?: unknown;
  readonly defaultLocale?: string | null;
  readonly document?: unknown;
  readonly from?: unknown;
  readonly html: string;
  readonly localeVariants?: unknown;
  readonly markdown?: string | null;
  readonly mjml?: string | null;
  readonly name?: string | null;
  readonly preheader?: string | null;
  readonly replyTo?: string | null;
  readonly requiredVariables?: unknown;
  readonly subject: string;
  readonly text?: string | null;
  readonly utmConfig?: unknown;
}) =>
  createHash("sha256")
    .update(
      JSON.stringify({
        abTest: input.abTest ?? null,
        defaultLocale: input.defaultLocale ?? null,
        document: input.document ?? null,
        from: input.from ?? null,
        html: input.html,
        localeVariants: input.localeVariants ?? null,
        markdown: input.markdown ?? null,
        mjml: input.mjml ?? null,
        name: input.name ?? null,
        preheader: input.preheader ?? null,
        replyTo: input.replyTo ?? null,
        requiredVariables: input.requiredVariables ?? null,
        subject: input.subject,
        text: input.text ?? null,
        utmConfig: input.utmConfig ?? null,
      }),
      "utf-8"
    )
    .digest("hex");

/** Builds the deterministic proofing snapshot payload from a live Campaign. */
export const computeCampaignProofingSnapshot = (
  campaign: Pick<
    Campaign,
    | "abTest"
    | "defaultLocale"
    | "document"
    | "from"
    | "html"
    | "localeVariants"
    | "markdown"
    | "preheader"
    | "replyTo"
    | "subject"
    | "utmConfig"
  >
) =>
  ({
    blockAnchors: extractProofingBlockAnchors(campaign.document),
    contentSha256: computeProofingContentSha256({
      abTest: campaign.abTest,
      defaultLocale: campaign.defaultLocale,
      document: campaign.document,
      from: campaign.from,
      html: campaign.html,
      localeVariants: campaign.localeVariants,
      markdown: campaign.markdown,
      preheader: campaign.preheader,
      replyTo: campaign.replyTo,
      subject: campaign.subject,
      utmConfig: campaign.utmConfig,
    }),
    html: campaign.html,
    preheader: campaign.preheader,
    subject: campaign.subject,
  }) satisfies ProofingDraftSnapshotInput;

const normalizeRequiredVariables = (variables: Template["requiredVariables"]) =>
  [...variables]
    .map((variable) => ({
      description: variable.description,
      key: variable.key,
      required: variable.required,
      type: variable.type,
    }))
    .toSorted((a, b) => a.key.localeCompare(b.key));

/** Builds the deterministic proofing snapshot payload from a live Template. */
export const computeTemplateProofingSnapshot = (
  template: Pick<
    Template,
    | "defaultLocale"
    | "document"
    | "html"
    | "localeVariants"
    | "markdown"
    | "mjml"
    | "name"
    | "requiredVariables"
    | "subject"
    | "text"
  >
) =>
  ({
    blockAnchors: extractProofingBlockAnchors(template.document),
    contentSha256: computeProofingContentSha256({
      defaultLocale: template.defaultLocale,
      document: template.document,
      html: template.html,
      localeVariants: template.localeVariants,
      markdown: template.markdown,
      mjml: template.mjml,
      name: template.name,
      preheader: null,
      requiredVariables: normalizeRequiredVariables(template.requiredVariables),
      subject: template.subject ?? template.name,
      text: template.text,
    }),
    html: template.html,
    preheader: null,
    subject: template.subject ?? template.name,
  }) satisfies ProofingDraftSnapshotInput;

const isBillingRowReadOnly = (row: {
  readonly billingExtraOrganizations: number | null;
  readonly billingId: string | null;
  readonly billingPlan: string | null;
  readonly billingStatus: string | null;
  readonly rankIndex: number;
}) =>
  Effect.gen(function* evaluateBillingRowReadOnly() {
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

const normalizeTargetType = (value: string) => {
  if (value === "row") {
    return "row" as const;
  }

  if (value === "block") {
    return "block" as const;
  }

  return "email" as const;
};

const toStoredShareLink = (row: typeof publicShareLinks.$inferSelect) =>
  ({
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    expiresAt:
      row.expiresAt === null ? null : DateTime.fromDateUnsafe(row.expiresAt),
    id: decodeShareLinkId(row.id),
    kind: decodeShareKind(row.kind),
    organizationId: decodeOrgId(row.organizationId),
    targetId: row.targetId,
    targetKind: decodeTargetKind(row.targetKind),
    tokenGeneration: row.tokenGeneration,
  }) satisfies StoredPublicShareLink;

const decodeAnchorsOrEmpty = (
  raw: (typeof proofingVersions.$inferSelect)["blockAnchorsJson"]
) => anchorsCodec.decode(raw).pipe(Effect.orElseSucceed(() => []));

const lookupUserDisplayName = (db: EffectPgDatabase, userId: UserId | null) =>
  Effect.gen(function* findUserName() {
    if (userId === null) {
      return null;
    }

    const [row] = yield* db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .pipe(Effect.orDie);

    if (row === undefined) {
      return null;
    }

    const trimmed = row.name.trim();

    return trimmed === "" ? row.email : trimmed;
  });

const buildApprovalSummary = (
  row: typeof proofingApprovals.$inferSelect,
  versionNumberById: ReadonlyMap<string, number>
) =>
  new ProofingApprovalSummary({
    approvedAt: DateTime.fromDateUnsafe(row.approvedAt),
    approverEmail: row.approverEmail,
    approverName: row.approverName,
    contentSha256: row.contentSha256,
    id: decodeApprovalId(row.id),
    invalidatedAt:
      row.invalidatedAt === null
        ? null
        : DateTime.fromDateUnsafe(row.invalidatedAt),
    invalidatedReason:
      row.invalidatedReason === null
        ? null
        : decodeInvalidationReason(row.invalidatedReason),
    note: row.note,
    verificationId: proofingVerificationIdOf(row.contentSha256),
    versionId: decodeVersionId(row.versionId),
    versionNumber: versionNumberById.get(row.versionId) ?? 1,
  });

const buildCommentItem = (
  row: typeof proofingComments.$inferSelect,
  versionNumberById: ReadonlyMap<string, number>
) => {
  let targetType: ProofingAnchorTargetType = "email";

  if (row.targetType === "row") {
    targetType = "row";
  } else if (row.targetType === "block") {
    targetType = "block";
  }

  const authorKind: ProofingAuthorKind =
    row.authorKind === "client" ? "client" : "team";

  return new ProofingCommentItem({
    authorEmail: row.authorEmail,
    authorKind,
    authorName: row.authorName,
    authorUserId:
      row.authorUserId === null ? null : decodeUserId(row.authorUserId),
    blockId: row.blockId,
    blockLabel: row.blockLabel,
    body: row.body,
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    id: decodeCommentId(row.id),
    parentCommentId:
      row.parentCommentId === null
        ? null
        : decodeCommentId(row.parentCommentId),
    resolvedAt:
      row.resolvedAt === null ? null : DateTime.fromDateUnsafe(row.resolvedAt),
    resolvedByName: row.resolvedByName,
    resolvedByUserId:
      row.resolvedByUserId === null ? null : decodeUserId(row.resolvedByUserId),
    targetType,
    versionId: decodeVersionId(row.versionId),
    versionNumber: versionNumberById.get(row.versionId) ?? 1,
  });
};

const loadTargetProofingCollections = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  targetKind: ProofingTargetKind,
  targetId: string
) =>
  Effect.gen(function* loadCollections() {
    const versionRows = yield* db
      .select()
      .from(proofingVersions)
      .where(
        and(
          eq(proofingVersions.organizationId, organizationId),
          eq(proofingVersions.targetKind, targetKind),
          eq(proofingVersions.targetId, targetId)
        )
      )
      .orderBy(desc(proofingVersions.versionNumber))
      .pipe(Effect.orDie);

    const versionNumberById = new Map<string, number>();

    for (const row of versionRows) {
      versionNumberById.set(row.id, row.versionNumber);
    }

    const approvalRows = yield* db
      .select()
      .from(proofingApprovals)
      .where(
        and(
          eq(proofingApprovals.organizationId, organizationId),
          eq(proofingApprovals.targetKind, targetKind),
          eq(proofingApprovals.targetId, targetId)
        )
      )
      .orderBy(desc(proofingApprovals.approvedAt))
      .pipe(Effect.orDie);

    const approvals = approvalRows.map((row) =>
      buildApprovalSummary(row, versionNumberById)
    );

    const approvalByVersionId = new Map<string, ProofingApprovalSummary>();

    for (const approval of approvals) {
      if (!approvalByVersionId.has(approval.versionId)) {
        approvalByVersionId.set(approval.versionId, approval);
      }
    }

    const versions: StoredProofingVersion[] = [];

    for (const row of versionRows) {
      const anchors = yield* decodeAnchorsOrEmpty(row.blockAnchorsJson);
      const versionId = decodeVersionId(row.id);

      versions.push({
        approval: approvalByVersionId.get(versionId) ?? null,
        blockAnchors: anchors,
        contentSha256: row.contentSha256,
        createdAt: DateTime.fromDateUnsafe(row.createdAt),
        createdByName: row.createdByName,
        html: row.html,
        id: versionId,
        preheader: row.preheader,
        subject: row.subject,
        verificationId: proofingVerificationIdOf(row.contentSha256),
        versionNumber: row.versionNumber,
      });
    }

    const commentRows = yield* db
      .select()
      .from(proofingComments)
      .where(
        and(
          eq(proofingComments.organizationId, organizationId),
          eq(proofingComments.targetKind, targetKind),
          eq(proofingComments.targetId, targetId),
          isNull(proofingComments.deletedAt)
        )
      )
      .orderBy(asc(proofingComments.createdAt), asc(proofingComments.id))
      .pipe(Effect.orDie);

    const comments = commentRows.map((row) =>
      buildCommentItem(row, versionNumberById)
    );

    return { approvals, comments, versions };
  });

const invalidateMismatchedApprovalsInTx = (
  tx: EffectPgDatabase,
  input: {
    readonly contentSha256: string;
    readonly invalidatedByUserId: UserId | null;
    readonly organizationId: OrganizationId;
    readonly reason: ProofingInvalidationReason;
    readonly targetId: string;
    readonly targetKind: ProofingTargetKind;
  }
) =>
  Effect.gen(function* invalidateMismatchedApprovals() {
    const now = DateTime.toDateUtc(yield* DateTime.now);

    yield* tx
      .update(proofingApprovals)
      .set({
        invalidatedAt: now,
        invalidatedByUserId: input.invalidatedByUserId,
        invalidatedReason: input.reason,
      })
      .where(
        and(
          eq(proofingApprovals.organizationId, input.organizationId),
          eq(proofingApprovals.targetKind, input.targetKind),
          eq(proofingApprovals.targetId, input.targetId),
          isNull(proofingApprovals.invalidatedAt),
          ne(proofingApprovals.contentSha256, input.contentSha256)
        )
      )
      .pipe(Effect.orDie);
  });

const ensureVersionInTx = (
  tx: EffectPgDatabase,
  organizationId: OrganizationId,
  targetKind: ProofingTargetKind,
  targetId: string,
  snapshot: ProofingDraftSnapshotInput,
  createdByUserId: UserId | null,
  invalidationReason: ProofingInvalidationReason = "edited"
) =>
  Effect.gen(function* ensureVersion() {
    yield* invalidateMismatchedApprovalsInTx(tx, {
      contentSha256: snapshot.contentSha256,
      invalidatedByUserId: createdByUserId,
      organizationId,
      reason: invalidationReason,
      targetId,
      targetKind,
    });

    const [latest] = yield* tx
      .select()
      .from(proofingVersions)
      .where(
        and(
          eq(proofingVersions.organizationId, organizationId),
          eq(proofingVersions.targetKind, targetKind),
          eq(proofingVersions.targetId, targetId)
        )
      )
      .orderBy(desc(proofingVersions.versionNumber))
      .limit(1)
      .pipe(Effect.orDie);

    if (
      latest !== undefined &&
      latest.contentSha256 === snapshot.contentSha256
    ) {
      const anchors = yield* decodeAnchorsOrEmpty(latest.blockAnchorsJson);

      return new ProofingVersionSummary({
        approval: null,
        blockAnchors: anchors,
        contentSha256: latest.contentSha256,
        createdAt: DateTime.fromDateUnsafe(latest.createdAt),
        createdByName: latest.createdByName,
        id: decodeVersionId(latest.id),
        preheader: latest.preheader,
        subject: latest.subject,
        verificationId: proofingVerificationIdOf(latest.contentSha256),
        versionNumber: latest.versionNumber,
      });
    }

    const id = yield* newProofingVersionId;
    const versionNumber = (latest?.versionNumber ?? 0) + 1;
    const createdByName = yield* lookupUserDisplayName(tx, createdByUserId);

    const [inserted] = yield* tx
      .insert(proofingVersions)
      .values({
        blockAnchorsJson: snapshot.blockAnchors,
        contentSha256: snapshot.contentSha256,
        createdByName,
        createdByUserId,
        html: snapshot.html,
        id,
        organizationId,
        preheader: snapshot.preheader,
        subject: snapshot.subject,
        targetId,
        targetKind,
        versionNumber,
      })
      .returning()
      .pipe(Effect.orDie);

    if (inserted === undefined) {
      return yield* Effect.die(new Error("Failed to insert proofing version"));
    }

    return new ProofingVersionSummary({
      approval: null,
      blockAnchors: snapshot.blockAnchors,
      contentSha256: inserted.contentSha256,
      createdAt: DateTime.fromDateUnsafe(inserted.createdAt),
      createdByName: inserted.createdByName,
      id: decodeVersionId(inserted.id),
      preheader: inserted.preheader,
      subject: inserted.subject,
      verificationId: proofingVerificationIdOf(inserted.contentSha256),
      versionNumber: inserted.versionNumber,
    });
  });

/**
 * Invalidates stale active client approvals and appends a new proofing version
 * inside the caller's draft-edit transaction while the parent row lock is held.
 */
export const syncDraftProofingInTx = (
  tx: EffectPgDatabase,
  input: {
    readonly editedByUserId: UserId | null;
    readonly organizationId: OrganizationId;
    readonly reason: ProofingInvalidationReason;
    readonly snapshot: ProofingDraftSnapshotInput;
    readonly targetId: string;
    readonly targetKind: ProofingTargetKind;
  }
) =>
  Effect.gen(function* syncProofingTx() {
    yield* invalidateMismatchedApprovalsInTx(tx, {
      contentSha256: input.snapshot.contentSha256,
      invalidatedByUserId: input.editedByUserId,
      organizationId: input.organizationId,
      reason: input.reason,
      targetId: input.targetId,
      targetKind: input.targetKind,
    });

    const [latestVersion] = yield* tx
      .select({
        contentSha256: proofingVersions.contentSha256,
        id: proofingVersions.id,
      })
      .from(proofingVersions)
      .where(
        and(
          eq(proofingVersions.organizationId, input.organizationId),
          eq(proofingVersions.targetKind, input.targetKind),
          eq(proofingVersions.targetId, input.targetId)
        )
      )
      .orderBy(desc(proofingVersions.versionNumber))
      .limit(1)
      .pipe(Effect.orDie);

    const [activeLink] = yield* tx
      .select({ id: publicShareLinks.id })
      .from(publicShareLinks)
      .where(
        and(
          eq(publicShareLinks.organizationId, input.organizationId),
          eq(publicShareLinks.kind, "proofing"),
          eq(publicShareLinks.targetKind, input.targetKind),
          eq(publicShareLinks.targetId, input.targetId),
          isNull(publicShareLinks.revokedAt)
        )
      )
      .limit(1)
      .pipe(Effect.orDie);

    if (latestVersion === undefined && activeLink === undefined) {
      return;
    }

    if (
      latestVersion !== undefined &&
      latestVersion.contentSha256 === input.snapshot.contentSha256
    ) {
      return;
    }

    yield* ensureVersionInTx(
      tx,
      input.organizationId,
      input.targetKind,
      input.targetId,
      input.snapshot,
      input.editedByUserId,
      input.reason
    );
  });

const verifyShareLinkRowForPublic = (
  db: EffectPgDatabase,
  input: {
    readonly kind: ShareLinkKind;
    readonly organizationId: OrganizationId;
    readonly shareLinkId: PublicShareLinkId;
    readonly targetId: string;
    readonly targetKind: ProofingTargetKind;
    readonly tokenGeneration: number;
  }
) =>
  Effect.gen(function* verifyLinkRow() {
    const [row] = yield* db
      .select({
        billingExtraOrganizations: billingAccounts.extraOrganizations,
        billingId: billingAccounts.id,
        billingPlan: billingAccounts.plan,
        billingStatus: billingAccounts.status,
        expiresAt: publicShareLinks.expiresAt,
        id: publicShareLinks.id,
        kind: publicShareLinks.kind,
        organizationName: organizations.name,
        organizationSuspendedAt: organizations.suspendedAt,
        rankIndex: sql<number>`case when ${billingAccounts.id} is null or ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
          select count(*)::int
          from organizations as sibling
          where sibling.billing_account_id = ${organizations.billingAccountId}
            and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
        ) end`,
        revokedAt: publicShareLinks.revokedAt,
        targetId: publicShareLinks.targetId,
        targetKind: publicShareLinks.targetKind,
        tokenGeneration: publicShareLinks.tokenGeneration,
      })
      .from(publicShareLinks)
      .innerJoin(
        organizations,
        eq(organizations.id, publicShareLinks.organizationId)
      )
      .leftJoin(
        billingAccounts,
        eq(billingAccounts.id, organizations.billingAccountId)
      )
      .where(
        and(
          eq(publicShareLinks.organizationId, input.organizationId),
          eq(publicShareLinks.id, input.shareLinkId)
        )
      )
      .limit(1)
      .pipe(Effect.orDie);

    if (
      row === undefined ||
      row.kind !== input.kind ||
      row.targetKind !== input.targetKind ||
      row.targetId !== input.targetId ||
      row.tokenGeneration !== input.tokenGeneration ||
      row.organizationSuspendedAt !== null
    ) {
      return { status: "not_found" as const };
    }

    const deployment = yield* Effect.serviceOption(DeploymentMode);
    const hosted = Option.isSome(deployment) && deployment.value.hosted;

    if (hosted && (yield* isBillingRowReadOnly(row))) {
      return { status: "gone" as const };
    }

    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);

    if (
      row.revokedAt !== null ||
      (row.expiresAt !== null && row.expiresAt.getTime() <= nowMs)
    ) {
      return { status: "gone" as const };
    }

    return {
      organizationName: row.organizationName,
      status: "ok" as const,
    };
  });

const formatFromLine = (fromName: string | null, fromEmail: string | null) => {
  if (fromEmail === null || fromEmail.trim() === "") {
    return null;
  }

  if (fromName === null || fromName.trim() === "") {
    return fromEmail;
  }

  return `${fromName.trim()} <${fromEmail.trim()}>`;
};

const isCampaignStatus = (value: string): value is CampaignStatus =>
  value === "draft" ||
  value === "scheduled" ||
  value === "preparing" ||
  value === "sending" ||
  value === "paused" ||
  value === "sent" ||
  value === "cancelled";

type LockedProofingTarget =
  | { readonly found: false }
  | {
      readonly campaignStatus: CampaignStatus | null;
      readonly found: true;
      readonly snapshot: ProofingDraftSnapshotInput;
    };

// WARNING: always acquire the parent `campaigns`/`templates` FOR UPDATE lock first in per-target proofing writes to serialize edits, version inserts, share-link upserts, and client approvals while matching `updateCampaign`/`updateTemplate`/`delete` lock order (preventing AB-BA deadlocks and 23505 races).
const lockProofingTargetForUpdate = (
  tx: EffectPgDatabase,
  organizationId: OrganizationId,
  targetKind: ProofingTargetKind,
  targetId: string
) =>
  Effect.gen(function* lockTarget() {
    if (targetKind === "campaign") {
      const [row] = yield* tx
        .select({ id: campaigns.id, status: campaigns.status })
        .from(campaigns)
        .where(
          and(
            eq(campaigns.organizationId, organizationId),
            eq(campaigns.id, targetId)
          )
        )
        .for("update")
        .limit(1)
        .pipe(Effect.orDie);

      if (row === undefined) {
        return { found: false } satisfies LockedProofingTarget;
      }

      const liveCampaign = yield* makeCampaignLookups(tx)
        .one(organizationId, decodeCampaignId(targetId))
        .pipe(Effect.option);

      if (Option.isNone(liveCampaign)) {
        return { found: false } satisfies LockedProofingTarget;
      }

      return {
        campaignStatus: isCampaignStatus(row.status) ? row.status : null,
        found: true,
        snapshot: computeCampaignProofingSnapshot(liveCampaign.value),
      } satisfies LockedProofingTarget;
    }

    const [row] = yield* tx
      .select({
        defaultLocale: templates.defaultLocale,
        document: templates.document,
        html: templates.html,
        id: templates.id,
        localeVariantsJson: templates.localeVariantsJson,
        markdown: templates.markdown,
        mjml: templates.mjml,
        name: templates.name,
        requiredVariables: templates.requiredVariables,
        subject: templates.subject,
        text: templates.text,
      })
      .from(templates)
      .where(
        and(
          eq(templates.organizationId, organizationId),
          eq(templates.id, targetId)
        )
      )
      .for("update")
      .limit(1)
      .pipe(Effect.orDie);

    if (row === undefined) {
      return { found: false } satisfies LockedProofingTarget;
    }

    const requiredVariables = yield* decodeRequiredVariables(
      row.requiredVariables
    ).pipe(Effect.orElseSucceed(() => EMPTY_REQUIRED_VARIABLES));

    const document =
      row.document === null
        ? null
        : yield* decodeTemplateDocument(row.document).pipe(
            Effect.orElseSucceed(() => null)
          );

    const localeVariants =
      row.localeVariantsJson === null || row.localeVariantsJson === undefined
        ? []
        : templateLocaleVariantsCodec.decodeSync(row.localeVariantsJson);

    return {
      campaignStatus: null,
      found: true,
      snapshot: computeTemplateProofingSnapshot({
        defaultLocale: resolveRecipientLocale(row.defaultLocale),
        document,
        html: row.html,
        localeVariants,
        markdown: row.markdown,
        mjml: row.mjml,
        name: row.name,
        requiredVariables,
        subject: row.subject,
        text: row.text,
      }),
    } satisfies LockedProofingTarget;
  });

/** Postgres implementation of the `Proofing` port (ADR 0048). */
export const ProofingLive = Layer.effect(
  Proofing,
  Effect.gen(function* makeProofingRepo() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    return {
      createPublicClientComment: (input) =>
        db
          .transaction((tx) =>
            Effect.gen(function* insertClientComment() {
              const lockedTarget = yield* lockProofingTargetForUpdate(
                tx,
                input.token.organizationId,
                input.token.targetKind,
                input.token.targetId
              );

              if (!lockedTarget.found) {
                return {
                  status: "not_found",
                } satisfies PublicProofingWriteResult;
              }

              const check = yield* verifyShareLinkRowForPublic(tx, {
                kind: "proofing",
                organizationId: input.token.organizationId,
                shareLinkId: input.token.shareLinkId,
                targetId: input.token.targetId,
                targetKind: input.token.targetKind,
                tokenGeneration: input.token.tokenGeneration,
              });

              if (check.status !== "ok") {
                return {
                  status: check.status,
                } satisfies PublicProofingWriteResult;
              }

              if (
                input.token.targetKind === "campaign" &&
                lockedTarget.campaignStatus !== "draft"
              ) {
                return {
                  status: "gone",
                } satisfies PublicProofingWriteResult;
              }

              let targetVersionId: ProofingVersionId | null = null;
              let effectiveTargetType = input.targetType;
              let effectiveBlockId = input.blockId;
              let effectiveBlockLabel = input.blockLabel;
              let effectiveParentId = input.parentCommentId;

              if (input.parentCommentId === null) {
                const [version] = yield* tx
                  .select({ id: proofingVersions.id })
                  .from(proofingVersions)
                  .where(
                    input.versionNumber === null
                      ? and(
                          eq(
                            proofingVersions.organizationId,
                            input.token.organizationId
                          ),
                          eq(
                            proofingVersions.targetKind,
                            input.token.targetKind
                          ),
                          eq(proofingVersions.targetId, input.token.targetId)
                        )
                      : and(
                          eq(
                            proofingVersions.organizationId,
                            input.token.organizationId
                          ),
                          eq(
                            proofingVersions.targetKind,
                            input.token.targetKind
                          ),
                          eq(proofingVersions.targetId, input.token.targetId),
                          eq(
                            proofingVersions.versionNumber,
                            input.versionNumber
                          )
                        )
                  )
                  .orderBy(desc(proofingVersions.versionNumber))
                  .limit(1)
                  .pipe(Effect.orDie);

                if (version === undefined) {
                  return {
                    status: "not_found",
                  } satisfies PublicProofingWriteResult;
                }

                targetVersionId = decodeVersionId(version.id);
              } else {
                const [parent] = yield* tx
                  .select()
                  .from(proofingComments)
                  .where(
                    and(
                      eq(
                        proofingComments.organizationId,
                        input.token.organizationId
                      ),
                      eq(proofingComments.targetKind, input.token.targetKind),
                      eq(proofingComments.targetId, input.token.targetId),
                      eq(proofingComments.id, input.parentCommentId),
                      isNull(proofingComments.deletedAt)
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (parent === undefined) {
                  return {
                    status: "not_found",
                  } satisfies PublicProofingWriteResult;
                }

                effectiveParentId =
                  parent.parentCommentId === null
                    ? decodeCommentId(parent.id)
                    : decodeCommentId(parent.parentCommentId);

                targetVersionId = decodeVersionId(parent.versionId);
                effectiveTargetType = normalizeTargetType(parent.targetType);
                effectiveBlockId = parent.blockId;
                effectiveBlockLabel = parent.blockLabel;
              }

              const id = yield* newProofingCommentId;

              yield* tx
                .insert(proofingComments)
                .values({
                  authorEmail: input.authorEmail,
                  authorKind: "client",
                  authorName: input.authorName,
                  authorUserId: null,
                  blockId: effectiveBlockId,
                  blockLabel: effectiveBlockLabel,
                  body: input.body,
                  id,
                  organizationId: input.token.organizationId,
                  parentCommentId: effectiveParentId,
                  targetId: input.token.targetId,
                  targetKind: input.token.targetKind,
                  targetType: effectiveTargetType,
                  versionId: targetVersionId,
                })
                .pipe(Effect.orDie);

              return { status: "ok" } satisfies PublicProofingWriteResult;
            })
          )
          .pipe(
            Effect.provideService(SecureRandom.SecureRandom, random),
            Effect.catchTag("SqlError", Effect.die)
          ),

      createShareLink: (input) =>
        Effect.gen(function* createLink() {
          const organizationId = yield* currentOrganizationId;
          const now = yield* DateTime.now;
          const nowDate = DateTime.toDateUtc(now);

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* upsertLinkTx() {
                const lockedTarget = yield* lockProofingTargetForUpdate(
                  tx,
                  organizationId,
                  input.targetKind,
                  input.targetId
                );

                if (!lockedTarget.found) {
                  return yield* Effect.die(
                    new Error("Proofing target no longer exists")
                  );
                }

                if (
                  input.targetKind === "campaign" &&
                  input.kind === "proofing" &&
                  lockedTarget.campaignStatus !== "draft"
                ) {
                  return yield* new ProofingNotAvailable({
                    detail:
                      "Client proofing links can only be created for draft campaigns.",
                  });
                }

                if (
                  input.targetKind === "campaign" &&
                  input.kind === "live_report" &&
                  (lockedTarget.campaignStatus === "draft" ||
                    lockedTarget.campaignStatus === "scheduled")
                ) {
                  return yield* new ProofingNotAvailable({
                    detail:
                      "Live report links become available once a campaign starts sending.",
                  });
                }

                if (input.kind === "proofing") {
                  yield* ensureVersionInTx(
                    tx,
                    organizationId,
                    input.targetKind,
                    input.targetId,
                    lockedTarget.snapshot,
                    input.createdByUserId
                  );
                }

                const [existing] = yield* tx
                  .select()
                  .from(publicShareLinks)
                  .where(
                    and(
                      eq(publicShareLinks.organizationId, organizationId),
                      eq(publicShareLinks.kind, input.kind),
                      eq(publicShareLinks.targetKind, input.targetKind),
                      eq(publicShareLinks.targetId, input.targetId),
                      isNull(publicShareLinks.revokedAt)
                    )
                  )
                  .for("update")
                  .limit(1)
                  .pipe(Effect.orDie);

                if (existing !== undefined) {
                  const expired =
                    existing.expiresAt !== null &&
                    existing.expiresAt.getTime() <= nowDate.getTime();

                  if (!expired) {
                    return toStoredShareLink(existing);
                  }

                  yield* tx
                    .update(publicShareLinks)
                    .set({
                      revokedAt: nowDate,
                      revokedByUserId: input.createdByUserId,
                    })
                    .where(
                      and(
                        eq(publicShareLinks.organizationId, organizationId),
                        eq(publicShareLinks.id, existing.id)
                      )
                    )
                    .pipe(Effect.orDie);
                }

                const id = yield* newPublicShareLinkId;

                const [inserted] = yield* tx
                  .insert(publicShareLinks)
                  .values({
                    createdByUserId: input.createdByUserId,
                    expiresAt:
                      input.expiresAt === null
                        ? null
                        : DateTime.toDateUtc(input.expiresAt),
                    id,
                    kind: input.kind,
                    organizationId,
                    targetId: input.targetId,
                    targetKind: input.targetKind,
                    tokenGeneration: 1,
                  })
                  .returning()
                  .pipe(Effect.orDie);

                if (inserted === undefined) {
                  return yield* Effect.die(
                    new Error("Failed to insert public share link")
                  );
                }

                return toStoredShareLink(inserted);
              })
            )
            .pipe(
              Effect.provideService(SecureRandom.SecureRandom, random),
              Effect.catchTag("SqlError", Effect.die)
            );
        }),

      createTeamComment: (input) =>
        Effect.gen(function* insertTeamComment() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* insertTeamCommentTx() {
                const lockedTarget = yield* lockProofingTargetForUpdate(
                  tx,
                  organizationId,
                  input.targetKind,
                  input.targetId
                );

                if (!lockedTarget.found) {
                  return yield* Effect.die(
                    new Error("Proofing target no longer exists")
                  );
                }

                let effectiveVersionId: ProofingVersionId;
                let effectiveVersionNumber: number | null = null;
                let effectiveTargetType = input.targetType;
                let effectiveBlockId = input.blockId;
                let effectiveBlockLabel = input.blockLabel;
                let effectiveParentId = input.parentCommentId;

                if (input.parentCommentId === null) {
                  const ensured = yield* ensureVersionInTx(
                    tx,
                    organizationId,
                    input.targetKind,
                    input.targetId,
                    lockedTarget.snapshot,
                    input.authorUserId
                  );

                  effectiveVersionId = ensured.id;
                  effectiveVersionNumber = ensured.versionNumber;
                } else {
                  const [parent] = yield* tx
                    .select()
                    .from(proofingComments)
                    .where(
                      and(
                        eq(proofingComments.organizationId, organizationId),
                        eq(proofingComments.targetKind, input.targetKind),
                        eq(proofingComments.targetId, input.targetId),
                        eq(proofingComments.id, input.parentCommentId),
                        isNull(proofingComments.deletedAt)
                      )
                    )
                    .limit(1)
                    .pipe(Effect.orDie);

                  if (parent === undefined) {
                    return yield* new ProofingCommentNotFound();
                  }

                  effectiveParentId =
                    parent.parentCommentId === null
                      ? decodeCommentId(parent.id)
                      : decodeCommentId(parent.parentCommentId);

                  effectiveVersionId = decodeVersionId(parent.versionId);
                  effectiveTargetType = normalizeTargetType(parent.targetType);
                  effectiveBlockId = parent.blockId;
                  effectiveBlockLabel = parent.blockLabel;
                }

                if (effectiveVersionNumber === null) {
                  const [versionRow] = yield* tx
                    .select({ versionNumber: proofingVersions.versionNumber })
                    .from(proofingVersions)
                    .where(
                      and(
                        eq(proofingVersions.organizationId, organizationId),
                        eq(proofingVersions.id, effectiveVersionId)
                      )
                    )
                    .limit(1)
                    .pipe(Effect.orDie);

                  effectiveVersionNumber = versionRow?.versionNumber ?? 1;
                }

                const displayName =
                  (yield* lookupUserDisplayName(tx, input.authorUserId)) ??
                  input.authorEmail ??
                  "Team member";

                const id = yield* newProofingCommentId;

                const [inserted] = yield* tx
                  .insert(proofingComments)
                  .values({
                    authorEmail: input.authorEmail,
                    authorKind: "team",
                    authorName: displayName,
                    authorUserId: input.authorUserId,
                    blockId: effectiveBlockId,
                    blockLabel: effectiveBlockLabel,
                    body: input.body,
                    id,
                    organizationId,
                    parentCommentId: effectiveParentId,
                    targetId: input.targetId,
                    targetKind: input.targetKind,
                    targetType: effectiveTargetType,
                    versionId: effectiveVersionId,
                  })
                  .returning()
                  .pipe(Effect.orDie);

                if (inserted === undefined) {
                  return yield* Effect.die(
                    new Error("Failed to insert proofing comment")
                  );
                }

                const versionMap = new Map<string, number>([
                  [effectiveVersionId, effectiveVersionNumber],
                ]);

                return buildCommentItem(inserted, versionMap);
              })
            )
            .pipe(
              Effect.provideService(SecureRandom.SecureRandom, random),
              Effect.catchTag("SqlError", Effect.die)
            );
        }),

      deleteComment: (input) =>
        Effect.gen(function* softDeleteComment() {
          const organizationId = yield* currentOrganizationId;
          const now = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* deleteTx() {
                const [existing] = yield* tx
                  .select({
                    id: proofingComments.id,
                    parentCommentId: proofingComments.parentCommentId,
                  })
                  .from(proofingComments)
                  .where(
                    and(
                      eq(proofingComments.organizationId, organizationId),
                      eq(proofingComments.targetKind, input.targetKind),
                      eq(proofingComments.targetId, input.targetId),
                      eq(proofingComments.id, input.commentId),
                      isNull(proofingComments.deletedAt)
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ProofingCommentNotFound();
                }

                yield* tx
                  .update(proofingComments)
                  .set({ deletedAt: now })
                  .where(
                    and(
                      eq(proofingComments.organizationId, organizationId),
                      eq(proofingComments.id, existing.id)
                    )
                  )
                  .pipe(Effect.orDie);

                if (existing.parentCommentId === null) {
                  yield* tx
                    .update(proofingComments)
                    .set({ deletedAt: now })
                    .where(
                      and(
                        eq(proofingComments.organizationId, organizationId),
                        eq(proofingComments.parentCommentId, existing.id),
                        isNull(proofingComments.deletedAt)
                      )
                    )
                    .pipe(Effect.orDie);
                }
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      ensureVersionSnapshot: (input) =>
        Effect.gen(function* ensureSnapshot() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* ensureSnapshotTx() {
                const lockedTarget = yield* lockProofingTargetForUpdate(
                  tx,
                  organizationId,
                  input.targetKind,
                  input.targetId
                );

                if (!lockedTarget.found) {
                  return yield* Effect.die(
                    new Error("Proofing target no longer exists")
                  );
                }

                return yield* ensureVersionInTx(
                  tx,
                  organizationId,
                  input.targetKind,
                  input.targetId,
                  lockedTarget.snapshot,
                  input.createdByUserId
                );
              })
            )
            .pipe(
              Effect.provideService(SecureRandom.SecureRandom, random),
              Effect.catchTag("SqlError", Effect.die)
            );
        }),

      getState: (targetKind, targetId) =>
        Effect.gen(function* getProofingState() {
          const organizationId = yield* currentOrganizationId;
          const nowMs = DateTime.toEpochMillis(yield* DateTime.now);

          const activeLinks = yield* db
            .select()
            .from(publicShareLinks)
            .where(
              and(
                eq(publicShareLinks.organizationId, organizationId),
                eq(publicShareLinks.targetKind, targetKind),
                eq(publicShareLinks.targetId, targetId),
                isNull(publicShareLinks.revokedAt)
              )
            )
            .pipe(Effect.orDie);

          let proofingLink: StoredPublicShareLink | null = null;
          let liveReportLink: StoredPublicShareLink | null = null;

          for (const row of activeLinks) {
            if (row.expiresAt !== null && row.expiresAt.getTime() <= nowMs) {
              continue;
            }

            const stored = toStoredShareLink(row);

            if (stored.kind === "proofing") {
              proofingLink = stored;
            } else {
              liveReportLink = stored;
            }
          }

          const collections = yield* loadTargetProofingCollections(
            db,
            organizationId,
            targetKind,
            targetId
          );

          const versions = collections.versions.map(
            (version) =>
              new ProofingVersionSummary({
                approval: version.approval,
                blockAnchors: version.blockAnchors,
                contentSha256: version.contentSha256,
                createdAt: version.createdAt,
                createdByName: version.createdByName,
                id: version.id,
                preheader: version.preheader,
                subject: version.subject,
                verificationId: version.verificationId,
                versionNumber: version.versionNumber,
              })
          );

          return {
            approvals: collections.approvals,
            comments: collections.comments,
            liveReportLink,
            proofingLink,
            versions,
          } satisfies StoredProofingState;
        }),

      lookupPublicLiveReport: (token: VerifiedCampaignLiveReportToken) =>
        Effect.gen(function* lookupReport() {
          const check = yield* verifyShareLinkRowForPublic(db, {
            kind: "live_report",
            organizationId: token.organizationId,
            shareLinkId: token.shareLinkId,
            targetId: token.campaignId,
            targetKind: "campaign",
            tokenGeneration: token.tokenGeneration,
          });

          if (check.status !== "ok") {
            return {
              status: check.status,
            } satisfies PublicLiveReportLookupResult;
          }

          const [campaignRow] = yield* db
            .select({
              recipientsTotal: campaigns.recipientsTotal,
              sentAt: campaigns.sentAt,
              status: campaigns.status,
              subject: campaigns.subject,
              updatedAt: campaigns.updatedAt,
            })
            .from(campaigns)
            .where(
              and(
                eq(campaigns.organizationId, token.organizationId),
                eq(campaigns.id, token.campaignId)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (
            campaignRow === undefined ||
            !isCampaignStatus(campaignRow.status) ||
            campaignRow.status === "draft" ||
            campaignRow.status === "scheduled"
          ) {
            return {
              status: "not_found",
            } satisfies PublicLiveReportLookupResult;
          }

          return {
            campaignStatus: campaignRow.status,
            campaignSubject: campaignRow.subject,
            organizationId: token.organizationId,
            organizationName: check.organizationName,
            recipientsTotal: campaignRow.recipientsTotal,
            sentAt:
              campaignRow.sentAt === null
                ? null
                : DateTime.fromDateUnsafe(campaignRow.sentAt),
            status: "ok",
            updatedAt: DateTime.fromDateUnsafe(campaignRow.updatedAt),
          } satisfies PublicLiveReportLookupResult;
        }),

      lookupPublicProofing: (token: VerifiedClientProofingToken) =>
        Effect.gen(function* lookupProofing() {
          const check = yield* verifyShareLinkRowForPublic(db, {
            kind: "proofing",
            organizationId: token.organizationId,
            shareLinkId: token.shareLinkId,
            targetId: token.targetId,
            targetKind: token.targetKind,
            tokenGeneration: token.tokenGeneration,
          });

          if (check.status !== "ok") {
            return {
              status: check.status,
            } satisfies PublicProofingLookupResult;
          }

          let targetTitle: string | null = null;
          let fromLine: string | null = null;

          if (token.targetKind === "campaign") {
            const [row] = yield* db
              .select({
                fromEmail: campaigns.fromEmail,
                fromName: campaigns.fromName,
                status: campaigns.status,
                subject: campaigns.subject,
              })
              .from(campaigns)
              .where(
                and(
                  eq(campaigns.organizationId, token.organizationId),
                  eq(campaigns.id, token.targetId)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (row === undefined) {
              return {
                status: "not_found",
              } satisfies PublicProofingLookupResult;
            }

            if (row.status !== "draft") {
              return {
                status: "gone",
              } satisfies PublicProofingLookupResult;
            }

            targetTitle = row.subject;
            fromLine = formatFromLine(row.fromName, row.fromEmail);
          } else {
            const [row] = yield* db
              .select({
                name: templates.name,
                subject: templates.subject,
              })
              .from(templates)
              .where(
                and(
                  eq(templates.organizationId, token.organizationId),
                  eq(templates.id, token.targetId)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (row === undefined) {
              return {
                status: "not_found",
              } satisfies PublicProofingLookupResult;
            }

            targetTitle = row.name;
          }

          const collections = yield* loadTargetProofingCollections(
            db,
            token.organizationId,
            token.targetKind,
            token.targetId
          );

          if (collections.versions.length === 0) {
            return {
              status: "not_found",
            } satisfies PublicProofingLookupResult;
          }

          return {
            approvals: collections.approvals,
            comments: collections.comments,
            fromLine,
            organizationName: check.organizationName,
            status: "ok",
            targetKind: token.targetKind,
            targetTitle,
            versions: collections.versions,
          } satisfies PublicProofingLookupResult;
        }),

      recordDraftEdit: (input) =>
        Effect.gen(function* recordEdit() {
          const organizationId = yield* currentOrganizationId;

          yield* db
            .transaction((tx) =>
              Effect.gen(function* recordEditTx() {
                const lockedTarget = yield* lockProofingTargetForUpdate(
                  tx,
                  organizationId,
                  input.targetKind,
                  input.targetId
                );

                if (!lockedTarget.found) {
                  return;
                }

                if (
                  input.targetKind === "campaign" &&
                  lockedTarget.campaignStatus !== "draft"
                ) {
                  return;
                }

                yield* syncDraftProofingInTx(tx, {
                  editedByUserId: input.editedByUserId,
                  organizationId,
                  reason: input.reason,
                  snapshot: lockedTarget.snapshot,
                  targetId: input.targetId,
                  targetKind: input.targetKind,
                });
              })
            )
            .pipe(
              Effect.provideService(SecureRandom.SecureRandom, random),
              Effect.catchTag("SqlError", Effect.die)
            );
        }),

      recordPublicClientApproval: (input) =>
        db
          .transaction((tx) =>
            Effect.gen(function* recordApprovalTx() {
              const lockedTarget = yield* lockProofingTargetForUpdate(
                tx,
                input.token.organizationId,
                input.token.targetKind,
                input.token.targetId
              );

              if (!lockedTarget.found) {
                return {
                  status: "not_found",
                } satisfies PublicProofingWriteResult;
              }

              const check = yield* verifyShareLinkRowForPublic(tx, {
                kind: "proofing",
                organizationId: input.token.organizationId,
                shareLinkId: input.token.shareLinkId,
                targetId: input.token.targetId,
                targetKind: input.token.targetKind,
                tokenGeneration: input.token.tokenGeneration,
              });

              if (check.status !== "ok") {
                return {
                  status: check.status,
                } satisfies PublicProofingWriteResult;
              }

              if (
                input.token.targetKind === "campaign" &&
                lockedTarget.campaignStatus !== "draft"
              ) {
                return {
                  status: "gone",
                } satisfies PublicProofingWriteResult;
              }

              const [latestVersion] = yield* tx
                .select({
                  contentSha256: proofingVersions.contentSha256,
                  id: proofingVersions.id,
                  versionNumber: proofingVersions.versionNumber,
                })
                .from(proofingVersions)
                .where(
                  and(
                    eq(
                      proofingVersions.organizationId,
                      input.token.organizationId
                    ),
                    eq(proofingVersions.targetKind, input.token.targetKind),
                    eq(proofingVersions.targetId, input.token.targetId)
                  )
                )
                .orderBy(desc(proofingVersions.versionNumber))
                .limit(1)
                .pipe(Effect.orDie);

              if (latestVersion === undefined) {
                return {
                  status: "not_found",
                } satisfies PublicProofingWriteResult;
              }

              if (
                input.versionNumber !== latestVersion.versionNumber ||
                input.contentSha256 !== latestVersion.contentSha256
              ) {
                return {
                  status: "stale_version",
                } satisfies PublicProofingWriteResult;
              }

              const [activeApproval] = yield* tx
                .select({ id: proofingApprovals.id })
                .from(proofingApprovals)
                .where(
                  and(
                    eq(
                      proofingApprovals.organizationId,
                      input.token.organizationId
                    ),
                    eq(proofingApprovals.targetKind, input.token.targetKind),
                    eq(proofingApprovals.targetId, input.token.targetId),
                    isNull(proofingApprovals.invalidatedAt)
                  )
                )
                .limit(1)
                .pipe(Effect.orDie);

              if (activeApproval !== undefined) {
                return {
                  status: "already_approved",
                } satisfies PublicProofingWriteResult;
              }

              const id = yield* newProofingApprovalId;

              yield* tx
                .insert(proofingApprovals)
                .values({
                  approverEmail: input.approverEmail,
                  approverName: input.approverName,
                  contentSha256: latestVersion.contentSha256,
                  id,
                  note: input.note,
                  organizationId: input.token.organizationId,
                  targetId: input.token.targetId,
                  targetKind: input.token.targetKind,
                  versionId: latestVersion.id,
                })
                .pipe(Effect.orDie);

              return { status: "ok" } satisfies PublicProofingWriteResult;
            })
          )
          .pipe(
            Effect.provideService(SecureRandom.SecureRandom, random),
            Effect.catchTag("SqlError", Effect.die)
          ),

      resolveComment: (input) =>
        Effect.gen(function* toggleResolved() {
          const organizationId = yield* currentOrganizationId;
          const now = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* resolveTx() {
                const [existing] = yield* tx
                  .select()
                  .from(proofingComments)
                  .where(
                    and(
                      eq(proofingComments.organizationId, organizationId),
                      eq(proofingComments.targetKind, input.targetKind),
                      eq(proofingComments.targetId, input.targetId),
                      eq(proofingComments.id, input.commentId),
                      isNull(proofingComments.deletedAt)
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ProofingCommentNotFound();
                }

                const targetIdToUpdate =
                  existing.parentCommentId === null
                    ? existing.id
                    : existing.parentCommentId;

                const resolverName = input.resolved
                  ? ((yield* lookupUserDisplayName(
                      tx,
                      input.resolvedByUserId
                    )) ?? "Team member")
                  : null;

                const [updated] = yield* tx
                  .update(proofingComments)
                  .set({
                    resolvedAt: input.resolved ? now : null,
                    resolvedByName: resolverName,
                    resolvedByUserId: input.resolved
                      ? input.resolvedByUserId
                      : null,
                  })
                  .where(
                    and(
                      eq(proofingComments.organizationId, organizationId),
                      eq(proofingComments.id, targetIdToUpdate),
                      isNull(proofingComments.deletedAt)
                    )
                  )
                  .returning()
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProofingCommentNotFound();
                }

                const [versionRow] = yield* tx
                  .select({ versionNumber: proofingVersions.versionNumber })
                  .from(proofingVersions)
                  .where(
                    and(
                      eq(proofingVersions.organizationId, organizationId),
                      eq(proofingVersions.id, updated.versionId)
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                const versionMap = new Map<string, number>([
                  [updated.versionId, versionRow?.versionNumber ?? 1],
                ]);

                return buildCommentItem(updated, versionMap);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      revokeShareLink: (input) =>
        Effect.gen(function* revokeLink() {
          const organizationId = yield* currentOrganizationId;
          const now = DateTime.toDateUtc(yield* DateTime.now);

          const updated = yield* db
            .update(publicShareLinks)
            .set({
              revokedAt: now,
              revokedByUserId: input.revokedByUserId,
            })
            .where(
              and(
                eq(publicShareLinks.organizationId, organizationId),
                eq(publicShareLinks.kind, input.kind),
                eq(publicShareLinks.targetKind, input.targetKind),
                eq(publicShareLinks.targetId, input.targetId),
                isNull(publicShareLinks.revokedAt)
              )
            )
            .returning({ id: publicShareLinks.id })
            .pipe(Effect.orDie);

          if (updated.length === 0) {
            return yield* new PublicShareLinkNotFound();
          }
        }),
    };
  })
);
