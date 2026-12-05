import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";

import {
  extractContactFieldValue,
  groupContactFieldValuesByContact,
  toContactFieldValueRow,
} from "../src/contact-field-values.ts";

describe("contact-field-values helpers", () => {
  it("extracts the column matching each field type", () => {
    assert.strictEqual(
      extractContactFieldValue({
        type: "text",
        valueBoolean: null,
        valueDate: null,
        valueNumber: null,
        valueText: "Acme",
      }),
      "Acme"
    );
    assert.strictEqual(
      extractContactFieldValue({
        type: "number",
        valueBoolean: null,
        valueDate: null,
        valueNumber: 42,
        valueText: null,
      }),
      42
    );
    assert.strictEqual(
      extractContactFieldValue({
        type: "date",
        valueBoolean: null,
        valueDate: "2026-12-05",
        valueNumber: null,
        valueText: null,
      }),
      "2026-12-05"
    );
    assert.strictEqual(
      extractContactFieldValue({
        type: "boolean",
        valueBoolean: true,
        valueDate: null,
        valueNumber: null,
        valueText: null,
      }),
      true
    );
  });

  it("groups non-null field rows by contact ID and skips null values", () => {
    const grouped = groupContactFieldValuesByContact([
      {
        contactId: "cnt_1",
        key: "company",
        type: "text",
        valueBoolean: null,
        valueDate: null,
        valueNumber: null,
        valueText: "Acme",
      },
      {
        contactId: "cnt_1",
        key: "seats",
        type: "number",
        valueBoolean: null,
        valueDate: null,
        valueNumber: 12,
        valueText: null,
      },
      {
        contactId: "cnt_2",
        key: "active",
        type: "boolean",
        valueBoolean: null,
        valueDate: null,
        valueNumber: null,
        valueText: null,
      },
    ]);

    assert.deepStrictEqual(grouped.get("cnt_1"), {
      company: "Acme",
      seats: 12,
    });
    assert.isUndefined(grouped.get("cnt_2"));
  });

  it("builds insert rows with only the matching typed column populated", () => {
    const organizationId = OrganizationIdSchema.make(
      "org_01h455vb4pex5vsknk084sn02q"
    );

    assert.deepStrictEqual(
      toContactFieldValueRow(organizationId, "cnt_1", "fld_1", {
        type: "date",
        value: "2026-12-05",
      }),
      {
        contactId: "cnt_1",
        fieldId: "fld_1",
        organizationId,
        valueBoolean: null,
        valueDate: "2026-12-05",
        valueNumber: null,
        valueText: null,
      }
    );
  });
});
