import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  ContactField,
  ContactFieldKey,
  ContactFieldsInput,
  ContactFieldsSchema,
  isValidIsoDate,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
  NewContactFieldKey,
  parseContactFieldFilterValue,
  validateContactFieldValue,
} from "./contact-field.ts";
import type {
  ContactFieldFilterOperator,
  ContactFieldType,
  ContactFieldValue,
  TypedContactFieldValue,
} from "./contact-field.ts";

const decodeKey = Schema.decodeUnknownSync(ContactFieldKey);
const encodeKey = Schema.encodeUnknownSync(ContactFieldKey);
const decodeNewKey = Schema.decodeUnknownSync(NewContactFieldKey);
const decodeContactField = Schema.decodeUnknownSync(ContactField);
const decodeContactFields = Schema.decodeUnknownSync(ContactFieldsSchema);
const decodeContactFieldsInput = Schema.decodeUnknownSync(ContactFieldsInput);

describe("custom field keys", () => {
  it("trims and lowercases valid field keys while keeping typed client encoding case-tolerant", () => {
    expect(decodeKey("  Plan_Tier_2  ")).toBe("plan_tier_2");
    expect(decodeKey("Company")).toBe("company");
    expect(encodeKey("Company")).toBe("Company");
    expect(Schema.is(ContactFieldKey)("plan_tier_2")).toBeTruthy();
    expect(decodeNewKey("  Plan_Tier_2  ")).toBe("plan_tier_2");
  });

  it.each([
    "",
    "   ",
    "1st_name",
    "_leading",
    "has-hyphen",
    "has space",
    "a".repeat(65),
  ])("rejects invalid field key %j", (invalid) => {
    expect(() => decodeKey(invalid)).toThrow(/./u);
    expect(() => decodeNewKey(invalid)).toThrow(/./u);
  });

  it.each(["email", "  Email  ", "created_at", "opted_out_at"])(
    "rejects pre-existing built-in Contact column key %j on stored and new schemas",
    (reserved) => {
      expect(() => decodeKey(reserved)).toThrow(/reserved/iu);
      expect(() => decodeNewKey(reserved)).toThrow(/reserved/iu);
    }
  );

  it.each(["snoozed_until", "email_frequency", "  Email_Frequency  "])(
    "rejects v0.14.0 reserved Contact column key %j when creating a new field",
    (reserved) => {
      expect(() => decodeNewKey(reserved)).toThrow(/reserved/iu);
    }
  );

  it.each(["snoozed_until", "email_frequency"])(
    "allows decoding a legacy stored ContactField and custom field values with key %j",
    (legacyKey) => {
      expect(decodeKey(legacyKey)).toBe(legacyKey);

      const decodedField = decodeContactField({
        createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
        id: "fld_01h455vb4pex5vsknk084sn02q",
        key: legacyKey,
        name: "Legacy Field",
        type: "text",
      });

      expect(decodedField.key).toBe(legacyKey);
      expect(decodeContactFields({ [legacyKey]: "weekly" })).toStrictEqual({
        [legacyKey]: "weekly",
      });
      expect(decodeContactFieldsInput({ [legacyKey]: null })).toStrictEqual({
        [legacyKey]: null,
      });
    }
  );
});

describe("ISO calendar date validation", () => {
  it.each(["2024-02-29", "2026-01-01"])(
    "accepts real calendar date %s",
    (date) => {
      expect(isValidIsoDate(date)).toBeTruthy();
    }
  );

  it.each(["2026-02-29", "2026-04-31", "2026-13-01", "2026-1-1", "not-a-date"])(
    "rejects invalid calendar date %s",
    (date) => {
      expect(isValidIsoDate(date)).toBeFalsy();
    }
  );
});

describe("custom field value validation", () => {
  it.each<[ContactFieldType, ContactFieldValue, TypedContactFieldValue]>([
    ["text", "Acme Corp", { type: "text", value: "Acme Corp" }],
    ["text", "", { type: "text", value: "" }],
    ["number", 0, { type: "number", value: 0 }],
    ["number", -42.5, { type: "number", value: -42.5 }],
    ["date", "2024-02-29", { type: "date", value: "2024-02-29" }],
    ["boolean", true, { type: "boolean", value: true }],
    ["boolean", false, { type: "boolean", value: false }],
  ])("accepts %s value %j", (type, value, expected) => {
    expect(validateContactFieldValue(type, value)).toStrictEqual({
      ok: true,
      value: expected,
    });
  });

  it.each<[ContactFieldType, ContactFieldValue]>([
    ["text", 42],
    ["text", "x".repeat(MAX_CONTACT_FIELD_TEXT_LENGTH + 1)],
    ["number", "42"],
    ["number", true],
    ["date", "2026-02-29"],
    ["date", 20_260_101],
    ["boolean", "true"],
    ["boolean", 1],
  ])("rejects %s value %j", (type, value) => {
    expect(validateContactFieldValue(type, value).ok).toBeFalsy();
  });
});

describe("custom field filter parsing", () => {
  it.each<
    [
      ContactFieldType,
      ContactFieldFilterOperator,
      string | undefined,
      TypedContactFieldValue | null,
    ]
  >([
    ["text", "eq", "Enterprise", { type: "text", value: "Enterprise" }],
    ["text", "contains", "corp", { type: "text", value: "corp" }],
    ["text", "exists", undefined, null],
    ["number", "eq", "42.5", { type: "number", value: 42.5 }],
    ["number", "gte", " -10 ", { type: "number", value: -10 }],
    ["date", "lt", "2026-05-01", { type: "date", value: "2026-05-01" }],
    ["boolean", "eq", "true", { type: "boolean", value: true }],
    ["boolean", "eq", "false", { type: "boolean", value: false }],
    ["boolean", "exists", undefined, null],
  ])("parses %s %s %j -> %j", (type, operator, raw, expected) => {
    expect(parseContactFieldFilterValue(type, operator, raw)).toStrictEqual({
      ok: true,
      value: expected,
    });
  });

  it.each<[ContactFieldType, ContactFieldFilterOperator, string | undefined]>([
    ["text", "exists", "unexpected"],
    ["text", "eq", undefined],
    ["text", "contains", "   "],
    ["text", "gt", "abc"],
    ["number", "contains", "12"],
    ["number", "eq", "abc"],
    ["number", "eq", ""],
    ["date", "contains", "2026"],
    ["date", "gte", "2026-02-29"],
    ["boolean", "gt", "true"],
    ["boolean", "eq", "yes"],
  ])("rejects %s %s %j", (type, operator, raw) => {
    expect(parseContactFieldFilterValue(type, operator, raw).ok).toBeFalsy();
  });
});
