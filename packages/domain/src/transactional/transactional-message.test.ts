import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  MAX_TRANSACTIONAL_VARIABLE_ARRAY_LENGTH,
  MAX_TRANSACTIONAL_VARIABLE_DEPTH,
  MAX_TRANSACTIONAL_VARIABLE_TOTAL_NODES,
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
