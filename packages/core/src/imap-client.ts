import type { ImapCredentials, ImapSecurity, SendFailed } from "@repo/domain";
import type { Effect } from "effect";
import { Context } from "effect";

/** Connection parameters used by `ImapClient` to connect and authenticate. */
export interface ImapConnectionSettings {
  readonly host: string;
  readonly port: number;
  readonly security: ImapSecurity;
  readonly folder: string;
  readonly credentials: typeof ImapCredentials.Type;
}

/** Snapshot returned by inspecting an IMAP mailbox folder. */
export interface ImapMailboxStatus {
  readonly uidValidity: number;
  readonly uidNext: number;
  readonly messageCount: number;
}

interface FetchedImapMessage {
  readonly uid: number;
  readonly raw: Uint8Array;
  readonly oversized: boolean;
}

/** One bounded batch of newly arrived IMAP messages returned by `fetchNew`. */
export interface ImapPollBatch {
  readonly uidValidity: number;
  readonly messages: readonly FetchedImapMessage[];
  readonly highestSeenUid: number;
  readonly hasMore: boolean;
}

/** Input parameters for `ImapClient.fetchNew`. */
export interface ImapFetchInput {
  readonly settings: ImapConnectionSettings;
  readonly uidValidity: number | null;
  readonly lastUid: number;
  readonly maxMessages: number;
  readonly maxMessageBytes: number;
}

/**
 * Port: read-only, bounded IMAP client for polling RFC 3464 DSN bounces and
 * RFC 5965 ARF spam complaints (ADR 0030).
 */
export class ImapClient extends Context.Service<
  ImapClient,
  {
    readonly inspect: (
      settings: ImapConnectionSettings
    ) => Effect.Effect<ImapMailboxStatus, SendFailed>;
    readonly fetchNew: (
      input: ImapFetchInput
    ) => Effect.Effect<ImapPollBatch, SendFailed>;
  }
>()("@repo/core/ImapClient") {}
