import { describe, expect, it } from "vitest";

import type { ContactFieldType } from "../contacts/contact-field.ts";
import {
  buildPlatformDispositionIndex,
  classifyMailchimpFileName,
  classifySendyFileName,
  detectPlatformColumnRoles,
  mergeRowDisposition,
  parseListmonkAttributesCell,
  parsePlatformFieldValue,
  parsePlatformTagsCell,
  resolvePlatformRowDisposition,
  suggestPlatformFieldKey,
} from "./platform-import.ts";

describe("platform import rules", () => {
  it("classifies known Mailchimp export CSV filenames and ignores unrelated files", () => {
    expect([
      classifyMailchimpFileName("subscribed_members_export_a1b2c3.csv"),
      classifyMailchimpFileName(
        "audience/unsubscribed_members_export_a1b2.csv"
      ),
      classifyMailchimpFileName("cleaned_members_export_a1b2.csv"),
      classifyMailchimpFileName("nonsubscribed_members_export_a1b2.csv"),
      classifyMailchimpFileName("README.txt"),
      classifyMailchimpFileName("other_export.csv"),
    ]).toStrictEqual([
      "subscribed",
      "unsubscribed",
      "hard_bounce",
      "non_subscribed",
      null,
      null,
    ]);
  });

  it("merges dispositions so more restrictive consent and suppression states win", () => {
    expect([
      mergeRowDisposition("subscribed", "unsubscribed"),
      mergeRowDisposition("unsubscribed", "subscribed"),
      mergeRowDisposition("unsubscribed", "opted_out"),
      mergeRowDisposition("opted_out", "hard_bounce"),
      mergeRowDisposition("hard_bounce", "complaint"),
      mergeRowDisposition("subscribed", "non_subscribed"),
    ]).toStrictEqual([
      "unsubscribed",
      "unsubscribed",
      "opted_out",
      "hard_bounce",
      "complaint",
      "non_subscribed",
    ]);
  });

  it("parses Mailchimp quoted tag lists and Kit comma-separated tag lists cleanly", () => {
    expect(
      parsePlatformTagsCell('"VIP","Press","Spring, 2026","vip","Tag ""A"""')
    ).toStrictEqual(["VIP", "Press", "Spring, 2026", 'Tag "A"']);

    expect(
      parsePlatformTagsCell("newsletter, founder,  , NEWSLETTER, launch-2026")
    ).toStrictEqual(["newsletter", "founder", "launch-2026"]);

    const overlongTag = "a".repeat(65);

    expect(
      parsePlatformTagsCell(`valid,${overlongTag},has\0nul`)
    ).toStrictEqual(["valid"]);
  });

  it("resolves per-row dispositions for Kit, Substack, Sendy, and listmonk CSVs", () => {
    const kitIdx = buildPlatformDispositionIndex([
      "email",
      "first_name",
      "status",
      "tags",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "kit",
        kitIdx,
        ["a@example.com", "Ada", "active", "vip"],
        null,
        "kit.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIdx,
        ["b@example.com", "Bea", "cancelled", ""],
        null,
        "kit.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIdx,
        ["c@example.com", "Cal", "bounced", ""],
        null,
        "kit.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIdx,
        ["d@example.com", "Dee", "complained", ""],
        null,
        "kit.csv"
      ),
    ]).toStrictEqual([
      "subscribed",
      "unsubscribed",
      "hard_bounce",
      "complaint",
    ]);

    const substackIdx = buildPlatformDispositionIndex([
      "email",
      "active_subscription",
      "email_disabled",
      "plan",
    ]);

    const substackActiveOnlyIdx = buildPlatformDispositionIndex([
      "email",
      "active_subscription",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "substack",
        substackIdx,
        ["free@example.com", "false", "false", "free"],
        null,
        "substack.csv"
      ),
      resolvePlatformRowDisposition(
        "substack",
        substackIdx,
        ["off@example.com", "true", "true", "yearly"],
        null,
        "substack.csv"
      ),
      resolvePlatformRowDisposition(
        "substack",
        substackActiveOnlyIdx,
        ["inactive@example.com", "false"],
        null,
        "substack.csv"
      ),
    ]).toStrictEqual(["subscribed", "unsubscribed", "unsubscribed"]);

    const sendySimpleIdx = buildPlatformDispositionIndex(["Name", "Email"]);

    const sendyFlagIdx = buildPlatformDispositionIndex([
      "email",
      "unsubscribed",
      "bounced",
      "complaint",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "sendy",
        sendySimpleIdx,
        ["Ada", "a@example.com"],
        null,
        "bounced-list.csv"
      ),
      classifySendyFileName("complained.csv"),
      classifySendyFileName("unsubscribed.csv"),
      classifySendyFileName("active.csv"),
      resolvePlatformRowDisposition(
        "sendy",
        sendyFlagIdx,
        ["spam@example.com", "1", "0", "1"],
        null,
        "export.csv"
      ),
    ]).toStrictEqual([
      "hard_bounce",
      "complaint",
      "unsubscribed",
      "subscribed",
      "complaint",
    ]);

    const listmonkIdx = buildPlatformDispositionIndex([
      "email",
      "name",
      "status",
      "attributes",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "listmonk",
        listmonkIdx,
        ["ok@example.com", "Ok", "enabled", "{}"],
        null,
        "subscribers.csv"
      ),
      resolvePlatformRowDisposition(
        "listmonk",
        listmonkIdx,
        ["bl@example.com", "Bl", "blocklisted", "{}"],
        null,
        "subscribers.csv"
      ),
    ]).toStrictEqual(["subscribed", "opted_out"]);
  });

  it("parses listmonk JSON attributes into typed custom fields and rejects invalid JSON", () => {
    const definitions = new Map<string, ContactFieldType>([
      ["city", "text"],
      ["seats", "number"],
      ["joined", "date"],
      ["vip", "boolean"],
    ]);

    const parsed = parseListmonkAttributesCell(
      '{"city":"Portland","seats":12,"joined":"2026-06-15T10:30:00Z","vip":true,"ignored":"x","__proto__":{"polluted":true}}',
      definitions
    );

    expect(parsed).toStrictEqual({
      fields: new Map([
        ["city", { type: "text", value: "Portland" }],
        ["joined", { type: "date", value: "2026-06-15" }],
        ["seats", { type: "number", value: 12 }],
        ["vip", { type: "boolean", value: true }],
      ]),
      ok: true,
    });

    expect(
      parseListmonkAttributesCell("{not-json", definitions).ok
    ).toBeFalsy();
    expect(parseListmonkAttributesCell("[1,2]", definitions).ok).toBeFalsy();
    expect(
      parseListmonkAttributesCell('{"seats":"many"}', definitions).ok
    ).toBeFalsy();
  });

  it("normalizes ISO timestamps for date fields on platform imports while keeping standard CSV strict", () => {
    expect(
      parsePlatformFieldValue("date", "2026-06-15T12:30:00.000Z", "substack")
    ).toStrictEqual({
      ok: true,
      value: { type: "date", value: "2026-06-15" },
    });

    expect(
      parsePlatformFieldValue("date", "2026-06-15T12:30:00.000Z", "csv").ok
    ).toBeFalsy();
  });

  it("detects column roles and suggests platform-specific field aliases", () => {
    expect(
      detectPlatformColumnRoles("mailchimp", [
        "Email Address",
        "First Name",
        "TAGS",
      ])
    ).toStrictEqual({
      attributesColumn: null,
      emailColumn: 0,
      tagsColumn: 2,
    });

    expect(
      detectPlatformColumnRoles("listmonk", [
        "uuid",
        "email",
        "name",
        "attributes",
        "status",
      ])
    ).toStrictEqual({
      attributesColumn: 3,
      emailColumn: 1,
      tagsColumn: null,
    });

    const fields = new Map([
      ["first_name", "first_name"],
      ["plan_tier", "plan_tier"],
    ]);

    expect([
      suggestPlatformFieldKey("mailchimp", "First Name", fields),
      suggestPlatformFieldKey("substack", "type", fields),
      suggestPlatformFieldKey("sendy", "Name", fields),
    ]).toStrictEqual(["first_name", "plan_tier", "first_name"]);
  });
});
