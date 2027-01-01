import { consentManagerSecretContext, CredentialCipher } from "@repo/core";
import { OrganizationIdSchema } from "@repo/domain";
import { and, asc, eq, gt, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { Effect, Option, Schema } from "effect";

import { Database } from "../database.ts";
import {
  incomingWebhooks,
  instance,
  integrations,
  organizationAiIntegrations,
  organizations,
  outboundWebhooks,
  providerConnections,
  providerSetupSessions,
  smtpBounceMailboxes,
} from "../schema.ts";
import { suppressionHashKeyAad } from "./suppression-hash.ts";

const DEFAULT_BATCH_SIZE = 200;

const LegacySealedSecretJson = Schema.Struct({
  keyVersion: Schema.Int,
  value: Schema.String,
});

const decodeLegacySealedSecret = Schema.decodeUnknownOption(
  Schema.fromJsonString(LegacySealedSecretJson)
);

const ResealRowSchema = Schema.Struct({
  ciphertext: Schema.NullOr(Schema.String),
  keyVersion: Schema.NullOr(Schema.Int),
  orgId: Schema.NullOr(Schema.String),
  pk: Schema.String,
});

const decodeResealRow = Schema.decodeUnknownOption(ResealRowSchema);

interface ResealColumnReport {
  readonly key: SealedColumnKey;
  readonly resealed: number;
  readonly skipped: number;
  readonly unreadable: number;
}

interface ResealEncryptionKeysReport {
  readonly newestKeyVersion: number;
  readonly resealed: number;
  readonly skipped: number;
  readonly tables: readonly ResealColumnReport[];
  readonly unreadable: number;
}

interface SealedColumnMetadata {
  readonly ciphertextColumn: string;
  readonly keyVersionColumn: string;
  readonly tableName: string;
}

type ResealColumnRunner = (
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"],
  batchSize: number
) => Effect.Effect<{
  readonly resealed: number;
  readonly skipped: number;
  readonly unreadable: number;
}>;

interface TextKeyedSealedSpec<TTable extends PgTable> {
  readonly aadFor: (row: {
    readonly orgId: string | null;
    readonly pk: string;
  }) => string;
  readonly allowLegacyJson?: boolean;
  readonly ciphertextCol: PgColumn;
  readonly keyVersionCol: PgColumn;
  readonly orgIdCol?: PgColumn;
  readonly pkCol: PgColumn;
  readonly table: TTable;
  readonly updateRow: (
    db: EffectPgDatabase,
    input: {
      readonly nextCiphertext: string;
      readonly nextKeyVersion: number;
      readonly oldCiphertext: string;
      readonly oldKeyVersion: number | null;
      readonly pk: string;
    }
  ) => Effect.Effect<readonly { readonly pk: string }[]>;
}

const resolveStoredCiphertext = (
  ciphertext: string,
  keyVersion: number | null,
  allowLegacyJson: boolean
) => {
  if (allowLegacyJson && ciphertext.trimStart().startsWith("{")) {
    const parsed = decodeLegacySealedSecret(ciphertext);

    if (Option.isNone(parsed)) {
      return Option.none();
    }

    return Option.some({
      isLegacyJson: true,
      keyVersion: parsed.value.keyVersion,
      value: parsed.value.value,
    });
  }

  if (keyVersion === null) {
    return Option.none();
  }

  return Option.some({
    isLegacyJson: false,
    keyVersion,
    value: ciphertext,
  });
};

const resealTextKeyedColumn = <TTable extends PgTable>(
  spec: TextKeyedSealedSpec<TTable>,
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"],
  batchSize: number
) =>
  Effect.gen(function* resealAllBatches() {
    const targetVersion = cipher.newestKeyVersion;
    const allowLegacyJson = spec.allowLegacyJson === true;
    let cursor: string | null = null;
    let resealed = 0;
    let skipped = 0;
    let unreadable = 0;

    for (;;) {
      const needsResealPredicate = allowLegacyJson
        ? or(
            lt(spec.keyVersionCol, targetVersion),
            isNull(spec.keyVersionCol),
            sql`left(ltrim(${spec.ciphertextCol}), 1) = '{'`
          )
        : lt(spec.keyVersionCol, targetVersion);

      const whereClause =
        cursor === null
          ? and(isNotNull(spec.ciphertextCol), needsResealPredicate)
          : and(
              isNotNull(spec.ciphertextCol),
              needsResealPredicate,
              gt(spec.pkCol, cursor)
            );

      const rows = yield* db
        .select({
          ciphertext: spec.ciphertextCol,
          keyVersion: spec.keyVersionCol,
          orgId: spec.orgIdCol ?? sql<string | null>`null`,
          pk: spec.pkCol,
        })
        .from(spec.table)
        .where(whereClause)
        .orderBy(asc(spec.pkCol))
        .limit(batchSize)
        .pipe(Effect.orDie);

      if (rows.length === 0) {
        break;
      }

      for (const rawRow of rows) {
        const parsedRow = decodeResealRow(rawRow);

        if (Option.isNone(parsedRow)) {
          skipped += 1;
          continue;
        }

        const row = parsedRow.value;
        cursor = row.pk;

        if (row.ciphertext === null) {
          skipped += 1;
          continue;
        }

        const storedKeyVersion = row.keyVersion;

        const resolved = resolveStoredCiphertext(
          row.ciphertext,
          storedKeyVersion,
          allowLegacyJson
        );

        if (Option.isNone(resolved)) {
          unreadable += 1;
          continue;
        }

        if (
          !resolved.value.isLegacyJson &&
          resolved.value.keyVersion >= targetVersion
        ) {
          skipped += 1;
          continue;
        }

        const aad = spec.aadFor({
          orgId: row.orgId,
          pk: row.pk,
        });

        const opened = yield* cipher
          .open(
            {
              keyVersion: resolved.value.keyVersion,
              value: resolved.value.value,
            },
            aad
          )
          .pipe(
            Effect.map(Option.some),
            Effect.catchTag("CredentialsUnreadable", () =>
              Effect.succeed(Option.none())
            )
          );

        if (Option.isNone(opened)) {
          unreadable += 1;
          continue;
        }

        const nextSealed = yield* cipher.seal(opened.value, aad);

        const updatedRows = yield* spec.updateRow(db, {
          nextCiphertext: nextSealed.value,
          nextKeyVersion: nextSealed.keyVersion,
          oldCiphertext: row.ciphertext,
          oldKeyVersion: storedKeyVersion,
          pk: row.pk,
        });

        if (updatedRows.length > 0) {
          resealed += 1;
        } else {
          skipped += 1;
        }
      }

      if (rows.length < batchSize) {
        break;
      }
    }

    return { resealed, skipped, unreadable };
  });

const resealInstanceSystemMailer = (
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"]
) =>
  Effect.gen(function* resealInstanceRow() {
    const targetVersion = cipher.newestKeyVersion;

    const [row] = yield* db
      .select({
        ciphertext: instance.systemMailerCredentials,
        id: instance.id,
        keyVersion: instance.systemMailerCredentialsKeyVersion,
      })
      .from(instance)
      .where(
        and(
          isNotNull(instance.systemMailerCredentials),
          lt(instance.systemMailerCredentialsKeyVersion, targetVersion)
        )
      )
      .limit(1)
      .pipe(Effect.orDie);

    if (
      row === undefined ||
      row.ciphertext === null ||
      row.keyVersion === null
    ) {
      return { resealed: 0, skipped: 0, unreadable: 0 };
    }

    const aad = "instance:system_mailer";

    const opened = yield* cipher
      .open({ keyVersion: row.keyVersion, value: row.ciphertext }, aad)
      .pipe(
        Effect.map(Option.some),
        Effect.catchTag("CredentialsUnreadable", () =>
          Effect.succeed(Option.none())
        )
      );

    if (Option.isNone(opened)) {
      return { resealed: 0, skipped: 0, unreadable: 1 };
    }

    const nextSealed = yield* cipher.seal(opened.value, aad);

    const updated = yield* db
      .update(instance)
      .set({
        systemMailerCredentials: nextSealed.value,
        systemMailerCredentialsKeyVersion: nextSealed.keyVersion,
      })
      .where(
        and(
          eq(instance.id, row.id),
          eq(instance.systemMailerCredentials, row.ciphertext),
          eq(instance.systemMailerCredentialsKeyVersion, row.keyVersion)
        )
      )
      .returning({ id: instance.id })
      .pipe(Effect.orDie);

    return updated.length > 0
      ? { resealed: 1, skipped: 0, unreadable: 0 }
      : { resealed: 0, skipped: 1, unreadable: 0 };
  });

/**
 * Exhaustive declarative registry of every `ENCRYPTION_KEYS`-sealed column in
 * `packages/db/src/schema.ts` and its exact ADR 0009 row-binding AAD.
 * Guarded mechanically against `schema.ts` by `reseal-encryption-keys.test.ts`.
 */
export const SEALED_COLUMNS_REGISTRY = {
  "incoming_webhooks.secret_sealed": {
    ciphertextColumn: "secret_sealed",
    keyVersionColumn: "secret_key_version",
    tableName: "incoming_webhooks",
  },
  "instance.system_mailer_credentials": {
    ciphertextColumn: "system_mailer_credentials",
    keyVersionColumn: "system_mailer_credentials_key_version",
    tableName: "instance",
  },
  "integrations.credentials_sealed": {
    ciphertextColumn: "credentials_sealed",
    keyVersionColumn: "credentials_key_version",
    tableName: "integrations",
  },
  "organization_ai_integrations.encrypted_api_key": {
    ciphertextColumn: "encrypted_api_key",
    keyVersionColumn: "credentials_key_version",
    tableName: "organization_ai_integrations",
  },
  "organizations.consent_manager_secret_ciphertext": {
    ciphertextColumn: "consent_manager_secret_ciphertext",
    keyVersionColumn: "consent_manager_secret_key_version",
    tableName: "organizations",
  },
  "organizations.suppression_hash_key_ciphertext": {
    ciphertextColumn: "suppression_hash_key_ciphertext",
    keyVersionColumn: "suppression_hash_key_version",
    tableName: "organizations",
  },
  "outbound_webhooks.secret_sealed": {
    ciphertextColumn: "secret_sealed",
    keyVersionColumn: "secret_key_version",
    tableName: "outbound_webhooks",
  },
  "provider_connections.credentials": {
    ciphertextColumn: "credentials",
    keyVersionColumn: "credentials_key_version",
    tableName: "provider_connections",
  },
  "provider_connections.smtp_webhook_secret": {
    ciphertextColumn: "smtp_webhook_secret",
    keyVersionColumn: "smtp_webhook_secret_key_version",
    tableName: "provider_connections",
  },
  "provider_setup_sessions.external_id_sealed": {
    ciphertextColumn: "external_id_sealed",
    keyVersionColumn: "external_id_key_version",
    tableName: "provider_setup_sessions",
  },
  "smtp_bounce_mailboxes.credentials": {
    ciphertextColumn: "credentials",
    keyVersionColumn: "credentials_key_version",
    tableName: "smtp_bounce_mailboxes",
  },
} as const satisfies Readonly<Record<string, SealedColumnMetadata>>;

type SealedColumnKey = keyof typeof SEALED_COLUMNS_REGISTRY;

const SEALED_COLUMN_RESEALERS: Readonly<
  Record<SealedColumnKey, ResealColumnRunner>
> = {
  "incoming_webhooks.secret_sealed": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ orgId, pk }) => `incoming_webhooks:${orgId ?? ""}:${pk}`,
        ciphertextCol: incomingWebhooks.secretSealed,
        keyVersionCol: incomingWebhooks.secretKeyVersion,
        orgIdCol: incomingWebhooks.organizationId,
        pkCol: incomingWebhooks.id,
        table: incomingWebhooks,
        updateRow: (database, row) =>
          database
            .update(incomingWebhooks)
            .set({
              secretKeyVersion: row.nextKeyVersion,
              secretSealed: row.nextCiphertext,
            })
            .where(
              and(
                eq(incomingWebhooks.id, row.pk),
                eq(incomingWebhooks.secretSealed, row.oldCiphertext),
                row.oldKeyVersion === null
                  ? isNull(incomingWebhooks.secretKeyVersion)
                  : eq(incomingWebhooks.secretKeyVersion, row.oldKeyVersion)
              )
            )
            .returning({ pk: incomingWebhooks.id })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "instance.system_mailer_credentials": (db, cipher) =>
    resealInstanceSystemMailer(db, cipher),
  "integrations.credentials_sealed": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ orgId, pk }) => `integrations:${orgId ?? ""}:${pk}`,
        ciphertextCol: integrations.credentialsSealed,
        keyVersionCol: integrations.credentialsKeyVersion,
        orgIdCol: integrations.organizationId,
        pkCol: integrations.id,
        table: integrations,
        updateRow: (database, row) =>
          database
            .update(integrations)
            .set({
              credentialsKeyVersion: row.nextKeyVersion,
              credentialsSealed: row.nextCiphertext,
            })
            .where(
              and(
                eq(integrations.id, row.pk),
                eq(integrations.credentialsSealed, row.oldCiphertext),
                row.oldKeyVersion === null
                  ? isNull(integrations.credentialsKeyVersion)
                  : eq(integrations.credentialsKeyVersion, row.oldKeyVersion)
              )
            )
            .returning({ pk: integrations.id })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "organization_ai_integrations.encrypted_api_key": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ pk }) => `organization_ai_integrations:${pk}`,
        ciphertextCol: organizationAiIntegrations.encryptedApiKey,
        keyVersionCol: organizationAiIntegrations.credentialsKeyVersion,
        pkCol: organizationAiIntegrations.organizationId,
        table: organizationAiIntegrations,
        updateRow: (database, row) =>
          database
            .update(organizationAiIntegrations)
            .set({
              credentialsKeyVersion: row.nextKeyVersion,
              encryptedApiKey: row.nextCiphertext,
            })
            .where(
              and(
                eq(organizationAiIntegrations.organizationId, row.pk),
                eq(
                  organizationAiIntegrations.encryptedApiKey,
                  row.oldCiphertext
                ),
                row.oldKeyVersion === null
                  ? isNull(organizationAiIntegrations.credentialsKeyVersion)
                  : eq(
                      organizationAiIntegrations.credentialsKeyVersion,
                      row.oldKeyVersion
                    )
              )
            )
            .returning({ pk: organizationAiIntegrations.organizationId })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "organizations.consent_manager_secret_ciphertext": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ pk }) =>
          consentManagerSecretContext(OrganizationIdSchema.make(pk)),
        allowLegacyJson: true,
        ciphertextCol: organizations.consentManagerSecretCiphertext,
        keyVersionCol: organizations.consentManagerSecretKeyVersion,
        pkCol: organizations.id,
        table: organizations,
        updateRow: (database, row) =>
          database
            .update(organizations)
            .set({
              consentManagerSecretCiphertext: row.nextCiphertext,
              consentManagerSecretKeyVersion: row.nextKeyVersion,
            })
            .where(
              and(
                eq(organizations.id, row.pk),
                eq(
                  organizations.consentManagerSecretCiphertext,
                  row.oldCiphertext
                ),
                row.oldKeyVersion === null
                  ? isNull(organizations.consentManagerSecretKeyVersion)
                  : eq(
                      organizations.consentManagerSecretKeyVersion,
                      row.oldKeyVersion
                    )
              )
            )
            .returning({ pk: organizations.id })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "organizations.suppression_hash_key_ciphertext": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ pk }) =>
          suppressionHashKeyAad(OrganizationIdSchema.make(pk)),
        ciphertextCol: organizations.suppressionHashKeyCiphertext,
        keyVersionCol: organizations.suppressionHashKeyVersion,
        pkCol: organizations.id,
        table: organizations,
        updateRow: (database, row) =>
          database
            .update(organizations)
            .set({
              suppressionHashKeyCiphertext: row.nextCiphertext,
              suppressionHashKeyVersion: row.nextKeyVersion,
            })
            .where(
              and(
                eq(organizations.id, row.pk),
                eq(
                  organizations.suppressionHashKeyCiphertext,
                  row.oldCiphertext
                ),
                row.oldKeyVersion === null
                  ? isNull(organizations.suppressionHashKeyVersion)
                  : eq(
                      organizations.suppressionHashKeyVersion,
                      row.oldKeyVersion
                    )
              )
            )
            .returning({ pk: organizations.id })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "outbound_webhooks.secret_sealed": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ orgId, pk }) => `outbound_webhooks:${orgId ?? ""}:${pk}`,
        ciphertextCol: outboundWebhooks.secretSealed,
        keyVersionCol: outboundWebhooks.secretKeyVersion,
        orgIdCol: outboundWebhooks.organizationId,
        pkCol: outboundWebhooks.id,
        table: outboundWebhooks,
        updateRow: (database, row) =>
          database
            .update(outboundWebhooks)
            .set({
              secretKeyVersion: row.nextKeyVersion,
              secretSealed: row.nextCiphertext,
            })
            .where(
              and(
                eq(outboundWebhooks.id, row.pk),
                eq(outboundWebhooks.secretSealed, row.oldCiphertext),
                row.oldKeyVersion === null
                  ? isNull(outboundWebhooks.secretKeyVersion)
                  : eq(outboundWebhooks.secretKeyVersion, row.oldKeyVersion)
              )
            )
            .returning({ pk: outboundWebhooks.id })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "provider_connections.credentials": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ orgId, pk }) => `provider_connections:${orgId ?? ""}:${pk}`,
        ciphertextCol: providerConnections.credentials,
        keyVersionCol: providerConnections.credentialsKeyVersion,
        orgIdCol: providerConnections.organizationId,
        pkCol: providerConnections.id,
        table: providerConnections,
        updateRow: (database, row) =>
          database
            .update(providerConnections)
            .set({
              credentials: row.nextCiphertext,
              credentialsKeyVersion: row.nextKeyVersion,
            })
            .where(
              and(
                eq(providerConnections.id, row.pk),
                eq(providerConnections.credentials, row.oldCiphertext),
                row.oldKeyVersion === null
                  ? isNull(providerConnections.credentialsKeyVersion)
                  : eq(
                      providerConnections.credentialsKeyVersion,
                      row.oldKeyVersion
                    )
              )
            )
            .returning({ pk: providerConnections.id })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "provider_connections.smtp_webhook_secret": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ orgId, pk }) =>
          `provider_connections_smtp_webhook:${orgId ?? ""}:${pk}`,
        ciphertextCol: providerConnections.smtpWebhookSecret,
        keyVersionCol: providerConnections.smtpWebhookSecretKeyVersion,
        orgIdCol: providerConnections.organizationId,
        pkCol: providerConnections.id,
        table: providerConnections,
        updateRow: (database, row) =>
          database
            .update(providerConnections)
            .set({
              smtpWebhookSecret: row.nextCiphertext,
              smtpWebhookSecretKeyVersion: row.nextKeyVersion,
            })
            .where(
              and(
                eq(providerConnections.id, row.pk),
                eq(providerConnections.smtpWebhookSecret, row.oldCiphertext),
                row.oldKeyVersion === null
                  ? isNull(providerConnections.smtpWebhookSecretKeyVersion)
                  : eq(
                      providerConnections.smtpWebhookSecretKeyVersion,
                      row.oldKeyVersion
                    )
              )
            )
            .returning({ pk: providerConnections.id })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "provider_setup_sessions.external_id_sealed": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ orgId, pk }) =>
          `provider_setup_sessions:${orgId ?? ""}:${pk}`,
        ciphertextCol: providerSetupSessions.externalIdSealed,
        keyVersionCol: providerSetupSessions.externalIdKeyVersion,
        orgIdCol: providerSetupSessions.organizationId,
        pkCol: providerSetupSessions.id,
        table: providerSetupSessions,
        updateRow: (database, row) =>
          database
            .update(providerSetupSessions)
            .set({
              externalIdKeyVersion: row.nextKeyVersion,
              externalIdSealed: row.nextCiphertext,
            })
            .where(
              and(
                eq(providerSetupSessions.id, row.pk),
                eq(providerSetupSessions.externalIdSealed, row.oldCiphertext),
                row.oldKeyVersion === null
                  ? isNull(providerSetupSessions.externalIdKeyVersion)
                  : eq(
                      providerSetupSessions.externalIdKeyVersion,
                      row.oldKeyVersion
                    )
              )
            )
            .returning({ pk: providerSetupSessions.id })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
  "smtp_bounce_mailboxes.credentials": (db, cipher, batchSize) =>
    resealTextKeyedColumn(
      {
        aadFor: ({ orgId, pk }) => `smtp_bounce_mailboxes:${orgId ?? ""}:${pk}`,
        ciphertextCol: smtpBounceMailboxes.credentials,
        keyVersionCol: smtpBounceMailboxes.credentialsKeyVersion,
        orgIdCol: smtpBounceMailboxes.organizationId,
        pkCol: smtpBounceMailboxes.providerConnectionId,
        table: smtpBounceMailboxes,
        updateRow: (database, row) =>
          database
            .update(smtpBounceMailboxes)
            .set({
              credentials: row.nextCiphertext,
              credentialsKeyVersion: row.nextKeyVersion,
            })
            .where(
              and(
                eq(smtpBounceMailboxes.providerConnectionId, row.pk),
                eq(smtpBounceMailboxes.credentials, row.oldCiphertext),
                row.oldKeyVersion === null
                  ? isNull(smtpBounceMailboxes.credentialsKeyVersion)
                  : eq(
                      smtpBounceMailboxes.credentialsKeyVersion,
                      row.oldKeyVersion
                    )
              )
            )
            .returning({ pk: smtpBounceMailboxes.providerConnectionId })
            .pipe(Effect.orDie),
      },
      db,
      cipher,
      batchSize
    ),
};

const SEALED_COLUMN_KEYS: readonly SealedColumnKey[] = [
  "incoming_webhooks.secret_sealed",
  "instance.system_mailer_credentials",
  "integrations.credentials_sealed",
  "organization_ai_integrations.encrypted_api_key",
  "organizations.consent_manager_secret_ciphertext",
  "organizations.suppression_hash_key_ciphertext",
  "outbound_webhooks.secret_sealed",
  "provider_connections.credentials",
  "provider_connections.smtp_webhook_secret",
  "provider_setup_sessions.external_id_sealed",
  "smtp_bounce_mailboxes.credentials",
];

/**
 * Idempotently re-seals every `ENCRYPTION_KEYS`-sealed column whose stored key
 * version is older than `CredentialCipher.newestKeyVersion` (or legacy JSON
 * ciphertext) in bounded batches with optimistic per-row concurrency guards so
 * concurrent rotations are never overwritten.
 */
export const resealEncryptionKeys = (options?: {
  readonly batchSize?: number;
}) =>
  Effect.gen(function* runResealSweep() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const batchSize = Math.max(1, options?.batchSize ?? DEFAULT_BATCH_SIZE);
    const tables: ResealColumnReport[] = [];
    let totalResealed = 0;
    let totalSkipped = 0;
    let totalUnreadable = 0;

    for (const key of SEALED_COLUMN_KEYS) {
      const resealColumn = SEALED_COLUMN_RESEALERS[key];
      const result = yield* resealColumn(db, cipher, batchSize);

      totalResealed += result.resealed;
      totalSkipped += result.skipped;
      totalUnreadable += result.unreadable;
      tables.push({
        key,
        resealed: result.resealed,
        skipped: result.skipped,
        unreadable: result.unreadable,
      });
    }

    return {
      newestKeyVersion: cipher.newestKeyVersion,
      resealed: totalResealed,
      skipped: totalSkipped,
      tables,
      unreadable: totalUnreadable,
    } satisfies ResealEncryptionKeysReport;
  });
