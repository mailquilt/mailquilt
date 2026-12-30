import { assert, describe, it } from "@effect/vitest";
import type { ImportEmailEvaluationOutcome } from "@repo/core";
import type { ContactImportMapping } from "@repo/domain";

import {
  mergeBuiltInWithExistingVendorFlags,
  validateBatchRows,
} from "./row-validation.ts";
import type { FieldDefinition } from "./shared.ts";

const MAPPING: ContactImportMapping = {
  attributesColumn: null,
  emailColumn: 0,
  fields: {},
  tagsColumn: null,
};

const FIELD_MAPPING: ContactImportMapping = {
  attributesColumn: 3,
  emailColumn: 0,
  fields: {
    plan: 1,
    seats: 2,
  },
  tagsColumn: null,
};

const FIELD_DEFS = new Map<string, FieldDefinition>([
  ["plan", { id: "fld_plan", key: "plan", type: "text" }],
  ["seats", { id: "fld_seats", key: "seats", type: "number" }],
]);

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

  it("records suppression rows separately without overwriting consent disposition on duplicate rows", () => {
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

    assert.strictEqual(merged?.disposition, "subscribed");
    assert.strictEqual(suppression?.reason, "complaint");
  });

  it("preserves unsubscribed and opted_out dispositions alongside hard_bounce and complaint suppressions in the same batch", () => {
    const result = validateBatchRows(
      [
        {
          disposition: "unsubscribed",
          rowNumber: 1,
          values: ["unsub@example.com"],
        },
        {
          disposition: "hard_bounce",
          rowNumber: 2,
          values: ["unsub@example.com"],
        },
        {
          disposition: "complaint",
          rowNumber: 3,
          values: ["optout@example.com"],
        },
        {
          disposition: "opted_out",
          rowNumber: 4,
          values: ["optout@example.com"],
        },
      ],
      MAPPING,
      "csv",
      new Map(),
      new Map()
    );

    assert.strictEqual(
      result.mergedByLowerEmail.get("unsub@example.com")?.disposition,
      "unsubscribed"
    );
    assert.strictEqual(
      result.suppressionsByLowerEmail.get("unsub@example.com")?.reason,
      "hard-bounce"
    );
    assert.strictEqual(
      result.mergedByLowerEmail.get("optout@example.com")?.disposition,
      "opted_out"
    );
    assert.strictEqual(
      result.suppressionsByLowerEmail.get("optout@example.com")?.reason,
      "complaint"
    );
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

  it("never drops opted_out or unsubscribed rows when mapped custom fields or listmonk attributes fail validation", () => {
    const result = validateBatchRows(
      [
        {
          disposition: "opted_out",
          rowNumber: 1,
          values: ["optout@example.com", "enterprise", "not-a-number", ""],
        },
        {
          disposition: "unsubscribed",
          rowNumber: 2,
          values: ["unsub-json@example.com", "pro", "", "{not-json"],
        },
        {
          disposition: "opted_out",
          rowNumber: 3,
          values: [
            "optout-attr@example.com",
            "starter",
            "",
            '{"seats":"many"}',
          ],
        },
        {
          disposition: "subscribed",
          rowNumber: 4,
          values: ["sub-bad@example.com", "pro", "not-a-number", ""],
        },
      ],
      FIELD_MAPPING,
      "listmonk",
      FIELD_DEFS,
      new Map()
    );

    const optOut = result.mergedByLowerEmail.get("optout@example.com");
    const unsubJson = result.mergedByLowerEmail.get("unsub-json@example.com");
    const optOutAttr = result.mergedByLowerEmail.get("optout-attr@example.com");

    assert.strictEqual(optOut?.disposition, "opted_out");
    assert.deepStrictEqual(optOut?.fields.get("plan"), {
      type: "text",
      value: "enterprise",
    });
    assert.isFalse(optOut?.fields.has("seats"));

    assert.strictEqual(unsubJson?.disposition, "unsubscribed");
    assert.deepStrictEqual(unsubJson?.fields.get("plan"), {
      type: "text",
      value: "pro",
    });

    assert.strictEqual(optOutAttr?.disposition, "opted_out");
    assert.deepStrictEqual(optOutAttr?.fields.get("plan"), {
      type: "text",
      value: "starter",
    });
    assert.isFalse(optOutAttr?.fields.has("seats"));

    assert.isUndefined(result.mergedByLowerEmail.get("sub-bad@example.com"));
    assert.strictEqual(result.skipped.length, 1);
    assert.strictEqual(result.skipped[0]?.email, "sub-bad@example.com");
  });

  it("lets an opted_out or unsubscribed row with invalid fields override a duplicate subscribed row in either order", () => {
    const result = validateBatchRows(
      [
        {
          disposition: "subscribed",
          rowNumber: 1,
          values: ["first-sub@example.com", "pro", "10", ""],
        },
        {
          disposition: "opted_out",
          rowNumber: 2,
          values: ["FIRST-SUB@example.com", "", "invalid", "{broken"],
        },
        {
          disposition: "unsubscribed",
          rowNumber: 3,
          values: ["first-unsub@example.com", "", "invalid", "{broken"],
        },
        {
          disposition: "subscribed",
          rowNumber: 4,
          values: ["FIRST-UNSUB@example.com", "team", "25", ""],
        },
      ],
      FIELD_MAPPING,
      "listmonk",
      FIELD_DEFS,
      new Map()
    );

    const firstSub = result.mergedByLowerEmail.get("first-sub@example.com");
    const firstUnsub = result.mergedByLowerEmail.get("first-unsub@example.com");

    assert.strictEqual(result.skipped.length, 0);

    assert.strictEqual(firstSub?.disposition, "opted_out");
    assert.deepStrictEqual(firstSub?.fields.get("plan"), {
      type: "text",
      value: "pro",
    });
    assert.deepStrictEqual(firstSub?.fields.get("seats"), {
      type: "number",
      value: 10,
    });

    assert.strictEqual(firstUnsub?.disposition, "unsubscribed");
    assert.deepStrictEqual(firstUnsub?.fields.get("plan"), {
      type: "text",
      value: "team",
    });
    assert.deepStrictEqual(firstUnsub?.fields.get("seats"), {
      type: "number",
      value: 25,
    });
  });

  it("normalizes valid localeColumn values, skips subscribed rows with invalid locales, and preserves opted_out rows", () => {
    const localeMapping: ContactImportMapping = {
      attributesColumn: null,
      emailColumn: 0,
      fields: {},
      localeColumn: 1,
      tagsColumn: null,
    };

    const result = validateBatchRows(
      [
        {
          disposition: "subscribed",
          rowNumber: 1,
          values: ["de@example.com", "DE"],
        },
        {
          disposition: "subscribed",
          rowNumber: 2,
          values: ["fr@example.com", "fr_ca"],
        },
        {
          disposition: "subscribed",
          rowNumber: 3,
          values: ["bad@example.com", "xx-INVALID"],
        },
        {
          disposition: "opted_out",
          rowNumber: 4,
          values: ["optout-bad-locale@example.com", "not-a-locale"],
        },
      ],
      localeMapping,
      "csv",
      new Map(),
      new Map()
    );

    assert.strictEqual(
      result.mergedByLowerEmail.get("de@example.com")?.locale,
      "de"
    );
    assert.strictEqual(
      result.mergedByLowerEmail.get("fr@example.com")?.locale,
      "fr-CA"
    );
    assert.isUndefined(result.mergedByLowerEmail.get("bad@example.com"));
    assert.strictEqual(result.skipped.length, 1);
    assert.strictEqual(result.skipped[0]?.email, "bad@example.com");

    const optOut = result.mergedByLowerEmail.get(
      "optout-bad-locale@example.com"
    );

    assert.strictEqual(optOut?.disposition, "opted_out");
    assert.isUndefined(optOut?.locale);
  });
});
