import {
  currentOrganizationId,
  currentUserId,
  OrganizationTransfers,
} from "@repo/core";
import type {
  OrganizationTransferBlockedReason,
  OrganizationTransferId,
  UserId,
} from "@repo/domain";
import {
  BillingAccountIdSchema,
  BillingAccountReadOnly,
  BillingStatusSchema,
  BrandKitSchema,
  InsufficientRole,
  newMemberId,
  newOrganizationTransferId,
  newSecurityEventId,
  Organization,
  organizationLimitFor,
  OrganizationLimitReached,
  OrganizationNotFound,
  OrganizationSuspended,
  OrganizationTransfer,
  OrganizationTransferAlreadyPending,
  OrganizationTransferNotEligible,
  OrganizationTransferNotFound,
  OrganizationTransferPreview,
  OrganizationTransferTargetUnavailable,
  PlanSchema,
  resolveRecipientLocale,
  TrackingDomainCheck,
} from "@repo/domain";
import { and, asc, desc, eq, gt, isNull, lte, ne, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { compareAscii } from "../helpers/compare-ascii.ts";
import { makeJsonbCodec } from "../helpers/jsonb-codec.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import { revokeMemberMcpOAuthCredentials } from "../helpers/revoke-member-mcp-oauth.ts";
import {
  billingAccounts,
  invitations,
  members,
  organizationOwnershipTransfers,
  organizations,
  securityEvents,
  users,
} from "../schema.ts";

const decodeTransfer = Schema.decodeUnknownEffect(OrganizationTransfer);

const decodeTransferPreview = Schema.decodeUnknownEffect(
  OrganizationTransferPreview
);

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

const decodePlan = Schema.decodeUnknownEffect(PlanSchema);

const decodeStatus = Schema.decodeUnknownEffect(BillingStatusSchema);

const decodeBrandKit = makeJsonbCodec(BrandKitSchema).decode;

const { decode: decodeTrackingDomainCheck } =
  makeJsonbCodec(TrackingDomainCheck);

const countOrganizationsForAccount = (
  db: EffectPgDatabase,
  billingAccountId: string
) =>
  db
    .select({
      count: sql<number>`count(*)::int`,
    })
    .from(organizations)
    .where(eq(organizations.billingAccountId, billingAccountId))
    .pipe(
      Effect.map(([row]) => Number(row?.count ?? 0)),
      Effect.orDie
    );

const toTransferRecord = (
  row: typeof organizationOwnershipTransfers.$inferSelect
) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
  id: row.id,
  initiatorStaysAsAdmin: row.initiatorStaysAsAdmin,
  organizationId: row.organizationId,
  sourceBillingAccountId: row.sourceBillingAccountId,
  status: row.status,
  targetBillingAccountId: row.targetBillingAccountId,
  targetOwnerEmail: row.targetOwnerEmail,
});

const billingAccountDisplayName = (
  ownerName: string | null | undefined,
  fallbackEmail: string
) => {
  const trimmed = ownerName?.trim() ?? "";

  return trimmed.length > 0 ? trimmed : fallbackEmail;
};

const resolveBlockedReason = (input: {
  readonly sourceAccountReadOnly: boolean;
  readonly sourceOrgSuspended: boolean;
  readonly targetOrgCount: number;
  readonly targetOrgLimit: number;
  readonly targetStatus:
    | "active"
    | "beta"
    | "past_due"
    | "read_only"
    | "trialing";
  readonly twoFactorRequired: boolean;
}) => {
  let reason: OrganizationTransferBlockedReason | null = null;

  if (input.sourceOrgSuspended) {
    reason = "organization_suspended";
  } else if (
    input.targetStatus === "read_only" ||
    input.sourceAccountReadOnly
  ) {
    reason = "billing_account_read_only";
  } else if (input.targetStatus === "past_due") {
    reason = "billing_account_past_due";
  } else if (input.twoFactorRequired) {
    reason = "two_factor_required";
  } else if (input.targetOrgCount >= input.targetOrgLimit) {
    reason = "organization_limit_reached";
  }

  return reason;
};

const loadSourceBillingOwner = (
  db: EffectPgDatabase,
  organizationId: string,
  actorId: string
) =>
  Effect.gen(function* readSourceOwner() {
    const [row] = yield* db
      .select({
        billingAccountId: organizations.billingAccountId,
        billingAccountOwnerUserId: billingAccounts.ownerUserId,
        billingAccountStatus: billingAccounts.status,
        organizationName: organizations.name,
        requireTwoFactor: organizations.requireTwoFactor,
        suspendedAt: organizations.suspendedAt,
      })
      .from(organizations)
      .leftJoin(
        billingAccounts,
        eq(billingAccounts.id, organizations.billingAccountId)
      )
      .where(eq(organizations.id, organizationId))
      .pipe(Effect.orDie);

    if (row === undefined) {
      return yield* new OrganizationNotFound();
    }

    if (
      row.billingAccountId === null ||
      row.billingAccountOwnerUserId !== actorId
    ) {
      return yield* new InsufficientRole({ required: "owner" });
    }

    return {
      billingAccountId: row.billingAccountId,
      billingAccountStatus: row.billingAccountStatus,
      organizationName: row.organizationName,
      requireTwoFactor: row.requireTwoFactor,
      suspendedAt: row.suspendedAt,
    };
  });

const lockBillingAccountPair = (
  db: EffectPgDatabase,
  sourceBillingAccountId: string,
  targetBillingAccountId: string
) =>
  Effect.gen(function* lockPairInCanonicalOrder() {
    const [firstId, secondId] =
      compareAscii(sourceBillingAccountId, targetBillingAccountId) <= 0
        ? [sourceBillingAccountId, targetBillingAccountId]
        : [targetBillingAccountId, sourceBillingAccountId];

    // WARNING: always lock billing_accounts FOR NO KEY UPDATE in ascending ID order before locking organizations or organization_ownership_transfers so billing mutations serialize without conflicting with FK FOR KEY SHARE locks from concurrent create.
    const [firstRow] = yield* db
      .select()
      .from(billingAccounts)
      .where(eq(billingAccounts.id, firstId))
      .for("no key update")
      .pipe(Effect.orDie);

    const [secondRow] = yield* db
      .select()
      .from(billingAccounts)
      .where(eq(billingAccounts.id, secondId))
      .for("no key update")
      .pipe(Effect.orDie);

    const sourceAccount =
      firstId === sourceBillingAccountId ? firstRow : secondRow;

    const targetAccount =
      firstId === targetBillingAccountId ? firstRow : secondRow;

    return { sourceAccount, targetAccount };
  });

const loadOrganizationForOwner = (
  db: EffectPgDatabase,
  organizationId: string
) =>
  Effect.gen(function* selectTransferredOrg() {
    const [org] = yield* db
      .select({
        brandKit: organizations.brandKit,
        grievanceOfficerContact: organizations.grievanceOfficerContact,
        id: organizations.id,
        legalFooter: organizations.legalFooter,
        name: organizations.name,
        onboardingGoal: organizations.onboardingGoal,
        postalAddress: organizations.postalAddress,
        preferenceCenterShowBrandLogo:
          organizations.preferenceCenterShowBrandLogo,
        preferenceCenterShowFrequency:
          organizations.preferenceCenterShowFrequency,
        privacyNoticeUrl: organizations.privacyNoticeUrl,
        publicArchiveDescription: organizations.publicArchiveDescription,
        publicArchiveEnabled: organizations.publicArchiveEnabled,
        publicArchiveSlug: organizations.publicArchiveSlug,
        publicArchiveTitle: organizations.publicArchiveTitle,
        publicPagesDomain: organizations.publicPagesDomain,
        publicPagesDomainLastCheck: organizations.publicPagesDomainLastCheck,
        publicPagesDomainVerifiedAt: organizations.publicPagesDomainVerifiedAt,
        recipientLocale: organizations.recipientLocale,
        requireTwoFactor: organizations.requireTwoFactor,
        snoozePresetsDays: organizations.snoozePresetsDays,
        suspendedAt: organizations.suspendedAt,
        suspendedReason: organizations.suspendedReason,
        trackingDomain: organizations.trackingDomain,
        trackingDomainLastCheck: organizations.trackingDomainLastCheck,
        trackingDomainVerifiedAt: organizations.trackingDomainVerifiedAt,
        trackingPrivacyProfile: organizations.trackingPrivacyProfile,
        transactionalBodyRetentionDays:
          organizations.transactionalBodyRetentionDays,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .pipe(Effect.orDie);

    if (org === undefined) {
      return yield* Effect.die(
        new Error("Organization disappeared during ownership transfer")
      );
    }

    const trackingDomainLastCheck =
      org.trackingDomainLastCheck === null
        ? null
        : yield* decodeTrackingDomainCheck(org.trackingDomainLastCheck).pipe(
            Effect.orDie
          );

    const publicPagesDomainLastCheck =
      org.publicPagesDomainLastCheck === null
        ? null
        : yield* decodeTrackingDomainCheck(org.publicPagesDomainLastCheck).pipe(
            Effect.orDie
          );

    const brandKit =
      org.brandKit === null
        ? null
        : yield* decodeBrandKit(org.brandKit).pipe(Effect.orDie);

    return yield* decodeOrganization({
      ...org,
      brandKit,
      ownBillingAccount: true,
      publicPagesDomainLastCheck,
      publicPagesDomainVerifiedAt:
        org.publicPagesDomainVerifiedAt === null
          ? null
          : DateTime.fromDateUnsafe(org.publicPagesDomainVerifiedAt),
      recipientLocale: resolveRecipientLocale(org.recipientLocale),
      role: "owner",
      suspendedAt:
        org.suspendedAt === null
          ? null
          : DateTime.fromDateUnsafe(org.suspendedAt),
      trackingDomainLastCheck,
      trackingDomainVerifiedAt:
        org.trackingDomainVerifiedAt === null
          ? null
          : DateTime.fromDateUnsafe(org.trackingDomainVerifiedAt),
    }).pipe(Effect.orDie);
  });

const validateAcceptTargetState = (
  db: EffectPgDatabase,
  input: {
    readonly orgSuspendedAt: Date | null;
    readonly sourceStatus: string;
    readonly targetAccount: typeof billingAccounts.$inferSelect;
    readonly twoFactorRequired: boolean;
  }
) =>
  Effect.gen(function* verifyTargetCanAccept() {
    if (input.orgSuspendedAt !== null) {
      return yield* new OrganizationTransferTargetUnavailable({
        reason: "organization_suspended",
      });
    }

    if (
      input.sourceStatus === "read_only" ||
      input.targetAccount.status === "read_only"
    ) {
      return yield* new OrganizationTransferTargetUnavailable({
        reason: "billing_account_read_only",
      });
    }

    if (input.twoFactorRequired) {
      return yield* new OrganizationTransferTargetUnavailable({
        reason: "two_factor_required",
      });
    }

    const targetPlan = yield* decodePlan(input.targetAccount.plan).pipe(
      Effect.orDie
    );

    const targetStatus = yield* decodeStatus(input.targetAccount.status).pipe(
      Effect.orDie
    );

    if (targetStatus === "past_due") {
      return yield* new OrganizationTransferTargetUnavailable({
        reason: "billing_account_past_due",
      });
    }

    const targetOrgCount = yield* countOrganizationsForAccount(
      db,
      input.targetAccount.id
    );

    const targetOrgLimit = organizationLimitFor(
      targetPlan,
      input.targetAccount.extraOrganizations,
      targetStatus
    );

    if (targetOrgCount >= targetOrgLimit) {
      return yield* new OrganizationLimitReached({
        limit: targetOrgLimit,
        plan: targetPlan,
        status: targetStatus,
      });
    }
  });

const applyTransferredMemberships = (
  db: EffectPgDatabase,
  input: {
    readonly initiatedByUserId: string | null;
    readonly initiatorStaysAsAdmin: boolean;
    readonly organizationId: string;
    readonly targetUserId: UserId;
  },
  makeMemberId: Effect.Effect<string>
) =>
  Effect.gen(function* updateOrgMemberships() {
    const [existingTargetMember] = yield* db
      .select({ id: members.id })
      .from(members)
      .where(
        and(
          eq(members.organizationId, input.organizationId),
          eq(members.userId, input.targetUserId)
        )
      )
      .limit(1)
      .pipe(Effect.orDie);

    if (existingTargetMember === undefined) {
      const memberId = yield* makeMemberId;

      yield* db
        .insert(members)
        .values({
          id: memberId,
          organizationId: input.organizationId,
          role: "owner",
          userId: input.targetUserId,
        })
        .pipe(Effect.orDie);
    } else {
      yield* db
        .update(members)
        .set({ role: "owner" })
        .where(eq(members.id, existingTargetMember.id))
        .pipe(Effect.orDie);
    }

    if (
      input.initiatedByUserId !== null &&
      input.initiatedByUserId !== input.targetUserId
    ) {
      const initiatorMatch = and(
        eq(members.organizationId, input.organizationId),
        eq(members.userId, input.initiatedByUserId)
      );

      if (input.initiatorStaysAsAdmin) {
        yield* db
          .update(members)
          .set({ role: "admin" })
          .where(initiatorMatch)
          .pipe(Effect.orDie);
      } else {
        yield* db.delete(members).where(initiatorMatch).pipe(Effect.orDie);
        yield* revokeMemberMcpOAuthCredentials(
          db,
          input.organizationId,
          input.initiatedByUserId
        );
      }
    }

    yield* db
      .update(members)
      .set({ role: "admin" })
      .where(
        and(
          eq(members.organizationId, input.organizationId),
          eq(members.role, "owner"),
          ne(members.userId, input.targetUserId)
        )
      )
      .pipe(Effect.orDie);
  });

/** Hosted Organization ownership transfers in Postgres. */
export const OrganizationTransfersLive = Layer.effect(
  OrganizationTransfers,
  Effect.gen(function* organizationTransfersRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;
    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    return {
      assertBillingAccountOwner: Effect.gen(function* checkBillingOwner() {
        const organizationId = yield* currentOrganizationId;
        const actorId = yield* currentUserId;
        yield* loadSourceBillingOwner(db, organizationId, actorId);
      }),

      getPending: Effect.gen(function* readPendingTransfer() {
        const organizationId = yield* currentOrganizationId;
        const actorId = yield* currentUserId;
        const now = DateTime.toDateUtc(yield* DateTime.now);

        yield* loadSourceBillingOwner(db, organizationId, actorId);

        const [row] = yield* db
          .select()
          .from(organizationOwnershipTransfers)
          .where(
            and(
              eq(organizationOwnershipTransfers.organizationId, organizationId),
              eq(organizationOwnershipTransfers.status, "pending"),
              gt(organizationOwnershipTransfers.expiresAt, now)
            )
          )
          .orderBy(desc(organizationOwnershipTransfers.createdAt))
          .limit(1)
          .pipe(Effect.orDie);

        if (row === undefined) {
          return null;
        }

        return yield* decodeTransfer(toTransferRecord(row)).pipe(Effect.orDie);
      }),

      create: ({
        expiresAt,
        initiatorEmail,
        initiatorStaysAsAdmin,
        targetOwnerEmail,
      }) =>
        Effect.gen(function* createTransfer() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const now = DateTime.toDateUtc(yield* DateTime.now);
          const expiresAtDate = DateTime.toDateUtc(expiresAt);
          const normalizedTargetEmail = targetOwnerEmail.trim().toLowerCase();

          return yield* db
            .transaction(() =>
              Effect.gen(function* createInsideTransaction() {
                const { organizationName } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "no key update"
                );

                const source = yield* loadSourceBillingOwner(
                  db,
                  organizationId,
                  actorId
                );

                if (source.suspendedAt !== null) {
                  return yield* new OrganizationSuspended();
                }

                if (source.billingAccountStatus === "read_only") {
                  return yield* new BillingAccountReadOnly();
                }

                yield* db
                  .update(organizationOwnershipTransfers)
                  .set({ status: "expired" })
                  .where(
                    and(
                      eq(
                        organizationOwnershipTransfers.organizationId,
                        organizationId
                      ),
                      eq(organizationOwnershipTransfers.status, "pending"),
                      lte(organizationOwnershipTransfers.expiresAt, now)
                    )
                  )
                  .pipe(Effect.orDie);

                const [existingPending] = yield* db
                  .select({ id: organizationOwnershipTransfers.id })
                  .from(organizationOwnershipTransfers)
                  .where(
                    and(
                      eq(
                        organizationOwnershipTransfers.organizationId,
                        organizationId
                      ),
                      eq(organizationOwnershipTransfers.status, "pending")
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (existingPending !== undefined) {
                  return yield* new OrganizationTransferAlreadyPending();
                }

                const [targetUser] = yield* db
                  .select({
                    email: users.email,
                    emailVerified: users.emailVerified,
                    id: users.id,
                    twoFactorEnabled: users.twoFactorEnabled,
                  })
                  .from(users)
                  .where(eq(sql`lower(${users.email})`, normalizedTargetEmail))
                  .for("share")
                  .limit(1)
                  .pipe(Effect.orDie);

                if (
                  targetUser === undefined ||
                  !targetUser.emailVerified ||
                  (source.requireTwoFactor && !targetUser.twoFactorEnabled)
                ) {
                  return yield* new OrganizationTransferNotEligible();
                }

                const [targetAccount] = yield* db
                  .select()
                  .from(billingAccounts)
                  .where(eq(billingAccounts.ownerUserId, targetUser.id))
                  .orderBy(
                    asc(billingAccounts.createdAt),
                    asc(billingAccounts.id)
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (
                  targetAccount === undefined ||
                  targetAccount.id === source.billingAccountId
                ) {
                  return yield* new OrganizationTransferNotEligible();
                }

                const targetPlan = yield* decodePlan(targetAccount.plan).pipe(
                  Effect.orDie
                );

                const targetStatus = yield* decodeStatus(
                  targetAccount.status
                ).pipe(Effect.orDie);

                if (
                  targetStatus === "read_only" ||
                  targetStatus === "past_due"
                ) {
                  return yield* new OrganizationTransferNotEligible();
                }

                const targetOrgCount = yield* countOrganizationsForAccount(
                  db,
                  targetAccount.id
                );

                const targetOrgLimit = organizationLimitFor(
                  targetPlan,
                  targetAccount.extraOrganizations,
                  targetStatus
                );

                if (targetOrgCount >= targetOrgLimit) {
                  return yield* new OrganizationTransferNotEligible();
                }

                const [actorUser] = yield* db
                  .select({ name: users.name })
                  .from(users)
                  .where(eq(users.id, actorId))
                  .limit(1)
                  .pipe(Effect.orDie);

                const id = yield* withRandom(newOrganizationTransferId);

                const [created] = yield* db
                  .insert(organizationOwnershipTransfers)
                  .values({
                    createdAt: now,
                    expiresAt: expiresAtDate,
                    id,
                    initiatedByUserId: actorId,
                    initiatorEmail,
                    initiatorStaysAsAdmin,
                    organizationId,
                    sourceBillingAccountId: source.billingAccountId,
                    status: "pending",
                    targetBillingAccountId: targetAccount.id,
                    targetOwnerEmail: targetUser.email,
                    targetOwnerUserId: targetUser.id,
                  })
                  .returning()
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* Effect.die(
                    new Error("Created ownership transfer was not returned")
                  );
                }

                const transfer = yield* decodeTransfer(
                  toTransferRecord(created)
                ).pipe(Effect.orDie);

                return {
                  initiatorName: actorUser?.name ?? null,
                  organizationName,
                  transfer,
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      cancel: (transferId: OrganizationTransferId) =>
        Effect.gen(function* cancelTransfer() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const now = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* cancelInsideTransaction() {
                const { organizationName } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "no key update"
                );

                yield* loadSourceBillingOwner(db, organizationId, actorId);

                const [row] = yield* db
                  .select()
                  .from(organizationOwnershipTransfers)
                  .where(
                    and(
                      eq(organizationOwnershipTransfers.id, transferId),
                      eq(
                        organizationOwnershipTransfers.organizationId,
                        organizationId
                      )
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.status !== "pending" ||
                  row.expiresAt.getTime() <= now.getTime()
                ) {
                  return yield* new OrganizationTransferNotFound();
                }

                yield* db
                  .update(organizationOwnershipTransfers)
                  .set({
                    cancelledAt: now,
                    cancelledByUserId: actorId,
                    status: "cancelled",
                  })
                  .where(eq(organizationOwnershipTransfers.id, transferId))
                  .pipe(Effect.orDie);

                return {
                  organizationName,
                  targetOwnerEmail: row.targetOwnerEmail,
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      preview: (transferId: OrganizationTransferId, targetUserId: UserId) =>
        Effect.gen(function* previewTransfer() {
          const now = DateTime.toDateUtc(yield* DateTime.now);

          const [row] = yield* db
            .select()
            .from(organizationOwnershipTransfers)
            .where(
              and(
                eq(organizationOwnershipTransfers.id, transferId),
                eq(organizationOwnershipTransfers.status, "pending"),
                gt(organizationOwnershipTransfers.expiresAt, now)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined || row.targetOwnerUserId !== targetUserId) {
            return yield* new OrganizationTransferNotFound();
          }

          const [org] = yield* db
            .select({
              billingAccountId: organizations.billingAccountId,
              id: organizations.id,
              name: organizations.name,
              requireTwoFactor: organizations.requireTwoFactor,
              suspendedAt: organizations.suspendedAt,
            })
            .from(organizations)
            .where(eq(organizations.id, row.organizationId))
            .limit(1)
            .pipe(Effect.orDie);

          if (
            org === undefined ||
            org.billingAccountId !== row.sourceBillingAccountId
          ) {
            return yield* new OrganizationTransferNotFound();
          }

          const [[sourceAccount], [targetAccount]] = yield* Effect.all([
            db
              .select({
                id: billingAccounts.id,
                ownerName: users.name,
                status: billingAccounts.status,
              })
              .from(billingAccounts)
              .leftJoin(users, eq(users.id, billingAccounts.ownerUserId))
              .where(eq(billingAccounts.id, row.sourceBillingAccountId))
              .limit(1)
              .pipe(Effect.orDie),
            db
              .select({
                extraOrganizations: billingAccounts.extraOrganizations,
                id: billingAccounts.id,
                ownerName: users.name,
                ownerTwoFactorEnabled: users.twoFactorEnabled,
                ownerUserId: billingAccounts.ownerUserId,
                plan: billingAccounts.plan,
                status: billingAccounts.status,
              })
              .from(billingAccounts)
              .leftJoin(users, eq(users.id, billingAccounts.ownerUserId))
              .where(eq(billingAccounts.id, row.targetBillingAccountId))
              .limit(1)
              .pipe(Effect.orDie),
          ]);

          if (
            sourceAccount === undefined ||
            targetAccount === undefined ||
            targetAccount.ownerUserId !== targetUserId
          ) {
            return yield* new OrganizationTransferNotFound();
          }

          const initiatorRow =
            row.initiatedByUserId === null
              ? undefined
              : (yield* db
                  .select({ name: users.name })
                  .from(users)
                  .where(eq(users.id, row.initiatedByUserId))
                  .limit(1)
                  .pipe(Effect.orDie))[0];

          const targetPlan = yield* decodePlan(targetAccount.plan).pipe(
            Effect.orDie
          );

          const targetStatus = yield* decodeStatus(targetAccount.status).pipe(
            Effect.orDie
          );

          const targetOrgCount = yield* countOrganizationsForAccount(
            db,
            targetAccount.id
          );

          const targetOrgLimit = organizationLimitFor(
            targetPlan,
            targetAccount.extraOrganizations,
            targetStatus
          );

          const blockedReason = resolveBlockedReason({
            sourceAccountReadOnly: sourceAccount.status === "read_only",
            sourceOrgSuspended: org.suspendedAt !== null,
            targetOrgCount,
            targetOrgLimit,
            targetStatus,
            twoFactorRequired:
              org.requireTwoFactor &&
              targetAccount.ownerTwoFactorEnabled !== true,
          });

          return yield* decodeTransferPreview({
            blockedReason,
            expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
            initiatorEmail: row.initiatorEmail,
            initiatorName: initiatorRow?.name ?? null,
            initiatorStaysAsAdmin: row.initiatorStaysAsAdmin,
            organizationId: org.id,
            organizationName: org.name,
            sourceBillingAccountName: billingAccountDisplayName(
              sourceAccount.ownerName,
              row.initiatorEmail
            ),
            targetBillingAccountName: billingAccountDisplayName(
              targetAccount.ownerName,
              row.targetOwnerEmail
            ),
            targetOrganizationCount: targetOrgCount,
            targetOrganizationLimit: targetOrgLimit,
            targetPlan,
            targetStatus,
            transferId: row.id,
          }).pipe(Effect.orDie);
        }),

      accept: ({ ipAddress, targetUserEmail, targetUserId, transferId }) =>
        Effect.gen(function* acceptTransfer() {
          const now = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* acceptInsideTransaction() {
                const [initial] = yield* db
                  .select({
                    organizationId:
                      organizationOwnershipTransfers.organizationId,
                    sourceBillingAccountId:
                      organizationOwnershipTransfers.sourceBillingAccountId,
                    targetBillingAccountId:
                      organizationOwnershipTransfers.targetBillingAccountId,
                  })
                  .from(organizationOwnershipTransfers)
                  .where(
                    and(
                      eq(organizationOwnershipTransfers.id, transferId),
                      eq(organizationOwnershipTransfers.status, "pending"),
                      gt(organizationOwnershipTransfers.expiresAt, now),
                      eq(
                        organizationOwnershipTransfers.targetOwnerUserId,
                        targetUserId
                      )
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (initial === undefined) {
                  return yield* new OrganizationTransferNotFound();
                }

                const [targetUser] = yield* db
                  .select({
                    emailVerified: users.emailVerified,
                    twoFactorEnabled: users.twoFactorEnabled,
                  })
                  .from(users)
                  .where(eq(users.id, targetUserId))
                  .for("share")
                  .limit(1)
                  .pipe(Effect.orDie);

                if (targetUser === undefined || !targetUser.emailVerified) {
                  return yield* new OrganizationTransferNotFound();
                }

                const { sourceAccount, targetAccount } =
                  yield* lockBillingAccountPair(
                    db,
                    initial.sourceBillingAccountId,
                    initial.targetBillingAccountId
                  );

                const [org] = yield* db
                  .select({
                    billingAccountId: organizations.billingAccountId,
                    id: organizations.id,
                    requireTwoFactor: organizations.requireTwoFactor,
                    suspendedAt: organizations.suspendedAt,
                  })
                  .from(organizations)
                  .where(eq(organizations.id, initial.organizationId))
                  .for("update")
                  .pipe(Effect.orDie);

                const [transfer] = yield* db
                  .select()
                  .from(organizationOwnershipTransfers)
                  .where(eq(organizationOwnershipTransfers.id, transferId))
                  .for("update")
                  .pipe(Effect.orDie);

                if (
                  transfer === undefined ||
                  transfer.status !== "pending" ||
                  transfer.expiresAt.getTime() <= now.getTime() ||
                  transfer.targetOwnerUserId !== targetUserId ||
                  sourceAccount === undefined ||
                  targetAccount === undefined ||
                  targetAccount.ownerUserId !== targetUserId ||
                  org === undefined ||
                  org.billingAccountId !== transfer.sourceBillingAccountId
                ) {
                  return yield* new OrganizationTransferNotFound();
                }

                yield* validateAcceptTargetState(db, {
                  orgSuspendedAt: org.suspendedAt,
                  sourceStatus: sourceAccount.status,
                  targetAccount,
                  twoFactorRequired:
                    org.requireTwoFactor && !targetUser.twoFactorEnabled,
                });

                yield* db
                  .update(organizations)
                  .set({
                    billingAccountId: targetAccount.id,
                    monthlyHardSendQuota: null,
                    monthlySoftSendQuota: null,
                    updatedAt: now,
                  })
                  .where(eq(organizations.id, org.id))
                  .pipe(Effect.orDie);

                yield* applyTransferredMemberships(
                  db,
                  {
                    initiatedByUserId: transfer.initiatedByUserId,
                    initiatorStaysAsAdmin: transfer.initiatorStaysAsAdmin,
                    organizationId: org.id,
                    targetUserId,
                  },
                  withRandom(newMemberId)
                );

                yield* db
                  .update(invitations)
                  .set({ revokedAt: now })
                  .where(
                    and(
                      eq(invitations.organizationId, org.id),
                      isNull(invitations.acceptedAt),
                      isNull(invitations.revokedAt)
                    )
                  )
                  .pipe(Effect.orDie);

                yield* db
                  .update(organizationOwnershipTransfers)
                  .set({
                    completedAt: now,
                    status: "accepted",
                  })
                  .where(eq(organizationOwnershipTransfers.id, transfer.id))
                  .pipe(Effect.orDie);

                const securityEventId = yield* withRandom(newSecurityEventId);

                yield* db
                  .insert(securityEvents)
                  .values({
                    actorEmail: targetUserEmail,
                    actorUserId: targetUserId,
                    id: securityEventId,
                    ipAddress,
                    kind: "organization_transfer_completed",
                    occurredAt: now,
                    organizationId: org.id,
                    summary: `Completed ownership transfer from ${transfer.initiatorEmail} to ${transfer.targetOwnerEmail}.`,
                  })
                  .pipe(Effect.orDie);

                const organization = yield* loadOrganizationForOwner(
                  db,
                  org.id
                );

                return {
                  initiatorEmail: transfer.initiatorEmail,
                  initiatorStaysAsAdmin: transfer.initiatorStaysAsAdmin,
                  organization,
                  sourceBillingAccountId: BillingAccountIdSchema.make(
                    transfer.sourceBillingAccountId
                  ),
                  targetBillingAccountId: BillingAccountIdSchema.make(
                    transfer.targetBillingAccountId
                  ),
                  targetOwnerEmail: transfer.targetOwnerEmail,
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
