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
      ["created_at", "created_at"],
      ["first_name", "first_name"],
      ["last_name", "last_name"],
      ["phone_number", "phone_number"],
      ["plan_tier", "plan_tier"],
      ["subscribed_at", "subscribed_at"],
      ["tier", "tier"],
      ["timezone", "timezone"],
      ["utm_source", "utm_source"],
    ]);

    expect([
      suggestPlatformFieldKey("mailchimp", "First Name", fields),
      suggestPlatformFieldKey("substack", "type", fields),
      suggestPlatformFieldKey("sendy", "Name", fields),
      suggestPlatformFieldKey("klaviyo", "Phone Number", fields),
      suggestPlatformFieldKey("klaviyo", "Created", fields),
      suggestPlatformFieldKey("klaviyo", "Timezone", fields),
      suggestPlatformFieldKey("beehiiv", "tier", fields),
      suggestPlatformFieldKey("beehiiv", "created", fields),
      suggestPlatformFieldKey("beehiiv", "utm_source", fields),
      suggestPlatformFieldKey("brevo", "FIRSTNAME", fields),
      suggestPlatformFieldKey("brevo", "LASTNAME", fields),
      suggestPlatformFieldKey("brevo", "SMS", fields),
      suggestPlatformFieldKey("brevo", "ADDED_TIME", fields),
    ]).toStrictEqual([
      "first_name",
      "plan_tier",
      "first_name",
      "phone_number",
      "created_at",
      "timezone",
      "tier",
      "subscribed_at",
      "utm_source",
      "first_name",
      "last_name",
      "phone_number",
      "created_at",
    ]);
  });

  it("parses JSON-array and Python-style single-quoted array tags used by Beehiiv, Brevo, and Klaviyo exports", () => {
    expect([
      parsePlatformTagsCell('["VIP","Newsletter","vip"]'),
      parsePlatformTagsCell("['VIP', 'Press']"),
      parsePlatformTagsCell("['VIP', 'Spring, 2026', 'O\\'Brien', 'vip']"),
      parsePlatformTagsCell("[\"O'Brien\", 'Press']"),
      parsePlatformTagsCell("[1, 2]"),
      parsePlatformTagsCell("[beta]"),
    ]).toStrictEqual([
      ["VIP", "Newsletter"],
      ["VIP", "Press"],
      ["VIP", "Spring, 2026", "O'Brien"],
      ["O'Brien", "Press"],
      ["1", "2"],
      ["[beta]"],
    ]);
  });

  it("detects column roles for Klaviyo, Beehiiv, and Brevo including Brevo LISTS fallback", () => {
    expect(
      detectPlatformColumnRoles("klaviyo", [
        "Email",
        "First Name",
        "Email Marketing Consent",
        "Tags",
      ])
    ).toStrictEqual({
      attributesColumn: null,
      emailColumn: 0,
      tagsColumn: 3,
    });

    expect(
      detectPlatformColumnRoles("beehiiv", ["email", "status", "tier", "tags"])
    ).toStrictEqual({
      attributesColumn: null,
      emailColumn: 0,
      tagsColumn: 3,
    });

    expect(
      detectPlatformColumnRoles("brevo", [
        "EMAIL",
        "FIRSTNAME",
        "EMAIL_BLACKLISTED",
        "LISTS",
      ])
    ).toStrictEqual({
      attributesColumn: null,
      emailColumn: 0,
      tagsColumn: 3,
    });

    expect(
      detectPlatformColumnRoles("brevo", ["EMAIL", "LISTS", "TAGS"])
    ).toStrictEqual({
      attributesColumn: null,
      emailColumn: 0,
      tagsColumn: 2,
    });
  });

  it("fails closed on Klaviyo profile and suppression CSV exports", () => {
    const profileIdx = buildPlatformDispositionIndex([
      "Email",
      "First Name",
      "Email Marketing Consent",
      "Email Marketing Never Subscribed",
      "Email Marketing Suppressions",
      "Email Marketing List Suppressions",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        ["active@example.com", "Ada", "SUBSCRIBED", "false", "[]", "[]"],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        ["unsub@example.com", "Bea", "UNSUBSCRIBED", "false", "[]", "[]"],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        ["never@example.com", "Cal", "NEVER_SUBSCRIBED", "true", "[]", "[]"],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        ["blank@example.com", "Dee", "", "false", "[]", "[]"],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        [
          "stale-bounce@example.com",
          "Eli",
          "SUBSCRIBED",
          "false",
          '[{"reason":"HARD_BOUNCE","timestamp":"2026-04-01T00:00:00Z"}]',
          "[]",
        ],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        [
          "stale-spam@example.com",
          "Fay",
          "SUBSCRIBED",
          "false",
          '[{"reason":"UNSUBSCRIBE"},{"reason":"SPAM_REPORT"}]',
          "[]",
        ],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        [
          "global-unsub@example.com",
          "Gia",
          "SUBSCRIBED",
          "false",
          '[{"reason":"UNSUBSCRIBE"}]',
          "[]",
        ],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        [
          "manual@example.com",
          "Gus",
          "SUBSCRIBED",
          "false",
          '["USER_SUPPRESSED"]',
          "[]",
        ],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        [
          "disabled-sup@example.com",
          "Gia2",
          "SUBSCRIBED",
          "false",
          "disabled",
          "[]",
        ],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        [
          "unknown-sup@example.com",
          "Hal",
          "SUBSCRIBED",
          "false",
          "CUSTOM_BLOCK_REASON",
          "[]",
        ],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        [
          "list-unsub@example.com",
          "Ivy",
          "SUBSCRIBED",
          "false",
          "[]",
          '[{"list_id":"abc","reason":"UNSUBSCRIBE"}]',
        ],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        profileIdx,
        ["never-flag@example.com", "Jay", "SUBSCRIBED", "true", "[]", "[]"],
        null,
        "profiles.csv"
      ),
    ]).toStrictEqual([
      "subscribed",
      "unsubscribed",
      "non_subscribed",
      "non_subscribed",
      "hard_bounce",
      "complaint",
      "opted_out",
      "opted_out",
      "opted_out",
      "opted_out",
      "unsubscribed",
      "non_subscribed",
    ]);

    const legacyConsentIdx = buildPlatformDispositionIndex([
      "Email",
      "Consent",
      "Suppressions",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "klaviyo",
        legacyConsentIdx,
        ["email-only@example.com", "['email']", ""],
        null,
        "legacy.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        legacyConsentIdx,
        ["sms-only@example.com", '["sms"]', ""],
        null,
        "legacy.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        legacyConsentIdx,
        ["invalid@example.com", '["email","sms"]', "INVALID_EMAIL"],
        null,
        "legacy.csv"
      ),
    ]).toStrictEqual(["subscribed", "non_subscribed", "hard_bounce"]);

    const suppressionListIdx = buildPlatformDispositionIndex([
      "Email",
      "Reason",
      "Timestamp",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "klaviyo",
        suppressionListIdx,
        ["s1@example.com", "SPAM_REPORT", "2026-04-01T10:00:00Z"],
        null,
        "suppressed_profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        suppressionListIdx,
        ["s2@example.com", "HARD_BOUNCE", "2026-04-01T10:00:00Z"],
        null,
        "suppressed_profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        suppressionListIdx,
        ["s3@example.com", "UNSUBSCRIBE", "2026-04-01T10:00:00Z"],
        null,
        "suppressed_profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        suppressionListIdx,
        ["s4@example.com", "", "2026-04-01T10:00:00Z"],
        null,
        "suppressed_profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        suppressionListIdx,
        ["s5@example.com", "disabled", "2026-04-01T10:00:00Z"],
        null,
        "suppressed_profiles.csv"
      ),
    ]).toStrictEqual([
      "complaint",
      "hard_bounce",
      "opted_out",
      "opted_out",
      "opted_out",
    ]);

    const fullWithCustomReasonIdx = buildPlatformDispositionIndex([
      "Email",
      "Email Marketing Consent",
      "Reason",
    ]);

    const fullWithExplicitSuppressionReasonIdx = buildPlatformDispositionIndex([
      "Email",
      "Email Marketing Consent",
      "Suppression Reason",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "klaviyo",
        fullWithCustomReasonIdx,
        ["lead@example.com", "SUBSCRIBED", "Demo signup"],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        fullWithExplicitSuppressionReasonIdx,
        ["sup@example.com", "SUBSCRIBED", "USER_SUPPRESSED"],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        fullWithExplicitSuppressionReasonIdx,
        ["ok@example.com", "SUBSCRIBED", ""],
        null,
        "profiles.csv"
      ),
    ]).toStrictEqual(["subscribed", "opted_out", "subscribed"]);

    const dualConsentIdx = buildPlatformDispositionIndex([
      "Email",
      "Consent",
      "Email Marketing Consent",
    ]);

    const consentAndStatusIdx = buildPlatformDispositionIndex([
      "Email",
      "Email Marketing Consent",
      "Status",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "klaviyo",
        dualConsentIdx,
        ["dual@example.com", "['email', 'sms']", "UNSUBSCRIBED"],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        consentAndStatusIdx,
        ["both@example.com", "SUBSCRIBED", "unsubscribed"],
        null,
        "profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        consentAndStatusIdx,
        ["both-ok@example.com", "SUBSCRIBED", "active"],
        null,
        "profiles.csv"
      ),
    ]).toStrictEqual(["unsubscribed", "unsubscribed", "subscribed"]);
  });

  it("ignores unevaluated cross-platform columns when checking Klaviyo and Brevo suppression reasons", () => {
    const klaviyoBlacklistedWithReasonIdx = buildPlatformDispositionIndex([
      "Email",
      "Blacklisted",
      "Reason",
    ]);

    const brevoConsentWithReasonIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "CONSENT",
      "REASON",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "klaviyo",
        klaviyoBlacklistedWithReasonIdx,
        ["user@example.com", "true", "HARD_BOUNCE"],
        null,
        "suppressed_profiles.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoConsentWithReasonIdx,
        ["user@example.com", "false", "hardBounce"],
        null,
        "blocklisted_contacts.csv"
      ),
    ]).toStrictEqual(["hard_bounce", "hard_bounce"]);
  });

  it("fails closed on Beehiiv subscriber exports so only explicit active rows without reasons subscribe", () => {
    const beehiivIdx = buildPlatformDispositionIndex([
      "email",
      "status",
      "unsubscribe_reason",
      "tier",
      "tags",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["active@example.com", "active", "", "free", "vip"],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["inactive@example.com", "inactive", "", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["unsub@example.com", "unsubscribed", "Too frequent", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["invalid@example.com", "invalid", "", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["validating@example.com", "validating", "", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["pending@example.com", "pending", "", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["blank@example.com", "", "", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["unknown@example.com", "paused_future_state", "", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["active-spam@example.com", "active", "Marked as spam", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        ["active-bounce@example.com", "active", "Hard bounce", "free", ""],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        [
          "active-reason@example.com",
          "active",
          "No longer interested",
          "free",
          "",
        ],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivIdx,
        [
          "active-disabled-reason@example.com",
          "active",
          "disabled",
          "free",
          "",
        ],
        null,
        "beehiiv.csv"
      ),
    ]).toStrictEqual([
      "subscribed",
      "unsubscribed",
      "unsubscribed",
      "hard_bounce",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "complaint",
      "hard_bounce",
      "unsubscribed",
      "unsubscribed",
    ]);

    const dualBeehiivStatusIdx = buildPlatformDispositionIndex([
      "email",
      "subscription_status",
      "status",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "beehiiv",
        dualBeehiivStatusIdx,
        ["dual-unsub@example.com", "active", "unsubscribed"],
        null,
        "beehiiv.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        dualBeehiivStatusIdx,
        ["dual-invalid@example.com", "active", "invalid"],
        null,
        "beehiiv.csv"
      ),
    ]).toStrictEqual(["unsubscribed", "hard_bounce"]);
  });

  it("fails closed on Brevo contact and blacklist exports with strict precedence", () => {
    const brevoIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "FIRSTNAME",
      "EMAIL_BLACKLISTED",
      "OPT_IN",
      "DOUBLE_OPT-IN",
      "HARD_BOUNCE",
      "SPAM_COMPLAINT",
      "UNSUBSCRIBED",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["ok@example.com", "Ada", "false", "true", "1", "0", "0", "0"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["optin-false@example.com", "Bea", "false", "false", "", "0", "0", "0"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["optin-zero@example.com", "Cal", "0", "0", "", "", "", ""],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["optin-no@example.com", "Dee", "no", "no", "", "", "", ""],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["blacklisted@example.com", "Eli", "true", "true", "1", "0", "0", "0"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["unsub@example.com", "Fay", "false", "true", "1", "0", "0", "1"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["bounce@example.com", "Gus", "true", "true", "1", "1", "0", "1"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["spam@example.com", "Hal", "true", "true", "1", "1", "true", "1"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["doi-pending@example.com", "Ivy", "false", "", "pending", "", "", ""],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoIdx,
        ["blank-optin@example.com", "Jay", "false", "", "2", "0", "0", "0"],
        null,
        "brevo.csv"
      ),
    ]).toStrictEqual([
      "subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "opted_out",
      "unsubscribed",
      "hard_bounce",
      "complaint",
      "non_subscribed",
      "subscribed",
    ]);

    const blacklistIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "BLACKLISTED",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "brevo",
        blacklistIdx,
        ["bl1@example.com", "yes"],
        null,
        "brevo-contacts.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        blacklistIdx,
        ["bl2@example.com", "2026-04-01"],
        null,
        "brevo-contacts.csv"
      ),
    ]).toStrictEqual(["opted_out", "opted_out"]);

    const brevoBlacklistExportIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "REASON",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlacklistExportIdx,
        ["b1@example.com", "hardBounce"],
        null,
        "blocklisted_contacts.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlacklistExportIdx,
        ["b2@example.com", "complaint"],
        null,
        "blocklisted_contacts.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlacklistExportIdx,
        ["b3@example.com", "admin"],
        null,
        "blocklisted_contacts.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlacklistExportIdx,
        ["b4@example.com", ""],
        null,
        "blocklisted_contacts.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlacklistExportIdx,
        ["b5@example.com", "unsubscribed"],
        null,
        "blocklisted_contacts.csv"
      ),
    ]).toStrictEqual([
      "hard_bounce",
      "complaint",
      "opted_out",
      "opted_out",
      "opted_out",
    ]);

    const brevoMultiAliasIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "BLACKLISTED",
      "EMAIL_BLACKLISTED",
      "Bounced",
      "HARD_BOUNCE",
      "Spam",
      "SPAM_COMPLAINT",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "brevo",
        brevoMultiAliasIdx,
        [
          "ok-disabled@example.com",
          "disabled",
          "false",
          "0",
          "disabled",
          "0",
          "0",
        ],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoMultiAliasIdx,
        ["bl@example.com", "false", "true", "0", "0", "0", "0"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoMultiAliasIdx,
        ["hb@example.com", "false", "false", "0", "1", "0", "0"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoMultiAliasIdx,
        ["sp@example.com", "false", "false", "0", "0", "0", "1"],
        null,
        "brevo.csv"
      ),
    ]).toStrictEqual(["subscribed", "opted_out", "hard_bounce", "complaint"]);

    const brevoCustomReasonIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "EMAIL_BLACKLISTED",
      "OPT_IN",
      "REASON",
    ]);

    const brevoBlocklistReasonIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "EMAIL_BLACKLISTED",
      "OPT_IN",
      "BLOCKLIST_REASON",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "brevo",
        brevoCustomReasonIdx,
        ["lead@example.com", "false", "true", "Webinar registration"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlocklistReasonIdx,
        ["hb@example.com", "false", "true", "hardBounce"],
        null,
        "brevo.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlocklistReasonIdx,
        ["unsub@example.com", "false", "true", "unsubscribed"],
        null,
        "brevo.csv"
      ),
    ]).toStrictEqual(["subscribed", "hard_bounce", "opted_out"]);
  });

  it("parses Klaviyo, Beehiiv, and Brevo date timestamps when mapped to date custom fields", () => {
    expect([
      parsePlatformFieldValue("date", "2026-04-12 14:30:00+00:00", "klaviyo"),
      parsePlatformFieldValue("date", "2026-04-12 14:30:00 UTC", "beehiiv"),
      parsePlatformFieldValue("date", "2026-04-12 14:30:00", "brevo"),
    ]).toStrictEqual([
      { ok: true, value: { type: "date", value: "2026-04-12" } },
      { ok: true, value: { type: "date", value: "2026-04-12" } },
      { ok: true, value: { type: "date", value: "2026-04-12" } },
    ]);

    const klaviyoNeverTs = buildPlatformDispositionIndex([
      "Email",
      "Email Marketing Never Subscribed",
    ]);

    const beehiivSupp = buildPlatformDispositionIndex([
      "email",
      "status",
      "suppressed",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "klaviyo",
        klaviyoNeverTs,
        ["ts@example.com", "2025-01-12T10:00:00Z"],
        null,
        "klaviyo.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        klaviyoNeverTs,
        ["ok@example.com", "false"],
        null,
        "klaviyo.csv"
      ),
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivSupp,
        ["sup@example.com", "active", "manual"],
        null,
        "beehiiv.csv"
      ),
    ]).toStrictEqual(["non_subscribed", "subscribed", "opted_out"]);
  });

  it("fails closed on blank or unknown statuses for Mailchimp, Kit, and listmonk", () => {
    const mcIdx = buildPlatformDispositionIndex(["email", "status"]);
    const kitIdx = buildPlatformDispositionIndex(["email", "status"]);
    const lmIdx = buildPlatformDispositionIndex(["email", "status"]);

    expect([
      resolvePlatformRowDisposition(
        "mailchimp",
        mcIdx,
        ["a@example.com", "subscribed"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "mailchimp",
        mcIdx,
        ["b@example.com", ""],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "mailchimp",
        mcIdx,
        ["c@example.com", "suppressed"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIdx,
        ["d@example.com", ""],
        null,
        "kit.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIdx,
        ["e@example.com", "pending"],
        null,
        "kit.csv"
      ),
      resolvePlatformRowDisposition(
        "listmonk",
        lmIdx,
        ["f@example.com", ""],
        null,
        "listmonk.csv"
      ),
      resolvePlatformRowDisposition(
        "listmonk",
        lmIdx,
        ["g@example.com", "pending"],
        null,
        "listmonk.csv"
      ),
    ]).toStrictEqual([
      "subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
    ]);
  });

  it("handles Beehiiv Reason columns, Brevo suppression columns, Klaviyo mixed consent arrays, and shared reason tokens", () => {
    const beehiivReasonIdx = buildPlatformDispositionIndex(["email", "Reason"]);

    const brevoSuppIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "SUPPRESSED",
      "LIST_SUPPRESSIONS",
      "UNSUBSCRIBE_REASON",
    ]);

    const brevoBlacklistIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "BLACKLISTED",
    ]);

    const klaviyoConsentIdx = buildPlatformDispositionIndex([
      "Email",
      "Consent",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivReasonIdx,
        ["spam@example.com", "SPAM_REPORT"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoSuppIdx,
        ["s@example.com", "fbl", "", ""],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoSuppIdx,
        ["u@example.com", "", "", "mailbox_not_found"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlacklistIdx,
        ["b@example.com", "undeliverable"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        klaviyoConsentIdx,
        ["mixed@example.com", "['email', 'unsubscribed']"],
        null,
        "profiles.csv"
      ),
    ]).toStrictEqual([
      "complaint",
      "complaint",
      "hard_bounce",
      "hard_bounce",
      "unsubscribed",
    ]);
  });
});
