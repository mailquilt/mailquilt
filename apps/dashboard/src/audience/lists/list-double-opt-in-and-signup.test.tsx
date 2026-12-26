import {
  DEFAULT_CONFIRMATION_BODY,
  DEFAULT_CONFIRMATION_BUTTON_LABEL,
  DEFAULT_CONFIRMATION_SUBJECT,
  ListIdSchema,
  Organization,
  RECIPIENT_CONFIRMATION_EMAIL_COPY,
} from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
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
  lastImportedAt: null,
  lastSentAt: null,
  name: "Roast of the month",
  signupFormUrl: null,
  subscriptions: { pending: 1, subscribed: 10, unsubscribed: 0 },
};

const SIGNUP_FORM = {
  additionalListIds: [],
  altchaChallengeUrl: null,
  buttonLabel: "Subscribe",
  captchaMode: "honeypot",
  captureUtm: true,
  consentText: null,
  description: null,
  embedHtml:
    '<form action="https://pages.mailquilt.app/subscribe/roast-month" method="post"><button type="submit">Subscribe</button></form>',
  enabled: true,
  fields: [],
  heading: null,
  hostedUrl: "https://pages.mailquilt.app/subscribe/roast-month",
  listId: LIST_ID,
  redirectUrl: null,
  slug: "roast-month",
  spamProtection: "none",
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
        "When double opt-in is on, any new contact added to this list (via signup forms, CSV imports, the dashboard, or the API) stays Pending until they click their 7-day confirmation link."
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

    await expect(
      screen.findByText("Saved double opt-in for Roast of the month")
    ).resolves.toBeTruthy();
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

  it("edits signup form settings and shows hosted URL and embed snippet", async () => {
    let updatedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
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
    const saveButton = screen.getByRole("button", { name: "Save form" });

    fireEvent.change(slugInput, { target: { value: "fernhill-roast" } });
    saveButton.focus();
    fireEvent.submit(slugInput.closest("form") ?? document.body);

    await expect(screen.findByText("Saved signup form")).resolves.toBeTruthy();
    expect({
      focused: document.activeElement === saveButton,
      updatedPayload,
    }).toMatchObject({
      focused: true,
      updatedPayload: {
        buttonLabel: "Subscribe",
        enabled: true,
        slug: "fernhill-roast",
      },
    });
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
              bounceMailbox: null,
              createdAt: "2026-11-22T09:00:00.000Z",
              defaultForCampaigns: false,
              defaultForTransactional: false,
              emailsPerMinute: null,
              from: { email: "news@acme.example", name: "Acme News" },
              id: "pcn_01h455vb4pex5vsknk084sn02q",
              name: "Postmark",
              provider: "smtp",
              signsIn: true,
              webhookConfigured: false,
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
        HttpResponse.json(NEWS)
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

    const connectionTrigger = await screen.findByRole("button", {
      name: /^Send confirmation through /u,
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

  it("waits for provider connections before showing ListSettingsPage and focuses the select after retrying", async () => {
    let attempts = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        "*/api/organizations/:organizationId/provider-connections",
        async () => {
          attempts += 1;

          if (attempts === 1) {
            await delay(40);

            return HttpResponse.json(
              { _tag: "InternalError", message: "boom" },
              { status: 500 }
            );
          }

          return HttpResponse.json([
            {
              bounceMailbox: null,
              createdAt: "2026-11-22T09:00:00.000Z",
              defaultForCampaigns: false,
              defaultForTransactional: false,
              emailsPerMinute: null,
              from: { email: "news@acme.example", name: "Acme News" },
              id: "pcn_01h455vb4pex5vsknk084sn02q",
              name: "Postmark",
              provider: "smtp",
              signsIn: true,
              webhookConfigured: false,
              smtp: {
                host: "smtp.postmarkapp.com",
                port: 587,
                security: "starttls",
              },
            },
          ]);
        }
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={organization} />
    );

    expect(screen.queryByLabelText("Confirmation subject")).toBeNull();

    const retryButton = await screen.findByRole("button", {
      name: "Try again",
    });

    retryButton.focus();
    fireEvent.click(retryButton);

    const connectionTrigger = await screen.findByRole("button", {
      name: /^Send confirmation through /u,
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(connectionTrigger);
    });
  });

  it("trims whitespace-only optional fields, clarifies disabled signup URLs, focuses slug errors, and clears RateLimited errors on edit", async () => {
    let savedPayload: unknown;
    let putCount = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            enabled: false,
          })
      ),
      http.put(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        async ({ request }) => {
          putCount += 1;

          if (putCount === 1) {
            return HttpResponse.json(
              { _tag: "SignupFormSlugTaken" },
              { status: 409 }
            );
          }

          if (putCount === 2) {
            return HttpResponse.json(
              { _tag: "RateLimited", retryAfterSeconds: 18 },
              { status: 429 }
            );
          }

          savedPayload = await request.json();

          return HttpResponse.json({
            ...SIGNUP_FORM,
            description: null,
            enabled: false,
            heading: null,
            slug: null,
            successMessage: null,
          });
        }
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    await expect(
      screen.findByText(/This signup page is currently turned off/u)
    ).resolves.toBeTruthy();
    expect(
      screen.getByText(/This signup form is currently turned off/u)
    ).toBeTruthy();

    const slugInput = screen.getByLabelText("Page address");

    fireEvent.submit(slugInput.closest("form") ?? document.body);

    await screen.findByText(
      "That page address is already in use. Choose another."
    );
    expect(document.activeElement).toBe(slugInput);

    fireEvent.change(slugInput, { target: { value: "   " } });
    fireEvent.change(screen.getByLabelText("Heading"), {
      target: { value: "   " },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "   " },
    });
    fireEvent.change(screen.getByLabelText("Confirmation message"), {
      target: { value: "   " },
    });
    fireEvent.submit(slugInput.closest("form") ?? document.body);

    const rateLimitAlert = await screen.findByRole("alert");

    expect(rateLimitAlert.textContent).toMatch(
      /Too many requests.*18 seconds/u
    );

    fireEvent.change(screen.getByLabelText("Heading"), {
      target: { value: "  " },
    });

    await waitFor(() => {
      expect(screen.queryByText(/Too many requests/u)).toBeNull();
    });

    fireEvent.submit(slugInput.closest("form") ?? document.body);

    await screen.findByText("Saved signup form");
    expect(savedPayload).toStrictEqual({
      additionalListIds: [],
      buttonLabel: "Subscribe",
      captureUtm: true,
      consentText: null,
      description: null,
      enabled: false,
      fields: [],
      heading: null,
      redirectUrl: null,
      slug: null,
      spamProtection: "none",
      successMessage: null,
    });
  });

  it("shows live confirmation email preview, resolved default provider name, and pending note when double opt-in is off", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json({
          ...NEWS,
          doubleOptIn: true,
          subscriptions: { pending: 3, subscribed: 10, unsubscribed: 0 },
        })
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([
          {
            bounceMailbox: null,
            createdAt: "2026-11-22T09:00:00.000Z",
            defaultForCampaigns: true,
            defaultForTransactional: false,
            emailsPerMinute: null,
            from: { email: "news@acme.example", name: "Acme News" },
            id: "pcn_01h455vb4pex5vsknk084sn02q",
            name: "Postmark EU",
            provider: "smtp",
            signsIn: true,
            webhookConfigured: false,
            smtp: {
              host: "smtp.postmarkapp.com",
              port: 587,
              security: "starttls",
            },
          },
        ])
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={organization} />
    );

    const connectionTrigger = await screen.findByRole("button", {
      name: /^Send confirmation through /u,
    });

    expect(connectionTrigger.textContent).toContain(
      "Default for new campaigns (Postmark EU)"
    );

    const preview = screen.getByRole("region", {
      name: "Confirmation email preview",
    });

    const initialPreview = preview.textContent ?? "";

    fireEvent.change(screen.getByLabelText("Confirmation subject"), {
      target: { value: "Welcome aboard" },
    });
    fireEvent.change(screen.getByLabelText("Confirmation message"), {
      target: { value: "Tap below to verify." },
    });
    fireEvent.change(screen.getByLabelText("Button label"), {
      target: { value: "Verify now" },
    });

    const updatedPreview = preview.textContent ?? "";

    expect({
      hasInitialSender: initialPreview.includes(
        "Acme News <news@acme.example>"
      ),
      hasInitialSubject: initialPreview.includes("Confirm your subscription"),
      hasUpdatedBody: updatedPreview.includes("Tap below to verify."),
      hasUpdatedButton: updatedPreview.includes("Verify now"),
      hasUpdatedSubject: updatedPreview.includes("Welcome aboard"),
    }).toStrictEqual({
      hasInitialSender: true,
      hasInitialSubject: true,
      hasUpdatedBody: true,
      hasUpdatedButton: true,
      hasUpdatedSubject: true,
    });

    fireEvent.click(
      screen.getByRole("switch", { name: "Require email confirmation" })
    );

    await expect(
      screen.findByText(/3 existing pending contacts stay pending/u)
    ).resolves.toBeTruthy();
  });

  it("shows Open hosted page, symmetric Double opt-in link, unsaved toggle copy, and Turnstile embed note", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([NEWS])
      ),
      http.get("*/api/organizations/:organizationId/contact-fields", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            captchaMode: "turnstile",
            enabled: false,
          })
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const doubleOptInLink = await screen.findByRole("link", {
      name: "Double opt-in",
    });

    expect({
      doubleOptInHref: doubleOptInLink.getAttribute("href"),
      hasOpenWhileOff:
        screen.queryByRole("link", { name: "Open hosted page" }) !== null,
      hasTurnstileNote:
        screen.queryByText(/loads Cloudflare’s Turnstile script/u) !== null,
    }).toStrictEqual({
      doubleOptInHref: `/lists/${LIST_ID}/double-opt-in`,
      hasOpenWhileOff: false,
      hasTurnstileNote: true,
    });

    fireEvent.click(screen.getByRole("switch", { name: "Enable signup form" }));

    expect({
      hasEmbedPrompt:
        screen.queryByText(
          /Save your changes above to turn this signup form on/u
        ) !== null,
      hasPagePrompt:
        screen.queryByText(
          /Save your changes above to turn this signup page on/u
        ) !== null,
      staleEmbedCopy: screen.queryByText(
        /This signup form is currently turned off/u
      ),
      stalePageCopy: screen.queryByText(
        /This signup page is currently turned off/u
      ),
    }).toStrictEqual({
      hasEmbedPrompt: true,
      hasPagePrompt: true,
      staleEmbedCopy: null,
      stalePageCopy: null,
    });

    server.use(
      http.get(
        "*/api/organizations/:organizationId/lists/:listId/signup-form",
        () =>
          HttpResponse.json({
            ...SIGNUP_FORM,
            captchaMode: "turnstile",
            enabled: true,
          })
      )
    );

    cleanup();

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const openLink = await screen.findByRole("link", {
      name: "Open hosted page (opens in a new tab)",
    });

    expect({
      href: openLink.getAttribute("href"),
      rel: openLink.getAttribute("rel"),
      target: openLink.getAttribute("target"),
    }).toStrictEqual({
      href: SIGNUP_FORM.hostedUrl,
      rel: "noopener noreferrer",
      target: "_blank",
    });
  });

  it("shows an unavailable sender preview on fetch error and falls back to the oldest connection when none is default", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(NEWS)
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json(
          { _tag: "InternalError", message: "boom" },
          { status: 500 }
        )
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={organization} />
    );

    await screen.findByText("Provider connections didn’t load.");

    const errorPreview = screen.getByRole("region", {
      name: "Confirmation email preview",
    });

    expect({
      hasMissingConfigCopy:
        errorPreview.textContent?.includes(
          "No provider connection configured"
        ) ?? false,
      hasUnavailableCopy:
        errorPreview.textContent?.includes(
          "Unavailable (provider connections didn’t load)"
        ) ?? false,
    }).toStrictEqual({
      hasMissingConfigCopy: false,
      hasUnavailableCopy: true,
    });

    cleanup();

    server.use(
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([
          {
            bounceMailbox: null,
            createdAt: "2026-10-01T09:00:00.000Z",
            defaultForCampaigns: false,
            defaultForTransactional: false,
            emailsPerMinute: null,
            from: { email: "oldest@acme.example", name: "Oldest Sender" },
            id: "pcn_01h455vb4pex5vsknk084sn02q",
            name: "Oldest SMTP",
            provider: "smtp",
            signsIn: true,
            webhookConfigured: false,
            smtp: {
              host: "smtp.oldest.example",
              port: 587,
              security: "starttls",
            },
          },
          {
            bounceMailbox: null,
            createdAt: "2026-11-22T09:00:00.000Z",
            defaultForCampaigns: false,
            defaultForTransactional: false,
            emailsPerMinute: null,
            from: { email: "newer@acme.example", name: "Newer Sender" },
            id: "pcn_01h455vb4pex5vsknk084sn02r",
            name: "Newer SMTP",
            provider: "smtp",
            signsIn: true,
            webhookConfigured: false,
            smtp: {
              host: "smtp.newer.example",
              port: 587,
              security: "starttls",
            },
          },
        ])
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={organization} />
    );

    const connectionTrigger = await screen.findByRole("button", {
      name: /^Send confirmation through /u,
    });

    const fallbackPreview = screen.getByRole("region", {
      name: "Confirmation email preview",
    });

    expect({
      previewText: fallbackPreview.textContent?.includes(
        "Oldest Sender <oldest@acme.example>"
      ),
      triggerLabel: connectionTrigger.textContent?.includes(
        "Default for new campaigns (Oldest SMTP)"
      ),
    }).toStrictEqual({
      previewText: true,
      triggerLabel: true,
    });
  });

  it("clears manual slug errorMap.onSubmit when disabling the signup form or retrying after 409 SignupFormSlugTaken", async () => {
    let putCount = 0;
    let returnTaken = true;
    let currentSignup = { ...SIGNUP_FORM, enabled: true, slug: "taken-slug" };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`*/api/organizations/${ACME.id}/lists`, () =>
        HttpResponse.json([NEWS])
      ),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/lists/${LIST_ID}`, () =>
        HttpResponse.json(NEWS)
      ),
      http.get(
        `*/api/organizations/${ACME.id}/lists/${LIST_ID}/signup-form`,
        () => HttpResponse.json(currentSignup)
      ),
      http.put(
        `*/api/organizations/${ACME.id}/lists/${LIST_ID}/signup-form`,
        async ({ request }) => {
          putCount += 1;

          const body = Schema.decodeUnknownSync(
            Schema.Struct({
              enabled: Schema.Boolean,
              slug: Schema.NullOr(Schema.String),
            })
          )(await request.json());

          if (body.enabled && returnTaken) {
            return HttpResponse.json(
              { _tag: "SignupFormSlugTaken" },
              { status: 409 }
            );
          }

          currentSignup = {
            ...currentSignup,
            enabled: body.enabled,
            slug: body.slug ?? "",
          };

          return HttpResponse.json(currentSignup);
        }
      )
    );

    renderWithOrganizations(
      <SignupFormPage listId={LIST_ID} organization={organization} />
    );

    const slugInput =
      await screen.findByLabelText<HTMLInputElement>("Page address");

    fireEvent.submit(slugInput.closest("form") ?? document.body);
    await screen.findByText(
      "That page address is already in use. Choose another."
    );

    returnTaken = false;
    fireEvent.submit(slugInput.closest("form") ?? document.body);
    await screen.findByText("Saved signup form");
    expect(putCount).toBe(2);

    returnTaken = true;
    fireEvent.submit(slugInput.closest("form") ?? document.body);
    await screen.findByText(
      "That page address is already in use. Choose another."
    );

    fireEvent.click(screen.getByRole("switch", { name: "Enable signup form" }));
    expect(
      screen.queryByText("That page address is already in use. Choose another.")
    ).toBeNull();

    fireEvent.submit(slugInput.closest("form") ?? document.body);
    await waitFor(() => {
      expect(putCount).toBe(4);
    });
  });

  it("localizes default confirmation copy, applies RTL direction, and renders legalFooter in the double opt-in preview", async () => {
    const rtlOrgPayload = {
      ...ACME,
      legalFooter: "Angaben gemäß § 5 DDG\nMusterfirma GmbH",
      recipientLocale: "ar" as const,
    };

    const rtlOrg = Schema.decodeUnknownSync(Organization)(rtlOrgPayload);

    const defaultDoiList = {
      ...NEWS,
      confirmationEmail: {
        body: DEFAULT_CONFIRMATION_BODY,
        buttonLabel: DEFAULT_CONFIRMATION_BUTTON_LABEL,
        providerConnectionId: null,
        subject: DEFAULT_CONFIRMATION_SUBJECT,
      },
      doubleOptIn: true,
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([rtlOrgPayload])),
      http.get("*/api/organizations/:organizationId/lists/:listId", () =>
        HttpResponse.json(defaultDoiList)
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <ListSettingsPage listId={LIST_ID} organization={rtlOrg} />
    );

    const preview = await screen.findByRole("region", {
      name: "Confirmation email preview",
    });

    const rtlContainer = preview.querySelector<HTMLElement>("[lang='ar']");

    expect({
      dir: rtlContainer?.getAttribute("dir"),
      hasArabicBody: preview.textContent.includes(
        RECIPIENT_CONFIRMATION_EMAIL_COPY.ar.body
      ),
      hasArabicButton: preview.textContent.includes(
        RECIPIENT_CONFIRMATION_EMAIL_COPY.ar.buttonLabel
      ),
      hasArabicSubject: preview.textContent.includes(
        RECIPIENT_CONFIRMATION_EMAIL_COPY.ar.subject
      ),
      hasLegalFooter: preview.textContent.includes("Angaben gemäß § 5 DDG"),
    }).toStrictEqual({
      dir: "rtl",
      hasArabicBody: true,
      hasArabicButton: true,
      hasArabicSubject: true,
      hasLegalFooter: true,
    });

    fireEvent.change(screen.getByLabelText("Confirmation subject"), {
      target: { value: "Custom Arabic subject" },
    });

    expect(within(preview).getByText("Custom Arabic subject").textContent).toBe(
      "Custom Arabic subject"
    );
  });

  it("configures Signup Form v2 custom fields, additional lists, HTTPS redirect validation, consent wording, UTMs, and self-hosted ALTCHA", async () => {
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
      consentText: "I agree to receive roast updates.",
      fields: [{ fieldKey: "first_name", label: "Given name", required: true }],
      redirectUrl: "https://fernhillcoffee.com/thanks",
      spamProtection: "altcha",
    });
  });
});
