import type { SendFailed, SmtpCredentials, SmtpServer } from "@repo/domain";
import { Context, Data } from "effect";
import type { Effect, Option } from "effect";

import type { Provider } from "../provider-port.ts";
import type { SendBounced } from "../send-errors.ts";

/**
 * A request that isn't a valid SMTP feedback webhook signed with this
 * connection's signing secret: malformed JSON, missing or expired timestamp,
 * mismatched HMAC-SHA-256 signature, or missing webhook configuration.
 * `detail` says which, for the log.
 */
export class InvalidSmtpWebhook extends Data.TaggedError("InvalidSmtpWebhook")<{
  readonly detail: string;
}> {}

/** Where an SMTP Provider Connection sends, and what it signs in with, if anything. */
export interface SmtpSettings {
  readonly server: typeof SmtpServer.Type;
  readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
}

/**
 * Port: sends through an SMTP server and verifies its connection, TLS, and
 * credentials before saving. Synchronous recipient bounce replies fail with
 * `SendBounced`; async bounce-mailbox polling and webhooks are detailed in
 * ADR 0030.
 */
export class SmtpProvider extends Context.Service<
  SmtpProvider,
  Provider<SmtpSettings, SendBounced> & {
    /**
     * Opens a connection through `OutboundGuard`, negotiates TLS and optional
     * SMTP AUTH, and closes without sending mail.
     */
    readonly verify: (
      settings: SmtpSettings
    ) => Effect.Effect<void, SendFailed>;
  }
>()("@repo/core/SmtpProvider") {}
