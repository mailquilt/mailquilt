import { Organization } from "@repo/domain";
import { fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { AddContactDialog } from "./add-contact-dialog.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const CONTACTS = "*/api/organizations/:organizationId/contacts";

const renderDialog = () =>
  renderWithOrganizations(
    <AddContactDialog
      finalFocus={{ current: null }}
      lists={[]}
      onOpenChange={() => {}}
      open
      organization={organization}
      preselected={[]}
    />
  );

const submitEmail = async (email: string) => {
  const input = await screen.findByLabelText("Email address");
  fireEvent.change(input, { target: { value: email } });
  fireEvent.submit(input.closest("form") ?? document.body);
};

describe("AddContactDialog error handling", () => {
  it("shows a rate-limit message instead of a connection error when adding a contact is rate limited", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(CONTACTS, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 30 },
          { status: 429 }
        )
      )
    );
    renderDialog();

    await submitEmail("ada@example.com");

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Too many requests");
    expect(alert.textContent).toContain("30 seconds");
    expect(alert.textContent).not.toContain("Check your connection");
  });

  it("explains when a chosen list was deleted", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(CONTACTS, () =>
        HttpResponse.json({ _tag: "ListNotFound" }, { status: 404 })
      )
    );
    renderDialog();

    await submitEmail("ada@example.com");

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("list");
    expect(alert.textContent).not.toContain("Check your connection");
  });
});
