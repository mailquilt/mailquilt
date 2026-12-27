import { assert, describe, it } from "@effect/vitest";

import { encodeUtf8 } from "../shared/utf8.ts";
import {
  MAX_BOUNCE_EMAIL_BYTES,
  parseBounceOrComplaintEmail,
} from "./bounce-parser.ts";

const makeDsn = (options: {
  readonly autoSubmitted?: string;
  readonly dsnBody: string;
  readonly originalPart?: string;
  readonly originalPartType?: string;
  readonly extraHeaders?: string;
}) => {
  const autoHeader =
    options.autoSubmitted === undefined
      ? ""
      : `Auto-Submitted: ${options.autoSubmitted}\r\n`;

  const extra = options.extraHeaders ?? "";
  const originalType = options.originalPartType ?? "text/rfc822-headers";

  const original =
    options.originalPart ??
    "Message-ID: <msg-1@example.com>\r\nX-Mailquilt-Feedback: 1.abc.def\r\n";

  return encodeUtf8(
    [
      "From: MAILER-DAEMON@mx.example.com",
      "To: bounces+1-t.abc-tag@acme.example",
      `Content-Type: multipart/report; report-type=delivery-status; boundary="bnd-1"`,
      `${autoHeader}${extra}Subject: Delivery Status Notification`,
      "",
      "--bnd-1",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Delivery failed.",
      "--bnd-1",
      "Content-Type: message/delivery-status",
      "",
      options.dsnBody,
      "--bnd-1",
      `Content-Type: ${originalType}`,
      "",
      original,
      "--bnd-1--",
      "",
    ].join("\r\n")
  );
};

const makeArf = (options: {
  readonly feedbackType: string;
  readonly originalRcptTo?: string;
  readonly originalMailFrom?: string;
  readonly originalHeaders?: string;
}) => {
  const rcptLine =
    options.originalRcptTo === undefined
      ? ""
      : `Original-Rcpt-To: ${options.originalRcptTo}\r\n`;

  const mailFromLine =
    options.originalMailFrom === undefined
      ? ""
      : `Original-Mail-From: ${options.originalMailFrom}\r\n`;

  const origHeaders =
    options.originalHeaders ??
    "To: subscriber@example.com\r\nMessage-ID: <arf-1@example.com>\r\nX-Mailquilt-Feedback: 1.arf.tok\r\n";

  return encodeUtf8(
    [
      "From: feedback@isp.example",
      "To: fbl@acme.example",
      `Content-Type: multipart/report; report-type=feedback-report; boundary="arf-bnd"`,
      "Subject: FW: Newsletter",
      "",
      "--arf-bnd",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "This is an email abuse report.",
      "--arf-bnd",
      "Content-Type: message/feedback-report",
      "",
      `Feedback-Type: ${options.feedbackType}`,
      "User-Agent: ISP-FBL/1.0",
      `${rcptLine}${mailFromLine}Version: 1`,
      "--arf-bnd",
      "Content-Type: message/rfc822",
      "",
      origHeaders,
      "",
      "Body text",
      "--arf-bnd--",
      "",
    ].join("\r\n")
  );
};

describe("bounce and complaint email parser", () => {
  it("parses hard bounce DSN (5.1.1) with text/rfc822-headers", () => {
    const raw = makeDsn({
      dsnBody: [
        "Reporting-MTA: dns; mx.example.com",
        "",
        "Final-Recipient: rfc822; dead@example.net",
        "Action: failed",
        "Status: 5.1.1",
      ].join("\r\n"),
    });

    assert.deepStrictEqual(parseBounceOrComplaintEmail(raw), [
      {
        envelopeRecipients: ["bounces+1-t.abc-tag@acme.example"],
        feedbackHeaderToken: "1.abc.def",
        kind: "hard-bounce",
        originalMessageId: "<msg-1@example.com>",
        recipient: "dead@example.net",
      },
    ]);
  });

  it("parses hard bounce DSN (5.1.2) with message/rfc822", () => {
    const raw = makeDsn({
      dsnBody: [
        "Reporting-MTA: dns; mx.example.com",
        "Original-Message-ID: <fallback@example.com>",
        "",
        "Final-Recipient: rfc822; <bad-domain@nowhere.invalid>",
        "Action: failed",
        "Status: 5.1.2",
      ].join("\r\n"),
      originalPart:
        "Message-ID: <inner@example.com>\r\nX-Mailquilt-Feedback: 1.tok.sig\r\n\r\nHello",
      originalPartType: "message/rfc822",
    });

    const items = parseBounceOrComplaintEmail(raw);

    assert.strictEqual(items.length, 1);
    assert.strictEqual(items[0]?.kind, "hard-bounce");
    assert.strictEqual(items[0]?.recipient, "bad-domain@nowhere.invalid");
    assert.strictEqual(items[0]?.feedbackHeaderToken, "1.tok.sig");
    assert.strictEqual(items[0]?.originalMessageId, "<inner@example.com>");
  });

  it("classifies 5.2.2, 5.3.1, 5.7.1, and 4.4.7 as soft-bounce", () => {
    for (const status of ["5.2.2", "5.3.1", "5.7.1", "4.4.7"]) {
      const raw = makeDsn({
        dsnBody: [
          "Reporting-MTA: dns; mx.example.com",
          "",
          "Final-Recipient: rfc822; user@example.net",
          "Action: failed",
          `Status: ${status}`,
        ].join("\r\n"),
      });

      const items = parseBounceOrComplaintEmail(raw);

      assert.strictEqual(items.length, 1, status);
      assert.strictEqual(items[0]?.kind, "soft-bounce", status);
    }
  });

  it("parses multi-recipient DSNs and ignores delayed/delivered actions", () => {
    const raw = makeDsn({
      dsnBody: [
        "Reporting-MTA: dns; mx.example.com",
        "",
        "Final-Recipient: rfc822; one@example.net",
        "Action: failed",
        "Status: 5.1.1",
        "",
        "Final-Recipient: rfc822; two@example.net",
        "Action: delayed",
        "Status: 4.4.2",
        "",
        "Final-Recipient: rfc822; three@example.net",
        "Action: delivered",
        "Status: 2.0.0",
        "",
        "Final-Recipient: rfc822; four@example.net",
        "Action: failed",
        "Status: 5.2.2",
      ].join("\r\n"),
    });

    const items = parseBounceOrComplaintEmail(raw);

    assert.deepStrictEqual(
      items.map((item) => ({ kind: item.kind, recipient: item.recipient })),
      [
        { kind: "hard-bounce", recipient: "one@example.net" },
        { kind: "soft-bounce", recipient: "four@example.net" },
      ]
    );
  });

  it("ignores auto-replied OOO messages but accepts auto-generated DSNs", () => {
    const dsnBody = [
      "Reporting-MTA: dns; mx.example.com",
      "",
      "Final-Recipient: rfc822; user@example.net",
      "Action: failed",
      "Status: 5.1.1",
    ].join("\r\n");

    const ooo = makeDsn({ autoSubmitted: "auto-replied (vacation)", dsnBody });
    const autoGenerated = makeDsn({ autoSubmitted: "auto-generated", dsnBody });

    assert.deepStrictEqual(parseBounceOrComplaintEmail(ooo), []);
    assert.strictEqual(parseBounceOrComplaintEmail(autoGenerated).length, 1);
  });

  it("parses ARF abuse and fraud complaints with Original-Rcpt-To and To fallback", () => {
    const abuse = makeArf({
      feedbackType: "abuse",
      originalMailFrom: "bounces+1-f.abc-tag@acme.example",
      originalRcptTo: "complainer@example.net",
    });

    assert.deepStrictEqual(parseBounceOrComplaintEmail(abuse), [
      {
        envelopeRecipients: [
          "fbl@acme.example",
          "bounces+1-f.abc-tag@acme.example",
        ],
        feedbackHeaderToken: "1.arf.tok",
        kind: "complaint",
        originalMessageId: "<arf-1@example.com>",
        recipient: "complainer@example.net",
      },
    ]);

    const fraudFallback = makeArf({
      feedbackType: "fraud",
      originalHeaders:
        "To: Fallback User <fallback@example.net>\r\nMessage-ID: <arf-2@example.com>\r\n",
    });

    assert.deepStrictEqual(parseBounceOrComplaintEmail(fraudFallback), [
      {
        envelopeRecipients: ["fbl@acme.example"],
        feedbackHeaderToken: null,
        kind: "complaint",
        originalMessageId: "<arf-2@example.com>",
        recipient: "fallback@example.net",
      },
    ]);
  });

  it("ignores ARF not-spam and non-report emails", () => {
    assert.deepStrictEqual(
      parseBounceOrComplaintEmail(makeArf({ feedbackType: "not-spam" })),
      []
    );
    assert.deepStrictEqual(
      parseBounceOrComplaintEmail(
        encodeUtf8(
          "From: a@b.com\r\nTo: c@d.com\r\nContent-Type: text/plain\r\n\r\nHello"
        )
      ),
      []
    );
  });

  it("returns empty array for oversized and deeply nested MIME bombs", () => {
    const oversized = new Uint8Array(MAX_BOUNCE_EMAIL_BYTES + 1);

    assert.deepStrictEqual(parseBounceOrComplaintEmail(oversized), []);
    assert.deepStrictEqual(parseBounceOrComplaintEmail(new Uint8Array(0)), []);

    let nested = [
      "--b12",
      "Content-Type: message/delivery-status",
      "",
      "Reporting-MTA: dns; mx.example.com",
      "",
      "Final-Recipient: rfc822; deep@example.net",
      "Action: failed",
      "Status: 5.1.1",
      "--b12--",
    ].join("\r\n");

    for (let depth = 11; depth >= 1; depth -= 1) {
      nested = [
        `--b${depth}`,
        `Content-Type: multipart/mixed; boundary="b${depth + 1}"`,
        "",
        nested,
        `--b${depth}--`,
      ].join("\r\n");
    }

    const bomb = encodeUtf8(
      [
        "From: postmaster@example.com",
        `Content-Type: multipart/report; report-type=delivery-status; boundary="b1"`,
        "",
        nested,
      ].join("\r\n")
    );

    assert.deepStrictEqual(parseBounceOrComplaintEmail(bomb), []);
  });

  it("parses DSN messages whose folded multi-hop headers exceed 256 physical lines", () => {
    const foldedReceived = Array.from({ length: 40 }, (_, hop) =>
      [
        `Received: from relay-${hop}.example.net (relay-${hop}.example.net [192.0.2.${hop + 1}])`,
        ` by mx-${hop}.example.org with ESMTPS id hop${hop}`,
        ` for <bounce@acme.example>;`,
        ` Tue, 22 Dec 2026 10:00:${String(hop).padStart(2, "0")} +0000`,
        ` (envelope-from <sender@acme.example>)`,
        ` tls-version=TLSv1.3`,
        ` cipher=TLS_AES_256_GCM_SHA384`,
      ].join("\r\n")
    ).join("\r\n");

    const dsn = encodeUtf8(
      [
        foldedReceived,
        "From: postmaster@example.com",
        "Auto-Submitted: auto-generated",
        'Content-Type: multipart/report; report-type=delivery-status; boundary="hopbound"',
        "",
        "--hopbound",
        "Content-Type: message/delivery-status",
        "",
        "Reporting-MTA: dns; mx.example.com",
        "",
        "Final-Recipient: rfc822; folded-user@example.net",
        "Action: failed",
        "Status: 5.1.1",
        "--hopbound--",
      ].join("\r\n")
    );

    const parsed = parseBounceOrComplaintEmail(dsn);

    assert.lengthOf(parsed, 1);
    assert.strictEqual(parsed[0]?.recipient, "folded-user@example.net");
    assert.strictEqual(parsed[0]?.kind, "hard-bounce");
  });

  it("ignores delivery-status parts placed past the MIME part cap in boundary-flooded reports", () => {
    const paddingParts = Array.from({ length: 70 }, (_, i) =>
      ["--flood", "Content-Type: text/plain", "", `pad-${i}`].join("\r\n")
    ).join("\r\n");

    const flooded = encodeUtf8(
      [
        "From: postmaster@example.com",
        "Auto-Submitted: auto-generated",
        'Content-Type: multipart/report; report-type=delivery-status; boundary="flood"',
        "",
        paddingParts,
        "--flood",
        "Content-Type: message/delivery-status",
        "",
        "Reporting-MTA: dns; mx.example.com",
        "",
        "Final-Recipient: rfc822; past-limit@example.net",
        "Action: failed",
        "Status: 5.1.1",
        "--flood--",
      ].join("\r\n")
    );

    assert.deepStrictEqual(parseBounceOrComplaintEmail(flooded), []);
  });
});
