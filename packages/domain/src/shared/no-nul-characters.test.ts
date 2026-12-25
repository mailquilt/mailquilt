import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import { PersonName } from "../account/account.ts";
import { AutomationName } from "../automations/automation-definition.ts";
import {
  CampaignHtml,
  CampaignSubject,
} from "../campaigns/campaign-content.ts";
import {
  ContactFieldFilterValue,
  ContactFieldName,
  ContactFieldsInput,
  ContactSearch,
  parseContactFieldFilterValue,
  validateContactFieldValue,
} from "../contacts/contact-field.ts";
import { ImageFilename } from "../images/image.ts";
import {
  ContactImportFilename,
  parseCsvFieldValue,
} from "../imports/contact-import.ts";
import { IncomingWebhookName } from "../incoming-webhooks/incoming-webhook.ts";
import { noNulCharacters } from "../index.ts";
import {
  ConfirmationEmailBody,
  ConfirmationEmailButtonLabel,
  ConfirmationEmailSubject,
} from "../lists/confirmation-email.ts";
import { ListName } from "../lists/list.ts";
import {
  SignupFormButtonLabel,
  SignupFormDescription,
  SignupFormHeading,
  SignupFormSuccessMessage,
} from "../lists/signup-form.ts";
import { ApiKeyName } from "../organizations/api-key.ts";
import {
  OrganizationName,
  PostalAddress,
  SuspensionReason,
} from "../organizations/organization.ts";
import { CloudflareDnsRecordInput } from "../providers/cloudflare-dns.ts";
import { PostmarkStreamName } from "../providers/postmark-connection.ts";
import {
  ProviderConnectionName,
  Sender,
  SenderNameInput,
  SmtpCredentials,
  SmtpHost,
} from "../providers/provider-connection.ts";
import {
  TemplateDocument,
  TemplateMjml,
  TemplateName,
  TemplateText,
} from "../templates/template-content.ts";
import { SendTransactionalMessageInput } from "../transactional/transactional-message.ts";

const NUL_MESSAGE_PATTERN = /NUL/u;

const persistedStringSchemas = [
  ["OrganizationName", OrganizationName, "Acme Café — München"],
  ["PostalAddress", PostalAddress, "14 Mill Lane\nMünchen 80331"],
  ["SuspensionReason", SuspensionReason, "Abuse report — resolved\nNote"],
  ["ListName", ListName, "Weekly Newsletter — 日本語"],
  [
    "ConfirmationEmailSubject",
    ConfirmationEmailSubject,
    "Confirm your subscription — Café",
  ],
  [
    "ConfirmationEmailBody",
    ConfirmationEmailBody,
    "Line one with café.\n\nLine two with 日本語.",
  ],
  [
    "ConfirmationEmailButtonLabel",
    ConfirmationEmailButtonLabel,
    "Confirm — 日本語",
  ],
  ["SignupFormHeading", SignupFormHeading, "Join our Café list"],
  [
    "SignupFormDescription",
    SignupFormDescription,
    "Weekly updates.\nUnsubscribe anytime — 日本語.",
  ],
  ["SignupFormButtonLabel", SignupFormButtonLabel, "Subscribe — Café"],
  [
    "SignupFormSuccessMessage",
    SignupFormSuccessMessage,
    "Thanks!\nCheck your inbox — 日本語.",
  ],
  ["ContactFieldName", ContactFieldName, "Company Name — Café"],
  ["ContactSearch", ContactSearch, "münchen@example.com"],
  ["ContactFieldFilterValue", ContactFieldFilterValue, "Acme — 日本語"],
  ["ContactImportFilename", ContactImportFilename, "contacts-café.csv"],
  ["CampaignSubject", CampaignSubject, "Spring update — 日本語 🚀"],
  ["CampaignHtml", CampaignHtml, "<p>Hello Café\n日本語 🚀</p>"],
  ["TemplateName", TemplateName, "Spring template — Café"],
  [
    "TemplateMjml",
    TemplateMjml,
    "<mjml><mj-body><mj-text>Café\n日本語</mj-text></mj-body></mjml>",
  ],
  ["TemplateText", TemplateText, "Plain text Café\nSecond line 日本語"],
  ["ApiKeyName", ApiKeyName, "CI Deploy — Café"],
  ["ProviderConnectionName", ProviderConnectionName, "Primary SMTP — Café"],
  ["PostmarkStreamName", PostmarkStreamName, "Broadcasts — Café"],
  ["AutomationName", AutomationName, "Welcome Sequence — 日本語"],
  ["IncomingWebhookName", IncomingWebhookName, "Stripe Signup — Café"],
  ["SenderNameInput", SenderNameInput, "Acme Support — Café"],
  ["PersonName", PersonName, "Ada Lovelace — Café"],
  ["ImageFilename", ImageFilename, "hero-café.png"],
] as const;

describe("NUL byte rejection across persisted free-text schemas", () => {
  it("exports reusable noNulCharacters filter from @repo/domain", () => {
    const schema = Schema.String.check(noNulCharacters);
    const decode = Schema.decodeUnknownSync(schema);

    assert.strictEqual(
      decode("hello\nworld — Café 日本語"),
      "hello\nworld — Café 日本語"
    );
    assert.throws(() => decode("hello\0world"), NUL_MESSAGE_PATTERN);
  });

  it.each(persistedStringSchemas)(
    "rejects NUL bytes and keeps valid UTF-8 for %s",
    (_name, schema, validSample) => {
      const decode = Schema.decodeUnknownSync(schema);
      const decodeOption = Schema.decodeUnknownOption(schema);

      assert.isTrue(Option.isSome(decodeOption(validSample)));

      assert.throws(() => decode("before\0after"), NUL_MESSAGE_PATTERN);
      assert.throws(() => decode("\0"), NUL_MESSAGE_PATTERN);
    }
  );

  it("rejects NUL bytes in Sender, SmtpCredentials, SmtpHost, ContactFieldsInput, and CloudflareDnsRecordInput", () => {
    const decodeSender = Schema.decodeUnknownSync(Sender);
    const decodeSmtpCredentials = Schema.decodeUnknownSync(SmtpCredentials);
    const decodeSmtpHost = Schema.decodeUnknownOption(SmtpHost);
    const decodeContactFields = Schema.decodeUnknownSync(ContactFieldsInput);
    const decodeDnsRecord = Schema.decodeUnknownSync(CloudflareDnsRecordInput);

    assert.strictEqual(
      decodeSender({ email: "news@example.com", name: "Acme Café" }).name,
      "Acme Café"
    );
    assert.throws(
      () => decodeSender({ email: "news@example.com", name: "Acme\0Support" }),
      NUL_MESSAGE_PATTERN
    );

    assert.throws(
      () =>
        decodeSmtpCredentials({
          password: "valid-password",
          username: "user\0name",
        }),
      NUL_MESSAGE_PATTERN
    );
    assert.throws(
      () =>
        decodeSmtpCredentials({
          password: "pass\0word",
          username: "valid-user",
        }),
      NUL_MESSAGE_PATTERN
    );

    assert.isTrue(Option.isNone(decodeSmtpHost("smtp\0.example.com")));

    assert.throws(
      () => decodeContactFields({ company: "Acme\0Corp" }),
      NUL_MESSAGE_PATTERN
    );

    assert.throws(
      () =>
        decodeDnsRecord({
          content: "v=spf1\0include:example.com ~all",
          name: "example.com",
          type: "TXT",
        }),
      NUL_MESSAGE_PATTERN
    );
    assert.throws(
      () =>
        decodeDnsRecord({
          content: "mail.example.com",
          name: "s1\0._domainkey.example.com",
          type: "CNAME",
        }),
      NUL_MESSAGE_PATTERN
    );

    const decodeTransactional = Schema.decodeUnknownSync(
      SendTransactionalMessageInput
    );

    const validTransactional = decodeTransactional({
      fromName: "Acme Café",
      html: "<p>Hello 日本語</p>",
      subject: "Receipt — Café",
      to: "ada@example.com",
      variables: { customer_name: "Ada Café" },
    });

    assert.strictEqual(validTransactional.to, "ada@example.com");

    assert.throws(
      () =>
        decodeTransactional({
          html: "<p>Hello</p>",
          subject: "Bad\0subject",
          to: "ada@example.com",
        }),
      NUL_MESSAGE_PATTERN
    );
    assert.throws(
      () =>
        decodeTransactional({
          html: "<p>Bad\0html</p>",
          subject: "Receipt",
          to: "ada@example.com",
        }),
      NUL_MESSAGE_PATTERN
    );
    assert.throws(
      () =>
        decodeTransactional({
          fromName: "Bad\0Sender",
          html: "<p>Ok</p>",
          subject: "Receipt",
          to: "ada@example.com",
        }),
      NUL_MESSAGE_PATTERN
    );
    assert.throws(
      () =>
        decodeTransactional({
          html: "<p>Ok</p>",
          subject: "Receipt",
          to: "ada@example.com",
          variables: { "bad\0key": "ok" },
        }),
      NUL_MESSAGE_PATTERN
    );
    assert.throws(() =>
      decodeTransactional({
        html: "<p>Ok</p>",
        subject: "Receipt",
        to: "ada@example.com",
        variables: { "": "ok" },
      })
    );
    assert.throws(() =>
      decodeTransactional({
        html: "<p>Ok</p>",
        subject: "Receipt",
        to: "ada@example.com",
        variables: { ["a".repeat(101)]: "ok" },
      })
    );
    assert.throws(
      () =>
        decodeTransactional({
          html: "<p>Ok</p>",
          subject: "Receipt",
          to: "ada@example.com",
          variables: { note: "bad\0value" },
        }),
      NUL_MESSAGE_PATTERN
    );
  });

  it("rejects NUL bytes in nested TemplateDocument JSONB strings and object keys", () => {
    const decodeDocument = Schema.decodeUnknownSync(TemplateDocument);

    const valid = decodeDocument({
      kind: "blocks",
      rows: [{ blocks: [{ text: "Café\n日本語 🚀" }] }],
    });

    assert.strictEqual(valid["kind"], "blocks");

    assert.throws(
      () =>
        decodeDocument({
          kind: "blocks",
          rows: [{ blocks: [{ text: "Hello\0world" }] }],
        }),
      NUL_MESSAGE_PATTERN
    );

    assert.throws(
      () =>
        decodeDocument({
          kind: "blocks",
          nested: { "bad\0key": "ok" },
        }),
      NUL_MESSAGE_PATTERN
    );
  });

  it("rejects NUL bytes in direct text field validators and CSV field parsing", () => {
    const fieldResult = validateContactFieldValue("text", "Acme\0Corp");
    assert.isFalse(fieldResult.ok);

    if (!fieldResult.ok) {
      assert.match(fieldResult.detail, NUL_MESSAGE_PATTERN);
    }

    const filterResult = parseContactFieldFilterValue("text", "eq", "Acme\0");
    assert.isFalse(filterResult.ok);

    if (!filterResult.ok) {
      assert.match(filterResult.detail, NUL_MESSAGE_PATTERN);
    }

    const csvResult = parseCsvFieldValue("text", "Acme\0Corp");
    assert.isFalse(csvResult.ok);

    if (!csvResult.ok) {
      assert.match(csvResult.detail, NUL_MESSAGE_PATTERN);
    }
  });
});
