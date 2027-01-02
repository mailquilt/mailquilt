import {
  CredentialCipher,
  currentOrganizationId,
  currentUserId,
  SmtpBounceMailboxes,
} from "@repo/core";
import type { OpenedSmtpBounceMailbox } from "@repo/core";
import type { OrganizationId } from "@repo/domain";
import {
  CredentialsRequired,
  ImapCredentials,
  ImapSecuritySchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
} from "@repo/domain";
import { and, asc, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";

import { Database } from "../database.ts";
import { organizationNotBillingReadOnlyWhere } from "../helpers/billing-read-only.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import {
  billingAccounts,
  organizations,
  providerConnections,
  smtpBounceMailboxes,
} from "../schema.ts";
import {
  connectionWithMailboxColumns,
  smtpBounceMailboxJoin,
  toConnection,
} from "./provider-connections.ts";

const ImapCredentialsJson = Schema.fromJsonString(ImapCredentials);

const encodeImapCredentials = Schema.encodeEffect(ImapCredentialsJson);

const decodeImapCredentials = Schema.decodeEffect(ImapCredentialsJson);

const decodeSecurity = Schema.decodeUnknownEffect(ImapSecuritySchema);

// WARNING: a Schema error quotes the value it failed on, here the IMAP credentials; replace it before it can reach a log.
const withoutCredentials = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.mapError(
      () => new Error("SMTP bounce mailbox credentials didn't convert")
    ),
    Effect.orDie
  );

const sealedFor = (
  organization: OrganizationId,
  providerConnectionId: string
) => `smtp_bounce_mailboxes:${organization}:${providerConnectionId}`;

const inOrganization = (
  organization: OrganizationId,
  providerConnectionId: string
) =>
  and(
    eq(smtpBounceMailboxes.organizationId, organization),
    eq(smtpBounceMailboxes.providerConnectionId, providerConnectionId)
  );

interface ExistingMailboxRow {
  readonly credentials: string;
  readonly credentialsKeyVersion: number;
  readonly folder: string;
  readonly host: string;
  readonly lastPolledAt: Date | null;
  readonly lastUid: number;
  readonly port: number;
  readonly security: string;
  readonly uidValidity: number | null;
}

const isSameMailboxServer = (
  existing: ExistingMailboxRow,
  input: {
    readonly host: string;
    readonly port: number;
    readonly security: string;
  }
) =>
  existing.host === input.host &&
  existing.port === input.port &&
  existing.security === input.security;

const isSameMailbox = (
  existing: ExistingMailboxRow,
  input: {
    readonly folder: string;
    readonly host: string;
    readonly port: number;
    readonly security: string;
  }
) => isSameMailboxServer(existing, input) && existing.folder === input.folder;

const resolveNextCursor = (
  existing: ExistingMailboxRow | undefined,
  input: {
    readonly folder: string;
    readonly host: string;
    readonly initialCursor?: {
      readonly uidValidity: number;
      readonly lastUid: number;
    };
    readonly port: number;
    readonly security: string;
  }
) => {
  const sameMailbox = existing !== undefined && isSameMailbox(existing, input);

  const preserveCursor =
    sameMailbox &&
    input.initialCursor !== undefined &&
    existing.uidValidity === input.initialCursor.uidValidity;

  const uidValidity =
    input.initialCursor?.uidValidity ??
    (sameMailbox ? (existing?.uidValidity ?? null) : null);

  const fallbackLastUid =
    input.initialCursor?.lastUid ??
    (sameMailbox ? (existing?.lastUid ?? 0) : 0);

  return {
    lastUid: preserveCursor ? existing.lastUid : fallbackLastUid,
    uidValidity,
  };
};

/**
 * Per-SMTP-connection IMAP bounce & ARF complaint mailboxes in Postgres.
 * Credentials are sealed with ADR 0009 AAD bound to the Organization and
 * Provider Connection ID and opened only by `loadWithCredentials`.
 */
export const SmtpBounceMailboxesLive = Layer.effect(
  SmtpBounceMailboxes,
  Effect.gen(function* smtpBounceMailboxesRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;

    const readSmtpConnection = (
      organization: OrganizationId,
      providerConnectionId: string
    ) =>
      Effect.gen(function* loadSmtpConnection() {
        const [row] = yield* db
          .select(connectionWithMailboxColumns)
          .from(providerConnections)
          .leftJoin(smtpBounceMailboxes, smtpBounceMailboxJoin)
          .where(
            and(
              eq(providerConnections.organizationId, organization),
              eq(providerConnections.id, providerConnectionId)
            )
          )
          .pipe(Effect.orDie);

        if (row === undefined || row.provider !== "smtp") {
          return yield* new ProviderConnectionNotFound();
        }

        const mailbox =
          row.mailboxHost === null
            ? null
            : {
                consecutiveFailures: row.mailboxConsecutiveFailures,
                createdAt: row.mailboxCreatedAt,
                folder: row.mailboxFolder,
                host: row.mailboxHost,
                lastError: row.mailboxLastError,
                lastPolledAt: row.mailboxLastPolledAt,
                nextPollAt: row.mailboxNextPollAt,
                port: row.mailboxPort,
                returnPath: row.mailboxReturnPath,
                security: row.mailboxSecurity,
                updatedAt: row.mailboxUpdatedAt,
                useVerp: row.mailboxUseVerp,
              };

        const connection = yield* toConnection(row, mailbox);

        if (connection.provider !== "smtp") {
          return yield* Effect.die(
            new Error("Expected SMTP connection for bounce mailbox")
          );
        }

        return connection;
      });

    return {
      listDueForPolling: (now, limit, after) =>
        Effect.gen(function* listDueMailboxes() {
          const nowDate = DateTime.toDate(now);
          let cursorCondition: ReturnType<typeof or>;

          if (after !== undefined) {
            if (after.nextPollAt === null) {
              cursorCondition = or(
                and(
                  isNull(smtpBounceMailboxes.nextPollAt),
                  gt(
                    smtpBounceMailboxes.providerConnectionId,
                    after.providerConnectionId
                  )
                ),
                isNotNull(smtpBounceMailboxes.nextPollAt)
              );
            } else {
              const afterTimestamp =
                after.nextPollAtText !== undefined &&
                after.nextPollAtText !== null
                  ? sql`${after.nextPollAtText}::timestamptz`
                  : sql`${DateTime.formatIso(after.nextPollAt)}::timestamptz`;

              cursorCondition = or(
                sql`${smtpBounceMailboxes.nextPollAt} > ${afterTimestamp}`,
                and(
                  sql`${smtpBounceMailboxes.nextPollAt} = ${afterTimestamp}`,
                  gt(
                    smtpBounceMailboxes.providerConnectionId,
                    after.providerConnectionId
                  )
                )
              );
            }
          }

          const rows = yield* db
            .select({
              nextPollAt: smtpBounceMailboxes.nextPollAt,
              nextPollAtText: sql<
                string | null
              >`${smtpBounceMailboxes.nextPollAt}::text`,
              organizationId: smtpBounceMailboxes.organizationId,
              providerConnectionId: smtpBounceMailboxes.providerConnectionId,
            })
            .from(smtpBounceMailboxes)
            .innerJoin(
              organizations,
              eq(organizations.id, smtpBounceMailboxes.organizationId)
            )
            .leftJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(
              and(
                isNull(organizations.suspendedAt),
                organizationNotBillingReadOnlyWhere(),
                or(
                  isNull(smtpBounceMailboxes.nextPollAt),
                  lte(smtpBounceMailboxes.nextPollAt, nowDate)
                ),
                cursorCondition
              )
            )
            .orderBy(
              sql`${smtpBounceMailboxes.nextPollAt} asc nulls first`,
              asc(smtpBounceMailboxes.providerConnectionId)
            )
            .limit(limit)
            .pipe(Effect.orDie);

          return rows.map((row) => ({
            nextPollAt:
              row.nextPollAt === null
                ? null
                : DateTime.fromDateUnsafe(row.nextPollAt),
            nextPollAtText: row.nextPollAtText,
            organizationId: OrganizationIdSchema.make(row.organizationId),
            providerConnectionId: ProviderConnectionIdSchema.make(
              row.providerConnectionId
            ),
          }));
        }),

      loadWithCredentials: (providerConnectionId) =>
        Effect.gen(function* loadMailboxWithCredentials() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              consecutiveFailures: smtpBounceMailboxes.consecutiveFailures,
              credentials: smtpBounceMailboxes.credentials,
              credentialsKeyVersion: smtpBounceMailboxes.credentialsKeyVersion,
              folder: smtpBounceMailboxes.folder,
              host: smtpBounceMailboxes.host,
              lastUid: smtpBounceMailboxes.lastUid,
              port: smtpBounceMailboxes.port,
              returnPath: smtpBounceMailboxes.returnPath,
              security: smtpBounceMailboxes.security,
              uidValidity: smtpBounceMailboxes.uidValidity,
              useVerp: smtpBounceMailboxes.useVerp,
            })
            .from(smtpBounceMailboxes)
            .where(inOrganization(organization, providerConnectionId))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none<OpenedSmtpBounceMailbox>();
          }

          const plaintext = yield* cipher.open(
            {
              keyVersion: row.credentialsKeyVersion,
              value: row.credentials,
            },
            sealedFor(organization, providerConnectionId)
          );

          const credentials = yield* withoutCredentials(
            decodeImapCredentials(Redacted.value(plaintext))
          );

          const security = yield* decodeSecurity(row.security).pipe(
            Effect.orDie
          );

          return Option.some<OpenedSmtpBounceMailbox>({
            consecutiveFailures: row.consecutiveFailures,
            credentials,
            folder: row.folder,
            host: row.host,
            lastUid: row.lastUid,
            port: row.port,
            returnPath: row.returnPath,
            security,
            uidValidity: row.uidValidity,
            useVerp: row.useVerp,
          });
        }),

      recordPollFailure: (input) =>
        Effect.gen(function* recordFailure() {
          const organization = yield* currentOrganizationId;
          const polledAtDate = DateTime.toDate(input.polledAt);
          const nextPollAtDate = DateTime.toDate(input.nextPollAt);

          const whereClause =
            input.expectedConfig === undefined
              ? inOrganization(organization, input.providerConnectionId)
              : and(
                  inOrganization(organization, input.providerConnectionId),
                  eq(smtpBounceMailboxes.host, input.expectedConfig.host),
                  eq(smtpBounceMailboxes.port, input.expectedConfig.port),
                  eq(
                    smtpBounceMailboxes.security,
                    input.expectedConfig.security
                  ),
                  eq(smtpBounceMailboxes.folder, input.expectedConfig.folder)
                );

          const [updated] = yield* db
            .update(smtpBounceMailboxes)
            .set({
              consecutiveFailures: sql`${smtpBounceMailboxes.consecutiveFailures} + 1`,
              lastError: input.error,
              lastPolledAt: polledAtDate,
              nextPollAt: nextPollAtDate,
              updatedAt: polledAtDate,
            })
            .where(whereClause)
            .returning({
              consecutiveFailures: smtpBounceMailboxes.consecutiveFailures,
            })
            .pipe(Effect.orDie);

          return updated?.consecutiveFailures ?? 0;
        }),

      recordPollSuccess: (input) =>
        Effect.gen(function* recordSuccess() {
          const organization = yield* currentOrganizationId;
          const polledAtDate = DateTime.toDate(input.polledAt);
          const nextPollAtDate = DateTime.toDate(input.nextPollAt);

          const whereClause =
            input.expectedConfig === undefined
              ? inOrganization(organization, input.providerConnectionId)
              : and(
                  inOrganization(organization, input.providerConnectionId),
                  eq(smtpBounceMailboxes.host, input.expectedConfig.host),
                  eq(smtpBounceMailboxes.port, input.expectedConfig.port),
                  eq(
                    smtpBounceMailboxes.security,
                    input.expectedConfig.security
                  ),
                  eq(smtpBounceMailboxes.folder, input.expectedConfig.folder)
                );

          yield* db
            .update(smtpBounceMailboxes)
            .set({
              consecutiveFailures: 0,
              lastError: null,
              lastPolledAt: polledAtDate,
              lastUid: sql`case when ${smtpBounceMailboxes.uidValidity} = ${input.uidValidity} then greatest(${smtpBounceMailboxes.lastUid}, ${input.lastUid}) else ${input.lastUid} end`,
              nextPollAt: nextPollAtDate,
              uidValidity: input.uidValidity,
              updatedAt: polledAtDate,
            })
            .where(whereClause)
            .pipe(Effect.orDie);
        }),

      remove: (providerConnectionId) =>
        Effect.gen(function* removeMailbox() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* removeInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [connection] = yield* db
                  .select({
                    id: providerConnections.id,
                    provider: providerConnections.provider,
                  })
                  .from(providerConnections)
                  .where(
                    and(
                      eq(providerConnections.organizationId, organization),
                      eq(providerConnections.id, providerConnectionId)
                    )
                  )
                  .for("key share")
                  .pipe(Effect.orDie);

                if (
                  connection === undefined ||
                  connection.provider !== "smtp"
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                yield* db
                  .delete(smtpBounceMailboxes)
                  .where(inOrganization(organization, providerConnectionId))
                  .pipe(Effect.orDie);

                return yield* readSmtpConnection(
                  organization,
                  providerConnectionId
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      upsert: (input) =>
        Effect.gen(function* upsertMailbox() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const nowDate = DateTime.toDate(input.now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* upsertInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [connection] = yield* db
                  .select({
                    id: providerConnections.id,
                    provider: providerConnections.provider,
                  })
                  .from(providerConnections)
                  .where(
                    and(
                      eq(providerConnections.organizationId, organization),
                      eq(providerConnections.id, input.providerConnectionId)
                    )
                  )
                  .for("key share")
                  .pipe(Effect.orDie);

                if (
                  connection === undefined ||
                  connection.provider !== "smtp"
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const [existing] = yield* db
                  .select({
                    credentials: smtpBounceMailboxes.credentials,
                    credentialsKeyVersion:
                      smtpBounceMailboxes.credentialsKeyVersion,
                    folder: smtpBounceMailboxes.folder,
                    host: smtpBounceMailboxes.host,
                    lastPolledAt: smtpBounceMailboxes.lastPolledAt,
                    lastUid: smtpBounceMailboxes.lastUid,
                    port: smtpBounceMailboxes.port,
                    security: smtpBounceMailboxes.security,
                    uidValidity: smtpBounceMailboxes.uidValidity,
                  })
                  .from(smtpBounceMailboxes)
                  .where(
                    inOrganization(organization, input.providerConnectionId)
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined && input.credentials === undefined) {
                  return yield* new CredentialsRequired();
                }

                if (
                  existing !== undefined &&
                  input.credentials === undefined &&
                  !isSameMailboxServer(existing, input)
                ) {
                  return yield* new CredentialsRequired();
                }

                const sealed =
                  input.credentials === undefined && existing !== undefined
                    ? {
                        keyVersion: existing.credentialsKeyVersion,
                        value: existing.credentials,
                      }
                    : yield* Effect.gen(function* sealImapCredentials() {
                        if (input.credentials === undefined) {
                          return yield* new CredentialsRequired();
                        }

                        const json = yield* withoutCredentials(
                          encodeImapCredentials(input.credentials)
                        );

                        return yield* cipher.seal(
                          Redacted.make(json),
                          sealedFor(organization, input.providerConnectionId)
                        );
                      });

                const { lastUid, uidValidity } = resolveNextCursor(
                  existing,
                  input
                );

                const lastPolledAt =
                  existing !== undefined && isSameMailbox(existing, input)
                    ? existing.lastPolledAt
                    : null;

                yield* db
                  .insert(smtpBounceMailboxes)
                  .values({
                    consecutiveFailures: 0,
                    createdAt: nowDate,
                    credentials: sealed.value,
                    credentialsKeyVersion: sealed.keyVersion,
                    folder: input.folder,
                    host: input.host,
                    lastError: null,
                    lastPolledAt,
                    lastUid,
                    nextPollAt: nowDate,
                    organizationId: organization,
                    port: input.port,
                    providerConnectionId: input.providerConnectionId,
                    returnPath: input.returnPath,
                    security: input.security,
                    uidValidity,
                    updatedAt: nowDate,
                    useVerp: input.useVerp,
                  })
                  .onConflictDoUpdate({
                    set: {
                      consecutiveFailures: 0,
                      credentials: sealed.value,
                      credentialsKeyVersion: sealed.keyVersion,
                      folder: input.folder,
                      host: input.host,
                      lastError: null,
                      lastPolledAt,
                      lastUid,
                      nextPollAt: nowDate,
                      port: input.port,
                      returnPath: input.returnPath,
                      security: input.security,
                      uidValidity,
                      updatedAt: nowDate,
                      useVerp: input.useVerp,
                    },
                    target: smtpBounceMailboxes.providerConnectionId,
                  })
                  .pipe(Effect.orDie);

                return yield* readSmtpConnection(
                  organization,
                  input.providerConnectionId
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
