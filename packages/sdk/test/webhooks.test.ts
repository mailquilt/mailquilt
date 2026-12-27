import { describe, expect, it } from "vitest";

import {
  MAILQUILT_WEBHOOK_HEADERS,
  paginateCursor,
  signOutboundWebhookPayload,
  signWebhookPayload,
  verifyOutboundWebhookSignature,
  verifyWebhookSignature,
} from "../src/index.ts";

const TEST_WEBHOOK_SECRET = "whsec_aaaa_aaaa_aaaa_1111";
const TEST_ROTATED_SECRET = "whsec_bbbb_bbbb_bbbb_2222";

describe("cursor pagination helper", () => {
  it("streams through next and nextCursor pages and stops on repeated cursor cycles", async () => {
    const seenNextCursors: (string | undefined)[] = [];

    const nextPages = new Map<
      string | undefined,
      { readonly items: readonly string[]; readonly next: string | null }
    >([
      [undefined, { items: ["a", "b"], next: "cur_1" }],
      ["cur_1", { items: ["c"], next: null }],
    ]);

    const collectedA: string[] = [];

    for await (const page of paginateCursor((cursor) => {
      seenNextCursors.push(cursor);

      return Promise.resolve(
        nextPages.get(cursor) ?? { items: [], next: null }
      );
    })) {
      collectedA.push(...page.items);
    }

    const collectedB: string[] = [];

    for await (const page of paginateCursor(
      (cursor) =>
        Promise.resolve(
          cursor === "start"
            ? { deliveries: ["d1"], nextCursor: "start" }
            : { deliveries: ["d2"], nextCursor: null }
        ),
      { initialCursor: "start" }
    )) {
      collectedB.push(...page.deliveries);
    }

    expect(() =>
      paginateCursor(() => Promise.resolve({ next: null }), { maxPages: 0 })
    ).toThrow("maxPages must be a positive integer");

    expect({
      collectedA,
      collectedB,
      seenNextCursors,
    }).toStrictEqual({
      collectedA: ["a", "b", "c"],
      collectedB: ["d1"],
      seenNextCursors: [undefined, "cur_1"],
    });
  });
});

describe("verifyWebhookSignature and signWebhookPayload", () => {
  it("verifies string, Uint8Array, ArrayBuffer, uppercase hex, rotated multiple v1 signatures, and split headers", async () => {
    const payload = JSON.stringify({
      data: { email: "ada@example.com" },
      event: "contact.subscribed",
      id: "owd_01h455vb4pex5vsknk084sn02q",
    });

    const timestampSeconds = 1_760_000_000;

    const signatureHeader = await signWebhookPayload({
      payload,
      secret: TEST_WEBHOOK_SECRET,
      timestampSeconds,
    });

    const rotatedSignatureHeader = await signOutboundWebhookPayload({
      payload,
      secret: TEST_ROTATED_SECRET,
      timestampSeconds,
    });

    const rotatedV1 = rotatedSignatureHeader.split(",")[1] ?? "";
    const combinedRotatedHeader = `${signatureHeader},${rotatedV1}`;

    const upperSignatureHeader = signatureHeader.replace(
      /v1=(?<hex>[0-9a-f]{64})/u,
      (_full, hex: string) => `v1=${hex.toUpperCase()}`
    );

    const payloadBytes = new TextEncoder().encode(payload);

    const [okString, okBytes, okBuffer, okUpper, okRotated, okSplit, okAlias] =
      await Promise.all([
        verifyWebhookSignature({
          nowSeconds: timestampSeconds + 30,
          payload,
          secret: TEST_WEBHOOK_SECRET,
          signatureHeader,
        }),
        verifyWebhookSignature({
          nowSeconds: timestampSeconds + 30,
          payload: payloadBytes,
          secret: TEST_WEBHOOK_SECRET,
          signatureHeader,
        }),
        verifyWebhookSignature({
          nowSeconds: timestampSeconds + 30,
          payload: payloadBytes.buffer,
          secret: TEST_WEBHOOK_SECRET,
          signatureHeader,
        }),
        verifyWebhookSignature({
          nowSeconds: timestampSeconds + 30,
          payload,
          secret: TEST_WEBHOOK_SECRET,
          signatureHeader: upperSignatureHeader,
        }),
        verifyWebhookSignature({
          nowSeconds: timestampSeconds + 30,
          payload,
          secret: TEST_ROTATED_SECRET,
          signatureHeader: combinedRotatedHeader,
        }),
        verifyWebhookSignature({
          nowSeconds: timestampSeconds + 10,
          payload,
          secret: TEST_WEBHOOK_SECRET,
          signatureHeader: signatureHeader.split(",")[1] ?? "",
          timestampHeader: String(timestampSeconds),
        }),
        verifyOutboundWebhookSignature({
          nowSeconds: timestampSeconds + 10,
          payload,
          secret: TEST_WEBHOOK_SECRET,
          signatureHeader,
        }),
      ]);

    expect({
      deliveryIdHeader: MAILQUILT_WEBHOOK_HEADERS.deliveryId,
      eventHeader: MAILQUILT_WEBHOOK_HEADERS.event,
      okAlias,
      okBuffer,
      okBytes,
      okRotated,
      okSplit,
      okString,
      okUpper,
      signatureHeaderName: MAILQUILT_WEBHOOK_HEADERS.signature,
    }).toStrictEqual({
      deliveryIdHeader: "x-mailquilt-delivery-id",
      eventHeader: "x-mailquilt-event",
      okAlias: { ok: true, timestampSeconds },
      okBuffer: { ok: true, timestampSeconds },
      okBytes: { ok: true, timestampSeconds },
      okRotated: { ok: true, timestampSeconds },
      okSplit: { ok: true, timestampSeconds },
      okString: { ok: true, timestampSeconds },
      okUpper: { ok: true, timestampSeconds },
      signatureHeaderName: "x-mailquilt-signature",
    });
  });

  it("rejects empty secret, negative/NaN tolerance, past & future skew, tampered body, and malformed headers", async () => {
    const payload = '{"event":"contact.unsubscribed"}';
    const timestampSeconds = 1_760_000_000;

    const signatureHeader = await signWebhookPayload({
      payload,
      secret: TEST_WEBHOOK_SECRET,
      timestampSeconds,
    });

    const v1Hex = (signatureHeader.split(",")[1] ?? "").slice(3);

    const [
      emptySecret,
      negTolerance,
      nanTolerance,
      pastExpired,
      futureSkewed,
      wrongSecret,
      tampered,
      missing,
      oddLengthHex,
      trailingComma,
      mismatchedTs,
    ] = await Promise.all([
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload,
        secret: "   ",
        signatureHeader,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload,
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader,
        toleranceSeconds: -1,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload,
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader,
        toleranceSeconds: Number.NaN,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds + 301,
        payload,
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader,
        toleranceSeconds: 300,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds - 301,
        payload,
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader,
        toleranceSeconds: 300,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload,
        secret: "whsec_wrong_secret_1111",
        signatureHeader,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload: '{"event":"contact.subscribed"}',
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload,
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader: null,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload,
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader: `t=${String(timestampSeconds)},v1=${v1Hex.slice(0, 63)}`,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload,
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader: `${signatureHeader},`,
      }),
      verifyWebhookSignature({
        nowSeconds: timestampSeconds,
        payload,
        secret: TEST_WEBHOOK_SECRET,
        signatureHeader,
        timestampHeader: String(timestampSeconds + 1),
      }),
    ]);

    expect({
      emptySecret,
      futureSkewed,
      mismatchedTs,
      missing,
      nanTolerance,
      negTolerance,
      oddLengthHex,
      pastExpired,
      tampered,
      trailingComma,
      wrongSecret,
    }).toStrictEqual({
      emptySecret: { ok: false, reason: "invalid_secret" },
      futureSkewed: { ok: false, reason: "expired" },
      mismatchedTs: { ok: false, reason: "invalid_format" },
      missing: { ok: false, reason: "missing_signature" },
      nanTolerance: { ok: false, reason: "invalid_tolerance" },
      negTolerance: { ok: false, reason: "invalid_tolerance" },
      oddLengthHex: { ok: false, reason: "invalid_format" },
      pastExpired: { ok: false, reason: "expired" },
      tampered: { ok: false, reason: "invalid_signature" },
      trailingComma: { ok: false, reason: "invalid_format" },
      wrongSecret: { ok: false, reason: "invalid_signature" },
    });
  });

  it("rejects millisecond (>12 digit) timestampSeconds in signWebhookPayload", async () => {
    await expect(
      signWebhookPayload({
        payload: '{"event":"contact.created"}',
        secret: TEST_WEBHOOK_SECRET,
        timestampSeconds: 1_760_000_000_000,
      })
    ).rejects.toThrow("at most 12 digits");
  });
});
