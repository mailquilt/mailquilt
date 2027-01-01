import type {
  CredentialsRequired,
  DomainName,
  InsufficientRole,
  LettermintAccount,
  LettermintConnection,
  LettermintCredentials,
  LettermintTarget,
  MailgunAccount,
  MailgunConnection,
  MailgunCredentials,
  MailgunRegion,
  MailgunWebhookSetupResult,
  OrganizationNotFound,
  PostmarkAccount,
  PostmarkConnection,
  PostmarkCredentials,
  PostmarkMessageStreamId,
  PostmarkStreamType,
  PostmarkWebhookSetupResult,
  ProviderConnection,
  ProviderConnectionId,
  ProviderConnectionNotFound,
  ProviderSetupSessionId,
  Sender,
  SendGridAccount,
  SendGridConnection,
  SendGridCredentials,
  SendGridWebhookSetupResult,
  SesConnection,
  SesCredentials,
  SesEnforcementStatus,
  SesTenantName,
  SesTenantStatus,
  SesTenantStatusOrigin,
  SmtpConnection,
  SmtpCredentials,
  SmtpServer,
  StoredLettermintCredentials,
  StoredMailgunCredentials,
  StoredPostmarkCredentials,
  StoredSendGridCredentials,
  StoredSesCredentials,
} from "@repo/domain";
import {
  awsRoleArnAccountId,
  CredentialsRequired as CredentialsRequiredError,
  MAILGUN_WEBHOOK_SETUP_LIMIT,
  newProviderConnectionId,
  POSTMARK_STREAM_CREATE_LIMIT,
  POSTMARK_WEBHOOK_SETUP_LIMIT,
  PROVIDER_INSPECT_LIMIT,
  ProviderConnectionNotFound as ProviderConnectionNotFoundError,
  providerTestEmailContent,
  SENDGRID_WEBHOOK_SETUP_LIMIT,
  SendFailed,
  SES_BOUNCE_PREFLIGHT_LIMIT,
  SES_BOUNCE_SIMULATOR_ADDRESS,
  SES_IDENTITY_CREATE_LIMIT,
  SesBouncePreflightResult,
  SesSetupSessionExpired,
  TEST_EMAIL_LIMIT,
  TestEmailSent,
} from "@repo/domain";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Option,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Hex } from "effect/encoding";

import { CurrentUser } from "../account/current-user.ts";
import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import type { AutoPausedCampaign } from "../delivery/delivery-feedback.ts";
import { PublicUrl } from "../instance/instance-config.ts";
import {
  captureTelemetry,
  whenTelemetryEnabled,
} from "../observability/telemetry-port.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { requireOrganizationNotSuspended } from "../organizations/organizations.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "../organizations/security-events.ts";
import type { CredentialsUnreadable } from "../security/credential-cipher.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { LettermintProvider } from "./lettermint/lettermint-provider.ts";
import { buildMailgunNotificationsUrl } from "./mailgun/mailgun-notifications-url.ts";
import { MailgunProvider } from "./mailgun/mailgun-provider.ts";
import { buildPostmarkNotificationsUrl } from "./postmark/postmark-notifications-url.ts";
import { PostmarkProvider } from "./postmark/postmark-provider.ts";
import { sendThrough } from "./provider.ts";
import type { ProviderConnectionWithCredentials } from "./provider.ts";
import type { SendBounced, SendDeferred } from "./send-errors.ts";
import { buildSendGridNotificationsUrl } from "./sendgrid/sendgrid-notifications-url.ts";
import { SendGridProvider } from "./sendgrid/sendgrid-provider.ts";
import type {
  DueSesHealthPoll,
  DueSesHealthPollCursor,
  SesHealthAlertKey,
} from "./ses/ses-health.ts";
import { SesProvider } from "./ses/ses-provider.ts";
import type {
  SesAccountHealthSnapshot,
  SesAccountInput,
  SesTenantHealthSnapshot,
} from "./ses/ses-provider.ts";
import { SesSetupConfig } from "./ses/ses-setup-config.ts";
import { ProviderSetupSessions } from "./ses/ses-setup-sessions.ts";
import { SmtpProvider } from "./smtp/smtp-provider.ts";

/**
 * Minimal per-connection authentication material needed to verify incoming
 * provider webhooks without loading bounce mailboxes, full settings, or
 * sending API keys.
 */
export type ProviderWebhookAuth =
  | { readonly provider: "ses" }
  | {
      readonly httpSigningKey: Redacted.Redacted<string> | undefined;
      readonly provider: "mailgun";
    }
  | {
      readonly provider: "postmark";
      readonly webhookSecret: Redacted.Redacted<string> | undefined;
    }
  | {
      readonly provider: "sendgrid";
      readonly webhookPublicKey: Redacted.Redacted<string> | undefined;
    }
  | {
      readonly provider: "lettermint";
      readonly webhookSecret: Redacted.Redacted<string> | undefined;
    }
  | {
      readonly provider: "smtp";
      readonly signingSecret: Redacted.Redacted<string> | undefined;
    };

const providerErrorCategoryOf = (reason: string) => {
  if (reason === "auth") {
    return "auth" as const;
  }

  if (reason === "host-not-found") {
    return "dns" as const;
  }

  if (
    reason === "unreachable" ||
    reason === "unavailable" ||
    reason === "tls"
  ) {
    return "network" as const;
  }

  if (reason === "blocked" || reason === "rejected") {
    return "refused" as const;
  }

  return "other" as const;
};

const providerTestErrorCategoryOf = (
  error: SendFailed | SendDeferred | SendBounced
) => {
  if (error._tag === "SendDeferred") {
    return "deferred" as const;
  }

  if (error._tag === "SendBounced") {
    return providerErrorCategoryOf(error.failed.reason);
  }

  return providerErrorCategoryOf(error.reason);
};

/** Where a new SMTP Provider Connection sends, and what it signs in with, if anything. */
interface NewSmtpTarget {
  readonly provider: "smtp";
  readonly smtp: typeof SmtpServer.Type;
  readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
}

/** Which SES account a new SES Provider Connection sends through, and its credentials. */
interface NewSesTarget {
  readonly provider: "ses";
  readonly ses: SesAccountInput;
  readonly credentials?: typeof StoredSesCredentials.Type | undefined;
  readonly reservedId?: ProviderConnectionId | undefined;
  readonly setupSessionId?: ProviderSetupSessionId | undefined;
}

/** Which Mailgun account a new Mailgun Provider Connection sends through, and its credentials. */
interface NewMailgunTarget {
  readonly provider: "mailgun";
  readonly mailgun: {
    readonly domain: typeof DomainName.Type;
    readonly region: MailgunRegion;
  };
  readonly credentials: typeof MailgunCredentials.Type;
  readonly autoConfigureWebhook?: boolean | undefined;
}

/** Which Postmark Message Stream a new Postmark Provider Connection sends through, and its credentials. */
interface NewPostmarkTarget {
  readonly provider: "postmark";
  readonly postmark: {
    readonly messageStream: typeof PostmarkMessageStreamId.Type;
    readonly streamType: PostmarkStreamType;
  };
  readonly credentials: typeof PostmarkCredentials.Type;
  readonly autoConfigureWebhook?: boolean | undefined;
}

/** Which SendGrid account a new SendGrid Provider Connection sends through, and its credentials. */
interface NewSendGridTarget {
  readonly provider: "sendgrid";
  readonly credentials: typeof SendGridCredentials.Type;
  readonly autoConfigureWebhook?: boolean | undefined;
}

/** Which Lettermint project routes a new Lettermint Provider Connection sends through, and its credentials. */
interface NewLettermintTarget {
  readonly provider: "lettermint";
  readonly lettermint: typeof LettermintTarget.Type;
  readonly credentials: typeof LettermintCredentials.Type;
  readonly webhookSecret?: Redacted.Redacted<string> | undefined;
}

/** What a new Provider Connection is stored from inside `ProviderConnections.create`. */
export type StoredNewProviderConnection = (
  | NewSmtpTarget
  | {
      readonly provider: "ses";
      readonly ses: SesAccountInput;
      readonly credentials: typeof StoredSesCredentials.Type;
      readonly reservedId?: ProviderConnectionId;
    }
  | {
      readonly provider: "mailgun";
      readonly mailgun: typeof MailgunAccount.Type;
      readonly credentials: typeof StoredMailgunCredentials.Type;
      readonly reservedId?: ProviderConnectionId;
    }
  | {
      readonly provider: "postmark";
      readonly postmark: typeof PostmarkAccount.Type;
      readonly credentials: typeof StoredPostmarkCredentials.Type;
      readonly reservedId?: ProviderConnectionId;
    }
  | {
      readonly provider: "sendgrid";
      readonly sendgrid: typeof SendGridAccount.Type;
      readonly credentials: typeof StoredSendGridCredentials.Type;
      readonly reservedId?: ProviderConnectionId;
    }
  | {
      readonly provider: "lettermint";
      readonly lettermint: typeof LettermintAccount.Type;
      readonly credentials: typeof StoredLettermintCredentials.Type;
      readonly reservedId?: ProviderConnectionId;
    }
) & {
  readonly name: string;
  readonly from: typeof Sender.Type;
  /** Its sending rate, if it has one. */
  readonly emailsPerMinute: Option.Option<number>;
  /** Downstream suppression sync settings for supported providers (`ses`, `mailgun`, `postmark`, `sendgrid`). */
  readonly suppressionSync?:
    | {
        readonly enabled: boolean;
        readonly includeUnsubscribes?: boolean;
      }
    | undefined;
};

/** What a new Provider Connection is made from. */
export type NewProviderConnection = (
  | NewSmtpTarget
  | NewSesTarget
  | NewMailgunTarget
  | NewPostmarkTarget
  | NewSendGridTarget
  | NewLettermintTarget
) & {
  readonly name: string;
  readonly from: typeof Sender.Type;
  /** Its sending rate, if it has one. */
  readonly emailsPerMinute: Option.Option<number>;
  /** Downstream suppression sync settings for supported providers (`ses`, `mailgun`, `postmark`, `sendgrid`). */
  readonly suppressionSync?:
    | {
        readonly enabled: boolean;
        readonly includeUnsubscribes?: boolean;
      }
    | undefined;
};

/**
 * New settings for a Provider Connection, which may move it to another
 * Provider. `credentials` is `"keep"` to keep the saved ones, or the new
 * ones; for SMTP, `None` is a server that needs no sign-in.
 * `emailsPerMinute` is `"keep"` to keep the saved sending rate, or the new
 * one, `None` for none.
 */
export type ProviderConnectionChanges = (
  | (Omit<NewSmtpTarget, "credentials"> & {
      readonly credentials: "keep" | Option.Option<typeof SmtpCredentials.Type>;
    })
  | {
      readonly provider: "ses";
      readonly ses: SesAccountInput;
      readonly credentials: "keep" | typeof StoredSesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly mailgun: {
        readonly domain: typeof DomainName.Type;
        readonly region: MailgunRegion;
        readonly webhookConfigured?: boolean | undefined;
      };
      readonly credentials: "keep" | typeof StoredMailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly postmark: {
        readonly messageStream: typeof PostmarkMessageStreamId.Type;
        readonly streamType: PostmarkStreamType;
        readonly webhookConfigured?: boolean | undefined;
      };
      readonly credentials: "keep" | typeof StoredPostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly sendgrid?: {
        readonly webhookConfigured?: boolean | undefined;
        readonly webhookId?: string | null | undefined;
      };
      readonly credentials: "keep" | typeof StoredSendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly lettermint: {
        readonly broadcastRoute: string | null;
        readonly sandboxRoute: string | null;
        readonly transactionalRoute: string;
        readonly webhookConfigured?: boolean | undefined;
      };
      readonly credentials: "keep" | typeof StoredLettermintCredentials.Type;
    }
) & {
  readonly name: string;
  readonly from: typeof Sender.Type;
  readonly emailsPerMinute: "keep" | Option.Option<number>;
  readonly suppressionSync?:
    | {
        readonly enabled: boolean;
        readonly includeUnsubscribes?: boolean;
      }
    | undefined;
};

/**
 * Port: the Provider Connections of the Organization a request acts in.
 * Credentials are stored sealed and never come back in a
 * `ProviderConnection`; only `withCredentials` opens them, to send.
 */
export class ProviderConnections extends Context.Service<
  ProviderConnections,
  {
    readonly create: (
      connection: StoredNewProviderConnection
    ) => Effect.Effect<
      ProviderConnection,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Every Provider Connection, oldest first. */
    readonly all: Effect.Effect<
      readonly ProviderConnection[],
      never,
      CurrentOrganization
    >;
    /** Reads one Provider Connection (without credentials) in the current Organization. */
    readonly get: (
      id: ProviderConnectionId
    ) => Effect.Effect<
      ProviderConnection,
      ProviderConnectionNotFound,
      CurrentOrganization
    >;
    /**
     * Checks whether an Amazon SES Provider Connection with `id` exists in the
     * current Organization without joining bounce mailboxes or decoding settings.
     */
    readonly existsSesConnection: (
      id: ProviderConnectionId
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    /** The Organization's default Provider Connection for Transactional Messages, if one is set. */
    readonly defaultForTransactional: Effect.Effect<
      Option.Option<ProviderConnection>,
      never,
      CurrentOrganization
    >;
    /**
     * Changes a connection, rechecking acting admin/owner under lock. Keeping
     * its saved credentials (`"keep"`) while its Provider, or where it sends
     * (an SMTP server's host, port or encryption, or an SES account's Region),
     * changes fails with `CredentialsRequired`, checked in the same statement
     * as the write, so a concurrent change can't slip between the check and
     * the write.
     */
    readonly update: (
      id: ProviderConnectionId,
      changes: ProviderConnectionChanges
    ) => Effect.Effect<
      ProviderConnection,
      | ProviderConnectionNotFound
      | CredentialsRequired
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Updates a Mailgun connection's sealed `httpSigningKey` and
     * `webhookConfigured` flag under lock while preserving its sealed `apiKey`.
     */
    readonly updateMailgunWebhookConfig: (
      id: ProviderConnectionId,
      config: {
        readonly httpSigningKey: Redacted.Redacted<string>;
        readonly webhookConfigured: boolean;
      }
    ) => Effect.Effect<
      MailgunConnection,
      | ProviderConnectionNotFound
      | CredentialsUnreadable
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Updates a Postmark connection's sealed `webhookSecret` (or clears it when
     * `undefined`) and `webhookConfigured` flag under lock while preserving its
     * sealed `serverToken`.
     */
    readonly updatePostmarkWebhookConfig: (
      id: ProviderConnectionId,
      config: {
        readonly webhookConfigured: boolean;
        readonly webhookSecret: Redacted.Redacted<string> | undefined;
      }
    ) => Effect.Effect<
      PostmarkConnection,
      | ProviderConnectionNotFound
      | CredentialsUnreadable
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Updates a SendGrid connection's sealed `webhookPublicKey`, `webhookId`,
     * and `webhookConfigured` flag under lock while preserving its sealed `apiKey`.
     */
    readonly updateSendGridWebhookConfig: (
      id: ProviderConnectionId,
      config: {
        readonly webhookConfigured: boolean;
        readonly webhookId?: string | null | undefined;
        readonly webhookPublicKey: Redacted.Redacted<string>;
      }
    ) => Effect.Effect<
      SendGridConnection,
      | ProviderConnectionNotFound
      | CredentialsUnreadable
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Updates a Lettermint connection's sealed `webhookSecret` (or clears it
     * when `undefined`) and `webhookConfigured` flag under lock while
     * preserving its sealed `apiToken`.
     */
    readonly updateLettermintWebhookConfig?: (
      id: ProviderConnectionId,
      config: {
        readonly webhookConfigured: boolean;
        readonly webhookSecret: Redacted.Redacted<string> | undefined;
      }
    ) => Effect.Effect<
      LettermintConnection,
      | ProviderConnectionNotFound
      | CredentialsUnreadable
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly remove: (id: ProviderConnectionId) => Effect.Effect<
      {
        readonly name: string;
        readonly provider: ProviderConnection["provider"];
      },
      ProviderConnectionNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Makes a connection the one a new Campaign starts with, in place of
     * any other, rechecking acting admin/owner under lock and reporting
     * whether the default actually changed.
     */
    readonly makeCampaignDefault: (id: ProviderConnectionId) => Effect.Effect<
      {
        readonly changed: boolean;
        readonly connection: ProviderConnection;
      },
      ProviderConnectionNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Makes a connection the Organization's default for Transactional Messages,
     * in place of any other, rechecking acting admin/owner under lock and
     * reporting whether the default actually changed.
     */
    readonly makeTransactionalDefault: (
      id: ProviderConnectionId
    ) => Effect.Effect<
      {
        readonly changed: boolean;
        readonly connection: ProviderConnection;
      },
      ProviderConnectionNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly withCredentials: (
      id: ProviderConnectionId
    ) => Effect.Effect<
      ProviderConnectionWithCredentials,
      ProviderConnectionNotFound | CredentialsUnreadable,
      CurrentOrganization
    >;
    /**
     * Saves (or replaces) an SMTP connection's sealed webhook signing secret
     * and marks its signed feedback webhook as configured, rechecking acting
     * admin/owner under lock.
     */
    readonly saveSmtpWebhookSecret: (
      id: ProviderConnectionId,
      signingSecret: Redacted.Redacted<string>
    ) => Effect.Effect<
      SmtpConnection,
      ProviderConnectionNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Removes an SMTP connection's sealed webhook signing secret and marks its
     * signed feedback webhook as unconfigured, rechecking acting admin/owner
     * under lock.
     */
    readonly removeSmtpWebhookSecret: (
      id: ProviderConnectionId
    ) => Effect.Effect<
      SmtpConnection,
      ProviderConnectionNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Opens an SMTP connection's sealed webhook signing secret in the current
     * Organization, returning `None` if no webhook secret is configured.
     */
    readonly withSmtpWebhookSecret: (
      id: ProviderConnectionId
    ) => Effect.Effect<
      Option.Option<Redacted.Redacted<string>>,
      ProviderConnectionNotFound | CredentialsUnreadable,
      CurrentOrganization
    >;
    /**
     * Loads minimal incoming-webhook verification material for `id` in the
     * current Organization without joining `smtp_bounce_mailboxes` or decoding
     * full connection settings, backed by a short-TTL bounded LRU cache.
     */
    readonly withWebhookAuth?: (
      id: ProviderConnectionId
    ) => Effect.Effect<
      ProviderWebhookAuth,
      ProviderConnectionNotFound | CredentialsUnreadable,
      CurrentOrganization
    >;
    /**
     * Records the first time Mailquilt confirmed an SNS `SubscriptionConfirmation`
     * for an Amazon SES connection (persisted in `settings.snsConfirmedAt`).
     */
    readonly markSesSnsConfirmed: (
      id: ProviderConnectionId,
      at: DateTime.Utc
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Lists active SES Provider Connections across Organizations whose health
     * check is older than `cutoff` (or never checked), ordered for keyset
     * pagination.
     */
    readonly listSesDueForHealthPoll?: (
      cutoff: DateTime.Utc,
      limit: number,
      after?: DueSesHealthPollCursor
    ) => Effect.Effect<readonly DueSesHealthPoll[]>;
    /**
     * Persists a polled SESv2 `GetAccount` health snapshot and atomically
     * decides whether Organization owners should receive a degradation alert
     * (at most once per degraded status transition).
     */
    readonly recordSesAccountHealth?: (
      id: ProviderConnectionId,
      input: {
        readonly alertKey: SesHealthAlertKey | null;
        readonly checkedAt: DateTime.Utc;
        readonly enforcementStatus: SesEnforcementStatus | null;
        readonly productionAccessEnabled: boolean | null;
        readonly sendingEnabled: boolean | null;
      }
    ) => Effect.Effect<
      Option.Option<{
        readonly connectionName: string;
        readonly region: string;
        readonly shouldAlert: boolean;
      }>,
      never,
      CurrentOrganization
    >;
    /**
     * Persists an SES tenant sending-status update (from EventBridge via SNS
     * or periodic polling) when it matches the connection's configured
     * `tenantName`, atomically decides whether owners should be alerted once
     * for a `DISABLED` transition, and pauses active `sending` Campaigns using
     * this connection when `status === "DISABLED"`.
     */
    readonly recordSesTenantStatus?: (
      id: ProviderConnectionId,
      input: {
        readonly cause: string | null;
        readonly origin: SesTenantStatusOrigin | null;
        readonly region?: string | null;
        readonly replayMessage?: {
          readonly expiresAt: DateTime.Utc;
          readonly id: string;
        };
        readonly status: SesTenantStatus;
        readonly tenantName: typeof SesTenantName.Type;
        readonly updatedAt: DateTime.Utc | null;
      }
    ) => Effect.Effect<
      Option.Option<{
        readonly connectionName: string;
        readonly pausedCampaigns: readonly AutoPausedCampaign[];
        readonly region: string;
        readonly shouldAlert: boolean;
        readonly tenantName: typeof SesTenantName.Type;
      }>,
      never,
      CurrentOrganization
    >;
    /**
     * Records a failed downstream suppression sync attempt on a supported
     * provider connection (`ses`, `mailgun`, `postmark`, `sendgrid`), updating
     * `suppression_sync_last_error`, `suppression_sync_last_error_at`, and
     * clamping `suppression_sync_retrying_count` at `>= 0`.
     */
    readonly recordSuppressionSyncFailure?: (
      id: ProviderConnectionId,
      input: {
        readonly at: DateTime.Utc;
        readonly error: string;
        readonly retryingDelta: number;
        readonly stillRetrying?: boolean | undefined;
      }
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Clears stale downstream suppression sync error telemetry after a
     * successful push and decrements `suppression_sync_retrying_count` when
     * the succeeded job was a retry.
     */
    readonly recordSuppressionSyncSuccess?: (
      id: ProviderConnectionId,
      input: { readonly wasRetry: boolean }
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Decrements `suppression_sync_retrying_count` without altering
     * `last_error` when a retried job exits early because settings changed
     * or a manual suppression was already removed.
     */
    readonly releaseSuppressionSyncRetry?: (
      id: ProviderConnectionId
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Stamps `ses_health_checked_at` without modifying existing enforcement,
     * sending-enabled, production-access, or alert-deduplication state so
     * unpollable SES connections (e.g. send-only IAM keys or unreadable
     * credentials) rotate cleanly to the back of the hourly poll queue.
     */
    readonly touchSesHealthCheckedAt?: (
      id: ProviderConnectionId,
      checkedAt: DateTime.Utc
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Records that a guided SES bounce-loop simulator preflight probe was
     * submitted to SES and is waiting for the resulting SNS bounce.
     */
    readonly recordSesBouncePreflightStarted?: (
      id: ProviderConnectionId,
      input: {
        readonly messageId: string;
        readonly startedAt: DateTime.Utc;
      }
    ) => Effect.Effect<
      SesConnection,
      ProviderConnectionNotFound,
      CurrentOrganization
    >;
    /**
     * Records that submitting a guided SES bounce-loop preflight probe failed.
     */
    readonly recordSesBouncePreflightFailed?: (
      id: ProviderConnectionId,
      startedAt: DateTime.Utc
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Takes the connection's next free send slot, no earlier than `now`, and
     * moves it on by `interval`, in one statement, so emails through it are
     * at least `interval` apart however many batches send at once (ADR
     * 0018). Says when the slot starts, or `None` once the connection is
     * deleted.
     */
    readonly takeSendSlot: (
      id: ProviderConnectionId,
      interval: Duration.Duration,
      now: DateTime.Utc
    ) => Effect.Effect<Option.Option<DateTime.Utc>, never, CurrentOrganization>;
    /**
     * Reserves `count` consecutive send slots starting no earlier than `now`
     * in a single `send_slots` upsert (`next_at = greatest(next_at, now) + count * interval`),
     * strictly preserving ADR 0018 cross-process sending rates while cutting
     * row-lock round-trips by `count`x. Returns `None` once the connection is
     * deleted.
     */
    readonly takeSendSlots: (
      id: ProviderConnectionId,
      interval: Duration.Duration,
      count: number,
      now: DateTime.Utc
    ) => Effect.Effect<
      Option.Option<{
        readonly count: number;
        readonly firstSlot: DateTime.Utc;
      }>,
      never,
      CurrentOrganization
    >;
  }
>()("@repo/core/ProviderConnections") {}

const TEST_EMAIL_RULE = {
  max: TEST_EMAIL_LIMIT.max,
  window: Duration.minutes(TEST_EMAIL_LIMIT.minutes),
};

const PROVIDER_INSPECT_RULE = {
  max: PROVIDER_INSPECT_LIMIT.max,
  window: Duration.minutes(PROVIDER_INSPECT_LIMIT.minutes),
};

const SES_IDENTITY_CREATE_RULE = {
  max: SES_IDENTITY_CREATE_LIMIT.max,
  window: Duration.minutes(SES_IDENTITY_CREATE_LIMIT.minutes),
};

const SES_BOUNCE_PREFLIGHT_RULE = {
  max: SES_BOUNCE_PREFLIGHT_LIMIT.max,
  window: Duration.minutes(SES_BOUNCE_PREFLIGHT_LIMIT.minutes),
};

const MAILGUN_WEBHOOK_SETUP_RULE = {
  max: MAILGUN_WEBHOOK_SETUP_LIMIT.max,
  window: Duration.minutes(MAILGUN_WEBHOOK_SETUP_LIMIT.minutes),
};

const POSTMARK_WEBHOOK_SETUP_RULE = {
  max: POSTMARK_WEBHOOK_SETUP_LIMIT.max,
  window: Duration.minutes(POSTMARK_WEBHOOK_SETUP_LIMIT.minutes),
};

const POSTMARK_STREAM_CREATE_RULE = {
  max: POSTMARK_STREAM_CREATE_LIMIT.max,
  window: Duration.minutes(POSTMARK_STREAM_CREATE_LIMIT.minutes),
};

const POSTMARK_WEBHOOK_SECRET_BYTES = 32;

const generatePostmarkWebhookSecret = Effect.gen(function* generateSecret() {
  const random = yield* SecureRandom.SecureRandom;
  const bytes = yield* random.randomBytes(POSTMARK_WEBHOOK_SECRET_BYTES);

  return Redacted.make(Hex.encode(bytes));
}).pipe(Effect.provide(SecureRandom.layerWebCrypto));

const SENDGRID_WEBHOOK_SETUP_RULE = {
  max: SENDGRID_WEBHOOK_SETUP_LIMIT.max,
  window: Duration.minutes(SENDGRID_WEBHOOK_SETUP_LIMIT.minutes),
};

/** Candidate credentials to inspect before saving a Provider Connection. */
export type ProviderInspectionInput =
  | {
      readonly provider: "ses";
      readonly ses: SesAccountInput;
      readonly credentials?: typeof SesCredentials.Type;
      readonly setupSessionId?: ProviderSetupSessionId;
    }
  | {
      readonly provider: "mailgun";
      readonly mailgun: {
        readonly domain?: typeof DomainName.Type | undefined;
        readonly region: MailgunRegion;
      };
      readonly credentials: typeof MailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly credentials: typeof PostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly credentials: typeof SendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly credentials: typeof LettermintCredentials.Type;
    }
  | {
      readonly provider: "smtp";
      readonly smtp: typeof SmtpServer.Type;
      readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
    };

const isAllowedCrossAccountRoleArn = (
  roleArn: string,
  hostedAwsAccountId: Option.Option<string>
) => {
  if (Option.isNone(hostedAwsAccountId)) {
    return false;
  }

  const accountId = awsRoleArnAccountId(roleArn);

  return accountId !== null && accountId !== hostedAwsAccountId.value;
};

interface DetectedSesHealth {
  readonly enforcementStatus: SesEnforcementStatus | null;
  readonly healthCheckedAt: DateTime.Utc | null;
  readonly productionAccessEnabled: boolean | null;
  readonly sendingEnabled: boolean | null;
  readonly tenantStatus: SesTenantStatus | null;
  readonly tenantStatusCause: string | null;
  readonly tenantStatusOrigin: SesTenantStatusOrigin | null;
  readonly tenantStatusUpdatedAt: DateTime.Utc | null;
}

const EMPTY_DETECTED_SES_HEALTH: DetectedSesHealth = {
  enforcementStatus: null,
  healthCheckedAt: null,
  productionAccessEnabled: null,
  sendingEnabled: null,
  tenantStatus: null,
  tenantStatusCause: null,
  tenantStatusOrigin: null,
  tenantStatusUpdatedAt: null,
};

const detectSesTenantHealth = (
  ses: typeof SesProvider.Service,
  account: SesAccountInput,
  credentials: typeof StoredSesCredentials.Type
) =>
  Effect.gen(function* readInitialTenantHealth() {
    if (
      account.tenantName === undefined ||
      account.tenantName === null ||
      account.tenantName === "" ||
      ses.tenantHealth === undefined
    ) {
      return {
        tenantStatus: null,
        tenantStatusCause: null,
        tenantStatusOrigin: null,
        tenantStatusUpdatedAt: null,
      };
    }

    const tenant = yield* ses
      .tenantHealth({ account, credentials })
      .pipe(Effect.orElseSucceed(() => Option.none<SesTenantHealthSnapshot>()));

    if (Option.isNone(tenant)) {
      return {
        tenantStatus: null,
        tenantStatusCause: null,
        tenantStatusOrigin: null,
        tenantStatusUpdatedAt: null,
      };
    }

    return {
      tenantStatus: tenant.value.status,
      tenantStatusCause: tenant.value.cause,
      tenantStatusOrigin: tenant.value.origin,
      tenantStatusUpdatedAt: tenant.value.updatedAt,
    };
  });

const detectSesAccountHealth = (
  account: SesAccountInput,
  credentials: typeof StoredSesCredentials.Type,
  now: DateTime.Utc
) =>
  Effect.gen(function* readSesHealthStatus() {
    const ses = yield* Effect.serviceOption(SesProvider);

    if (Option.isNone(ses)) {
      return EMPTY_DETECTED_SES_HEALTH;
    }

    const tenantFields = yield* detectSesTenantHealth(
      ses.value,
      account,
      credentials
    );

    if (ses.value.accountHealth !== undefined) {
      const health = yield* ses.value
        .accountHealth({ account, credentials })
        .pipe(
          Effect.orElseSucceed(() => Option.none<SesAccountHealthSnapshot>())
        );

      if (Option.isSome(health)) {
        return {
          ...tenantFields,
          enforcementStatus: health.value.enforcementStatus,
          healthCheckedAt: now,
          productionAccessEnabled: health.value.productionAccessEnabled,
          sendingEnabled: health.value.sendingEnabled,
        } satisfies DetectedSesHealth;
      }

      return {
        ...EMPTY_DETECTED_SES_HEALTH,
        ...tenantFields,
      } satisfies DetectedSesHealth;
    }

    if (ses.value.productionAccessEnabled === undefined) {
      return {
        ...EMPTY_DETECTED_SES_HEALTH,
        ...tenantFields,
      } satisfies DetectedSesHealth;
    }

    const result = yield* ses.value
      .productionAccessEnabled({ account, credentials })
      .pipe(Effect.orElseSucceed(() => Option.none<boolean>()));

    return {
      ...EMPTY_DETECTED_SES_HEALTH,
      ...tenantFields,
      productionAccessEnabled: Option.getOrNull(result),
    } satisfies DetectedSesHealth;
  });

const explicitSesHealth = (
  ses: Extract<NewProviderConnection, { readonly provider: "ses" }>["ses"]
) =>
  ({
    enforcementStatus: ses.enforcementStatus ?? null,
    healthCheckedAt: ses.healthCheckedAt ?? null,
    productionAccessEnabled: ses.productionAccessEnabled ?? null,
    sendingEnabled: ses.sendingEnabled ?? null,
    tenantStatus: ses.tenantStatus ?? null,
    tenantStatusCause: ses.tenantStatusCause ?? null,
    tenantStatusOrigin: ses.tenantStatusOrigin ?? null,
    tenantStatusUpdatedAt: ses.tenantStatusUpdatedAt ?? null,
  }) satisfies DetectedSesHealth;

const resolveSesHealthForCreate = (
  connection: Extract<NewProviderConnection, { readonly provider: "ses" }>,
  setupSessions: typeof ProviderSetupSessions.Service,
  hostedAwsAccountId: Option.Option<string>,
  now: DateTime.Utc
) =>
  Effect.gen(function* resolveCreateSesHealth() {
    if (connection.ses.productionAccessEnabled !== undefined) {
      return explicitSesHealth(connection.ses);
    }

    if (
      connection.setupSessionId === undefined &&
      connection.ses.authMode === "access-key" &&
      connection.credentials !== undefined
    ) {
      return yield* detectSesAccountHealth(
        connection.ses,
        connection.credentials,
        now
      );
    }

    if (connection.setupSessionId === undefined) {
      return EMPTY_DETECTED_SES_HEALTH;
    }

    const peekedSession = yield* setupSessions
      .get(connection.setupSessionId)
      .pipe(
        Effect.map(Option.some),
        Effect.orElseSucceed(() => Option.none())
      );

    if (
      Option.isNone(peekedSession) ||
      !DateTime.isGreaterThanOrEqualTo(peekedSession.value.expiresAt, now) ||
      peekedSession.value.region !== connection.ses.region
    ) {
      return EMPTY_DETECTED_SES_HEALTH;
    }

    if (
      connection.ses.authMode === "iam-role" &&
      peekedSession.value.authMode === "iam-role" &&
      Option.isSome(peekedSession.value.externalId) &&
      connection.ses.roleArn !== null &&
      isAllowedCrossAccountRoleArn(connection.ses.roleArn, hostedAwsAccountId)
    ) {
      return yield* detectSesAccountHealth(
        connection.ses,
        {
          authMode: "iam-role",
          externalId: peekedSession.value.externalId.value,
        },
        now
      );
    }

    if (
      connection.ses.authMode === "access-key" &&
      connection.credentials !== undefined
    ) {
      return yield* detectSesAccountHealth(
        connection.ses,
        connection.credentials,
        now
      );
    }

    return EMPTY_DETECTED_SES_HEALTH;
  });

const prepareSendGridConnection = (
  organizationId: CurrentOrganization["Service"]["id"],
  connection: Extract<NewProviderConnection, { readonly provider: "sendgrid" }>
) =>
  Effect.gen(function* prepareSendGrid() {
    const reservedId = yield* newProviderConnectionId.pipe(
      Effect.provide(SecureRandom.layerWebCrypto)
    );

    let webhookConfigured = false;
    let webhookId: string | null = null;
    let webhookPublicKey: Redacted.Redacted<string> | undefined;

    if (connection.autoConfigureWebhook !== false) {
      const sendgrid = yield* SendGridProvider;

      const webhookUrl = yield* buildSendGridNotificationsUrl(
        organizationId,
        reservedId
      );

      const configured = yield* sendgrid
        .configureWebhooks({
          apiKey: connection.credentials.apiKey,
          existingWebhookId: null,
          webhookUrl,
        })
        .pipe(
          Effect.catchTag("SendFailed", () =>
            Effect.succeed({
              reason: null,
              webhookConfigured: false,
              webhookId: null,
              webhookPublicKey: null,
            })
          )
        );

      const {
        webhookConfigured: configuredOk,
        webhookId: configuredWebhookId,
        webhookPublicKey: configuredPublicKey,
      } = configured;

      if (configuredWebhookId !== null) {
        webhookId = configuredWebhookId;
      }

      if (configuredOk && configuredPublicKey !== null) {
        webhookConfigured = true;
        webhookPublicKey = configuredPublicKey;
      }
    }

    return {
      credentials:
        webhookPublicKey === undefined
          ? { apiKey: connection.credentials.apiKey }
          : { apiKey: connection.credentials.apiKey, webhookPublicKey },
      emailsPerMinute: connection.emailsPerMinute,
      from: connection.from,
      name: connection.name,
      provider: "sendgrid",
      reservedId,
      sendgrid: {
        webhookConfigured,
        webhookId,
      },
    } satisfies StoredNewProviderConnection;
  });

/** Connects an SMTP server, Amazon SES account, or native API provider to the Organization this request acts in. */
export const createProviderConnection = (connection: NewProviderConnection) =>
  Effect.gen(function* createOrganizationProviderConnection() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;
    const setupSessions = yield* ProviderSetupSessions;
    const setupConfig = yield* SesSetupConfig;
    const now = yield* DateTime.now;
    const organizationId = yield* currentOrganizationId;

    let preparedWebhookProvider: StoredNewProviderConnection | undefined;
    let preparedPostmark: StoredNewProviderConnection | undefined;

    if (connection.provider === "mailgun") {
      const reservedId = yield* newProviderConnectionId.pipe(
        Effect.provide(SecureRandom.layerWebCrypto)
      );

      let webhookConfigured = false;
      let httpSigningKey: Redacted.Redacted<string> | undefined;

      if (connection.autoConfigureWebhook !== false) {
        const mailgun = yield* MailgunProvider;

        const webhookUrl = yield* buildMailgunNotificationsUrl(
          organizationId,
          reservedId
        );

        const configured = yield* mailgun
          .configureWebhooks({
            apiKey: connection.credentials.apiKey,
            domain: connection.mailgun.domain,
            region: connection.mailgun.region,
            webhookUrl,
          })
          .pipe(
            Effect.catchTag("SendFailed", () => {
              const eventsConfigured: readonly string[] = [];

              return Effect.succeed({
                eventsConfigured,
                httpSigningKey: null,
                reason: null,
                webhookConfigured: false,
              });
            })
          );

        const {
          httpSigningKey: configuredSigningKey,
          webhookConfigured: configuredOk,
        } = configured;

        if (configuredOk && configuredSigningKey !== null) {
          webhookConfigured = true;
          httpSigningKey = configuredSigningKey;
        }
      }

      preparedWebhookProvider = {
        credentials:
          httpSigningKey === undefined
            ? { apiKey: connection.credentials.apiKey }
            : { apiKey: connection.credentials.apiKey, httpSigningKey },
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        mailgun: {
          domain: connection.mailgun.domain,
          region: connection.mailgun.region,
          webhookConfigured,
        },
        name: connection.name,
        provider: "mailgun",
        reservedId,
      };
    }

    let pendingPostmarkWebhookSetup:
      | {
          readonly messageStream: typeof PostmarkMessageStreamId.Type;
          readonly serverToken: Redacted.Redacted<string>;
          readonly webhookSecret: Redacted.Redacted<string>;
        }
      | undefined;

    if (connection.provider === "postmark") {
      const reservedId = yield* newProviderConnectionId.pipe(
        Effect.provide(SecureRandom.layerWebCrypto)
      );

      let stagedWebhookSecret: Redacted.Redacted<string> | undefined;

      if (connection.autoConfigureWebhook !== false) {
        stagedWebhookSecret = yield* generatePostmarkWebhookSecret;
        pendingPostmarkWebhookSetup = {
          messageStream: connection.postmark.messageStream,
          serverToken: connection.credentials.serverToken,
          webhookSecret: stagedWebhookSecret,
        };
      }

      // WARNING: Postmark probes the webhook URL synchronously during POST /webhooks, so the row and sealed secret must commit before configureWebhooks runs.
      preparedPostmark = {
        credentials:
          stagedWebhookSecret === undefined
            ? { serverToken: connection.credentials.serverToken }
            : {
                serverToken: connection.credentials.serverToken,
                webhookSecret: stagedWebhookSecret,
              },
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        name: connection.name,
        postmark: {
          messageStream: connection.postmark.messageStream,
          streamType: connection.postmark.streamType,
          webhookConfigured: false,
        },
        provider: "postmark",
        reservedId,
      };
    }

    if (connection.provider === "sendgrid") {
      preparedWebhookProvider = yield* prepareSendGridConnection(
        organizationId,
        connection
      );
    }

    if (connection.provider === "lettermint") {
      const hasSecret = connection.webhookSecret !== undefined;

      preparedWebhookProvider = {
        credentials:
          connection.webhookSecret === undefined
            ? { apiToken: connection.credentials.apiToken }
            : {
                apiToken: connection.credentials.apiToken,
                webhookSecret: connection.webhookSecret,
              },
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        lettermint: {
          broadcastRoute: connection.lettermint.broadcastRoute,
          sandboxRoute: connection.lettermint.sandboxRoute,
          transactionalRoute: connection.lettermint.transactionalRoute,
          webhookConfigured: hasSecret,
        },
        name: connection.name,
        provider: "lettermint",
      };
    }

    // WARNING: probe SES account health before the transaction so no database lock is held across an outbound AWS HTTP request.
    const detectedSesHealth =
      connection.provider === "ses"
        ? yield* resolveSesHealthForCreate(
            connection,
            setupSessions,
            setupConfig.hostedAwsAccountId,
            now
          )
        : EMPTY_DETECTED_SES_HEALTH;

    const { created, detail } = yield* withSecurityEventTransaction(
      Effect.gen(function* createAndRecord() {
        let toSave: StoredNewProviderConnection;

        if (preparedWebhookProvider !== undefined) {
          toSave = preparedWebhookProvider;
        } else if (preparedPostmark !== undefined) {
          toSave = preparedPostmark;
        } else if (connection.provider === "ses") {
          const { authMode } = connection.ses;

          if (connection.setupSessionId === undefined) {
            if (
              authMode === "iam-role" ||
              connection.credentials === undefined
            ) {
              return yield* new CredentialsRequiredError();
            }

            toSave = {
              credentials: connection.credentials,
              emailsPerMinute: connection.emailsPerMinute,
              from: connection.from,
              name: connection.name,
              provider: "ses",
              ses: {
                ...connection.ses,
                enforcementStatus: detectedSesHealth.enforcementStatus,
                healthCheckedAt: detectedSesHealth.healthCheckedAt,
                productionAccessEnabled:
                  detectedSesHealth.productionAccessEnabled,
                sendingEnabled: detectedSesHealth.sendingEnabled,
                snsConfirmedAt: null,
                tenantStatus: detectedSesHealth.tenantStatus,
                tenantStatusCause: detectedSesHealth.tenantStatusCause,
                tenantStatusOrigin: detectedSesHealth.tenantStatusOrigin,
                tenantStatusUpdatedAt: detectedSesHealth.tenantStatusUpdatedAt,
              },
            };
          } else {
            if (
              authMode === "iam-role" &&
              (connection.ses.roleArn === null ||
                !isAllowedCrossAccountRoleArn(
                  connection.ses.roleArn,
                  setupConfig.hostedAwsAccountId
                ))
            ) {
              return yield* new CredentialsRequiredError();
            }

            const session = yield* setupSessions.consume(
              connection.setupSessionId,
              now
            );

            if (session.region !== connection.ses.region) {
              return yield* new CredentialsRequiredError();
            }

            if (authMode === "iam-role") {
              if (
                session.authMode !== "iam-role" ||
                Option.isNone(session.externalId)
              ) {
                return yield* new CredentialsRequiredError();
              }

              toSave = {
                credentials: {
                  authMode: "iam-role",
                  externalId: session.externalId.value,
                },
                emailsPerMinute: connection.emailsPerMinute,
                from: connection.from,
                name: connection.name,
                provider: "ses",
                reservedId: session.providerConnectionId,
                ses: {
                  ...connection.ses,
                  authMode: "iam-role",
                  configurationSetName:
                    connection.ses.configurationSetName ??
                    session.configurationSetName,
                  enforcementStatus: detectedSesHealth.enforcementStatus,
                  healthCheckedAt: detectedSesHealth.healthCheckedAt,
                  productionAccessEnabled:
                    detectedSesHealth.productionAccessEnabled,
                  sendingEnabled: detectedSesHealth.sendingEnabled,
                  snsConfirmedAt: session.snsConfirmedAt,
                  tenantStatus: detectedSesHealth.tenantStatus,
                  tenantStatusCause: detectedSesHealth.tenantStatusCause,
                  tenantStatusOrigin: detectedSesHealth.tenantStatusOrigin,
                  tenantStatusUpdatedAt:
                    detectedSesHealth.tenantStatusUpdatedAt,
                },
              };
            } else {
              if (connection.credentials === undefined) {
                return yield* new CredentialsRequiredError();
              }

              toSave = {
                credentials: connection.credentials,
                emailsPerMinute: connection.emailsPerMinute,
                from: connection.from,
                name: connection.name,
                provider: "ses",
                reservedId: session.providerConnectionId,
                ses: {
                  ...connection.ses,
                  authMode: "access-key",
                  configurationSetName:
                    connection.ses.configurationSetName ??
                    session.configurationSetName,
                  enforcementStatus: detectedSesHealth.enforcementStatus,
                  healthCheckedAt: detectedSesHealth.healthCheckedAt,
                  productionAccessEnabled:
                    detectedSesHealth.productionAccessEnabled,
                  sendingEnabled: detectedSesHealth.sendingEnabled,
                  snsConfirmedAt: session.snsConfirmedAt,
                  tenantStatus: detectedSesHealth.tenantStatus,
                  tenantStatusCause: detectedSesHealth.tenantStatusCause,
                  tenantStatusOrigin: detectedSesHealth.tenantStatusOrigin,
                  tenantStatusUpdatedAt:
                    detectedSesHealth.tenantStatusUpdatedAt,
                },
              };
            }
          }
        } else if (connection.provider === "smtp") {
          toSave = connection;
        } else {
          return yield* Effect.die(new Error("Unprepared Provider Connection"));
        }

        const saved = yield* connections.create(
          connection.suppressionSync === undefined
            ? toSave
            : { ...toSave, suppressionSync: connection.suppressionSync }
        );

        const summary = `Added provider connection "${saved.name}" (${saved.provider}).`;
        yield* recordSecurityEvent("provider_connection_created", summary);

        return { created: saved, detail: summary };
      })
    );

    let finalCreated = created;

    if (
      pendingPostmarkWebhookSetup !== undefined &&
      created.provider === "postmark"
    ) {
      const postmark = yield* PostmarkProvider;

      const webhookUrl = yield* buildPostmarkNotificationsUrl(
        organizationId,
        created.id
      );

      const configured = yield* postmark
        .configureWebhooks({
          messageStream: pendingPostmarkWebhookSetup.messageStream,
          serverToken: pendingPostmarkWebhookSetup.serverToken,
          webhookSecret: pendingPostmarkWebhookSetup.webhookSecret,
          webhookUrl,
        })
        .pipe(
          Effect.catchTag("SendFailed", () => {
            const eventsConfigured: readonly string[] = [];

            return Effect.succeed({
              eventsConfigured,
              reason: null,
              webhookConfigured: false,
            });
          })
        );

      finalCreated = yield* connections
        .updatePostmarkWebhookConfig(created.id, {
          webhookConfigured: configured.webhookConfigured,
          webhookSecret: configured.webhookConfigured
            ? pendingPostmarkWebhookSetup.webhookSecret
            : undefined,
        })
        .pipe(
          Effect.catchTags({
            CredentialsUnreadable: () => Effect.succeed(created),
            ProviderConnectionNotFound: () => Effect.succeed(created),
          })
        );
    }

    yield* notifyOrganizationOwners({
      action: "Provider connection added",
      detail,
    });

    yield* whenTelemetryEnabled(
      Effect.gen(function* recordProviderCreated() {
        const allConnections = yield* connections.all;

        yield* captureTelemetry({
          event: "provider_connection_created",
          organizationId,
          properties: {
            has_rate_limit: finalCreated.emailsPerMinute !== null,
            is_first_connection: allConnections.length <= 1,
            provider: finalCreated.provider,
            ses_auth_mode:
              finalCreated.provider === "ses"
                ? finalCreated.ses.authMode
                : "none",
            setup_mode:
              connection.provider === "ses" &&
              connection.setupSessionId !== undefined
                ? "guided_cfn"
                : "manual",
            smtp_security:
              finalCreated.provider === "smtp"
                ? finalCreated.smtp.security
                : "n/a",
          },
        });
      })
    );

    return finalCreated;
  });

/** Every Provider Connection in the Organization, oldest first. */
export const listProviderConnections = Effect.gen(
  function* listOrganizationProviderConnections() {
    const connections = yield* ProviderConnections;

    return yield* connections.all;
  }
);

/**
 * Changes a Provider Connection's settings. Saved credentials are only ever
 * sent where they were entered for: keeping them while changing the
 * Provider, an SMTP server's host, port or encryption, or an SES account's
 * Region fails with `CredentialsRequired`, so a member can't point someone
 * else's password at a server they control, or send it unencrypted.
 */
export const updateProviderConnection = (
  id: ProviderConnectionId,
  changes: ProviderConnectionChanges
) =>
  Effect.gen(function* updateOrganizationProviderConnection() {
    yield* checkRecentSignIn;

    if (
      changes.provider === "ses" &&
      changes.ses.authMode === "iam-role" &&
      changes.credentials !== "keep"
    ) {
      return yield* new CredentialsRequiredError();
    }

    const connections = yield* ProviderConnections;

    let resolvedChanges = changes;

    if (
      changes.provider === "ses" &&
      changes.credentials !== "keep" &&
      changes.ses.authMode === "access-key" &&
      changes.ses.productionAccessEnabled === undefined
    ) {
      const now = yield* DateTime.now;

      const health = yield* detectSesAccountHealth(
        changes.ses,
        changes.credentials,
        now
      );

      resolvedChanges = {
        ...changes,
        ses: {
          ...changes.ses,
          enforcementStatus: health.enforcementStatus,
          healthCheckedAt: health.healthCheckedAt,
          productionAccessEnabled: health.productionAccessEnabled,
          sendingEnabled: health.sendingEnabled,
          tenantStatus: health.tenantStatus,
          tenantStatusCause: health.tenantStatusCause,
          tenantStatusOrigin: health.tenantStatusOrigin,
          tenantStatusUpdatedAt: health.tenantStatusUpdatedAt,
        },
      };
    }

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* updateAndRecord() {
        const saved = yield* connections.update(id, resolvedChanges);
        const summary = `Updated provider connection "${saved.name}" (${saved.provider}).`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

/** Makes a Provider Connection the one the Organization's new Campaigns start with. */
export const makeCampaignDefault = (id: ProviderConnectionId) =>
  Effect.gen(function* makeOrganizationCampaignDefault() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    const { changed, detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* setDefaultAndRecord() {
        const { changed: defaultChanged, connection: saved } =
          yield* connections.makeCampaignDefault(id);

        if (!defaultChanged) {
          return { changed: false as const, detail: "", updated: saved };
        }

        const summary = `Set "${saved.name}" as the default provider connection for campaigns.`;
        yield* recordSecurityEvent(
          "provider_connection_default_changed",
          summary
        );

        return { changed: true as const, detail: summary, updated: saved };
      })
    );

    if (changed) {
      yield* notifyOrganizationOwners({
        action: "Default provider connection changed",
        detail,
      });
    }

    return updated;
  });

/** Makes a Provider Connection the Organization's default for Transactional Messages. */
export const makeTransactionalDefault = (id: ProviderConnectionId) =>
  Effect.gen(function* makeOrganizationTransactionalDefault() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    const { changed, detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* setTransactionalDefaultAndRecord() {
        const { changed: defaultChanged, connection: saved } =
          yield* connections.makeTransactionalDefault(id);

        if (!defaultChanged) {
          return { changed: false as const, detail: "", updated: saved };
        }

        const summary = `Set "${saved.name}" as the default provider connection for transactional messages.`;
        yield* recordSecurityEvent(
          "provider_connection_default_changed",
          summary
        );

        return { changed: true as const, detail: summary, updated: saved };
      })
    );

    if (changed) {
      yield* notifyOrganizationOwners({
        action: "Default provider connection changed",
        detail,
      });
    }

    return updated;
  });

/** Removes a Provider Connection and its saved credentials. */
export const deleteProviderConnection = (id: ProviderConnectionId) =>
  Effect.gen(function* deleteOrganizationProviderConnection() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;
    const organizationId = yield* currentOrganizationId;

    const { detail, provider } = yield* withSecurityEventTransaction(
      Effect.gen(function* removeAndRecord() {
        const removed = yield* connections.remove(id);
        const summary = `Removed provider connection "${removed.name}" (${removed.provider}).`;
        yield* recordSecurityEvent("provider_connection_deleted", summary);

        return { detail: summary, provider: removed.provider };
      })
    );

    yield* captureTelemetry({
      event: "provider_connection_deleted",
      organizationId,
      properties: { provider },
    });

    yield* notifyOrganizationOwners({
      action: "Provider connection removed",
      detail,
    });
  });

const sendsThrough = (opened: ProviderConnectionWithCredentials) => {
  if (opened.provider === "ses") {
    return `Amazon SES, ${opened.connection.ses.region}`;
  }

  if (opened.provider === "mailgun") {
    return `Mailgun ${opened.connection.mailgun.region.toUpperCase()}, ${opened.connection.mailgun.domain}`;
  }

  if (opened.provider === "postmark") {
    return `Postmark, ${opened.connection.postmark.messageStream} (${opened.connection.postmark.streamType})`;
  }

  if (opened.provider === "sendgrid") {
    return "SendGrid (api.sendgrid.com)";
  }

  if (opened.provider === "lettermint") {
    const routes = [opened.connection.lettermint.transactionalRoute];

    if (opened.connection.lettermint.broadcastRoute !== null) {
      routes.push(opened.connection.lettermint.broadcastRoute);
    }

    return `Lettermint EU (${routes.join(", ")})`;
  }

  return `${opened.connection.smtp.host}:${opened.connection.smtp.port}`;
};

/**
 * Sends a short multipart (HTML and plain-text) email to `to` through a
 * Provider Connection, from its default sender, to show that the connection
 * works. Each person may send `TEST_EMAIL_LIMIT` of them, in any Organization,
 * since each one opens a connection to a server they chose and emails any
 * address.
 */
export const sendTestEmail = (id: ProviderConnectionId, to: string) =>
  Effect.gen(function* sendProviderTestEmail() {
    yield* requireOrganizationNotSuspended;
    const user = yield* CurrentUser;

    yield* consumeRateLimit(`test-email:user:${user.id}`, TEST_EMAIL_RULE);

    const connections = yield* ProviderConnections;

    const opened = yield* connections.withCredentials(id).pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.fail(
          new SendFailed({
            detail:
              "The provider connection's credentials couldn't be read. Re-enter them and try again.",
            reason: "failed",
          })
        )
      )
    );

    const { connection } = opened;
    const organizationId = yield* currentOrganizationId;

    const appOrigin = yield* Effect.serviceOption(PublicUrl).pipe(
      Effect.map((publicUrl) =>
        Option.isSome(publicUrl) ? publicUrl.value.origin : null
      )
    );

    const rendered = providerTestEmailContent({
      appOrigin,
      connectionName: connection.name,
      providerDetail: sendsThrough(opened),
    });

    const sent = yield* sendThrough(opened, {
      from: connection.from,
      html: rendered.html,
      subject: rendered.subject,
      text: rendered.text,
      to,
    }).pipe(
      Effect.tapError((error) =>
        captureTelemetry({
          event: "provider_test_email_sent",
          organizationId,
          properties: {
            error_category: providerTestErrorCategoryOf(error),
            provider: connection.provider,
            succeeded: false,
          },
        })
      ),
      Effect.catchTags({
        SendBounced: ({ failed }) => Effect.fail(failed),
        SendDeferred: ({ failed }) => Effect.fail(failed),
      })
    );

    yield* captureTelemetry({
      event: "provider_test_email_sent",
      organizationId,
      properties: {
        error_category: "none",
        provider: connection.provider,
        succeeded: true,
      },
    });

    return new TestEmailSent({ messageId: sent.messageId });
  });

/**
 * Inspects candidate Provider Connection credentials before saving: validates
 * credentials, reads SES quota/sandbox/identities, or runs an SMTP handshake
 * through `OutboundGuard`. Never persists credentials.
 */
export const inspectProviderConnection = (input: ProviderInspectionInput) =>
  Effect.gen(function* inspectConnection() {
    const user = yield* CurrentUser;
    const organizationId = yield* currentOrganizationId;

    yield* consumeRateLimit(
      `provider-inspect:user:${user.id}`,
      PROVIDER_INSPECT_RULE
    );

    const runInspection = Effect.gen(function* performInspection() {
      if (input.provider === "ses") {
        const ses = yield* SesProvider;
        const { authMode } = input.ses;

        if (authMode === "iam-role") {
          if (
            input.setupSessionId === undefined ||
            input.ses.roleArn === null
          ) {
            return yield* new SendFailed({
              detail:
                "Start guided AWS setup and enter the IAM role ARN first.",
              reason: "auth",
            });
          }

          const setupConfig = yield* SesSetupConfig;

          if (Option.isNone(setupConfig.hostedAwsAccountId)) {
            return yield* new SendFailed({
              detail:
                "IAM role authentication is not configured on this Mailquilt deployment.",
              reason: "auth",
            });
          }

          if (
            !isAllowedCrossAccountRoleArn(
              input.ses.roleArn,
              setupConfig.hostedAwsAccountId
            )
          ) {
            return yield* new SendFailed({
              detail:
                "The IAM role ARN must belong to your own AWS account, not Mailquilt's hosted AWS account.",
              reason: "auth",
            });
          }

          const setupSessions = yield* ProviderSetupSessions;
          const now = yield* DateTime.now;
          const session = yield* setupSessions.get(input.setupSessionId);

          if (DateTime.isLessThan(session.expiresAt, now)) {
            return yield* new SesSetupSessionExpired();
          }

          if (
            session.region !== input.ses.region ||
            Option.isNone(session.externalId)
          ) {
            return yield* new SendFailed({
              detail:
                "This AWS setup session does not match the chosen Region or IAM role mode.",
              reason: "auth",
            });
          }

          return yield* ses.inspect({
            account: input.ses,
            credentials: {
              authMode: "iam-role",
              externalId: session.externalId.value,
            },
          });
        }

        if (input.credentials === undefined) {
          return yield* new SendFailed({
            detail: "Enter the AWS access key ID and secret access key.",
            reason: "auth",
          });
        }

        return yield* ses.inspect({
          account: input.ses,
          credentials: input.credentials,
        });
      }

      if (input.provider === "mailgun") {
        const mailgun = yield* MailgunProvider;

        return yield* mailgun.inspect({
          apiKey: input.credentials.apiKey,
          domain: input.mailgun.domain,
          region: input.mailgun.region,
        });
      }

      if (input.provider === "postmark") {
        const postmark = yield* PostmarkProvider;

        return yield* postmark.inspect({
          serverToken: input.credentials.serverToken,
        });
      }

      if (input.provider === "sendgrid") {
        const sendgrid = yield* SendGridProvider;

        return yield* sendgrid.inspect({
          apiKey: input.credentials.apiKey,
        });
      }

      if (input.provider === "lettermint") {
        const lettermint = yield* LettermintProvider;

        return yield* lettermint.inspect({
          apiToken: input.credentials.apiToken,
        });
      }

      const smtp = yield* SmtpProvider;

      yield* smtp.verify({
        credentials: input.credentials,
        server: input.smtp,
      });

      return { ok: true as const, provider: "smtp" as const };
    });

    const result = yield* runInspection.pipe(
      Effect.tapError((error) =>
        captureTelemetry({
          event: "provider_inspected",
          organizationId,
          properties: {
            error_category:
              error._tag === "SendFailed"
                ? providerErrorCategoryOf(error.reason)
                : "other",
            provider: input.provider,
            succeeded: false,
          },
        })
      )
    );

    yield* captureTelemetry({
      event: "provider_inspected",
      organizationId,
      properties: {
        error_category: "none",
        provider: input.provider,
        succeeded: true,
      },
    });

    return result;
  });

/**
 * Creates a new Easy DKIM domain identity in Amazon SES using an existing SES
 * Provider Connection's stored credentials, returning the generated DKIM
 * selectors and optional custom MAIL FROM return path.
 */
export const createSesDomainIdentity = (
  id: ProviderConnectionId,
  domain: string,
  mailFromSubdomain?: string
) =>
  Effect.gen(function* createDomainIdentityInSes() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `ses-identity-create:user:${user.id}`,
      SES_IDENTITY_CREATE_RULE
    );

    const connections = yield* ProviderConnections;

    const opened = yield* connections.withCredentials(id).pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.fail(
          new SendFailed({
            detail:
              "The provider connection's credentials couldn't be read. Re-enter them and try again.",
            reason: "failed",
          })
        )
      )
    );

    if (opened.provider !== "ses") {
      return yield* new ProviderConnectionNotFoundError();
    }

    const ses = yield* SesProvider;

    return yield* ses.createDomainIdentity(
      { account: opened.connection.ses, credentials: opened.credentials },
      domain,
      mailFromSubdomain
    );
  });

/**
 * Configures (or repairs) Mailgun bounce and complaint webhooks for an
 * existing Mailgun Provider Connection using its stored API key, sealing the
 * fetched HTTP webhook signing key in Postgres when successful.
 */
export const configureMailgunWebhooks = (id: ProviderConnectionId) =>
  Effect.gen(function* setupMailgunWebhooks() {
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;
    const organizationId = yield* currentOrganizationId;

    yield* consumeRateLimit(
      `mailgun-webhook-setup:user:${user.id}`,
      MAILGUN_WEBHOOK_SETUP_RULE
    );

    const connections = yield* ProviderConnections;

    const opened = yield* connections.withCredentials(id).pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.fail(
          new SendFailed({
            detail:
              "The provider connection's credentials couldn't be read. Re-enter them and try again.",
            reason: "failed",
          })
        )
      )
    );

    if (opened.provider !== "mailgun") {
      return yield* new ProviderConnectionNotFoundError();
    }

    const webhookUrl = yield* buildMailgunNotificationsUrl(organizationId, id);
    const mailgun = yield* MailgunProvider;

    const configured = yield* mailgun.configureWebhooks({
      apiKey: opened.credentials.apiKey,
      domain: opened.connection.mailgun.domain,
      region: opened.connection.mailgun.region,
      webhookUrl,
    });

    if (configured.webhookConfigured && configured.httpSigningKey !== null) {
      const signingKey = configured.httpSigningKey;

      const { detail } = yield* withSecurityEventTransaction(
        Effect.gen(function* saveConfiguredWebhook() {
          const saved = yield* connections
            .updateMailgunWebhookConfig(id, {
              httpSigningKey: signingKey,
              webhookConfigured: true,
            })
            .pipe(
              Effect.catchTag("CredentialsUnreadable", () =>
                Effect.fail(
                  new SendFailed({
                    detail:
                      "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                    reason: "failed",
                  })
                )
              )
            );

          const summary = `Configured bounce and complaint webhooks for "${saved.name}" (mailgun).`;
          yield* recordSecurityEvent("provider_connection_updated", summary);

          return { detail: summary };
        })
      );

      yield* notifyOrganizationOwners({
        action: "Provider connection updated",
        detail,
      });
    }

    return {
      eventsConfigured: [...configured.eventsConfigured],
      reason: configured.reason,
      webhookConfigured: configured.webhookConfigured,
    } satisfies typeof MailgunWebhookSetupResult.Type;
  });

/**
 * Manually saves a Mailgun HTTP webhook signing key for an existing Mailgun
 * Provider Connection (used with narrow send-only Domain Sending Keys) and
 * marks its bounce and complaint webhook as configured.
 */
export const saveMailgunWebhookSigningKey = (
  id: ProviderConnectionId,
  httpSigningKey: Redacted.Redacted<string>
) =>
  Effect.gen(function* saveSigningKey() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* saveKeyAndRecord() {
        const saved = yield* connections
          .updateMailgunWebhookConfig(id, {
            httpSigningKey,
            webhookConfigured: true,
          })
          .pipe(
            Effect.catchTag("CredentialsUnreadable", () =>
              Effect.fail(
                new SendFailed({
                  detail:
                    "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                  reason: "failed",
                })
              )
            )
          );

        const summary = `Saved Mailgun webhook signing key for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

const DEFAULT_POSTMARK_BROADCAST_STREAM_ID = "broadcast";

const DEFAULT_POSTMARK_BROADCAST_STREAM_NAME = "Broadcasts";

/**
 * Creates a new Postmark Broadcast Message Stream using a Server API token
 * (used during 1-click onboarding when a Postmark server only has its default
 * Transactional stream). Never persists the token.
 */
export const createPostmarkBroadcastStream = (input: {
  readonly id?: typeof PostmarkMessageStreamId.Type | undefined;
  readonly name?: string | undefined;
  readonly serverToken: Redacted.Redacted<string>;
}) =>
  Effect.gen(function* createBroadcastStream() {
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `postmark-stream-create:user:${user.id}`,
      POSTMARK_STREAM_CREATE_RULE
    );

    const postmark = yield* PostmarkProvider;

    return yield* postmark.createBroadcastStream({
      id: input.id ?? DEFAULT_POSTMARK_BROADCAST_STREAM_ID,
      name: input.name ?? DEFAULT_POSTMARK_BROADCAST_STREAM_NAME,
      serverToken: input.serverToken,
    });
  });

/**
 * Configures (or repairs) Postmark bounce and spam complaint webhooks for an
 * existing Postmark Provider Connection using its stored Server API token,
 * sealing the generated webhook secret in Postgres when successful.
 */
export const configurePostmarkWebhooks = (id: ProviderConnectionId) =>
  Effect.gen(function* setupPostmarkWebhooks() {
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;
    const organizationId = yield* currentOrganizationId;

    yield* consumeRateLimit(
      `postmark-webhook-setup:user:${user.id}`,
      POSTMARK_WEBHOOK_SETUP_RULE
    );

    const connections = yield* ProviderConnections;

    const opened = yield* connections.withCredentials(id).pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.fail(
          new SendFailed({
            detail:
              "The provider connection's credentials couldn't be read. Re-enter them and try again.",
            reason: "failed",
          })
        )
      )
    );

    if (opened.provider !== "postmark") {
      return yield* new ProviderConnectionNotFoundError();
    }

    const webhookUrl = yield* buildPostmarkNotificationsUrl(organizationId, id);
    const postmark = yield* PostmarkProvider;
    const existingSecret = opened.credentials.webhookSecret;
    const stagedNewSecret = existingSecret === undefined;

    const webhookSecret =
      existingSecret ?? (yield* generatePostmarkWebhookSecret);

    const clearStagedSecret = Effect.gen(function* clearIfStillStaged() {
      const current = yield* connections.withCredentials(id);

      if (
        current.provider !== "postmark" ||
        current.connection.postmark.webhookConfigured ||
        current.credentials.webhookSecret === undefined ||
        Redacted.value(current.credentials.webhookSecret) !==
          Redacted.value(webhookSecret)
      ) {
        return;
      }

      yield* connections.updatePostmarkWebhookConfig(id, {
        webhookConfigured: false,
        webhookSecret: undefined,
      });
    }).pipe(Effect.ignore);

    // WARNING: Postmark probes the webhook URL synchronously during POST/PUT /webhooks, so any newly generated secret must be persisted before calling Postmark.
    if (stagedNewSecret) {
      yield* connections
        .updatePostmarkWebhookConfig(id, {
          webhookConfigured: false,
          webhookSecret,
        })
        .pipe(
          Effect.catchTag("CredentialsUnreadable", () =>
            Effect.fail(
              new SendFailed({
                detail:
                  "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                reason: "failed",
              })
            )
          )
        );
    }

    const configured = yield* postmark
      .configureWebhooks({
        messageStream: opened.connection.postmark.messageStream,
        serverToken: opened.credentials.serverToken,
        webhookSecret,
        webhookUrl,
      })
      .pipe(
        Effect.onExit((exit) =>
          Exit.isFailure(exit) && stagedNewSecret
            ? clearStagedSecret
            : Effect.void
        )
      );

    if (configured.webhookConfigured) {
      const { detail } = yield* withSecurityEventTransaction(
        Effect.gen(function* saveConfiguredWebhook() {
          const saved = yield* connections
            .updatePostmarkWebhookConfig(id, {
              webhookConfigured: true,
              webhookSecret,
            })
            .pipe(
              Effect.catchTag("CredentialsUnreadable", () =>
                Effect.fail(
                  new SendFailed({
                    detail:
                      "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                    reason: "failed",
                  })
                )
              )
            );

          const summary = `Configured bounce and complaint webhooks for "${saved.name}" (postmark).`;
          yield* recordSecurityEvent("provider_connection_updated", summary);

          return { detail: summary };
        })
      );

      yield* notifyOrganizationOwners({
        action: "Provider connection updated",
        detail,
      });
    } else if (stagedNewSecret) {
      yield* clearStagedSecret;
    }

    return {
      eventsConfigured: [...configured.eventsConfigured],
      reason: configured.reason,
      webhookConfigured: configured.webhookConfigured,
    } satisfies typeof PostmarkWebhookSetupResult.Type;
  });

/**
 * Manually saves a Postmark webhook secret header value for an existing
 * Postmark Provider Connection and marks its bounce and spam complaint webhook
 * as configured.
 */
export const savePostmarkWebhookSecret = (
  id: ProviderConnectionId,
  webhookSecret: Redacted.Redacted<string>
) =>
  Effect.gen(function* saveSecret() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* saveSecretAndRecord() {
        const saved = yield* connections
          .updatePostmarkWebhookConfig(id, {
            webhookConfigured: true,
            webhookSecret,
          })
          .pipe(
            Effect.catchTag("CredentialsUnreadable", () =>
              Effect.fail(
                new SendFailed({
                  detail:
                    "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                  reason: "failed",
                })
              )
            )
          );

        const summary = `Saved Postmark webhook secret for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

/**
 * Configures (or repairs) a dedicated ECDSA-signed SendGrid Event Webhook for
 * an existing SendGrid Provider Connection using its stored API key, sealing
 * the fetched ECDSA public key in Postgres when successful.
 */
export const configureSendGridWebhooks = (id: ProviderConnectionId) =>
  Effect.gen(function* setupSendGridWebhooks() {
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;
    const organizationId = yield* currentOrganizationId;

    yield* consumeRateLimit(
      `sendgrid-webhook-setup:user:${user.id}`,
      SENDGRID_WEBHOOK_SETUP_RULE
    );

    const connections = yield* ProviderConnections;

    const opened = yield* connections.withCredentials(id).pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.fail(
          new SendFailed({
            detail:
              "The provider connection's credentials couldn't be read. Re-enter them and try again.",
            reason: "failed",
          })
        )
      )
    );

    if (opened.provider !== "sendgrid") {
      return yield* new ProviderConnectionNotFoundError();
    }

    const webhookUrl = yield* buildSendGridNotificationsUrl(organizationId, id);
    const sendgrid = yield* SendGridProvider;

    const configured = yield* sendgrid.configureWebhooks({
      apiKey: opened.credentials.apiKey,
      existingWebhookId: opened.connection.sendgrid.webhookId,
      webhookUrl,
    });

    if (configured.webhookConfigured && configured.webhookPublicKey !== null) {
      const publicKey = configured.webhookPublicKey;

      const { detail } = yield* withSecurityEventTransaction(
        Effect.gen(function* saveConfiguredWebhook() {
          const saved = yield* connections
            .updateSendGridWebhookConfig(id, {
              webhookConfigured: true,
              webhookId: configured.webhookId,
              webhookPublicKey: publicKey,
            })
            .pipe(
              Effect.catchTag("CredentialsUnreadable", () =>
                Effect.fail(
                  new SendFailed({
                    detail:
                      "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                    reason: "failed",
                  })
                )
              )
            );

          const summary = `Configured bounce and complaint webhooks for "${saved.name}" (sendgrid).`;
          yield* recordSecurityEvent("provider_connection_updated", summary);

          return { detail: summary };
        })
      );

      yield* notifyOrganizationOwners({
        action: "Provider connection updated",
        detail,
      });
    }

    return {
      reason: configured.reason,
      webhookConfigured: configured.webhookConfigured,
      webhookId: configured.webhookId,
    } satisfies typeof SendGridWebhookSetupResult.Type;
  });

/**
 * Manually saves a SendGrid Event Webhook ECDSA verification key for an
 * existing SendGrid Provider Connection (used with narrow send-only API keys
 * or single-webhook SendGrid tiers) and marks its Event Webhook as configured.
 */
export const saveSendGridWebhookPublicKey = (
  id: ProviderConnectionId,
  webhookPublicKey: Redacted.Redacted<string>
) =>
  Effect.gen(function* savePublicKey() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* saveKeyAndRecord() {
        const saved = yield* connections
          .updateSendGridWebhookConfig(id, {
            webhookConfigured: true,
            webhookPublicKey,
          })
          .pipe(
            Effect.catchTag("CredentialsUnreadable", () =>
              Effect.fail(
                new SendFailed({
                  detail:
                    "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                  reason: "failed",
                })
              )
            )
          );

        const summary = `Saved SendGrid Event Webhook verification key for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

/**
 * Saves (or rotates) a Lettermint Provider Connection's HMAC-SHA256 webhook
 * signing secret and marks its bounce and spam complaint webhook as
 * configured.
 */
export const saveLettermintWebhookSecret = (
  id: ProviderConnectionId,
  webhookSecret: Redacted.Redacted<string>
) =>
  Effect.gen(function* saveLettermintSecret() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    if (connections.updateLettermintWebhookConfig === undefined) {
      return yield* Effect.die(
        new Error(
          "ProviderConnections.updateLettermintWebhookConfig is not implemented"
        )
      );
    }

    const updateConfig = connections.updateLettermintWebhookConfig;

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* saveSecretAndRecord() {
        const saved = yield* updateConfig(id, {
          webhookConfigured: true,
          webhookSecret,
        }).pipe(
          Effect.catchTag("CredentialsUnreadable", () =>
            Effect.fail(
              new SendFailed({
                detail:
                  "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                reason: "failed",
              })
            )
          )
        );

        const summary = `Saved Lettermint webhook signing secret for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

/**
 * Removes a Lettermint Provider Connection's sealed webhook signing secret and
 * marks its bounce and spam complaint webhook as unconfigured.
 */
export const removeLettermintWebhookSecret = (id: ProviderConnectionId) =>
  Effect.gen(function* removeLettermintSecret() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    if (connections.updateLettermintWebhookConfig === undefined) {
      return yield* Effect.die(
        new Error(
          "ProviderConnections.updateLettermintWebhookConfig is not implemented"
        )
      );
    }

    const updateConfig = connections.updateLettermintWebhookConfig;

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* removeSecretAndRecord() {
        const saved = yield* updateConfig(id, {
          webhookConfigured: false,
          webhookSecret: undefined,
        }).pipe(
          Effect.catchTag("CredentialsUnreadable", () =>
            Effect.fail(
              new SendFailed({
                detail:
                  "The provider connection's credentials couldn't be read. Re-enter them and try again.",
                reason: "failed",
              })
            )
          )
        );

        const summary = `Removed Lettermint webhook signing secret for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

/**
 * Saves (or rotates) an SMTP Provider Connection's signed feedback webhook
 * signing secret and marks its feedback webhook as configured.
 */
export const saveSmtpWebhookSigningSecret = (
  id: ProviderConnectionId,
  signingSecret: Redacted.Redacted<string>
) =>
  Effect.gen(function* saveSmtpSecret() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* saveSecretAndRecord() {
        const saved = yield* connections.saveSmtpWebhookSecret(
          id,
          signingSecret
        );

        const summary = `Saved SMTP feedback webhook signing secret for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

/**
 * Removes an SMTP Provider Connection's signed feedback webhook signing secret
 * and marks its feedback webhook as unconfigured.
 */
export const removeSmtpWebhookSigningSecret = (id: ProviderConnectionId) =>
  Effect.gen(function* removeSmtpSecret() {
    yield* checkRecentSignIn;
    const connections = yield* ProviderConnections;

    const { detail, updated } = yield* withSecurityEventTransaction(
      Effect.gen(function* removeSecretAndRecord() {
        const saved = yield* connections.removeSmtpWebhookSecret(id);

        const summary = `Removed SMTP feedback webhook signing secret for "${saved.name}".`;
        yield* recordSecurityEvent("provider_connection_updated", summary);

        return { detail: summary, updated: saved };
      })
    );

    yield* notifyOrganizationOwners({
      action: "Provider connection updated",
      detail,
    });

    return updated;
  });

/**
 * Runs a guided bounce-loop simulator preflight check for an Amazon SES
 * Provider Connection by sending a signed probe email to AWS's bounce
 * simulator (`bounce@simulator.amazonses.com`, which works in Sandbox mode)
 * and recording `pending` status until the resulting SNS bounce arrives in
 * Mailquilt's feedback pipeline (ADR 0032).
 */
export const runSesBouncePreflight = (id: ProviderConnectionId) =>
  Effect.gen(function* runBouncePreflight() {
    yield* requireOrganizationNotSuspended;
    const user = yield* CurrentUser;

    yield* consumeRateLimit(
      `ses-bounce-preflight:user:${user.id}`,
      SES_BOUNCE_PREFLIGHT_RULE
    );

    const connections = yield* ProviderConnections;
    const ses = yield* SesProvider;

    const opened = yield* connections.withCredentials(id).pipe(
      Effect.catchTag("CredentialsUnreadable", () =>
        Effect.fail(
          new SendFailed({
            detail:
              "The provider connection's credentials couldn't be read. Re-enter them and try again.",
            reason: "failed",
          })
        )
      )
    );

    if (opened.provider !== "ses") {
      return yield* new ProviderConnectionNotFoundError();
    }

    const now = yield* DateTime.now;

    const sent = yield* ses
      .send(
        {
          account: opened.connection.ses,
          credentials: opened.credentials,
        },
        {
          from: opened.connection.from,
          subject: "Mailquilt bounce-loop preflight check",
          text: [
            "Automated bounce-loop preflight probe sent by Mailquilt to verify Amazon SES SNS bounce delivery.",
            `Connection: ${opened.connection.name} (${opened.connection.ses.region})`,
          ].join("\n"),
          to: SES_BOUNCE_SIMULATOR_ADDRESS,
        }
      )
      .pipe(
        Effect.mapError((error) =>
          error._tag === "SendDeferred" ? error.failed : error
        ),
        Effect.tapError(() =>
          connections.recordSesBouncePreflightFailed === undefined
            ? Effect.void
            : connections.recordSesBouncePreflightFailed(id, now)
        )
      );

    if (connections.recordSesBouncePreflightStarted === undefined) {
      return yield* Effect.die(
        new Error(
          "ProviderConnections.recordSesBouncePreflightStarted is not wired"
        )
      );
    }

    const updated = yield* connections.recordSesBouncePreflightStarted(id, {
      messageId: sent.messageId,
      startedAt: now,
    });

    return new SesBouncePreflightResult({
      connection: updated,
      messageId: sent.messageId,
    });
  });
