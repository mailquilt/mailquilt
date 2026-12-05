import type { SmtpCredentials, SmtpServer } from "@repo/domain";
import { Context } from "effect";
import type { Option } from "effect";

import type { Provider } from "./provider-port.ts";

/** Where an SMTP Provider Connection sends, and what it signs in with, if anything. */
export interface SmtpSettings {
  readonly server: typeof SmtpServer.Type;
  readonly credentials: Option.Option<typeof SmtpCredentials.Type>;
}

/**
 * Port: sends through an SMTP server. Plain SMTP has no webhook bounce
 * ingestion in P1 (ADR 0022); bounce-mailbox polling is planned for P2.
 */
export class SmtpProvider extends Context.Service<
  SmtpProvider,
  Provider<SmtpSettings>
>()("@repo/core/SmtpProvider") {}
