import { createHash } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";

import {
  deliveryMatchedDetail,
  isDeliveryWaitAlreadyMatched,
} from "./v2-steps.ts";

const hashUrl = (url: string) =>
  createHash("sha256").update(url, "utf-8").digest("hex");

const emptyDelivery = {
  human_clicked_at: null,
  human_clicked_url_hashes: [],
  human_opened_at: null,
  opened_at: null,
};

describe(isDeliveryWaitAlreadyMatched, () => {
  it("matches clicked_step on any human click when url is null", () => {
    const condition = { kind: "clicked_step" as const, url: null };

    assert.isFalse(isDeliveryWaitAlreadyMatched(condition, emptyDelivery));
    assert.isTrue(
      isDeliveryWaitAlreadyMatched(condition, {
        ...emptyDelivery,
        human_clicked_at: new Date("2026-12-27T10:00:00Z"),
      })
    );
  });

  it("matches clicked_step only when the hashed target url was human-clicked", () => {
    const targetUrl = "https://example.com/offer";
    const condition = { kind: "clicked_step" as const, url: targetUrl };

    assert.isFalse(
      isDeliveryWaitAlreadyMatched(condition, {
        ...emptyDelivery,
        human_clicked_at: new Date("2026-12-27T10:00:00Z"),
        human_clicked_url_hashes: [hashUrl("https://example.com/other")],
      })
    );

    assert.isTrue(
      isDeliveryWaitAlreadyMatched(condition, {
        ...emptyDelivery,
        human_clicked_at: new Date("2026-12-27T10:00:00Z"),
        human_clicked_url_hashes: [hashUrl(targetUrl)],
      })
    );
  });

  it("matches clicked_step when the stored canonical hash omits UTM parameters", () => {
    const condition = {
      kind: "clicked_step" as const,
      url: "https://example.com/offer?b=2&utm_source=old&a=1#hero",
    };

    assert.isTrue(
      isDeliveryWaitAlreadyMatched(condition, {
        ...emptyDelivery,
        human_clicked_at: new Date("2026-12-27T10:00:00Z"),
        human_clicked_url_hashes: [
          hashUrl("https://example.com/offer?a=1&b=2"),
        ],
      })
    );
  });

  it("respects excludeMachineOpens for opened_step waits", () => {
    const machineOpenDelivery = {
      ...emptyDelivery,
      opened_at: new Date("2026-12-27T10:00:00Z"),
    };

    assert.isFalse(
      isDeliveryWaitAlreadyMatched(
        { excludeMachineOpens: true, kind: "opened_step" },
        machineOpenDelivery
      )
    );
    assert.isTrue(
      isDeliveryWaitAlreadyMatched(
        { excludeMachineOpens: false, kind: "opened_step" },
        machineOpenDelivery
      )
    );
    assert.isTrue(
      isDeliveryWaitAlreadyMatched(
        { excludeMachineOpens: true, kind: "opened_step" },
        {
          ...machineOpenDelivery,
          human_opened_at: new Date("2026-12-27T10:01:00Z"),
        }
      )
    );
  });
});

describe(deliveryMatchedDetail, () => {
  it("formats distinct details for opens, generic clicks, and url-scoped clicks", () => {
    assert.strictEqual(
      deliveryMatchedDetail("opened_step", null),
      "Matched: referenced email was opened."
    );
    assert.strictEqual(
      deliveryMatchedDetail("clicked_step", null),
      "Matched: verified human click on referenced email."
    );
    assert.strictEqual(
      deliveryMatchedDetail("clicked_step", "https://example.com/offer"),
      "Matched: verified human click on https://example.com/offer."
    );
  });
});
