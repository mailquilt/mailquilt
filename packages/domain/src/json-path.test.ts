import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  evaluateJsonPath,
  extractJsonPathEntries,
  JsonPath,
  MAX_JSON_PATH_DEPTH,
  MAX_JSON_PATH_LENGTH,
  parseJsonPath,
} from "./json-path.ts";

const isJsonPath = Schema.is(JsonPath);

describe("JSON-path parser and evaluator", () => {
  it("evaluates dot paths, array indices, quoted keys, and optional root '$'", () => {
    const payload = {
      "customer-data": { "full.name": "Priya Nair" },
      form_response: {
        answers: [
          { email: "priya@fernhill.example", type: "email" },
          { text: "Fernhill Roasters", type: "text" },
        ],
      },
    };

    assert.strictEqual(
      evaluateJsonPath(payload, "form_response.answers[0].email"),
      "priya@fernhill.example"
    );
    assert.strictEqual(
      evaluateJsonPath(payload, "$.form_response.answers[1].text"),
      "Fernhill Roasters"
    );
    assert.strictEqual(
      evaluateJsonPath(payload, '["customer-data"]["full.name"]'),
      "Priya Nair"
    );
    assert.strictEqual(
      evaluateJsonPath(payload, "$['customer-data']['full.name']"),
      "Priya Nair"
    );
    assert.isUndefined(
      evaluateJsonPath(payload, "form_response.answers[99].email")
    );
  });

  it("evaluates Typeform and Tally array filter predicates safely", () => {
    const tallyPayload = {
      data: {
        fields: [
          { key: "question_name", label: "Name", value: "Priya" },
          {
            key: "question_email",
            label: "Email",
            value: "priya@fernhill.example",
          },
          { key: "question_count", value: 42 },
          { key: "question_optin", value: true },
        ],
      },
    };

    const typeformPayload = {
      form_response: {
        answers: [
          { field: { ref: "first_name" }, text: "Priya" },
          { email: "priya@fernhill.example", field: { ref: "work_email" } },
        ],
      },
    };

    assert.strictEqual(
      evaluateJsonPath(
        tallyPayload,
        'data.fields[?key=="question_email"].value'
      ),
      "priya@fernhill.example"
    );
    assert.strictEqual(
      evaluateJsonPath(tallyPayload, "data.fields[?@.label=='Name'].value"),
      "Priya"
    );
    assert.strictEqual(
      evaluateJsonPath(tallyPayload, "data.fields[?value==42].key"),
      "question_count"
    );
    assert.strictEqual(
      evaluateJsonPath(tallyPayload, "data.fields[?value==true].key"),
      "question_optin"
    );
    assert.strictEqual(
      evaluateJsonPath(
        typeformPayload,
        'form_response.answers[?field.ref=="work_email"].email'
      ),
      "priya@fernhill.example"
    );
    assert.isUndefined(
      evaluateJsonPath(tallyPayload, 'data.fields[?key=="missing"].value')
    );
  });

  it("blocks prototype pollution keys at parse and evaluation time", () => {
    const blockedPaths = [
      "__proto__",
      "a.__proto__.polluted",
      "constructor.prototype",
      "a['constructor']",
      'a["prototype"]',
      'items[?__proto__.x=="1"].value',
      'items[?constructor.name=="Object"].value',
    ];

    for (const path of blockedPaths) {
      assert.isFalse(parseJsonPath(path).ok, `expected ${path} to be rejected`);
      assert.isFalse(isJsonPath(path), `expected ${path} to fail schema`);
      assert.isUndefined(evaluateJsonPath({ a: {}, items: [{}] }, path));
    }
  });

  it("enforces path length, depth, and syntax bounds", () => {
    const tooLong = `a.${"b".repeat(MAX_JSON_PATH_LENGTH)}`;
    assert.isFalse(parseJsonPath(tooLong).ok);

    const tooDeep = Array.from(
      { length: MAX_JSON_PATH_DEPTH + 1 },
      (_, index) => `k${index}`
    ).join(".");

    assert.isFalse(parseJsonPath(tooDeep).ok);

    const invalidPaths = [
      "",
      "   ",
      "$",
      "a.",
      "a[]",
      "a[-1]",
      "a[01]",
      'a["unterminated]',
      'a[?key!="x"]',
      "a.b\0c",
    ];

    for (const path of invalidPaths) {
      assert.isFalse(parseJsonPath(path).ok, `expected ${path} to be rejected`);
    }
  });

  it("extracts selectable leaf path entries from nested payloads", () => {
    const payload = {
      answers: [
        { email: "priya@fernhill.example" },
        { choice: { label: "Wholesale" }, count: 45 },
      ],
      "special-key": true,
    };

    const entries = extractJsonPathEntries(payload);

    assert.deepStrictEqual(entries, [
      { path: "answers[0].email", value: "priya@fernhill.example" },
      { path: "answers[1].choice.label", value: "Wholesale" },
      { path: "answers[1].count", value: 45 },
      { path: '["special-key"]', value: true },
    ]);

    for (const entry of entries) {
      assert.strictEqual(evaluateJsonPath(payload, entry.path), entry.value);
    }
  });
});
