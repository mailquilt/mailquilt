import { Organization } from "@repo/domain";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { ContactImportPage } from "./contact-import-page.tsx";

const api = setupServer();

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
  beforeAll(() => api.listen({ onUnhandledFrame: "error" }));

  afterEach(() => {
    cleanup();
    api.resetHandlers();
  });

  afterAll(() => api.close());

  it("walks through upload, column mapping, and completed progress with skipped rows", async () => {
    let startPayload: unknown;

    api.use(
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
});
