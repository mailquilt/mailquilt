import { ListIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { ListSettingsPage } from "./list-settings-page.tsx";
import { SignupFormPage } from "./signup-form-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const LIST_ID = Schema.decodeSync(ListIdSchema)(
  "lst_01h455vb4pex5vsknk084sn02q"
);

const NEWS = {
  confirmationEmail: {
    body: "Confirm that you want to receive emails from this list.",
    buttonLabel: "Confirm subscription",
    providerConnectionId: null,
    subject: "Confirm your subscription",
  },
  createdAt: "2026-11-02T09:00:00.000Z",
  doubleOptIn: false,
  id: LIST_ID,
  name: "Roast of the month",
  subscriptions: { pending: 1, subscribed: 10, unsubscribed: 0 },
};

const SIGNUP_FORM = {
  buttonLabel: "Subscribe",
  captchaMode: "honeypot",
  description: null,
  embedHtml:
    '<form action="https://pages.mailquilt.app/subscribe/roast-month" method="post"><button type="submit">Subscribe</button></form>',
  enabled: true,
  heading: null,
  hostedUrl: "https://pages.mailquilt.app/subscribe/roast-month",
  listId: LIST_ID,
  slug: "roast-month",
  successMessage: null,
};

describe("List double opt-in and signup form pages", () => {
  it("saves double opt-in toggle and confirmation email settings", async () => {
    let savedBody: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      ),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId",
        async ({ request }) => {
          savedBody = await request.json();

          return HttpResponse.json({
            ...NEWS,
            doubleOptIn: true,
          });
        }
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={organization} />
    );

    const toggle = await screen.findByRole("switch", {
      name: "Require email confirmation",
    });

    expect(
      screen.getByText(
        "When double opt-in is on, any new contact added to this list — via signup forms, CSV imports, the dashboard, or the API — stays Pending until they click their 7-day confirmation link."
      )
    ).toBeTruthy();

    fireEvent.click(toggle);

    const subjectInput = screen.getByLabelText("Confirmation subject");

    fireEvent.change(subjectInput, {
      target: { value: "Confirm Roast of the month" },
    });

    const buttonInput = screen.getByLabelText("Button label");

    fireEvent.change(buttonInput, { target: { value: "Yes, subscribe me" } });
    fireEvent.submit(subjectInput.closest("form") ?? document.body);

    await waitFor(() => {
      expect(savedBody).toStrictEqual({
        confirmationEmail: {
          body: NEWS.confirmationEmail.body,
          buttonLabel: "Yes, subscribe me",
          providerConnectionId: null,
          subject: "Confirm Roast of the month",
        },
        doubleOptIn: true,
        name: "Roast of the month",
      });
    });
  });

  it("edits signup form settings and shows hosted URL and embed snippet", async () => {
    let updatedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () => HttpResponse.json(SIGNUP_FORM)
      ),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        async ({ request }) => {
          updatedPayload = await request.json();

          return HttpResponse.json({
            ...SIGNUP_FORM,
            slug: "fernhill-roast",
          });
        }
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    await expect(
      screen.findByText("https://pages.mailquilt.app/subscribe/roast-month")
    ).resolves.toBeTruthy();
    expect(screen.getByText(SIGNUP_FORM.embedHtml)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy snippet" })).toBeTruthy();

    const slugInput = screen.getByLabelText("Page address");

    fireEvent.change(slugInput, { target: { value: "fernhill-roast" } });
    fireEvent.submit(slugInput.closest("form") ?? document.body);

    await waitFor(() => {
      expect(updatedPayload).toMatchObject({
        buttonLabel: "Subscribe",
        enabled: true,
        slug: "fernhill-roast",
      });
    });
  });

  it("shows a field error when the signup form slug is already taken", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () => HttpResponse.json(SIGNUP_FORM)
      ),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json(
            {
              _tag: "SignupFormSlugTaken",
              message: "That slug is taken.",
            },
            { status: 409 }
          )
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const slugInput = await screen.findByLabelText("Page address");

    fireEvent.submit(slugInput.closest("form") ?? document.body);

    await expect(
      screen.findByText("That page address is already in use. Choose another.")
    ).resolves.toBeTruthy();
  });

  it("keeps List settings available with retry when provider connections fail to load and preserves focus on save", async () => {
    let connectionAttempts = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        "*/api/organizations/:organizationId/provider-connections",
        () => {
          connectionAttempts += 1;

          if (connectionAttempts === 1) {
            return HttpResponse.json(
              { _tag: "InternalError", message: "boom" },
              { status: 500 }
            );
          }

          return HttpResponse.json([
            {
              createdAt: "2026-11-22T09:00:00.000Z",
              defaultForCampaigns: false,
              emailsPerMinute: null,
              from: { email: "news@acme.example", name: "Acme News" },
              id: "pcn_01h455vb4pex5vsknk084sn02q",
              name: "Postmark",
              provider: "smtp",
              signsIn: true,
              smtp: {
                host: "smtp.postmarkapp.com",
                port: 587,
                security: "starttls",
              },
            },
          ]);
        }
      ),
      http.put("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json({
          ...NEWS,
          doubleOptIn: true,
        })
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={organization} />
    );

    const subjectInput = await screen.findByLabelText("Confirmation subject");

    await expect(
      screen.findByText("Provider connections didn’t load.")
    ).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    const connectionTrigger = await screen.findByRole("combobox", {
      name: "Send confirmation through",
    });

    expect(connectionTrigger.textContent).toContain(
      "Default for new campaigns"
    );
    expect(connectionTrigger.textContent).not.toContain("__default__");

    const saveButton = screen.getByRole("button", { name: "Save changes" });

    saveButton.focus();
    fireEvent.submit(subjectInput.closest("form") ?? document.body);

    await expect(
      screen.findByText("Saved settings for Roast of the month")
    ).resolves.toBeTruthy();
    expect(document.activeElement).toBe(saveButton);
  });

  it("preserves keyboard focus when saving signup form settings", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () => HttpResponse.json(SIGNUP_FORM)
      ),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            slug: "new-slug",
          })
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const saveButton = await screen.findByRole("button", { name: "Save form" });

    saveButton.focus();
    fireEvent.submit(
      screen.getByLabelText("Page address").closest("form") ?? document.body
    );

    await expect(screen.findByText("Saved signup form")).resolves.toBeTruthy();
    expect(document.activeElement).toBe(saveButton);
  });

  it("associates Switch controls with label elements", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={organization} />
    );

    const toggle = await screen.findByRole("switch", {
      name: "Require email confirmation",
    });

    const label = screen.getByText("Require email confirmation");

    expect(label.tagName).toBe("LABEL");
    expect(label.getAttribute("for")).toBe(toggle.id);
    expect(toggle.getAttribute("aria-labelledby")).toBe(label.id);
  });

  it("renders an h1 heading in ListSettingsPage not-found state", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(
          { _tag: "ListNotFound", listId: LIST_ID },
          { status: 404 }
        )
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={organization} />
    );

    await expect(
      screen.findByRole("heading", { level: 1, name: "List settings" })
    ).resolves.toBeTruthy();
  });
});
