import {
  CredentialCipher,
  currentOrganizationId,
  currentUserId,
  Integrations,
} from "@repo/core";
import type {
  AddressVerificationWithCredentials,
  ContactVerificationState,
  ContactVerificationTarget,
} from "@repo/core";
import type { OrganizationId } from "@repo/domain";
import {
  AddressFlagSchema,
  AddressVerificationIntegration,
  AddressVerificationSettingsSchema,
  AddressVerificationStatusSchema,
  AddressVerificationVendorSchema,
  ContactIdSchema,
  IntegrationApiKey,
  IntegrationIdSchema,
  IntegrationNotFound,
  InvalidIntegrationApiKey,
  newIntegrationId,
} from "@repo/domain";
import { and, eq, inArray, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import { contactEngagement, contacts, integrations } from "../schema.ts";

const ADDRESS_VERIFICATION_KIND = "address-verification";

const LOOKUP_CHUNK_SIZE = 1000;

const decodeIntegration = Schema.decodeUnknownEffect(
  AddressVerificationIntegration
);

const decodeSettings = Schema.decodeUnknownEffect(
  AddressVerificationSettingsSchema
);

const decodeVendor = Schema.decodeUnknownEffect(
  AddressVerificationVendorSchema
);

const decodeFlags = Schema.decodeUnknownSync(Schema.Array(AddressFlagSchema));

const decodeVerificationStatus = Schema.decodeUnknownSync(
  Schema.NullOr(AddressVerificationStatusSchema)
);

const StoredCredentialsJson = Schema.fromJsonString(
  Schema.Struct({
    apiKey: IntegrationApiKey,
  })
);

const encodeStoredCredentials = Schema.encodeEffect(StoredCredentialsJson);

const decodeStoredCredentials = Schema.decodeEffect(StoredCredentialsJson);

// WARNING: a Schema error quotes the value it failed on, here the API key; replace it before it can reach a log.
const withoutSecrets = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError(() => new Error("Integration credentials didn't convert")),
    Effect.orDie
  );

const sealedFor = (organization: OrganizationId, id: string) =>
  `integrations:${organization}:${id}`;

const integrationPublicColumns = {
  createdAt: integrations.createdAt,
  enabled: integrations.enabled,
  id: integrations.id,
  kind: integrations.kind,
  settings: integrations.settings,
  updatedAt: integrations.updatedAt,
  vendor: integrations.vendor,
};

interface PublicIntegrationRow {
  readonly createdAt: Date;
  readonly enabled: boolean;
  readonly id: string;
  readonly kind: string;
  readonly settings: unknown;
  readonly updatedAt: Date;
  readonly vendor: string;
}

const toPublicIntegration = (row: PublicIntegrationRow) =>
  decodeIntegration({
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    enabled: row.enabled,
    id: row.id,
    kind: row.kind,
    settings: row.settings,
    updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    vendor: row.vendor,
  }).pipe(Effect.orDie);

const optionalUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const sliceIntoChunks = <T>(items: readonly T[], size: number) => {
  const chunks: T[][] = [];

  for (let offset = 0; offset < items.length; offset += size) {
    chunks.push(items.slice(offset, offset + size));
  }

  return chunks;
};

/**
 * Customer-owned third-party Integrations in Postgres. API keys are sealed
 * under `CredentialCipher` bound to `integrations:<organization>:<id>`
 * (ADR 0009) and opened only by `withAddressVerificationCredentials`.
 */
export const IntegrationsLive = Layer.effect(
  Integrations,
  Effect.gen(function* integrationsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const sealApiKey = (
      organization: OrganizationId,
      id: string,
      apiKey: Redacted.Redacted<string>
    ) =>
      Effect.gen(function* sealIntegrationKey() {
        const json = yield* withoutSecrets(encodeStoredCredentials({ apiKey }));

        return yield* cipher.seal(
          Redacted.make(json),
          sealedFor(organization, id)
        );
      });

    return {
      connectAddressVerification: (input) =>
        Effect.gen(function* connectIntegration() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* upsertInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select({ id: integrations.id })
                  .from(integrations)
                  .where(
                    and(
                      eq(integrations.organizationId, organization),
                      eq(integrations.kind, ADDRESS_VERIFICATION_KIND)
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing !== undefined) {
                  const sealed = yield* sealApiKey(
                    organization,
                    existing.id,
                    input.apiKey
                  );

                  const [updated] = yield* db
                    .update(integrations)
                    .set({
                      credentialsKeyVersion: sealed.keyVersion,
                      credentialsSealed: sealed.value,
                      enabled: input.enabled,
                      settings: input.settings,
                      updatedAt: sql`now()`,
                      vendor: input.vendor,
                    })
                    .where(
                      and(
                        eq(integrations.organizationId, organization),
                        eq(integrations.id, existing.id)
                      )
                    )
                    .returning(integrationPublicColumns)
                    .pipe(Effect.orDie);

                  if (updated === undefined) {
                    return yield* Effect.die(
                      new Error("Updating integration returned no row")
                    );
                  }

                  return yield* toPublicIntegration(updated);
                }

                const id = yield* withRandom(newIntegrationId);

                const sealed = yield* sealApiKey(
                  organization,
                  id,
                  input.apiKey
                );

                const [created] = yield* db
                  .insert(integrations)
                  .values({
                    credentialsKeyVersion: sealed.keyVersion,
                    credentialsSealed: sealed.value,
                    enabled: input.enabled,
                    id,
                    kind: ADDRESS_VERIFICATION_KIND,
                    organizationId: organization,
                    settings: input.settings,
                    vendor: input.vendor,
                  })
                  .returning(integrationPublicColumns)
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* Effect.die(
                    new Error("Inserting integration returned no row")
                  );
                }

                return yield* toPublicIntegration(created);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      disconnectAddressVerification: Effect.gen(function* disconnect() {
        const organization = yield* currentOrganizationId;
        const actorId = yield* currentUserId;

        return yield* db
          .transaction(() =>
            Effect.gen(function* disconnectInsideTransaction() {
              yield* requireActingRole(
                db,
                organization,
                actorId,
                "admin",
                "no key update"
              );

              const deleted = yield* db
                .delete(integrations)
                .where(
                  and(
                    eq(integrations.organizationId, organization),
                    eq(integrations.kind, ADDRESS_VERIFICATION_KIND)
                  )
                )
                .returning({ id: integrations.id })
                .pipe(Effect.orDie);

              if (deleted.length === 0) {
                return yield* new IntegrationNotFound();
              }
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),

      findVerificationTarget: (contactId) =>
        Effect.gen(function* loadTarget() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              addressFlags: contacts.addressFlags,
              addressVerificationStatus: contacts.addressVerificationStatus,
              addressVerifiedAt: contacts.addressVerifiedAt,
              bouncedCount: contactEngagement.bouncedCount,
              email: contacts.email,
              id: contacts.id,
              sentCount: contactEngagement.sentCount,
            })
            .from(contacts)
            .leftJoin(
              contactEngagement,
              and(
                eq(contactEngagement.organizationId, contacts.organizationId),
                eq(contactEngagement.contactId, contacts.id)
              )
            )
            .where(
              and(
                eq(contacts.organizationId, organization),
                eq(contacts.id, contactId)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none<ContactVerificationTarget>();
          }

          return Option.some<ContactVerificationTarget>({
            addressFlags: decodeFlags(row.addressFlags),
            addressVerificationStatus: decodeVerificationStatus(
              row.addressVerificationStatus
            ),
            addressVerifiedAt: optionalUtc(row.addressVerifiedAt),
            bouncedCount: row.bouncedCount ?? 0,
            email: row.email,
            id: ContactIdSchema.make(row.id),
            sentCount: row.sentCount ?? 0,
          });
        }),

      getAddressVerification: Effect.gen(function* readIntegration() {
        const organization = yield* currentOrganizationId;

        const [row] = yield* db
          .select(integrationPublicColumns)
          .from(integrations)
          .where(
            and(
              eq(integrations.organizationId, organization),
              eq(integrations.kind, ADDRESS_VERIFICATION_KIND)
            )
          )
          .pipe(Effect.orDie);

        if (row === undefined) {
          return Option.none();
        }

        return Option.some(yield* toPublicIntegration(row));
      }),

      loadVerificationStates: (lowerEmails) =>
        Effect.gen(function* readStates() {
          const organization = yield* currentOrganizationId;
          const states = new Map<string, ContactVerificationState>();

          if (lowerEmails.length === 0) {
            return states;
          }

          for (const chunk of sliceIntoChunks(lowerEmails, LOOKUP_CHUNK_SIZE)) {
            const rows = yield* db
              .select({
                addressVerificationStatus: contacts.addressVerificationStatus,
                addressVerifiedAt: contacts.addressVerifiedAt,
                bouncedCount: contactEngagement.bouncedCount,
                lowerEmail: sql<string>`lower(${contacts.email})`,
                sentCount: contactEngagement.sentCount,
              })
              .from(contacts)
              .leftJoin(
                contactEngagement,
                and(
                  eq(contactEngagement.organizationId, contacts.organizationId),
                  eq(contactEngagement.contactId, contacts.id)
                )
              )
              .where(
                and(
                  eq(contacts.organizationId, organization),
                  inArray(sql`lower(${contacts.email})`, chunk)
                )
              )
              .pipe(Effect.orDie);

            for (const row of rows) {
              states.set(row.lowerEmail, {
                addressVerificationStatus: decodeVerificationStatus(
                  row.addressVerificationStatus
                ),
                addressVerifiedAt: optionalUtc(row.addressVerifiedAt),
                bouncedCount: row.bouncedCount ?? 0,
                sentCount: row.sentCount ?? 0,
              });
            }
          }

          return states;
        }),

      recordVerificationResult: (input) =>
        Effect.gen(function* persistVerdict() {
          const organization = yield* currentOrganizationId;

          yield* db
            .update(contacts)
            .set({
              addressFlags: [...input.addressFlags],
              addressVerificationStatus: input.status,
              addressVerifiedAt: DateTime.toDateUtc(input.verifiedAt),
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(contacts.organizationId, organization),
                eq(contacts.id, input.contactId),
                sql`lower(${contacts.email}) = lower(${input.expectedEmail})`
              )
            )
            .pipe(Effect.orDie);
        }),

      updateAddressVerification: (input) =>
        Effect.gen(function* updateIntegration() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select({
                    enabled: integrations.enabled,
                    id: integrations.id,
                    settings: integrations.settings,
                    vendor: integrations.vendor,
                  })
                  .from(integrations)
                  .where(
                    and(
                      eq(integrations.organizationId, organization),
                      eq(integrations.kind, ADDRESS_VERIFICATION_KIND)
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new IntegrationNotFound();
                }

                if (
                  input.apiKey !== undefined &&
                  input.expectedVendor !== undefined &&
                  existing.vendor !== input.expectedVendor
                ) {
                  return yield* new InvalidIntegrationApiKey({
                    detail:
                      "The address verification provider changed while validating the new API key. Please try again.",
                  });
                }

                const sealed =
                  input.apiKey === undefined
                    ? undefined
                    : yield* sealApiKey(
                        organization,
                        existing.id,
                        input.apiKey
                      );

                interface IntegrationUpdateRow {
                  credentialsKeyVersion?: number;
                  credentialsSealed?: string;
                  enabled?: boolean;
                  settings?: unknown;
                  updatedAt: ReturnType<typeof sql>;
                }

                const updates: IntegrationUpdateRow = {
                  updatedAt: sql`now()`,
                };

                if (input.enabled !== undefined) {
                  updates.enabled = input.enabled;
                }

                if (input.settings !== undefined) {
                  updates.settings = input.settings;
                }

                if (sealed !== undefined) {
                  updates.credentialsKeyVersion = sealed.keyVersion;
                  updates.credentialsSealed = sealed.value;
                }

                const [updated] = yield* db
                  .update(integrations)
                  .set(updates)
                  .where(
                    and(
                      eq(integrations.organizationId, organization),
                      eq(integrations.id, existing.id)
                    )
                  )
                  .returning(integrationPublicColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new IntegrationNotFound();
                }

                return yield* toPublicIntegration(updated);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      withAddressVerificationCredentials: Effect.gen(
        function* openIntegrationCredentials() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              credentialsKeyVersion: integrations.credentialsKeyVersion,
              credentialsSealed: integrations.credentialsSealed,
              enabled: integrations.enabled,
              id: integrations.id,
              settings: integrations.settings,
              vendor: integrations.vendor,
            })
            .from(integrations)
            .where(
              and(
                eq(integrations.organizationId, organization),
                eq(integrations.kind, ADDRESS_VERIFICATION_KIND)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none<AddressVerificationWithCredentials>();
          }

          const plaintext = yield* cipher.open(
            {
              keyVersion: row.credentialsKeyVersion,
              value: row.credentialsSealed,
            },
            sealedFor(organization, row.id)
          );

          const parsed = yield* withoutSecrets(
            decodeStoredCredentials(Redacted.value(plaintext))
          );

          const settings = yield* decodeSettings(row.settings).pipe(
            Effect.orDie
          );

          const vendor = yield* decodeVendor(row.vendor).pipe(Effect.orDie);

          return Option.some<AddressVerificationWithCredentials>({
            apiKey: parsed.apiKey,
            enabled: row.enabled,
            id: IntegrationIdSchema.make(row.id),
            settings,
            vendor,
          });
        }
      ),
    };
  })
);
