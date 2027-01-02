import {
  CredentialCipher,
  currentOrganizationId,
  currentRole,
  currentUserId,
  optionalCurrentUserId,
  Organizations,
} from "@repo/core";
import type { PublicPagesDomainSnapshotEntry } from "@repo/core";
import {
  AddressCheckSettingsSchema,
  ArchiveSlugRequired,
  ArchiveSlugTaken,
  BillingAccountIdSchema,
  BillingStatusSchema,
  BrandKitSchema,
  DEFAULT_RECIPIENT_LOCALE,
  DEFAULT_SNOOZE_PRESETS_DAYS,
  DEFAULT_TRANSACTIONAL_BODY_RETENTION_DAYS,
  InstanceOrganization,
  newMemberId,
  newOrganizationId,
  Organization,
  OrganizationIdSchema,
  organizationLimitFor,
  OrganizationNotFound,
  OrganizationTwoFactorPolicy,
  PAGE_TOTAL_CAP,
  PlanSchema,
  PublicPagesDomainMatchesTrackingDomain,
  PublicPagesDomainUnavailable,
  resolveRecipientLocale,
  RoleSchema,
  SidebarCounts,
  TrackingDomainCheck,
  TrackingDomainUnavailable,
  TwoFactorEnrollmentRequired,
} from "@repo/domain";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  purgeTombstonedOrganizationBatch,
  tombstoneOrganizationInTx,
} from "../helpers/delete-organization-rows.ts";
import { makeJsonbCodec } from "../helpers/jsonb-codec.ts";
import {
  isCheckConstraintViolation,
  isUniqueConstraintViolation,
} from "../helpers/pg-errors.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import {
  cacheOrganizationSuppressionHashKey,
  createSealedSuppressionHashKey,
  evictOrganizationSuppressionHashKey,
} from "../helpers/suppression-hash.ts";
import {
  automations,
  billingAccounts,
  campaigns,
  contactFields,
  contacts,
  lists,
  members,
  organizations,
  providerConnections,
  segments,
  sendingDomains,
  suppressions,
  tags,
  templates,
  users,
} from "../schema.ts";

const EMPTY_IMAGE_KEYS: readonly string[] = [];

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

const decodeOrganizationTwoFactorPolicy = Schema.decodeUnknownEffect(
  OrganizationTwoFactorPolicy
);

const decodeSidebarCounts = Schema.decodeUnknownEffect(SidebarCounts);

interface SidebarCountsRow {
  readonly automations: number;
  readonly campaigns_raw: number;
  readonly contact_fields: number;
  readonly contacts_raw: number;
  readonly domains: number;
  readonly lists: number;
  readonly providers: number;
  readonly segments: number;
  readonly suppressions_raw: number;
  readonly tags: number;
  readonly templates_raw: number;
}

const ZERO_SIDEBAR_COUNTS_ROW: SidebarCountsRow = {
  automations: 0,
  campaigns_raw: 0,
  contact_fields: 0,
  contacts_raw: 0,
  domains: 0,
  lists: 0,
  providers: 0,
  segments: 0,
  suppressions_raw: 0,
  tags: 0,
  templates_raw: 0,
};

const toSidebarCountsPayload = (row: SidebarCountsRow | undefined) => {
  const counts = row ?? ZERO_SIDEBAR_COUNTS_ROW;

  return {
    automations: counts.automations,
    campaigns: Math.min(counts.campaigns_raw, PAGE_TOTAL_CAP),
    campaignsCapped: counts.campaigns_raw > PAGE_TOTAL_CAP,
    contactFields: counts.contact_fields,
    contacts: Math.min(counts.contacts_raw, PAGE_TOTAL_CAP),
    contactsCapped: counts.contacts_raw > PAGE_TOTAL_CAP,
    domains: counts.domains,
    lists: counts.lists,
    providers: counts.providers,
    segments: counts.segments,
    suppressions: Math.min(counts.suppressions_raw, PAGE_TOTAL_CAP),
    suppressionsCapped: counts.suppressions_raw > PAGE_TOTAL_CAP,
    tags: counts.tags,
    templates: Math.min(counts.templates_raw, PAGE_TOTAL_CAP),
    templatesCapped: counts.templates_raw > PAGE_TOTAL_CAP,
  };
};

const TrackingDomainCheckJson = makeJsonbCodec(TrackingDomainCheck);

export const encodeTrackingDomainCheck = TrackingDomainCheckJson.encode;

export const decodeTrackingDomainCheck = TrackingDomainCheckJson.decode;

const BrandKitJson = makeJsonbCodec(BrandKitSchema);

const encodeBrandKit = BrandKitJson.encode;

const decodeBrandKit = BrandKitJson.decode;

const decodeAddressCheckSettings = Schema.decodeUnknownEffect(
  AddressCheckSettingsSchema
);

const decodeInstanceOrganization =
  Schema.decodeUnknownEffect(InstanceOrganization);

const decodeRole = Schema.decodeUnknownEffect(RoleSchema);

const decodeBillingPlan = Schema.decodeUnknownEffect(PlanSchema);

const decodeBillingStatus = Schema.decodeUnknownEffect(BillingStatusSchema);

const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const decodeOrganizationRow = (row: {
  readonly brandKit: unknown;
  readonly grievanceOfficerContact: string | null;
  readonly id: string;
  readonly legalFooter: string | null;
  readonly name: string;
  readonly onboardingGoal: string | null;
  readonly ownBillingAccount: boolean;
  readonly postalAddress: string | null;
  readonly preferenceCenterShowBrandLogo: boolean;
  readonly preferenceCenterShowFrequency: boolean;
  readonly privacyNoticeUrl: string | null;
  readonly publicArchiveDescription: string | null;
  readonly publicArchiveEnabled: boolean;
  readonly publicArchiveSlug: string | null;
  readonly publicArchiveTitle: string | null;
  readonly publicPagesDomain: string | null;
  readonly publicPagesDomainLastCheck: unknown;
  readonly publicPagesDomainVerifiedAt: Date | null;
  readonly recipientLocale: string;
  readonly requireTwoFactor: boolean;
  readonly role: string;
  readonly snoozePresetsDays: readonly number[];
  readonly suspendedAt: Date | null;
  readonly suspendedReason: string | null;
  readonly trackingDomain: string | null;
  readonly trackingDomainLastCheck: unknown;
  readonly trackingDomainVerifiedAt: Date | null;
  readonly trackingPrivacyProfile: string;
  readonly transactionalBodyRetentionDays: number;
}) =>
  Effect.gen(function* toOrganization() {
    const trackingDomainLastCheck =
      row.trackingDomainLastCheck === null
        ? null
        : yield* decodeTrackingDomainCheck(row.trackingDomainLastCheck);

    const publicPagesDomainLastCheck =
      row.publicPagesDomainLastCheck === null
        ? null
        : yield* decodeTrackingDomainCheck(row.publicPagesDomainLastCheck);

    const brandKit =
      row.brandKit === null ? null : yield* decodeBrandKit(row.brandKit);

    return yield* decodeOrganization({
      brandKit,
      grievanceOfficerContact: row.grievanceOfficerContact,
      id: row.id,
      legalFooter: row.legalFooter,
      name: row.name,
      onboardingGoal: row.onboardingGoal,
      ownBillingAccount: row.ownBillingAccount,
      postalAddress: row.postalAddress,
      preferenceCenterShowBrandLogo: row.preferenceCenterShowBrandLogo,
      preferenceCenterShowFrequency: row.preferenceCenterShowFrequency,
      privacyNoticeUrl: row.privacyNoticeUrl,
      publicArchiveDescription: row.publicArchiveDescription,
      publicArchiveEnabled: row.publicArchiveEnabled,
      publicArchiveSlug: row.publicArchiveSlug,
      publicArchiveTitle: row.publicArchiveTitle,
      publicPagesDomain: row.publicPagesDomain,
      publicPagesDomainLastCheck,
      publicPagesDomainVerifiedAt: toNullableUtc(
        row.publicPagesDomainVerifiedAt
      ),
      recipientLocale: resolveRecipientLocale(row.recipientLocale),
      requireTwoFactor: row.requireTwoFactor,
      role: row.role,
      snoozePresetsDays: row.snoozePresetsDays,
      suspendedAt: toNullableUtc(row.suspendedAt),
      suspendedReason: row.suspendedReason,
      trackingDomain: row.trackingDomain,
      trackingDomainLastCheck,
      trackingDomainVerifiedAt: toNullableUtc(row.trackingDomainVerifiedAt),
      trackingPrivacyProfile: row.trackingPrivacyProfile,
      transactionalBodyRetentionDays: row.transactionalBodyRetentionDays,
    });
  });

const ORGANIZATION_COLUMNS = {
  billingAccountId: organizations.billingAccountId,
  brandKit: organizations.brandKit,
  grievanceOfficerContact: organizations.grievanceOfficerContact,
  id: organizations.id,
  legalFooter: organizations.legalFooter,
  name: organizations.name,
  onboardingGoal: organizations.onboardingGoal,
  postalAddress: organizations.postalAddress,
  preferenceCenterShowBrandLogo: organizations.preferenceCenterShowBrandLogo,
  preferenceCenterShowFrequency: organizations.preferenceCenterShowFrequency,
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
  transactionalBodyRetentionDays: organizations.transactionalBodyRetentionDays,
} as const;

/**
 * Organizations and their members in Postgres. A failed query is a defect:
 * the request fails with a 500 rather than answering with partial data.
 */
export const OrganizationsLive = Layer.effect(
  Organizations,
  Effect.gen(function* organizationsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const isOwnBillingAccount = (
      billingAccountId: string | null,
      userId: string
    ) => {
      if (billingAccountId === null) {
        return Effect.succeed(false);
      }

      return db
        .select({ ownerUserId: billingAccounts.ownerUserId })
        .from(billingAccounts)
        .where(eq(billingAccounts.id, billingAccountId))
        .limit(1)
        .pipe(
          Effect.map(([account]) => account?.ownerUserId === userId),
          Effect.orDie
        );
    };

    const optionalOwnBillingAccount = (billingAccountId: string | null) =>
      Effect.gen(function* readOptionalOwnership() {
        const userId = yield* optionalCurrentUserId;

        if (Option.isNone(userId)) {
          return false;
        }

        return yield* isOwnBillingAccount(billingAccountId, userId.value);
      });

    return {
      create: (owner, name, onboardingGoal = null) =>
        db
          .transaction(() =>
            Effect.gen(function* createWithOwner() {
              const id = yield* withRandom(newOrganizationId);
              const memberId = yield* withRandom(newMemberId);

              const sealedKey = yield* createSealedSuppressionHashKey(
                cipher,
                random,
                id
              );

              yield* db.insert(organizations).values({
                id,
                name,
                onboardingGoal,
                suppressionHashKeyCiphertext: sealedKey.ciphertext,
                suppressionHashKeyVersion: sealedKey.version,
              });
              yield* db.insert(members).values({
                id: memberId,
                organizationId: id,
                role: "owner",
                userId: owner,
              });

              const created = yield* decodeOrganization({
                brandKit: null,
                grievanceOfficerContact: null,
                id,
                legalFooter: null,
                name,
                onboardingGoal,
                ownBillingAccount: false,
                postalAddress: null,
                preferenceCenterShowBrandLogo: true,
                preferenceCenterShowFrequency: true,
                privacyNoticeUrl: null,
                publicArchiveDescription: null,
                publicArchiveEnabled: false,
                publicArchiveSlug: null,
                publicArchiveTitle: null,
                publicPagesDomain: null,
                publicPagesDomainLastCheck: null,
                publicPagesDomainVerifiedAt: null,
                recipientLocale: DEFAULT_RECIPIENT_LOCALE,
                requireTwoFactor: false,
                role: "owner",
                snoozePresetsDays: [...DEFAULT_SNOOZE_PRESETS_DAYS],
                suspendedAt: null,
                suspendedReason: null,
                trackingDomain: null,
                trackingDomainLastCheck: null,
                trackingDomainVerifiedAt: null,
                trackingPrivacyProfile: "standard",
                transactionalBodyRetentionDays:
                  DEFAULT_TRANSACTIONAL_BODY_RETENTION_DAYS,
              });

              return { created, id, keyBytes: sealedKey.keyBytes };
            })
          )
          .pipe(
            Effect.map(({ created, id, keyBytes }) => {
              cacheOrganizationSuppressionHashKey(db, id, keyBytes);

              return created;
            }),
            Effect.orDie
          ),

      current: Effect.gen(function* currentOrganization() {
        const organizationId = yield* currentOrganizationId;
        const role = yield* currentRole;

        const [row] = yield* db
          .select(ORGANIZATION_COLUMNS)
          .from(organizations)
          .where(
            and(
              eq(organizations.id, organizationId),
              isNull(organizations.deletingAt)
            )
          )
          .pipe(Effect.orDie);

        if (row === undefined) {
          return yield* new OrganizationNotFound();
        }

        const ownBillingAccount = yield* optionalOwnBillingAccount(
          row.billingAccountId
        );

        return yield* decodeOrganizationRow({
          ...row,
          ownBillingAccount,
          role,
        }).pipe(Effect.orDie);
      }),

      sidebarCounts: Effect.gen(function* currentOrganizationSidebarCounts() {
        const organizationId = yield* currentOrganizationId;
        const probeCap = PAGE_TOTAL_CAP + 1;

        const { rows } = yield* db
          .execute<SidebarCountsRow>(sql`
            select
              (select count(*)::int from ${automations} where ${automations.organizationId} = ${organizationId}) as automations,
              (select count(*)::int from (select 1 from ${campaigns} where ${campaigns.organizationId} = ${organizationId} limit ${probeCap}) as _cmp) as campaigns_raw,
              (select count(*)::int from ${contactFields} where ${contactFields.organizationId} = ${organizationId}) as contact_fields,
              (select count(*)::int from (select 1 from ${contacts} where ${contacts.organizationId} = ${organizationId} limit ${probeCap}) as _cnt) as contacts_raw,
              (select count(*)::int from ${sendingDomains} where ${sendingDomains.organizationId} = ${organizationId}) as domains,
              (select count(*)::int from ${lists} where ${lists.organizationId} = ${organizationId}) as lists,
              (select count(*)::int from ${providerConnections} where ${providerConnections.organizationId} = ${organizationId}) as providers,
              (select count(*)::int from ${segments} where ${segments.organizationId} = ${organizationId}) as segments,
              (select count(*)::int from (select 1 from ${suppressions} where ${suppressions.organizationId} = ${organizationId} limit ${probeCap}) as _sup) as suppressions_raw,
              (select count(*)::int from ${tags} where ${tags.organizationId} = ${organizationId}) as tags,
              (select count(*)::int from (select 1 from ${templates} where ${templates.organizationId} = ${organizationId} limit ${probeCap}) as _tpl) as templates_raw
          `)
          .pipe(Effect.orDie);

        return yield* decodeSidebarCounts(toSidebarCountsPayload(rows[0])).pipe(
          Effect.orDie
        );
      }),

      listFor: (user) =>
        db
          .select({
            ...ORGANIZATION_COLUMNS,
            billingAccountOwnerUserId: billingAccounts.ownerUserId,
            role: members.role,
          })
          .from(members)
          .innerJoin(
            organizations,
            eq(organizations.id, members.organizationId)
          )
          .leftJoin(
            billingAccounts,
            eq(billingAccounts.id, organizations.billingAccountId)
          )
          .where(
            and(eq(members.userId, user), isNull(organizations.deletingAt))
          )
          .orderBy(asc(members.createdAt), asc(members.id))
          .pipe(
            Effect.flatMap(
              Effect.forEach((row) =>
                decodeOrganizationRow({
                  ...row,
                  ownBillingAccount: row.billingAccountOwnerUserId === user,
                })
              )
            ),
            Effect.orDie
          ),

      updateName: (name) =>
        Effect.gen(function* updateOrganizationName() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateNameInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({ name, updatedAt: sql`now()` })
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  row.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...row,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updateOnboardingGoal: (onboardingGoal) =>
        Effect.gen(function* updateOrganizationOnboardingGoal() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateGoalInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({ onboardingGoal, updatedAt: sql`now()` })
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  row.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...row,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updatePostalAddress: (postalAddress) =>
        Effect.gen(function* updatePostalAddress() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updatePostalAddressInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({ postalAddress, updatedAt: sql`now()` })
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  row.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...row,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updateRecipientSettings: ({
        grievanceOfficerContact,
        legalFooter,
        privacyNoticeUrl,
        recipientLocale,
      }) =>
        Effect.gen(function* updateRecipientSettings() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateRecipientSettingsInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({
                    grievanceOfficerContact:
                      grievanceOfficerContact === undefined
                        ? organizations.grievanceOfficerContact
                        : grievanceOfficerContact,
                    legalFooter,
                    privacyNoticeUrl:
                      privacyNoticeUrl === undefined
                        ? organizations.privacyNoticeUrl
                        : privacyNoticeUrl,
                    recipientLocale,
                    updatedAt: sql`now()`,
                  })
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  row.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...row,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updateTransactionalSettings: ({ bodyRetentionDays }) =>
        Effect.gen(function* updateTransactionalSettings() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(
                function* updateTransactionalSettingsInsideTransaction() {
                  // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                  const { role } = yield* requireActingRole(
                    db,
                    organizationId,
                    actorId,
                    "admin",
                    "no key update"
                  );

                  const [row] = yield* db
                    .update(organizations)
                    .set({
                      transactionalBodyRetentionDays: bodyRetentionDays,
                      updatedAt: sql`now()`,
                    })
                    .where(eq(organizations.id, organizationId))
                    .returning(ORGANIZATION_COLUMNS)
                    .pipe(Effect.orDie);

                  if (row === undefined) {
                    return yield* new OrganizationNotFound();
                  }

                  const ownBillingAccount = yield* isOwnBillingAccount(
                    row.billingAccountId,
                    actorId
                  );

                  return yield* decodeOrganizationRow({
                    ...row,
                    ownBillingAccount,
                    role,
                  }).pipe(Effect.orDie);
                }
              )
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updatePreferenceCenterSettings: ({
        preferenceCenterShowBrandLogo,
        preferenceCenterShowFrequency,
        snoozePresetsDays,
      }) =>
        Effect.gen(function* updatePreferenceCenterSettings() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const normalizedPresets = [...new Set(snoozePresetsDays)].toSorted(
            (left, right) => left - right
          );

          return yield* db
            .transaction(() =>
              Effect.gen(
                function* updatePreferenceCenterSettingsInsideTransaction() {
                  // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                  const { role } = yield* requireActingRole(
                    db,
                    organizationId,
                    actorId,
                    "admin",
                    "no key update"
                  );

                  const [row] = yield* db
                    .update(organizations)
                    .set({
                      preferenceCenterShowBrandLogo,
                      preferenceCenterShowFrequency,
                      snoozePresetsDays: normalizedPresets,
                      updatedAt: sql`now()`,
                    })
                    .where(eq(organizations.id, organizationId))
                    .returning(ORGANIZATION_COLUMNS)
                    .pipe(Effect.orDie);

                  if (row === undefined) {
                    return yield* new OrganizationNotFound();
                  }

                  const ownBillingAccount = yield* isOwnBillingAccount(
                    row.billingAccountId,
                    actorId
                  );

                  return yield* decodeOrganizationRow({
                    ...row,
                    ownBillingAccount,
                    role,
                  }).pipe(Effect.orDie);
                }
              )
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      brandKitState: Effect.gen(function* readBrandKitState() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({
            brandKit: organizations.brandKit,
            name: organizations.name,
          })
          .from(organizations)
          .where(
            and(
              eq(organizations.id, organizationId),
              isNull(organizations.deletingAt)
            )
          )
          .limit(1)
          .pipe(Effect.orDie);

        if (row === undefined) {
          return Option.none();
        }

        const brandKit =
          row.brandKit === null
            ? null
            : yield* decodeBrandKit(row.brandKit).pipe(Effect.orDie);

        return Option.some({ brandKit, name: row.name });
      }),

      updateBrandKit: (brandKit) =>
        Effect.gen(function* updateOrganizationBrandKit() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const encodedBrandKit =
            brandKit === null
              ? null
              : yield* encodeBrandKit(brandKit).pipe(Effect.orDie);

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateBrandKitInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({
                    brandKit: encodedBrandKit,
                    updatedAt: sql`now()`,
                  })
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  row.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...row,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updatePublicArchiveSettings: ({ description, enabled, slug, title }) =>
        Effect.gen(function* updatePublicArchiveSettings() {
          if (enabled && slug === null) {
            return yield* new ArchiveSlugRequired();
          }

          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const normalizedSlug = slug === null ? null : slug.toLowerCase();

          return yield* db
            .transaction(() =>
              Effect.gen(
                function* updatePublicArchiveSettingsInsideTransaction() {
                  // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                  const { role } = yield* requireActingRole(
                    db,
                    organizationId,
                    actorId,
                    "admin",
                    "no key update"
                  );

                  const [row] = yield* db
                    .update(organizations)
                    .set({
                      publicArchiveDescription: description,
                      publicArchiveEnabled: enabled,
                      publicArchiveSlug: normalizedSlug,
                      publicArchiveTitle: title,
                      updatedAt: sql`now()`,
                    })
                    .where(eq(organizations.id, organizationId))
                    .returning(ORGANIZATION_COLUMNS)
                    .pipe(
                      Effect.catch((error) =>
                        isUniqueConstraintViolation(
                          error,
                          "organizations_public_archive_slug_key"
                        )
                          ? Effect.fail(new ArchiveSlugTaken())
                          : Effect.die(error)
                      )
                    );

                  if (row === undefined) {
                    return yield* new OrganizationNotFound();
                  }

                  const ownBillingAccount = yield* isOwnBillingAccount(
                    row.billingAccountId,
                    actorId
                  );

                  return yield* decodeOrganizationRow({
                    ...row,
                    ownBillingAccount,
                    role,
                  }).pipe(Effect.orDie);
                }
              )
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updateTrackingDomain: (trackingDomain) =>
        Effect.gen(function* updateTrackingDomain() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateTrackingDomainInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                if (trackingDomain !== null) {
                  // WARNING: serialize cross-column uniqueness between `tracking_domain` and `public_pages_domain` across all Organizations under READ COMMITTED.
                  yield* db
                    .execute(
                      sql`select pg_advisory_xact_lock(hashtextextended(${`org-domain:${trackingDomain}`}, 0))`
                    )
                    .pipe(Effect.orDie);
                }

                const [existing] = yield* db
                  .select({
                    publicPagesDomain: organizations.publicPagesDomain,
                    trackingDomain: organizations.trackingDomain,
                  })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new OrganizationNotFound();
                }

                if (trackingDomain !== null) {
                  if (existing.publicPagesDomain === trackingDomain) {
                    return yield* new TrackingDomainUnavailable();
                  }

                  const [conflict] = yield* db
                    .select({ id: organizations.id })
                    .from(organizations)
                    .where(
                      and(
                        ne(organizations.id, organizationId),
                        or(
                          eq(organizations.trackingDomain, trackingDomain),
                          eq(organizations.publicPagesDomain, trackingDomain)
                        )
                      )
                    )
                    .limit(1)
                    .pipe(Effect.orDie);

                  if (conflict !== undefined) {
                    return yield* new TrackingDomainUnavailable();
                  }
                }

                const changed =
                  trackingDomain === null ||
                  existing.trackingDomain !== trackingDomain;

                const [row] = yield* db
                  .update(organizations)
                  .set(
                    changed
                      ? {
                          trackingDomain,
                          trackingDomainLastCheck: null,
                          trackingDomainVerifiedAt: null,
                          updatedAt: sql`now()`,
                        }
                      : { trackingDomain, updatedAt: sql`now()` }
                  )
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(
                    Effect.catch((error) =>
                      isUniqueConstraintViolation(
                        error,
                        "organizations_tracking_domain_unique"
                      ) ||
                      isCheckConstraintViolation(
                        error,
                        "organizations_public_pages_domain_distinct_check"
                      )
                        ? Effect.fail(new TrackingDomainUnavailable())
                        : Effect.die(error)
                    )
                  );

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  row.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...row,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updatePublicPagesDomain: (publicPagesDomain) =>
        Effect.gen(function* updatePublicPagesDomain() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updatePublicPagesDomainInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                if (publicPagesDomain !== null) {
                  // WARNING: serialize cross-column uniqueness between `tracking_domain` and `public_pages_domain` across all Organizations under READ COMMITTED.
                  yield* db
                    .execute(
                      sql`select pg_advisory_xact_lock(hashtextextended(${`org-domain:${publicPagesDomain}`}, 0))`
                    )
                    .pipe(Effect.orDie);
                }

                const [existing] = yield* db
                  .select({
                    publicPagesDomain: organizations.publicPagesDomain,
                    trackingDomain: organizations.trackingDomain,
                  })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new OrganizationNotFound();
                }

                if (publicPagesDomain !== null) {
                  if (existing.trackingDomain === publicPagesDomain) {
                    return yield* new PublicPagesDomainMatchesTrackingDomain();
                  }

                  const [conflict] = yield* db
                    .select({ id: organizations.id })
                    .from(organizations)
                    .where(
                      and(
                        ne(organizations.id, organizationId),
                        or(
                          eq(organizations.trackingDomain, publicPagesDomain),
                          eq(organizations.publicPagesDomain, publicPagesDomain)
                        )
                      )
                    )
                    .limit(1)
                    .pipe(Effect.orDie);

                  if (conflict !== undefined) {
                    return yield* new PublicPagesDomainUnavailable();
                  }
                }

                const changed =
                  publicPagesDomain === null ||
                  existing.publicPagesDomain !== publicPagesDomain;

                const [row] = yield* db
                  .update(organizations)
                  .set(
                    changed
                      ? {
                          publicPagesDomain,
                          publicPagesDomainLastCheck: null,
                          publicPagesDomainVerifiedAt: null,
                          updatedAt: sql`now()`,
                        }
                      : { publicPagesDomain, updatedAt: sql`now()` }
                  )
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(
                    Effect.catch((error) => {
                      if (
                        isCheckConstraintViolation(
                          error,
                          "organizations_public_pages_domain_distinct_check"
                        )
                      ) {
                        return Effect.fail<
                          | PublicPagesDomainMatchesTrackingDomain
                          | PublicPagesDomainUnavailable
                        >(new PublicPagesDomainMatchesTrackingDomain());
                      }

                      if (
                        isUniqueConstraintViolation(
                          error,
                          "organizations_public_pages_domain_unique"
                        )
                      ) {
                        return Effect.fail<
                          | PublicPagesDomainMatchesTrackingDomain
                          | PublicPagesDomainUnavailable
                        >(new PublicPagesDomainUnavailable());
                      }

                      return Effect.die(error);
                    })
                  );

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  row.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...row,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      savePublicPagesDomainCheck: (expectedDomain, check) =>
        Effect.gen(function* savePublicPagesDomainCheck() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const encodedCheck = yield* encodeTrackingDomainCheck(check).pipe(
            Effect.orDie
          );

          const checkedAt = DateTime.formatIso(check.checkedAt);

          const verifiedAt =
            check.status === "verified"
              ? DateTime.toDate(check.checkedAt)
              : null;

          return yield* db
            .transaction(() =>
              Effect.gen(function* savePublicPagesCheckInsideTransaction() {
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [updated] = yield* db
                  .update(organizations)
                  .set({
                    publicPagesDomainLastCheck: encodedCheck,
                    publicPagesDomainVerifiedAt: verifiedAt,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(organizations.id, organizationId),
                      eq(organizations.publicPagesDomain, expectedDomain),
                      sql`(${organizations.publicPagesDomainLastCheck} is null or (${organizations.publicPagesDomainLastCheck}->>'checkedAt')::timestamptz <= ${checkedAt}::timestamptz)`
                    )
                  )
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (updated !== undefined) {
                  const ownBillingAccount = yield* isOwnBillingAccount(
                    updated.billingAccountId,
                    actorId
                  );

                  return yield* decodeOrganizationRow({
                    ...updated,
                    ownBillingAccount,
                    role,
                  }).pipe(Effect.orDie);
                }

                const [current] = yield* db
                  .select(ORGANIZATION_COLUMNS)
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .pipe(Effect.orDie);

                if (current === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  current.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...current,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      saveTrackingDomainCheck: (expectedDomain, check) =>
        Effect.gen(function* saveTrackingDomainCheck() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const encodedCheck = yield* encodeTrackingDomainCheck(check).pipe(
            Effect.orDie
          );

          const checkedAt = DateTime.formatIso(check.checkedAt);

          const verifiedAt =
            check.status === "verified"
              ? DateTime.toDate(check.checkedAt)
              : null;

          return yield* db
            .transaction(() =>
              Effect.gen(function* saveTrackingCheckInsideTransaction() {
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [updated] = yield* db
                  .update(organizations)
                  .set({
                    trackingDomainLastCheck: encodedCheck,
                    trackingDomainVerifiedAt: verifiedAt,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(organizations.id, organizationId),
                      eq(organizations.trackingDomain, expectedDomain),
                      sql`(${organizations.trackingDomainLastCheck} is null or (${organizations.trackingDomainLastCheck}->>'checkedAt')::timestamptz <= ${checkedAt}::timestamptz)`
                    )
                  )
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (updated !== undefined) {
                  const ownBillingAccount = yield* isOwnBillingAccount(
                    updated.billingAccountId,
                    actorId
                  );

                  return yield* decodeOrganizationRow({
                    ...updated,
                    ownBillingAccount,
                    role,
                  }).pipe(Effect.orDie);
                }

                const [current] = yield* db
                  .select(ORGANIZATION_COLUMNS)
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .pipe(Effect.orDie);

                if (current === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  current.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...current,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      isVerifiedTrackingDomainAllowed: (hostname) =>
        db
          .select({ id: organizations.id })
          .from(organizations)
          .where(
            and(
              isNull(organizations.suspendedAt),
              or(
                and(
                  eq(organizations.trackingDomain, hostname),
                  isNotNull(organizations.trackingDomainVerifiedAt)
                ),
                and(
                  eq(organizations.publicPagesDomain, hostname),
                  isNotNull(organizations.publicPagesDomainVerifiedAt)
                )
              )
            )
          )
          .limit(1)
          .pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie
          ),

      listVerifiedTrackingDomains: (limit) =>
        db
          .execute<{ readonly domain: string }>(sql`
            select domain from (
              select ${organizations.trackingDomain} as domain
              from ${organizations}
              where ${organizations.trackingDomain} is not null
                and ${organizations.trackingDomainVerifiedAt} is not null
                and ${organizations.suspendedAt} is null
              union all
              select ${organizations.publicPagesDomain} as domain
              from ${organizations}
              where ${organizations.publicPagesDomain} is not null
                and ${organizations.publicPagesDomainVerifiedAt} is not null
                and ${organizations.suspendedAt} is null
            ) as allowed_domains
            limit ${limit}
          `)
          .pipe(
            Effect.map(({ rows }) => rows.map((row) => row.domain)),
            Effect.orDie
          ),

      findActiveOrganizationByPublicPagesDomain: (hostname) =>
        db
          .select({ id: organizations.id })
          .from(organizations)
          .where(
            and(
              eq(organizations.publicPagesDomain, hostname),
              isNotNull(organizations.publicPagesDomainVerifiedAt),
              isNull(organizations.suspendedAt)
            )
          )
          .limit(1)
          .pipe(
            Effect.map(([row]) =>
              row === undefined
                ? Option.none()
                : Option.some(OrganizationIdSchema.make(row.id))
            ),
            Effect.orDie
          ),

      lookupPublicPagesDomainHost: (hostname) =>
        db
          .select({
            id: organizations.id,
            suspendedAt: organizations.suspendedAt,
            verifiedAt: organizations.publicPagesDomainVerifiedAt,
          })
          .from(organizations)
          .where(eq(organizations.publicPagesDomain, hostname))
          .limit(1)
          .pipe(
            Effect.map(([row]) => {
              if (row === undefined) {
                return { kind: "none" as const };
              }

              if (row.verifiedAt === null || row.suspendedAt !== null) {
                return { kind: "inactive" as const };
              }

              return {
                kind: "active" as const,
                organizationId: OrganizationIdSchema.make(row.id),
              };
            }),
            Effect.orDie
          ),

      listPublicPagesDomains: (limit) =>
        db
          .select({
            domain: organizations.publicPagesDomain,
            id: organizations.id,
            suspendedAt: organizations.suspendedAt,
            verifiedAt: organizations.publicPagesDomainVerifiedAt,
          })
          .from(organizations)
          .where(isNotNull(organizations.publicPagesDomain))
          .orderBy(asc(organizations.publicPagesDomain))
          .limit(limit)
          .pipe(
            Effect.map((rows) => {
              const entries: PublicPagesDomainSnapshotEntry[] = [];

              for (const row of rows) {
                if (row.domain === null) {
                  continue;
                }

                entries.push(
                  row.verifiedAt === null || row.suspendedAt !== null
                    ? { domain: row.domain, lookup: { kind: "inactive" } }
                    : {
                        domain: row.domain,
                        lookup: {
                          kind: "active",
                          organizationId: OrganizationIdSchema.make(row.id),
                        },
                      }
                );
              }

              return entries;
            }),
            Effect.orDie
          ),

      addressCheckSettings: Effect.gen(
        function* currentOrganizationAddressCheckSettings() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              addressCheckSettings: organizations.addressCheckSettings,
            })
            .from(organizations)
            .where(
              and(
                eq(organizations.id, organizationId),
                isNull(organizations.deletingAt)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OrganizationNotFound();
          }

          return yield* decodeAddressCheckSettings(
            row.addressCheckSettings
          ).pipe(Effect.orDie);
        }
      ),

      updateAddressCheckSettings: (settings) =>
        Effect.gen(function* updateOrganizationAddressCheckSettings() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateSettingsInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({
                    addressCheckSettings: {
                      disposableImport: settings.disposableImport,
                      disposableSignup: settings.disposableSignup,
                      mx: settings.mx,
                      role: settings.role,
                    },
                    updatedAt: sql`now()`,
                  })
                  .where(eq(organizations.id, organizationId))
                  .returning({
                    addressCheckSettings: organizations.addressCheckSettings,
                  })
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                return yield* decodeAddressCheckSettings(
                  row.addressCheckSettings
                ).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      trackingDomain: Effect.gen(function* currentOrganizationTrackingDomain() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({
            trackingDomain: organizations.trackingDomain,
            trackingDomainVerifiedAt: organizations.trackingDomainVerifiedAt,
          })
          .from(organizations)
          .where(
            and(
              eq(organizations.id, organizationId),
              isNull(organizations.deletingAt)
            )
          );

        return row === undefined
          ? Option.none()
          : Option.some({
              domain: row.trackingDomain,
              verifiedAt: toNullableUtc(row.trackingDomainVerifiedAt),
            });
      }).pipe(Effect.orDie),

      publicPagesDomain: Effect.gen(
        function* currentOrganizationPublicPagesDomain() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              publicPagesDomain: organizations.publicPagesDomain,
              publicPagesDomainVerifiedAt:
                organizations.publicPagesDomainVerifiedAt,
            })
            .from(organizations)
            .where(
              and(
                eq(organizations.id, organizationId),
                isNull(organizations.deletingAt)
              )
            );

          return row === undefined
            ? Option.none()
            : Option.some({
                domain: row.publicPagesDomain,
                verifiedAt: toNullableUtc(row.publicPagesDomainVerifiedAt),
              });
        }
      ).pipe(Effect.orDie),

      isSuspended: Effect.gen(function* currentOrganizationIsSuspended() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({ suspendedAt: organizations.suspendedAt })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return row !== undefined && row.suspendedAt !== null;
      }).pipe(Effect.orDie),

      listAll: db
        .select({
          createdAt: organizations.createdAt,
          id: organizations.id,
          name: organizations.name,
          postalAddress: organizations.postalAddress,
          suspendedAt: organizations.suspendedAt,
          suspendedReason: organizations.suspendedReason,
          trackingDomain: organizations.trackingDomain,
        })
        .from(organizations)
        .where(isNull(organizations.deletingAt))
        .orderBy(desc(organizations.createdAt), desc(organizations.id))
        .pipe(
          Effect.flatMap(
            Effect.forEach((row) =>
              decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              })
            )
          ),
          Effect.orDie
        ),

      suspend: (organizationId, reason) =>
        db
          .transaction(() =>
            Effect.gen(function* suspendOrganizationRow() {
              const [existing] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(
                  and(
                    eq(organizations.id, organizationId),
                    isNull(organizations.deletingAt)
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new OrganizationNotFound();
              }

              const wasSuspended = existing.suspendedAt !== null;

              const [row] = yield* db
                .update(organizations)
                .set({
                  suspendedAt: sql`now()`,
                  suspendedReason: reason,
                  updatedAt: sql`now()`,
                })
                .where(eq(organizations.id, organizationId))
                .returning({
                  createdAt: organizations.createdAt,
                  id: organizations.id,
                  name: organizations.name,
                  postalAddress: organizations.postalAddress,
                  suspendedAt: organizations.suspendedAt,
                  suspendedReason: organizations.suspendedReason,
                  trackingDomain: organizations.trackingDomain,
                })
                .pipe(Effect.orDie);

              if (row === undefined) {
                return yield* new OrganizationNotFound();
              }

              yield* db
                .update(campaigns)
                .set({
                  snapshotCursorContactId: sql`case when ${campaigns.status} = 'preparing' then null else ${campaigns.snapshotCursorContactId} end`,
                  status: sql`case when ${campaigns.status} = 'preparing' then 'cancelled' else 'paused' end`,
                  updatedAt: sql`now()`,
                })
                .where(
                  and(
                    eq(campaigns.organizationId, organizationId),
                    inArray(campaigns.status, ["preparing", "sending"])
                  )
                )
                .pipe(Effect.orDie);

              yield* db
                .update(automations)
                .set({ status: "paused", updatedAt: sql`now()` })
                .where(
                  and(
                    eq(automations.organizationId, organizationId),
                    eq(automations.status, "active")
                  )
                )
                .pipe(Effect.orDie);

              yield* db
                .execute(sql`
                  update automation_runs
                  set status = 'paused', updated_at = now()
                  where organization_id = ${organizationId}
                    and status in ('waiting', 'running')
                `)
                .pipe(Effect.orDie);

              const organization = yield* decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              }).pipe(Effect.orDie);

              return { changed: !wasSuspended, organization };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      unsuspend: (organizationId) =>
        db
          .transaction(() =>
            Effect.gen(function* unsuspendOrganizationRow() {
              const [existing] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(
                  and(
                    eq(organizations.id, organizationId),
                    isNull(organizations.deletingAt)
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new OrganizationNotFound();
              }

              const wasSuspended = existing.suspendedAt !== null;

              const [row] = yield* db
                .update(organizations)
                .set({
                  suspendedAt: null,
                  suspendedReason: null,
                  updatedAt: sql`now()`,
                })
                .where(eq(organizations.id, organizationId))
                .returning({
                  createdAt: organizations.createdAt,
                  id: organizations.id,
                  name: organizations.name,
                  postalAddress: organizations.postalAddress,
                  suspendedAt: organizations.suspendedAt,
                  suspendedReason: organizations.suspendedReason,
                  trackingDomain: organizations.trackingDomain,
                })
                .pipe(Effect.orDie);

              if (row === undefined) {
                return yield* new OrganizationNotFound();
              }

              const organization = yield* decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              }).pipe(Effect.orDie);

              return { changed: wasSuspended, organization };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      accessOf: (user, organization, options) =>
        Effect.gen(function* lookupOrganizationAccess() {
          if (options?.checkBillingReadOnly) {
            const [row] = yield* db
              .select({
                billingExtraOrganizations: billingAccounts.extraOrganizations,
                billingId: billingAccounts.id,
                billingPlan: billingAccounts.plan,
                billingStatus: billingAccounts.status,
                organizationName: organizations.name,
                rankIndex: sql<number>`case when ${billingAccounts.id} is null or ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
                  select count(*)::int
                  from organizations as sibling
                  where sibling.billing_account_id = ${organizations.billingAccountId}
                    and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
                ) end`,
                requireTwoFactor: organizations.requireTwoFactor,
                role: members.role,
                suspendedAt: organizations.suspendedAt,
                twoFactorEnabled: users.twoFactorEnabled,
              })
              .from(members)
              .innerJoin(users, eq(users.id, members.userId))
              .innerJoin(
                organizations,
                eq(organizations.id, members.organizationId)
              )
              .leftJoin(
                billingAccounts,
                eq(billingAccounts.id, organizations.billingAccountId)
              )
              .where(
                and(
                  eq(members.userId, user),
                  eq(members.organizationId, organization),
                  isNull(organizations.deletingAt)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (row === undefined) {
              return Option.none();
            }

            const role = yield* decodeRole(row.role).pipe(Effect.orDie);
            const suspended = row.suspendedAt !== null;

            const billingAccountId =
              row.billingId === null
                ? null
                : BillingAccountIdSchema.make(row.billingId);

            if (row.billingId === null || row.billingStatus === null) {
              return Option.some({
                billingAccountId,
                billingReadOnly: false,
                organizationName: row.organizationName,
                requireTwoFactor: row.requireTwoFactor,
                role,
                suspended,
                twoFactorEnabled: row.twoFactorEnabled,
              });
            }

            if (row.billingStatus === "read_only") {
              return Option.some({
                billingAccountId,
                billingReadOnly: true,
                organizationName: row.organizationName,
                requireTwoFactor: row.requireTwoFactor,
                role,
                suspended,
                twoFactorEnabled: row.twoFactorEnabled,
              });
            }

            const status = yield* decodeBillingStatus(row.billingStatus).pipe(
              Effect.orDie
            );

            if (status === "trialing" || status === "beta") {
              return Option.some({
                billingAccountId,
                billingReadOnly: false,
                organizationName: row.organizationName,
                requireTwoFactor: row.requireTwoFactor,
                role,
                suspended,
                twoFactorEnabled: row.twoFactorEnabled,
              });
            }

            const plan = yield* decodeBillingPlan(row.billingPlan).pipe(
              Effect.orDie
            );

            const limit = organizationLimitFor(
              plan,
              row.billingExtraOrganizations ?? 0,
              status
            );

            return Option.some({
              billingAccountId,
              billingReadOnly: Number(row.rankIndex) >= limit,
              organizationName: row.organizationName,
              requireTwoFactor: row.requireTwoFactor,
              role,
              suspended,
              twoFactorEnabled: row.twoFactorEnabled,
            });
          }

          const [row] = yield* db
            .select({
              billingAccountId: organizations.billingAccountId,
              organizationName: organizations.name,
              requireTwoFactor: organizations.requireTwoFactor,
              role: members.role,
              suspendedAt: organizations.suspendedAt,
              twoFactorEnabled: users.twoFactorEnabled,
            })
            .from(members)
            .innerJoin(users, eq(users.id, members.userId))
            .innerJoin(
              organizations,
              eq(organizations.id, members.organizationId)
            )
            .where(
              and(
                eq(members.userId, user),
                eq(members.organizationId, organization),
                isNull(organizations.deletingAt)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none();
          }

          const role = yield* decodeRole(row.role).pipe(Effect.orDie);

          return Option.some({
            billingAccountId:
              row.billingAccountId === null
                ? null
                : BillingAccountIdSchema.make(row.billingAccountId),
            organizationName: row.organizationName,
            requireTwoFactor: row.requireTwoFactor,
            role,
            suspended: row.suspendedAt !== null,
            twoFactorEnabled: row.twoFactorEnabled,
          });
        }),

      twoFactorPolicy: Effect.gen(function* readOrganizationTwoFactorPolicy() {
        const organizationId = yield* currentOrganizationId;

        const [orgRow] = yield* db
          .select({ requireTwoFactor: organizations.requireTwoFactor })
          .from(organizations)
          .where(
            and(
              eq(organizations.id, organizationId),
              isNull(organizations.deletingAt)
            )
          )
          .limit(1)
          .pipe(Effect.orDie);

        if (orgRow === undefined) {
          return yield* new OrganizationNotFound();
        }

        const [counts] = yield* db
          .select({
            enrolledMemberCount: sql<number>`count(*) filter (where ${users.twoFactorEnabled} = true)::int`,
            totalMemberCount: sql<number>`count(*)::int`,
          })
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(eq(members.organizationId, organizationId))
          .pipe(Effect.orDie);

        return yield* decodeOrganizationTwoFactorPolicy({
          enrolledMemberCount: counts?.enrolledMemberCount ?? 0,
          requireTwoFactor: orgRow.requireTwoFactor,
          totalMemberCount: counts?.totalMemberCount ?? 0,
        }).pipe(Effect.orDie);
      }),

      updateTwoFactorPolicy: (requireTwoFactor) =>
        Effect.gen(function* saveOrganizationTwoFactorPolicy() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateTwoFactorInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                if (requireTwoFactor) {
                  const [caller] = yield* db
                    .select({ twoFactorEnabled: users.twoFactorEnabled })
                    .from(users)
                    .where(eq(users.id, actorId))
                    .for("share")
                    .limit(1)
                    .pipe(Effect.orDie);

                  if (caller?.twoFactorEnabled !== true) {
                    return yield* new TwoFactorEnrollmentRequired({
                      detail:
                        "Enable two-factor authentication on your own account before requiring it for everyone.",
                    });
                  }

                  const [enrolledOwner] = yield* db
                    .select({ userId: members.userId })
                    .from(members)
                    .innerJoin(users, eq(users.id, members.userId))
                    .where(
                      and(
                        eq(members.organizationId, organizationId),
                        eq(members.role, "owner"),
                        eq(users.twoFactorEnabled, true)
                      )
                    )
                    .for("share", { of: users })
                    .limit(1)
                    .pipe(Effect.orDie);

                  if (enrolledOwner === undefined) {
                    return yield* new TwoFactorEnrollmentRequired({
                      detail:
                        "At least one organization owner must enable two-factor authentication before requiring it for everyone.",
                    });
                  }

                  const [billingOwner] = yield* db
                    .select({ twoFactorEnabled: users.twoFactorEnabled })
                    .from(organizations)
                    .innerJoin(
                      billingAccounts,
                      eq(billingAccounts.id, organizations.billingAccountId)
                    )
                    .innerJoin(users, eq(users.id, billingAccounts.ownerUserId))
                    .where(eq(organizations.id, organizationId))
                    .for("share", { of: users })
                    .limit(1)
                    .pipe(Effect.orDie);

                  if (
                    billingOwner !== undefined &&
                    billingOwner.twoFactorEnabled !== true
                  ) {
                    return yield* new TwoFactorEnrollmentRequired({
                      detail:
                        "The billing account owner must enable two-factor authentication before requiring it for this organization.",
                    });
                  }
                }

                const [before] = yield* db
                  .select({ requireTwoFactor: organizations.requireTwoFactor })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .limit(1)
                  .pipe(Effect.orDie);

                if (before === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const changed = before.requireTwoFactor !== requireTwoFactor;

                if (changed) {
                  yield* db
                    .update(organizations)
                    .set({ requireTwoFactor, updatedAt: sql`now()` })
                    .where(eq(organizations.id, organizationId))
                    .pipe(Effect.orDie);
                }

                const [counts] = yield* db
                  .select({
                    enrolledMemberCount: sql<number>`count(*) filter (where ${users.twoFactorEnabled} = true)::int`,
                    totalMemberCount: sql<number>`count(*)::int`,
                  })
                  .from(members)
                  .innerJoin(users, eq(users.id, members.userId))
                  .where(eq(members.organizationId, organizationId))
                  .pipe(Effect.orDie);

                const policy = yield* decodeOrganizationTwoFactorPolicy({
                  enrolledMemberCount: counts?.enrolledMemberCount ?? 0,
                  requireTwoFactor,
                  totalMemberCount: counts?.totalMemberCount ?? 0,
                }).pipe(Effect.orDie);

                return { changed, policy };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updateTrackingPrivacyProfile: (profile) =>
        Effect.gen(function* saveOrganizationTrackingPrivacyProfile() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateTrackingPrivacyInsideTx() {
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [updated] = yield* db
                  .update(organizations)
                  .set({
                    trackingPrivacyProfile: profile,
                    updatedAt: sql`now()`,
                  })
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const ownBillingAccount = yield* isOwnBillingAccount(
                  updated.billingAccountId,
                  actorId
                );

                return yield* decodeOrganizationRow({
                  ...updated,
                  ownBillingAccount,
                  role,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      roleOf: (user, organization) =>
        db
          .select({ role: members.role })
          .from(members)
          .innerJoin(
            organizations,
            eq(organizations.id, members.organizationId)
          )
          .where(
            and(
              eq(members.userId, user),
              eq(members.organizationId, organization),
              isNull(organizations.deletingAt)
            )
          )
          .pipe(
            Effect.flatMap(([row]) =>
              row === undefined
                ? Effect.succeed(Option.none())
                : decodeRole(row.role).pipe(Effect.map(Option.some))
            ),
            Effect.orDie
          ),

      ownerEmails: Effect.gen(function* currentOrganizationOwnerEmails() {
        const organizationId = yield* currentOrganizationId;

        const [organization] = yield* db
          .select({ name: organizations.name })
          .from(organizations)
          .where(
            and(
              eq(organizations.id, organizationId),
              isNull(organizations.deletingAt)
            )
          );

        if (organization === undefined) {
          return {
            organizationName: "",
            ownerEmails: [],
          };
        }

        const owners = yield* db
          .select({ email: users.email })
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(
            and(
              eq(members.organizationId, organizationId),
              eq(members.role, "owner")
            )
          )
          .orderBy(asc(members.createdAt), asc(members.id));

        return {
          organizationName: organization.name,
          ownerEmails: owners.map((row) => row.email),
        };
      }).pipe(Effect.orDie),

      ownerAlertTargetsForUser: (user) =>
        Effect.gen(function* userOrganizationOwnerAlertTargets() {
          const memberships = yield* db
            .select({
              organizationId: organizations.id,
              organizationName: organizations.name,
            })
            .from(members)
            .innerJoin(
              organizations,
              eq(organizations.id, members.organizationId)
            )
            .where(
              and(eq(members.userId, user), isNull(organizations.deletingAt))
            )
            .orderBy(asc(members.createdAt), asc(members.id));

          if (memberships.length === 0) {
            return [];
          }

          const organizationIds = memberships.map(
            (membership) => membership.organizationId
          );

          const owners = yield* db
            .select({
              email: users.email,
              organizationId: members.organizationId,
            })
            .from(members)
            .innerJoin(users, eq(users.id, members.userId))
            .where(
              and(
                inArray(members.organizationId, organizationIds),
                eq(members.role, "owner")
              )
            )
            .orderBy(asc(members.createdAt), asc(members.id));

          const emailsByOrg = new Map<string, string[]>();

          for (const owner of owners) {
            const list = emailsByOrg.get(owner.organizationId);

            if (list === undefined) {
              emailsByOrg.set(owner.organizationId, [owner.email]);
            } else {
              list.push(owner.email);
            }
          }

          return memberships.map((membership) => ({
            organizationName: membership.organizationName,
            ownerEmails: emailsByOrg.get(membership.organizationId) ?? [],
          }));
        }).pipe(Effect.orDie),

      remove: Effect.gen(function* removeOrganization() {
        const organizationId = yield* currentOrganizationId;
        const actorId = yield* currentUserId;

        const removed = yield* db
          .transaction(() =>
            Effect.gen(function* removeInsideTransaction() {
              const { organizationName } = yield* requireActingRole(
                db,
                organizationId,
                actorId,
                "owner",
                "no key update"
              );

              const owners = yield* db
                .select({ email: users.email })
                .from(members)
                .innerJoin(users, eq(users.id, members.userId))
                .where(
                  and(
                    eq(members.organizationId, organizationId),
                    eq(members.role, "owner")
                  )
                )
                .orderBy(asc(members.createdAt), asc(members.id))
                .pipe(Effect.orDie);

              yield* tombstoneOrganizationInTx(db, organizationId);

              return {
                imageKeys: EMPTY_IMAGE_KEYS,
                organizationName,
                ownerEmails: owners.map((row) => row.email),
              };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));

        evictOrganizationSuppressionHashKey(db, organizationId);

        return removed;
      }),

      removeAndEnqueue: (enqueuePurge) =>
        Effect.gen(function* removeAndEnqueueOrganization() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const removed = yield* db
            .transaction(() =>
              Effect.gen(function* removeAndEnqueueInsideTransaction() {
                const { organizationName } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "update"
                );

                const owners = yield* db
                  .select({ email: users.email })
                  .from(members)
                  .innerJoin(users, eq(users.id, members.userId))
                  .where(
                    and(
                      eq(members.organizationId, organizationId),
                      eq(members.role, "owner")
                    )
                  )
                  .orderBy(asc(members.createdAt), asc(members.id))
                  .pipe(Effect.orDie);

                yield* tombstoneOrganizationInTx(db, organizationId);
                yield* enqueuePurge;

                return {
                  imageKeys: EMPTY_IMAGE_KEYS,
                  organizationName,
                  ownerEmails: owners.map((row) => row.email),
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          evictOrganizationSuppressionHashKey(db, organizationId);

          return removed;
        }),

      purgeTombstonedBatch: (organizationId, options) =>
        purgeTombstonedOrganizationBatch(db, organizationId, options).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              evictOrganizationSuppressionHashKey(db, organizationId);
            })
          )
        ),

      listTombstonedOrganizationIds: (options) => {
        const limit = Math.max(1, options?.limit ?? 100);
        const after = options?.after;

        const whereClause =
          after === undefined
            ? isNotNull(organizations.deletingAt)
            : and(
                isNotNull(organizations.deletingAt),
                gt(organizations.id, after)
              );

        return db
          .select({ id: organizations.id })
          .from(organizations)
          .where(whereClause)
          .orderBy(asc(organizations.id))
          .limit(limit)
          .pipe(
            Effect.map((rows) =>
              rows.map((row) => OrganizationIdSchema.make(row.id))
            ),
            Effect.orDie
          );
      },
    };
  })
);
