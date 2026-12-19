import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  encodeTypeId,
  EventIdSchema,
  IncomingWebhookIdSchema,
  IncomingWebhookSampleIdSchema,
  newAutomationId,
  newAutomationRunId,
  newAutomationVersionId,
  newEventId,
  newIncomingWebhookId,
  newIncomingWebhookSampleId,
  newOrganizationId,
  newSegmentId,
  newTagId,
  newTransactionalMessageId,
  OrganizationIdSchema,
  SegmentIdSchema,
  TagIdSchema,
  TransactionalMessageIdSchema,
} from "./ids.ts";

const isAutomationId = Schema.is(AutomationIdSchema);
const isAutomationVersionId = Schema.is(AutomationVersionIdSchema);
const isAutomationRunId = Schema.is(AutomationRunIdSchema);
const isEventId = Schema.is(EventIdSchema);
const isIncomingWebhookId = Schema.is(IncomingWebhookIdSchema);
const isIncomingWebhookSampleId = Schema.is(IncomingWebhookSampleIdSchema);
const isOrganizationId = Schema.is(OrganizationIdSchema);
const isSegmentId = Schema.is(SegmentIdSchema);
const isTagId = Schema.is(TagIdSchema);
const isTransactionalMessageId = Schema.is(TransactionalMessageIdSchema);

describe("prefixed IDs", () => {
  it("encodes a UUID as the TypeID specification's valid-uuidv7 case", () => {
    const uuid = Uint8Array.from(
      "01890a5dac96774bbcceb302099a8057".match(/../gu) ?? [],
      (byte) => Number.parseInt(byte, 16)
    );

    assert.strictEqual(
      encodeTypeId("prefix", uuid),
      "prefix_01h455vb4pex5vsknk084sn02q"
    );
  });

  it.effect("sorts a later Organization ID after an earlier one", () =>
    Effect.gen(function* laterSortsAfter() {
      const earlier = yield* newOrganizationId;
      yield* TestClock.adjust("1 millis");
      const later = yield* newOrganizationId;

      assert.isTrue(isOrganizationId(earlier));
      assert.isTrue(isOrganizationId(later));
      assert.isTrue(earlier < later);
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto))
  );

  it("rejects byte arrays whose length is not 16 bytes", () => {
    assert.throws(() => encodeTypeId("org", new Uint8Array(15)), RangeError);
    assert.throws(() => encodeTypeId("org", new Uint8Array(17)), RangeError);
  });

  it("accepts only the Organization prefix as an Organization ID", () => {
    assert.isTrue(isOrganizationId("org_01h455vb4pex5vsknk084sn02q"));
    assert.isFalse(isOrganizationId("mem_01h455vb4pex5vsknk084sn02q"));
    assert.isFalse(isOrganizationId("org_81h455vb4pex5vsknk084sn02q"));
  });

  it.effect("generates and validates Tag IDs with the tag_ prefix", () =>
    Effect.gen(function* tagIds() {
      const id = yield* newTagId;

      assert.isTrue(isTagId(id));
      assert.isTrue(id.startsWith("tag_"));
      assert.isFalse(isTagId("lst_01h455vb4pex5vsknk084sn02q"));
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto))
  );

  it.effect("generates and validates Segment IDs with the seg_ prefix", () =>
    Effect.gen(function* segmentIds() {
      const id = yield* newSegmentId;

      assert.isTrue(isSegmentId(id));
      assert.isTrue(id.startsWith("seg_"));
      assert.isFalse(isSegmentId("lst_01h455vb4pex5vsknk084sn02q"));
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto))
  );

  it.effect(
    "generates and validates Transactional Message IDs with the trx_ prefix",
    () =>
      Effect.gen(function* transactionalIds() {
        const id = yield* newTransactionalMessageId;

        assert.isTrue(isTransactionalMessageId(id));
        assert.isTrue(id.startsWith("trx_"));
        assert.isFalse(
          isTransactionalMessageId("cmp_01h455vb4pex5vsknk084sn02q")
        );
      }).pipe(Effect.provide(SecureRandom.layerWebCrypto))
  );

  it.effect("generates and validates Event IDs with the evt_ prefix", () =>
    Effect.gen(function* eventIds() {
      const earlier = yield* newEventId;
      yield* TestClock.adjust("1 millis");
      const later = yield* newEventId;

      assert.isTrue(isEventId(earlier));
      assert.isTrue(isEventId(later));
      assert.isTrue(earlier.startsWith("evt_"));
      assert.isTrue(earlier < later);
      assert.isFalse(isEventId("cnt_01h455vb4pex5vsknk084sn02q"));
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto))
  );

  it.effect(
    "generates and validates Incoming Webhook IDs with whk_ and whs_ prefixes",
    () =>
      Effect.gen(function* incomingWebhookIds() {
        const earlier = yield* newIncomingWebhookId;
        yield* TestClock.adjust("1 millis");
        const later = yield* newIncomingWebhookId;
        const sample = yield* newIncomingWebhookSampleId;

        assert.isTrue(isIncomingWebhookId(earlier));
        assert.isTrue(isIncomingWebhookId(later));
        assert.isTrue(earlier.startsWith("whk_"));
        assert.isTrue(earlier < later);
        assert.isFalse(isIncomingWebhookId("whs_01h455vb4pex5vsknk084sn02q"));

        assert.isTrue(isIncomingWebhookSampleId(sample));
        assert.isTrue(sample.startsWith("whs_"));
        assert.isFalse(
          isIncomingWebhookSampleId("whk_01h455vb4pex5vsknk084sn02q")
        );
      }).pipe(Effect.provide(SecureRandom.layerWebCrypto))
  );

  it.effect(
    "generates and validates Automation, Version, and Run IDs with aut_, auv_, and aur_ prefixes",
    () =>
      Effect.gen(function* automationIds() {
        const autoId = yield* newAutomationId;
        const versionId = yield* newAutomationVersionId;
        const runEarlier = yield* newAutomationRunId;
        yield* TestClock.adjust("1 millis");
        const runLater = yield* newAutomationRunId;

        assert.isTrue(isAutomationId(autoId));
        assert.isTrue(autoId.startsWith("aut_"));
        assert.isFalse(isAutomationId(versionId));

        assert.isTrue(isAutomationVersionId(versionId));
        assert.isTrue(versionId.startsWith("auv_"));
        assert.isFalse(isAutomationVersionId(runEarlier));

        assert.isTrue(isAutomationRunId(runEarlier));
        assert.isTrue(isAutomationRunId(runLater));
        assert.isTrue(runEarlier.startsWith("aur_"));
        assert.isTrue(runEarlier < runLater);
        assert.isFalse(isAutomationRunId(autoId));
      }).pipe(Effect.provide(SecureRandom.layerWebCrypto))
  );
});
