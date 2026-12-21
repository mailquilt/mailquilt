import { imapClientLayer } from "@repo/providers/imap";
import { Layer } from "effect";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Read-only IMAP client for polling SMTP bounce and ARF complaint mailboxes,
 * behind the outbound guard on the system's resolver (ADR 0010, ADR 0030).
 */
export const ImapClientLive = imapClientLayer().pipe(
  Layer.provide(OutboundGuardFromEnv)
);
