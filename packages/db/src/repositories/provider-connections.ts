import {
  CredentialCipher,
  currentOrganizationId,
  currentUserId,
  ProviderConnections,
} from "@repo/core";
import type {
  AutoPausedCampaign,
  DueSesHealthPoll,
  ProviderConnectionChanges,
  ProviderConnectionWithCredentials,
  ProviderWebhookAuth,
  StoredNewProviderConnection,
} from "@repo/core";
import type {
  OrganizationId,
  ProviderConnectionId,
  SmtpCredentials,
  StoredLettermintCredentials,
  StoredMailgunCredentials,
  StoredPostmarkCredentials,
  StoredSendGridCredentials,
  StoredSesCredentials,
} from "@repo/domain";
import {
  CampaignIdSchema,
  CredentialsRequired,
  LettermintAccount,
  MailgunAccount,
  newProviderConnectionId,
  normalizeSenderName,
  OrganizationIdSchema,
  PostmarkAccount,
  ProviderConnectionIdSchema,
  ProviderConnectionSchema,
  ProviderConnectionNotFound,
  ProviderKindSchema,
  SendGridAccount,
  SesAccount,
} from "@repo/domain";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  pipe,
  Redacted,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { organizationNotBillingReadOnlyAliasSql } from "../helpers/billing-read-only.ts";
import { makeJsonbCodec } from "../helpers/jsonb-codec.ts";
import {
  decodeStoredLettermintCredentials as decodeLettermintCredentials,
  decodeStoredMailgunCredentials as decodeMailgunCredentials,
  decodeStoredPostmarkCredentials as decodePostmarkCredentials,
  decodeStoredSendGridCredentials as decodeSendGridCredentials,
  decodeStoredSesCredentials as decodeSesCredentials,
  decodeSmtpCredentials,
  encodeStoredLettermintCredentials as encodeLettermintCredentials,
  encodeStoredMailgunCredentials as encodeMailgunCredentials,
  encodeStoredPostmarkCredentials as encodePostmarkCredentials,
  encodeStoredSendGridCredentials as encodeSendGridCredentials,
  encodeStoredSesCredentials as encodeSesCredentials,
  encodeSmtpCredentials,
  encodeSmtpServer as encodeServer,
  withoutCredentials as maskCredentialError,
} from "../helpers/provider-codecs.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import {
  organizations,
  providerConnections,
  sendSlots,
  smtpBounceMailboxes,
} from "../schema.ts";

const decodeConnection = Schema.decodeUnknownEffect(ProviderConnectionSchema);

const decodeProvider = Schema.decodeUnknownEffect(ProviderKindSchema);

const StoredMailgunAccountJson = makeJsonbCodec(MailgunAccount);

export const decodeStoredMailgunAccountJson = StoredMailgunAccountJson.decode;

export const encodeMailgunAccount = StoredMailgunAccountJson.encode;

const StoredPostmarkAccountJson = makeJsonbCodec(PostmarkAccount);

export const decodeStoredPostmarkAccountJson = StoredPostmarkAccountJson.decode;

export const encodePostmarkAccount = StoredPostmarkAccountJson.encode;

const StoredSendGridAccountJson = makeJsonbCodec(SendGridAccount);

export const decodeStoredSendGridAccountJson = StoredSendGridAccountJson.decode;

export const encodeSendGridAccount = StoredSendGridAccountJson.encode;

const StoredLettermintAccountJson = makeJsonbCodec(LettermintAccount);

export const decodeStoredLettermintAccountJson =
  StoredLettermintAccountJson.decode;

export const encodeLettermintAccount = StoredLettermintAccountJson.encode;

const SesAccountSettings = Schema.Struct({
  authMode: SesAccount.fields.authMode,
  configurationSetName: SesAccount.fields.configurationSetName,
  region: SesAccount.fields.region,
  roleArn: SesAccount.fields.roleArn,
  snsConfirmedAt: SesAccount.fields.snsConfirmedAt,
  tenantName: SesAccount.fields.tenantName,
});

const SesAccountSettingsJson = makeJsonbCodec(SesAccountSettings);

const scopedSesTenantStatusReplayId = (
  id: ProviderConnectionId,
  messageId: string
) => {
  const replayPrefix = `ses-tenant-status:${id}:`;

  return messageId.startsWith(replayPrefix)
    ? messageId
    : `${replayPrefix}${messageId}`;
};

const StoredSesAccountJson = makeJsonbCodec(
  Schema.Struct({
    authMode: SesAccount.fields.authMode.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed("access-key" as const))
    ),
    configurationSetName: SesAccount.fields.configurationSetName.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(null))
    ),
    region: SesAccount.fields.region,
    roleArn: SesAccount.fields.roleArn.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(null))
    ),
    snsConfirmedAt: SesAccount.fields.snsConfirmedAt.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(null))
    ),
    tenantName: SesAccount.fields.tenantName.pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(null))
    ),
  })
);

export const decodeStoredSesAccountJson = StoredSesAccountJson.decode;

export const encodeAccount = SesAccountSettingsJson.encode;

// WARNING: a Schema error quotes the value it failed on, here the credentials; replace it before it can reach a log.
const withoutCredentials = maskCredentialError("Provider Connection");

type Target = StoredNewProviderConnection | ProviderConnectionChanges;

type NewCredentials =
  | {
      readonly provider: "smtp";
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    }
  | {
      readonly provider: "ses";
      readonly credentials: typeof StoredSesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly credentials: typeof StoredMailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly credentials: typeof StoredPostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly credentials: typeof StoredSendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly credentials: typeof StoredLettermintCredentials.Type;
    };

const enteredCredentials = (changes: ProviderConnectionChanges) => {
  if (changes.provider === "ses") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "ses",
        });
  }

  if (changes.provider === "mailgun") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "mailgun",
        });
  }

  if (changes.provider === "postmark") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "postmark",
        });
  }

  if (changes.provider === "sendgrid") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "sendgrid",
        });
  }

  if (changes.provider === "lettermint") {
    return changes.credentials === "keep"
      ? Option.none<NewCredentials>()
      : Option.some<NewCredentials>({
          credentials: changes.credentials,
          provider: "lettermint",
        });
  }

  return changes.credentials === "keep"
    ? Option.none<NewCredentials>()
    : Option.some<NewCredentials>({
        credentials: changes.credentials,
        provider: "smtp",
      });
};

const initialSesColumnsForCreate = (
  connection: StoredNewProviderConnection
) => {
  if (connection.provider !== "ses") {
    return {
      sesEnforcementStatus: null,
      sesHealthCheckedAt: null,
      sesProductionAccessEnabled: null,
      sesSendingEnabled: null,
      sesTenantStatus: null,
      sesTenantStatusCause: null,
      sesTenantStatusOrigin: null,
      sesTenantStatusUpdatedAt: null,
    };
  }

  return {
    sesEnforcementStatus: connection.ses.enforcementStatus ?? null,
    sesHealthCheckedAt:
      connection.ses.healthCheckedAt === undefined ||
      connection.ses.healthCheckedAt === null
        ? null
        : DateTime.toDateUtc(connection.ses.healthCheckedAt),
    sesProductionAccessEnabled: connection.ses.productionAccessEnabled ?? null,
    sesSendingEnabled: connection.ses.sendingEnabled ?? null,
    sesTenantStatus: connection.ses.tenantStatus ?? null,
    sesTenantStatusCause: connection.ses.tenantStatusCause ?? null,
    sesTenantStatusOrigin: connection.ses.tenantStatusOrigin ?? null,
    sesTenantStatusUpdatedAt:
      connection.ses.tenantStatusUpdatedAt === undefined ||
      connection.ses.tenantStatusUpdatedAt === null
        ? null
        : DateTime.toDateUtc(connection.ses.tenantStatusUpdatedAt),
  };
};

interface MutableSesUpdateState {
  sesBouncePreflightConfirmedAt: Date | null;
  sesBouncePreflightMessageId: string | null;
  sesBouncePreflightStartedAt: Date | null;
  sesBouncePreflightStatus: string | null;
  sesEnforcementStatus: string | null;
  sesHealthAlertedStatus: string | null;
  sesHealthCheckedAt: Date | null;
  sesProductionAccessEnabled: boolean | null;
  sesSendingEnabled: boolean | null;
  sesTenantStatus: string | null;
  sesTenantStatusAlertedStatus: string | null;
  sesTenantStatusCause: string | null;
  sesTenantStatusOrigin: string | null;
  sesTenantStatusUpdatedAt: Date | null;
  snsConfirmedAt: DateTime.Utc | null;
}

const initialSesColumnsForUpdate = (
  ses: Extract<ProviderConnectionChanges, { readonly provider: "ses" }>["ses"]
) => {
  const state: MutableSesUpdateState = {
    sesBouncePreflightConfirmedAt: null,
    sesBouncePreflightMessageId: null,
    sesBouncePreflightStartedAt: null,
    sesBouncePreflightStatus: null,
    sesEnforcementStatus: ses.enforcementStatus ?? null,
    sesHealthAlertedStatus: null,
    sesHealthCheckedAt:
      ses.healthCheckedAt === undefined || ses.healthCheckedAt === null
        ? null
        : DateTime.toDateUtc(ses.healthCheckedAt),
    sesProductionAccessEnabled: ses.productionAccessEnabled ?? null,
    sesSendingEnabled: ses.sendingEnabled ?? null,
    sesTenantStatus: ses.tenantStatus ?? null,
    sesTenantStatusAlertedStatus: null,
    sesTenantStatusCause: ses.tenantStatusCause ?? null,
    sesTenantStatusOrigin: ses.tenantStatusOrigin ?? null,
    sesTenantStatusUpdatedAt:
      ses.tenantStatusUpdatedAt === undefined ||
      ses.tenantStatusUpdatedAt === null
        ? null
        : DateTime.toDateUtc(ses.tenantStatusUpdatedAt),
    snsConfirmedAt: ses.snsConfirmedAt ?? null,
  };

  return state;
};

const settingsOf = (target: Target) =>
  Effect.gen(function* settingsOfTarget() {
    if (target.provider === "ses") {
      return yield* encodeAccount({
        authMode: target.ses.authMode,
        configurationSetName: target.ses.configurationSetName,
        region: target.ses.region,
        roleArn: target.ses.roleArn,
        snsConfirmedAt: target.ses.snsConfirmedAt ?? null,
        tenantName: target.ses.tenantName ?? null,
      });
    }

    if (target.provider === "mailgun") {
      return yield* encodeMailgunAccount({
        domain: target.mailgun.domain,
        region: target.mailgun.region,
        webhookConfigured: target.mailgun.webhookConfigured ?? false,
      });
    }

    if (target.provider === "postmark") {
      return yield* encodePostmarkAccount({
        messageStream: target.postmark.messageStream,
        streamType: target.postmark.streamType,
        webhookConfigured: target.postmark.webhookConfigured ?? false,
      });
    }

    if (target.provider === "sendgrid") {
      return yield* encodeSendGridAccount({
        webhookConfigured: target.sendgrid?.webhookConfigured ?? false,
        webhookId: target.sendgrid?.webhookId ?? null,
      });
    }

    if (target.provider === "lettermint") {
      return yield* encodeLettermintAccount({
        broadcastRoute: target.lettermint.broadcastRoute,
        sandboxRoute: target.lettermint.sandboxRoute,
        transactionalRoute: target.lettermint.transactionalRoute,
        webhookConfigured: target.lettermint.webhookConfigured ?? false,
      });
    }

    return yield* encodeServer(target.smtp);
  }).pipe(Effect.orDie);

// WARNING: credentials are encoded with `withoutCredentials`, since an encoding error would quote them.
const credentialsJsonOf = (target: NewCredentials) =>
  withoutCredentials(
    Effect.gen(function* credentialsJson() {
      if (target.provider === "ses") {
        return Option.some(yield* encodeSesCredentials(target.credentials));
      }

      if (target.provider === "mailgun") {
        return Option.some(yield* encodeMailgunCredentials(target.credentials));
      }

      if (target.provider === "postmark") {
        return Option.some(
          yield* encodePostmarkCredentials(target.credentials)
        );
      }

      if (target.provider === "sendgrid") {
        return Option.some(
          yield* encodeSendGridCredentials(target.credentials)
        );
      }

      if (target.provider === "lettermint") {
        return Option.some(
          yield* encodeLettermintCredentials(target.credentials)
        );
      }

      if (Option.isNone(target.credentials)) {
        return Option.none<string>();
      }

      return Option.some(
        yield* encodeSmtpCredentials(target.credentials.value)
      );
    })
  );

const inOrganization = (organization: OrganizationId, id: string) =>
  and(
    eq(providerConnections.organizationId, organization),
    eq(providerConnections.id, id)
  );

const sealedFor = (organization: OrganizationId, id: string) =>
  `provider_connections:${organization}:${id}`;

const SMTP_WEBHOOK_SECRET_CACHE_TTL_MS = 15_000;

const MAX_CACHED_SMTP_WEBHOOK_SECRETS = 256;

const WEBHOOK_AUTH_DECODE_CACHE_TTL_MS = 60_000;

const MAX_CACHED_WEBHOOK_AUTH_DECODES = 1024;

const smtpSecretCacheKey = (
  organization: OrganizationId,
  id: string,
  keyVersion: number,
  sealedValue: string
) => `${organization}:${id}:${keyVersion}:${sealedValue}`;

const webhookAuthDecodeCacheKey = (
  organization: OrganizationId,
  id: string,
  provider: string,
  keyVersion: number,
  sealedValue: string
) => `${organization}:${id}:${provider}:${keyVersion}:${sealedValue}`;

const smtpWebhookSealedFor = (organization: OrganizationId, id: string) =>
  `provider_connections_smtp_webhook:${organization}:${id}`;

interface SealedColumns {
  readonly credentials: string | null;
  readonly credentialsKeyVersion: number | null;
}

export interface BounceMailboxRow {
  readonly host: string | null;
  readonly port: number | null;
  readonly security: string | null;
  readonly folder: string | null;
  readonly returnPath: string | null;
  readonly useVerp: boolean | null;
  readonly lastPolledAt: Date | null;
  readonly lastError: string | null;
  readonly consecutiveFailures: number | null;
  readonly nextPollAt: Date | null;
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}

export interface ConnectionRow {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly fromName: string | null;
  readonly fromEmail: string;
  readonly settings: unknown;
  readonly sesProductionAccessEnabled: boolean | null;
  readonly sesEnforcementStatus: string | null;
  readonly sesSendingEnabled: boolean | null;
  readonly sesHealthCheckedAt: Date | null;
  readonly sesTenantStatus: string | null;
  readonly sesTenantStatusOrigin: string | null;
  readonly sesTenantStatusCause: string | null;
  readonly sesTenantStatusUpdatedAt: Date | null;
  readonly sesBouncePreflightStatus: string | null;
  readonly sesBouncePreflightStartedAt: Date | null;
  readonly sesBouncePreflightConfirmedAt: Date | null;
  readonly signsIn: boolean;
  readonly webhookConfigured: boolean;
  readonly emailsPerMinute: number | null;
  readonly suppressionSyncEnabled: boolean;
  readonly suppressionSyncIncludeUnsubscribes: boolean;
  readonly suppressionSyncLastError: string | null;
  readonly suppressionSyncLastErrorAt: Date | null;
  readonly suppressionSyncRetryingCount: number;
  readonly defaultForCampaigns: boolean;
  readonly defaultForTransactional: boolean;
  readonly createdAt: Date;
}

export interface ConnectionWithMailboxRow extends ConnectionRow {
  readonly mailboxHost: string | null;
  readonly mailboxPort: number | null;
  readonly mailboxSecurity: string | null;
  readonly mailboxFolder: string | null;
  readonly mailboxReturnPath: string | null;
  readonly mailboxUseVerp: boolean | null;
  readonly mailboxLastPolledAt: Date | null;
  readonly mailboxLastError: string | null;
  readonly mailboxConsecutiveFailures: number | null;
  readonly mailboxNextPollAt: Date | null;
  readonly mailboxCreatedAt: Date | null;
  readonly mailboxUpdatedAt: Date | null;
}

const connectionColumns = {
  createdAt: providerConnections.createdAt,
  defaultForCampaigns: providerConnections.defaultForCampaigns,
  defaultForTransactional: providerConnections.defaultForTransactional,
  emailsPerMinute: providerConnections.emailsPerMinute,
  fromEmail: providerConnections.fromEmail,
  fromName: providerConnections.fromName,
  id: providerConnections.id,
  name: providerConnections.name,
  provider: providerConnections.provider,
  sesBouncePreflightConfirmedAt:
    providerConnections.sesBouncePreflightConfirmedAt,
  sesBouncePreflightStartedAt: providerConnections.sesBouncePreflightStartedAt,
  sesBouncePreflightStatus: providerConnections.sesBouncePreflightStatus,
  sesEnforcementStatus: providerConnections.sesEnforcementStatus,
  sesHealthCheckedAt: providerConnections.sesHealthCheckedAt,
  sesProductionAccessEnabled: providerConnections.sesProductionAccessEnabled,
  sesSendingEnabled: providerConnections.sesSendingEnabled,
  sesTenantStatus: providerConnections.sesTenantStatus,
  sesTenantStatusCause: providerConnections.sesTenantStatusCause,
  sesTenantStatusOrigin: providerConnections.sesTenantStatusOrigin,
  sesTenantStatusUpdatedAt: providerConnections.sesTenantStatusUpdatedAt,
  settings: providerConnections.settings,
  signsIn: sql<boolean>`${providerConnections.credentials} is not null`,
  suppressionSyncEnabled: providerConnections.suppressionSyncEnabled,
  suppressionSyncIncludeUnsubscribes:
    providerConnections.suppressionSyncIncludeUnsubscribes,
  suppressionSyncLastError: providerConnections.suppressionSyncLastError,
  suppressionSyncLastErrorAt: providerConnections.suppressionSyncLastErrorAt,
  suppressionSyncRetryingCount:
    providerConnections.suppressionSyncRetryingCount,
  webhookConfigured: sql<boolean>`${providerConnections.smtpWebhookSecret} is not null`,
};

const smtpBounceMailboxColumns = {
  mailboxConsecutiveFailures: smtpBounceMailboxes.consecutiveFailures,
  mailboxCreatedAt: smtpBounceMailboxes.createdAt,
  mailboxFolder: smtpBounceMailboxes.folder,
  mailboxHost: smtpBounceMailboxes.host,
  mailboxLastError: smtpBounceMailboxes.lastError,
  mailboxLastPolledAt: smtpBounceMailboxes.lastPolledAt,
  mailboxNextPollAt: smtpBounceMailboxes.nextPollAt,
  mailboxPort: smtpBounceMailboxes.port,
  mailboxReturnPath: smtpBounceMailboxes.returnPath,
  mailboxSecurity: smtpBounceMailboxes.security,
  mailboxUpdatedAt: smtpBounceMailboxes.updatedAt,
  mailboxUseVerp: smtpBounceMailboxes.useVerp,
};

export const connectionWithMailboxColumns = {
  ...connectionColumns,
  ...smtpBounceMailboxColumns,
};

export const smtpBounceMailboxJoin = and(
  eq(smtpBounceMailboxes.organizationId, providerConnections.organizationId),
  eq(smtpBounceMailboxes.providerConnectionId, providerConnections.id)
);

const mailboxFromJoined = (row: ConnectionWithMailboxRow) => {
  if (row.mailboxHost === null) {
    return null;
  }

  return {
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
  } satisfies BounceMailboxRow;
};

const toBounceMailbox = (row: BounceMailboxRow | null) => {
  if (row === null || row.host === null) {
    return null;
  }

  if (row.createdAt === null || row.updatedAt === null) {
    return null;
  }

  return {
    consecutiveFailures: row.consecutiveFailures,
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    folder: row.folder,
    host: row.host,
    lastError: row.lastError,
    lastPolledAt:
      row.lastPolledAt === null
        ? null
        : DateTime.fromDateUnsafe(row.lastPolledAt),
    nextPollAt:
      row.nextPollAt === null ? null : DateTime.fromDateUnsafe(row.nextPollAt),
    port: row.port,
    returnPath: row.returnPath,
    security: row.security,
    updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    useVerp: row.useVerp,
  };
};

export const toConnection = (
  row: ConnectionRow,
  mailboxRow: BounceMailboxRow | null = null
) =>
  Effect.gen(function* toDomainConnection() {
    const basics = {
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      defaultForCampaigns: row.defaultForCampaigns,
      defaultForTransactional: row.defaultForTransactional,
      emailsPerMinute: row.emailsPerMinute,
      from: {
        email: row.fromEmail,
        name: normalizeSenderName(row.fromName),
      },
      id: row.id,
      name: row.name,
      provider: row.provider,
    };

    const suppressionSync = {
      enabled: row.suppressionSyncEnabled,
      includeUnsubscribes: row.suppressionSyncIncludeUnsubscribes,
      lastError: row.suppressionSyncLastError,
      lastErrorAt:
        row.suppressionSyncLastErrorAt === null
          ? null
          : DateTime.fromDateUnsafe(row.suppressionSyncLastErrorAt),
      retryingCount: row.suppressionSyncRetryingCount,
    };

    if (row.provider === "ses") {
      const sesSettings = yield* decodeStoredSesAccountJson(row.settings);

      const bouncePreflight =
        row.sesBouncePreflightStatus !== null &&
        row.sesBouncePreflightStartedAt !== null
          ? {
              confirmedAt:
                row.sesBouncePreflightConfirmedAt === null
                  ? null
                  : DateTime.fromDateUnsafe(row.sesBouncePreflightConfirmedAt),
              startedAt: DateTime.fromDateUnsafe(
                row.sesBouncePreflightStartedAt
              ),
              status: row.sesBouncePreflightStatus,
            }
          : null;

      return yield* decodeConnection({
        ...basics,
        ses: {
          ...sesSettings,
          bouncePreflight,
          enforcementStatus: row.sesEnforcementStatus,
          healthCheckedAt:
            row.sesHealthCheckedAt === null
              ? null
              : DateTime.fromDateUnsafe(row.sesHealthCheckedAt),
          productionAccessEnabled: row.sesProductionAccessEnabled,
          sendingEnabled: row.sesSendingEnabled,
          tenantStatus: row.sesTenantStatus,
          tenantStatusCause: row.sesTenantStatusCause,
          tenantStatusOrigin: row.sesTenantStatusOrigin,
          tenantStatusUpdatedAt:
            row.sesTenantStatusUpdatedAt === null
              ? null
              : DateTime.fromDateUnsafe(row.sesTenantStatusUpdatedAt),
        },
        suppressionSync,
      });
    }

    if (row.provider === "mailgun") {
      return yield* decodeConnection({
        ...basics,
        mailgun: yield* decodeStoredMailgunAccountJson(row.settings),
        suppressionSync,
      });
    }

    if (row.provider === "postmark") {
      return yield* decodeConnection({
        ...basics,
        postmark: yield* decodeStoredPostmarkAccountJson(row.settings),
        suppressionSync,
      });
    }

    if (row.provider === "sendgrid") {
      return yield* decodeConnection({
        ...basics,
        sendgrid: yield* decodeStoredSendGridAccountJson(row.settings),
        suppressionSync,
      });
    }

    if (row.provider === "lettermint") {
      return yield* decodeConnection({
        ...basics,
        lettermint: yield* decodeStoredLettermintAccountJson(row.settings),
      });
    }

    return yield* decodeConnection({
      ...basics,
      bounceMailbox: toBounceMailbox(mailboxRow),
      signsIn: row.signsIn,
      smtp: row.settings,
      webhookConfigured: row.webhookConfigured,
    });
  }).pipe(Effect.orDie);

const readLivePgBossSuppressionSyncRetryingCount = (
  db: typeof Database.Service,
  organization: OrganizationId,
  connectionId: ProviderConnectionId,
  excludeCurrentActive: number
) =>
  Effect.gen(function* readLivePgBossRetryingCount() {
    const { rows: existsRows } = yield* db
      .execute<{ readonly exists: boolean }>(
        sql`select to_regclass('pgboss.job') is not null as exists`
      )
      .pipe(Effect.orDie);

    if (existsRows[0]?.exists !== true) {
      return null;
    }

    const { rows } = yield* db
      .execute<{ readonly cnt: number }>(sql`
        select count(*)::int as cnt
        from pgboss.job
        where name = 'provider-suppression-sync'
          and group_id = ${organization}
          and data->>'providerConnectionId' = ${connectionId}
          and (
            state = 'retry'
            or state = 'active'
            or (
              state = 'created'
              and coalesce(nullif(data->>'scheduledAttempt', '')::int, 1) > 1
            )
          )
      `)
      .pipe(Effect.orDie);

    return Math.max(0, (rows[0]?.cnt ?? 0) - excludeCurrentActive);
  });

const toConnectionFromJoined = (row: ConnectionWithMailboxRow) =>
  toConnection(row, mailboxFromJoined(row));

/**
 * An Organization's Provider Connections in Postgres. Credentials are sealed
 * before they are written and opened only by `withCredentials`, so nothing
 * else ever holds them in plain text. Every query is scoped to the request's
 * `CurrentOrganization`. A failed query is a defect; credentials that no
 * longer open fail with `CredentialsUnreadable`.
 */
export const ProviderConnectionsLive = Layer.effect(
  ProviderConnections,
  Effect.gen(function* providerConnectionsRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;

    const webhookAuthDecodeCache = new Map<
      string,
      {
        readonly auth: ProviderWebhookAuth;
        readonly expiresAtMs: number;
      }
    >();

    const invalidateWebhookAuthDecode = (
      organization: OrganizationId,
      id: string
    ) => {
      const prefix = `${organization}:${id}:`;

      for (const key of webhookAuthDecodeCache.keys()) {
        if (key.startsWith(prefix)) {
          webhookAuthDecodeCache.delete(key);
        }
      }
    };

    const setCachedWebhookAuthDecode = (
      key: string,
      auth: ProviderWebhookAuth,
      nowMs: number
    ) => {
      if (webhookAuthDecodeCache.has(key)) {
        webhookAuthDecodeCache.delete(key);
      } else if (
        webhookAuthDecodeCache.size >= MAX_CACHED_WEBHOOK_AUTH_DECODES
      ) {
        const oldest = webhookAuthDecodeCache.keys().next().value;

        if (oldest !== undefined) {
          webhookAuthDecodeCache.delete(oldest);
        }
      }

      webhookAuthDecodeCache.set(key, {
        auth,
        expiresAtMs: nowMs + WEBHOOK_AUTH_DECODE_CACHE_TTL_MS,
      });
    };

    const smtpWebhookSecretCache = new Map<
      string,
      {
        readonly expiresAtMs: number;
        readonly secret: Redacted.Redacted<string>;
      }
    >();

    const invalidateSmtpWebhookSecret = (
      organization: OrganizationId,
      id: string
    ) => {
      const prefix = `${organization}:${id}:`;

      for (const key of smtpWebhookSecretCache.keys()) {
        if (key.startsWith(prefix)) {
          smtpWebhookSecretCache.delete(key);
        }
      }
    };

    const setCachedSmtpWebhookSecret = (
      key: string,
      secret: Redacted.Redacted<string>,
      nowMs: number
    ) => {
      if (smtpWebhookSecretCache.has(key)) {
        smtpWebhookSecretCache.delete(key);
      } else if (
        smtpWebhookSecretCache.size >= MAX_CACHED_SMTP_WEBHOOK_SECRETS
      ) {
        const oldest = smtpWebhookSecretCache.keys().next().value;

        if (oldest !== undefined) {
          smtpWebhookSecretCache.delete(oldest);
        }
      }

      smtpWebhookSecretCache.set(key, {
        expiresAtMs: nowMs + SMTP_WEBHOOK_SECRET_CACHE_TTL_MS,
        secret,
      });
    };

    // WARNING: every change to which connection is the Organization's default for Campaigns, a delete included, locks `organizations` with `no key update` first, so two at once can't both find none and fail on the index's one default, nor a create miss a default being deleted.
    const sealedColumns = (
      organization: OrganizationId,
      id: string,
      target: NewCredentials
    ) =>
      Effect.gen(function* sealCredentials() {
        const json = yield* credentialsJsonOf(target);

        if (Option.isNone(json)) {
          return {
            credentials: null,
            credentialsKeyVersion: null,
          } satisfies SealedColumns;
        }

        const sealed = yield* cipher.seal(
          Redacted.make(json.value),
          sealedFor(organization, id)
        );

        return {
          credentials: sealed.value,
          credentialsKeyVersion: sealed.keyVersion,
        } satisfies SealedColumns;
      });

    const preserveSesSnsOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<ProviderConnectionChanges, { readonly provider: "ses" }>
    ) =>
      Effect.gen(function* preserveSesSnsState() {
        const [existing] = yield* db
          .select({
            provider: providerConnections.provider,
            sesBouncePreflightConfirmedAt:
              providerConnections.sesBouncePreflightConfirmedAt,
            sesBouncePreflightMessageId:
              providerConnections.sesBouncePreflightMessageId,
            sesBouncePreflightStartedAt:
              providerConnections.sesBouncePreflightStartedAt,
            sesBouncePreflightStatus:
              providerConnections.sesBouncePreflightStatus,
            sesEnforcementStatus: providerConnections.sesEnforcementStatus,
            sesHealthAlertedStatus: providerConnections.sesHealthAlertedStatus,
            sesHealthCheckedAt: providerConnections.sesHealthCheckedAt,
            sesProductionAccessEnabled:
              providerConnections.sesProductionAccessEnabled,
            sesSendingEnabled: providerConnections.sesSendingEnabled,
            sesTenantStatus: providerConnections.sesTenantStatus,
            sesTenantStatusAlertedStatus:
              providerConnections.sesTenantStatusAlertedStatus,
            sesTenantStatusCause: providerConnections.sesTenantStatusCause,
            sesTenantStatusOrigin: providerConnections.sesTenantStatusOrigin,
            sesTenantStatusUpdatedAt:
              providerConnections.sesTenantStatusUpdatedAt,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("no key update")
          .pipe(Effect.orDie);

        const state = initialSesColumnsForUpdate(changes.ses);
        const nextTenantName = changes.ses.tenantName ?? null;

        if (existing?.provider === "ses") {
          const existingAccount = yield* decodeStoredSesAccountJson(
            existing.settings
          ).pipe(Effect.orDie);

          const sameAccount =
            existingAccount.region === changes.ses.region &&
            existingAccount.authMode === changes.ses.authMode &&
            existingAccount.roleArn === changes.ses.roleArn &&
            changes.credentials === "keep";

          const sameTarget =
            sameAccount &&
            existingAccount.configurationSetName ===
              changes.ses.configurationSetName;

          const sameTenant =
            sameAccount && existingAccount.tenantName === nextTenantName;

          if (sameTarget && changes.ses.snsConfirmedAt === undefined) {
            state.snsConfirmedAt = existingAccount.snsConfirmedAt;
          }

          if (sameTarget) {
            state.sesBouncePreflightConfirmedAt =
              existing.sesBouncePreflightConfirmedAt;
            state.sesBouncePreflightMessageId =
              existing.sesBouncePreflightMessageId;
            state.sesBouncePreflightStartedAt =
              existing.sesBouncePreflightStartedAt;
            state.sesBouncePreflightStatus = existing.sesBouncePreflightStatus;
          }

          if (
            sameAccount &&
            changes.ses.productionAccessEnabled === undefined
          ) {
            state.sesEnforcementStatus = existing.sesEnforcementStatus;
            state.sesHealthAlertedStatus = existing.sesHealthAlertedStatus;
            state.sesHealthCheckedAt = existing.sesHealthCheckedAt;
            state.sesProductionAccessEnabled =
              existing.sesProductionAccessEnabled;
            state.sesSendingEnabled = existing.sesSendingEnabled;
          }

          if (
            sameTenant &&
            nextTenantName !== null &&
            changes.ses.tenantStatus === undefined
          ) {
            state.sesTenantStatus = existing.sesTenantStatus;
            state.sesTenantStatusAlertedStatus =
              existing.sesTenantStatusAlertedStatus;
            state.sesTenantStatusCause = existing.sesTenantStatusCause;
            state.sesTenantStatusOrigin = existing.sesTenantStatusOrigin;
            state.sesTenantStatusUpdatedAt = existing.sesTenantStatusUpdatedAt;
          }
        }

        const settings = yield* encodeAccount({
          authMode: changes.ses.authMode,
          configurationSetName: changes.ses.configurationSetName,
          region: changes.ses.region,
          roleArn: changes.ses.roleArn,
          snsConfirmedAt: state.snsConfirmedAt,
          tenantName: nextTenantName,
        }).pipe(Effect.orDie);

        return {
          sesBouncePreflightConfirmedAt: state.sesBouncePreflightConfirmedAt,
          sesBouncePreflightMessageId: state.sesBouncePreflightMessageId,
          sesBouncePreflightStartedAt: state.sesBouncePreflightStartedAt,
          sesBouncePreflightStatus: state.sesBouncePreflightStatus,
          sesEnforcementStatus: state.sesEnforcementStatus,
          sesHealthAlertedStatus: state.sesHealthAlertedStatus,
          sesHealthCheckedAt: state.sesHealthCheckedAt,
          sesProductionAccessEnabled: state.sesProductionAccessEnabled,
          sesSendingEnabled: state.sesSendingEnabled,
          sesTenantStatus: state.sesTenantStatus,
          sesTenantStatusAlertedStatus: state.sesTenantStatusAlertedStatus,
          sesTenantStatusCause: state.sesTenantStatusCause,
          sesTenantStatusOrigin: state.sesTenantStatusOrigin,
          sesTenantStatusUpdatedAt: state.sesTenantStatusUpdatedAt,
          settings,
        };
      });

    const preserveMailgunWebhookOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<
        ProviderConnectionChanges,
        { readonly provider: "mailgun" }
      >,
      initialSettings: Schema.Json,
      initialEntered: Option.Option<NewCredentials>
    ) =>
      Effect.gen(function* preserveMailgunState() {
        const [existing] = yield* db
          .select({
            credentials: providerConnections.credentials,
            credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            provider: providerConnections.provider,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("no key update")
          .pipe(Effect.orDie);

        if (existing === undefined || existing.provider !== "mailgun") {
          return { entered: initialEntered, settings: initialSettings };
        }

        const existingAccount = yield* decodeStoredMailgunAccountJson(
          existing.settings
        ).pipe(Effect.orDie);

        const sameTarget =
          existingAccount.region === changes.mailgun.region &&
          existingAccount.domain === changes.mailgun.domain;

        if (!sameTarget) {
          return { entered: initialEntered, settings: initialSettings };
        }

        let entered = initialEntered;

        let webhookConfigured =
          changes.mailgun.webhookConfigured ??
          existingAccount.webhookConfigured;

        if (
          changes.credentials !== "keep" &&
          changes.credentials.httpSigningKey === undefined &&
          existing.credentials !== null &&
          existing.credentialsKeyVersion !== null
        ) {
          const openedExisting = yield* cipher
            .open(
              {
                keyVersion: existing.credentialsKeyVersion,
                value: existing.credentials,
              },
              sealedFor(organization, id)
            )
            .pipe(
              Effect.flatMap((json) =>
                withoutCredentials(
                  decodeMailgunCredentials(Redacted.value(json))
                )
              ),
              Effect.asSome,
              Effect.catchTag("CredentialsUnreadable", () => Effect.succeedNone)
            );

          if (
            Option.isSome(openedExisting) &&
            openedExisting.value.httpSigningKey !== undefined
          ) {
            entered = Option.some<NewCredentials>({
              credentials: {
                apiKey: changes.credentials.apiKey,
                httpSigningKey: openedExisting.value.httpSigningKey,
              },
              provider: "mailgun",
            });
          } else if (Option.isNone(openedExisting)) {
            webhookConfigured = changes.mailgun.webhookConfigured ?? false;
          }
        }

        const settings = yield* encodeMailgunAccount({
          domain: changes.mailgun.domain,
          region: changes.mailgun.region,
          webhookConfigured,
        }).pipe(Effect.orDie);

        return { entered, settings };
      });

    const preservePostmarkWebhookOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<
        ProviderConnectionChanges,
        { readonly provider: "postmark" }
      >,
      initialSettings: Schema.Json,
      initialEntered: Option.Option<NewCredentials>
    ) =>
      Effect.gen(function* preservePostmarkState() {
        const [existing] = yield* db
          .select({
            credentials: providerConnections.credentials,
            credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            provider: providerConnections.provider,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("no key update")
          .pipe(Effect.orDie);

        if (existing === undefined || existing.provider !== "postmark") {
          return { entered: initialEntered, settings: initialSettings };
        }

        const existingAccount = yield* decodeStoredPostmarkAccountJson(
          existing.settings
        ).pipe(Effect.orDie);

        const sameTarget =
          existingAccount.messageStream === changes.postmark.messageStream;

        if (!sameTarget) {
          return { entered: initialEntered, settings: initialSettings };
        }

        let entered = initialEntered;

        let webhookConfigured =
          changes.postmark.webhookConfigured ??
          existingAccount.webhookConfigured;

        if (
          changes.credentials !== "keep" &&
          changes.credentials.webhookSecret === undefined &&
          existing.credentials !== null &&
          existing.credentialsKeyVersion !== null
        ) {
          const openedExisting = yield* cipher
            .open(
              {
                keyVersion: existing.credentialsKeyVersion,
                value: existing.credentials,
              },
              sealedFor(organization, id)
            )
            .pipe(
              Effect.flatMap((json) =>
                withoutCredentials(
                  decodePostmarkCredentials(Redacted.value(json))
                )
              ),
              Effect.asSome,
              Effect.catchTag("CredentialsUnreadable", () => Effect.succeedNone)
            );

          if (
            Option.isSome(openedExisting) &&
            openedExisting.value.webhookSecret !== undefined
          ) {
            entered = Option.some<NewCredentials>({
              credentials: {
                serverToken: changes.credentials.serverToken,
                webhookSecret: openedExisting.value.webhookSecret,
              },
              provider: "postmark",
            });
          } else if (Option.isNone(openedExisting)) {
            webhookConfigured = changes.postmark.webhookConfigured ?? false;
          }
        }

        const settings = yield* encodePostmarkAccount({
          messageStream: changes.postmark.messageStream,
          streamType: changes.postmark.streamType,
          webhookConfigured,
        }).pipe(Effect.orDie);

        return { entered, settings };
      });

    const preserveLettermintWebhookOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<
        ProviderConnectionChanges,
        { readonly provider: "lettermint" }
      >,
      initialSettings: Schema.Json,
      initialEntered: Option.Option<NewCredentials>
    ) =>
      Effect.gen(function* preserveLettermintState() {
        const [existing] = yield* db
          .select({
            credentials: providerConnections.credentials,
            credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            provider: providerConnections.provider,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("no key update")
          .pipe(Effect.orDie);

        if (existing === undefined || existing.provider !== "lettermint") {
          return { entered: initialEntered, settings: initialSettings };
        }

        const existingAccount = yield* decodeStoredLettermintAccountJson(
          existing.settings
        ).pipe(Effect.orDie);

        const sameTarget =
          existingAccount.transactionalRoute ===
            changes.lettermint.transactionalRoute &&
          (existingAccount.broadcastRoute ?? "") ===
            (changes.lettermint.broadcastRoute ?? "") &&
          (existingAccount.sandboxRoute ?? "") ===
            (changes.lettermint.sandboxRoute ?? "");

        if (!sameTarget) {
          return { entered: initialEntered, settings: initialSettings };
        }

        let entered = initialEntered;

        let webhookConfigured =
          changes.lettermint.webhookConfigured ??
          existingAccount.webhookConfigured;

        if (
          changes.credentials !== "keep" &&
          changes.credentials.webhookSecret === undefined &&
          existing.credentials !== null &&
          existing.credentialsKeyVersion !== null
        ) {
          const openedExisting = yield* cipher
            .open(
              {
                keyVersion: existing.credentialsKeyVersion,
                value: existing.credentials,
              },
              sealedFor(organization, id)
            )
            .pipe(
              Effect.flatMap((json) =>
                withoutCredentials(
                  decodeLettermintCredentials(Redacted.value(json))
                )
              ),
              Effect.asSome,
              Effect.catchTag("CredentialsUnreadable", () => Effect.succeedNone)
            );

          if (
            Option.isSome(openedExisting) &&
            openedExisting.value.webhookSecret !== undefined
          ) {
            entered = Option.some<NewCredentials>({
              credentials: {
                apiToken: changes.credentials.apiToken,
                webhookSecret: openedExisting.value.webhookSecret,
              },
              provider: "lettermint",
            });
          } else if (Option.isNone(openedExisting)) {
            webhookConfigured = changes.lettermint.webhookConfigured ?? false;
          }
        }

        const settings = yield* encodeLettermintAccount({
          broadcastRoute: changes.lettermint.broadcastRoute,
          sandboxRoute: changes.lettermint.sandboxRoute,
          transactionalRoute: changes.lettermint.transactionalRoute,
          webhookConfigured,
        }).pipe(Effect.orDie);

        return { entered, settings };
      });

    const preserveSendGridWebhookOnUpdate = (
      organization: OrganizationId,
      id: string,
      changes: Extract<
        ProviderConnectionChanges,
        { readonly provider: "sendgrid" }
      >,
      initialSettings: Schema.Json,
      initialEntered: Option.Option<NewCredentials>
    ) =>
      Effect.gen(function* preserveSendGridState() {
        const [existing] = yield* db
          .select({
            credentials: providerConnections.credentials,
            credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            provider: providerConnections.provider,
            settings: providerConnections.settings,
          })
          .from(providerConnections)
          .where(inOrganization(organization, id))
          .for("no key update")
          .pipe(Effect.orDie);

        if (existing === undefined || existing.provider !== "sendgrid") {
          return { entered: initialEntered, settings: initialSettings };
        }

        const existingAccount = yield* decodeStoredSendGridAccountJson(
          existing.settings
        ).pipe(Effect.orDie);

        let entered = initialEntered;

        let webhookConfigured =
          changes.sendgrid?.webhookConfigured ??
          existingAccount.webhookConfigured;

        const webhookId =
          changes.sendgrid?.webhookId === undefined
            ? existingAccount.webhookId
            : changes.sendgrid.webhookId;

        if (
          changes.credentials !== "keep" &&
          changes.credentials.webhookPublicKey === undefined &&
          existing.credentials !== null &&
          existing.credentialsKeyVersion !== null
        ) {
          const openedExisting = yield* cipher
            .open(
              {
                keyVersion: existing.credentialsKeyVersion,
                value: existing.credentials,
              },
              sealedFor(organization, id)
            )
            .pipe(
              Effect.flatMap((json) =>
                withoutCredentials(
                  decodeSendGridCredentials(Redacted.value(json))
                )
              ),
              Effect.asSome,
              Effect.catchTag("CredentialsUnreadable", () => Effect.succeedNone)
            );

          if (
            Option.isSome(openedExisting) &&
            openedExisting.value.webhookPublicKey !== undefined
          ) {
            entered = Option.some<NewCredentials>({
              credentials: {
                apiKey: changes.credentials.apiKey,
                webhookPublicKey: openedExisting.value.webhookPublicKey,
              },
              provider: "sendgrid",
            });
          } else if (Option.isNone(openedExisting)) {
            webhookConfigured = changes.sendgrid?.webhookConfigured ?? false;
          }
        }

        const settings = yield* encodeSendGridAccount({
          webhookConfigured,
          webhookId,
        }).pipe(Effect.orDie);

        return { entered, settings };
      });

    const pauseActiveCampaignsForSesTenant = (
      organization: OrganizationId,
      connectionId: ProviderConnectionId,
      tenantName: string,
      cause: string | null
    ) =>
      Effect.gen(function* pauseTenantCampaigns() {
        const trimmedCause = cause?.trim() ?? "";

        const detailSuffix = trimmedCause === "" ? "" : ` (${trimmedCause})`;

        const pauseDetail = `AWS SES disabled sending for tenant "${tenantName}"${detailSuffix}.`;

        const { rows: pausedRows } = yield* db
          .execute<{
            readonly id: string;
            readonly recipients_failed: number;
            readonly recipients_sent: number;
            readonly recipients_total: number;
            readonly subject: string;
          }>(sql`
            with target_campaigns as (
              select id
              from campaigns
              where organization_id = ${organization}
                and provider_connection_id = ${connectionId}
                and status = 'sending'
                and recipients_sent + recipients_failed < recipients_total
              order by id asc
              for update
            )
            update campaigns as c
            set status = 'paused',
              pause_reason = 'ses-tenant-disabled',
              pause_detail = ${pauseDetail},
              updated_at = now()
            from target_campaigns as tc
            where c.id = tc.id
            returning c.id, c.subject, c.recipients_total, c.recipients_sent, c.recipients_failed
          `)
          .pipe(Effect.orDie);

        return pausedRows.map(
          (paused) =>
            ({
              campaignId: CampaignIdSchema.make(paused.id),
              campaignSubject: paused.subject,
              detail: pauseDetail,
              reason: "ses-tenant-disabled",
              remaining: Math.max(
                0,
                paused.recipients_total -
                  paused.recipients_sent -
                  paused.recipients_failed
              ),
            }) satisfies AutoPausedCampaign
        );
      });

    return {
      all: Effect.gen(function* allConnections() {
        const organization = yield* currentOrganizationId;

        const rows = yield* db
          .select(connectionWithMailboxColumns)
          .from(providerConnections)
          .leftJoin(smtpBounceMailboxes, smtpBounceMailboxJoin)
          .where(eq(providerConnections.organizationId, organization))
          .orderBy(
            asc(providerConnections.createdAt),
            asc(providerConnections.id)
          );

        return yield* pipe(rows, Effect.forEach(toConnectionFromJoined));
      }).pipe(Effect.orDie),

      defaultForTransactional: Effect.gen(function* getTransactionalDefault() {
        const organization = yield* currentOrganizationId;

        const [row] = yield* db
          .select(connectionWithMailboxColumns)
          .from(providerConnections)
          .leftJoin(smtpBounceMailboxes, smtpBounceMailboxJoin)
          .where(
            and(
              eq(providerConnections.organizationId, organization),
              eq(providerConnections.defaultForTransactional, true)
            )
          );

        return row === undefined
          ? Option.none()
          : Option.some(yield* toConnectionFromJoined(row));
      }).pipe(Effect.orDie),

      get: (id) =>
        Effect.gen(function* getConnection() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select(connectionWithMailboxColumns)
            .from(providerConnections)
            .leftJoin(smtpBounceMailboxes, smtpBounceMailboxJoin)
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ProviderConnectionNotFound();
          }

          return yield* toConnectionFromJoined(row);
        }),

      existsSesConnection: (id) =>
        Effect.gen(function* checkSesConnectionExists() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({ id: providerConnections.id })
            .from(providerConnections)
            .innerJoin(
              organizations,
              and(
                eq(organizations.id, providerConnections.organizationId),
                isNull(organizations.deletingAt)
              )
            )
            .where(
              and(
                inOrganization(organization, id),
                eq(providerConnections.provider, "ses")
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          return row !== undefined;
        }),

      create: (connection) =>
        Effect.gen(function* createOrganizationConnection() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const created = yield* db
            .transaction(() =>
              Effect.gen(function* createConnection() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const id =
                  (connection.provider === "ses" ||
                    connection.provider === "mailgun" ||
                    connection.provider === "postmark" ||
                    connection.provider === "sendgrid" ||
                    connection.provider === "lettermint") &&
                  connection.reservedId !== undefined
                    ? connection.reservedId
                    : yield* newProviderConnectionId.pipe(
                        Effect.provideService(SecureRandom.SecureRandom, random)
                      );

                const sealed = yield* sealedColumns(
                  organization,
                  id,
                  connection
                );

                const supportsSuppressionSync =
                  connection.provider === "ses" ||
                  connection.provider === "mailgun" ||
                  connection.provider === "postmark" ||
                  connection.provider === "sendgrid";

                const suppressionSyncEnabled = supportsSuppressionSync
                  ? (connection.suppressionSync?.enabled ?? false)
                  : false;

                const suppressionSyncIncludeUnsubscribes =
                  supportsSuppressionSync
                    ? (connection.suppressionSync?.includeUnsubscribes ?? false)
                    : false;

                const [inserted] = yield* db
                  .insert(providerConnections)
                  .values({
                    ...sealed,
                    emailsPerMinute: Option.getOrNull(
                      connection.emailsPerMinute
                    ),
                    fromEmail: connection.from.email,
                    fromName: normalizeSenderName(connection.from.name),
                    id,
                    name: connection.name,
                    organizationId: organization,
                    defaultForCampaigns: sql`not exists (
                select 1 from ${providerConnections}
                where ${providerConnections.organizationId} = ${organization}
                  and ${providerConnections.defaultForCampaigns}
              )`,
                    defaultForTransactional: sql`not exists (
                select 1 from ${providerConnections}
                where ${providerConnections.organizationId} = ${organization}
                  and ${providerConnections.defaultForTransactional}
              )`,
                    provider: connection.provider,
                    suppressionSyncEnabled,
                    suppressionSyncIncludeUnsubscribes,
                    ...initialSesColumnsForCreate(connection),
                    settings: yield* settingsOf(connection),
                  })
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (inserted === undefined) {
                  return yield* Effect.die(
                    new Error("Inserting a Provider Connection returned no row")
                  );
                }

                return yield* toConnection(inserted);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          return created;
        }),

      // WARNING: the partial unique index allows one default per Organization at every moment, so the old default is cleared before the new one is set, with the Organization's defaults locked.
      makeCampaignDefault: (id) =>
        Effect.gen(function* makeOrganizationCampaignDefault() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* makeCampaignDefault() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select(connectionWithMailboxColumns)
                  .from(providerConnections)
                  .leftJoin(smtpBounceMailboxes, smtpBounceMailboxJoin)
                  .where(inOrganization(organization, id))
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                if (existing.defaultForCampaigns) {
                  const connection = yield* toConnectionFromJoined(existing);

                  return { changed: false, connection };
                }

                yield* db
                  .update(providerConnections)
                  .set({ defaultForCampaigns: false })
                  .where(
                    and(
                      eq(providerConnections.organizationId, organization),
                      eq(providerConnections.defaultForCampaigns, true)
                    )
                  )
                  .pipe(Effect.orDie);

                const [made] = yield* db
                  .update(providerConnections)
                  .set({ defaultForCampaigns: true })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (made === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const connection = yield* toConnection(
                  made,
                  mailboxFromJoined(existing)
                );

                return { changed: true, connection };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      // WARNING: the partial unique index allows one transactional default per Organization at every moment, so the old default is cleared before the new one is set, with the Organization's defaults locked.
      makeTransactionalDefault: (id) =>
        Effect.gen(function* makeOrganizationTransactionalDefault() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* makeTransactionalDefault() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select(connectionWithMailboxColumns)
                  .from(providerConnections)
                  .leftJoin(smtpBounceMailboxes, smtpBounceMailboxJoin)
                  .where(inOrganization(organization, id))
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                if (existing.defaultForTransactional) {
                  const connection = yield* toConnectionFromJoined(existing);

                  return { changed: false, connection };
                }

                yield* db
                  .update(providerConnections)
                  .set({ defaultForTransactional: false })
                  .where(
                    and(
                      eq(providerConnections.organizationId, organization),
                      eq(providerConnections.defaultForTransactional, true)
                    )
                  )
                  .pipe(Effect.orDie);

                const [made] = yield* db
                  .update(providerConnections)
                  .set({ defaultForTransactional: true })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (made === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const connection = yield* toConnection(
                  made,
                  mailboxFromJoined(existing)
                );

                return { changed: true, connection };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      remove: (id) =>
        Effect.gen(function* removeOrganizationConnection() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const result = yield* db
            .transaction(() =>
              Effect.gen(function* removeConnection() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [removed] = yield* db
                  .delete(providerConnections)
                  .where(inOrganization(organization, id))
                  .returning({
                    id: providerConnections.id,
                    name: providerConnections.name,
                    provider: providerConnections.provider,
                  })
                  .pipe(Effect.orDie);

                if (removed === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const provider = yield* decodeProvider(removed.provider).pipe(
                  Effect.orDie
                );

                return { name: removed.name, provider };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          invalidateSmtpWebhookSecret(organization, id);
          invalidateWebhookAuthDecode(organization, id);

          return result;
        }),

      markSesSnsConfirmed: (id, at) =>
        Effect.gen(function* markConfirmed() {
          const organization = yield* currentOrganizationId;

          yield* db
            .update(providerConnections)
            .set({
              settings: sql`jsonb_set(
                ${providerConnections.settings},
                '{snsConfirmedAt}',
                to_jsonb(coalesce(${providerConnections.settings}->>'snsConfirmedAt', ${DateTime.formatIso(at)}::text))
              )`,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(providerConnections.provider, "ses")
              )
            )
            .pipe(Effect.orDie);
        }),

      listSesDueForHealthPoll: (cutoff, limit, after) =>
        Effect.gen(function* listDueSesHealth() {
          const cutoffIso = DateTime.formatIso(cutoff);

          let afterClause = sql``;

          if (after !== undefined) {
            if (after.healthCheckedAt === null) {
              afterClause = sql`and (
                (pc.ses_health_checked_at is null and pc.id > ${after.providerConnectionId})
                or pc.ses_health_checked_at is not null
              )`;
            } else {
              const afterText =
                after.healthCheckedAtText !== undefined &&
                after.healthCheckedAtText !== null
                  ? after.healthCheckedAtText
                  : DateTime.formatIso(after.healthCheckedAt);

              afterClause = sql`and (
                pc.ses_health_checked_at > ${afterText}::timestamptz
                or (
                  pc.ses_health_checked_at = ${afterText}::timestamptz
                  and pc.id > ${after.providerConnectionId}
                )
              )`;
            }
          }

          const { rows } = yield* db
            .execute<{
              readonly id: string;
              readonly organization_id: string;
              readonly ses_health_checked_at: Date | null;
              readonly ses_health_checked_at_text: string | null;
            }>(sql`
              select
                pc.id,
                pc.organization_id,
                pc.ses_health_checked_at,
                pc.ses_health_checked_at::text as ses_health_checked_at_text
              from provider_connections as pc
              inner join organizations as o
                on o.id = pc.organization_id
              left join billing_accounts as ba
                on ba.id = o.billing_account_id
              where pc.provider = 'ses'
                and o.suspended_at is null
                and ${organizationNotBillingReadOnlyAliasSql("o", "ba")}
                and (
                  pc.ses_health_checked_at is null
                  or pc.ses_health_checked_at <= ${cutoffIso}::timestamptz
                )
                ${afterClause}
              order by pc.ses_health_checked_at asc nulls first, pc.id asc
              limit ${limit}
            `)
            .pipe(Effect.orDie);

          return rows.map(
            (row) =>
              ({
                healthCheckedAt:
                  row.ses_health_checked_at === null
                    ? null
                    : DateTime.fromDateUnsafe(row.ses_health_checked_at),
                healthCheckedAtText: row.ses_health_checked_at_text,
                organizationId: OrganizationIdSchema.make(row.organization_id),
                providerConnectionId: ProviderConnectionIdSchema.make(row.id),
              }) satisfies DueSesHealthPoll
          );
        }),

      recordSesAccountHealth: (id, input) =>
        db
          .transaction(() =>
            Effect.gen(function* recordHealth() {
              const organization = yield* currentOrganizationId;

              const [existing] = yield* db
                .select({
                  name: providerConnections.name,
                  provider: providerConnections.provider,
                  sesHealthAlertedStatus:
                    providerConnections.sesHealthAlertedStatus,
                  sesProductionAccessEnabled:
                    providerConnections.sesProductionAccessEnabled,
                  settings: providerConnections.settings,
                })
                .from(providerConnections)
                .where(
                  and(
                    inOrganization(organization, id),
                    eq(providerConnections.provider, "ses")
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return Option.none();
              }

              const sesSettings = yield* decodeStoredSesAccountJson(
                existing.settings
              ).pipe(Effect.orDie);

              const shouldAlert =
                input.alertKey !== null &&
                existing.sesHealthAlertedStatus !== input.alertKey;

              const nextAlertedStatus =
                input.alertKey === null ? null : input.alertKey;

              yield* db
                .update(providerConnections)
                .set({
                  sesEnforcementStatus: input.enforcementStatus,
                  sesHealthAlertedStatus: nextAlertedStatus,
                  sesHealthCheckedAt: DateTime.toDateUtc(input.checkedAt),
                  sesProductionAccessEnabled:
                    input.productionAccessEnabled ??
                    existing.sesProductionAccessEnabled,
                  sesSendingEnabled: input.sendingEnabled,
                  updatedAt: sql`now()`,
                })
                .where(inOrganization(organization, id))
                .pipe(Effect.orDie);

              return Option.some({
                connectionName: existing.name,
                region: sesSettings.region,
                shouldAlert,
              });
            })
          )
          .pipe(Effect.orDie),

      recordSesTenantStatus: (id, input) =>
        db
          .transaction(() =>
            Effect.gen(function* recordTenantStatus() {
              const organization = yield* currentOrganizationId;

              const [existing] = yield* db
                .select({
                  name: providerConnections.name,
                  provider: providerConnections.provider,
                  sesTenantStatus: providerConnections.sesTenantStatus,
                  sesTenantStatusAlertedStatus:
                    providerConnections.sesTenantStatusAlertedStatus,
                  sesTenantStatusCause:
                    providerConnections.sesTenantStatusCause,
                  sesTenantStatusOrigin:
                    providerConnections.sesTenantStatusOrigin,
                  sesTenantStatusUpdatedAt:
                    providerConnections.sesTenantStatusUpdatedAt,
                  settings: providerConnections.settings,
                })
                .from(providerConnections)
                .where(
                  and(
                    inOrganization(organization, id),
                    eq(providerConnections.provider, "ses")
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return Option.none();
              }

              const sesSettings = yield* decodeStoredSesAccountJson(
                existing.settings
              ).pipe(Effect.orDie);

              if (
                sesSettings.tenantName === null ||
                sesSettings.tenantName !== input.tenantName
              ) {
                return Option.none();
              }

              if (
                input.region !== undefined &&
                input.region !== null &&
                input.region !== sesSettings.region
              ) {
                return Option.none();
              }

              if (
                input.updatedAt !== null &&
                existing.sesTenantStatusUpdatedAt !== null &&
                DateTime.isLessThan(
                  input.updatedAt,
                  DateTime.fromDateUnsafe(existing.sesTenantStatusUpdatedAt)
                )
              ) {
                return Option.none();
              }

              if (input.replayMessage !== undefined) {
                const scopedMessageId = scopedSesTenantStatusReplayId(
                  id,
                  input.replayMessage.id
                );

                const { rows: fresh } = yield* db
                  .execute(sql`
                    insert into sns_messages (organization_id, message_id, expires_at)
                    values (${organization}, ${scopedMessageId}, ${DateTime.formatIso(input.replayMessage.expiresAt)})
                    on conflict (organization_id, message_id) do update
                      set expires_at = excluded.expires_at
                      where sns_messages.expires_at <= now()
                    returning 1
                  `)
                  .pipe(Effect.orDie);

                if (fresh.length === 0) {
                  return Option.none();
                }
              }

              const isDisabled = input.status === "DISABLED";

              const shouldAlert =
                isDisabled &&
                existing.sesTenantStatusAlertedStatus !== "DISABLED";

              const nextAlertedStatus = isDisabled ? "DISABLED" : null;
              const statusUnchanged = existing.sesTenantStatus === input.status;

              const nextUpdatedAt =
                input.updatedAt === null
                  ? existing.sesTenantStatusUpdatedAt
                  : DateTime.toDateUtc(input.updatedAt);

              const nextCause =
                input.cause === null && statusUnchanged
                  ? existing.sesTenantStatusCause
                  : input.cause;

              const nextOrigin =
                input.origin === null && statusUnchanged
                  ? existing.sesTenantStatusOrigin
                  : input.origin;

              yield* db
                .update(providerConnections)
                .set({
                  sesTenantStatus: input.status,
                  sesTenantStatusAlertedStatus: nextAlertedStatus,
                  sesTenantStatusCause: nextCause,
                  sesTenantStatusOrigin: nextOrigin,
                  sesTenantStatusUpdatedAt: nextUpdatedAt,
                  updatedAt: sql`now()`,
                })
                .where(inOrganization(organization, id))
                .pipe(Effect.orDie);

              const pausedCampaigns = isDisabled
                ? yield* pauseActiveCampaignsForSesTenant(
                    organization,
                    id,
                    sesSettings.tenantName,
                    nextCause
                  )
                : [];

              return Option.some({
                connectionName: existing.name,
                pausedCampaigns,
                region: sesSettings.region,
                shouldAlert,
                tenantName: sesSettings.tenantName,
              });
            })
          )
          .pipe(Effect.orDie),

      recordSuppressionSyncFailure: (id, input) =>
        Effect.gen(function* recordSyncFailure() {
          const organization = yield* currentOrganizationId;

          const liveRetryingCap =
            input.stillRetrying !== true && input.retryingDelta <= 0
              ? yield* readLivePgBossSuppressionSyncRetryingCount(
                  db,
                  organization,
                  id,
                  1
                )
              : null;

          const nextRetryingCount =
            liveRetryingCap === null
              ? sql`greatest(0, ${providerConnections.suppressionSyncRetryingCount} + ${input.retryingDelta})`
              : sql`least(greatest(0, ${providerConnections.suppressionSyncRetryingCount} + ${input.retryingDelta}), ${liveRetryingCap})`;

          yield* db
            .update(providerConnections)
            .set({
              suppressionSyncLastError: input.error,
              suppressionSyncLastErrorAt: DateTime.toDateUtc(input.at),
              suppressionSyncRetryingCount: nextRetryingCount,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(providerConnections.suppressionSyncEnabled, true),
                sql`${providerConnections.provider} in ('ses', 'mailgun', 'postmark', 'sendgrid')`
              )
            )
            .pipe(Effect.orDie);
        }),

      recordSuppressionSyncSuccess: (id, input) =>
        Effect.gen(function* recordSyncSuccess() {
          const organization = yield* currentOrganizationId;
          const delta = input.wasRetry ? -1 : 0;

          const remainingLiveCap =
            yield* readLivePgBossSuppressionSyncRetryingCount(
              db,
              organization,
              id,
              1
            );

          const nextRetryingCount =
            remainingLiveCap === null
              ? sql`greatest(0, ${providerConnections.suppressionSyncRetryingCount} + ${delta})`
              : sql`least(greatest(0, ${providerConnections.suppressionSyncRetryingCount} + ${delta}), ${remainingLiveCap})`;

          yield* db
            .update(providerConnections)
            .set({
              suppressionSyncLastError: null,
              suppressionSyncLastErrorAt: null,
              suppressionSyncRetryingCount: nextRetryingCount,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(providerConnections.suppressionSyncEnabled, true),
                sql`${providerConnections.provider} in ('ses', 'mailgun', 'postmark', 'sendgrid')`
              )
            )
            .pipe(Effect.orDie);
        }),

      releaseSuppressionSyncRetry: (id) =>
        Effect.gen(function* releaseSyncRetrySlot() {
          const organization = yield* currentOrganizationId;

          const remainingLiveCap =
            yield* readLivePgBossSuppressionSyncRetryingCount(
              db,
              organization,
              id,
              1
            );

          const nextRetryingCount =
            remainingLiveCap === null
              ? sql`greatest(0, ${providerConnections.suppressionSyncRetryingCount} - 1)`
              : sql`least(greatest(0, ${providerConnections.suppressionSyncRetryingCount} - 1), ${remainingLiveCap})`;

          yield* db
            .update(providerConnections)
            .set({
              suppressionSyncRetryingCount: nextRetryingCount,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(providerConnections.suppressionSyncEnabled, true),
                sql`${providerConnections.provider} in ('ses', 'mailgun', 'postmark', 'sendgrid')`
              )
            )
            .pipe(Effect.orDie);
        }),

      touchSesHealthCheckedAt: (id, checkedAt) =>
        Effect.gen(function* touchHealthCheckedAt() {
          const organization = yield* currentOrganizationId;

          yield* db
            .update(providerConnections)
            .set({
              sesHealthCheckedAt: DateTime.toDateUtc(checkedAt),
              updatedAt: sql`now()`,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(providerConnections.provider, "ses")
              )
            )
            .pipe(Effect.orDie);
        }),

      recordSesBouncePreflightFailed: (id, startedAt) =>
        Effect.gen(function* markPreflightFailed() {
          const organization = yield* currentOrganizationId;

          yield* db
            .update(providerConnections)
            .set({
              sesBouncePreflightConfirmedAt: null,
              sesBouncePreflightMessageId: null,
              sesBouncePreflightStartedAt: DateTime.toDateUtc(startedAt),
              sesBouncePreflightStatus: "failed",
              updatedAt: sql`now()`,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(providerConnections.provider, "ses")
              )
            )
            .pipe(Effect.orDie);
        }),

      recordSesBouncePreflightStarted: (id, input) =>
        Effect.gen(function* markPreflightStarted() {
          const organization = yield* currentOrganizationId;

          const [updated] = yield* db
            .update(providerConnections)
            .set({
              sesBouncePreflightConfirmedAt: null,
              sesBouncePreflightMessageId: input.messageId,
              sesBouncePreflightStartedAt: DateTime.toDateUtc(input.startedAt),
              sesBouncePreflightStatus: "pending",
              updatedAt: sql`now()`,
            })
            .where(
              and(
                inOrganization(organization, id),
                eq(providerConnections.provider, "ses")
              )
            )
            .returning(connectionColumns)
            .pipe(Effect.orDie);

          if (updated === undefined) {
            return yield* new ProviderConnectionNotFound();
          }

          const connection = yield* toConnection(updated);

          if (connection.provider !== "ses") {
            return yield* new ProviderConnectionNotFound();
          }

          return connection;
        }),

      // WARNING: a concurrent take of the same slot waits for this one's row lock and then moves on from the slot this one left, so no two emails share a slot. `for key share` makes a delete committing meanwhile leave nothing to insert, rather than fail the foreign key.
      takeSendSlot: (id, interval, now) =>
        Effect.gen(function* takeSendSlot() {
          const organization = yield* currentOrganizationId;
          const step = sql`${Duration.toMillis(interval)}::float8 * interval '1 millisecond'`;
          const from = sql`${DateTime.formatIso(now)}::timestamptz`;

          const { rows } = yield* db.execute<{ readonly startsAt: number }>(sql`
            insert into ${sendSlots} (organization_id, provider_connection_id, next_at)
            select organization_id, id, ${from} + ${step}
            from ${providerConnections}
            where organization_id = ${organization} and id = ${id}
            for key share
            on conflict (organization_id, provider_connection_id) do update
            set next_at = greatest(${sendSlots.nextAt}, ${from}) + ${step}
            returning (extract(epoch from next_at - ${step}) * 1000)::float8 as "startsAt"
          `);

          return Option.map(Option.fromUndefinedOr(rows[0]), (row) =>
            DateTime.makeUnsafe(row.startsAt)
          );
        }).pipe(Effect.orDie),

      // WARNING: reserves `leasedCount` slots atomically in one row lock so cross-process sending rate strictly stays within ADR 0018 while amortizing Postgres `send_slots` contention.
      takeSendSlots: (id, interval, count, now) =>
        Effect.gen(function* takeSendSlots() {
          const organization = yield* currentOrganizationId;
          const leasedCount = Math.max(1, Math.trunc(count));
          const totalStep = sql`${Duration.toMillis(interval) * leasedCount}::float8 * interval '1 millisecond'`;
          const from = sql`${DateTime.formatIso(now)}::timestamptz`;

          const { rows } = yield* db.execute<{
            readonly firstSlot: number;
          }>(sql`
            insert into ${sendSlots} (organization_id, provider_connection_id, next_at)
            select organization_id, id, ${from} + ${totalStep}
            from ${providerConnections}
            where organization_id = ${organization} and id = ${id}
            for key share
            on conflict (organization_id, provider_connection_id) do update
            set next_at = greatest(${sendSlots.nextAt}, ${from}) + ${totalStep}
            returning (extract(epoch from next_at - ${totalStep}) * 1000)::float8 as "firstSlot"
          `);

          return Option.map(Option.fromUndefinedOr(rows[0]), (row) => ({
            count: leasedCount,
            firstSlot: DateTime.makeUnsafe(row.firstSlot),
          }));
        }).pipe(Effect.orDie),

      update: (id, changes) =>
        Effect.gen(function* updateConnection() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const updatedConnection = yield* db
            .transaction(() =>
              Effect.gen(function* updateInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const initialEntered = enteredCredentials(changes);

                interface SesUpdateColumns {
                  readonly sesBouncePreflightConfirmedAt: Date | null;
                  readonly sesBouncePreflightMessageId: string | null;
                  readonly sesBouncePreflightStartedAt: Date | null;
                  readonly sesBouncePreflightStatus: string | null;
                  readonly sesEnforcementStatus: string | null;
                  readonly sesHealthAlertedStatus: string | null;
                  readonly sesHealthCheckedAt: Date | null;
                  readonly sesProductionAccessEnabled: boolean | null;
                  readonly sesSendingEnabled: boolean | null;
                  readonly sesTenantStatus: string | null;
                  readonly sesTenantStatusAlertedStatus: string | null;
                  readonly sesTenantStatusCause: string | null;
                  readonly sesTenantStatusOrigin: string | null;
                  readonly sesTenantStatusUpdatedAt: Date | null;
                }

                const clearedSesColumns: SesUpdateColumns = {
                  sesBouncePreflightConfirmedAt: null,
                  sesBouncePreflightMessageId: null,
                  sesBouncePreflightStartedAt: null,
                  sesBouncePreflightStatus: null,
                  sesEnforcementStatus: null,
                  sesHealthAlertedStatus: null,
                  sesHealthCheckedAt: null,
                  sesProductionAccessEnabled: null,
                  sesSendingEnabled: null,
                  sesTenantStatus: null,
                  sesTenantStatusAlertedStatus: null,
                  sesTenantStatusCause: null,
                  sesTenantStatusOrigin: null,
                  sesTenantStatusUpdatedAt: null,
                };

                const resolveUpdatePayload = () => {
                  if (changes.provider === "ses") {
                    return Effect.map(
                      preserveSesSnsOnUpdate(organization, id, changes),
                      (preserved) => ({
                        entered: initialEntered,
                        sesColumns: {
                          sesBouncePreflightConfirmedAt:
                            preserved.sesBouncePreflightConfirmedAt,
                          sesBouncePreflightMessageId:
                            preserved.sesBouncePreflightMessageId,
                          sesBouncePreflightStartedAt:
                            preserved.sesBouncePreflightStartedAt,
                          sesBouncePreflightStatus:
                            preserved.sesBouncePreflightStatus,
                          sesEnforcementStatus: preserved.sesEnforcementStatus,
                          sesHealthAlertedStatus:
                            preserved.sesHealthAlertedStatus,
                          sesHealthCheckedAt: preserved.sesHealthCheckedAt,
                          sesProductionAccessEnabled:
                            preserved.sesProductionAccessEnabled,
                          sesSendingEnabled: preserved.sesSendingEnabled,
                          sesTenantStatus: preserved.sesTenantStatus,
                          sesTenantStatusAlertedStatus:
                            preserved.sesTenantStatusAlertedStatus,
                          sesTenantStatusCause: preserved.sesTenantStatusCause,
                          sesTenantStatusOrigin:
                            preserved.sesTenantStatusOrigin,
                          sesTenantStatusUpdatedAt:
                            preserved.sesTenantStatusUpdatedAt,
                        },
                        settings: preserved.settings,
                      })
                    );
                  }

                  if (changes.provider === "mailgun") {
                    return Effect.flatMap(
                      encodeMailgunAccount({
                        domain: changes.mailgun.domain,
                        region: changes.mailgun.region,
                        webhookConfigured:
                          changes.mailgun.webhookConfigured ?? false,
                      }).pipe(Effect.orDie),
                      (encoded) =>
                        preserveMailgunWebhookOnUpdate(
                          organization,
                          id,
                          changes,
                          encoded,
                          initialEntered
                        ).pipe(
                          Effect.map((result) => ({
                            ...result,
                            sesColumns: clearedSesColumns,
                          }))
                        )
                    );
                  }

                  if (changes.provider === "postmark") {
                    return Effect.flatMap(
                      encodePostmarkAccount({
                        messageStream: changes.postmark.messageStream,
                        streamType: changes.postmark.streamType,
                        webhookConfigured:
                          changes.postmark.webhookConfigured ?? false,
                      }).pipe(Effect.orDie),
                      (encoded) =>
                        preservePostmarkWebhookOnUpdate(
                          organization,
                          id,
                          changes,
                          encoded,
                          initialEntered
                        ).pipe(
                          Effect.map((result) => ({
                            ...result,
                            sesColumns: clearedSesColumns,
                          }))
                        )
                    );
                  }

                  if (changes.provider === "sendgrid") {
                    return Effect.flatMap(
                      encodeSendGridAccount({
                        webhookConfigured:
                          changes.sendgrid?.webhookConfigured ?? false,
                        webhookId: changes.sendgrid?.webhookId ?? null,
                      }).pipe(Effect.orDie),
                      (encoded) =>
                        preserveSendGridWebhookOnUpdate(
                          organization,
                          id,
                          changes,
                          encoded,
                          initialEntered
                        ).pipe(
                          Effect.map((result) => ({
                            ...result,
                            sesColumns: clearedSesColumns,
                          }))
                        )
                    );
                  }

                  if (changes.provider === "lettermint") {
                    return Effect.flatMap(
                      encodeLettermintAccount({
                        broadcastRoute: changes.lettermint.broadcastRoute,
                        sandboxRoute: changes.lettermint.sandboxRoute,
                        transactionalRoute:
                          changes.lettermint.transactionalRoute,
                        webhookConfigured:
                          changes.lettermint.webhookConfigured ?? false,
                      }).pipe(Effect.orDie),
                      (encoded) =>
                        preserveLettermintWebhookOnUpdate(
                          organization,
                          id,
                          changes,
                          encoded,
                          initialEntered
                        ).pipe(
                          Effect.map((result) => ({
                            ...result,
                            sesColumns: clearedSesColumns,
                          }))
                        )
                    );
                  }

                  return Effect.map(settingsOf(changes), (resolved) => ({
                    entered: initialEntered,
                    sesColumns: clearedSesColumns,
                    settings: resolved,
                  }));
                };

                const { entered, sesColumns, settings } =
                  yield* resolveUpdatePayload();

                const credentials = Option.isSome(entered)
                  ? yield* sealedColumns(organization, id, entered.value)
                  : {};

                const emailsPerMinute =
                  changes.emailsPerMinute === "keep"
                    ? {}
                    : {
                        emailsPerMinute: Option.getOrNull(
                          changes.emailsPerMinute
                        ),
                      };

                const sameServerPredicate = () => {
                  if (changes.provider === "ses") {
                    return and(
                      sql`${providerConnections.settings}->>'region' = ${changes.ses.region}`,
                      sql`coalesce(${providerConnections.settings}->>'authMode', 'access-key') = ${changes.ses.authMode}`,
                      sql`coalesce(${providerConnections.settings}->>'roleArn', '') = ${changes.ses.roleArn ?? ""}`
                    );
                  }

                  if (changes.provider === "mailgun") {
                    return and(
                      sql`${providerConnections.settings}->>'region' = ${changes.mailgun.region}`,
                      sql`${providerConnections.settings}->>'domain' = ${changes.mailgun.domain}`
                    );
                  }

                  if (changes.provider === "postmark") {
                    return sql`${providerConnections.settings}->>'messageStream' = ${changes.postmark.messageStream}`;
                  }

                  if (changes.provider === "lettermint") {
                    return and(
                      sql`${providerConnections.settings}->>'transactionalRoute' = ${changes.lettermint.transactionalRoute}`,
                      sql`coalesce(${providerConnections.settings}->>'broadcastRoute', '') = ${changes.lettermint.broadcastRoute ?? ""}`,
                      sql`coalesce(${providerConnections.settings}->>'sandboxRoute', '') = ${changes.lettermint.sandboxRoute ?? ""}`
                    );
                  }

                  if (changes.provider === "sendgrid") {
                    return sql`true`;
                  }

                  return sql`${providerConnections.settings} = ${JSON.stringify(settings)}::jsonb`;
                };

                const sameServer = sameServerPredicate();

                // WARNING: an SMTP server with no saved sign-in has nothing to keep, so it may move anywhere; anything else keeps its credentials only for the same Provider and the same settings.
                const sameServerOrNothingToKeep =
                  changes.provider === "smtp"
                    ? or(isNull(providerConnections.credentials), sameServer)
                    : sameServer;

                const keptOnlyForTheSameServer =
                  changes.credentials === "keep"
                    ? and(
                        eq(providerConnections.provider, changes.provider),
                        sameServerOrNothingToKeep
                      )
                    : undefined;

                const clearedSmtpWebhook =
                  changes.provider === "smtp"
                    ? {}
                    : {
                        smtpWebhookSecret: null,
                        smtpWebhookSecretKeyVersion: null,
                      };

                const supportsSuppressionSync =
                  changes.provider === "ses" ||
                  changes.provider === "mailgun" ||
                  changes.provider === "postmark" ||
                  changes.provider === "sendgrid";

                const suppressionSyncColumns = () => {
                  if (!supportsSuppressionSync) {
                    return {
                      suppressionSyncEnabled: false,
                      suppressionSyncIncludeUnsubscribes: false,
                      suppressionSyncLastError: null,
                      suppressionSyncLastErrorAt: null,
                      suppressionSyncRetryingCount: 0,
                    };
                  }

                  if (changes.suppressionSync === undefined) {
                    return {
                      suppressionSyncLastError: sql`case when ${providerConnections.provider} <> ${changes.provider} then null else ${providerConnections.suppressionSyncLastError} end`,
                      suppressionSyncLastErrorAt: sql`case when ${providerConnections.provider} <> ${changes.provider} then null else ${providerConnections.suppressionSyncLastErrorAt} end`,
                      suppressionSyncRetryingCount: sql`case when ${providerConnections.provider} <> ${changes.provider} then 0 else ${providerConnections.suppressionSyncRetryingCount} end`,
                    };
                  }

                  const base =
                    changes.suppressionSync.includeUnsubscribes === undefined
                      ? {
                          suppressionSyncEnabled:
                            changes.suppressionSync.enabled,
                        }
                      : {
                          suppressionSyncEnabled:
                            changes.suppressionSync.enabled,
                          suppressionSyncIncludeUnsubscribes:
                            changes.suppressionSync.includeUnsubscribes,
                        };

                  return changes.suppressionSync.enabled
                    ? {
                        ...base,
                        suppressionSyncLastError: sql`case when not ${providerConnections.suppressionSyncEnabled} or ${providerConnections.provider} <> ${changes.provider} then null else ${providerConnections.suppressionSyncLastError} end`,
                        suppressionSyncLastErrorAt: sql`case when not ${providerConnections.suppressionSyncEnabled} or ${providerConnections.provider} <> ${changes.provider} then null else ${providerConnections.suppressionSyncLastErrorAt} end`,
                        suppressionSyncRetryingCount: sql`case when not ${providerConnections.suppressionSyncEnabled} or ${providerConnections.provider} <> ${changes.provider} then 0 else ${providerConnections.suppressionSyncRetryingCount} end`,
                      }
                    : {
                        ...base,
                        suppressionSyncLastError: null,
                        suppressionSyncLastErrorAt: null,
                        suppressionSyncRetryingCount: 0,
                      };
                };

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...clearedSmtpWebhook,
                    ...credentials,
                    ...emailsPerMinute,
                    ...sesColumns,
                    ...suppressionSyncColumns(),
                    fromEmail: changes.from.email,
                    fromName: normalizeSenderName(changes.from.name),
                    name: changes.name,
                    provider: changes.provider,
                    settings,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      inOrganization(organization, id),
                      keptOnlyForTheSameServer
                    )
                  )
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  const [exists] = yield* db
                    .select({ id: providerConnections.id })
                    .from(providerConnections)
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);

                  return yield* exists === undefined
                    ? new ProviderConnectionNotFound()
                    : new CredentialsRequired();
                }

                if (updated.provider !== "smtp") {
                  yield* db
                    .delete(smtpBounceMailboxes)
                    .where(
                      and(
                        eq(smtpBounceMailboxes.organizationId, organization),
                        eq(smtpBounceMailboxes.providerConnectionId, id)
                      )
                    )
                    .pipe(Effect.orDie);

                  return yield* toConnection(updated, null);
                }

                const [mailbox] = yield* db
                  .select({
                    consecutiveFailures:
                      smtpBounceMailboxes.consecutiveFailures,
                    createdAt: smtpBounceMailboxes.createdAt,
                    folder: smtpBounceMailboxes.folder,
                    host: smtpBounceMailboxes.host,
                    lastError: smtpBounceMailboxes.lastError,
                    lastPolledAt: smtpBounceMailboxes.lastPolledAt,
                    nextPollAt: smtpBounceMailboxes.nextPollAt,
                    port: smtpBounceMailboxes.port,
                    returnPath: smtpBounceMailboxes.returnPath,
                    security: smtpBounceMailboxes.security,
                    updatedAt: smtpBounceMailboxes.updatedAt,
                    useVerp: smtpBounceMailboxes.useVerp,
                  })
                  .from(smtpBounceMailboxes)
                  .where(
                    and(
                      eq(smtpBounceMailboxes.organizationId, organization),
                      eq(smtpBounceMailboxes.providerConnectionId, id)
                    )
                  )
                  .pipe(Effect.orDie);

                return yield* toConnection(updated, mailbox ?? null);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          invalidateSmtpWebhookSecret(organization, id);
          invalidateWebhookAuthDecode(organization, id);

          return updatedConnection;
        }),

      updateMailgunWebhookConfig: (id, config) =>
        Effect.gen(function* updateMailgunWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const result = yield* db
            .transaction(() =>
              Effect.gen(function* updateWebhookInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [row] = yield* db
                  .select({
                    ...connectionColumns,
                    credentials: providerConnections.credentials,
                    credentialsKeyVersion:
                      providerConnections.credentialsKeyVersion,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.provider !== "mailgun" ||
                  row.credentials === null ||
                  row.credentialsKeyVersion === null
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const existingJson = Redacted.value(
                  yield* cipher.open(
                    {
                      keyVersion: row.credentialsKeyVersion,
                      value: row.credentials,
                    },
                    sealedFor(organization, id)
                  )
                );

                const existingCredentials = yield* withoutCredentials(
                  decodeMailgunCredentials(existingJson)
                );

                const existingAccount = yield* decodeStoredMailgunAccountJson(
                  row.settings
                ).pipe(Effect.orDie);

                const sealed = yield* sealedColumns(organization, id, {
                  credentials: {
                    apiKey: existingCredentials.apiKey,
                    httpSigningKey: config.httpSigningKey,
                  },
                  provider: "mailgun",
                });

                const updatedSettings = yield* encodeMailgunAccount({
                  ...existingAccount,
                  webhookConfigured: config.webhookConfigured,
                }).pipe(Effect.orDie);

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...sealed,
                    settings: updatedSettings,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const decoded = yield* toConnection(updated);

                if (decoded.provider !== "mailgun") {
                  return yield* Effect.die(
                    new Error(
                      "Updated Mailgun connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          invalidateWebhookAuthDecode(organization, id);

          return result;
        }),

      updatePostmarkWebhookConfig: (id, config) =>
        Effect.gen(function* updatePostmarkWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const result = yield* db
            .transaction(() =>
              Effect.gen(function* updateWebhookInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [row] = yield* db
                  .select({
                    ...connectionColumns,
                    credentials: providerConnections.credentials,
                    credentialsKeyVersion:
                      providerConnections.credentialsKeyVersion,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.provider !== "postmark" ||
                  row.credentials === null ||
                  row.credentialsKeyVersion === null
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const existingJson = Redacted.value(
                  yield* cipher.open(
                    {
                      keyVersion: row.credentialsKeyVersion,
                      value: row.credentials,
                    },
                    sealedFor(organization, id)
                  )
                );

                const existingCredentials = yield* withoutCredentials(
                  decodePostmarkCredentials(existingJson)
                );

                const existingAccount = yield* decodeStoredPostmarkAccountJson(
                  row.settings
                ).pipe(Effect.orDie);

                const nextCredentials =
                  config.webhookSecret === undefined
                    ? { serverToken: existingCredentials.serverToken }
                    : {
                        serverToken: existingCredentials.serverToken,
                        webhookSecret: config.webhookSecret,
                      };

                const sealed = yield* sealedColumns(organization, id, {
                  credentials: nextCredentials,
                  provider: "postmark",
                });

                const updatedSettings = yield* encodePostmarkAccount({
                  ...existingAccount,
                  webhookConfigured: config.webhookConfigured,
                }).pipe(Effect.orDie);

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...sealed,
                    settings: updatedSettings,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const decoded = yield* toConnection(updated);

                if (decoded.provider !== "postmark") {
                  return yield* Effect.die(
                    new Error(
                      "Updated Postmark connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          invalidateWebhookAuthDecode(organization, id);

          return result;
        }),

      updateLettermintWebhookConfig: (id, config) =>
        Effect.gen(function* updateLettermintWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const result = yield* db
            .transaction(() =>
              Effect.gen(function* updateWebhookInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [row] = yield* db
                  .select({
                    ...connectionColumns,
                    credentials: providerConnections.credentials,
                    credentialsKeyVersion:
                      providerConnections.credentialsKeyVersion,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.provider !== "lettermint" ||
                  row.credentials === null ||
                  row.credentialsKeyVersion === null
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const existingJson = Redacted.value(
                  yield* cipher.open(
                    {
                      keyVersion: row.credentialsKeyVersion,
                      value: row.credentials,
                    },
                    sealedFor(organization, id)
                  )
                );

                const existingCredentials = yield* withoutCredentials(
                  decodeLettermintCredentials(existingJson)
                );

                const existingAccount =
                  yield* decodeStoredLettermintAccountJson(row.settings).pipe(
                    Effect.orDie
                  );

                const nextCredentials =
                  config.webhookSecret === undefined
                    ? { apiToken: existingCredentials.apiToken }
                    : {
                        apiToken: existingCredentials.apiToken,
                        webhookSecret: config.webhookSecret,
                      };

                const sealed = yield* sealedColumns(organization, id, {
                  credentials: nextCredentials,
                  provider: "lettermint",
                });

                const updatedSettings = yield* encodeLettermintAccount({
                  ...existingAccount,
                  webhookConfigured: config.webhookConfigured,
                }).pipe(Effect.orDie);

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...sealed,
                    settings: updatedSettings,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const decoded = yield* toConnection(updated);

                if (decoded.provider !== "lettermint") {
                  return yield* Effect.die(
                    new Error(
                      "Updated Lettermint connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          invalidateWebhookAuthDecode(organization, id);

          return result;
        }),

      updateSendGridWebhookConfig: (id, config) =>
        Effect.gen(function* updateSendGridWebhook() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const result = yield* db
            .transaction(() =>
              Effect.gen(function* updateWebhookInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [row] = yield* db
                  .select({
                    ...connectionColumns,
                    credentials: providerConnections.credentials,
                    credentialsKeyVersion:
                      providerConnections.credentialsKeyVersion,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.provider !== "sendgrid" ||
                  row.credentials === null ||
                  row.credentialsKeyVersion === null
                ) {
                  return yield* new ProviderConnectionNotFound();
                }

                const existingJson = Redacted.value(
                  yield* cipher.open(
                    {
                      keyVersion: row.credentialsKeyVersion,
                      value: row.credentials,
                    },
                    sealedFor(organization, id)
                  )
                );

                const existingCredentials = yield* withoutCredentials(
                  decodeSendGridCredentials(existingJson)
                );

                const existingAccount = yield* decodeStoredSendGridAccountJson(
                  row.settings
                ).pipe(Effect.orDie);

                const sealed = yield* sealedColumns(organization, id, {
                  credentials: {
                    apiKey: existingCredentials.apiKey,
                    webhookPublicKey: config.webhookPublicKey,
                  },
                  provider: "sendgrid",
                });

                const updatedSettings = yield* encodeSendGridAccount({
                  webhookConfigured: config.webhookConfigured,
                  webhookId:
                    config.webhookId === undefined
                      ? existingAccount.webhookId
                      : config.webhookId,
                }).pipe(Effect.orDie);

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    ...sealed,
                    settings: updatedSettings,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const decoded = yield* toConnection(updated);

                if (decoded.provider !== "sendgrid") {
                  return yield* Effect.die(
                    new Error(
                      "Updated SendGrid connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          invalidateWebhookAuthDecode(organization, id);

          return result;
        }),

      saveSmtpWebhookSecret: (id, signingSecret) =>
        Effect.gen(function* saveSmtpWebhookSecret() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const result = yield* db
            .transaction(() =>
              Effect.gen(function* saveSecretInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [existing] = yield* db
                  .select({
                    id: providerConnections.id,
                    provider: providerConnections.provider,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined || existing.provider !== "smtp") {
                  return yield* new ProviderConnectionNotFound();
                }

                const sealed = yield* cipher.seal(
                  signingSecret,
                  smtpWebhookSealedFor(organization, id)
                );

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    smtpWebhookSecret: sealed.value,
                    smtpWebhookSecretKeyVersion: sealed.keyVersion,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const [mailbox] = yield* db
                  .select({
                    consecutiveFailures:
                      smtpBounceMailboxes.consecutiveFailures,
                    createdAt: smtpBounceMailboxes.createdAt,
                    folder: smtpBounceMailboxes.folder,
                    host: smtpBounceMailboxes.host,
                    lastError: smtpBounceMailboxes.lastError,
                    lastPolledAt: smtpBounceMailboxes.lastPolledAt,
                    nextPollAt: smtpBounceMailboxes.nextPollAt,
                    port: smtpBounceMailboxes.port,
                    returnPath: smtpBounceMailboxes.returnPath,
                    security: smtpBounceMailboxes.security,
                    updatedAt: smtpBounceMailboxes.updatedAt,
                    useVerp: smtpBounceMailboxes.useVerp,
                  })
                  .from(smtpBounceMailboxes)
                  .where(
                    and(
                      eq(smtpBounceMailboxes.organizationId, organization),
                      eq(smtpBounceMailboxes.providerConnectionId, id)
                    )
                  )
                  .pipe(Effect.orDie);

                const decoded = yield* toConnection(updated, mailbox ?? null);

                if (decoded.provider !== "smtp") {
                  return yield* Effect.die(
                    new Error(
                      "Updated SMTP connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          invalidateSmtpWebhookSecret(organization, id);
          invalidateWebhookAuthDecode(organization, id);

          return result;
        }),

      removeSmtpWebhookSecret: (id) =>
        Effect.gen(function* removeSmtpWebhookSecret() {
          const organization = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const result = yield* db
            .transaction(() =>
              Effect.gen(function* removeSecretInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organization,
                  actorId,
                  "admin",
                  "share"
                );

                const [existing] = yield* db
                  .select({
                    id: providerConnections.id,
                    provider: providerConnections.provider,
                  })
                  .from(providerConnections)
                  .where(inOrganization(organization, id))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined || existing.provider !== "smtp") {
                  return yield* new ProviderConnectionNotFound();
                }

                const [updated] = yield* db
                  .update(providerConnections)
                  .set({
                    smtpWebhookSecret: null,
                    smtpWebhookSecretKeyVersion: null,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .returning(connectionColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ProviderConnectionNotFound();
                }

                const [mailbox] = yield* db
                  .select({
                    consecutiveFailures:
                      smtpBounceMailboxes.consecutiveFailures,
                    createdAt: smtpBounceMailboxes.createdAt,
                    folder: smtpBounceMailboxes.folder,
                    host: smtpBounceMailboxes.host,
                    lastError: smtpBounceMailboxes.lastError,
                    lastPolledAt: smtpBounceMailboxes.lastPolledAt,
                    nextPollAt: smtpBounceMailboxes.nextPollAt,
                    port: smtpBounceMailboxes.port,
                    returnPath: smtpBounceMailboxes.returnPath,
                    security: smtpBounceMailboxes.security,
                    updatedAt: smtpBounceMailboxes.updatedAt,
                    useVerp: smtpBounceMailboxes.useVerp,
                  })
                  .from(smtpBounceMailboxes)
                  .where(
                    and(
                      eq(smtpBounceMailboxes.organizationId, organization),
                      eq(smtpBounceMailboxes.providerConnectionId, id)
                    )
                  )
                  .pipe(Effect.orDie);

                const decoded = yield* toConnection(updated, mailbox ?? null);

                if (decoded.provider !== "smtp") {
                  return yield* Effect.die(
                    new Error(
                      "Updated SMTP connection decoded as another provider"
                    )
                  );
                }

                return decoded;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          invalidateSmtpWebhookSecret(organization, id);
          invalidateWebhookAuthDecode(organization, id);

          return result;
        }),

      withSmtpWebhookSecret: (id) =>
        Effect.gen(function* smtpWebhookSecret() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              provider: providerConnections.provider,
              smtpWebhookSecret: providerConnections.smtpWebhookSecret,
              smtpWebhookSecretKeyVersion:
                providerConnections.smtpWebhookSecretKeyVersion,
            })
            .from(providerConnections)
            .innerJoin(
              organizations,
              and(
                eq(organizations.id, providerConnections.organizationId),
                isNull(organizations.deletingAt)
              )
            )
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          if (row === undefined || row.provider !== "smtp") {
            return yield* new ProviderConnectionNotFound();
          }

          if (
            row.smtpWebhookSecret === null ||
            row.smtpWebhookSecretKeyVersion === null
          ) {
            return Option.none<Redacted.Redacted<string>>();
          }

          const cacheKey = smtpSecretCacheKey(
            organization,
            id,
            row.smtpWebhookSecretKeyVersion,
            row.smtpWebhookSecret
          );

          const nowMs = yield* Clock.currentTimeMillis;
          const cached = smtpWebhookSecretCache.get(cacheKey);

          if (cached !== undefined) {
            if (nowMs < cached.expiresAtMs) {
              smtpWebhookSecretCache.delete(cacheKey);
              smtpWebhookSecretCache.set(cacheKey, cached);

              return Option.some(cached.secret);
            }

            smtpWebhookSecretCache.delete(cacheKey);
          }

          const opened = yield* cipher.open(
            {
              keyVersion: row.smtpWebhookSecretKeyVersion,
              value: row.smtpWebhookSecret,
            },
            smtpWebhookSealedFor(organization, id)
          );

          setCachedSmtpWebhookSecret(cacheKey, opened, nowMs);

          return Option.some(opened);
        }),

      withWebhookAuth: (id) =>
        Effect.gen(function* loadWebhookAuth() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              credentials: providerConnections.credentials,
              credentialsKeyVersion: providerConnections.credentialsKeyVersion,
              provider: providerConnections.provider,
              smtpWebhookSecret: providerConnections.smtpWebhookSecret,
              smtpWebhookSecretKeyVersion:
                providerConnections.smtpWebhookSecretKeyVersion,
            })
            .from(providerConnections)
            .innerJoin(
              organizations,
              and(
                eq(organizations.id, providerConnections.organizationId),
                isNull(organizations.deletingAt)
              )
            )
            .where(inOrganization(organization, id))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ProviderConnectionNotFound();
          }

          if (row.provider === "ses") {
            return { provider: "ses" } satisfies ProviderWebhookAuth;
          }

          if (row.provider === "smtp") {
            if (
              row.smtpWebhookSecret === null ||
              row.smtpWebhookSecretKeyVersion === null
            ) {
              return {
                provider: "smtp",
                signingSecret: undefined,
              } satisfies ProviderWebhookAuth;
            }

            const cacheKey = webhookAuthDecodeCacheKey(
              organization,
              id,
              row.provider,
              row.smtpWebhookSecretKeyVersion,
              row.smtpWebhookSecret
            );

            const nowMs = yield* Clock.currentTimeMillis;
            const cached = webhookAuthDecodeCache.get(cacheKey);

            if (cached !== undefined) {
              if (nowMs < cached.expiresAtMs) {
                webhookAuthDecodeCache.delete(cacheKey);
                webhookAuthDecodeCache.set(cacheKey, cached);

                return cached.auth;
              }

              webhookAuthDecodeCache.delete(cacheKey);
            }

            const signingSecret = yield* cipher.open(
              {
                keyVersion: row.smtpWebhookSecretKeyVersion,
                value: row.smtpWebhookSecret,
              },
              smtpWebhookSealedFor(organization, id)
            );

            const auth = {
              provider: "smtp",
              signingSecret,
            } satisfies ProviderWebhookAuth;

            setCachedWebhookAuthDecode(cacheKey, auth, nowMs);

            return auth;
          }

          if (row.credentials === null || row.credentialsKeyVersion === null) {
            return yield* withoutCredentials(Effect.fromOption(Option.none()));
          }

          const cacheKey = webhookAuthDecodeCacheKey(
            organization,
            id,
            row.provider,
            row.credentialsKeyVersion,
            row.credentials
          );

          const nowMs = yield* Clock.currentTimeMillis;
          const cached = webhookAuthDecodeCache.get(cacheKey);

          if (cached !== undefined) {
            if (nowMs < cached.expiresAtMs) {
              webhookAuthDecodeCache.delete(cacheKey);
              webhookAuthDecodeCache.set(cacheKey, cached);

              return cached.auth;
            }

            webhookAuthDecodeCache.delete(cacheKey);
          }

          const json = Redacted.value(
            yield* cipher.open(
              {
                keyVersion: row.credentialsKeyVersion,
                value: row.credentials,
              },
              sealedFor(organization, id)
            )
          );

          let auth: ProviderWebhookAuth;

          if (row.provider === "mailgun") {
            const credentials = yield* withoutCredentials(
              decodeMailgunCredentials(json)
            );

            auth = {
              httpSigningKey: credentials.httpSigningKey,
              provider: "mailgun",
            };
          } else if (row.provider === "postmark") {
            const credentials = yield* withoutCredentials(
              decodePostmarkCredentials(json)
            );

            auth = {
              provider: "postmark",
              webhookSecret: credentials.webhookSecret,
            };
          } else if (row.provider === "sendgrid") {
            const credentials = yield* withoutCredentials(
              decodeSendGridCredentials(json)
            );

            auth = {
              provider: "sendgrid",
              webhookPublicKey: credentials.webhookPublicKey,
            };
          } else if (row.provider === "lettermint") {
            const credentials = yield* withoutCredentials(
              decodeLettermintCredentials(json)
            );

            auth = {
              provider: "lettermint",
              webhookSecret: credentials.webhookSecret,
            };
          } else {
            return yield* new ProviderConnectionNotFound();
          }

          setCachedWebhookAuthDecode(cacheKey, auth, nowMs);

          return auth;
        }),

      withCredentials: (id) =>
        Effect.gen(function* connectionWithCredentials() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              ...connectionWithMailboxColumns,
              credentials: providerConnections.credentials,
              credentialsKeyVersion: providerConnections.credentialsKeyVersion,
            })
            .from(providerConnections)
            .leftJoin(smtpBounceMailboxes, smtpBounceMailboxJoin)
            .where(
              and(
                eq(providerConnections.organizationId, organization),
                eq(providerConnections.id, id)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ProviderConnectionNotFound();
          }

          const connection = yield* toConnectionFromJoined(row);

          const json =
            row.credentials === null || row.credentialsKeyVersion === null
              ? Option.none<string>()
              : Option.some(
                  Redacted.value(
                    yield* cipher.open(
                      {
                        keyVersion: row.credentialsKeyVersion,
                        value: row.credentials,
                      },
                      sealedFor(organization, row.id)
                    )
                  )
                );

          if (connection.provider === "ses") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodeSesCredentials)
            );

            return {
              connection,
              credentials,
              provider: "ses",
            } satisfies ProviderConnectionWithCredentials;
          }

          if (connection.provider === "mailgun") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodeMailgunCredentials)
            );

            return {
              connection,
              credentials,
              provider: "mailgun",
            } satisfies ProviderConnectionWithCredentials;
          }

          if (connection.provider === "postmark") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodePostmarkCredentials)
            );

            return {
              connection,
              credentials,
              provider: "postmark",
            } satisfies ProviderConnectionWithCredentials;
          }

          if (connection.provider === "sendgrid") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(Effect.fromOption(json), decodeSendGridCredentials)
            );

            return {
              connection,
              credentials,
              provider: "sendgrid",
            } satisfies ProviderConnectionWithCredentials;
          }

          if (connection.provider === "lettermint") {
            const credentials = yield* withoutCredentials(
              Effect.flatMap(
                Effect.fromOption(json),
                decodeLettermintCredentials
              )
            );

            return {
              connection,
              credentials,
              provider: "lettermint",
            } satisfies ProviderConnectionWithCredentials;
          }

          const credentials = yield* withoutCredentials(
            Option.match(json, {
              onNone: () => Effect.succeedNone,
              onSome: (opened) =>
                Effect.map(decodeSmtpCredentials(opened), Option.some),
            })
          );

          return {
            connection,
            credentials,
            provider: "smtp",
          } satisfies ProviderConnectionWithCredentials;
        }),
    };
  })
);
