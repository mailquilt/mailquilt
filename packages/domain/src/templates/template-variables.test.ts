import { assert, describe, it } from "@effect/vitest";
import { Result, Schema } from "effect";

import {
  normalizeTemplateVariables,
  TemplateVariableInputs,
  TemplateVariableKey,
  validateTemplateVariables,
} from "./template-variables.ts";

const decodeKey = Schema.decodeUnknownResult(TemplateVariableKey);
const decodeInputs = Schema.decodeUnknownResult(TemplateVariableInputs);

describe("template required variables", () => {
  it("validates variable keys including dot paths while rejecting prototype segments and invalid punctuation", () => {
    assert.isTrue(Result.isSuccess(decodeKey("first_name")));
    assert.isTrue(Result.isSuccess(decodeKey("order.total_amount")));
    assert.isTrue(Result.isSuccess(decodeKey("line-items")));
    assert.isTrue(Result.isSuccess(decodeKey("  resetUrl  ")));

    assert.isTrue(Result.isFailure(decodeKey("")));
    assert.isTrue(Result.isFailure(decodeKey("1invalid")));
    assert.isTrue(Result.isFailure(decodeKey("order..total")));
    assert.isTrue(Result.isFailure(decodeKey("order.total.")));
    assert.isTrue(Result.isFailure(decodeKey("has space")));
    assert.isTrue(Result.isFailure(decodeKey("__proto__")));
    assert.isTrue(Result.isFailure(decodeKey("user.constructor")));
    assert.isTrue(Result.isFailure(decodeKey("user.prototype")));
  });

  it("rejects duplicate keys case-insensitively and normalizes defaults", () => {
    const duplicate = decodeInputs([
      { key: "firstName", required: true, type: "string" },
      { key: "firstname", required: false, type: "string" },
    ]);

    assert.isTrue(Result.isFailure(duplicate));

    const valid = decodeInputs([
      { key: "first_name" },
      { description: "   ", key: "amount", required: false, type: "number" },
      {
        description: "  Line items for receipt  ",
        key: "items",
        required: true,
        type: "array",
      },
    ]);

    assert.isTrue(Result.isSuccess(valid));

    if (Result.isSuccess(valid)) {
      assert.deepStrictEqual(normalizeTemplateVariables(valid.success), [
        {
          description: null,
          key: "first_name",
          required: true,
          type: "string",
        },
        {
          description: null,
          key: "amount",
          required: false,
          type: "number",
        },
        {
          description: "Line items for receipt",
          key: "items",
          required: true,
          type: "array",
        },
      ]);
    }
  });

  it("validates required presence, optional omission, dot paths, and all five JSON types", () => {
    const definitions = normalizeTemplateVariables([
      { key: "first_name", required: true, type: "string" },
      { key: "amount", required: true, type: "number" },
      { key: "is_paid", required: true, type: "boolean" },
      { key: "items", required: true, type: "array" },
      { key: "customer", required: true, type: "object" },
      { key: "customer.plan", required: true, type: "string" },
      { key: "discount_code", required: false, type: "string" },
    ]);

    const ok = validateTemplateVariables(definitions, {
      FIRST_NAME: "Ada",
      amount: 42.5,
      customer: { plan: "pro" },
      is_paid: true,
      items: [{ name: "Roast" }],
    });

    assert.deepStrictEqual(ok, { ok: true });

    const missingAndInvalid = validateTemplateVariables(definitions, {
      amount: "42.5",
      customer: ["not-an-object"],
      discount_code: 123,
      is_paid: true,
      items: { not: "an-array" },
    });

    assert.strictEqual(missingAndInvalid.ok, false);

    if (!missingAndInvalid.ok) {
      assert.deepStrictEqual(missingAndInvalid.missing, [
        "first_name",
        "customer.plan",
      ]);
      assert.deepStrictEqual(missingAndInvalid.invalid, [
        { actualType: "string", expectedType: "number", key: "amount" },
        { actualType: "object", expectedType: "array", key: "items" },
        { actualType: "array", expectedType: "object", key: "customer" },
        { actualType: "number", expectedType: "string", key: "discount_code" },
      ]);
      assert.include(missingAndInvalid.detail, "first_name");
      assert.include(missingAndInvalid.detail, "amount");
    }
  });
});
