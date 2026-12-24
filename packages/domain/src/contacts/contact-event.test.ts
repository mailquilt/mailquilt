import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  EventIdempotencyKey,
  EventName,
  EventProperties,
  eventPropertiesBytes,
  MAX_EVENT_NAME_LENGTH,
  MAX_EVENT_PROPERTIES_BYTES,
  MAX_EVENT_PROPERTY_KEYS,
} from "./contact-event.ts";

const isEventName = Schema.is(EventName);
const isEventProperties = Schema.is(EventProperties);
const isIdempotencyKey = Schema.is(EventIdempotencyKey);

describe("Contact Event schemas", () => {
  it("accepts valid lowercase ASCII event names and rejects uppercase, spaces, empty, or over-length names", () => {
    assert.isTrue(isEventName("signed_up"));
    assert.isTrue(isEventName("order.placed-v2"));
    assert.isTrue(isEventName("a".repeat(MAX_EVENT_NAME_LENGTH)));

    assert.isFalse(isEventName(""));
    assert.isFalse(isEventName("Signed_Up"));
    assert.isFalse(isEventName("order placed"));
    assert.isFalse(isEventName("order/placed"));
    assert.isFalse(isEventName("a".repeat(MAX_EVENT_NAME_LENGTH + 1)));
  });

  it("validates shallow JSON properties with primitive values, max 32 keys, and max 4 KiB UTF-8 size", () => {
    assert.isTrue(isEventProperties({}));
    assert.isTrue(
      isEventProperties({
        active: true,
        amount: 49.95,
        coupon: null,
        plan: "pro",
      })
    );

    assert.isFalse(isEventProperties({ nested: { a: 1 } }));
    assert.isFalse(isEventProperties({ tags: ["vip"] }));
    assert.isFalse(isEventProperties({ amount: Number.NaN }));
    assert.isFalse(isEventProperties({ amount: Number.POSITIVE_INFINITY }));
    assert.isFalse(isEventProperties({ note: "bad\0value" }));
    assert.isFalse(isEventProperties({ "": "empty-key" }));
    assert.isFalse(isEventProperties({ constructor: "nope" }));
    assert.throws(() =>
      Schema.decodeUnknownSync(EventProperties)({ "": "empty-key" })
    );
    assert.throws(() =>
      Schema.decodeUnknownSync(EventProperties)({ constructor: "nope" })
    );

    const maxKeys = Object.fromEntries(
      Array.from({ length: MAX_EVENT_PROPERTY_KEYS }, (_, index) => [
        `k${index}`,
        index,
      ])
    );

    assert.isTrue(isEventProperties(maxKeys));
    assert.isFalse(isEventProperties({ ...maxKeys, extra: 1 }));

    const exactFitPayload = "x".repeat(MAX_EVENT_PROPERTIES_BYTES - 8);
    const exactFit = { a: exactFitPayload };

    assert.strictEqual(
      eventPropertiesBytes(exactFit),
      MAX_EVENT_PROPERTIES_BYTES
    );
    assert.isTrue(isEventProperties(exactFit));
    assert.isFalse(isEventProperties({ a: `${exactFitPayload}x` }));

    const multibyteOverflow = { a: "€".repeat(1400) };

    assert.isAbove(
      eventPropertiesBytes(multibyteOverflow),
      MAX_EVENT_PROPERTIES_BYTES
    );
    assert.isFalse(isEventProperties(multibyteOverflow));
  });

  it("validates idempotency keys as trimmed non-empty strings without NUL bytes", () => {
    assert.isTrue(isIdempotencyKey("order-12345"));
    assert.isFalse(isIdempotencyKey(""));
    assert.isFalse(isIdempotencyKey("   "));
    assert.isFalse(isIdempotencyKey("bad\0key"));
    assert.isFalse(isIdempotencyKey("k".repeat(256)));
  });
});
