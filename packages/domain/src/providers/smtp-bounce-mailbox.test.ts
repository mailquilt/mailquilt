import { assert, describe, it } from "@effect/vitest";
import { Exit, Schema } from "effect";

import { ImapFolder, SmtpBounceMailboxInput } from "./smtp-bounce-mailbox.ts";

const decodeFolder = Schema.decodeUnknownExit(ImapFolder);
const decodeInput = Schema.decodeUnknownExit(SmtpBounceMailboxInput);

describe("smtp bounce mailbox domain schemas", () => {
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
});
