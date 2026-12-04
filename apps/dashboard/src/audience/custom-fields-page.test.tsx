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
import { CustomFieldsPage } from "./custom-fields-page.tsx";

const api = setupServer();

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const FIRST_NAME = {
  createdAt: "2026-11-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "first_name",
  name: "First name",
  type: "text",
};

const ORDERS_COUNT = {
  createdAt: "2026-11-02T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02r",
  key: "orders_count",
  name: "Orders count",
  type: "number",
};

describe("Custom fields page", () => {
  beforeAll(() => api.listen({ onUnhandledFrame: "error" }));

  afterEach(() => {
    cleanup();
    api.resetHandlers();
  });

  afterAll(() => api.close());

  it("lists custom fields with merge tags, type badges, and usage count", async () => {
    api.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([FIRST_NAME, ORDERS_COUNT])
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    await expect(screen.findByText("First name")).resolves.toBeTruthy();
    expect(screen.getByText("{{ first_name }}")).toBeTruthy();
    expect(screen.getByText("Text")).toBeTruthy();
    expect(screen.getByText("{{ orders_count }}")).toBeTruthy();
    expect(screen.getByText(/2 of 100 used/u)).toBeTruthy();
  });

  it("creates, renames, and deletes custom fields", async () => {
    let fields: (typeof FIRST_NAME)[] = [];

    api.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json(fields)
      ),
      http.post(
        "*/api/organizations/:organizationId/contact-fields",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(
            Schema.Struct({
              key: Schema.String,
              name: Schema.String,
              type: Schema.String,
            })
          )(await request.json());

          const created = {
            ...FIRST_NAME,
            key: body.key,
            name: body.name,
            type: body.type,
          };

          fields = [...fields, created];

          return HttpResponse.json(created, { status: 201 });
        }
      ),
      http.put(
        "*/api/organizations/:organizationId/contact-fields/:contactFieldId",
        async ({ request }) => {
          const body = Schema.decodeUnknownSync(
            Schema.Struct({ name: Schema.String })
          )(await request.json());

          fields = fields.map((item) => ({ ...item, name: body.name }));

          return HttpResponse.json(fields[0]);
        }
      ),
      http.delete(
        "*/api/organizations/:organizationId/contact-fields/:contactFieldId",
        () => {
          fields = [];

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    await expect(
      screen.findByText("No custom fields yet")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add field" }));

    const nameInput = await screen.findByLabelText("Field name");

    fireEvent.change(nameInput, { target: { value: "First name" } });

    const keyInput = screen.getByLabelText("Field key");

    expect(keyInput instanceof HTMLInputElement ? keyInput.value : "").toBe(
      "first_name"
    );

    fireEvent.submit(nameInput.closest("form") ?? document.body);

    await expect(screen.findByText("{{ first_name }}")).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const renameInput = await screen.findByLabelText("Field name");

    fireEvent.change(renameInput, { target: { value: "Given name" } });
    fireEvent.submit(renameInput.closest("form") ?? document.body);

    await expect(screen.findByText("Given name")).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Delete Given name" }));

    const deleteDialog = await screen.findByRole("alertdialog");

    fireEvent.submit(deleteDialog.querySelector("form") ?? deleteDialog);

    await waitFor(() => {
      expect(screen.getByText("No custom fields yet")).toBeTruthy();
    });
  });
});
