import type {
  AwsRoleArn,
  SendFailed,
  SesAccountInspection,
  SesAuthMode,
  SesConfigurationSetName,
  SesCreatedIdentity,
  SesEnforcementStatus,
  SesRegion,
  SesTenantName,
  SesTenantStatus,
  SesTenantStatusOrigin,
  StoredSesCredentials,
} from "@repo/domain";
import { Context } from "effect";
import type { DateTime, Effect, Option } from "effect";

import type { Provider } from "../provider-port.ts";
import type {
  ProviderSuppressionSyncError,
  PushProviderSuppressionInput,
} from "../suppression-sync.ts";

/** Account-level health snapshot read from SESv2 `GetAccount`. */
export interface SesAccountHealthSnapshot {
  readonly enforcementStatus: SesEnforcementStatus | null;
  readonly productionAccessEnabled: boolean | null;
  readonly sendingEnabled: boolean | null;
}

/** Tenant-level health snapshot read from SESv2 `GetTenant` + `GetReputationEntity`. */
export interface SesTenantHealthSnapshot {
  readonly cause: string | null;
  readonly origin: SesTenantStatusOrigin | null;
  readonly status: SesTenantStatus;
  readonly tenantName: typeof SesTenantName.Type;
  readonly updatedAt: DateTime.Utc | null;
}

/** AWS SESv2 suppression reason accepted by `PutSuppressedDestination`. */
export type SesSuppressionReason = "BOUNCE" | "COMPLAINT";

/** One suppressed email destination returned by SESv2 `ListSuppressedDestinations`. */
export interface SesSuppressedDestination {
  readonly emailAddress: string;
  readonly lastUpdateTime: DateTime.Utc | null;
  readonly reason: SesSuppressionReason;
}

/** One page of suppressed destinations returned by SESv2 `ListSuppressedDestinations`. */
export interface SesSuppressedDestinationsPage {
  readonly destinations: readonly SesSuppressedDestination[];
  readonly nextToken: string | null;
}

/** SES account fields supplied when calling or configuring SES (`snsConfirmedAt` is server-managed). */
export interface SesAccountInput {
  readonly authMode: SesAuthMode;
  readonly configurationSetName: typeof SesConfigurationSetName.Type | null;
  readonly enforcementStatus?: SesEnforcementStatus | null | undefined;
  readonly healthCheckedAt?: DateTime.Utc | null | undefined;
  readonly productionAccessEnabled?: boolean | null | undefined;
  readonly region: typeof SesRegion.Type;
  readonly roleArn: typeof AwsRoleArn.Type | null;
  readonly sendingEnabled?: boolean | null | undefined;
  readonly snsConfirmedAt?: DateTime.Utc | null | undefined;
  readonly tenantName?: typeof SesTenantName.Type | null | undefined;
  readonly tenantStatus?: SesTenantStatus | null | undefined;
  readonly tenantStatusCause?: string | null | undefined;
  readonly tenantStatusOrigin?: SesTenantStatusOrigin | null | undefined;
  readonly tenantStatusUpdatedAt?: DateTime.Utc | null | undefined;
}

/** Which SES account an SES Provider Connection sends through, and its credentials. */
export interface SesSettings {
  readonly account: SesAccountInput;
  readonly credentials: typeof StoredSesCredentials.Type;
}

/**
 * Port: sends through Amazon SES, inspects the account's sending limits and
 * verified identities, manages per-tenant suppressions and tenant reputation
 * health, and optionally registers a new domain identity.
 * Its bounces and complaints come back through SNS (`SesNotifications`).
 */
export class SesProvider extends Context.Service<
  SesProvider,
  Provider<SesSettings> & {
    /**
     * Reads account-level `EnforcementStatus`, `SendingEnabled`, and
     * `ProductionAccessEnabled` from `ses:GetAccount`, returning `None` when
     * credentials lack `ses:GetAccount` or AWS cannot be reached.
     */
    readonly accountHealth?: (
      settings: SesSettings
    ) => Effect.Effect<Option.Option<SesAccountHealthSnapshot>>;
    /**
     * Reads tenant-level `SendingStatusAggregate` via SESv2 `GetTenant` and
     * `GetReputationEntity` when `settings.account.tenantName` is configured.
     * Returns `None` when no tenant is configured or credentials lack
     * `ses:GetTenant` / `ses:GetReputationEntity` or the tenant is not found.
     */
    readonly tenantHealth?: (
      settings: SesSettings
    ) => Effect.Effect<Option.Option<SesTenantHealthSnapshot>>;
    /**
     * Adds an email address to the SES suppression list, scoped to
     * `settings.account.tenantName` when configured.
     */
    readonly putSuppressedDestination?: (
      settings: SesSettings,
      input: {
        readonly emailAddress: string;
        readonly reason: SesSuppressionReason;
      }
    ) => Effect.Effect<void, SendFailed>;
    /**
     * Removes an email address from the SES suppression list, scoped to
     * `settings.account.tenantName` when configured.
     */
    readonly deleteSuppressedDestination?: (
      settings: SesSettings,
      emailAddress: string
    ) => Effect.Effect<void, SendFailed>;
    /**
     * Pushes a suppression or opt-out to the SES suppression list, scoped to
     * `settings.account.tenantName` when configured, preserving retryable vs
     * permanent error classification and `Retry-After` headers.
     */
    readonly pushSuppression?: (
      settings: SesSettings,
      input: PushProviderSuppressionInput
    ) => Effect.Effect<void, ProviderSuppressionSyncError>;
    /**
     * Lists suppressed destinations from SES, scoped to
     * `settings.account.tenantName` when configured.
     */
    readonly listSuppressedDestinations?: (
      settings: SesSettings,
      input?: {
        readonly nextToken?: string;
        readonly pageSize?: number;
      }
    ) => Effect.Effect<SesSuppressedDestinationsPage, SendFailed>;
    /**
     * The account's sending limit in its Region, in emails a second, or
     * `None` when it can't be read, such as when the access key may send but
     * not call `ses:GetAccount`.
     */
    readonly maxSendRate: (
      settings: SesSettings
    ) => Effect.Effect<Option.Option<number>>;
    /**
     * The account's sandbox/production access flag (`ProductionAccessEnabled`)
     * from `ses:GetAccount`, or `None` when it can't be read (such as when the
     * credentials may send but not call `ses:GetAccount`).
     */
    readonly productionAccessEnabled?: (
      settings: SesSettings
    ) => Effect.Effect<Option.Option<boolean>>;
    /**
     * Validates the SES credentials and reads account quota, sandbox status,
     * and (when permitted) verified identities with their DKIM selectors and
     * custom MAIL FROM domains.
     */
    readonly inspect: (
      settings: SesSettings
    ) => Effect.Effect<typeof SesAccountInspection.Type, SendFailed>;
    /**
     * Creates an Easy DKIM domain identity in Amazon SES (and optionally
     * configures a custom MAIL FROM subdomain), returning the generated DKIM
     * selectors.
     */
    readonly createDomainIdentity: (
      settings: SesSettings,
      domain: string,
      mailFromSubdomain?: string
    ) => Effect.Effect<typeof SesCreatedIdentity.Type, SendFailed>;
  }
>()("@repo/core/SesProvider") {}
