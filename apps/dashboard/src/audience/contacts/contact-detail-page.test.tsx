import { ContactIdSchema, Organization } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { ContactDetailPage } from "./contact-detail-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const ContactUpdatePayload = Schema.Struct({
  email: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.NullOr(Schema.String))
  ),
});

const decodeContactUpdate = Schema.decodeUnknownSync(ContactUpdatePayload);

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const WEEKLY_LIST = {
  confirmationEmail: {
    body: "Confirm your subscription.",
    buttonLabel: "Confirm subscription",
    providerConnectionId: null,
    subject: "Confirm your subscription",
  },
  createdAt: "2026-03-01T09:00:00.000Z",
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly roast notes",
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 12, unsubscribed: 1 },
};

const WHOLESALE_LIST = {
  ...WEEKLY_LIST,
  doubleOptIn: true,
  id: "lst_01h455vb4pex5vsknk084sn02r",
  name: "Wholesale buyers",
};

const FLASH_LIST = {
  ...WEEKLY_LIST,
  id: "lst_01h455vb4pex5vsknk084sn02s",
  name: "Flash sales",
};

const FIRST_NAME_FIELD = {
  createdAt: "2026-03-01T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "first_name",
  name: "First name",
  type: "text",
};

const CITY_FIELD = {
  createdAt: "2026-03-02T09:00:00.000Z",
  id: "fld_01h455vb4pex5vsknk084sn02r",
  key: "city",
  name: "City",
  type: "text",
};

const VIP_TAG = {
  contactCount: 1,
  createdAt: "2026-03-01T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02q",
  name: "VIP customer",
};

const WHOLESALE_TAG = {
  contactCount: 0,
  createdAt: "2026-03-02T09:00:00.000Z",
  id: "tag_01h455vb4pex5vsknk084sn02r",
  name: "Wholesale",
};

const ACTIVE_CONTACT = {
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  createdAt: "2026-03-18T09:00:00.000Z",
  email: "maya.lin@fernhillcoffee.com",
  engagement: {
    bounced: 0,
    clicked: 6,
    complained: 0,
    lastClickedAt: "2026-11-09T09:00:00.000Z",
    lastOpenedAt: "2026-11-14T09:00:00.000Z",
    lastSentAt: "2026-11-14T09:00:00.000Z",
    opened: 14,
    sent: 18,
    unsubscribed: 1,
  },
  fields: { city: "Portland", first_name: "Maya" },
  id: CONTACT_ID,
  optedOutAt: null,
  subscriptions: [
    {
      consentSource: "member",
      consentedAt: "2026-03-18T09:00:00.000Z",
      createdAt: "2026-03-18T09:00:00.000Z",
      listId: WEEKLY_LIST.id,
      listName: WEEKLY_LIST.name,
      status: "subscribed",
      updatedAt: "2026-03-18T09:00:00.000Z",
    },
    {
      consentSource: null,
      consentedAt: null,
      createdAt: "2026-11-12T09:00:00.000Z",
      listId: WHOLESALE_LIST.id,
      listName: WHOLESALE_LIST.name,
      status: "pending",
      updatedAt: "2026-11-12T09:00:00.000Z",
    },
    {
      consentSource: "member",
      consentedAt: "2026-05-01T09:00:00.000Z",
      createdAt: "2026-05-01T09:00:00.000Z",
      listId: FLASH_LIST.id,
      listName: FLASH_LIST.name,
      status: "unsubscribed",
      updatedAt: "2026-10-14T09:00:00.000Z",
    },
  ],
  suppression: null,
  tags: [{ id: VIP_TAG.id, name: VIP_TAG.name }],
};

const EMPTY_CONTACT = {
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  createdAt: "2026-11-20T09:00:00.000Z",
  email: "new@fernhillcoffee.com",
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
  fields: {},
  id: CONTACT_ID,
  optedOutAt: null,
  subscriptions: [],
  suppression: null,
  tags: [],
};

const BLOCKED_CONTACT = {
  ...ACTIVE_CONTACT,
  engagement: {
    ...ACTIVE_CONTACT.engagement,
    bounced: 1,
  },
  optedOutAt: "2026-10-14T09:00:00.000Z",
  suppression: {
    createdAt: "2026-11-02T09:00:00.000Z",
    id: "sup_01h455vb4pex5vsknk084sn02q",
    reason: "hard-bounce",
  },
};

const CONSENT_EVENTS = [
  {
    action: "confirmed",
    id: 6,
    ipAddress: "203.0.113.42",
    listId: WEEKLY_LIST.id,
    listName: WEEKLY_LIST.name,
    occurredAt: "2026-12-14T09:18:00.000Z",
    source: "double-opt-in",
    userAgent: "Safari on macOS",
  },
  {
    action: "subscribed",
    id: 5,
    ipAddress: "203.0.113.42",
    listId: WHOLESALE_LIST.id,
    listName: WHOLESALE_LIST.name,
    occurredAt: "2026-12-14T09:14:00.000Z",
    source: "signup-form",
    userAgent: "Safari on macOS",
  },
  {
    action: "subscribed",
    id: 4,
    ipAddress: null,
    listId: WEEKLY_LIST.id,
    listName: WEEKLY_LIST.name,
    occurredAt: "2026-11-03T15:40:00.000Z",
    source: "member",
    userAgent: null,
  },
  {
    action: "unsubscribed",
    id: 3,
    ipAddress: "198.51.100.14",
    listId: FLASH_LIST.id,
    listName: FLASH_LIST.name,
    occurredAt: "2026-10-19T11:02:00.000Z",
    source: "one-click",
    userAgent: "Apple Mail on iOS",
  },
  {
    action: "opt_out_lifted",
    id: 2,
    ipAddress: "203.0.113.42",
    listId: null,
    listName: null,
    occurredAt: "2026-10-01T08:22:00.000Z",
    source: "preferences",
    userAgent: "Safari on macOS",
  },
  {
    action: "opted_out",
    id: 1,
    ipAddress: "198.51.100.14",
    listId: null,
    listName: null,
    occurredAt: "2026-09-12T18:05:00.000Z",
    source: "unsubscribe-link",
    userAgent: "Apple Mail on iOS",
  },
];

const setupHandlers = ({
  consentEvents = CONSENT_EVENTS,
  contact = ACTIVE_CONTACT,
  fields = [FIRST_NAME_FIELD, CITY_FIELD],
  lists = [WEEKLY_LIST, WHOLESALE_LIST, FLASH_LIST],
  tags = [VIP_TAG, WHOLESALE_TAG],
}: {
  readonly consentEvents?: readonly object[];
  readonly contact?: object;
  readonly fields?: readonly object[];
  readonly lists?: readonly object[];
  readonly tags?: readonly object[];
} = {}) => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/organizations/:organizationId/lists", () =>
      HttpResponse.json(lists)
    ),
    http.get("*/api/organizations/:organizationId/contact-fields", () =>
      HttpResponse.json(fields)
    ),
    http.get("*/api/organizations/:organizationId/tags", () =>
      HttpResponse.json(tags)
    ),
    http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
      HttpResponse.json(contact)
    ),
    http.get(
      "*/api/organizations/:organizationId/contacts/:contactId/consent-events",
      () => HttpResponse.json(consentEvents)
    )
  );
};

const renderPage = () =>
  renderWithOrganizations(
    <main id="main" tabIndex={-1}>
      <ContactDetailPage contactId={CONTACT_ID} organization={organization} />
    </main>
  );

const preventDownloadNavigation = (event: MouseEvent) => {
  if (event.target instanceof HTMLAnchorElement && event.target.download) {
    event.preventDefault();
  }
};

describe("Contact detail page", () => {
  it("renders profile header, 4-cell summary band, Overview + Custom fields + Events + Consent tabs, subscriptions, and engagement summary", async () => {
    setupHandlers();

    renderPage();

    const heading = await screen.findByRole("heading", { level: 1 });
    const tabs = screen.getAllByRole("tab");

    expect({
      addButtons: screen.getAllByRole("button", { name: "Add to list" }).length,
      breadcrumbsHref: screen
        .getAllByRole("link", { name: "Contacts" })[0]
        ?.getAttribute("href"),
      hasContactId: document.body.textContent?.includes(CONTACT_ID),
      hasEngagementTab:
        screen.queryByRole("tab", { name: /engagement/iu }) !== null,
      heading: heading.textContent,
      tabs: tabs.map((tab) => tab.textContent?.trim()),
    }).toStrictEqual({
      addButtons: 1,
      breadcrumbsHref: "/contacts",
      hasContactId: false,
      hasEngagementTab: false,
      heading: "maya.lin@fernhillcoffee.com",
      tabs: ["Overview", "Custom fields2", "Events", "Consent6"],
    });

    expect({
      activityNote: screen.getByText(/Last sent .*77\.8%.*33\.3%/u).textContent,
      deliverability: screen.getByText("Reachable").textContent,
      engagement: screen.getByText("18 sent").textContent,
      engagementDetail: screen.getByText("14 opens, 6 clicks").textContent,
      hasDuplicateEngagementCard: screen.queryByText("Lifetime engagement"),
      subscriptions: screen.getByText("1 subscribed, 1 pending").textContent,
      suppression:
        screen.getByText("Suppression").parentElement?.textContent ?? "",
    }).toStrictEqual({
      activityNote: expect.stringMatching(/77\.8%.*33\.3%/u),
      deliverability: "Reachable",
      engagement: "18 sent",
      engagementDetail: "14 opens, 6 clicks",
      hasDuplicateEngagementCard: null,
      subscriptions: "1 subscribed, 1 pending",
      suppression: "SuppressionNone1 unsubscribed",
    });

    expect({
      flashUnsub: screen.queryByRole("button", { name: /Flash sales/iu }),
      resubscribe: screen.queryByRole("button", { name: /re-?subscribe/iu }),
      weeklyUnsub:
        screen.queryByRole("button", {
          name: "Unsubscribe from Weekly roast notes",
        }) !== null,
      wholesaleUnsub:
        screen.queryByRole("button", {
          name: "Unsubscribe from Wholesale buyers",
        }) !== null,
    }).toStrictEqual({
      flashUnsub: null,
      resubscribe: null,
      weeklyUnsub: true,
      wholesaleUnsub: true,
    });
  });

  it("hides header Add to list when the contact has zero subscriptions so only the empty state owns it", async () => {
    setupHandlers({ contact: EMPTY_CONTACT });

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    expect({
      addButtons: screen.getAllByRole("button", { name: "Add to list" }).length,
      deliverability: screen.getByText("No lists").textContent,
      emptyTitle: screen.getByText("Not on any lists yet").textContent,
      issues: screen.getByText("0 bounces, 0 complaints").textContent,
      sends: screen.getByText("No emails sent yet").textContent,
      subscriptions: screen.getByText("0 lists").textContent,
    }).toStrictEqual({
      addButtons: 1,
      deliverability: "No lists",
      emptyTitle: "Not on any lists yet",
      issues: "0 bounces, 0 complaints",
      sends: "No emails sent yet",
      subscriptions: "0 lists",
    });
  });

  it("shows opt-out and suppression banners without offering to lift opt-out", async () => {
    setupHandlers({ contact: BLOCKED_CONTACT });

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    expect({
      deliverability: screen.getByText("Suppressed").textContent,
      hasOptOutBanner:
        screen.queryByText(/Opted out of all marketing email on/u) !== null,
      hasSuppressionBanner:
        screen.queryByText(/Address suppressed after a hard bounce on/u) !==
        null,
      issues: screen.getByText("1 bounce, 1 unsubscribed").textContent,
      liftButton: screen.queryByRole("button", { name: /lift/iu }),
      optedOutSubline: screen.getByText("Opted out").textContent,
      suppressionLabel: screen.getByText("Hard bounce").textContent,
      suppressionsHref: screen
        .getByRole("link", { name: "View in Suppressions" })
        .getAttribute("href"),
    }).toStrictEqual({
      deliverability: "Suppressed",
      hasOptOutBanner: true,
      hasSuppressionBanner: true,
      issues: "1 bounce, 1 unsubscribed",
      liftButton: null,
      optedOutSubline: "Opted out",
      suppressionLabel: "Hard bounce",
      suppressionsHref: `/suppressions?search=${encodeURIComponent(BLOCKED_CONTACT.email)}`,
    });
  });

  it("edits the email address and shows an inline field error on 409 ContactAlreadyExists", async () => {
    let currentContact = ACTIVE_CONTACT;

    setupHandlers();

    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(currentContact)
      ),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        async ({ request }) => {
          const body = decodeContactUpdate(await request.json());

          if (body.email?.toLowerCase() === "alex@fernhillcoffee.com") {
            return HttpResponse.json(
              {
                _tag: "ContactAlreadyExists",
                email: body.email,
              },
              { status: 409 }
            );
          }

          currentContact = {
            ...currentContact,
            email: body.email ?? currentContact.email,
          };

          return HttpResponse.json(currentContact);
        }
      )
    );

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    fireEvent.click(screen.getByRole("button", { name: "Edit email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email address",
    });

    expect(dialog.textContent).toContain(
      "existing suppressions remain attached to the previous email address"
    );

    const input = within(dialog).getByLabelText("Email address");

    fireEvent.change(input, { target: { value: "alex@fernhillcoffee.com" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save email" }));

    await expect(
      within(dialog).findByText(
        "Another contact already uses this email address. Mailquilt doesn’t merge contacts."
      )
    ).resolves.toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(input, {
      target: { value: "maya.updated@fernhillcoffee.com" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save email" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email address" })
      ).toBeNull();
    });

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "maya.updated@fernhillcoffee.com"
    );
  });

  it("manually unsubscribes a contact from a list via a non-destructive confirmation dialog", async () => {
    let currentContact = ACTIVE_CONTACT;

    setupHandlers();

    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(currentContact)
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/unsubscribe",
        ({ params }) => {
          currentContact = {
            ...currentContact,
            subscriptions: currentContact.subscriptions.map((sub) =>
              sub.listId === params.listId
                ? { ...sub, status: "unsubscribed" }
                : sub
            ),
          };

          return HttpResponse.json(currentContact);
        }
      )
    );

    renderPage();

    const unsubButton = await screen.findByRole("button", {
      name: "Unsubscribe from Weekly roast notes",
    });

    fireEvent.click(unsubButton);

    const dialog = await screen.findByRole("dialog", {
      name: "Unsubscribe from Weekly roast notes?",
    });

    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Unsubscribe" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: "Unsubscribe from Weekly roast notes?",
        })
      ).toBeNull();
    });

    expect(
      screen.queryByRole("button", {
        name: "Unsubscribe from Weekly roast notes",
      })
    ).toBeNull();
  });

  it("edits custom fields in the Custom fields tab and saves changes", async () => {
    let currentCity = ACTIVE_CONTACT.fields.city;
    let receivedBody: unknown;

    setupHandlers();

    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json({
          ...ACTIVE_CONTACT,
          fields: { ...ACTIVE_CONTACT.fields, city: currentCity },
        })
      ),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        async ({ request }) => {
          const body = decodeContactUpdate(await request.json());

          receivedBody = body;

          const nextCity = body.fields?.city;

          if (nextCity !== undefined && nextCity !== null) {
            currentCity = nextCity;
          }

          return HttpResponse.json({
            ...ACTIVE_CONTACT,
            fields: { ...ACTIVE_CONTACT.fields, city: currentCity },
          });
        }
      )
    );

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    fireEvent.click(screen.getByRole("tab", { name: /Custom fields/u }));

    const cityInput = await screen.findByLabelText("City");

    fireEvent.change(cityInput, { target: { value: "Seattle" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(receivedBody).toStrictEqual({ fields: { city: "Seattle" } });
    });
  });

  it("preserves unsaved custom field edits when switching between Custom fields and Overview tabs", async () => {
    setupHandlers();

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    fireEvent.click(screen.getByRole("tab", { name: /Custom fields/u }));

    const cityInput = await screen.findByLabelText("City");

    fireEvent.change(cityInput, { target: { value: "Seattle" } });

    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    await screen.findByRole("heading", { name: "Subscriptions" });

    fireEvent.click(screen.getByRole("tab", { name: /Custom fields/u }));

    const restoredInput = await screen.findByLabelText("City");

    expect(
      restoredInput instanceof HTMLInputElement ? restoredInput.value : ""
    ).toBe("Seattle");
  });

  it("clears the Unsaved badge when reverting an edit or saving a no-op change", async () => {
    const scoreField = {
      createdAt: "2026-03-03T09:00:00.000Z",
      id: "fld_01h455vb4pex5vsknk084sn02s",
      key: "score",
      name: "Score",
      type: "number",
    };

    let putCount = 0;

    setupHandlers({
      contact: {
        ...ACTIVE_CONTACT,
        fields: { ...ACTIVE_CONTACT.fields, score: 42 },
      },
      fields: [FIRST_NAME_FIELD, CITY_FIELD, scoreField],
    });

    server.use(
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId",
        () => {
          putCount += 1;

          return HttpResponse.json(ACTIVE_CONTACT);
        }
      )
    );

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    fireEvent.click(screen.getByRole("tab", { name: /Custom fields/u }));

    const cityInput = await screen.findByLabelText("City");

    fireEvent.change(cityInput, { target: { value: "Seattle" } });
    expect(screen.queryByText("Unsaved")).not.toBeNull();

    fireEvent.change(cityInput, { target: { value: "Portland" } });
    expect(screen.queryByText("Unsaved")).toBeNull();

    const scoreInput = screen.getByLabelText("Score");

    fireEvent.change(scoreInput, { target: { value: " 42 " } });
    expect(screen.queryByText("Unsaved")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.queryByText("Unsaved")).toBeNull();
    });
    expect(putCount).toBe(0);
  });

  it("deletes a contact via a destructive dialog explaining suppression preservation and navigates back to /contacts", async () => {
    let deletedId: string | undefined;

    setupHandlers();

    server.use(
      http.delete(
        "*/api/organizations/:organizationId/contacts/:contactId",
        ({ params }) => {
          deletedId = String(params.contactId);

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    const router = renderPage();

    await screen.findByRole("heading", { level: 1 });

    fireEvent.click(
      screen.getByRole("button", { name: "More contact actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete contact" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete maya.lin@fernhillcoffee.com?",
    });

    expect(dialog.textContent).toContain(
      "Because this contact unsubscribed or opted out, Mailquilt keeps a permanent suppression for this address."
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete contact" })
    );

    await waitFor(() => {
      expect(deletedId).toBe(CONTACT_ID);
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/contacts");
    });
  });

  it("renders a missing-contact empty state on 404 ContactNotFound", async () => {
    setupHandlers();

    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(
          { _tag: "ContactNotFound", contactId: CONTACT_ID },
          { status: 404 }
        )
      )
    );

    renderPage();

    await expect(
      screen.findByRole("heading", {
        level: 1,
        name: "That contact doesn’t exist",
      })
    ).resolves.toBeTruthy();

    expect(
      screen
        .getByRole("link", { name: "Back to contacts" })
        .getAttribute("href")
    ).toBe("/contacts");
  });

  it("mounts ContactTagsCard in the Overview tab and attaches a tag from the floating popover", async () => {
    let attachedTagId: string | undefined;

    setupHandlers();

    server.use(
      http.post(
        "*/api/organizations/:organizationId/contacts/:contactId/tags/:tagId",
        ({ params }) => {
          attachedTagId = String(params.tagId);

          return HttpResponse.json({
            ...ACTIVE_CONTACT,
            tags: [
              { id: VIP_TAG.id, name: VIP_TAG.name },
              { id: WHOLESALE_TAG.id, name: WHOLESALE_TAG.name },
            ],
          });
        }
      )
    );

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    const tagsSection = screen.getByRole("region", { name: "Contact tags" });

    expect(tagsSection.textContent).toContain("VIP customer");
    expect(tagsSection.textContent).toContain("1 of 50");

    fireEvent.click(
      within(tagsSection).getByRole("button", { name: "Add tag" })
    );

    const wholesaleOption = await screen.findByRole("option", {
      name: /Wholesale/u,
    });

    fireEvent.click(wholesaleOption);

    await waitFor(() => {
      expect(attachedTagId).toBe(WHOLESALE_TAG.id);
    });
  });

  it("displays consent history ledger with proof, segmented filters, and empty state", async () => {
    setupHandlers();

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    fireEvent.click(screen.getByRole("tab", { name: /Consent/u }));

    const table = await screen.findByRole("table", { name: "Consent history" });
    const fullText = table.textContent ?? "";

    expect({
      allMarketing: fullText.includes("All marketing"),
      confirmed: fullText.includes("Confirmed subscription"),
      internal: fullText.includes("Recorded internally"),
      ip: fullText.includes("203.0.113.42"),
      pending: fullText.includes("Subscribed (pending)"),
      userAgent: fullText.includes("Safari on macOS"),
    }).toStrictEqual({
      allMarketing: true,
      confirmed: true,
      internal: true,
      ip: true,
      pending: true,
      userAgent: true,
    });

    const filterGroup = screen.getByRole("group", {
      name: "Filter consent events",
    });

    fireEvent.click(
      within(filterGroup).getByRole("button", { name: "Opt-out" })
    );

    const optOutRows = within(table).getAllByRole("row");
    const filteredText = table.textContent ?? "";

    expect({
      hasConfirmed: filteredText.includes("Confirmed subscription"),
      hasOptOutLifted: filteredText.includes("Opt-out lifted"),
      hasOptedOut: filteredText.includes("Opted out"),
      rowCount: optOutRows.length,
    }).toStrictEqual({
      hasConfirmed: false,
      hasOptOutLifted: true,
      hasOptedOut: true,
      rowCount: 3,
    });
  });

  it("renders the pre-audit empty state in the Consent tab without showing event filter controls", async () => {
    setupHandlers({ consentEvents: [] });

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    fireEvent.click(screen.getByRole("tab", { name: /Consent/u }));

    await expect(
      screen.findByText("No consent events recorded yet")
    ).resolves.toBeTruthy();

    expect({
      hasExportButton:
        screen.queryByRole("button", { name: "Export JSON" }) !== null,
      hasFilterGroup:
        screen.queryByRole("group", { name: "Filter consent events" }) !== null,
    }).toStrictEqual({
      hasExportButton: true,
      hasFilterGroup: false,
    });
  });

  it("downloads GDPR JSON from the header menu and surfaces an error banner when export fails", async () => {
    let failExport = true;
    let exportRequests = 0;

    setupHandlers();

    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/export",
        () => {
          exportRequests += 1;

          if (failExport) {
            return HttpResponse.json(
              { _tag: "InternalServerError" },
              { status: 500 }
            );
          }

          return HttpResponse.json(
            {
              consentEvents: CONSENT_EVENTS,
              contact: ACTIVE_CONTACT,
              deliveryEvents: [],
              events: [],
              exportedAt: "2026-12-19T10:00:00.000Z",
              organizationId: ACME.id,
            },
            {
              headers: {
                "cache-control": "no-store",
                "content-disposition": `attachment; filename="contact-${CONTACT_ID}.json"`,
              },
            }
          );
        }
      )
    );

    document.addEventListener("click", preventDownloadNavigation);

    const createObjectUrl = vi.spyOn(URL, "createObjectURL");
    const revokeObjectUrl = vi.spyOn(URL, "revokeObjectURL");

    try {
      renderPage();

      await screen.findByRole("heading", { level: 1 });

      fireEvent.click(
        screen.getByRole("button", { name: "More contact actions" })
      );

      const exportMenuItem = await screen.findByRole("menuitem", {
        name: "Export data (JSON)",
      });

      fireEvent.click(exportMenuItem);

      await expect(
        screen.findByText("Couldn’t export contact data")
      ).resolves.toBeTruthy();

      failExport = false;
      fireEvent.click(screen.getByRole("tab", { name: /Consent/u }));
      fireEvent.click(screen.getByRole("button", { name: "Export JSON" }));

      await waitFor(() => {
        expect(createObjectUrl).toHaveBeenCalledOnce();
      });

      await waitFor(() => {
        expect({
          errorBannerVisible:
            screen.queryByText("Couldn’t export contact data") !== null,
          exportRequests,
          revoked: revokeObjectUrl.mock.calls.length,
        }).toStrictEqual({
          errorBannerVisible: false,
          exportRequests: 2,
          revoked: 1,
        });
      });
    } finally {
      document.removeEventListener("click", preventDownloadNavigation);
      createObjectUrl.mockRestore();
      revokeObjectUrl.mockRestore();
    }
  });

  it("hides the Address flags card when the contact has no flags", async () => {
    setupHandlers({ contact: ACTIVE_CONTACT });

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    expect(screen.queryByText("Address flags")).toBeNull();
  });

  it("renders calm Deliverability and the Address flags card when flagged", async () => {
    const flaggedContact = {
      ...ACTIVE_CONTACT,
      addressFlags: ["disposable", "role"],
      email: "sales@mailinator.com",
    };

    setupHandlers({ contact: flaggedContact });

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    expect({
      deliverability: screen.getByText("Reachable").textContent,
      disposableDesc: screen.getByText(
        "mailinator.com is on Mailquilt’s disposable-domain list."
      ).textContent,
      disposableTitle: screen.getByText("Throwaway domain").textContent,
      flagSubline: screen.getByText("2 address flags").textContent,
      footer: screen.getByText(
        "This contact stays subscribed. Exclude flagged addresses from campaigns using a Segment rule."
      ).textContent,
      heading: screen.getByText("Address flags").textContent,
      roleDesc: screen.getByText(
        "sales@ matches a shared role prefix, which tends to have higher complaint rates."
      ).textContent,
      roleTitle: screen.getByText("Role address").textContent,
      rulesHref: screen
        .getByRole("link", { name: "Address check rules" })
        .getAttribute("href"),
    }).toStrictEqual({
      deliverability: "Reachable",
      disposableDesc:
        "mailinator.com is on Mailquilt’s disposable-domain list.",
      disposableTitle: "Throwaway domain",
      flagSubline: "2 address flags",
      footer:
        "This contact stays subscribed. Exclude flagged addresses from campaigns using a Segment rule.",
      heading: "Address flags",
      roleDesc:
        "sales@ matches a shared role prefix, which tends to have higher complaint rates.",
      roleTitle: "Role address",
      rulesHref: "/settings?tab=address-checks",
    });
  });

  it("shows an inline field error in EditContactEmailDialog on 422 AddressBlocked", async () => {
    setupHandlers();

    server.use(
      http.put("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(
          {
            _tag: "AddressBlocked",
            detail:
              "This email domain can’t receive mail (no MX or address records found).",
            reason: "no_mx",
          },
          { status: 422 }
        )
      )
    );

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    fireEvent.click(screen.getByRole("button", { name: "Edit email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email address",
    });

    const input = within(dialog).getByLabelText("Email address");

    fireEvent.change(input, { target: { value: "maya@nomx.example" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save email" }));

    await expect(
      within(dialog).findByText(
        "This email domain can’t receive mail (no MX or address records found)."
      )
    ).resolves.toBeTruthy();
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("renders address verifier status, 90-day cache notice, and vendor address flags", async () => {
    const vendorFlaggedContact = {
      ...ACTIVE_CONTACT,
      addressFlags: ["vendor-catch-all"],
      addressVerificationStatus: "catch-all",
      addressVerifiedAt: "2026-12-19T09:00:00.000Z",
      email: "old-inbox@company.example",
    };

    setupHandlers({ contact: vendorFlaggedContact });

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    expect(
      screen.getByText(/Verified .* via address verifier\./u)
    ).toBeTruthy();
    expect(
      screen.getByText("Catch-all domain (address verifier)")
    ).toBeTruthy();
    expect(
      screen.getByText(/Cached for 90 days \(rechecks after/u)
    ).toBeTruthy();
    expect(screen.getByText("1 address flag")).toBeTruthy();
  });

  it("distinguishes transactional-message impact for manual vs hard-bounce suppressions", async () => {
    setupHandlers({
      contact: {
        ...ACTIVE_CONTACT,
        suppression: {
          createdAt: "2026-12-19T09:00:00.000Z",
          id: "sup_01h455vb4pex5vsknk084sn02q",
          reason: "manual",
        },
      },
    });

    renderPage();

    await screen.findByRole("heading", { level: 1 });
    expect(
      screen.getByText(
        /Blocks campaigns and automations\. Transactional messages still send\./u
      )
    ).toBeTruthy();

    cleanup();

    setupHandlers({
      contact: {
        ...ACTIVE_CONTACT,
        suppression: {
          createdAt: "2026-12-19T09:00:00.000Z",
          id: "sup_01h455vb4pex5vsknk084sn02r",
          reason: "hard-bounce",
        },
      },
    });

    renderPage();

    await screen.findByRole("heading", { level: 1 });
    expect(
      screen.getByText(
        /Blocks campaigns, automations, and transactional messages\./u
      )
    ).toBeTruthy();
  });

  it("shows Resend confirmation only on pending subscriptions and sends the request with a confirmation toast", async () => {
    let calledUrl: string | undefined;

    setupHandlers();

    server.use(
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation",
        ({ request }) => {
          calledUrl = new URL(request.url).pathname;

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderPage();

    await screen.findByRole("heading", { level: 1 });

    const resendButtons = screen.getAllByRole("button", {
      name: /Resend confirmation/u,
    });

    expect({
      count: resendButtons.length,
      flashResend: screen.queryByRole("button", {
        name: "Resend confirmation for Flash sales",
      }),
      weeklyResend: screen.queryByRole("button", {
        name: "Resend confirmation for Weekly roast notes",
      }),
      wholesaleResend:
        screen.queryByRole("button", {
          name: "Resend confirmation for Wholesale buyers",
        }) !== null,
    }).toStrictEqual({
      count: 1,
      flashResend: null,
      weeklyResend: null,
      wholesaleResend: true,
    });

    fireEvent.click(resendButtons[0] ?? document.body);

    const toastTitle = await screen.findByText("Confirmation email queued");

    expect({
      calledUrl,
      toastText: toastTitle.parentElement?.textContent?.replaceAll(
        "\u200B",
        ""
      ),
    }).toStrictEqual({
      calledUrl: `/api/organizations/${ACME.id}/lists/${WHOLESALE_LIST.id}/subscriptions/${CONTACT_ID}/resend-confirmation`,
      toastText:
        "Confirmation email queuedA new confirmation link is on its way to maya.lin@fernhillcoffee.com.",
    });
  });

  it("tracks busy state per pending list when resending confirmation", async () => {
    const releaseRequest = Effect.runSync(Deferred.make<undefined>());

    const pendingContact = {
      ...ACTIVE_CONTACT,
      subscriptions: [
        {
          consentSource: null,
          consentedAt: null,
          createdAt: "2026-11-12T09:00:00.000Z",
          listId: WHOLESALE_LIST.id,
          listName: WHOLESALE_LIST.name,
          status: "pending",
          updatedAt: "2026-11-12T09:00:00.000Z",
        },
        {
          consentSource: null,
          consentedAt: null,
          createdAt: "2026-11-13T09:00:00.000Z",
          listId: FLASH_LIST.id,
          listName: FLASH_LIST.name,
          status: "pending",
          updatedAt: "2026-11-13T09:00:00.000Z",
        },
      ],
    };

    setupHandlers({ contact: pendingContact });

    server.use(
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation",
        async () => {
          await Effect.runPromise(Deferred.await(releaseRequest));

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderPage();

    const wholesaleButton = await screen.findByRole("button", {
      name: "Resend confirmation for Wholesale buyers",
    });

    const flashButton = screen.getByRole("button", {
      name: "Resend confirmation for Flash sales",
    });

    fireEvent.click(wholesaleButton);

    expect({
      flashBusy: flashButton.getAttribute("aria-busy"),
      flashLabel: flashButton.textContent,
      wholesaleBusy: wholesaleButton.getAttribute("aria-busy"),
      wholesaleLabel: wholesaleButton.textContent,
    }).toStrictEqual({
      flashBusy: "false",
      flashLabel: "Resend confirmation for Flash sales",
      wholesaleBusy: "true",
      wholesaleLabel: "Sending…",
    });

    Effect.runSync(Deferred.succeed(releaseRequest, undefined));

    await expect(
      screen.findByText("Confirmation email queued")
    ).resolves.toBeTruthy();
  });

  it("shows a problem toast and refreshes the contact when resend fails with 409 SubscriptionNotPending", async () => {
    let contactFetches = 0;

    setupHandlers();

    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId",
        () => {
          contactFetches += 1;

          if (contactFetches === 1) {
            return HttpResponse.json(ACTIVE_CONTACT);
          }

          return HttpResponse.json({
            ...ACTIVE_CONTACT,
            subscriptions: ACTIVE_CONTACT.subscriptions.map((sub) =>
              sub.listId === WHOLESALE_LIST.id
                ? { ...sub, status: "subscribed" }
                : sub
            ),
          });
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation",
        () =>
          HttpResponse.json({ _tag: "SubscriptionNotPending" }, { status: 409 })
      )
    );

    renderPage();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Resend confirmation for Wholesale buyers",
      })
    );

    await expect(
      screen.findByText(
        "This contact is no longer pending confirmation on that list."
      )
    ).resolves.toBeTruthy();

    await waitFor(() => {
      expect(
        screen.queryByRole("button", {
          name: "Resend confirmation for Wholesale buyers",
        })
      ).toBeNull();
    });
  });

  it("shows a rate-limit toast when resend fails with 429 RateLimited", async () => {
    setupHandlers();

    server.use(
      http.post(
        "*/api/organizations/:organizationId/lists/:listId/subscriptions/:contactId/resend-confirmation",
        () =>
          HttpResponse.json(
            { _tag: "RateLimited", retryAfterSeconds: 30 },
            { status: 429 }
          )
      )
    );

    renderPage();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Resend confirmation for Wholesale buyers",
      })
    );

    await expect(
      screen.findByText(
        "Too many confirmation requests. Wait a moment and try again."
      )
    ).resolves.toBeTruthy();
  });

  it("hides Resend confirmation when the pending contact is opted out or suppressed", async () => {
    setupHandlers({
      contact: {
        ...ACTIVE_CONTACT,
        optedOutAt: "2026-12-19T10:00:00.000Z",
      },
    });

    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(
      screen.queryByRole("button", { name: /Resend confirmation/u })
    ).toBeNull();

    cleanup();

    setupHandlers({
      contact: {
        ...ACTIVE_CONTACT,
        suppression: {
          createdAt: "2026-12-19T10:00:00.000Z",
          id: "sup_01h455vb4pex5vsknk084sn02q",
          reason: "hard-bounce",
        },
      },
    });

    renderPage();
    await screen.findByRole("heading", { level: 1 });
    expect(
      screen.queryByRole("button", { name: /Resend confirmation/u })
    ).toBeNull();
  });

  it("keeps previous events visible and shows an error banner when refreshing events fails", async () => {
    let failEvents = false;

    setupHandlers({ contact: ACTIVE_CONTACT });
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/events",
        () => {
          if (failEvents) {
            return HttpResponse.json(
              { _tag: "OrganizationNotFound" },
              { status: 500 }
            );
          }

          return HttpResponse.json({
            events: [
              {
                contactId: ACTIVE_CONTACT.id,
                id: "evt_01h455vb4pex5vsknk084sn02q",
                name: "order_placed",
                occurredAt: "2026-12-19T10:00:00.000Z",
                properties: { total: 42 },
                source: "api",
              },
            ],
            next: null,
            previous: null,
            start: 0,
            total: 1,
          });
        }
      )
    );

    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: /Events/u }));
    await screen.findByText("order_placed");

    failEvents = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await screen.findByText("Couldn’t load the latest events");
    expect(screen.getByText("order_placed")).toBeDefined();
  });

  it("shows an error banner above the empty state when refreshing an empty events list fails", async () => {
    let failEvents = false;

    setupHandlers({ contact: ACTIVE_CONTACT });
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId/events",
        () => {
          if (failEvents) {
            return HttpResponse.json(
              { _tag: "OrganizationNotFound" },
              { status: 500 }
            );
          }

          return HttpResponse.json({
            events: [],
            next: null,
            previous: null,
            start: 0,
            total: 0,
          });
        }
      )
    );

    renderPage();
    fireEvent.click(await screen.findByRole("tab", { name: /Events/u }));
    await screen.findByText("No events recorded yet");

    failEvents = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await screen.findByText("Couldn’t load the latest events");
    expect(screen.getByText("No events recorded yet")).toBeDefined();
  });

  it("resyncs EditContactEmailDialog to the updated contact email when opened after a background refetch", async () => {
    const { createTestQueryClient } =
      await import("../../test-query-client.ts");

    const queryClient = createTestQueryClient();
    let currentEmail = ACTIVE_CONTACT.email;

    setupHandlers();
    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json({ ...ACTIVE_CONTACT, email: currentEmail })
      )
    );

    renderWithOrganizations(
      <ContactDetailPage
        contactId={ContactIdSchema.make(ACTIVE_CONTACT.id)}
        organization={organization}
      />,
      { queryClient }
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        ACTIVE_CONTACT.email
      );
    });

    currentEmail = "refetched@fernhillcoffee.com";
    await queryClient.invalidateQueries({
      queryKey: ["organizations", organization.id, "audience", "contacts"],
    });

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
        "refetched@fernhillcoffee.com"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit email" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email address",
    });

    expect(
      within(dialog).getByLabelText<HTMLInputElement>("Email address").value
    ).toBe("refetched@fernhillcoffee.com");
  });
});
