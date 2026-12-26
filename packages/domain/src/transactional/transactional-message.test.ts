import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import { TransactionalBodyRetentionDays } from "../organizations/organization.ts";
import {
  decodedBase64ByteLength,
  isAllowedTransactionalHeaderName,
  MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH,
  MAX_TRANSACTIONAL_VARIABLE_DEPTH,
  MAX_TRANSACTIONAL_VARIABLE_TOTAL_NODES,
  normalizeTransactionalAttachments,
  normalizeTransactionalRecipients,
  SendTransactionalBatchInput,
  SendTransactionalMessageInput,
} from "./transactional-message.ts";

const decode = Schema.decodeUnknownSync(SendTransactionalMessageInput);

const basePayload = {
  html: "<p>Receipt</p>",
  subject: "Your receipt",
  to: "ada@example.com",
} as const;

describe("TransactionalVariables nested schema", () => {
  it("accepts structured nested objects and arrays up to depth 4 for receipts and digests", () => {
    const parsed = decode({
      ...basePayload,
      variables: {
        customer: { name: "Ada", tier: "pro" },
        items: [
          { name: "Pro Plan", price: 49.5, qty: 1, tags: ["monthly"] },
          { name: "Dedicated IP", price: 25, qty: 2, tags: [] },
        ],
        order: {
          id: "ORD-42",
          items: [{ name: "Widget", price: 10 }],
        },
        paid: true,
        refunded_at: null,
      },
    });

    assert.isDefined(parsed.variables);
  });

  it("rejects nesting deeper than MAX_TRANSACTIONAL_VARIABLE_DEPTH", () => {
    assert.strictEqual(MAX_TRANSACTIONAL_VARIABLE_DEPTH, 4);

    assert.throws(() =>
      decode({
        ...basePayload,
        variables: {
          a: { b: { c: { d: { e: "too-deep" } } } },
        },
      })
    );

    assert.throws(() =>
      decode({
        ...basePayload,
        variables: {
          order: { items: [{ meta: { code: "too-deep" } }] },
        },
      })
    );
  });

  it("rejects arrays longer than MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH", () => {
    assert.strictEqual(MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH, 100);

    const exactMax = Array.from({ length: 100 }, (_, i) => i);
    const parsed = decode({ ...basePayload, variables: { items: exactMax } });

    assert.isDefined(parsed.variables);

    const overMax = Array.from({ length: 101 }, (_, i) => i);

    assert.throws(() =>
      decode({ ...basePayload, variables: { items: overMax } })
    );
  });

  it("rejects prototype keys, NUL characters, non-finite numbers, oversized JSON, and excessive total keys", () => {
    for (const badVars of [
      { constructor: "bad" },
      { prototype: "bad" },
      { nested: { constructor: "bad" } },
      { items: [{ "bad\0key": "x" }] },
      { items: [{ name: "bad\0val" }] },
      { items: [{ price: Number.NaN }] },
      { items: [{ price: Number.POSITIVE_INFINITY }] },
      { huge: "x".repeat(4097) },
      { big: Array.from({ length: 20 }, () => "x".repeat(4000)) },
    ]) {
      assert.throws(() =>
        decode({
          ...basePayload,
          variables: badVars,
        })
      );
    }

    const tooManyTotalKeys = Array.from({ length: 50 }, () =>
      Object.fromEntries(Array.from({ length: 45 }, (_, k) => [`k_${k}`, k]))
    );

    assert.throws(() =>
      decode({
        ...basePayload,
        variables: { rows: tooManyTotalKeys },
      })
    );

    assert.strictEqual(MAX_TRANSACTIONAL_VARIABLE_TOTAL_NODES, 10_000);

    const denseRow = Array.from({ length: 100 }, () => 1);
    const denseMatrix = Array.from({ length: 100 }, () => [...denseRow]);

    assert.throws(() =>
      decode({
        ...basePayload,
        variables: { matrix: denseMatrix },
      })
    );
  });

  it("rejects parsed __proto__ own properties and handles null-prototype objects safely", () => {
    const parsedProto: unknown = JSON.parse('{"__proto__":{"polluted":true}}');

    assert.throws(() =>
      decode({
        ...basePayload,
        variables: parsedProto,
      })
    );

    const nullProtoValid = Object.assign(Object.create(null), {
      customer: { name: "Ada" },
    });

    const decodedNullProto = decode({
      ...basePayload,
      variables: nullProtoValid,
    });

    assert.isDefined(decodedNullProto.variables);

    const nullProtoBad = Object.create(null);

    Object.defineProperty(nullProtoBad, "__proto__", {
      configurable: true,
      enumerable: true,
      value: { polluted: true },
      writable: true,
    });

    assert.throws(() =>
      decode({
        ...basePayload,
        variables: nullProtoBad,
      })
    );
  });
});

describe("Transactional parity schemas (attachments, cc/bcc, headers, batch, retention)", () => {
  const sampleBase64 = "aGVsbG8gd29ybGQ=";

  it("validates attachments, inline CIDs, filenames, MIME blocklist, and total decoded size", () => {
    assert.strictEqual(decodedBase64ByteLength(sampleBase64), 11);

    const parsed = decode({
      ...basePayload,
      attachments: [
        {
          contentBase64: sampleBase64,
          contentType: "APPLICATION/PDF",
          filename: "invoice-42.pdf",
        },
        {
          contentBase64: sampleBase64,
          contentId: "logo@acme.example",
          contentType: "image/png",
          disposition: "inline",
          filename: "logo.png",
        },
      ],
    });

    const normalized = normalizeTransactionalAttachments(parsed.attachments);

    assert.strictEqual(normalized.metadata.length, 2);
    assert.strictEqual(normalized.metadata[0]?.contentType, "application/pdf");
    assert.strictEqual(normalized.metadata[0]?.disposition, "attachment");
    assert.isNull(normalized.metadata[0]?.contentId);
    assert.strictEqual(normalized.metadata[0]?.sizeBytes, 11);
    assert.strictEqual(normalized.metadata[1]?.disposition, "inline");
    assert.strictEqual(normalized.metadata[1]?.contentId, "logo@acme.example");

    for (const badAttachment of [
      {
        contentBase64: sampleBase64,
        contentType: "application/pdf",
        filename: "../secret.pdf",
      },
      {
        contentBase64: sampleBase64,
        contentType: "application/pdf",
        filename: "dir/file.pdf",
      },
      {
        contentBase64: sampleBase64,
        contentType: "application/x-msdownload",
        filename: "setup.exe",
      },
      {
        contentBase64: sampleBase64,
        contentType: "image/png",
        disposition: "inline",
        filename: "missing-cid.png",
      },
      {
        contentBase64: sampleBase64,
        contentId: "unexpected-cid",
        contentType: "application/pdf",
        disposition: "attachment",
        filename: "unexpected-cid.pdf",
      },
      {
        contentBase64: "not valid base64!!!",
        contentType: "application/pdf",
        filename: "bad.pdf",
      },
    ]) {
      assert.throws(() =>
        decode({
          ...basePayload,
          attachments: [badAttachment],
        })
      );
    }

    assert.throws(() =>
      decode({
        ...basePayload,
        attachments: [
          {
            contentBase64: sampleBase64,
            contentId: "dup@acme.example",
            contentType: "image/png",
            disposition: "inline",
            filename: "a.png",
          },
          {
            contentBase64: sampleBase64,
            contentId: "DUP@acme.example",
            contentType: "image/png",
            disposition: "inline",
            filename: "b.png",
          },
        ],
      })
    );
  });

  it("enforces safe non-spoofing custom headers and rejects header injection", () => {
    assert.isTrue(isAllowedTransactionalHeaderName("In-Reply-To"));
    assert.isTrue(isAllowedTransactionalHeaderName("References"));
    assert.isTrue(isAllowedTransactionalHeaderName("X-Entity-Ref-ID"));
    assert.isTrue(isAllowedTransactionalHeaderName("X-Tenant-Order"));

    for (const forbidden of [
      "From",
      "To",
      "Cc",
      "Bcc",
      "Sender",
      "Return-Path",
      "Reply-To",
      "Subject",
      "MIME-Version",
      "Content-Type",
      "DKIM-Signature",
      "List-Unsubscribe",
      "List-Id",
      "X-Mailquilt-Feedback",
      "X-SES-Configuration-Set",
      "X-Mailgun-Tag",
      "X-PM-Message-Stream",
      "X-SG-EID",
      "X-SMTPAPI",
    ]) {
      assert.isFalse(
        isAllowedTransactionalHeaderName(forbidden),
        `Expected ${forbidden} to be rejected`
      );
    }

    const ok = decode({
      ...basePayload,
      headers: {
        "In-Reply-To": "<msg-1@example.com>",
        References: "<msg-0@example.com>",
        "X-Entity-Ref-ID": "order-123",
      },
    });

    assert.deepStrictEqual(ok.headers, {
      "In-Reply-To": "<msg-1@example.com>",
      References: "<msg-0@example.com>",
      "X-Entity-Ref-ID": "order-123",
    });

    assert.throws(() =>
      decode({
        ...basePayload,
        headers: { "X-Entity-Ref-ID": "line1\r\nBcc: evil@example.com" },
      })
    );
    assert.throws(() =>
      decode({
        ...basePayload,
        headers: { "X-Custom": "a", "x-custom": "b" },
      })
    );
  });

  it("enforces cc/bcc total recipient cap, deduplication, batch bounds, and 0-365 retention range", () => {
    const normalized = normalizeTransactionalRecipients(
      "Ada@example.com",
      ["ada@example.com", "cc1@example.com", "CC1@example.com"],
      ["cc1@example.com", "bcc1@example.com"]
    );

    assert.deepStrictEqual(normalized, {
      allRecipients: ["Ada@example.com", "cc1@example.com", "bcc1@example.com"],
      bcc: ["bcc1@example.com"],
      cc: ["cc1@example.com"],
    });

    const tooMany = Array.from({ length: 25 }, (_, i) => `u${i}@example.com`);

    assert.throws(() =>
      decode({
        ...basePayload,
        bcc: tooMany,
        cc: tooMany,
      })
    );

    const decodeBatch = Schema.decodeUnknownSync(SendTransactionalBatchInput);

    assert.throws(() => decodeBatch({ messages: [] }));
    assert.throws(() =>
      decodeBatch({
        messages: Array.from({ length: 101 }, () => basePayload),
      })
    );

    const decodeRetention = Schema.decodeUnknownSync(
      TransactionalBodyRetentionDays
    );

    assert.strictEqual(decodeRetention(0), 0);
    assert.strictEqual(decodeRetention(30), 30);
    assert.strictEqual(decodeRetention(365), 365);
    assert.throws(() => decodeRetention(-1));
    assert.throws(() => decodeRetention(366));
    assert.throws(() => decodeRetention(7.5));
  });
});
