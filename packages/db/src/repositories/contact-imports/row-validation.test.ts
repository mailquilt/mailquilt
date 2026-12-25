import { assert, describe, it } from "@effect/vitest";
import type { ImportEmailEvaluationOutcome } from "@repo/core";
import type { ContactImportMapping } from "@repo/domain";

import {
  mergeBuiltInWithExistingVendorFlags,
  validateBatchRows,
} from "./row-validation.ts";

const MAPPING: ContactImportMapping = {
  attributesColumn: null,
  emailColumn: 0,
  fields: {},
  tagsColumn: null,
};

describe("contact import row validation precedence and hygiene flags", () => {
  it("enforces monotonic consent precedence and preserves hasAddressCheck across merged duplicate rows", () => {
    const outcomes = new Map<string, ImportEmailEvaluationOutcome>([
      [
        "ada@example.com",
        {
          flags: ["role"],
          status: "allowed",
          verification: undefined,
        },
      ],
    ]);

    const result = validateBatchRows(
      [
        {
          disposition: "unsubscribed",
          rowNumber: 1,
          values: ["ada@example.com"],
        },
        {
          disposition: "subscribed",
          rowNumber: 2,
          values: ["ADA@example.com"],
        },
      ],
      MAPPING,
      "csv",
      new Map(),
      outcomes
    );

    const merged = result.mergedByLowerEmail.get("ada@example.com");

    assert.isDefined(merged);
    assert.strictEqual(merged?.disposition, "unsubscribed");
    assert.isTrue(merged?.hasAddressCheck);
    assert.deepStrictEqual(merged?.addressFlags, ["role"]);
  });

  it("escalates merged contact disposition to complaint/hard_bounce when suppression rows follow subscribed rows", () => {
    const result = validateBatchRows(
      [
        {
          disposition: "subscribed",
          rowNumber: 1,
          values: ["bob@example.com"],
        },
        {
          disposition: "hard_bounce",
          rowNumber: 2,
          values: ["bob@example.com"],
        },
        {
          disposition: "complaint",
          rowNumber: 3,
          values: ["BOB@example.com"],
        },
      ],
      MAPPING,
      "csv",
      new Map(),
      new Map()
    );

    const merged = result.mergedByLowerEmail.get("bob@example.com");
    const suppression = result.suppressionsByLowerEmail.get("bob@example.com");

    assert.strictEqual(merged?.disposition, "complaint");
    assert.strictEqual(suppression?.reason, "complaint");
  });

  it("keeps existing vendor flags while replacing built-in flags", () => {
    const merged = mergeBuiltInWithExistingVendorFlags(
      ["disposable"],
      ["role", "vendor-catch-all", "vendor-unknown"]
    );

    assert.deepStrictEqual(merged, [
      "disposable",
      "vendor-catch-all",
      "vendor-unknown",
    ]);
  });

  it("does not mark unsubscribed-only rows as hasAddressCheck", () => {
    const result = validateBatchRows(
      [
        {
          disposition: "unsubscribed",
          rowNumber: 1,
          values: ["carol@example.com"],
        },
      ],
      MAPPING,
      "csv",
      new Map(),
      new Map()
    );

    const merged = result.mergedByLowerEmail.get("carol@example.com");

    assert.isDefined(merged);
    assert.isFalse(merged?.hasAddressCheck);
  });
});
