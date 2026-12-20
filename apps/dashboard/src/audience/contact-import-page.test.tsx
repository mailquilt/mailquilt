import { ContactImportIdSchema, Organization } from "@repo/domain";
import type { ContactImportId } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { delay, http, HttpResponse } from "msw";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { ContactImportPage } from "./contact-import-page.tsx";
import { decodeContactImportSearch } from "./contact-import-search.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const IMPORT_ID = "imp_01h455vb4pex5vsknk084sn02q";

const NEWS = {
  confirmationEmail: {
    body: "Confirm subscription.",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm",
  },
  createdAt: "2026-11-02T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly Roast",
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 10, unsubscribed: 0 },
};

const PLAN_FIELD = {
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "plan",
  name: "Plan",
  type: "text",
};

const FIRST_NAME_FIELD = {
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02r",
  key: "first_name",
  name: "First name",
  type: "text",
};

const EMPTY_PREVIEW = {
  complaint: 0,
  detectedTagCount: 0,
  hardBounce: 0,
  nonSubscribed: 0,
  optedOut: 0,
  sampleTags: [],
  subscribed: 3,
  unsubscribed: 0,
};

const UPLOADED_CSV_JOB = {
  completedAt: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  createdCount: 0,
  errorMessage: null,
  filename: "subscribers.csv",
  headers: ["email_address", "plan"],
  id: IMPORT_ID,
  listIds: [],
  mapping: null,
  optedOutCount: 0,
  optOutUnsubscribed: false,
  previewSummary: EMPTY_PREVIEW,
  processedRows: 0,
  sampleRows: [
    ["priya@example.com", "pro"],
    ["sam@example.com", "starter"],
  ],
  skippedCount: 0,
  sourceFiles: [],
  sourcePlatform: "csv",
  startedAt: null,
  status: "pending_mapping",
  suppressedCount: 0,
  taggedCount: 0,
  totalRows: 3,
  unsubscribedCount: 0,
  updatedCount: 0,
};

const COMPLETED_CSV_JOB = {
  ...UPLOADED_CSV_JOB,
  completedAt: "2026-11-22T09:00:10.000Z",
  createdCount: 2,
  listIds: [NEWS.id],
  mapping: {
    attributesColumn: null,
    emailColumn: 0,
    fields: { plan: 1 },
    tagsColumn: null,
  },
  processedRows: 3,
  skippedCount: 1,
  startedAt: "2026-11-22T09:00:02.000Z",
  status: "completed",
  updatedCount: 0,
};

const UPLOADED_MAILCHIMP_JOB = {
  ...UPLOADED_CSV_JOB,
  filename: "audience-export.zip",
  headers: ["Email Address", "First Name", "TAGS"],
  previewSummary: {
    complaint: 0,
    detectedTagCount: 4,
    hardBounce: 2,
    nonSubscribed: 0,
    optedOut: 0,
    sampleTags: ["VIP", "Press", "Founder"],
    subscribed: 10,
    unsubscribed: 3,
  },
  sampleRows: [["ada@example.com", "Ada", '"VIP","Press"']],
  sourceFiles: [
    {
      disposition: "subscribed",
      name: "subscribed_members_export.csv",
      rowCount: 10,
    },
    {
      disposition: "unsubscribed",
      name: "unsubscribed_members_export.csv",
      rowCount: 3,
    },
    {
      disposition: "hard_bounce",
      name: "cleaned_members_export.csv",
      rowCount: 2,
    },
  ],
  sourcePlatform: "mailchimp",
  totalRows: 15,
};

const COMPLETED_MAILCHIMP_JOB = {
  ...UPLOADED_MAILCHIMP_JOB,
  completedAt: "2026-11-22T09:00:10.000Z",
  createdCount: 11,
  listIds: [NEWS.id],
  mapping: {
    attributesColumn: null,
    emailColumn: 0,
    fields: { first_name: 1 },
    tagsColumn: 2,
  },
  optedOutCount: 3,
  optOutUnsubscribed: true,
  processedRows: 15,
  skippedCount: 1,
  startedAt: "2026-11-22T09:00:02.000Z",
  status: "completed",
  suppressedCount: 2,
  taggedCount: 9,
  unsubscribedCount: 3,
  updatedCount: 1,
};

const DISABLED_ESTIMATE = {
  alreadyMailedCount: 0,
  billableCount: 0,
  cachedCount: 0,
  enabled: false,
  onlyUnmailed: false,
  totalUniqueCount: 3,
  vendor: null,
};

describe("Contact import page", () => {
  beforeEach(() => {
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/verification-estimate",
        () => HttpResponse.json(DISABLED_ESTIMATE)
      )
    );
  });

  it("guides through Mailchimp ZIP selection, detected files, opt-out toggle, pre-mapped tags, and completed flush summary", async () => {
    let uploadedPlatform: string | null = null;
    let startPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([FIRST_NAME_FIELD, PLAN_FIELD])
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports",
        ({ request }) => {
          uploadedPlatform = new URL(request.url).searchParams.get(
            "sourcePlatform"
          );

          return HttpResponse.json(UPLOADED_MAILCHIMP_JOB, { status: 201 });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async ({ request }) => {
          startPayload = await request.json();

          return HttpResponse.json({
            ...COMPLETED_MAILCHIMP_JOB,
            completedAt: null,
            processedRows: 5,
            status: "processing",
          });
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(COMPLETED_MAILCHIMP_JOB)
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            rows: [
              {
                email: "not-an-email",
                reason: "Invalid email address.",
                rowNumber: 15,
              },
            ],
            start: 0,
            total: 1,
          })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("1. Choose export source");

    const kitTile = screen.getByRole("button", { name: /^Kit\b/u });
    fireEvent.click(kitTile);
    const kitPressed = kitTile.getAttribute("aria-pressed");
    const hasKitHint = screen.queryByText(/Grow > Subscribers/u) !== null;

    const mailchimpTile = screen.getByRole("button", { name: /^Mailchimp\b/u });
    fireEvent.click(mailchimpTile);

    const zipFile = new File(["PK\u0003\u0004"], "audience-export.zip", {
      type: "application/zip",
    });

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [zipFile] },
    });

    await screen.findByRole("heading", { name: "Detected Mailchimp files" });

    const optOutSwitch = screen.getByRole("switch", {
      name: "Also mark unsubscribed rows as organization-wide opt-out",
    });

    expect({
      detectedFiles: [
        screen.queryByText("subscribed_members_export.csv") !== null,
        screen.queryByText("unsubscribed_members_export.csv") !== null,
        screen.queryByText("cleaned_members_export.csv") !== null,
      ],
      hasKitHint,
      hasTagPreview:
        screen.queryByText(
          /4 tags detected \(VIP, Press, Founder, and 1 more\)/u
        ) !== null,
      kitPressed,
      optOutChecked: optOutSwitch.getAttribute("aria-checked"),
      uploadedPlatform,
    }).toStrictEqual({
      detectedFiles: [true, true, true],
      hasKitHint: true,
      hasTagPreview: true,
      kitPressed: "true",
      optOutChecked: "true",
      uploadedPlatform: "mailchimp",
    });

    const listLabel = await screen.findByText("Weekly Roast");
    fireEvent.click(listLabel);

    fireEvent.click(
      screen.getByRole("button", { name: "Start import (15 rows)" })
    );

    const progressHeading = await screen.findByRole("heading", {
      name: "15 of 15 rows processed",
    });

    await screen.findByText("Skipped rows (1)");

    expect(startPayload).toStrictEqual({
      listIds: [NEWS.id],
      mapping: {
        emailColumn: 0,
        fields: { first_name: 1 },
        tagsColumn: 2,
      },
      optOutUnsubscribed: true,
    });
    expect({
      completeHeading:
        screen.queryByRole("heading", {
          level: 1,
          name: "Mailchimp import complete",
        }) !== null,
      consentSubnote:
        screen.queryByText("3 unsubscribed, 3 opted out") !== null,
      doneMark: progressHeading.querySelector("[data-done-mark]") !== null,
      skippedRow: screen.queryByText("Row 15: not-an-email") !== null,
      taggedSummary: screen.queryByText("9 contacts tagged") !== null,
    }).toStrictEqual({
      completeHeading: true,
      consentSubnote: true,
      doneMark: true,
      skippedRow: true,
      taggedSummary: true,
    });
  });

  it("validates importId search params and drops invalid IDs", () => {
    expect(decodeContactImportSearch({ importId: IMPORT_ID })).toStrictEqual({
      importId: IMPORT_ID,
    });
    expect(
      decodeContactImportSearch({ importId: "not-a-valid-id" })
    ).toStrictEqual({});
  });

  it("reopens an active import from importId and clears it when starting another", async () => {
    const onImportIdChange =
      vi.fn<(importId: ContactImportId | undefined) => void>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(COMPLETED_CSV_JOB)
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            rows: [
              {
                email: "not-an-email",
                reason: "Invalid email address",
                rowNumber: 3,
              },
            ],
            start: 0,
            total: 1,
          })
      )
    );

    const ControlledImport = () => {
      const [currentImportId, setCurrentImportId] = useState<
        ContactImportId | undefined
      >(() => Schema.decodeSync(ContactImportIdSchema)(IMPORT_ID));

      return (
        <ContactImportPage
          importId={currentImportId}
          onImportIdChange={(next) => {
            onImportIdChange(next);
            setCurrentImportId(next);
          }}
          organization={organization}
        />
      );
    };

    renderWithOrganizations(<ControlledImport />);

    const progressHeading = await screen.findByRole("heading", {
      name: "3 of 3 rows processed",
    });

    expect(progressHeading.querySelector("[data-done-mark]")).not.toBeNull();
    await expect(screen.findByText("Skipped rows (1)")).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Import another file" })
    );

    expect(onImportIdChange).toHaveBeenCalledWith(undefined);

    const uploadHeading = await screen.findByRole("heading", {
      name: "1. Choose export source",
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(uploadHeading);
    });
  });

  it("waits for custom fields before opening StepMapping and focuses the mapping heading", async () => {
    let startPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-fields",
        async () => {
          await delay(40);

          return HttpResponse.json([PLAN_FIELD]);
        }
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async ({ request }) => {
          startPayload = await request.json();

          return HttpResponse.json(COMPLETED_CSV_JOB);
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(UPLOADED_CSV_JOB)
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            rows: [],
            start: 0,
            total: 0,
          })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: /^Standard CSV\b/u })
    );

    const csvFile = new File(
      ["email_address,plan\npriya@example.com,pro\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    const mappingHeading = await screen.findByRole("heading", {
      name: "Target list & pre-mapped columns",
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(mappingHeading);
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start import (3 rows)" })
    );

    await expect(
      screen.findByRole("heading", {
        name: "3 of 3 rows processed",
      })
    ).resolves.toBeTruthy();
    expect(startPayload).toStrictEqual({
      mapping: { emailColumn: 0, fields: { plan: 1 } },
    });
  });

  it("renders human-readable labels in column mapping selects and supports listmonk JSON attributes", async () => {
    const listmonkJob = {
      ...UPLOADED_CSV_JOB,
      filename: "listmonk.csv",
      headers: ["email", "attributes", "notes"],
      previewSummary: {
        ...EMPTY_PREVIEW,
        optedOut: 1,
        subscribed: 2,
      },
      sampleRows: [["priya@example.com", '{"plan":"pro"}', "vip"]],
      sourcePlatform: "listmonk",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(listmonkJob, { status: 201 })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: /^listmonk\b/u })
    );

    const csvFile = new File(
      ['email,attributes,notes\npriya@example.com,"{}",vip\n'],
      "listmonk.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await screen.findByRole("heading", {
      name: "listmonk status & consent mapping",
    });

    const emailTrigger = screen.getByRole("button", { name: "Map email" });
    const attrTrigger = screen.getByRole("button", { name: "Map attributes" });
    const notesTrigger = screen.getByRole("button", { name: "Map notes" });

    expect({
      attrText: attrTrigger.textContent,
      emailText: emailTrigger.textContent,
      hasBlocklisted: screen.queryByText("Blocklisted rows") !== null,
      notesText: notesTrigger.textContent,
    }).toStrictEqual({
      attrText: expect.stringContaining("Map JSON attributes"),
      emailText: expect.stringContaining("Email (required)"),
      hasBlocklisted: true,
      notesText: expect.stringContaining("Skip column"),
    });
    expect([
      emailTrigger.textContent?.includes("__email__"),
      attrTrigger.textContent?.includes("__attributes__"),
      notesTrigger.textContent?.includes("__skip__"),
    ]).toStrictEqual([false, false, false]);
  });

  it("shows server detail banners for InvalidCsvFile and InvalidContactImportMapping errors", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(
          {
            _tag: "InvalidCsvFile",
            detail:
              "No Mailchimp member CSV files were found inside this archive.",
          },
          { status: 422 }
        )
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const zipFile = new File(["PK\u0003\u0004"], "empty-archive.zip", {
      type: "application/zip",
    });

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [zipFile] },
    });

    await expect(
      screen.findByText(
        "No Mailchimp member CSV files were found inside this archive."
      )
    ).resolves.toBeTruthy();

    server.use(
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        () =>
          HttpResponse.json(
            {
              _tag: "InvalidContactImportMapping",
              detail: "Column index 5 is out of range.",
            },
            { status: 422 }
          )
      )
    );

    const csvFile = new File(["email\na@example.com\n"], "valid.csv", {
      type: "text/csv",
    });

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await expect(
      screen.findByText("Target list & pre-mapped columns")
    ).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Start import (3 rows)" })
    );

    await expect(
      screen.findByText("Column index 5 is out of range.")
    ).resolves.toBeTruthy();
  });

  it("sets tabIndex=-1 on the hidden file input, rejects ZIP files on non-Mailchimp platforms, and ignores concurrent uploads", async () => {
    let uploadCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports",
        async () => {
          uploadCalls += 1;
          await delay(80);

          return HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 });
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: /^Kit\b/u }));

    const input = screen.getByLabelText("Import file");
    const openFilePicker = vi.spyOn(input, "click");

    const dropzoneButton = screen.getByRole("button", {
      name: "Choose CSV file",
    });

    fireEvent.click(dropzoneButton);

    const wrongZip = new File(["PK\u0003\u0004"], "export.zip", {
      type: "application/zip",
    });

    fireEvent.change(input, { target: { files: [wrongZip] } });

    expect({
      alertText: screen.getByRole("alert").textContent,
      openCalls: openFilePicker.mock.calls.length,
      tabIndex: input.getAttribute("tabindex"),
      uploadCalls,
    }).toStrictEqual({
      alertText: expect.stringContaining("isn’t a CSV file"),
      openCalls: 1,
      tabIndex: "-1",
      uploadCalls: 0,
    });

    openFilePicker.mockClear();

    const csvFile = new File(["email\nada@example.com\n"], "one.csv", {
      type: "text/csv",
    });

    fireEvent.change(input, { target: { files: [csvFile] } });
    fireEvent.change(input, { target: { files: [csvFile] } });

    const pendingDropzoneButton = await screen.findByRole("button", {
      name: "Uploading…",
    });

    fireEvent.click(pendingDropzoneButton);
    await screen.findByText("Target list & pre-mapped columns");

    expect(openFilePicker).not.toHaveBeenCalled();
    expect(uploadCalls).toBe(1);
  });

  it("enforces the 20-list limit in StepMapping, guards Cancel while starting, and maps RateLimited errors", async () => {
    const manyLists = Array.from({ length: 21 }, (_, index) => ({
      ...NEWS,
      id: `lst_01h455vb4pex5vsknk084sn${String(index).padStart(3, "a")}`,
      name: `List ${index + 1}`,
    }));

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(manyLists)
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async () => {
          await delay(50);

          return HttpResponse.json(
            { _tag: "RateLimited", retryAfterSeconds: 20 },
            { status: 429 }
          );
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const csvFile = new File(
      ["email_address,plan\npriya@example.com,pro\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await expect(
      screen.findByText("Target list & pre-mapped columns")
    ).resolves.toBeTruthy();

    const listSearch = screen.getByRole("combobox", { name: "Search lists" });

    for (let index = 1; index <= 20; index += 1) {
      fireEvent.change(listSearch, { target: { value: `List ${index}` } });
      fireEvent.click(
        screen.getByRole("option", {
          name: new RegExp(`^List ${index}\\b`, "u"),
        })
      );
    }

    fireEvent.change(listSearch, { target: { value: "List 21" } });

    const twentyFirst = screen.getByRole("option", { name: /List 21/u });

    fireEvent.click(twentyFirst);
    expect(twentyFirst.getAttribute("aria-disabled")).toBe("true");
    expect(twentyFirst.getAttribute("aria-selected")).not.toBe("true");

    fireEvent.click(
      screen.getByRole("button", { name: "Start import (3 rows)" })
    );

    const cancelButton = screen.getByRole("button", { name: "Cancel" });

    await waitFor(() => {
      expect(
        cancelButton instanceof HTMLButtonElement && cancelButton.disabled
      ).toBeTruthy();
    });

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("20 seconds");
  });

  it("shows progress and skipped-row errors with retry, and stops polling on terminal 4xx errors", async () => {
    let pollCount = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        () =>
          HttpResponse.json({
            ...COMPLETED_CSV_JOB,
            completedAt: null,
            processedRows: 1,
            skippedCount: 1,
            status: "processing",
          })
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => {
          pollCount += 1;

          return HttpResponse.json(
            { _tag: "ContactImportNotFound" },
            { status: 404 }
          );
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        () =>
          HttpResponse.json(
            { _tag: "RateLimited", retryAfterSeconds: 10 },
            { status: 429 }
          )
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const csvFile = new File(
      ["email_address,plan\npriya@example.com,pro\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Start import (3 rows)" })
    );

    await expect(
      screen.findByText(/This import is no longer available/u)
    ).resolves.toBeTruthy();
    await expect(
      screen.findByText(/Too many requests.*10 seconds/u)
    ).resolves.toBeTruthy();
    expect(pollCount).toBe(1);
  });

  it("refreshes skipped rows when skippedCount grows and handles partial failure", async () => {
    let getJobCalls = 0;
    let skippedCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        () =>
          HttpResponse.json({
            ...COMPLETED_CSV_JOB,
            completedAt: null,
            createdCount: 1,
            processedRows: 2,
            skippedCount: 1,
            status: "processing",
          })
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => {
          getJobCalls += 1;

          return HttpResponse.json({
            ...COMPLETED_CSV_JOB,
            completedAt: "2026-11-22T09:00:12.000Z",
            createdCount: 1,
            errorMessage: "Database connection interrupted.",
            processedRows: 3,
            skippedCount: 2,
            status: "failed",
          });
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        () => {
          skippedCalls += 1;

          return HttpResponse.json({
            next: null,
            previous: null,
            rows:
              skippedCalls === 1
                ? [
                    {
                      email: "bad-1",
                      reason: "Invalid email address",
                      rowNumber: 2,
                    },
                  ]
                : [
                    {
                      email: "bad-1",
                      reason: "Invalid email address",
                      rowNumber: 2,
                    },
                    {
                      email: "bad-2",
                      reason: "Invalid email address",
                      rowNumber: 3,
                    },
                  ],
            start: 0,
            total: skippedCalls === 1 ? 1 : 2,
          });
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const csvFile = new File(
      ["email_address,plan\npriya@example.com,pro\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Start import (3 rows)" })
    );

    await expect(
      screen.findByText("Database connection interrupted.")
    ).resolves.toBeTruthy();
    await expect(screen.findByText("Row 3: bad-2")).resolves.toBeTruthy();
    expect(getJobCalls).toBeGreaterThanOrEqual(1);
    expect(skippedCalls).toBeGreaterThanOrEqual(2);
  });

  it("virtualizes 100 custom fields in column mapping and 200 lists in StepMapping", async () => {
    const hundredFields = Array.from({ length: 100 }, (_, index) => ({
      ...PLAN_FIELD,
      id: `fld_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
      key: `field_${String(index + 1).padStart(3, "0")}`,
      name: `Custom field ${String(index + 1).padStart(3, "0")}`,
    }));

    const twoHundredLists = Array.from({ length: 200 }, (_, index) => ({
      ...NEWS,
      id: `lst_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
      name: `Audience list ${String(index + 1).padStart(3, "0")}`,
    }));

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json(twoHundredLists)
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json(hundredFields)
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const csvFile = new File(
      ["email_address,plan\npriya@example.com,pro\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await screen.findByText("Target list & pre-mapped columns");

    const mountedListOptions = screen.getAllByRole("option");

    expect(mountedListOptions.length).toBeGreaterThan(0);
    expect(mountedListOptions.length).toBeLessThan(35);

    fireEvent.click(screen.getByRole("button", { name: "Map plan" }));

    const fieldSearch = await screen.findByRole("combobox", {
      name: "Search map plan",
    });

    const fieldListbox = screen.getByRole("listbox", { name: "Map plan" });

    const mountedFieldOptions =
      fieldListbox.querySelectorAll('[role="option"]');

    expect(mountedFieldOptions.length).toBeGreaterThan(0);
    expect(mountedFieldOptions.length).toBeLessThan(35);

    fireEvent.change(fieldSearch, { target: { value: "094" } });
    fireEvent.click(
      await screen.findByRole("option", { name: /Custom field 094/u })
    );

    expect(
      screen.getByRole("button", { name: "Map plan" }).textContent
    ).toContain("Custom field 094 (text)");
  });

  it("shows ZeroBounce verification estimate in Step 2 and sends skipAddressVerification when toggled", async () => {
    let startPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 })
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/verification-estimate",
        () =>
          HttpResponse.json({
            alreadyMailedCount: 412,
            billableCount: 3140,
            cachedCount: 980,
            enabled: true,
            onlyUnmailed: true,
            totalUniqueCount: 4532,
            vendor: "zerobounce",
          })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async ({ request }) => {
          startPayload = await request.json();

          return HttpResponse.json(COMPLETED_CSV_JOB);
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(COMPLETED_CSV_JOB)
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        () =>
          HttpResponse.json({
            next: null,
            previous: null,
            rows: [],
            start: 0,
            total: 0,
          })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const csvFile = new File(
      ["email_address,plan\npriya@example.com,pro\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await screen.findByText("ZeroBounce verification estimate");

    expect(
      screen.getByText(
        "3,140 of 4,532 unique addresses will be sent to ZeroBounce"
      )
    ).toBeTruthy();
    expect(
      screen.getByText(
        "980 skipped (verified within 90 days), 412 skipped (already received a campaign)."
      )
    ).toBeTruthy();

    fireEvent.click(screen.getByText("Skip ZeroBounce for this import"));

    expect(
      screen.getByText(
        "0 addresses will be sent to ZeroBounce (skipped for this import)"
      )
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Start import (3 rows)" })
    );

    await waitFor(() => {
      expect(startPayload).toMatchObject({
        mapping: { emailColumn: 0, fields: { plan: 1 } },
        skipAddressVerification: true,
      });
    });
  });

  it("names MillionVerifier in the Step 2 estimate when MillionVerifier is connected", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_CSV_JOB, { status: 201 })
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/verification-estimate",
        () =>
          HttpResponse.json({
            alreadyMailedCount: 120,
            billableCount: 840,
            cachedCount: 40,
            enabled: true,
            onlyUnmailed: true,
            totalUniqueCount: 1000,
            vendor: "millionverifier",
          })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const csvFile = new File(
      ["email_address,plan\npriya@example.com,pro\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await screen.findByText("MillionVerifier verification estimate");

    expect(
      screen.getByText(
        "840 of 1,000 unique addresses will be sent to MillionVerifier"
      )
    ).toBeTruthy();

    fireEvent.click(screen.getByText("Skip MillionVerifier for this import"));

    expect(
      screen.getByText(
        "0 addresses will be sent to MillionVerifier (skipped for this import)"
      )
    ).toBeTruthy();
  });
});
