import { assert, describe, it } from "@effect/vitest";
import { DateTime, Exit, Schema } from "effect";

import { SmtpBounceMailboxInspection } from "./smtp-bounce-mailbox-inspection.ts";
import {
  DEFAULT_IMAP_FOLDER,
  ImapFolder,
  SMTP_BOUNCE_MAILBOX_POLL_LIMIT,
  SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT,
  SmtpBounceMailbox,
  SmtpBounceMailboxInput,
  SmtpBounceMailboxVerifyInput,
} from "./smtp-bounce-mailbox.ts";
import { SmtpBouncePollResult } from "./smtp-bounce-poll-result.ts";

const decodeFolder = Schema.decodeUnknownExit(ImapFolder);
const decodeInput = Schema.decodeUnknownExit(SmtpBounceMailboxInput);

const decodeVerifyInput = Schema.decodeUnknownExit(
  SmtpBounceMailboxVerifyInput
);

const decodeMailbox = Schema.decodeUnknownSync(SmtpBounceMailbox);
const encodeMailbox = Schema.encodeSync(SmtpBounceMailbox);
const decodeInspection = Schema.decodeUnknownSync(SmtpBounceMailboxInspection);
const decodePollResult = Schema.decodeUnknownSync(SmtpBouncePollResult);

const NOW = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

describe("smtp bounce mailbox domain schemas", () => {
  it("exports expected defaults and rate limits", () => {
    assert.strictEqual(DEFAULT_IMAP_FOLDER, "INBOX");
    assert.deepStrictEqual(SMTP_BOUNCE_MAILBOX_VERIFY_LIMIT, {
      max: 20,
      minutes: 10,
    });
    assert.deepStrictEqual(SMTP_BOUNCE_MAILBOX_POLL_LIMIT, {
      max: 10,
      minutes: 10,
    });
  });

  it("accepts valid IMAP folder names and rejects CR/LF/NUL/empty/overlong", () => {
    assert.isTrue(Exit.isSuccess(decodeFolder("INBOX")));
    assert.isTrue(Exit.isSuccess(decodeFolder("  Bounces/Subfolder  ")));
    assert.isTrue(Exit.isFailure(decodeFolder("")));
    assert.isTrue(Exit.isFailure(decodeFolder("   ")));
    assert.isTrue(Exit.isFailure(decodeFolder("INBOX\r\nLOGOUT")));
    assert.isTrue(Exit.isFailure(decodeFolder("INBOX\nSELECT OTHER")));
    assert.isTrue(Exit.isFailure(decodeFolder("INBOX\rSELECT OTHER")));
    assert.isTrue(Exit.isFailure(decodeFolder("INBOX\u0000EXTRA")));
    assert.isTrue(Exit.isFailure(decodeFolder("a".repeat(256))));
  });

  it("requires returnPath when useVerp is true", () => {
    const missingReturnPath = decodeInput({
      host: "imap.example.com",
      port: 993,
      security: "tls",
      useVerp: true,
    });

    const nullReturnPath = decodeInput({
      host: "imap.example.com",
      port: 993,
      returnPath: null,
      security: "tls",
      useVerp: true,
    });

    const withReturnPath = decodeInput({
      host: "imap.example.com",
      port: 993,
      returnPath: "bounces@example.com",
      security: "tls",
      useVerp: true,
    });

    const verpDisabled = decodeInput({
      host: "imap.example.com",
      port: 993,
      returnPath: null,
      security: "tls",
      useVerp: false,
    });

    assert.isTrue(Exit.isFailure(missingReturnPath));
    assert.isTrue(Exit.isFailure(nullReturnPath));
    assert.isTrue(Exit.isSuccess(withReturnPath));
    assert.isTrue(Exit.isSuccess(verpDisabled));

    if (Exit.isFailure(missingReturnPath)) {
      assert.include(
        String(missingReturnPath.cause),
        "Enter a Return-Path address to enable VERP bounce addresses."
      );
    }
  });

  it("decodes verify input with credentials", () => {
    const result = decodeVerifyInput({
      credentials: { password: "secret", username: "bounce@example.com" },
      folder: "Bounces",
      host: "imap.example.com",
      port: 993,
      security: "tls",
    });

    assert.isTrue(Exit.isSuccess(result));
  });

  it("round-trips SmtpBounceMailbox with explicit nulls and no credentials", () => {
    const mailbox = new SmtpBounceMailbox({
      consecutiveFailures: 0,
      createdAt: NOW,
      folder: "INBOX",
      host: "imap.example.com",
      lastError: null,
      lastPolledAt: null,
      nextPollAt: NOW,
      port: 993,
      returnPath: "bounces@example.com",
      security: "tls",
      updatedAt: NOW,
      useVerp: false,
    });

    const encoded = encodeMailbox(mailbox);
    const decoded = decodeMailbox(encoded);

    assert.deepStrictEqual(decoded, mailbox);
    assert.isFalse("credentials" in encoded);
    assert.isFalse("password" in encoded);
  });

  it("decodes inspection and poll result classes", () => {
    const inspection = decodeInspection({
      folder: "INBOX",
      messageCount: 12,
      uidValidity: 42,
    });

    assert.strictEqual(inspection.folder, "INBOX");
    assert.strictEqual(inspection.uidValidity, 42);
    assert.strictEqual(inspection.messageCount, 12);

    const pollResult = decodePollResult({
      hasMore: true,
      processed: 5,
      recorded: 4,
      skipped: 1,
    });

    assert.strictEqual(pollResult.processed, 5);
    assert.strictEqual(pollResult.recorded, 4);
    assert.strictEqual(pollResult.skipped, 1);
    assert.isTrue(pollResult.hasMore);
  });
});
