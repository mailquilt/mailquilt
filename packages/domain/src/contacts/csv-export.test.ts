import { DateTime } from "effect";
import { assert, describe, it } from "vitest";

import { createCsvStreamParser } from "../imports/csv-parser.ts";
import { formatKeyedHashDisplayPrefix, ListIdSchema } from "../index.ts";
import {
  escapeCsvCell,
  formatContactCsvHeader,
  formatContactCsvRow,
  formatContactCsvRows,
  formatContactFieldCsvValue,
  formatContactImportSkippedRowCsvHeader,
  formatContactImportSkippedRowCsvRows,
  formatCsvRow,
  formatSkippedRowsCsvFilename,
  formatSuppressionCsvHeader,
  formatSuppressionCsvRows,
} from "./csv-export.ts";

const parseCsvText = (text: string) => {
  const parser = createCsvStreamParser();
  const pushed = parser.push(text);

  if (!pushed.ok) {
    return pushed;
  }

  const finished = parser.finish();

  if (!finished.ok) {
    return finished;
  }

  return {
    ok: true as const,
    rows: [...pushed.rows, ...finished.rows],
  };
};

const LIST_NEWSLETTER = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const LIST_UPDATES = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02r");
const LIST_ANNOUNCEMENTS = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02s");

describe("CSV export escaping and serialization", () => {
  it.each([
    ["=SUM(A1:A10)", "'=SUM(A1:A10)"],
    ["+cmd|' /C calc'!A0", "'+cmd|' /C calc'!A0"],
    ["-2+3+cmd|' /C calc'!A0", "'-2+3+cmd|' /C calc'!A0"],
    ["@SUM(1+1)*cmd|' /C calc'!A0", "'@SUM(1+1)*cmd|' /C calc'!A0"],
    ["\t=1+1", "'\t=1+1"],
    ["\r=1+1", '"\'\r=1+1"'],
  ])("escapes formula-injection cell %j as %j", (input, expected) => {
    assert.strictEqual(escapeCsvCell(input), expected);
  });

  it("leaves ordinary cells unquoted and unchanged", () => {
    assert.strictEqual(escapeCsvCell("ada@example.com"), "ada@example.com");
    assert.strictEqual(escapeCsvCell("Acme Corp"), "Acme Corp");
    assert.strictEqual(escapeCsvCell("a=b+c-d@e"), "a=b+c-d@e");
    assert.strictEqual(escapeCsvCell(""), "");
  });

  it("quotes cells with commas, double quotes, and newlines per RFC 4180", () => {
    assert.strictEqual(escapeCsvCell("Acme, Inc."), '"Acme, Inc."');
    assert.strictEqual(escapeCsvCell('Say "hello"'), '"Say ""hello"""');
    assert.strictEqual(escapeCsvCell("Line 1\nLine 2"), '"Line 1\nLine 2"');
    assert.strictEqual(escapeCsvCell("Line 1\r\nLine 2"), '"Line 1\r\nLine 2"');
  });

  it("applies both formula-injection escaping and RFC 4180 quoting together", () => {
    assert.strictEqual(
      escapeCsvCell('=HYPERLINK("http://evil.example","Click")'),
      '"\'=HYPERLINK(""http://evil.example"",""Click"")"'
    );
    assert.strictEqual(escapeCsvCell("+1,234"), '"\'+1,234"');
    assert.strictEqual(escapeCsvCell("-foo\nbar"), '"\'-foo\nbar"');
  });

  it("formats every custom field value type", () => {
    assert.strictEqual(formatContactFieldCsvValue(undefined), "");
    assert.strictEqual(formatContactFieldCsvValue("Enterprise"), "Enterprise");
    assert.strictEqual(formatContactFieldCsvValue(42), "42");
    assert.strictEqual(formatContactFieldCsvValue(-7.5), "-7.5");
    assert.strictEqual(formatContactFieldCsvValue("2026-05-01"), "2026-05-01");
    assert.strictEqual(formatContactFieldCsvValue(true), "true");
    assert.strictEqual(formatContactFieldCsvValue(false), "false");
  });

  it("formats a CSV row with CRLF line ending", () => {
    assert.strictEqual(
      formatCsvRow(["a", "b,c", "=evil"]),
      'a,"b,c",\'=evil\r\n'
    );
  });

  it("serializes Contact headers, custom fields, and Subscription statuses round-tripping through RFC 4180 parsing", () => {
    const fields = [
      { key: "company" },
      { key: "seats" },
      { key: "joined_on" },
      { key: "vip" },
    ];

    const lists = [
      { id: LIST_NEWSLETTER, name: "Weekly Newsletter" },
      { id: LIST_UPDATES, name: 'Product "Beta", Updates' },
      { id: LIST_ANNOUNCEMENTS, name: "Announcements" },
    ];

    const createdAt = DateTime.makeUnsafe("2026-06-01T12:00:00.000Z");
    const optedOutAt = DateTime.makeUnsafe("2026-06-02T08:30:00.000Z");
    const snoozedUntil = DateTime.makeUnsafe("2026-07-01T12:00:00.000Z");

    const csv =
      formatContactCsvHeader(fields, lists) +
      formatContactCsvRows(
        [
          {
            createdAt,
            email: "ada@example.com",
            emailFrequency: "weekly",
            fields: {
              company: '=IMPORTXML("http://evil.example","//a")',
              joined_on: "2026-05-15",
              seats: -12,
              vip: true,
            },
            optedOutAt: null,
            snoozedUntil,
            subscriptions: new Map([
              [LIST_NEWSLETTER, "subscribed"],
              [LIST_UPDATES, "pending"],
            ]),
          },
          {
            createdAt,
            email: "grace@example.com",
            emailFrequency: "monthly",
            fields: {
              company: "Hopper, Inc.\nLine 2",
              vip: false,
            },
            optedOutAt,
            snoozedUntil: null,
            subscriptions: new Map([[LIST_ANNOUNCEMENTS, "unsubscribed"]]),
          },
        ],
        fields,
        lists
      );

    const parsed = parseCsvText(csv);
    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.deepStrictEqual(parsed.rows, [
      [
        "email",
        "created_at",
        "opted_out_at",
        "snoozed_until",
        "email_frequency",
        "company",
        "seats",
        "joined_on",
        "vip",
        "list:Weekly Newsletter",
        'list:Product "Beta", Updates',
        "list:Announcements",
      ],
      [
        "ada@example.com",
        "2026-06-01T12:00:00.000Z",
        "",
        "2026-07-01T12:00:00.000Z",
        "weekly",
        '\'=IMPORTXML("http://evil.example","//a")',
        "'-12",
        "2026-05-15",
        "true",
        "subscribed",
        "pending",
        "",
      ],
      [
        "grace@example.com",
        "2026-06-01T12:00:00.000Z",
        "2026-06-02T08:30:00.000Z",
        "",
        "monthly",
        "Hopper, Inc.\nLine 2",
        "",
        "",
        "false",
        "",
        "",
        "unsubscribed",
      ],
    ]);

    assert.strictEqual(
      formatContactCsvRow(
        {
          createdAt,
          email: "plain@example.com",
          fields: {},
          optedOutAt: null,
          subscriptions: new Map(),
        },
        [],
        []
      ),
      "plain@example.com,2026-06-01T12:00:00.000Z,,,all\r\n"
    );
  });

  it("disambiguates legacy custom fields named after built-in Contact CSV columns", () => {
    const createdAt = DateTime.makeUnsafe("2026-06-01T12:00:00.000Z");
    const snoozedUntil = DateTime.makeUnsafe("2026-07-01T12:00:00.000Z");

    const fields = [
      { key: "snoozed_until" },
      { key: "email_frequency" },
      { key: "company" },
    ];

    const csv =
      formatContactCsvHeader(fields, []) +
      formatContactCsvRows(
        [
          {
            createdAt,
            email: "ada@example.com",
            emailFrequency: "weekly",
            fields: {
              company: "Acme",
              email_frequency: "legacy-cadence",
              snoozed_until: "2026-08-01",
            },
            optedOutAt: null,
            snoozedUntil,
            subscriptions: new Map(),
          },
        ],
        fields,
        []
      );

    const parsed = parseCsvText(csv);
    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.deepStrictEqual(parsed.rows, [
      [
        "email",
        "created_at",
        "opted_out_at",
        "snoozed_until",
        "email_frequency",
        "field.snoozed_until",
        "field.email_frequency",
        "company",
      ],
      [
        "ada@example.com",
        "2026-06-01T12:00:00.000Z",
        "",
        "2026-07-01T12:00:00.000Z",
        "weekly",
        "2026-08-01",
        "legacy-cadence",
        "Acme",
      ],
    ]);
  });

  it("ignores inherited Object.prototype properties such as constructor when a custom field is unset", () => {
    const createdAt = DateTime.makeUnsafe("2026-06-01T12:00:00.000Z");

    assert.strictEqual(
      formatContactCsvRow(
        {
          createdAt,
          email: "proto@example.com",
          fields: {},
          optedOutAt: null,
          subscriptions: new Map(),
        },
        [{ key: "constructor" }, { key: "toString" }],
        []
      ),
      "proto@example.com,2026-06-01T12:00:00.000Z,,,all,,\r\n"
    );
  });

  it("serializes Suppression rows with formula-injection escaping and RFC 4180 quoting", () => {
    const createdAt = DateTime.makeUnsafe("2026-11-21T09:00:00.000Z");

    const sampleHash =
      "9f2a4c0123456789abcdef0123456789abcdef0123456789abcdef0123458b1e";

    const prefix = formatKeyedHashDisplayPrefix(sampleHash);
    assert.strictEqual(prefix, "hmac:9f2a4c…8b1e");

    const csv =
      formatSuppressionCsvHeader() +
      formatSuppressionCsvRows([
        { createdAt, email: "ada@example.com", reason: "manual" },
        { createdAt, email: "=cmd@example.com", reason: "hard-bounce" },
        { createdAt, email: '+1,quoted"name@example.com', reason: "complaint" },
        {
          createdAt,
          email: null,
          keyedHashPrefix: prefix,
          reason: "unsubscribed",
        },
        { createdAt, email: null, reason: "complaint" },
      ]);

    const parsed = parseCsvText(csv);
    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.deepStrictEqual(parsed.rows, [
      ["email", "reason", "created_at"],
      ["ada@example.com", "manual", "2026-11-21T09:00:00.000Z"],
      ["'=cmd@example.com", "hard-bounce", "2026-11-21T09:00:00.000Z"],
      ["'+1,quoted\"name@example.com", "complaint", "2026-11-21T09:00:00.000Z"],
      ["[erased:hmac:9f2a4c…8b1e]", "unsubscribed", "2026-11-21T09:00:00.000Z"],
      ["[erased]", "complaint", "2026-11-21T09:00:00.000Z"],
    ]);
  });

  it("serializes Contact Import skipped rows with null emails, formula escaping, and RFC 4180 quoting", () => {
    const csv =
      formatContactImportSkippedRowCsvHeader() +
      formatContactImportSkippedRowCsvRows([
        { email: "=HYPERLINK(1)", reason: 'Bad, "quoted"', rowNumber: 1 },
        { email: null, reason: "Missing email.", rowNumber: 2 },
        { email: "+bad@example.com", reason: "Duplicate email.", rowNumber: 3 },
      ]);

    const parsed = parseCsvText(csv);
    assert.isTrue(parsed.ok);

    if (!parsed.ok) {
      return;
    }

    assert.deepStrictEqual(parsed.rows, [
      ["row_number", "email", "reason"],
      ["1", "'=HYPERLINK(1)", 'Bad, "quoted"'],
      ["2", "", "Missing email."],
      ["3", "'+bad@example.com", "Duplicate email."],
    ]);
  });

  it.each([
    ["contacts.csv", "imp_1", "skipped-contacts.csv"],
    ["EXPORT.CSV", "imp_1", "skipped-EXPORT.csv"],
    [null, "imp_1", "skipped-imp_1.csv"],
    ['../evil"\r\nfile.csv', "imp_1", "skipped-evil-file.csv"],
    ["...", "imp_1", "skipped-imp_1.csv"],
  ])(
    "sanitizes skipped-rows export filename for %j",
    (filename, importId, expected) => {
      assert.strictEqual(
        formatSkippedRowsCsvFilename(filename, importId),
        expected
      );
    }
  );
});
