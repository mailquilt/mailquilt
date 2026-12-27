import { Buffer } from "node:buffer";

import { assert, describe, it } from "@effect/vitest";

import {
  decodeRfc2047,
  MAX_HEADER_BLOCK_BYTES,
  MAX_MIME_DEPTH,
  MAX_MIME_PARTS,
  MAX_SMTP_RELAY_RECIPIENTS,
  parseSmtpMessage,
} from "./mime-parser.ts";

const toBytes = (raw: string) => new Uint8Array(Buffer.from(raw, "utf-8"));

describe("SMTP relay RFC 5322 / MIME parser", () => {
  it("parses a single-part plain-text email, escapes HTML fallback, and preserves plain text", () => {
    const raw = [
      'From: "Acme, Inc." <noreply@acme.example>',
      "To: Ada Lovelace <ada@example.com>",
      "Reply-To: support@acme.example",
      "Subject: Welcome <script>alert(1)</script> & {{ code }}",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Hello Ada,\r\nYour code is {{ code }} & <safe>.",
    ].join("\r\n");

    const parsed = parseSmtpMessage(toBytes(raw), {
      mailFrom: "bounce@acme.example",
      rcptTo: ["ada@example.com"],
    });

    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.strictEqual(parsed.value.payload.fromEmail, "noreply@acme.example");
    assert.strictEqual(parsed.value.payload.fromName, "Acme, Inc.");
    assert.strictEqual(parsed.value.payload.to, "ada@example.com");
    assert.strictEqual(parsed.value.payload.replyTo, "support@acme.example");
    assert.strictEqual(
      parsed.value.payload.subject,
      "Welcome <script>alert(1)</script> & {{ code }}"
    );
    assert.strictEqual(
      parsed.value.text,
      "Hello Ada,\r\nYour code is {{ code }} & <safe>."
    );
    assert.strictEqual(parsed.value.payload.templateId, undefined);
    assert.include(parsed.value.payload.html ?? "", "&lt;safe&gt;");
    assert.include(parsed.value.payload.html ?? "", "{{ code }}");
  });

  it("parses multipart/alternative with quoted-printable UTF-8 and base64 parts", () => {
    const htmlBody = Buffer.from(
      "<p>Bonjour <strong>René</strong> — invoice #42</p>",
      "utf-8"
    ).toString("base64");

    const raw = [
      "From: Billing <billing@acme.example>",
      "To: rene@example.com",
      "Subject: =?UTF-8?Q?Facture_?= =?UTF-8?B?UmVuw6kgIzQy?=",
      'Content-Type: multipart/alternative; boundary="alt-boundary-1"',
      "",
      "--alt-boundary-1",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "Bonjour Ren=C3=A9 =\r\n— invoice #42",
      "--alt-boundary-1",
      "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      htmlBody,
      "--alt-boundary-1--",
      "",
    ].join("\r\n");

    const parsed = parseSmtpMessage(toBytes(raw), {
      mailFrom: "billing@acme.example",
      rcptTo: ["rene@example.com"],
    });

    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.strictEqual(parsed.value.payload.subject, "Facture René #42");
    assert.strictEqual(parsed.value.text, "Bonjour René — invoice #42");
    assert.strictEqual(
      parsed.value.payload.html,
      "<p>Bonjour <strong>René</strong> — invoice #42</p>"
    );
  });

  it("parses nested multipart/mixed -> multipart/related -> multipart/alternative with inline CID image and file attachment", () => {
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    const pdfBytes = Buffer.from("%PDF-1.4 invoice", "utf-8");

    const raw = [
      "From: billing@acme.example",
      "To: ada@example.com",
      "Subject: Receipt with logo and PDF",
      'Content-Type: multipart/mixed; boundary="mix-1"',
      "",
      "--mix-1",
      'Content-Type: multipart/related; boundary="rel-1"',
      "",
      "--rel-1",
      'Content-Type: multipart/alternative; boundary="alt-1"',
      "",
      "--alt-1",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Plain receipt",
      "--alt-1",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<p><img src="cid:logo@acme.example" />Receipt</p>',
      "--alt-1--",
      "--rel-1",
      'Content-Type: image/png; name="logo.png"',
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: inline; filename="logo.png"',
      "Content-ID: <logo@acme.example>",
      "",
      pngBytes.toString("base64"),
      "--rel-1--",
      "--mix-1",
      "Content-Type: application/pdf",
      "Content-Transfer-Encoding: base64",
      "Content-Disposition: attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf",
      "",
      pdfBytes.toString("base64"),
      "--mix-1--",
      "",
    ].join("\r\n");

    const parsed = parseSmtpMessage(toBytes(raw), {
      mailFrom: "billing@acme.example",
      rcptTo: ["ada@example.com"],
    });

    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.strictEqual(parsed.value.text, "Plain receipt");
    assert.strictEqual(
      parsed.value.payload.html,
      '<p><img src="cid:logo@acme.example" />Receipt</p>'
    );

    const attachments = parsed.value.payload.attachments ?? [];

    assert.strictEqual(attachments.length, 2);

    assert.deepStrictEqual(attachments[0], {
      contentBase64: pngBytes.toString("base64"),
      contentId: "logo@acme.example",
      contentType: "image/png",
      disposition: "inline",
      filename: "logo.png",
    });

    assert.deepStrictEqual(attachments[1], {
      contentBase64: pdfBytes.toString("base64"),
      contentType: "application/pdf",
      disposition: "attachment",
      filename: "résumé.pdf",
    });
  });

  it("maps envelope RCPT TO minus visible To/Cc into bcc, promotes extra To to cc, and ignores non-envelope header addresses", () => {
    const raw = [
      "From: noreply@acme.example",
      "To: primary@example.com, second@example.com, not-in-envelope@example.com",
      "Cc: visible-cc@example.com",
      "Subject: Multi-recipient routing",
      "",
      "Body text",
    ].join("\r\n");

    const parsed = parseSmtpMessage(toBytes(raw), {
      mailFrom: "noreply@acme.example",
      rcptTo: [
        "primary@example.com",
        "second@example.com",
        "visible-cc@example.com",
        "secret-bcc@example.com",
      ],
    });

    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.strictEqual(parsed.value.payload.to, "primary@example.com");
    assert.deepStrictEqual(parsed.value.payload.cc, [
      "second@example.com",
      "visible-cc@example.com",
    ]);
    assert.deepStrictEqual(parsed.value.payload.bcc, [
      "secret-bcc@example.com",
    ]);
  });

  it("allows single undisclosed-recipients BCC and rejects multiple BCC-only recipients to prevent privacy leaks", () => {
    const raw = [
      "From: noreply@acme.example",
      "To: undisclosed-recipients:;",
      "Subject: Hidden recipients",
      "",
      "Announcement",
    ].join("\r\n");

    const singleResult = parseSmtpMessage(toBytes(raw), {
      mailFrom: "noreply@acme.example",
      rcptTo: ["only@example.com"],
    });

    assert.isTrue(singleResult.ok);

    if (singleResult.ok) {
      assert.strictEqual(singleResult.value.payload.to, "only@example.com");
      assert.strictEqual(singleResult.value.payload.cc, undefined);
      assert.strictEqual(singleResult.value.payload.bcc, undefined);
    }

    const multiResult = parseSmtpMessage(toBytes(raw), {
      mailFrom: "noreply@acme.example",
      rcptTo: ["first@example.com", "second@example.com"],
    });

    assert.isFalse(multiResult.ok);

    if (!multiResult.ok) {
      assert.strictEqual(multiResult.error.code, 554);
      assert.strictEqual(multiResult.error.enhancedCode, "5.6.0");
      assert.strictEqual(
        multiResult.error.detail,
        "Multiple BCC recipients require at least one visible To or Cc recipient"
      );
    }
  });

  it("keeps only allowlisted threading/entity headers and drops all arbitrary headers", () => {
    const raw = [
      "From: noreply@acme.example",
      "To: ada@example.com",
      "Subject: Thread reply",
      "in-reply-to: <msg-1@acme.example>",
      "References: <msg-0@acme.example> <msg-1@acme.example>",
      "x-entity-ref-id: order-9921",
      "X-Mailer: WordPress 6.8",
      "X-Mailquilt-Feedback: forged-token",
      "List-Unsubscribe: <https://evil.example/unsub>",
      "X-Custom-Noise: drop-me",
      "",
      "Reply body",
    ].join("\r\n");

    const parsed = parseSmtpMessage(toBytes(raw), {
      mailFrom: "noreply@acme.example",
      rcptTo: ["ada@example.com"],
    });

    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.deepStrictEqual(parsed.value.payload.headers, {
      "In-Reply-To": "<msg-1@acme.example>",
      References: "<msg-0@acme.example> <msg-1@acme.example>",
      "X-Entity-Ref-ID": "order-9921",
    });
  });

  it("decodes RFC 2047 ISO-8859-1 and UTF-8 encoded words and rejects RFC 2047 CRLF header injection", () => {
    assert.strictEqual(
      decodeRfc2047("=?ISO-8859-1?Q?Caf=E9?= =?UTF-8?B?IENyw6htZQ==?="),
      "Café Crème"
    );

    const injectedSubject = [
      "From: noreply@acme.example",
      "To: ada@example.com",
      "Subject: =?UTF-8?Q?Hello=0D=0ABcc:_evil@attacker.example?=",
      "",
      "Body",
    ].join("\r\n");

    const subjectResult = parseSmtpMessage(toBytes(injectedSubject), {
      mailFrom: "noreply@acme.example",
      rcptTo: ["ada@example.com"],
    });

    assert.isFalse(subjectResult.ok);

    if (!subjectResult.ok) {
      assert.strictEqual(subjectResult.error.code, 554);
    }

    const injectedHeader = [
      "From: noreply@acme.example",
      "To: ada@example.com",
      "Subject: Normal",
      "X-Entity-Ref-ID: =?UTF-8?Q?id-1=0D=0AX-Injected:_yes?=",
      "",
      "Body",
    ].join("\r\n");

    const headerResult = parseSmtpMessage(toBytes(injectedHeader), {
      mailFrom: "noreply@acme.example",
      rcptTo: ["ada@example.com"],
    });

    assert.isFalse(headerResult.ok);

    if (!headerResult.ok) {
      assert.strictEqual(headerResult.error.code, 554);
    }
  });

  it("enforces MIME nesting depth, part count, header block size, recipient cap, and executable/traversal attachment blocks", () => {
    let nested = "Content-Type: text/plain\r\n\r\nDeep body";

    for (let d = MAX_MIME_DEPTH; d >= 0; d -= 1) {
      const boundary = `b-${d}`;

      nested = [
        `Content-Type: multipart/mixed; boundary="${boundary}"`,
        "",
        `--${boundary}`,
        nested,
        `--${boundary}--`,
      ].join("\r\n");
    }

    const deepRaw = `From: a@acme.example\r\nTo: b@example.com\r\nSubject: Deep\r\n${nested}`;

    const deepResult = parseSmtpMessage(toBytes(deepRaw), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(deepResult.ok);

    if (!deepResult.ok) {
      assert.strictEqual(deepResult.error.code, 554);
    }

    const manyPartsLines = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Many parts",
      'Content-Type: multipart/mixed; boundary="many"',
      "",
    ];

    for (let i = 0; i <= MAX_MIME_PARTS; i += 1) {
      manyPartsLines.push(
        "--many",
        "Content-Type: text/plain",
        "",
        `Part ${i}`
      );
    }

    manyPartsLines.push("--many--");

    const manyPartsResult = parseSmtpMessage(
      toBytes(manyPartsLines.join("\r\n")),
      {
        mailFrom: "a@acme.example",
        rcptTo: ["b@example.com"],
      }
    );

    assert.isFalse(manyPartsResult.ok);

    if (!manyPartsResult.ok) {
      assert.strictEqual(manyPartsResult.error.code, 554);
    }

    const hugeHeader = `From: a@acme.example\r\nTo: b@example.com\r\nSubject: Big\r\nX-Pad: ${"a".repeat(MAX_HEADER_BLOCK_BYTES + 100)}\r\n\r\nHi`;

    const hugeHeaderResult = parseSmtpMessage(toBytes(hugeHeader), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(hugeHeaderResult.ok);

    if (!hugeHeaderResult.ok) {
      assert.strictEqual(hugeHeaderResult.error.code, 554);
    }

    const tooManyRecipients = Array.from(
      { length: MAX_SMTP_RELAY_RECIPIENTS + 1 },
      (_, idx) => `user${idx}@example.com`
    );

    const recipientResult = parseSmtpMessage(
      toBytes("From: a@acme.example\r\nSubject: Many\r\n\r\nHi"),
      {
        mailFrom: "a@acme.example",
        rcptTo: tooManyRecipients,
      }
    );

    assert.isFalse(recipientResult.ok);

    if (!recipientResult.ok) {
      assert.strictEqual(recipientResult.error.code, 550);
    }

    const exeRaw = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Exe blocked",
      'Content-Type: multipart/mixed; boundary="exe"',
      "",
      "--exe",
      "Content-Type: text/plain",
      "",
      "See attached",
      "--exe",
      "Content-Type: application/x-msdownload",
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: attachment; filename="setup.exe"',
      "",
      Buffer.from("MZ").toString("base64"),
      "--exe--",
    ].join("\r\n");

    const exeResult = parseSmtpMessage(toBytes(exeRaw), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(exeResult.ok);

    if (!exeResult.ok) {
      assert.strictEqual(exeResult.error.code, 554);
    }

    const traversalRaw = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Traversal blocked",
      'Content-Type: multipart/mixed; boundary="trav"',
      "",
      "--trav",
      "Content-Type: text/plain",
      "",
      "Body",
      "--trav",
      "Content-Type: text/csv",
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: attachment; filename="../../etc/passwd"',
      "",
      Buffer.from("a,b\n1,2").toString("base64"),
      "--trav--",
    ].join("\r\n");

    const traversalResult = parseSmtpMessage(toBytes(traversalRaw), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(traversalResult.ok);

    if (!traversalResult.ok) {
      assert.strictEqual(traversalResult.error.code, 554);
    }
  });

  it("rejects malformed base64, missing multipart boundaries, unsupported encodings, and oversized HTML", () => {
    const badBase64 = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Bad b64",
      "Content-Type: text/plain",
      "Content-Transfer-Encoding: base64",
      "",
      "!!!not-valid-base64!!!",
    ].join("\r\n");

    assert.isFalse(
      parseSmtpMessage(toBytes(badBase64), {
        mailFrom: "a@acme.example",
        rcptTo: ["b@example.com"],
      }).ok
    );

    const missingBoundary = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: No boundary",
      "Content-Type: multipart/alternative",
      "",
      "Hi",
    ].join("\r\n");

    assert.isFalse(
      parseSmtpMessage(toBytes(missingBoundary), {
        mailFrom: "a@acme.example",
        rcptTo: ["b@example.com"],
      }).ok
    );

    const badEncoding = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Bad encoding",
      "Content-Type: text/plain",
      "Content-Transfer-Encoding: x-uuencode",
      "",
      "Hi",
    ].join("\r\n");

    assert.isFalse(
      parseSmtpMessage(toBytes(badEncoding), {
        mailFrom: "a@acme.example",
        rcptTo: ["b@example.com"],
      }).ok
    );

    const oversizedHtml = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Huge HTML",
      "Content-Type: text/html; charset=utf-8",
      "",
      `<p>${"x".repeat(270 * 1024)}</p>`,
    ].join("\r\n");

    const htmlResult = parseSmtpMessage(toBytes(oversizedHtml), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(htmlResult.ok);

    if (!htmlResult.ok) {
      assert.strictEqual(htmlResult.error.code, 552);
    }
  });

  it("rejects oversized text/plain parts (>256 KiB) with 552 5.3.4 even when text/html is also present", () => {
    const raw = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Huge plain text with small HTML",
      'Content-Type: multipart/alternative; boundary="alt-huge"',
      "",
      "--alt-huge",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "P".repeat(1024 * 1024),
      "--alt-huge",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>Hi!</p>!",
      "--alt-huge--",
    ].join("\r\n");

    const parsed = parseSmtpMessage(toBytes(raw), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(parsed.ok);

    if (!parsed.ok) {
      assert.strictEqual(parsed.error.code, 552);
      assert.strictEqual(parsed.error.enhancedCode, "5.3.4");
      assert.strictEqual(
        parsed.error.detail,
        "Message plain-text body exceeds 256 KiB limit"
      );
    }
  });

  it("avoids multipart closing-boundary prefix collisions and rejects missing closing boundaries with 554", () => {
    const prefixCollisionRaw = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Prefix boundary safety",
      'Content-Type: multipart/mixed; boundary="bound"',
      "",
      "--bound",
      'Content-Type: multipart/alternative; boundary="bound--inner"',
      "",
      "--bound--inner",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Inner plain",
      "--bound--inner",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>Inner html</p>",
      "--bound--inner--",
      "--bound",
      "Content-Type: application/pdf",
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: attachment; filename="after.pdf"',
      "",
      Buffer.from("%PDF-after", "utf-8").toString("base64"),
      "--bound--   ",
    ].join("\r\n");

    const collisionResult = parseSmtpMessage(toBytes(prefixCollisionRaw), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isTrue(collisionResult.ok);

    if (collisionResult.ok) {
      assert.strictEqual(collisionResult.value.text, "Inner plain");
      assert.strictEqual(
        collisionResult.value.payload.html,
        "<p>Inner html</p>"
      );
      assert.strictEqual(collisionResult.value.payload.attachments?.length, 1);
      assert.strictEqual(
        collisionResult.value.payload.attachments?.[0]?.filename,
        "after.pdf"
      );
    }

    const missingClosingRaw = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Missing closing boundary",
      'Content-Type: multipart/alternative; boundary="unclosed"',
      "",
      "--unclosed",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "First part",
      "--unclosed",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>Second part without closing marker</p>",
    ].join("\r\n");

    const missingResult = parseSmtpMessage(toBytes(missingClosingRaw), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(missingResult.ok);

    if (!missingResult.ok) {
      assert.strictEqual(missingResult.error.code, 554);
      assert.strictEqual(missingResult.error.enhancedCode, "5.6.0");
    }
  });

  it("accepts a multipart message at MAX_MIME_PARTS and aborts boundary-flooded payloads immediately without waiting for a closing boundary", () => {
    const maxAllowedChildCount = MAX_MIME_PARTS - 1;

    const atLimitLines = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Exact part limit",
      'Content-Type: multipart/mixed; boundary="limit"',
      "",
    ];

    for (let i = 0; i < maxAllowedChildCount; i += 1) {
      atLimitLines.push(
        "--limit",
        "Content-Type: text/plain; charset=utf-8",
        "",
        `Part ${i}`
      );
    }

    atLimitLines.push("--limit--");

    const atLimitResult = parseSmtpMessage(toBytes(atLimitLines.join("\r\n")), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isTrue(atLimitResult.ok);

    const floodedParts = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Boundary flood",
      'Content-Type: multipart/mixed; boundary="flood"',
      "",
      ...Array.from(
        { length: 5000 },
        (_, i) => `--flood\r\nContent-Type: text/plain\r\n\r\n${i}`
      ),
    ].join("\r\n");

    const floodedResult = parseSmtpMessage(toBytes(floodedParts), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(floodedResult.ok);

    if (!floodedResult.ok) {
      assert.strictEqual(floodedResult.error.code, 554);
      assert.strictEqual(floodedResult.error.enhancedCode, "5.6.0");
      assert.strictEqual(
        floodedResult.error.detail,
        "Too many MIME parts in message"
      );
    }

    const floodedEmpty = [
      "From: a@acme.example",
      "To: b@example.com",
      "Subject: Adjacent empty boundary flood",
      'Content-Type: multipart/mixed; boundary="e"',
      "",
      "--e\r\n".repeat(50_000),
    ].join("\r\n");

    const floodedEmptyResult = parseSmtpMessage(toBytes(floodedEmpty), {
      mailFrom: "a@acme.example",
      rcptTo: ["b@example.com"],
    });

    assert.isFalse(floodedEmptyResult.ok);

    if (!floodedEmptyResult.ok) {
      assert.strictEqual(floodedEmptyResult.error.code, 554);
      assert.strictEqual(floodedEmptyResult.error.enhancedCode, "5.6.0");
      assert.strictEqual(
        floodedEmptyResult.error.detail,
        "Too many MIME parts in message"
      );
    }
  });

  it("decodes raw RFC 6532 UTF-8 headers without mojibake and short-circuits malformed RFC 2047 tokens", () => {
    const rawUtf8 = [
      'From: "René Müller" <noreply@acme.example>',
      "To: ada@example.com",
      "Subject: Facture René — 日本語",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Body text",
    ].join("\r\n");

    const parsed = parseSmtpMessage(toBytes(rawUtf8), {
      mailFrom: "noreply@acme.example",
      rcptTo: ["ada@example.com"],
    });

    assert.isTrue(parsed.ok);

    if (parsed.ok) {
      assert.strictEqual(parsed.value.payload.fromName, "René Müller");
      assert.strictEqual(parsed.value.payload.subject, "Facture René — 日本語");
    }

    const unclosed = "=?UTF-8?Q?".repeat(4000);

    assert.strictEqual(decodeRfc2047(unclosed), unclosed);

    const trailingCloser = `${"=?UTF-8?Q?bad ".repeat(2000)}?=`;

    assert.strictEqual(decodeRfc2047(trailingCloser), trailingCloser);
  });
});
