import { ContactImportIdSchema, Organization } from "@repo/domain";
import type { ContactImportId } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { delay, http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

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
  name: "Roast of the month",
  subscriptions: { pending: 0, subscribed: 10, unsubscribed: 0 },
};

const PLAN_FIELD = {
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "plan",
  name: "Plan",
  type: "text",
};

const UPLOADED_JOB = {
  completedAt: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  createdCount: 0,
  errorMessage: null,
  filename: "subscribers.csv",
  headers: ["email_address", "plan"],
  id: IMPORT_ID,
  listIds: [],
  mapping: null,
  processedRows: 0,
  sampleRows: [
    ["priya@example.com", "pro"],
    ["sam@example.com", "starter"],
  ],
  skippedCount: 0,
  startedAt: null,
  status: "pending_mapping",
  totalRows: 3,
  updatedCount: 0,
};

const COMPLETED_JOB = {
  ...UPLOADED_JOB,
  completedAt: "2026-11-22T09:00:10.000Z",
  createdCount: 2,
  listIds: [NEWS.id],
  mapping: { emailColumn: 0, fields: { plan: 1 } },
  processedRows: 3,
  skippedCount: 1,
  startedAt: "2026-11-22T09:00:02.000Z",
  status: "completed",
  updatedCount: 0,
};

describe("Contact CSV import page", () => {
  it("walks through upload, column mapping, and completed progress with skipped rows", async () => {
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
        HttpResponse.json(UPLOADED_JOB, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async ({ request }) => {
          startPayload = await request.json();

          return HttpResponse.json({
            ...COMPLETED_JOB,
            completedAt: null,
            processedRows: 1,
            status: "processing",
          });
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(COMPLETED_JOB)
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

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    await expect(
      screen.findByText("Existing opt-outs are always preserved.")
    ).resolves.toBeTruthy();

    const csvFile = new File(
      ["email_address,plan\npriya@example.com,pro\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    const input = screen.getByLabelText("CSV file");

    fireEvent.change(input, { target: { files: [csvFile] } });

    await expect(screen.findByText("subscribers.csv")).resolves.toBeTruthy();

    const listLabel = await screen.findByText("Roast of the month");

    fireEvent.click(listLabel);
    fireEvent.click(
      screen.getByRole("button", { name: "Start import (3 rows)" })
    );

    await waitFor(() => {
      expect(startPayload).toStrictEqual({
        listIds: [NEWS.id],
        mapping: { emailColumn: 0, fields: { plan: 1 } },
      });
    });

    await expect(
      screen.findByText("Finished importing subscribers.csv")
    ).resolves.toBeTruthy();
    await expect(screen.findByText("Skipped rows (1)")).resolves.toBeTruthy();
    expect(screen.getByText("Row 3: not-an-email")).toBeTruthy();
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
        () => HttpResponse.json(COMPLETED_JOB)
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

    await expect(
      screen.findByText("Finished importing subscribers.csv")
    ).resolves.toBeTruthy();
    await expect(screen.findByText("Skipped rows (1)")).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Import another file" })
    );

    expect(onImportIdChange).toHaveBeenCalledWith(undefined);

    const uploadHeading = await screen.findByRole("heading", {
      name: "Choose a CSV file",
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
        HttpResponse.json(UPLOADED_JOB, { status: 201 })
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-imports/:importId/start",
        async ({ request }) => {
          startPayload = await request.json();

          return HttpResponse.json(COMPLETED_JOB);
        }
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-imports/:importId",
        () => HttpResponse.json(UPLOADED_JOB)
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

    fireEvent.change(await screen.findByLabelText("CSV file"), {
      target: { files: [csvFile] },
    });

    const mappingHeading = await screen.findByRole("heading", {
      name: "Map CSV columns",
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(mappingHeading);
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start import (3 rows)" })
    );

    await waitFor(() => {
      expect(startPayload).toStrictEqual({
        mapping: { emailColumn: 0, fields: { plan: 1 } },
      });
    });
  });

  it("renders human-readable labels in column mapping selects instead of raw sentinel values", async () => {
    const jobWithUnmapped = {
      ...UPLOADED_JOB,
      headers: ["email_address", "plan", "notes"],
      sampleRows: [["priya@example.com", "pro", "vip"]],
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
        HttpResponse.json(jobWithUnmapped, { status: 201 })
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const csvFile = new File(
      ["email_address,plan,notes\npriya@example.com,pro,vip\n"],
      "subscribers.csv",
      { type: "text/csv" }
    );

    fireEvent.change(await screen.findByLabelText("CSV file"), {
      target: { files: [csvFile] },
    });

    const emailTrigger = await screen.findByRole("combobox", {
      name: "Map email_address",
    });

    const planTrigger = screen.getByRole("combobox", { name: "Map plan" });
    const notesTrigger = screen.getByRole("combobox", { name: "Map notes" });

    expect(emailTrigger.textContent).toContain("Email (required)");
    expect(emailTrigger.textContent).not.toContain("__email__");
    expect(planTrigger.textContent).toContain("Plan (text)");
    expect(notesTrigger.textContent).toContain("Skip column");
    expect(notesTrigger.textContent).not.toContain("__skip__");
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
            detail: "CSV has no data rows.",
          },
          { status: 422 }
        )
      )
    );

    renderWithOrganizations(<ContactImportPage organization={organization} />);

    const csvFile = new File(["email\n"], "empty-rows.csv", {
      type: "text/csv",
    });

    fireEvent.change(await screen.findByLabelText("CSV file"), {
      target: { files: [csvFile] },
    });

    await expect(
      screen.findByText("CSV has no data rows.")
    ).resolves.toBeTruthy();

    server.use(
      http.post("*/api/organizations/:organizationId/contact-imports", () =>
        HttpResponse.json(UPLOADED_JOB, { status: 201 })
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

    fireEvent.change(screen.getByLabelText("CSV file"), {
      target: { files: [csvFile] },
    });

    await expect(screen.findByText("Map CSV columns")).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Start import (3 rows)" })
    );

    await expect(
      screen.findByText("Column index 5 is out of range.")
    ).resolves.toBeTruthy();
  });
});
