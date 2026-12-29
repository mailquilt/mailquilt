import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import { AutomationTriggerContextSchema } from "../automations/automation-definition.ts";
import { EventProperties } from "../contacts/contact-event.ts";
import {
  ContactFieldsInput,
  ContactFieldsSchema,
} from "../contacts/contact-field.ts";
import {
  ContactImportMappingSchema,
  ContactImportStartInput,
} from "../imports/contact-import.ts";
import {
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  IncomingWebhookMappingSchema,
} from "../incoming-webhooks/incoming-webhook.ts";
import { ContentBlockRow } from "../templates/content-block.ts";
import { TemplateDocument } from "../templates/template-content.ts";
import { SendTransactionalMessageInput } from "../transactional/transactional-message.ts";

declare global {
  interface ImportMeta {
    readonly glob: (
      pattern: readonly string[],
      options: {
        readonly eager: true;
        readonly import: "default";
        readonly query: "?raw";
      }
    ) => Readonly<Record<string, string>>;
  }
}

const DOMAIN_SOURCE_MODULES = import.meta.glob(
  ["../**/*.ts", "!../**/*.test.ts"],
  {
    eager: true,
    import: "default",
    query: "?raw",
  }
);

const SCHEMA_RECORD_CALL_PATTERN = /Schema\.Record\(\s*(?<keyArg>[^,\s)]+)/gu;
const RELATIVE_PREFIX_PATTERN = /^\.\.\//u;
const SAME_DIR_PREFIX_PATTERN = /^\.\//u;

interface RegisteredSchemaRecord {
  readonly expectedKeyArg: "Schema.String";
  readonly expectedCount: number;
}

const REGISTERED_SCHEMA_RECORDS = {
  "automations/automation-definition.ts": {
    expectedCount: 1,
    expectedKeyArg: "Schema.String",
  },
  "contacts/contact-event.ts": {
    expectedCount: 1,
    expectedKeyArg: "Schema.String",
  },
  "contacts/contact-field.ts": {
    expectedCount: 2,
    expectedKeyArg: "Schema.String",
  },
  "contacts/segment-compat.ts": {
    expectedCount: 1,
    expectedKeyArg: "Schema.String",
  },
  "imports/platform-import.ts": {
    expectedCount: 1,
    expectedKeyArg: "Schema.String",
  },
  "incoming-webhooks/incoming-webhook.ts": {
    expectedCount: 2,
    expectedKeyArg: "Schema.String",
  },
  "shared/no-nul-characters.ts": {
    expectedCount: 1,
    expectedKeyArg: "Schema.String",
  },
  "templates/content-block.ts": {
    expectedCount: 1,
    expectedKeyArg: "Schema.String",
  },
  "templates/template-document.ts": {
    expectedCount: 1,
    expectedKeyArg: "Schema.String",
  },
  "transactional/transactional-message.ts": {
    expectedCount: 2,
    expectedKeyArg: "Schema.String",
  },
} as const satisfies Readonly<Record<string, RegisteredSchemaRecord>>;

describe("Schema.Record key rejection guardrails", () => {
  it("audits every Schema.Record(...) in packages/domain/src/ so no bare filtered key schema can silently strip keys", () => {
    const discovered: Record<string, string[]> = {};
    const sourceEntries = Object.entries(DOMAIN_SOURCE_MODULES);

    assert.isAbove(sourceEntries.length, 0);

    for (const [modulePath, content] of sourceEntries) {
      const matches = [...content.matchAll(SCHEMA_RECORD_CALL_PATTERN)];

      if (matches.length === 0) {
        continue;
      }

      const rel = modulePath.startsWith("./")
        ? modulePath.replace(SAME_DIR_PREFIX_PATTERN, "shared/")
        : modulePath.replace(RELATIVE_PREFIX_PATTERN, "");

      discovered[rel] = matches.map((match) => match.groups?.keyArg ?? "");
    }

    assert.deepStrictEqual(
      Object.keys(discovered).toSorted(),
      Object.keys(REGISTERED_SCHEMA_RECORDS).toSorted()
    );

    for (const [rel, expected] of Object.entries(REGISTERED_SCHEMA_RECORDS)) {
      const keyArgs = discovered[rel] ?? [];

      assert.strictEqual(
        keyArgs.length,
        expected.expectedCount,
        `Unexpected Schema.Record count in ${rel}`
      );

      for (const keyArg of keyArgs) {
        assert.strictEqual(
          keyArg,
          expected.expectedKeyArg,
          `Unexpected Schema.Record key argument "${keyArg}" in ${rel}; use Schema.String + .check(...) or an audited key schema with outer key validation so Effect v4 never silently strips keys.`
        );
      }
    }
  });

  it("rejects invalid and NUL keys on decode, Schema.is, and encode for ContactFieldsSchema, ContactFieldsInput, and ContactImportMapping schemas", () => {
    const invalidMixed = { "bad\0key": "x", valid_key: "ok" };
    const invalidPatternMixed = { "123bad": "x", valid_key: "ok" };
    const reservedMixed = { email: "x", valid_key: "ok" };

    for (const targetSchema of [ContactFieldsSchema, ContactFieldsInput]) {
      const decode = Schema.decodeUnknownSync(targetSchema);
      const encode = Schema.encodeSync(targetSchema);
      const guard = Schema.is(targetSchema);

      assert.deepStrictEqual(decode({ "  Company  ": "Acme" }), {
        company: "Acme",
      });

      for (const bad of [invalidMixed, invalidPatternMixed, reservedMixed]) {
        assert.throws(() => decode(bad));
        assert.throws(() => encode(bad));
        assert.isFalse(guard(bad));
      }
    }

    const decodeStart = Schema.decodeUnknownSync(ContactImportStartInput);
    const decodeMapping = Schema.decodeUnknownSync(ContactImportMappingSchema);
    const encodeMapping = Schema.encodeSync(ContactImportMappingSchema);
    const isMapping = Schema.is(ContactImportMappingSchema);

    for (const badFields of [
      { "bad\0key": 1, valid_key: 2 },
      { "123bad": 1, valid_key: 2 },
      { email: 1, valid_key: 2 },
    ]) {
      assert.throws(() =>
        decodeStart({ mapping: { emailColumn: 0, fields: badFields } })
      );

      const badMapping = {
        attributesColumn: null,
        emailColumn: 0,
        fields: badFields,
        tagsColumn: null,
      };

      assert.throws(() => decodeMapping(badMapping));
      assert.throws(() => encodeMapping(badMapping));
      assert.isFalse(isMapping(badMapping));
    }
  });

  it("rejects invalid and NUL keys rather than silently stripping them across EventProperties, IncomingWebhookMappingSchema, TemplateDocument, TransactionalVariables, and AutomationTriggerContextSchema", () => {
    const decodeEventProps = Schema.decodeUnknownSync(EventProperties);
    const isEventProps = Schema.is(EventProperties);

    for (const bad of [
      { "bad\0key": "x", ok: "y" },
      { "": "x", ok: "y" },
      { constructor: "x", ok: "y" },
    ]) {
      assert.throws(() => decodeEventProps(bad));
      assert.isFalse(isEventProps(bad));
    }

    const decodeWebhookMapping = Schema.decodeUnknownSync(
      IncomingWebhookMappingSchema
    );

    const isWebhookMapping = Schema.is(IncomingWebhookMappingSchema);

    for (const badMapping of [
      {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        customFields: { "bad\0key": "a.b", valid_key: "a.c" },
      },
      {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        customFields: { UpperCase: "a.b", valid_key: "a.c" },
      },
      {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        event: {
          name: "signed_up",
          properties: { "bad\0key": "a.b", ok: "a.c" },
        },
      },
      {
        ...EMPTY_INCOMING_WEBHOOK_MAPPING,
        event: {
          name: "signed_up",
          properties: { "": "a.b", ok: "a.c" },
        },
      },
    ]) {
      assert.throws(() => decodeWebhookMapping(badMapping));
      assert.isFalse(isWebhookMapping(badMapping));
    }

    const decodeTemplateDoc = Schema.decodeUnknownSync(TemplateDocument);
    const isTemplateDoc = Schema.is(TemplateDocument);

    assert.throws(() => decodeTemplateDoc({ "bad\0key": 1, version: 1 }));
    assert.isFalse(isTemplateDoc({ "bad\0key": 1, version: 1 }));

    const decodeContentBlockRow = Schema.decodeUnknownSync(ContentBlockRow);
    const isContentBlockRow = Schema.is(ContentBlockRow);

    assert.throws(() => decodeContentBlockRow({ "bad\0key": 1, id: "row_1" }));
    assert.isFalse(isContentBlockRow({ "bad\0key": 1, id: "row_1" }));

    const decodeTransactional = Schema.decodeUnknownSync(
      SendTransactionalMessageInput
    );

    for (const badVars of [
      { "bad\0key": "x", name: "Ada" },
      { "": "x", name: "Ada" },
    ]) {
      assert.throws(() =>
        decodeTransactional({
          html: "<p>Hello</p>",
          subject: "Hi",
          to: "ada@example.com",
          variables: badVars,
        })
      );
    }

    for (const badHeaders of [
      { "X-Bad\0Header": "1", "X-Entity-Ref-ID": "ok" },
      { From: "spoof@example.com", "X-Entity-Ref-ID": "ok" },
      { "X-Mailquilt-Feedback": "spoof" },
    ]) {
      assert.throws(() =>
        decodeTransactional({
          headers: badHeaders,
          html: "<p>Hello</p>",
          subject: "Hi",
          to: "ada@example.com",
        })
      );
    }

    const decodeTriggerContext = Schema.decodeUnknownSync(
      AutomationTriggerContextSchema
    );

    const isTriggerContext = Schema.is(AutomationTriggerContextSchema);

    const badTriggerContext = {
      eventName: "signed_up",
      eventProperties: { "bad\0key": "x", plan: "pro" },
      kind: "event_recorded",
    };

    assert.throws(() => decodeTriggerContext(badTriggerContext));
    assert.isFalse(isTriggerContext(badTriggerContext));
  });
});
