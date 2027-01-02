import { ListIdSchema, Organization } from "@repo/domain";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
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
  lastImportedAt: null,
  lastSentAt: null,
  name: "Roast of the month",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: null,
  subscriptions: { pending: 1, subscribed: 10, unsubscribed: 0 },
};

const SIGNUP_FORM = {
  additionalListIds: [],
  altchaChallengeUrl: null,
  availableCaptchaProviders: { hcaptcha: false, turnstile: false },
  buttonLabel: "Subscribe",
  captchaMode: "honeypot",
  captureUtm: true,
  showTrackingOptIn: false,
  consentText: null,
  defaultCaptchaMode: "honeypot",
  description: null,
  embedHtml:
    '<form action="https://pages.mailquilt.app/subscribe/roast-month" method="post"><button type="submit">Subscribe</button></form>',
  enabled: true,
  fields: [],
  heading: null,
  hosted: false,
  hostedUrl: "https://pages.mailquilt.app/subscribe/roast-month",
  listId: LIST_ID,
  redirectUrl: null,
  slug: "roast-month",
  spamProtection: "none",
  successMessage: null,
};

const isRadioDisabled = (el: HTMLElement) => {
  if (el.hasAttribute("aria-disabled")) {
    return el.getAttribute("aria-disabled") === "true";
  }

  if (el instanceof HTMLInputElement) {
    return el.disabled;
  }

  return Object.hasOwn(el.dataset, "disabled");
};

describe("Signup Form v2 dashboard configuration", () => {
  it("configures custom fields, additional lists, HTTPS redirect validation, consent wording, UTMs, and self-hosted ALTCHA", async () => {
    const SECOND_LIST_ID = Schema.decodeSync(ListIdSchema)(
      "lst_01h455vb4pex5vsknk084sn02r"
    );

    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([
          NEWS,
          { ...NEWS, doubleOptIn: true, id: SECOND_LIST_ID, name: "Events" },
        ])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([
          {
            createdAt: "2026-11-02T09:00:00.000Z",
            id: "fld_01h455vb4pex5vsknk084sn02q",
            key: "first_name",
            name: "First name",
            type: "text",
          },
        ])
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () => HttpResponse.json(SIGNUP_FORM)
      ),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        async ({ request }) => {
          savedPayload = await request.json();

          return HttpResponse.json({
            ...SIGNUP_FORM,
            additionalListIds: [SECOND_LIST_ID],
            altchaChallengeUrl:
              "https://pages.mailquilt.app/subscribe/roast-month/challenge",
            captchaMode: "altcha",
            captureUtm: false,
            showTrackingOptIn: false,
            consentText: "I agree to receive roast updates.",
            fields: [
              { fieldKey: "first_name", label: "Given name", required: true },
            ],
            redirectUrl: "https://fernhillcoffee.com/thanks",
            spamProtection: "altcha",
          });
        }
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const redirectInput = await screen.findByLabelText(
      "Post-signup redirect URL"
    );

    fireEvent.change(redirectInput, {
      target: { value: "http://insecure.example/thanks" },
    });

    fireEvent.submit(redirectInput.closest("form") ?? document.body);

    await expect(
      screen.findByText(
        "Enter a valid https:// URL without credentials or spaces."
      )
    ).resolves.toBeTruthy();

    fireEvent.change(redirectInput, {
      target: { value: "https://fernhillcoffee.com/thanks" },
    });

    fireEvent.change(screen.getByLabelText("Consent wording"), {
      target: { value: "I agree to receive roast updates." },
    });

    fireEvent.click(
      screen.getByRole("switch", { name: "Capture UTM parameters" })
    );

    fireEvent.click(screen.getByRole("radio", { name: /Self-hosted ALTCHA/u }));

    const fieldPicker = await screen.findByRole("button", {
      name: /^Custom fields /u,
    });

    fireEvent.click(fieldPicker);
    fireEvent.click(await screen.findByRole("option", { name: /First name/u }));

    fireEvent.change(
      await screen.findByLabelText("Display label for First name"),
      { target: { value: "Given name" } }
    );
    fireEvent.click(screen.getByText("Required"));

    const listPicker = screen.getByRole("button", {
      name: /^Additional opt-in lists /u,
    });

    fireEvent.click(listPicker);
    fireEvent.click(await screen.findByRole("option", { name: /Events/u }));

    fireEvent.submit(redirectInput.closest("form") ?? document.body);

    await expect(screen.findByText("Saved signup form")).resolves.toBeTruthy();
    expect(savedPayload).toMatchObject({
      additionalListIds: [SECOND_LIST_ID],
      captureUtm: false,
      showTrackingOptIn: false,
      consentText: "I agree to receive roast updates.",
      fields: [{ fieldKey: "first_name", label: "Given name", required: true }],
      redirectUrl: "https://fernhillcoffee.com/thanks",
      spamProtection: "altcha",
    });
  });

  it("shows all 4 spam protection options on self-hosted installs, disables unconfigured providers, and synchronizes helper and embed copy", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            availableCaptchaProviders: { hcaptcha: true, turnstile: false },
            captchaMode: "honeypot",
            defaultCaptchaMode: "honeypot",
            hosted: false,
            spamProtection: "none",
          })
      ),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            availableCaptchaProviders: { hcaptcha: true, turnstile: false },
            captchaMode: "hcaptcha",
            defaultCaptchaMode: "honeypot",
            hosted: false,
            spamProtection: "hcaptcha",
          })
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const hcaptchaRadio = await screen.findByRole("radio", {
      name: /hCaptcha/u,
    });

    const turnstileRadio = screen.getByRole("radio", {
      name: /Cloudflare Turnstile/u,
    });

    const noneRadio = screen.getByRole("radio", {
      name: /None \(honeypot only\)/u,
    });

    expect({
      hcaptchaDisabled: isRadioDisabled(hcaptchaRadio),
      hasEnvHint:
        screen.queryByText(
          /Set TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY/u
        ) !== null,
      noneVisible: noneRadio !== null,
      turnstileDisabled: isRadioDisabled(turnstileRadio),
    }).toStrictEqual({
      hcaptchaDisabled: false,
      hasEnvHint: true,
      noneVisible: true,
      turnstileDisabled: true,
    });

    fireEvent.click(hcaptchaRadio);
    expect({
      hasBanner: screen.queryByText("Includes hCaptcha") !== null,
      hasUnsavedNote:
        screen.queryByText(
          /Save the form above to update this snippet for hCaptcha/u
        ) !== null,
    }).toStrictEqual({
      hasBanner: true,
      hasUnsavedNote: true,
    });

    fireEvent.submit(
      screen.getByLabelText("Page address").closest("form") ?? document.body
    );

    await expect(screen.findByText("Saved signup form")).resolves.toBeTruthy();
    expect({
      hasBanner: screen.queryByText("Includes hCaptcha") !== null,
      hasHelperCopy:
        screen.queryByText(/Protected by rate limits and hCaptcha\./u) !== null,
    }).toStrictEqual({
      hasBanner: true,
      hasHelperCopy: true,
    });
  });

  it("waits for fields and lists queries, shows retry banners without hiding configured items on error, and validates custom field labels client-side", async () => {
    const SECOND_LIST_ID = Schema.decodeSync(ListIdSchema)(
      "lst_01h455vb4pex5vsknk084sn02r"
    );

    let fieldAttempts = 0;
    let listAttempts = 0;
    let putCount = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            additionalListIds: [SECOND_LIST_ID],
            fields: [
              { fieldKey: "first_name", label: "Given name", required: true },
            ],
          })
      ),
      http.get(
        "*/api/organizations/:organizationId/contact-fields",
        async () => {
          fieldAttempts += 1;

          if (fieldAttempts === 1) {
            await delay(40);

            return HttpResponse.json(
              { _tag: "InternalError", message: "boom" },
              { status: 500 }
            );
          }

          return HttpResponse.json([
            {
              createdAt: "2026-11-02T09:00:00.000Z",
              id: "fld_01h455vb4pex5vsknk084sn02q",
              key: "first_name",
              name: "First name",
              type: "text",
            },
          ]);
        }
      ),
      http.get("*/api/organizations/:organizationId/lists", async () => {
        listAttempts += 1;

        if (listAttempts === 1) {
          await delay(40);

          return HttpResponse.json(
            { _tag: "InternalError", message: "boom" },
            { status: 500 }
          );
        }

        return HttpResponse.json([
          NEWS,
          { ...NEWS, doubleOptIn: true, id: SECOND_LIST_ID, name: "Events" },
        ]);
      }),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () => {
          putCount += 1;

          return HttpResponse.json(SIGNUP_FORM);
        }
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    expect(screen.queryByLabelText("Page address")).toBeNull();

    await screen.findByText("Custom fields didn’t load.");

    expect({
      hasConfiguredField: screen.queryByDisplayValue("Given name") !== null,
      hasConfiguredList: screen.queryByText(SECOND_LIST_ID) !== null,
      hasFalseFieldsEmpty:
        screen.queryByText("No custom fields defined yet.") !== null,
      hasFalseListsEmpty:
        screen.queryByText(
          "Create another list to offer multi-list opt-in checkboxes here."
        ) !== null,
      hasListsError:
        screen.queryByText("Additional lists didn’t load.") !== null,
    }).toStrictEqual({
      hasConfiguredField: true,
      hasConfiguredList: true,
      hasFalseFieldsEmpty: false,
      hasFalseListsEmpty: false,
      hasListsError: true,
    });

    const retryButtons = screen.getAllByRole("button", { name: "Try again" });

    for (const button of retryButtons) {
      fireEvent.click(button);
    }

    await screen.findByText("Events");

    const labelInput = await screen.findByLabelText<HTMLInputElement>(
      "Display label for First name"
    );

    fireEvent.change(labelInput, {
      target: { value: "a".repeat(101) },
    });

    fireEvent.submit(labelInput.closest("form") ?? document.body);

    const inlineError = await screen.findByText("Use at most 100 characters.");

    expect({
      hasDanglingLabelFor:
        screen.getByText("Custom fields").getAttribute("for") !== null,
      hasInlineError: inlineError !== null,
      maxLength: labelInput.maxLength,
      putCount,
    }).toStrictEqual({
      hasDanglingLabelFor: false,
      hasInlineError: true,
      maxLength: 100,
      putCount: 0,
    });
  });

  it("links Manage custom fields to /contacts/fields when no custom fields exist", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () => HttpResponse.json(SIGNUP_FORM)
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const manageLink = await screen.findByRole("link", {
      name: "Manage custom fields",
    });

    expect(manageLink.getAttribute("href")).toBe("/contacts/fields");
  });

  it("normalizes legacy none rows to defaultCaptchaMode and suppresses broken embed markup when a saved provider is unavailable", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            availableCaptchaProviders: { hcaptcha: false, turnstile: true },
            captchaMode: "turnstile",
            defaultCaptchaMode: "turnstile",
            hosted: true,
            spamProtection: "none",
          })
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const turnstileRadio = await screen.findByRole("radio", {
      name: /Cloudflare Turnstile/u,
    });

    expect(turnstileRadio.getAttribute("aria-checked")).toBe("true");
    cleanup();

    server.use(
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            availableCaptchaProviders: { hcaptcha: false, turnstile: false },
            captchaMode: "hcaptcha",
            defaultCaptchaMode: "honeypot",
            embedHtml: null,
            hosted: false,
            spamProtection: "hcaptcha",
          })
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    await screen.findByText("hCaptcha isn’t configured");
    expect({
      hasIncludesHcaptcha: screen.queryByText("Includes hCaptcha") !== null,
      hasCopySnippet:
        screen.queryByRole("button", { name: "Copy snippet" }) !== null,
    }).toStrictEqual({
      hasCopySnippet: false,
      hasIncludesHcaptcha: false,
    });
  });
});
