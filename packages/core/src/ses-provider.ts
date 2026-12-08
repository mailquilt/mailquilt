import type {
  SendFailed,
  SesAccount,
  SesAccountInspection,
  SesCreatedIdentity,
  StoredSesCredentials,
} from "@repo/domain";
import { Context } from "effect";
import type { Effect, Option } from "effect";

import type { Provider } from "./provider-port.ts";

/** Which SES account an SES Provider Connection sends through, and its credentials. */
export interface SesSettings {
  readonly account: typeof SesAccount.Type;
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
     * The account's sending limit in its Region, in emails a second, or
     * `None` when it can't be read, such as when the access key may send but
     * not call `ses:GetAccount`.
     */
    readonly maxSendRate: (
      settings: SesSettings
    ) => Effect.Effect<Option.Option<number>>;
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
