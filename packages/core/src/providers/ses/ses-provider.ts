import type {
  AwsRoleArn,
  SendFailed,
  SesAccountInspection,
  SesAuthMode,
  SesConfigurationSetName,
  SesCreatedIdentity,
  SesEnforcementStatus,
  SesRegion,
  StoredSesCredentials,
} from "@repo/domain";
import { Context } from "effect";
import type { DateTime, Effect, Option } from "effect";

import type { Provider } from "../provider-port.ts";

/** Account-level health snapshot read from SESv2 `GetAccount`. */
export interface SesAccountHealthSnapshot {
  readonly enforcementStatus: SesEnforcementStatus | null;
  readonly productionAccessEnabled: boolean | null;
  readonly sendingEnabled: boolean | null;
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
}

/** Which SES account an SES Provider Connection sends through, and its credentials. */
export interface SesSettings {
  readonly account: SesAccountInput;
  readonly credentials: typeof StoredSesCredentials.Type;
}

/**
 * Port: sends through Amazon SES, inspects the account's sending limits and
 * verified identities, and optionally registers a new domain identity.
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
