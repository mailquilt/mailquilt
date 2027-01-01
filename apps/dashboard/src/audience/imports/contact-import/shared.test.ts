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
  CONSENT_EXPIRES_AT_TARGET,
  EMAIL_TARGET,
  initialMappingFor,
  LEGAL_BASIS_TARGET,
  platformOptionFor,
  SKIP_COLUMN,
  statusColumnIndicesFor,
  TAGS_TARGET,
  validateFile,
} from "./shared.tsx";
import { buildMappingDraft } from "./step-mapping.tsx";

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

  it("identifies all status, consent, and suppression columns for Klaviyo, Beehiiv, and Brevo", () => {
    const klaviyo = makeJob({
      headers: [
        "Email",
        "First Name",
        "Email Marketing Consent",
        "Email Marketing Never Subscribed",
        "Email Marketing Suppressions",
        "Email Marketing List Suppressions",
      ],
      sourcePlatform: "klaviyo",
    });

    const beehiiv = makeJob({
      headers: ["email", "status", "unsubscribe_reason", "tier", "tags"],
      sourcePlatform: "beehiiv",
    });

    const brevo = makeJob({
      headers: [
        "EMAIL",
        "FIRSTNAME",
        "EMAIL_BLACKLISTED",
        "OPT_IN",
        "DOUBLE_OPT-IN",
        "HARD_BOUNCE",
        "SPAM_COMPLAINT",
        "UNSUBSCRIBED",
      ],
      sourcePlatform: "brevo",
    });

    expect(statusColumnIndicesFor(klaviyo)).toStrictEqual(
      new Set([2, 3, 4, 5])
    );
    expect(statusColumnIndicesFor(beehiiv)).toStrictEqual(new Set([1, 2]));
    expect(statusColumnIndicesFor(brevo)).toStrictEqual(
      new Set([2, 3, 4, 5, 6, 7])
    );
  });

  it("highlights all duplicate alias headers and guards generic Reason columns on full exports", () => {
    const klaviyoMultiAlias = makeJob({
      headers: [
        "Email",
        "Consent",
        "Email Marketing Consent",
        "Status",
        "Reason",
      ],
      sourcePlatform: "klaviyo",
    });

    const klaviyoSuppressionOnly = makeJob({
      headers: ["Email", "Reason", "Timestamp"],
      sourcePlatform: "klaviyo",
    });

    const brevoMultiAlias = makeJob({
      headers: [
        "EMAIL",
        "BLACKLISTED",
        "EMAIL_BLACKLISTED",
        "Bounced",
        "HARD_BOUNCE",
        "Spam",
        "SPAM_COMPLAINT",
        "REASON",
      ],
      sourcePlatform: "brevo",
    });

    const brevoBlocklistOnly = makeJob({
      headers: ["EMAIL", "REASON"],
      sourcePlatform: "brevo",
    });

    const beehiivMultiStatus = makeJob({
      headers: ["email", "subscription_status", "status"],
      sourcePlatform: "beehiiv",
    });

    expect(statusColumnIndicesFor(klaviyoMultiAlias)).toStrictEqual(
      new Set([1, 2, 3])
    );
    expect(statusColumnIndicesFor(klaviyoSuppressionOnly)).toStrictEqual(
      new Set([1])
    );
    expect(statusColumnIndicesFor(brevoMultiAlias)).toStrictEqual(
      new Set([1, 2, 3, 4, 5, 6])
    );
    expect(statusColumnIndicesFor(brevoBlocklistOnly)).toStrictEqual(
      new Set([1])
    );
    expect(statusColumnIndicesFor(beehiivMultiStatus)).toStrictEqual(
      new Set([1, 2])
    );
  });

  it("highlights generic Reason when only unevaluated cross-platform columns are present", () => {
    const klaviyoUnevaluatedBlacklisted = makeJob({
      filename: "suppressed_profiles.csv",
      headers: ["Email", "Blacklisted", "Reason"],
      sourcePlatform: "klaviyo",
    });

    const brevoUnevaluatedConsent = makeJob({
      filename: "blocklisted_contacts.csv",
      headers: ["EMAIL", "CONSENT", "REASON"],
      sourcePlatform: "brevo",
    });

    expect(statusColumnIndicesFor(klaviyoUnevaluatedBlacklisted)).toStrictEqual(
      new Set([2])
    );
    expect(statusColumnIndicesFor(brevoUnevaluatedConsent)).toStrictEqual(
      new Set([2])
    );
  });
});

describe(initialMappingFor, () => {
  it("auto-maps Email, Tags/LISTS, and aliased custom fields for Klaviyo, Beehiiv, and Brevo", () => {
    const customFields = [
      decodeField({
        createdAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
        id: "fld_01h455vb4pex5vsknk084sn02q",
        key: "first_name",
        name: "First name",
        type: "text",
      }),
      decodeField({
        createdAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
        id: "fld_01h455vb4pex5vsknk084sn02r",
        key: "phone_number",
        name: "Phone number",
        type: "text",
      }),
      decodeField({
        createdAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
        id: "fld_01h455vb4pex5vsknk084sn02s",
        key: "tier",
        name: "Tier",
        type: "text",
      }),
    ];

    expect(
      initialMappingFor(
        "klaviyo",
        [
          "Email",
          "First Name",
          "Phone Number",
          "Email Marketing Consent",
          "Tags",
        ],
        customFields
      )
    ).toStrictEqual({
      0: EMAIL_TARGET,
      1: "first_name",
      2: "phone_number",
      3: SKIP_COLUMN,
      4: TAGS_TARGET,
    });

    expect(
      initialMappingFor(
        "beehiiv",
        ["email", "status", "tier", "tags"],
        customFields
      )
    ).toStrictEqual({
      0: EMAIL_TARGET,
      1: SKIP_COLUMN,
      2: "tier",
      3: TAGS_TARGET,
    });

    expect(
      initialMappingFor(
        "brevo",
        ["EMAIL", "FIRSTNAME", "SMS", "EMAIL_BLACKLISTED", "LISTS"],
        customFields
      )
    ).toStrictEqual({
      0: EMAIL_TARGET,
      1: "first_name",
      2: "phone_number",
      3: SKIP_COLUMN,
      4: TAGS_TARGET,
    });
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

    for (const platformId of ["klaviyo", "beehiiv", "brevo"] as const) {
      const platform = platformOptionFor(platformId);

      expect(
        validateFile(makeFileWithSize("export.csv", 100), platform)
      ).toBeUndefined();
      expect(
        validateFile(
          makeFileWithSize("export.zip", 100, "application/zip"),
          platform
        )
      ).toContain("isn’t a CSV file");
    }
  });

  it("includes beehiiv suppression columns in statusColumnIndicesFor", () => {
    const job = makeJob({
      headers: [
        "email",
        "status",
        "suppressions",
        "list_suppressions",
        "suppression_reason",
      ],
      sourcePlatform: "beehiiv",
    });

    expect(statusColumnIndicesFor(job)).toStrictEqual(new Set([1, 2, 3, 4]));
  });

  it("auto-detects legal_basis and consent_expires_at columns only when legal_basis is present", () => {
    const withBoth = initialMappingFor(
      "csv",
      ["email", "legal_basis", "consent_expires_at"],
      []
    );

    const expiryBeforeBasis = initialMappingFor(
      "csv",
      ["email", "consent_expires_at", "consent_basis"],
      []
    );

    const expiryWithoutBasis = initialMappingFor(
      "csv",
      ["email", "consent_expires_at", "consent_expiry", "consent_expires"],
      []
    );

    expect({
      expiryBeforeBasis,
      expiryWithoutBasis,
      withBoth,
    }).toStrictEqual({
      expiryBeforeBasis: {
        0: EMAIL_TARGET,
        1: CONSENT_EXPIRES_AT_TARGET,
        2: LEGAL_BASIS_TARGET,
      },
      expiryWithoutBasis: {
        0: EMAIL_TARGET,
        1: SKIP_COLUMN,
        2: SKIP_COLUMN,
        3: SKIP_COLUMN,
      },
      withBoth: {
        0: EMAIL_TARGET,
        1: LEGAL_BASIS_TARGET,
        2: CONSENT_EXPIRES_AT_TARGET,
      },
    });
  });

  it("rejects mapping consent_expires_at without legal_basis in buildMappingDraft", () => {
    const invalid = buildMappingDraft(
      ["email", "consent_expires_at"],
      { 0: EMAIL_TARGET, 1: CONSENT_EXPIRES_AT_TARGET },
      []
    );

    const valid = buildMappingDraft(
      ["email", "legal_basis", "consent_expires_at"],
      {
        0: EMAIL_TARGET,
        1: LEGAL_BASIS_TARGET,
        2: CONSENT_EXPIRES_AT_TARGET,
      },
      []
    );

    expect(invalid).toStrictEqual({
      error:
        "Map a Legal basis column alongside Consent expires at, or skip Consent expires at.",
      ok: false,
    });
    expect(valid).toStrictEqual({
      mapping: {
        consentExpiresAtColumn: 2,
        emailColumn: 0,
        fields: {},
        legalBasisColumn: 1,
      },
      ok: true,
    });
  });
});
