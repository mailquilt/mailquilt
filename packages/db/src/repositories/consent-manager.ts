import {
  ConsentManager,
  consentManagerReceiptId,
  consentManagerSecretContext,
  CredentialCipher,
  currentOrganizationId,
  generateConsentManagerSecret,
} from "@repo/core";
import {
  ConsentManagerSecretStatus,
  ConsentManagerWithdrawalReceipt,
  ContactIdSchema,
} from "@repo/domain";
import type {
  ConsentManagerWithdrawalRequestValue,
  OrganizationId,
} from "@repo/domain";
import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  consentManagerWithdrawals,
  contactConsentEvents,
  contacts,
  organizations,
} from "../schema.ts";

const SealedSecretJson = Schema.Struct({
  keyVersion: Schema.Int,
  value: Schema.String,
});

const decodeSealedSecret = Schema.decodeUnknownOption(
  Schema.fromJsonString(SealedSecretJson)
);

const resolveSealedSecret = (ciphertext: string, keyVersion: number | null) => {
  if (ciphertext.trimStart().startsWith("{")) {
    return decodeSealedSecret(ciphertext);
  }

  if (keyVersion === null) {
    return Option.none();
  }

  return Option.some({ keyVersion, value: ciphertext });
};

interface MutableWithdrawalMetadata {
  reason?: string;
  withdrawalId?: string;
}

const buildWithdrawalMetadata = (
  request: ConsentManagerWithdrawalRequestValue
) => {
  if (request.reason === undefined && request.withdrawalId === undefined) {
    return null;
  }

  const metadata: MutableWithdrawalMetadata = {};

  if (request.reason !== undefined) {
    metadata.reason = request.reason;
  }

  if (request.withdrawalId !== undefined) {
    metadata.withdrawalId = request.withdrawalId;
  }

  return metadata;
};

const resolveCandidateContactIds = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  request: ConsentManagerWithdrawalRequestValue
) =>
  Effect.gen(function* loadCandidateIds() {
    const consentManagerId = request.consentManagerId ?? null;
    const externalRef = request.externalRef ?? null;
    const candidateIds = new Set<string>();

    if (consentManagerId !== null && externalRef !== null) {
      const refRows = yield* db
        .selectDistinct({ contactId: contactConsentEvents.contactId })
        .from(contactConsentEvents)
        .where(
          and(
            eq(contactConsentEvents.organizationId, organizationId),
            eq(contactConsentEvents.consentManagerId, consentManagerId),
            eq(contactConsentEvents.externalRef, externalRef),
            isNotNull(contactConsentEvents.consentManagerId),
            isNotNull(contactConsentEvents.externalRef)
          )
        )
        .pipe(Effect.orDie);

      for (const row of refRows) {
        candidateIds.add(row.contactId);
      }
    }

    if (request.email !== undefined) {
      const emailRows = yield* db
        .select({ id: contacts.id })
        .from(contacts)
        .where(
          and(
            eq(contacts.organizationId, organizationId),
            sql`lower(${contacts.email}) = lower(${request.email})`
          )
        )
        .pipe(Effect.orDie);

      for (const row of emailRows) {
        candidateIds.add(row.id);
      }
    }

    return [...candidateIds].toSorted();
  });

const lockMatchedContacts = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  sortedIds: readonly string[]
) => {
  if (sortedIds.length === 0) {
    return Effect.succeed<
      readonly {
        readonly email: string;
        readonly id: string;
        readonly optedOutAt: Date | null;
      }[]
    >([]);
  }

  // WARNING: lock matched Contact rows in ascending ID order with FOR NO KEY UPDATE to prevent deadlocks with concurrent unsubscribe/preference writes.
  return db
    .select({
      email: contacts.email,
      id: contacts.id,
      optedOutAt: contacts.optedOutAt,
    })
    .from(contacts)
    .where(
      and(
        eq(contacts.organizationId, organizationId),
        inArray(contacts.id, [...sortedIds])
      )
    )
    .orderBy(contacts.id)
    .for("no key update")
    .pipe(Effect.orDie);
};

const findExistingWithdrawalLedger = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  dedupeKey: string
) =>
  db
    .select({ occurredAt: consentManagerWithdrawals.occurredAt })
    .from(consentManagerWithdrawals)
    .where(
      and(
        eq(consentManagerWithdrawals.organizationId, organizationId),
        eq(consentManagerWithdrawals.withdrawalId, dedupeKey)
      )
    )
    .limit(1)
    .pipe(
      Effect.orDie,
      Effect.map(([row]) =>
        row === undefined
          ? Option.none<DateTime.Utc>()
          : Option.some(DateTime.fromDateUnsafe(row.occurredAt))
      )
    );

const claimWithdrawalLedger = (
  db: EffectPgDatabase,
  input: {
    readonly contactId: string | null;
    readonly dedupeKey: string;
    readonly occurredDate: Date;
    readonly organizationId: OrganizationId;
  }
) =>
  Effect.gen(function* tryInsertLedger() {
    const [inserted] = yield* db
      .insert(consentManagerWithdrawals)
      .values({
        contactId: input.contactId,
        occurredAt: input.occurredDate,
        organizationId: input.organizationId,
        withdrawalId: input.dedupeKey,
      })
      .onConflictDoNothing({
        target: [
          consentManagerWithdrawals.organizationId,
          consentManagerWithdrawals.withdrawalId,
        ],
      })
      .returning({ occurredAt: consentManagerWithdrawals.occurredAt })
      .pipe(Effect.orDie);

    if (inserted !== undefined) {
      return { alreadyRecorded: false as const };
    }

    const existing = yield* findExistingWithdrawalLedger(
      db,
      input.organizationId,
      input.dedupeKey
    );

    return {
      alreadyRecorded: true as const,
      withdrawnAt: Option.getOrNull(existing),
    };
  });

const loadNewerReconsentedContactIds = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  candidateIds: readonly string[],
  occurredDate: Date
) => {
  if (candidateIds.length === 0) {
    return Effect.succeed(new Set<string>());
  }

  return db
    .selectDistinct({ contactId: contactConsentEvents.contactId })
    .from(contactConsentEvents)
    .where(
      and(
        eq(contactConsentEvents.organizationId, organizationId),
        inArray(contactConsentEvents.contactId, [...candidateIds]),
        eq(contactConsentEvents.action, "opt_out_lifted"),
        gt(contactConsentEvents.occurredAt, occurredDate)
      )
    )
    .pipe(
      Effect.orDie,
      Effect.map((rows) => new Set(rows.map((row) => row.contactId)))
    );
};

const earliestOptedOutAt = (
  lockedContacts: readonly { readonly optedOutAt: Date | null }[]
) => {
  const existingDates: Date[] = [];

  for (const contact of lockedContacts) {
    if (contact.optedOutAt !== null) {
      existingDates.push(contact.optedOutAt);
    }
  }

  existingDates.sort((a, b) => a.getTime() - b.getTime());

  const [first] = existingDates;

  return first === undefined ? null : DateTime.fromDateUnsafe(first);
};

const resolveDatabaseNow = (db: EffectPgDatabase) =>
  db.execute<{ readonly now: Date }>(sql`select now() as now`).pipe(
    Effect.orDie,
    Effect.map(({ rows }) => rows[0]?.now ?? new Date())
  );

/**
 * Per-Organization Consent Manager webhook signing secret storage (sealed with
 * ADR 0009 row-bound AES-256-GCM) and idempotent withdrawal processing in
 * Postgres.
 */
export const ConsentManagerLive = Layer.effect(
  ConsentManager,
  Effect.gen(function* consentManagerRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    return {
      openSecret: (organizationId) =>
        Effect.gen(function* openCmSecret() {
          const [row] = yield* db
            .select({
              ciphertext: organizations.consentManagerSecretCiphertext,
              keyVersion: organizations.consentManagerSecretKeyVersion,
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

          if (row === undefined || row.ciphertext === null) {
            return Option.none<Redacted.Redacted<string>>();
          }

          const sealed = resolveSealedSecret(row.ciphertext, row.keyVersion);

          if (Option.isNone(sealed)) {
            return Option.none<Redacted.Redacted<string>>();
          }

          return yield* cipher
            .open(sealed.value, consentManagerSecretContext(organizationId))
            .pipe(
              Effect.map(Option.some),
              Effect.catchTag("CredentialsUnreadable", () =>
                Effect.succeed(Option.none<Redacted.Redacted<string>>())
              )
            );
        }),

      rotateSecret: Effect.gen(function* rotateCmSecret() {
        const organizationId = yield* currentOrganizationId;

        const generated = yield* generateConsentManagerSecret.pipe(
          Effect.provideService(SecureRandom.SecureRandom, random)
        );

        const sealed = yield* cipher.seal(
          Redacted.make(generated.secret),
          consentManagerSecretContext(organizationId)
        );

        yield* db
          .update(organizations)
          .set({
            consentManagerSecretCiphertext: sealed.value,
            consentManagerSecretKeyVersion: sealed.keyVersion,
            consentManagerSecretPrefix: generated.prefix,
            updatedAt: sql`now()`,
          })
          .where(eq(organizations.id, organizationId))
          .pipe(Effect.orDie);

        return generated;
      }),

      secretStatus: Effect.gen(function* readCmSecretStatus() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({
            prefix: organizations.consentManagerSecretPrefix,
          })
          .from(organizations)
          .where(eq(organizations.id, organizationId))
          .limit(1)
          .pipe(Effect.orDie);

        const prefix = row?.prefix ?? null;

        return new ConsentManagerSecretStatus({
          configured: prefix !== null,
          prefix,
        });
      }),

      withdraw: (request, occurredAt, options) =>
        db
          .transaction(() =>
            Effect.gen(function* withdrawInsideTransaction() {
              const organizationId = yield* currentOrganizationId;
              const consentManagerId = request.consentManagerId ?? null;
              const externalRef = request.externalRef ?? null;

              const [activeOrg] = yield* db
                .select({ id: organizations.id })
                .from(organizations)
                .where(
                  and(
                    eq(organizations.id, organizationId),
                    isNull(organizations.deletingAt)
                  )
                )
                .limit(1)
                .pipe(Effect.orDie);

              if (activeOrg === undefined) {
                return {
                  newlyOptedOut: [],
                  receipt: new ConsentManagerWithdrawalReceipt({
                    consentManagerId,
                    externalRef,
                    matchedCount: 0,
                    receiptId: consentManagerReceiptId({
                      consentManagerId,
                      contactIds: [],
                      externalRef,
                      organizationId,
                      withdrawalId: request.withdrawalId,
                    }),
                    status: "not_found",
                    withdrawnAt: null,
                  }),
                };
              }

              const occurredDate =
                occurredAt === null
                  ? yield* resolveDatabaseNow(db)
                  : DateTime.toDateUtc(occurredAt);

              const effectiveOccurredAt = DateTime.fromDateUnsafe(occurredDate);

              const dedupeKey =
                request.withdrawalId === undefined
                  ? options?.replayKey
                  : `id:${request.withdrawalId}`;

              const sortedIds = yield* resolveCandidateContactIds(
                db,
                organizationId,
                request
              );

              const lockedContacts = yield* lockMatchedContacts(
                db,
                organizationId,
                sortedIds
              );

              const matchedIds = lockedContacts.map((contact) => contact.id);

              const makeReceipt = (
                status: "already_withdrawn" | "not_found" | "withdrawn",
                withdrawnAt: DateTime.Utc | null
              ) =>
                new ConsentManagerWithdrawalReceipt({
                  consentManagerId,
                  externalRef,
                  matchedCount: lockedContacts.length,
                  receiptId: consentManagerReceiptId({
                    consentManagerId,
                    contactIds: matchedIds,
                    externalRef,
                    organizationId,
                    withdrawalId: request.withdrawalId,
                  }),
                  status,
                  withdrawnAt,
                });

              if (lockedContacts.length === 0) {
                if (dedupeKey !== undefined) {
                  const existing = yield* findExistingWithdrawalLedger(
                    db,
                    organizationId,
                    dedupeKey
                  );

                  if (Option.isSome(existing)) {
                    return {
                      newlyOptedOut: [],
                      receipt: makeReceipt("already_withdrawn", existing.value),
                    };
                  }
                }

                return {
                  newlyOptedOut: [],
                  receipt: makeReceipt("not_found", null),
                };
              }

              if (dedupeKey !== undefined) {
                const claimed = yield* claimWithdrawalLedger(db, {
                  contactId:
                    lockedContacts.length === 1
                      ? (lockedContacts[0]?.id ?? null)
                      : null,
                  dedupeKey,
                  occurredDate,
                  organizationId,
                });

                if (claimed.alreadyRecorded) {
                  return {
                    newlyOptedOut: [],
                    receipt: makeReceipt(
                      "already_withdrawn",
                      claimed.withdrawnAt
                    ),
                  };
                }
              }

              const activeCandidates = lockedContacts.filter(
                (contact) => contact.optedOutAt === null
              );

              const reconsentedIds =
                occurredAt === null
                  ? new Set<string>()
                  : yield* loadNewerReconsentedContactIds(
                      db,
                      organizationId,
                      activeCandidates.map((contact) => contact.id),
                      occurredDate
                    );

              const toOptOut = activeCandidates.filter(
                (contact) => !reconsentedIds.has(contact.id)
              );

              const toOptOutIds = toOptOut.map((contact) => contact.id);

              if (toOptOutIds.length > 0) {
                yield* db
                  .update(contacts)
                  .set({
                    optedOutAt: occurredDate,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(contacts.organizationId, organizationId),
                      inArray(contacts.id, toOptOutIds),
                      isNull(contacts.optedOutAt)
                    )
                  )
                  .pipe(Effect.orDie);

                const withdrawalMetadata = buildWithdrawalMetadata(request);

                yield* db
                  .insert(contactConsentEvents)
                  .values(
                    toOptOutIds.map((contactId) => ({
                      action: "opted_out",
                      consentManagerId,
                      contactId,
                      externalRef,
                      ipAddress: null,
                      listId: null,
                      metadata: withdrawalMetadata,
                      occurredAt: occurredDate,
                      organizationId,
                      source: "consent-manager",
                      userAgent: null,
                    }))
                  )
                  .pipe(Effect.orDie);
              }

              const withdrawnAt =
                toOptOut.length > 0
                  ? effectiveOccurredAt
                  : earliestOptedOutAt(lockedContacts);

              return {
                newlyOptedOut: toOptOut.map((contact) => ({
                  email: contact.email,
                  id: ContactIdSchema.make(contact.id),
                })),
                receipt: makeReceipt(
                  toOptOut.length > 0 ? "withdrawn" : "already_withdrawn",
                  withdrawnAt
                ),
              };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
