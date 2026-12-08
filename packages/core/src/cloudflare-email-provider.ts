import type {
  CloudflareAccount,
  CloudflareCredentials,
  CloudflareInspection,
  SendFailed,
} from "@repo/domain";
import { Context } from "effect";
import type { Effect } from "effect";

import type { Provider } from "./provider-port.ts";

/** Which Cloudflare account a Cloudflare Email Provider Connection sends through, and its API token. */
export interface CloudflareEmailSettings {
  readonly account: typeof CloudflareAccount.Type;
  readonly credentials: typeof CloudflareCredentials.Type;
}

/**
 * Port: sends through Cloudflare Email, which is in beta, and inspects an API
 * token to discover accessible accounts and check Email Sending readiness.
 * Cloudflare keeps its own suppression list and sends Mailquilt no bounces or complaints.
 */
export class CloudflareEmailProvider extends Context.Service<
  CloudflareEmailProvider,
  Provider<CloudflareEmailSettings> & {
    /**
     * Validates a Cloudflare API token, lists accessible accounts when
     * permitted, and checks Email Sending readiness for the chosen account.
     */
    readonly inspect: (
      credentials: typeof CloudflareCredentials.Type,
      accountId?: string
    ) => Effect.Effect<typeof CloudflareInspection.Type, SendFailed>;
  }
>()("@repo/core/CloudflareEmailProvider") {}
