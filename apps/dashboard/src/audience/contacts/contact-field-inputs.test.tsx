import { Contact, ContactField, Organization } from "@repo/domain";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import {
  CustomFieldInputs,
  draftsFromFields,
  parseCustomFieldDrafts,
} from "./contact-field-inputs.tsx";
import { EditContactDialog } from "./edit-contact-dialog.tsx";
import { FieldFilterDialog } from "./field-filter-dialog.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const CREATED_AT = DateTime.makeUnsafe("2026-11-01T09:00:00.000Z");

const makeField = (overrides: {
  id: string;
  key: string;
  name: string;
  type: "boolean" | "date" | "number" | "text";
}) =>
  Schema.decodeUnknownSync(ContactField)({
    createdAt: CREATED_AT,
    ...overrides,
  });

const CONSTRUCTOR_FIELD = makeField({
  id: "fld_01h455vb4pex5vsknk084sn02a",
  key: "constructor",
  name: "Constructor",
  type: "text",
});

const PLAN_FIELD = makeField({
  id: "fld_01h455vb4pex5vsknk084sn02b",
  key: "plan",
  name: "Plan",
  type: "text",
});

const SEATS_FIELD = makeField({
  id: "fld_01h455vb4pex5vsknk084sn02c",
  key: "seats",
  name: "Seats",
  type: "number",
});

const RENEWAL_FIELD = makeField({
  id: "fld_01h455vb4pex5vsknk084sn02d",
  key: "renewal",
  name: "Renewal",
  type: "date",
});

const OPTED_IN_FIELD = makeField({
  id: "fld_01h455vb4pex5vsknk084sn02e",
  key: "beta_tester",
  name: "Beta tester",
  type: "boolean",
});

const ADA = Schema.decodeUnknownSync(Contact)({
  createdAt: CREATED_AT,
  email: "ada@example.com",
  engagement: {
    bounced: 0,
    clicked: 0,
    complained: 0,
    lastClickedAt: null,
    lastOpenedAt: null,
    lastSentAt: null,
    opened: 0,
    sent: 0,
    unsubscribed: 0,
  },
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  fields: { plan: "pro", renewal: "2026-12-01", seats: 5 },
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  optedOutAt: null,
  subscriptions: [],
  suppression: null,
  tags: [],
});

const setBadInput = (input: HTMLElement, badInput: boolean) => {
  Object.defineProperty(input, "validity", {
    configurable: true,
    value: { badInput },
  });
};

const ExpandingEditDialog = () => {
  const [fields, setFields] = useState<readonly ContactField[]>([PLAN_FIELD]);

  return (
    <>
      <button
        onClick={() => setFields([PLAN_FIELD, SEATS_FIELD])}
        type="button"
      >
        Load more fields
      </button>
      <EditContactDialog
        contact={ADA}
        finalFocus={{ current: null }}
        customFields={fields}
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organization={organization}
      />
    </>
  );
};

describe("contact custom field drafts and parsing", () => {
  it("ignores inherited Object.prototype keys like constructor", () => {
    const drafts = draftsFromFields([CONSTRUCTOR_FIELD], {});

    expect(drafts.constructor).toBe("");

    const parsed = parseCustomFieldDrafts(
      [CONSTRUCTOR_FIELD],
      {},
      {
        includeCleared: true,
      }
    );

    expect(parsed).toStrictEqual({ ok: true, patch: {} });
  });

  it("preserves whitespace in text fields while trimming typed conversions", () => {
    const parsed = parseCustomFieldDrafts(
      [PLAN_FIELD, SEATS_FIELD, RENEWAL_FIELD],
      {
        plan: "  pro tier  ",
        renewal: " 2026-12-01 ",
        seats: " 42 ",
      },
      { includeCleared: true }
    );

    expect(parsed).toStrictEqual({
      ok: true,
      patch: {
        plan: "  pro tier  ",
        renewal: "2026-12-01",
        seats: 42,
      },
    });
  });

  it("clears empty string in edit mode but skips keys missing from drafts", () => {
    const parsed = parseCustomFieldDrafts(
      [PLAN_FIELD, SEATS_FIELD],
      { plan: "" },
      { includeCleared: true }
    );

    expect(parsed).toStrictEqual({
      ok: true,
      patch: { plan: null },
    });
  });
});

describe("edit contact dialog", () => {
  it("extends drafts when customFields expand without overwriting user edits", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        async ({ request }) => {
          savedPayload = await request.json();

          return HttpResponse.json({
            ...ADA,
            createdAt: "2026-11-01T09:00:00.000Z",
            fields: { plan: "enterprise", seats: 5 },
          });
        }
      )
    );

    renderWithOrganizations(<ExpandingEditDialog />);

    const planInput = await screen.findByLabelText("Plan");

    fireEvent.change(planInput, { target: { value: "enterprise" } });
    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Load more fields" })
    );

    const seatsInput = await screen.findByLabelText("Seats");

    expect(seatsInput instanceof HTMLInputElement ? seatsInput.value : "").toBe(
      "5"
    );
    expect(planInput instanceof HTMLInputElement ? planInput.value : "").toBe(
      "enterprise"
    );

    fireEvent.submit(planInput.closest("form") ?? document.body);

    await expect(
      screen.findByText(/Saved ada@.*example\.com/u)
    ).resolves.toBeTruthy();
    expect(savedPayload).toStrictEqual({
      fields: { plan: "enterprise" },
    });
  });

  it("associates validation errors and focuses the first invalid custom field", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(
      <EditContactDialog
        contact={ADA}
        finalFocus={{ current: null }}
        customFields={[PLAN_FIELD, SEATS_FIELD]}
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organization={organization}
      />
    );

    const seatsInput = await screen.findByLabelText("Seats");

    fireEvent.change(seatsInput, { target: { value: "1e999" } });
    fireEvent.submit(seatsInput.closest("form") ?? document.body);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toBe("Enter a valid number.");
    expect(seatsInput.getAttribute("aria-invalid")).toBe("true");
    expect(seatsInput.getAttribute("aria-describedby")).toBe(alert.id);
    expect(document.activeElement).toBe(seatsInput);
  });

  it.each(["12,5", "1e+"])(
    "rejects malformed number %s without clearing the saved value",
    async (malformed) => {
      let putCount = 0;

      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.put(
          "*/api/organizations/:organizationId/contacts/:contactId",
          () => {
            putCount += 1;

            return HttpResponse.json({
              ...ADA,
              createdAt: "2026-11-01T09:00:00.000Z",
            });
          }
        )
      );

      renderWithOrganizations(
        <EditContactDialog
          contact={ADA}
          finalFocus={{ current: null }}
          customFields={[PLAN_FIELD, SEATS_FIELD]}
          onOpenChange={vi.fn<(open: boolean) => void>()}
          open
          organization={organization}
        />
      );

      const seatsInput = await screen.findByLabelText("Seats");

      expect(seatsInput.getAttribute("type")).toBe("text");
      expect(seatsInput.getAttribute("inputmode")).toBe("decimal");

      fireEvent.change(seatsInput, { target: { value: malformed } });
      fireEvent.submit(seatsInput.closest("form") ?? document.body);

      const alert = await screen.findByRole("alert");

      expect(alert.textContent).toBe("Enter a valid number.");
      expect(seatsInput.getAttribute("aria-invalid")).toBe("true");
      expect(putCount).toBe(0);
    }
  );

  it("rejects badInput on a date field without sending null to clear the saved value", async () => {
    let putCount = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        () => {
          putCount += 1;

          return HttpResponse.json({
            ...ADA,
            createdAt: "2026-11-01T09:00:00.000Z",
          });
        }
      )
    );

    renderWithOrganizations(
      <EditContactDialog
        contact={ADA}
        finalFocus={{ current: null }}
        customFields={[PLAN_FIELD, RENEWAL_FIELD]}
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organization={organization}
      />
    );

    const renewalInput = await screen.findByLabelText("Renewal");

    setBadInput(renewalInput, true);
    fireEvent.change(renewalInput, { target: { value: "" } });
    fireEvent.submit(renewalInput.closest("form") ?? document.body);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toBe("Enter a valid date (YYYY-MM-DD).");
    expect(renewalInput.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(renewalInput);
    expect(putCount).toBe(0);
  });

  it("recovers from badInput when a date field is later legitimately cleared", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        async ({ request }) => {
          savedPayload = await request.json();

          return HttpResponse.json({
            ...ADA,
            createdAt: "2026-11-01T09:00:00.000Z",
            fields: { plan: "pro" },
          });
        }
      )
    );

    renderWithOrganizations(
      <EditContactDialog
        contact={ADA}
        finalFocus={{ current: null }}
        customFields={[PLAN_FIELD, SEATS_FIELD, RENEWAL_FIELD]}
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organization={organization}
      />
    );

    const seatsInput = await screen.findByLabelText("Seats");
    const renewalInput = await screen.findByLabelText("Renewal");

    setBadInput(renewalInput, true);
    fireEvent.change(renewalInput, { target: { value: "" } });
    setBadInput(renewalInput, false);
    fireEvent.input(renewalInput, { target: { value: "" } });
    fireEvent.change(seatsInput, { target: { value: "" } });
    fireEvent.submit(renewalInput.closest("form") ?? document.body);

    await expect(
      screen.findByText(/Saved ada@.*example\.com/u)
    ).resolves.toBeTruthy();
    expect(savedPayload).toStrictEqual({
      fields: { renewal: null, seats: null },
    });
  });

  it("submits only dirty custom fields without sending null for untouched unset fields", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        async ({ request }) => {
          savedPayload = await request.json();

          return HttpResponse.json({
            ...ADA,
            createdAt: "2026-11-01T09:00:00.000Z",
            fields: { plan: "starter", renewal: "2026-12-01", seats: 5 },
          });
        }
      )
    );

    renderWithOrganizations(
      <EditContactDialog
        contact={ADA}
        finalFocus={{ current: null }}
        customFields={[PLAN_FIELD, SEATS_FIELD, RENEWAL_FIELD, OPTED_IN_FIELD]}
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organization={organization}
      />
    );

    const betaTrigger = await screen.findByRole("combobox", {
      name: "Beta tester",
    });

    expect(betaTrigger.textContent).toContain("Not set");
    expect(betaTrigger.textContent).not.toContain("__unset__");

    const planInput = screen.getByLabelText("Plan");

    fireEvent.change(planInput, { target: { value: "starter" } });
    fireEvent.submit(planInput.closest("form") ?? document.body);

    await expect(
      screen.findByText(/Saved ada@.*example\.com/u)
    ).resolves.toBeTruthy();
    expect(savedPayload).toStrictEqual({
      fields: { plan: "starter" },
    });
  });

  it("shows InvalidContactFieldValue detail in the error banner", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.put("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(
          {
            _tag: "InvalidContactFieldValue",
            detail: "Unknown custom field 'plan'.",
            key: "plan",
          },
          { status: 422 }
        )
      )
    );

    renderWithOrganizations(
      <EditContactDialog
        contact={ADA}
        finalFocus={{ current: null }}
        customFields={[PLAN_FIELD]}
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organization={organization}
      />
    );

    const planInput = await screen.findByLabelText("Plan");

    fireEvent.change(planInput, { target: { value: "enterprise" } });
    fireEvent.submit(planInput.closest("form") ?? document.body);

    await expect(
      screen.findByText("Unknown custom field 'plan'.")
    ).resolves.toBeTruthy();
  });

  it("forwards aria-describedby and aria-invalid onto boolean LabeledSelect triggers", () => {
    render(
      <CustomFieldInputs
        definitions={[OPTED_IN_FIELD]}
        drafts={{ beta_tester: "invalid" }}
        errors={{ beta_tester: "Choose Yes or No." }}
        onChange={() => {}}
      />
    );

    const trigger = screen.getByRole("combobox", { name: "Beta tester" });
    const alert = screen.getByRole("alert");

    expect(alert.textContent).toBe("Choose Yes or No.");
    expect(trigger.getAttribute("aria-invalid")).toBe("true");
    expect(trigger.getAttribute("aria-describedby")).toBe(alert.id);
  });

  it("maps RateLimited errors in EditContactDialog and clears them on edit", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.put("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 25 },
          { status: 429 }
        )
      )
    );

    renderWithOrganizations(
      <EditContactDialog
        contact={ADA}
        customFields={[PLAN_FIELD]}
        finalFocus={{ current: null }}
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organization={organization}
      />
    );

    const planInput = await screen.findByLabelText("Plan");

    fireEvent.change(planInput, { target: { value: "enterprise" } });
    fireEvent.submit(planInput.closest("form") ?? document.body);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("25 seconds");

    fireEvent.change(planInput, { target: { value: "starter" } });

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("rejects badInput on number filters in FieldFilterDialog", async () => {
    const onApply =
      vi.fn<React.ComponentProps<typeof FieldFilterDialog>["onApply"]>();

    render(
      <FieldFilterDialog
        fields={[SEATS_FIELD, OPTED_IN_FIELD]}
        finalFocus={{ current: null }}
        initialKey="seats"
        initialValue="5"
        onApply={onApply}
        onOpenChange={() => {}}
        open
      />
    );

    const seatsInput = await screen.findByLabelText("Value");

    setBadInput(seatsInput, true);
    fireEvent.change(seatsInput, { target: { value: "" } });
    fireEvent.submit(seatsInput.closest("form") ?? document.body);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toBe("Enter a valid number.");
    expect(onApply).not.toHaveBeenCalled();
  });

  it("normalizes invalid boolean filter values to match the displayed selection", async () => {
    const onApplyBool =
      vi.fn<React.ComponentProps<typeof FieldFilterDialog>["onApply"]>();

    render(
      <FieldFilterDialog
        fields={[OPTED_IN_FIELD]}
        finalFocus={{ current: null }}
        initialKey="beta_tester"
        initialValue="maybe"
        onApply={onApplyBool}
        onOpenChange={() => {}}
        open
      />
    );

    const dialog = await screen.findByRole("dialog");

    fireEvent.submit(dialog.querySelector("form") ?? dialog);

    expect(onApplyBool).toHaveBeenCalledWith({
      fieldKey: "beta_tester",
      fieldOp: undefined,
      fieldValue: "true",
    });
  });
});
