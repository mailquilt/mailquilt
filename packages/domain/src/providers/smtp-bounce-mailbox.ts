import { Schema } from "effect";

import { Count } from "../shared/count.ts";
import {
  MailAddress,
  SmtpCredential,
  SmtpHost,
  SmtpPort,
} from "./provider-connection.ts";

const MAX_IMAP_FOLDER_LENGTH = 255;

const hasValidImapFolderChars = (value: string) =>
  !value.includes("\r") && !value.includes("\n") && !value.includes("\0");

/** Default IMAP folder polled for bounce and complaint reports. */
export const DEFAULT_IMAP_FOLDER = "INBOX";

/** How many IMAP bounce mailbox verification requests a user may run in one window. */
export const SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT = {
  max: 20,
  minutes: 10,
} as const;

/** How many manual IMAP bounce mailbox poll triggers a user may run in one window. */
export const SMTP_BOUNCE_MAILBOX_POLL_LIMIT = {
  max: 10,
  minutes: 10,
} as const;

/**
 * How the connection to an IMAP bounce mailbox is encrypted: TLS from the start
 * (usually port 993), upgraded with STARTTLS (usually 143), or not at all.
 */
export const ImapSecuritySchema = Schema.Literals(["tls", "starttls", "none"]);

export type ImapSecurity = typeof ImapSecuritySchema.Type;

/** An IMAP folder name. Spaces around it are trimmed; rejects CR, LF, and NUL bytes. */
export const ImapFolder = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an IMAP folder name." }),
  Schema.isMaxLength(MAX_IMAP_FOLDER_LENGTH, {
    message: `Use at most ${MAX_IMAP_FOLDER_LENGTH} characters.`,
  }),
  Schema.makeFilter(hasValidImapFolderChars, {
    message: "Folder names cannot contain line breaks or NUL characters.",
  })
);

/**
 * What an IMAP bounce mailbox signs in with. Write-only: the API accepts it
 * and never returns it, and it is held as `Redacted` so it never reaches logs.
 */
export const ImapCredentials = Schema.Struct({
  password: SmtpCredential,
  username: SmtpCredential,
});

/**
 * Per-SMTP-connection IMAP bounce & ARF complaint mailbox settings and health
 * state, as the API returns it: no credentials, explicit `null`s everywhere.
 */
export class SmtpBounceMailbox extends Schema.Class<SmtpBounceMailbox>(
  "SmtpBounceMailbox"
)({
  host: SmtpHost,
  port: SmtpPort,
  security: ImapSecuritySchema,
  folder: ImapFolder,
  returnPath: Schema.NullOr(MailAddress),
  useVerp: Schema.Boolean,
  lastPolledAt: Schema.NullOr(Schema.DateTimeUtc),
  lastError: Schema.NullOr(Schema.String),
  consecutiveFailures: Count,
  nextPollAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}

const hasReturnPathForVerp = (input: {
  readonly returnPath?: string | null;
  readonly useVerp?: boolean;
}) =>
  input.useVerp !== true ||
  (input.returnPath !== undefined && input.returnPath !== null);

/** Request payload to create or update an SMTP connection's IMAP bounce mailbox. */
export const SmtpBounceMailboxInput = Schema.Struct({
  host: SmtpHost,
  port: SmtpPort,
  security: ImapSecuritySchema,
  folder: Schema.optionalKey(ImapFolder),
  credentials: Schema.optionalKey(ImapCredentials),
  returnPath: Schema.optionalKey(Schema.NullOr(MailAddress)),
  useVerp: Schema.optionalKey(Schema.Boolean),
}).check(
  Schema.makeFilter(hasReturnPathForVerp, {
    message: "Enter a Return-Path address to enable VERP bounce addresses.",
  })
);

/** Request payload to verify IMAP bounce mailbox connectivity before saving. */
export const SmtpBounceMailboxVerifyInput = Schema.Struct({
  host: SmtpHost,
  port: SmtpPort,
  security: ImapSecuritySchema,
  folder: Schema.optionalKey(ImapFolder),
  credentials: ImapCredentials,
});

/** Summary returned when verifying an IMAP bounce mailbox live. */
export class SmtpBounceMailboxInspection extends Schema.Class<SmtpBounceMailboxInspection>(
  "SmtpBounceMailboxInspection"
)({
  folder: ImapFolder,
  uidValidity: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  messageCount: Count,
}) {}

/** Summary returned after polling an IMAP bounce mailbox for DSN and ARF reports. */
export class SmtpBouncePollResult extends Schema.Class<SmtpBouncePollResult>(
  "SmtpBouncePollResult"
)({
  processed: Count,
  recorded: Count,
  skipped: Count,
  hasMore: Schema.Boolean,
}) {}
