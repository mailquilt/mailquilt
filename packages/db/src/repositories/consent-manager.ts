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
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { contactConsentEvents, contacts, organizations } from "../schema.ts";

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
            .where(eq(organizations.id, organizationId))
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

      withdraw: (request, occurredAt) =>
        db
          .transaction(() =>
            Effect.gen(function* withdrawInsideTransaction() {
              const organizationId = yield* currentOrganizationId;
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
                      eq(
                        contactConsentEvents.consentManagerId,
                        consentManagerId
                      ),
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

              const sortedIds = [...candidateIds].toSorted();

              if (sortedIds.length === 0) {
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

              // WARNING: lock matched Contact rows in ascending ID order with FOR NO KEY UPDATE to prevent deadlocks with concurrent unsubscribe/preference writes.
              const lockedContacts = yield* db
                .select({
                  email: contacts.email,
                  id: contacts.id,
                  optedOutAt: contacts.optedOutAt,
                })
                .from(contacts)
                .where(
                  and(
                    eq(contacts.organizationId, organizationId),
                    inArray(contacts.id, sortedIds)
                  )
                )
                .orderBy(contacts.id)
                .for("no key update")
                .pipe(Effect.orDie);

              if (lockedContacts.length === 0) {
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

              const toOptOut = lockedContacts.filter(
                (contact) => contact.optedOutAt === null
              );

              const toOptOutIds = toOptOut.map((contact) => contact.id);
              const occurredDate = DateTime.toDateUtc(occurredAt);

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
                      occurredAt: occurredDate,
                      organizationId,
                      source: "consent-manager",
                      userAgent: null,
                    }))
                  )
                  .pipe(Effect.orDie);
              }

              const matchedIds = lockedContacts.map((contact) => contact.id);

              let withdrawnAt: DateTime.Utc | null = null;

              if (toOptOut.length > 0) {
                withdrawnAt = occurredAt;
              } else {
                const existingDates = lockedContacts
                  .map((contact) => contact.optedOutAt)
                  .filter((value): value is Date => value !== null)
                  .toSorted((a, b) => a.getTime() - b.getTime());

                const [first] = existingDates;

                withdrawnAt =
                  first === undefined ? null : DateTime.fromDateUnsafe(first);
              }

              return {
                newlyOptedOut: toOptOut.map((contact) => ({
                  email: contact.email,
                  id: ContactIdSchema.make(contact.id),
                })),
                receipt: new ConsentManagerWithdrawalReceipt({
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
                  status:
                    toOptOut.length > 0 ? "withdrawn" : "already_withdrawn",
                  withdrawnAt,
                }),
              };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
