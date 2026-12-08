import type { SendFailed, SmtpCredentials, SmtpServer } from "@repo/domain";
import { Context } from "effect";
import type { Effect, Option } from "effect";

import type { Provider } from "./provider-port.ts";

/** Where an SMTP Provider Connection sends, and what it signs in with, if anything. */
export interface SmtpSettings {
  readonly server: typeof SmtpServer.Type;
  readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
}

/**
 * Port: sends through an SMTP server and verifies its connection, TLS, and
 * credentials before saving. Plain SMTP has no webhook bounce ingestion in P1
 * (ADR 0022); bounce-mailbox polling is planned for P2.
 */
export class SmtpProvider extends Context.Service<
  SmtpProvider,
  Provider<SmtpSettings> & {
    /**
     * Opens a connection through `OutboundGuard`, negotiates TLS and optional
     * SMTP AUTH, and closes without sending mail.
     */
    readonly verify: (
      settings: SmtpSettings
    ) => Effect.Effect<void, SendFailed>;
  }
>()("@repo/core/SmtpProvider") {}
