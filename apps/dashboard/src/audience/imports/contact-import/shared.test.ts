import {
  ContactField,
  ContactImport,
  MAX_CSV_IMPORT_BYTES,
} from "@repo/domain";
import type { ContactImportSourcePlatform } from "@repo/domain";
import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  collectUnmappedListmonkKeys,
  platformOptionFor,
  statusColumnIndicesFor,
  validateFile,
} from "./shared.tsx";

const decodeImport = Schema.decodeUnknownSync(ContactImport);
const decodeField = Schema.decodeUnknownSync(ContactField);

const makeJob = ({
  filename = "contacts.csv",
  headers,
  sourceFiles = [],
  sourcePlatform,
}: {
  readonly filename?: string | null;
  readonly headers: readonly string[];
  readonly sourceFiles?: readonly object[];
  readonly sourcePlatform: ContactImportSourcePlatform;
}) =>
  decodeImport({
    completedAt: null,
    createdAt: DateTime.makeUnsafe("2026-11-21T09:00:00.000Z"),
    createdCount: 0,
    errorMessage: null,
    filename,
    headers,
    id: "imp_01h455vb4pex5vsknk084sn02q",
    listIds: [],
    mapping: null,
    optedOutCount: 0,
    optOutUnsubscribed: false,
    pendingCount: 0,
    previewSummary: {
      complaint: 0,
      detectedTagCount: 0,
      hardBounce: 0,
      nonSubscribed: 0,
      optedOut: 0,
      sampleTags: [],
      subscribed: 2,
      unsubscribed: 0,
    },
    processedRows: 0,
    sampleRows: [],
    skippedCount: 0,
    sourceFiles,
    sourcePlatform,
    startedAt: null,
    status: "pending_mapping",
    suppressedCount: 0,
    taggedCount: 0,
    totalRows: 2,
    unsubscribedCount: 0,
    updatedCount: 0,
  });

const makeFileWithSize = (name: string, size: number, type = "text/csv") => {
  const file = new File([size > 0 ? "a" : ""], name, { type });

  Object.defineProperty(file, "size", { value: size });

  return file;
};

describe(statusColumnIndicesFor, () => {
  it("returns no status columns for standard csv", () => {
    const job = makeJob({
      headers: ["Email", "Status"],
      sourcePlatform: "csv",
    });

    expect([...statusColumnIndicesFor(job)]).toStrictEqual([]);
  });

  it("detects Mailchimp status column only when neither ZIP sourceFiles nor filename classifies the file", () => {
    const genericMailchimp = makeJob({
      filename: "audience.csv",
      headers: ["Email Address", "Status", "First Name"],
      sourcePlatform: "mailchimp",
    });

    expect([...statusColumnIndicesFor(genericMailchimp)]).toStrictEqual([1]);

    const namedMailchimp = makeJob({
      filename: "subscribed_members_export_abc.csv",
      headers: ["Email Address", "Status"],
      sourcePlatform: "mailchimp",
    });

    expect([...statusColumnIndicesFor(namedMailchimp)]).toStrictEqual([]);

    const zipMailchimp = makeJob({
      filename: "audience.zip",
      headers: ["Email Address", "Status"],
      sourceFiles: [
        {
          detectedTagCount: 0,
          disposition: "subscribed",
          name: "subscribed_members_export_abc.csv",
          rowCount: 2,
        },
      ],
      sourcePlatform: "mailchimp",
    });

    expect([...statusColumnIndicesFor(zipMailchimp)]).toStrictEqual([]);
  });

  it("prefers email_disabled over active_subscription for Substack", () => {
    const withDisabled = makeJob({
      headers: ["Email", "Email disabled", "Active subscription"],
      sourcePlatform: "substack",
    });

    expect([...statusColumnIndicesFor(withDisabled)]).toStrictEqual([1]);

    const onlyActive = makeJob({
      headers: ["Email", "Active subscription"],
      sourcePlatform: "substack",
    });

    expect([...statusColumnIndicesFor(onlyActive)]).toStrictEqual([1]);
  });

  it("collects all present Sendy status and disposition columns", () => {
    const job = makeJob({
      headers: ["Email", "Unsubscribed", "Bounced", "Complained", "Status"],
      sourcePlatform: "sendy",
    });

    expect(statusColumnIndicesFor(job)).toStrictEqual(new Set([1, 2, 3, 4]));
  });

  it("returns the status column for Kit and listmonk", () => {
    const kit = makeJob({
      headers: ["Email", "First Name", "Status"],
      sourcePlatform: "kit",
    });

    const listmonk = makeJob({
      headers: ["email", "status", "attribs"],
      sourcePlatform: "listmonk",
    });

    expect([...statusColumnIndicesFor(kit)]).toStrictEqual([2]);
    expect([...statusColumnIndicesFor(listmonk)]).toStrictEqual([1]);
  });
});

describe(collectUnmappedListmonkKeys, () => {
  it("ignores prototype-pollution keys, malformed JSON, non-objects, and existing fields", () => {
    const existing = [
      decodeField({
        createdAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
        id: "fld_01h455vb4pex5vsknk084sn02q",
        key: "city",
        name: "City",
        type: "text",
      }),
    ];

    const rows = [
      [
        '{"__proto__":{"polluted":true},"constructor":"bad","prototype":"bad","city":"Austin","plan":"pro"}',
      ],
      ["not-valid-json"],
      ["null"],
      ["{}"],
      ['["array-not-object"]'],
      ['{"City":"Boston","plan":"starter","referral_code":"abc"}'],
    ];

    expect(collectUnmappedListmonkKeys(rows, 0, existing)).toStrictEqual([
      "plan",
      "referral_code",
    ]);
  });
});

describe(validateFile, () => {
  it("rejects empty files, files over 10 MB, and wrong extensions per platform", () => {
    const csvPlatform = platformOptionFor("csv");
    const mailchimpPlatform = platformOptionFor("mailchimp");

    expect(validateFile(makeFileWithSize("empty.csv", 0), csvPlatform)).toBe(
      "empty.csv is empty."
    );

    expect(
      validateFile(
        makeFileWithSize("huge.csv", MAX_CSV_IMPORT_BYTES + 1),
        csvPlatform
      )
    ).toContain("Mailquilt imports files up to 10 MB.");

    expect(
      validateFile(
        makeFileWithSize("audience.zip", 100, "application/zip"),
        csvPlatform
      )
    ).toContain("isn’t a CSV file");

    expect(
      validateFile(
        makeFileWithSize("audience.zip", 100, "application/zip"),
        mailchimpPlatform
      )
    ).toBeUndefined();

    expect(
      validateFile(
        makeFileWithSize("notes.txt", 100, "text/plain"),
        mailchimpPlatform
      )
    ).toContain("isn’t a ZIP or CSV file");
  });
});
