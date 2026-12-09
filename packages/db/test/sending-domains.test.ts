import { assert, describe, it } from "@effect/vitest";
import { SendingDomainCheck } from "@repo/domain";
import { DateTime, Effect, Schema } from "effect";

import { decodeSendingDomainCheckJson } from "../src/sending-domains.ts";

const encodeApiCheck = Schema.encodeEffect(
  Schema.toCodecJson(SendingDomainCheck)
);

describe("decoding stored SendingDomainCheck JSONB payloads", () => {
  it.effect(
    "defaults pre-existing rows without dnsZoneApex to null and keeps the key on encode",
    () =>
      Effect.gen(function* preExistingRow() {
        const legacyRow = {
          checkedAt: "2026-11-27T10:00:00.000Z",
          dkim: [
            {
              name: "s1._domainkey.news.example.com",
              problem: "missing",
              selector: "s1",
              status: "fail",
            },
          ],
          dmarc: {
            name: "_dmarc.news.example.com",
            policy: null,
            problem: "missing",
            record: null,
            status: "fail",
          },
          dnsHost: "cloudflare",
          returnPath: null,
          spf: {
            name: "news.example.com",
            problem: "missing",
            record: null,
            status: "warn",
          },
          status: "blocked",
        };

        const decoded = yield* decodeSendingDomainCheckJson(legacyRow);

        assert.strictEqual(decoded.dnsHost, "cloudflare");
        assert.strictEqual(decoded.dnsZoneApex, null);
        assert.deepStrictEqual(
          decoded.checkedAt,
          DateTime.makeUnsafe("2026-11-27T10:00:00.000Z")
        );

        const encoded = yield* encodeApiCheck(decoded);

        assert.include(JSON.stringify(encoded), '"dnsZoneApex":null');
      })
  );

  it.effect("preserves dnsZoneApex when stored on the row", () =>
    Effect.gen(function* storedZoneApex() {
      const decoded = yield* decodeSendingDomainCheckJson({
        checkedAt: "2026-11-27T10:00:00.000Z",
        dkim: [
          {
            name: "s1._domainkey.news.example.com",
            problem: null,
            selector: "s1",
            status: "pass",
          },
        ],
        dmarc: {
          name: "_dmarc.example.com",
          policy: "reject",
          problem: null,
          record: "v=DMARC1; p=reject",
          status: "pass",
        },
        dnsHost: "cloudflare",
        dnsZoneApex: "example.com",
        returnPath: null,
        spf: {
          name: "news.example.com",
          problem: null,
          record: "v=spf1 -all",
          status: "pass",
        },
        status: "ready",
      });

      assert.strictEqual(decoded.dnsZoneApex, "example.com");
    })
  );
});
