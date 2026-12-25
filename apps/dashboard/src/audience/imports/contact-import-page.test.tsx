import { ContactImportIdSchema, Organization } from "@repo/domain";
import type { ContactImportId } from "@repo/domain";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { delay, http, HttpResponse } from "msw";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { authClient } from "../../auth/auth-client.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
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
  pendingCount: 0,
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

const preventAnchorNav = (event: MouseEvent) => {
  if (event.target instanceof HTMLAnchorElement) {
    event.preventDefault();
  }
};

describe("Contact import page", () => {
  beforeEach(() => {
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/verification-estimate",
        () => HttpResponse.json(DISABLED_ESTIMATE)
      ),
      http.get("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json({
          imports: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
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
      name: "Columns",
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

    const emailTrigger = screen.getByRole("button", { name: /^Map email /u });

    const attrTrigger = screen.getByRole("button", {
      name: /^Map attributes /u,
    });

    const notesTrigger = screen.getByRole("button", { name: /^Map notes /u });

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
      screen.findByRole("heading", { name: "Columns" })
    ).resolves.toBeTruthy();

    const startButton = screen.getByRole("button", {
      name: "Start import (3 rows)",
    });

    await waitFor(() => {
      expect(startButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(startButton);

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
    await screen.findByRole("heading", { name: "Columns" });

    expect(openFilePicker).not.toHaveBeenCalled();
    expect(uploadCalls).toBe(1);
  });

  it("enforces the 20-list limit in StepMapping, guards Finish later while starting, and maps RateLimited errors", async () => {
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
      screen.findByRole("heading", { name: "Columns" })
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

    const finishLaterButton = screen.getByRole("button", {
      name: "Finish later",
    });

    await waitFor(() => {
      expect(
        finishLaterButton instanceof HTMLButtonElement &&
          finishLaterButton.disabled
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

    const startButton = await screen.findByRole("button", {
      name: "Start import (3 rows)",
    });

    await waitFor(() => {
      expect(startButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(startButton);

    await expect(
      screen.findByText(/This import is no longer available/u)
    ).resolves.toBeTruthy();
    await expect(
      screen.findByText(/Too many requests.*10 seconds/u, {
        selector: ":not(.sr-only)",
      })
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

    const startButton = await screen.findByRole("button", {
      name: "Start import (3 rows)",
    });

    await waitFor(() => {
      expect(startButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(startButton);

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

    await screen.findByRole("heading", { name: "Columns" });

    const mountedListOptions = screen.getAllByRole("option");

    expect(mountedListOptions.length).toBeGreaterThan(0);
    expect(mountedListOptions.length).toBeLessThan(35);

    fireEvent.click(screen.getByRole("button", { name: /^Map plan /u }));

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
      screen.getByRole("button", { name: /^Map plan /u }).textContent
    ).toContain("Custom field 094");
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

  it("defaults opt-out on for Kit imports with unsubscribed rows and 0 lists, marks state as status, and reports opted-out count", async () => {
    let startPayload: unknown;

    const kitUploadedJob = {
      ...UPLOADED_CSV_JOB,
      filename: "kit-subscribers.csv",
      headers: ["email", "state", "tags"],
      previewSummary: {
        ...EMPTY_PREVIEW,
        detectedTagCount: 1,
        sampleTags: ["vip"],
        subscribed: 2,
        unsubscribed: 1,
      },
      sampleRows: [
        ["priya@example.com", "active", "vip"],
        ["sam@example.com", "cancelled", ""],
      ],
      sourceFiles: [],
      sourcePlatform: "kit",
      totalRows: 3,
    };

    const kitCompletedJob = {
      ...kitUploadedJob,
      completedAt: "2026-11-22T09:00:10.000Z",
      createdCount: 3,
      listIds: [],
      mapping: {
        attributesColumn: null,
        emailColumn: 0,
        fields: {},
        tagsColumn: 2,
      },
      optedOutCount: 1,
      optOutUnsubscribed: true,
      processedRows: 3,
      startedAt: "2026-11-22T09:00:02.000Z",
      status: "completed",
      taggedCount: 1,
      unsubscribedCount: 0,
      updatedCount: 0,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(kitUploadedJob, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async ({ request }) => {
          startPayload = await request.json();

          return HttpResponse.json(kitCompletedJob);
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(kitCompletedJob)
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

    fireEvent.click(await screen.findByRole("button", { name: /^Kit\b/u }));

    const csvFile = new File(
      [
        "email,state,tags\npriya@example.com,active,vip\nsam@example.com,cancelled,\n",
      ],
      "kit-subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await screen.findByRole("heading", {
      name: "Kit status & consent mapping",
    });

    const optOutSwitch = screen.getByRole("switch", {
      name: "Also mark unsubscribed rows as organization-wide opt-out",
    });

    expect({
      hasMatchedCount: screen.queryByText("3 of 3 mapped") !== null,
      hasNoListsNote:
        screen.queryByText(/No lists in this organization yet/u) !== null,
      hasOldHeading:
        screen.queryByRole("heading", {
          name: "Target list & pre-mapped columns",
        }) !== null,
      hasOldKeepCopy:
        screen.queryByText(/keep their unsubscribed status/u) !== null,
      hasOldSubscribeCopy:
        screen.queryByText(/will subscribe to your selected list/u) !== null,
      hasOptOutCopy:
        screen.queryByText(
          /will be recorded with an organization-wide opt-out so they are never emailed/u
        ) !== null,
      hasPreMappedHeading:
        screen.queryByRole("heading", { name: "Columns" }) !== null,
      hasStatePicker:
        screen.queryByRole("button", { name: /^Map state /u }) !== null,
      hasStateStatusLabel:
        screen
          .getByRole("button", { name: /^Map state /u })
          .textContent?.includes("Mapped as status") ?? false,
      hasWithoutListCopy:
        screen.queryByText(
          /will be imported as contacts without subscribing to a list/u
        ) !== null,
      optOutChecked: optOutSwitch.getAttribute("aria-checked"),
    }).toStrictEqual({
      hasMatchedCount: true,
      hasNoListsNote: true,
      hasOldHeading: false,
      hasOldKeepCopy: false,
      hasOldSubscribeCopy: false,
      hasOptOutCopy: true,
      hasPreMappedHeading: true,
      hasStatePicker: true,
      hasStateStatusLabel: true,
      hasWithoutListCopy: true,
      optOutChecked: "true",
    });

    const startButton = screen.getByRole("button", {
      name: "Start import (3 rows)",
    });

    await waitFor(() => {
      expect(startButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(startButton);

    await screen.findByRole(
      "heading",
      { name: "3 of 3 rows processed" },
      { timeout: 4000 }
    );

    expect(startPayload).toStrictEqual({
      mapping: { emailColumn: 0, fields: {}, tagsColumn: 2 },
      optOutUnsubscribed: true,
    });
    expect(screen.queryByText("1 opted out")).not.toBeNull();
    expect(screen.queryByText("Consent preserved")).toBeNull();
  });

  it("warns when unchecking opt-out with 0 lists and does not show Consent preserved when 0 unsubscribes or opt-outs were recorded", async () => {
    let startPayload: unknown;

    const kitUploadedJob = {
      ...UPLOADED_CSV_JOB,
      filename: "kit-subscribers.csv",
      headers: ["email", "state"],
      previewSummary: {
        ...EMPTY_PREVIEW,
        subscribed: 2,
        unsubscribed: 1,
      },
      sampleRows: [
        ["priya@example.com", "active"],
        ["sam@example.com", "cancelled"],
      ],
      sourceFiles: [],
      sourcePlatform: "kit",
      totalRows: 3,
    };

    const kitCompletedJob = {
      ...kitUploadedJob,
      completedAt: "2026-11-22T09:00:10.000Z",
      createdCount: 3,
      listIds: [],
      mapping: {
        attributesColumn: null,
        emailColumn: 0,
        fields: {},
        tagsColumn: null,
      },
      optedOutCount: 0,
      optOutUnsubscribed: false,
      processedRows: 3,
      startedAt: "2026-11-22T09:00:02.000Z",
      status: "completed",
      unsubscribedCount: 0,
      updatedCount: 0,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(kitUploadedJob, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async ({ request }) => {
          startPayload = await request.json();

          return HttpResponse.json(kitCompletedJob);
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(kitCompletedJob)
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

    fireEvent.click(await screen.findByRole("button", { name: /^Kit\b/u }));

    const csvFile = new File(
      ["email,state\npriya@example.com,active\nsam@example.com,cancelled\n"],
      "kit-subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await screen.findByRole("heading", {
      name: "Kit status & consent mapping",
    });

    const optOutSwitch = screen.getByRole("switch", {
      name: "Also mark unsubscribed rows as organization-wide opt-out",
    });

    fireEvent.click(optOutSwitch);

    expect({
      hasNotPreserved: screen.queryByText("Not preserved") !== null,
      hasWarning:
        screen.queryByText("Unsubscribed rows won’t be recorded") !== null,
      hasWithoutOptOutCopy:
        screen.queryByText(
          /will be imported as contacts without recording an unsubscribe or opt-out/u
        ) !== null,
      optOutChecked: optOutSwitch.getAttribute("aria-checked"),
    }).toStrictEqual({
      hasNotPreserved: true,
      hasWarning: true,
      hasWithoutOptOutCopy: true,
      optOutChecked: "false",
    });

    const startButton = screen.getByRole("button", {
      name: "Start import (3 rows)",
    });

    await waitFor(() => {
      expect(startButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(startButton);

    await screen.findByRole(
      "heading",
      { name: "3 of 3 rows processed" },
      { timeout: 4000 }
    );

    expect(startPayload).toStrictEqual({
      mapping: { emailColumn: 0, fields: {} },
    });
    expect({
      hasConsentPreserved: screen.queryByText("Consent preserved") !== null,
      hasNotRecorded:
        screen.queryByText("Not recorded (no list selected)") !== null,
    }).toStrictEqual({
      hasConsentPreserved: false,
      hasNotRecorded: true,
    });
  });

  it("warns when clearing selected lists on Mailchimp after unchecking opt-out and reports no new changes accurately", async () => {
    const mailchimpNoNewChangesJob = {
      ...COMPLETED_MAILCHIMP_JOB,
      optedOutCount: 0,
      optOutUnsubscribed: false,
      unsubscribedCount: 0,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([FIRST_NAME_FIELD, PLAN_FIELD])
      ),
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_MAILCHIMP_JOB, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        () => HttpResponse.json(mailchimpNoNewChangesJob)
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(mailchimpNoNewChangesJob)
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

    const zipFile = new File(["PK\u0003\u0004"], "audience-export.zip", {
      type: "application/zip",
    });

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [zipFile] },
    });

    await screen.findByRole("heading", { name: "Detected Mailchimp files" });

    const hasWithoutListBeforeSelect =
      screen.queryByText(
        /will be imported as contacts without subscribing to a list/u
      ) !== null;

    fireEvent.click(await screen.findByText("Weekly Roast"));

    const hasSubscribeAfterSelect =
      screen.queryByText(/will subscribe to your selected list/u) !== null;

    fireEvent.click(
      screen.getByRole("switch", {
        name: "Also mark unsubscribed rows as organization-wide opt-out",
      })
    );

    const hasWarningWithList =
      screen.queryByText("Unsubscribed rows won’t be recorded") !== null;

    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));

    const hasWarningAfterClear =
      screen.queryByText("Unsubscribed rows won’t be recorded") !== null;

    const hasWithoutOptOutAfterClear =
      screen.queryByText(
        /will be imported as contacts without recording an unsubscribe or opt-out/u
      ) !== null;

    fireEvent.click(screen.getByText("Weekly Roast"));

    const hasWarningAfterReselect =
      screen.queryByText("Unsubscribed rows won’t be recorded") !== null;

    expect({
      hasSubscribeAfterSelect,
      hasWarningAfterClear,
      hasWarningAfterReselect,
      hasWarningWithList,
      hasWithoutListBeforeSelect,
      hasWithoutOptOutAfterClear,
    }).toStrictEqual({
      hasSubscribeAfterSelect: true,
      hasWarningAfterClear: true,
      hasWarningAfterReselect: false,
      hasWarningWithList: false,
      hasWithoutListBeforeSelect: true,
      hasWithoutOptOutAfterClear: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start import (15 rows)" })
    );

    await screen.findByRole("heading", { name: "15 of 15 rows processed" });

    expect({
      hasConsentPreserved: screen.queryByText("Consent preserved") !== null,
      hasNoneNewlyRecorded: screen.queryByText("None newly recorded") !== null,
    }).toStrictEqual({
      hasConsentPreserved: false,
      hasNoneNewlyRecorded: true,
    });
  });

  it("starts opt-out off on non-Mailchimp imports when lists exist, warns until a list or opt-out is chosen, and keeps status columns mappable", async () => {
    let startPayload: unknown;

    const kitUploadedJob = {
      ...UPLOADED_CSV_JOB,
      filename: "kit-subscribers.csv",
      headers: ["email", "state"],
      previewSummary: {
        ...EMPTY_PREVIEW,
        subscribed: 2,
        unsubscribed: 1,
      },
      sampleRows: [
        ["priya@example.com", "active"],
        ["sam@example.com", "cancelled"],
      ],
      sourceFiles: [],
      sourcePlatform: "kit",
      totalRows: 3,
    };

    const kitCompletedJob = {
      ...kitUploadedJob,
      completedAt: "2026-11-22T09:00:10.000Z",
      createdCount: 3,
      listIds: [NEWS.id],
      mapping: {
        attributesColumn: null,
        emailColumn: 0,
        fields: {},
        tagsColumn: null,
      },
      optedOutCount: 0,
      optOutUnsubscribed: false,
      processedRows: 3,
      startedAt: "2026-11-22T09:00:02.000Z",
      status: "completed",
      unsubscribedCount: 1,
      updatedCount: 0,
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
        HttpResponse.json(kitUploadedJob, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async ({ request }) => {
          startPayload = await request.json();

          return HttpResponse.json(kitCompletedJob);
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(kitCompletedJob)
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

    fireEvent.click(await screen.findByRole("button", { name: /^Kit\b/u }));

    const csvFile = new File(
      ["email,state\npriya@example.com,active\nsam@example.com,cancelled\n"],
      "kit-subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await screen.findByRole("heading", {
      name: "Kit status & consent mapping",
    });

    const optOutSwitch = screen.getByRole("switch", {
      name: "Also mark unsubscribed rows as organization-wide opt-out",
    });

    const optOutBeforeList = optOutSwitch.getAttribute("aria-checked");

    const hasWarningBeforeList =
      screen.queryByText("Unsubscribed rows won’t be recorded") !== null;

    fireEvent.click(await screen.findByText("Weekly Roast"));

    const optOutAfterList = optOutSwitch.getAttribute("aria-checked");

    const hasWarningAfterList =
      screen.queryByText("Unsubscribed rows won’t be recorded") !== null;

    const statePicker = screen.getByRole("button", { name: /^Map state /u });
    fireEvent.click(statePicker);
    fireEvent.click(await screen.findByRole("option", { name: /Plan/u }));

    const labelAfterMappingToField = screen.getByRole("button", {
      name: /^Map state /u,
    }).textContent;

    fireEvent.click(screen.getByRole("button", { name: /^Map state /u }));
    fireEvent.click(await screen.findByText("Mapped as status"));

    const labelAfterReturningToStatus = screen.getByRole("button", {
      name: /^Map state /u,
    }).textContent;

    expect({
      hasWarningAfterList,
      hasWarningBeforeList,
      labelAfterMappingToField:
        labelAfterMappingToField?.includes("Plan") ?? false,
      labelAfterReturningToStatus:
        labelAfterReturningToStatus?.includes("Mapped as status") ?? false,
      optOutAfterList,
      optOutBeforeList,
    }).toStrictEqual({
      hasWarningAfterList: false,
      hasWarningBeforeList: true,
      labelAfterMappingToField: true,
      labelAfterReturningToStatus: true,
      optOutAfterList: "false",
      optOutBeforeList: "false",
    });

    const startButton = screen.getByRole("button", {
      name: "Start import (3 rows)",
    });

    await waitFor(() => {
      expect(startButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(startButton);

    await screen.findByRole(
      "heading",
      { name: "3 of 3 rows processed" },
      { timeout: 4000 }
    );

    expect(startPayload).toStrictEqual({
      listIds: [NEWS.id],
      mapping: { emailColumn: 0, fields: {} },
    });
  });

  it.each([
    {
      filename: "substack.csv",
      headers: ["email", "email_disabled", "active_subscription"],
      ignoredHeaders: ["active_subscription"],
      platform: "substack" as const,
      sourceFiles: [],
      statusHeaders: ["email_disabled"],
    },
    {
      filename: "substack-active-only.csv",
      headers: ["email", "active_subscription"],
      ignoredHeaders: [],
      platform: "substack" as const,
      sourceFiles: [],
      statusHeaders: ["active_subscription"],
    },
    {
      filename: "sendy.csv",
      headers: ["email", "unsubscribed", "bounced"],
      ignoredHeaders: [],
      platform: "sendy" as const,
      sourceFiles: [],
      statusHeaders: ["unsubscribed", "bounced"],
    },
    {
      filename: "mailchimp.csv",
      headers: ["Email Address", "STATUS"],
      ignoredHeaders: [],
      platform: "mailchimp" as const,
      sourceFiles: [],
      statusHeaders: ["STATUS"],
    },
    {
      filename: "unsubscribed_members.csv",
      headers: ["Email Address", "STATUS"],
      ignoredHeaders: ["STATUS"],
      platform: "mailchimp" as const,
      sourceFiles: [],
      statusHeaders: [],
    },
    {
      filename: "standard.csv",
      headers: ["email", "status"],
      ignoredHeaders: ["status"],
      platform: "csv" as const,
      sourceFiles: [],
      statusHeaders: [],
    },
  ])(
    "labels auto-detected $platform status columns ($filename) as Mapped as status instead of Skip column",
    async ({
      filename,
      headers,
      ignoredHeaders,
      platform,
      sourceFiles,
      statusHeaders,
    }) => {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.get("*/api/organizations/:organizationId/lists", () =>
          HttpResponse.json([])
        ),
        http.get("*/api/organizations/:organizationId/contact-fields", () =>
          HttpResponse.json([])
        ),
        http.post("*/api/organizations/:organizationId/contact-imports", () =>
          HttpResponse.json(
            {
              ...UPLOADED_CSV_JOB,
              filename,
              headers,
              sampleRows: [],
              sourceFiles,
              sourcePlatform: platform,
            },
            { status: 201 }
          )
        )
      );

      renderWithOrganizations(
        <ContactImportPage organization={organization} />
      );

      const file = new File(
        [`${headers.join(",")}\na@example.com\n`],
        filename,
        { type: "text/csv" }
      );

      fireEvent.change(await screen.findByLabelText("Import file"), {
        target: { files: [file] },
      });

      await screen.findByRole("heading", { name: "Columns" });

      expect({
        ignoredLabels: ignoredHeaders.map((header) =>
          screen
            .getByRole("button", { name: new RegExp(`^Map ${header} `, "u") })
            .textContent?.includes("Skip column")
        ),
        statusLabels: statusHeaders.map((header) =>
          screen
            .getByRole("button", { name: new RegExp(`^Map ${header} `, "u") })
            .textContent?.includes("Mapped as status")
        ),
      }).toStrictEqual({
        ignoredLabels: ignoredHeaders.map(() => true),
        statusLabels: statusHeaders.map(() => true),
      });
    }
  );

  it("shows Recent imports below upload, reopens a job, and surfaces load errors cleanly", async () => {
    let failList = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.get("*/api/organizations/:organizationId/contact-imports", () => {
        if (failList) {
          return HttpResponse.json({ _tag: "InternalError" }, { status: 500 });
        }

        return HttpResponse.json({
          imports: [
            COMPLETED_CSV_JOB,
            {
              ...UPLOADED_CSV_JOB,
              filename: "pending.csv",
              id: "imp_01h455vb4pex5vsknk084sn02r",
              processedRows: 0,
              totalRows: 7,
            },
          ],
          next: null,
          previous: null,
          start: 0,
          total: 2,
        });
      }),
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
                email: "=CMD()",
                reason: "Invalid email address.",
                rowNumber: 3,
              },
            ],
            start: 0,
            total: 1,
          })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("Recent imports didn’t load");

    failList = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByText("subscribers.csv");
    expect(screen.getByText("Completed")).toBeDefined();
    expect(screen.getByText(/7 rows/u).textContent).not.toContain(
      "0 of 7 rows"
    );

    fireEvent.click(screen.getByRole("button", { name: "View summary" }));

    await screen.findByRole("heading", { name: "Import complete" });
    await expect(
      screen.findByRole("button", { name: "Download skipped rows CSV" })
    ).resolves.toBeDefined();
    expect(screen.queryByText(/Imported \d+ contact/u)).toBeNull();
  });

  it("downloads formula-safe skipped rows CSV across pages", async () => {
    const createObjectUrlSpy = vi.spyOn(URL, "createObjectURL");

    document.addEventListener("click", preventAnchorNav, true);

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
        () => HttpResponse.json({ ...COMPLETED_CSV_JOB, skippedCount: 2 })
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        ({ request }) => {
          const after = new URL(request.url).searchParams.get("after");

          if (after === null) {
            return HttpResponse.json({
              next: 1,
              previous: null,
              rows: [
                {
                  email: "=HYPERLINK(1)",
                  reason: 'Bad, "quoted"',
                  rowNumber: 1,
                },
              ],
              start: 0,
              total: 2,
            });
          }

          return HttpResponse.json({
            next: null,
            previous: 1,
            rows: [
              {
                email: "+bad@example.com",
                reason: "Duplicate email.",
                rowNumber: 2,
              },
            ],
            start: 1,
            total: 2,
          });
        }
      )
    );

    renderWithOrganizations(
      <ContactImportPage
        importId={ContactImportIdSchema.make(IMPORT_ID)}
        organization={organization}
      />
    );

    const downloadButton = await screen.findByRole("button", {
      name: "Download skipped rows CSV",
    });

    fireEvent.click(downloadButton);

    await waitFor(() => {
      expect(createObjectUrlSpy).toHaveBeenCalledOnce();
    });

    const blob = createObjectUrlSpy.mock.calls[0]?.[0];
    const csvText = blob instanceof Blob ? await blob.text() : undefined;

    document.removeEventListener("click", preventAnchorNav, true);
    createObjectUrlSpy.mockRestore();

    expect(csvText).toBe(
      'row_number,email,reason\r\n1,\'=HYPERLINK(1),"Bad, ""quoted"""\r\n2,\'+bad@example.com,Duplicate email.\r\n'
    );
  });

  it("stops skipped-rows CSV export on non-monotonic cursors and notifies sign-in on SignInRequired", async () => {
    const createObjectUrlSpy = vi.spyOn(URL, "createObjectURL");
    let skippedCalls = 0;

    document.addEventListener("click", preventAnchorNav, true);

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
        () => HttpResponse.json({ ...COMPLETED_CSV_JOB, skippedCount: 2 })
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        ({ request }) => {
          skippedCalls += 1;
          const after = new URL(request.url).searchParams.get("after");

          if (after === null) {
            return HttpResponse.json({
              next: 5,
              previous: null,
              rows: [
                {
                  email: "first@example.com",
                  reason: "Invalid email.",
                  rowNumber: 5,
                },
              ],
              start: 0,
              total: 2,
            });
          }

          return HttpResponse.json({
            next: 5,
            previous: 5,
            rows: [
              {
                email: "second@example.com",
                reason: "Duplicate email.",
                rowNumber: 6,
              },
            ],
            start: 1,
            total: 2,
          });
        }
      )
    );

    renderWithOrganizations(
      <ContactImportPage
        importId={ContactImportIdSchema.make(IMPORT_ID)}
        organization={organization}
      />
    );

    const downloadButton = await screen.findByRole("button", {
      name: "Download skipped rows CSV",
    });

    fireEvent.click(downloadButton);

    await waitFor(() => {
      expect(createObjectUrlSpy).toHaveBeenCalledOnce();
    });

    document.removeEventListener("click", preventAnchorNav, true);
    createObjectUrlSpy.mockRestore();

    expect(skippedCalls).toBe(3);

    let sessionSignals = 0;

    const unsubscribe = authClient.$store.atoms.$sessionSignal?.listen(() => {
      sessionSignals += 1;
    });

    server.use(
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/skipped-rows",
        () => HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    try {
      fireEvent.click(downloadButton);

      await expect(screen.findByRole("alert")).resolves.toHaveProperty(
        "textContent",
        "You’ve been signed out. Sign in again, then try again."
      );
      expect(sessionSignals).toBeGreaterThan(0);
    } finally {
      unsubscribe?.();
    }
  });

  it("supports inline custom field creation, verification estimate error retry, tag cap warning, and listmonk attribute warnings", async () => {
    let createdFieldPayload: unknown;
    let failEstimate = true;

    const listmonkJob = {
      ...UPLOADED_CSV_JOB,
      filename: "listmonk.csv",
      headers: ["email", "attributes", "tags"],
      previewSummary: {
        ...EMPTY_PREVIEW,
        detectedTagCount: 505,
        sampleTags: ["vip", "beta"],
      },
      sampleRows: [
        ["ada@example.com", '{"city":"London","plan":"pro"}', "vip"],
      ],
      sourcePlatform: "listmonk",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(listmonkJob)
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/verification-estimate",
        () => {
          if (failEstimate) {
            return HttpResponse.json(
              { _tag: "InternalError" },
              { status: 500 }
            );
          }

          return HttpResponse.json({
            alreadyMailedCount: 0,
            billableCount: 3,
            cachedCount: 0,
            enabled: true,
            onlyUnmailed: false,
            totalUniqueCount: 3,
            vendor: "zerobounce",
          });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-fields",
        async ({ request }) => {
          createdFieldPayload = await request.json();

          return HttpResponse.json(
            {
              createdAt: "2026-11-22T09:00:00.000Z",
              id: "fld_01h455vb4pex5vsknk084sn02z",
              key: "city",
              name: "city",
              type: "text",
            },
            { status: 201 }
          );
        }
      )
    );

    renderWithOrganizations(
      <ContactImportPage
        importId={ContactImportIdSchema.make(IMPORT_ID)}
        organization={organization}
      />
    );

    await screen.findByText("Couldn’t load verification estimate");
    expect(
      screen.getByText("Unmapped listmonk attributes detected")
    ).toBeDefined();

    failEstimate = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("ZeroBounce verification estimate");

    const mapTagsButton = screen.getByRole("button", { name: /^Map tags /u });
    fireEvent.click(mapTagsButton);
    fireEvent.click(
      await screen.findByRole("option", { name: /Import as Tags/u })
    );
    await screen.findByText("Tag limit may be reached");

    fireEvent.click(
      screen.getAllByRole("button", { name: "Create custom field" })[0] ??
        document.body
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Create custom field",
    });

    fireEvent.submit(dialog.querySelector("form") ?? document.body);

    await waitFor(() => {
      expect(createdFieldPayload).toStrictEqual({
        key: "city",
        name: "city",
        type: "text",
      });
    });
  });

  it("labels double opt-in lists in the import picker and summarizes confirmation emails above Start import", async () => {
    const doubleOptInList = {
      ...NEWS,
      doubleOptIn: true,
      id: "lst_01h455vb4pex5vsknk084sn02z",
      name: "VIP Double Opt-in",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS, doubleOptInList])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.get("*/api/organizations/:organizationId/tags", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(UPLOADED_CSV_JOB)
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId/verification-estimate",
        () =>
          HttpResponse.json({
            alreadyMailedCount: 0,
            billableCount: 0,
            cachedCount: 0,
            onlyUnmailed: true,
            totalUniqueCount: 2,
            vendor: null,
          })
      )
    );

    renderWithOrganizations(
      <ContactImportPage
        importId={ContactImportIdSchema.make(IMPORT_ID)}
        organization={organization}
      />
    );

    const doubleOption = await screen.findByRole("option", {
      name: /VIP Double Opt-in/u,
    });

    const singleOption = screen.getByRole("option", {
      name: /Weekly Roast/u,
    });

    expect({
      doubleHasTag: doubleOption.textContent?.includes("Double opt-in"),
      noBannerYet:
        screen.queryByText(/Double opt-in is on for VIP Double Opt-in/u) ===
        null,
      singleHasTag: singleOption.textContent?.includes("Single opt-in"),
    }).toStrictEqual({
      doubleHasTag: true,
      noBannerYet: true,
      singleHasTag: true,
    });

    fireEvent.click(doubleOption);

    await expect(
      screen.findByText(
        /Double opt-in is on for VIP Double Opt-in: eligible new contacts will stay Pending and receive confirmation emails\./u
      )
    ).resolves.toBeDefined();
  });

  it("shows pending confirmation counts on completed imports and hides the row when zero", async () => {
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
        () =>
          HttpResponse.json({
            ...COMPLETED_CSV_JOB,
            pendingCount: 12,
            skippedCount: 0,
            totalRows: 14,
            processedRows: 14,
          })
      )
    );

    renderWithOrganizations(
      <ContactImportPage
        importId={ContactImportIdSchema.make(IMPORT_ID)}
        organization={organization}
      />
    );

    await screen.findByText("Pending confirmation");

    expect(
      screen.queryByText("Waiting for double opt-in confirmation")
    ).not.toBeNull();
    expect(screen.queryByText("12")).not.toBeNull();
  });

  it("hides pending confirmation when pendingCount is zero", async () => {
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
        () =>
          HttpResponse.json({
            ...COMPLETED_CSV_JOB,
            pendingCount: 0,
            skippedCount: 0,
          })
      )
    );

    renderWithOrganizations(
      <ContactImportPage
        importId={ContactImportIdSchema.make(IMPORT_ID)}
        organization={organization}
      />
    );

    await screen.findByRole("heading", { name: "Import complete" });

    expect(screen.queryByText("Pending confirmation")).toBeNull();
  });

  it("discards a pending_mapping import from the mapping step after confirmation", async () => {
    let deletedId: string | undefined;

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
        () => HttpResponse.json(UPLOADED_CSV_JOB)
      ),
      http.delete(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        ({ params }) => {
          deletedId = String(params.importId);

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    const ControlledImport = () => {
      const [currentImportId, setCurrentImportId] = useState<
        ContactImportId | undefined
      >(() => ContactImportIdSchema.make(IMPORT_ID));

      return (
        <ContactImportPage
          importId={currentImportId}
          onImportIdChange={setCurrentImportId}
          organization={organization}
        />
      );
    };

    renderWithOrganizations(<ControlledImport />);

    const discardButton = await screen.findByRole("button", {
      name: "Discard import",
    });

    fireEvent.click(discardButton);

    const dialog = await screen.findByRole("alertdialog", {
      name: "Discard import?",
    });

    expect(dialog.textContent).toContain(
      "Discard this uploaded file? The staged rows will be permanently removed and nothing will be imported."
    );

    fireEvent.click(screen.getByRole("button", { name: "Discard import" }));

    await screen.findByRole("heading", { name: "1. Choose export source" });
    await expect(screen.findByText("Import discarded")).resolves.toBeDefined();
    expect(deletedId).toBe(IMPORT_ID);
  });

  it("shows Discard only for pending_mapping rows in Recent imports, displays pending confirmation counts, and removes confirmed discards", async () => {
    const pendingId = "imp_01h455vb4pex5vsknk084sn02r";
    let pendingDiscarded = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.get("*/api/organizations/:organizationId/contact-imports", () => {
        const imports = [
          {
            ...COMPLETED_CSV_JOB,
            pendingCount: 5,
          },
          ...(pendingDiscarded
            ? []
            : [
                {
                  ...UPLOADED_CSV_JOB,
                  filename: "draft-upload.csv",
                  id: pendingId,
                  totalRows: 7,
                },
              ]),
        ];

        return HttpResponse.json({
          imports,
          next: null,
          previous: null,
          start: 0,
          total: imports.length,
        });
      }),
      http.delete(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        ({ params }) => {
          if (params.importId === pendingId) {
            pendingDiscarded = true;
          }

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByText("draft-upload.csv");

    expect(screen.getByText(/5 pending confirmation/u)).toBeDefined();
    expect(screen.getAllByRole("button", { name: /^Discard /u })).toHaveLength(
      1
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Discard draft-upload.csv" })
    );
    await screen.findByRole("alertdialog", { name: "Discard import?" });
    fireEvent.click(screen.getByRole("button", { name: "Discard import" }));

    await waitFor(() => {
      expect(screen.queryByText("draft-upload.csv")).toBeNull();
    });
    expect(pendingDiscarded).toBeTruthy();
  });

  it("shows a clear message when discarding an import that was already started", async () => {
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
        () => HttpResponse.json(UPLOADED_CSV_JOB)
      ),
      http.delete(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () =>
          HttpResponse.json(
            { _tag: "ContactImportNotStartable" },
            { status: 409 }
          )
      )
    );

    renderWithOrganizations(
      <ContactImportPage
        importId={ContactImportIdSchema.make(IMPORT_ID)}
        organization={organization}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Discard import" })
    );
    await screen.findByRole("alertdialog", { name: "Discard import?" });
    fireEvent.click(screen.getByRole("button", { name: "Discard import" }));

    await expect(
      screen.findByText(
        "This import has already been started and can’t be discarded."
      )
    ).resolves.toBeDefined();
  });

  it("shows the suppressions-first callout only on CSV-only sources with zero suppressions and persists X dismissal per organization", async () => {
    localStorage.clear();
    let suppressionTotal = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: suppressionTotal,
        })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByRole("button", { name: /Mailchimp/u });
    expect(
      screen.queryByText(/Importing a CSV of active subscribers only\?/u)
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Standard CSV/u }));

    await expect(
      screen.findByText(/Importing a CSV of active subscribers only\?/u)
    ).resolves.toBeDefined();

    const importLink = screen.getByRole("link", {
      name: "Import suppressions",
    });

    expect(importLink.getAttribute("href")).toBe("/suppressions");

    const dismissButton = screen.getByRole("button", {
      name: "Dismiss suppressions reminder",
    });

    const beforeDismiss = {
      dismissText: dismissButton.textContent,
      importHref: importLink.getAttribute("href"),
    };

    fireEvent.click(dismissButton);

    expect({
      ...beforeDismiss,
      calloutGone:
        screen.queryByText(/Importing a CSV of active subscribers only\?/u) ===
        null,
      persisted: localStorage.getItem(
        `mailquilt.import-suppressions-dismissed.${ACME.id}`
      ),
    }).toStrictEqual({
      calloutGone: true,
      dismissText: "",
      importHref: "/suppressions",
      persisted: "1",
    });

    cleanup();
    localStorage.clear();
    suppressionTotal = 3;

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: /Kit/u }));

    await vi.waitFor(() => {
      expect(
        screen.queryByText(/Importing a CSV of active subscribers only\?/u)
      ).toBeNull();
    });
  });

  it("blocks Start import while verification estimate is errored, uses 2,000 batch copy, and omits empty Recent imports hairline", async () => {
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
          HttpResponse.json({ _tag: "OrganizationNotFound" }, { status: 500 })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await screen.findByLabelText("Import file");
    expect(document.querySelector(".border-t.border-kumo-hairline")).toBeNull();

    const csvFile = new File(["email\na@example.com\n"], "subscribers.csv", {
      type: "text/csv",
    });

    fireEvent.change(screen.getByLabelText("Import file"), {
      target: { files: [csvFile] },
    });

    await screen.findByText("Couldn’t load verification estimate");

    const startButton = screen.getByRole("button", {
      name: "Start import (3 rows)",
    });

    expect(startButton.hasAttribute("disabled")).toBeTruthy();
    expect(screen.getByText(/batches of 2,000 rows/u)).toBeDefined();
  });

  it("shows separate unsubscribed and opted-out counts instead of a merged Math.max total when optOutUnsubscribed is enabled", async () => {
    const overlappingJob = {
      ...COMPLETED_CSV_JOB,
      optedOutCount: 3,
      optOutUnsubscribed: true,
      skippedCount: 0,
      unsubscribedCount: 5,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([PLAN_FIELD])
      ),
      http.get("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json([overlappingJob])
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(overlappingJob)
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

    renderWithOrganizations(
      <ContactImportPage
        importId={ContactImportIdSchema.make(IMPORT_ID)}
        organization={organization}
      />
    );

    await expect(
      screen.findByText("5 unsubscribed, 3 opted out")
    ).resolves.toBeDefined();
    expect(screen.getByText("Counts may overlap")).toBeDefined();
  });
});
