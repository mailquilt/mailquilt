import {
  CredentialCipher,
  currentOrganizationId,
  currentUserId,
  ProviderSetupSessions,
} from "@repo/core";
import type { StoredSetupSession } from "@repo/core";
import type { OrganizationId, ProviderSetupSessionId } from "@repo/domain";
import {
  newProviderConnectionId,
  newProviderSetupSessionId,
  ProviderConnectionIdSchema,
  ProviderSetupSessionIdSchema,
  SesAuthModeSchema,
  SesSetupSessionExpired,
  SesSetupSessionNotFound,
} from "@repo/domain";
import { and, eq, gt, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { Database } from "../database.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import { providerSetupSessions } from "../schema.ts";

const EXTERNAL_ID_BYTES = 24;

const PRUNE_BATCH_SIZE = 5000;

const MAX_PRUNE_CHUNKS_PER_RUN = 200;

const decodeSessionId = Schema.decodeUnknownEffect(
  ProviderSetupSessionIdSchema
);

const decodeConnectionId = Schema.decodeUnknownEffect(
  ProviderConnectionIdSchema
);

const decodeAuthMode = Schema.decodeUnknownEffect(SesAuthModeSchema);

type SessionRow = typeof providerSetupSessions.$inferSelect;

const sealedFor = (organization: OrganizationId, id: string) =>
  `provider_setup_sessions:${organization}:${id}`;

const inOrganization = (
  organization: OrganizationId,
  id: ProviderSetupSessionId
) =>
  and(
    eq(providerSetupSessions.organizationId, organization),
    eq(providerSetupSessions.id, id)
  );

/**
 * Guided Amazon SES setup sessions in Postgres (ADR 0023). Any server-issued
 * `ExternalId` is sealed under `CredentialCipher` bound to its row (ADR 0009).
 */
export const ProviderSetupSessionsLive = Layer.effect(
  ProviderSetupSessions,
  Effect.gen(function* setupSessionsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const toStored = (organization: OrganizationId, row: SessionRow) =>
      Effect.gen(function* decodeRow() {
        const id = yield* decodeSessionId(row.id);

        const providerConnectionId = yield* decodeConnectionId(
          row.providerConnectionId
        );

        const authMode = yield* decodeAuthMode(row.authMode);

        const externalId =
          row.externalIdSealed === null || row.externalIdKeyVersion === null
            ? Option.none()
            : Option.some(
                yield* cipher.open(
                  {
                    keyVersion: row.externalIdKeyVersion,
                    value: row.externalIdSealed,
                  },
                  sealedFor(organization, row.id)
                )
              );

        return {
          authMode,
          configurationSetName: row.configurationSetName,
          createdAt: DateTime.fromDateUnsafe(row.createdAt),
          expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
          externalId,
          id,
          providerConnectionId,
          region: row.region,
          snsConfirmedAt:
            row.snsConfirmedAt === null
              ? null
              : DateTime.fromDateUnsafe(row.snsConfirmedAt),
        } satisfies StoredSetupSession;
      }).pipe(Effect.orDie);

    return {
      consume: (id, now) =>
        Effect.gen(function* consumeSession() {
          const organization = yield* currentOrganizationId;

          const [removed] = yield* db
            .delete(providerSetupSessions)
            .where(
              and(
                inOrganization(organization, id),
                gt(providerSetupSessions.expiresAt, DateTime.toDateUtc(now))
              )
            )
            .returning()
            .pipe(Effect.orDie);

          if (removed !== undefined) {
            return yield* toStored(organization, removed);
          }

          const [existing] = yield* db
            .select({ id: providerSetupSessions.id })
            .from(providerSetupSessions)
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          return yield* existing === undefined
            ? new SesSetupSessionNotFound()
            : new SesSetupSessionExpired();
        }),

      create: (session) =>
        Effect.gen(function* createSession() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const id = yield* newProviderSetupSessionId.pipe(
            Effect.provideService(SecureRandom.SecureRandom, random)
          );

          const providerConnectionId = yield* newProviderConnectionId.pipe(
            Effect.provideService(SecureRandom.SecureRandom, random)
          );

          const externalId =
            session.authMode === "iam-role"
              ? Option.some(
                  Redacted.make(
                    `mq_ext_${Base64Url.encode(yield* random.randomBytes(EXTERNAL_ID_BYTES))}`
                  )
                )
              : Option.none<Redacted.Redacted<string>>();

          const sealed = Option.isSome(externalId)
            ? yield* cipher.seal(externalId.value, sealedFor(organization, id))
            : null;

          const created = yield* db
            .transaction(() =>
              Effect.gen(function* insertSessionInTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [inserted] = yield* db
                  .insert(providerSetupSessions)
                  .values({
                    authMode: session.authMode,
                    configurationSetName: session.configurationSetName,
                    expiresAt: DateTime.toDateUtc(session.expiresAt),
                    externalIdKeyVersion: sealed?.keyVersion ?? null,
                    externalIdSealed: sealed?.value ?? null,
                    id,
                    organizationId: organization,
                    provider: "ses",
                    providerConnectionId,
                    region: session.region,
                  })
                  .returning()
                  .pipe(Effect.orDie);

                return inserted;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          if (created === undefined) {
            return yield* Effect.die(
              new Error("Inserting a Provider Setup Session returned no row")
            );
          }

          return yield* toStored(organization, created);
        }),

      findActiveForWebhook: (providerConnectionId, now) =>
        Effect.gen(function* findForWebhook() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select()
            .from(providerSetupSessions)
            .where(
              and(
                eq(providerSetupSessions.organizationId, organization),
                eq(
                  providerSetupSessions.providerConnectionId,
                  providerConnectionId
                ),
                gt(providerSetupSessions.expiresAt, DateTime.toDateUtc(now))
              )
            )
            .pipe(Effect.orDie);

          return row === undefined
            ? Option.none()
            : Option.some(yield* toStored(organization, row));
        }),

      get: (id) =>
        Effect.gen(function* getSession() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select()
            .from(providerSetupSessions)
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new SesSetupSessionNotFound();
          }

          return yield* toStored(organization, row);
        }),

      markSnsConfirmed: (id, at) =>
        Effect.gen(function* markConfirmed() {
          const organization = yield* currentOrganizationId;

          yield* db
            .update(providerSetupSessions)
            .set({
              snsConfirmedAt: sql`coalesce(${providerSetupSessions.snsConfirmedAt}, ${DateTime.formatIso(at)}::timestamptz)`,
            })
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);
        }),

      pruneExpired: (now) =>
        Effect.gen(function* pruneSessions() {
          const cutoffDate = DateTime.toDateUtc(now);
          let totalDeleted = 0;

          for (let chunk = 0; chunk < MAX_PRUNE_CHUNKS_PER_RUN; chunk += 1) {
            const { rows } = yield* db.execute<{
              readonly deleted: number;
            }>(sql`
              with doomed as (
                select id
                from provider_setup_sessions
                where expires_at < ${cutoffDate}
                order by expires_at asc, id asc
                limit ${PRUNE_BATCH_SIZE}
                for update skip locked
              ),
              removed as (
                delete from provider_setup_sessions
                where id in (select id from doomed)
                returning 1
              )
              select count(*)::int as deleted from removed
            `);

            const deleted = rows[0]?.deleted ?? 0;
            totalDeleted += deleted;

            if (deleted < PRUNE_BATCH_SIZE) {
              break;
            }
          }

          return totalDeleted;
        }).pipe(Effect.orDie),
    };
  })
);
