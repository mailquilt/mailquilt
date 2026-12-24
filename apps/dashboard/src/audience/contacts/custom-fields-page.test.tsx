import { Organization } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { CustomFieldsPage } from "./custom-fields-page.tsx";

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
  it("lists custom fields with merge tags, type badges, and usage count", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([FIRST_NAME, ORDERS_COUNT])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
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

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json(fields)
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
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

    fireEvent.click(
      screen.getByRole("button", { name: "More for First name" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));

    const renameInput = await screen.findByLabelText("Field name");

    fireEvent.change(renameInput, { target: { value: "Given name" } });
    fireEvent.submit(renameInput.closest("form") ?? document.body);

    await expect(screen.findByText("Given name")).resolves.toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "More for Given name" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const deleteDialog = await screen.findByRole("alertdialog");

    fireEvent.submit(deleteDialog.querySelector("form") ?? deleteDialog);

    await waitFor(() => {
      expect(screen.getByText("No custom fields yet")).toBeTruthy();
    });
  });

  it("auto-suggests key across character-by-character typing, truncates to 64 chars, and renders labeled field type", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Add field" }));

    const nameInput = await screen.findByLabelText("Field name");
    const keyInput = screen.getByLabelText("Field key");
    const typeTrigger = screen.getByRole("combobox", { name: "Field type" });

    expect(typeTrigger.textContent).toContain("Text");

    let typed = "";

    for (const char of "First name") {
      typed += char;
      fireEvent.change(nameInput, { target: { value: typed } });
    }

    expect(keyInput instanceof HTMLInputElement ? keyInput.value : "").toBe(
      "first_name"
    );

    const longName = `${"a".repeat(63)} beta gamma`;

    fireEvent.change(nameInput, { target: { value: longName } });

    const truncatedKey =
      keyInput instanceof HTMLInputElement ? keyInput.value : "";

    expect(truncatedKey).toBe("a".repeat(63));

    fireEvent.change(keyInput, { target: { value: "custom_key" } });
    fireEvent.change(nameInput, { target: { value: "Changed name" } });

    expect(keyInput instanceof HTMLInputElement ? keyInput.value : "").toBe(
      "custom_key"
    );
  });

  it("omits the 0 of 100 usage summary when custom fields fail to load", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json(
          { _tag: "InternalError", message: "boom" },
          { status: 500 }
        )
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    await expect(
      screen.findByText("Your custom fields didn’t load")
    ).resolves.toBeTruthy();
    expect(screen.queryByText(/0 of 100 used/u)).toBeNull();
  });

  it("restores focus to the empty-state Add field button when deleting the last custom field", async () => {
    let fields: (typeof FIRST_NAME)[] = [FIRST_NAME];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json(fields)
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.delete(
        "*/api/organizations/:organizationId/contact-fields/:contactFieldId",
        ({ params }) => {
          fields = fields.filter((item) => item.id !== params.contactFieldId);

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for First name" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const deleteDialog = await screen.findByRole("alertdialog");

    fireEvent.submit(deleteDialog.querySelector("form") ?? deleteDialog);

    await expect(
      screen.findByText("No custom fields yet")
    ).resolves.toBeTruthy();

    await waitFor(() => {
      const addEmptyBtn = screen.getByRole("button", { name: "Add field" });

      expect(document.activeElement).toBe(addEmptyBtn);
    });
  });

  it("enables and restores focus to Add field when deleting a custom field at the 100-field limit", async () => {
    let fields: (typeof FIRST_NAME)[] = Array.from(
      { length: 100 },
      (_, index) => ({
        ...FIRST_NAME,
        id: `fld_01h455vb4pex5vsknk084sn${String(index).padStart(3, "a")}`,
        key: `field_${index}`,
        name: `Field ${index}`,
      })
    );

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json(fields)
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.delete(
        "*/api/organizations/:organizationId/contact-fields/:contactFieldId",
        ({ params }) => {
          fields = fields.filter((item) => item.id !== params.contactFieldId);

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    const headerAddBefore = await screen.findByRole("button", {
      name: "Add field",
    });

    expect(
      headerAddBefore instanceof HTMLButtonElement && headerAddBefore.disabled
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "More for Field 0" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const limitDialog = await screen.findByRole("alertdialog");

    fireEvent.submit(limitDialog.querySelector("form") ?? limitDialog);

    await waitFor(() => {
      const headerAddAfter = screen.getByRole("button", { name: "Add field" });

      expect(
        headerAddAfter instanceof HTMLButtonElement && headerAddAfter.disabled
      ).toBeFalsy();
      expect(document.activeElement).toBe(headerAddAfter);
    });
  });

  it("focuses the key input on ContactFieldAlreadyExists and maps RateLimited via matchApiError", async () => {
    let attempt = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      ),
      http.post("*/api/organizations/:organizationId/contact-fields", () => {
        attempt += 1;

        if (attempt === 1) {
          return HttpResponse.json(
            { _tag: "ContactFieldAlreadyExists" },
            { status: 409 }
          );
        }

        return HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 30 },
          { status: 429 }
        );
      })
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Add field" }));

    const nameInput = await screen.findByLabelText("Field name");
    const keyInput = screen.getByLabelText("Field key");

    fireEvent.change(nameInput, { target: { value: "Plan" } });
    fireEvent.submit(nameInput.closest("form") ?? document.body);

    await expect(
      screen.findByText(
        `${organization.name} already has a custom field with this key.`
      )
    ).resolves.toBeTruthy();
    expect(document.activeElement).toBe(keyInput);

    fireEvent.change(keyInput, { target: { value: "plan_tier" } });
    fireEvent.submit(nameInput.closest("form") ?? document.body);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("30 seconds");
  });

  it("closes the delete dialog right away without waiting for background custom-field refetches", async () => {
    const refetchStarted = Deferred.makeUnsafe<boolean>();
    const releaseRefetch = Deferred.makeUnsafe<boolean>();
    let gets = 0;

    try {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.get("*/api/organizations/:organizationId/segments", () =>
          HttpResponse.json([])
        ),
        http.get(
          "*/api/organizations/:organizationId/contact-fields",
          async () => {
            gets += 1;

            if (gets === 1) {
              return HttpResponse.json([FIRST_NAME]);
            }

            Deferred.doneUnsafe(refetchStarted, Effect.succeed(true));
            await Effect.runPromise(Deferred.await(releaseRefetch));

            return HttpResponse.json([]);
          }
        ),
        http.delete(
          "*/api/organizations/:organizationId/contact-fields/:contactFieldId",
          () => new HttpResponse(null, { status: 204 })
        )
      );

      renderWithOrganizations(<CustomFieldsPage organization={organization} />);

      await screen.findByText("First name");

      fireEvent.click(
        screen.getByRole("button", { name: "More for First name" })
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

      const deleteDialog = await screen.findByRole("alertdialog");

      fireEvent.submit(deleteDialog.querySelector("form") ?? deleteDialog);

      await Effect.runPromise(Deferred.await(refetchStarted));

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).toBeNull();
      });
      expect(screen.getByText("No custom fields yet")).toBeTruthy();
    } finally {
      Deferred.doneUnsafe(releaseRefetch, Effect.succeed(true));
    }
  });

  it("virtualizes 100 custom fields into a windowed DOM subset and narrows via search", async () => {
    const hundredFields = Array.from({ length: 100 }, (_, index) => ({
      ...FIRST_NAME,
      id: `fld_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`,
      key: `field_${String(index + 1).padStart(3, "0")}`,
      name: `Attribute ${String(index + 1).padStart(3, "0")}`,
    }));

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json(hundredFields)
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    const table = await screen.findByRole("table", { name: "Custom fields" });
    const mountedRows = table.querySelectorAll('[role="row"]');

    expect(mountedRows.length).toBeGreaterThan(1);
    expect(mountedRows.length).toBeLessThan(40);

    fireEvent.change(screen.getByLabelText("Search custom fields"), {
      target: { value: "field_087" },
    });

    await waitFor(() => {
      expect(screen.getByText("Attribute 087")).toBeTruthy();
      expect(table.querySelectorAll('[role="row"]')).toHaveLength(2);
    });
  });

  it("warns about segments referencing a custom field inside DeleteFieldDialog and flags segment load failures", async () => {
    const segment = {
      createdAt: "2026-11-01T09:00:00.000Z",
      definition: {
        match: "all",
        rules: [
          {
            fieldKey: FIRST_NAME.key,
            kind: "field",
            operator: "is_set",
          },
        ],
      },
      id: "seg_01h455vb4pex5vsknk084sn02q",
      name: "Named contacts",
      updatedAt: "2026-11-01T09:00:00.000Z",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([FIRST_NAME, ORDERS_COUNT])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([segment])
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for First name" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete First name?",
    });

    await expect(
      within(dialog).findByText("Used in 1 segment")
    ).resolves.toBeTruthy();
    expect(
      within(dialog)
        .getByRole("link", { name: "Named contacts" })
        .getAttribute("href")
    ).toBe(`/segments/${segment.id}`);

    cleanup();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([FIRST_NAME])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json({ _tag: "InternalError" }, { status: 500 })
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "More for First name" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const errorDialog = await screen.findByRole("alertdialog", {
      name: "Delete First name?",
    });

    await expect(
      within(errorDialog).findByText(/Couldn’t check whether any segments/u)
    ).resolves.toBeTruthy();
  });

  it("shows constraint hints for text and date custom fields in the add dialog", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/segments", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<CustomFieldsPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Add field" }));

    const dialog = await screen.findByRole("dialog");

    expect(
      within(dialog).getByText("Text values can be up to 500 characters.")
    ).toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("combobox", { name: "Field type" })
    );
    const dateOption = await screen.findByRole("option", { name: "Date" });

    fireEvent.pointerDown(dateOption, { pointerType: "mouse" });
    fireEvent.pointerUp(dateOption, { pointerType: "mouse" });
    fireEvent.click(dateOption);

    await expect(
      within(dialog).findByText("Dates must use YYYY-MM-DD format.")
    ).resolves.toBeTruthy();
  });
});
