import { Contact, ContactIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
  contactDisplayName,
  contactPrimaryStatus,
  contactSummarySentence,
} from "./contact-quick-inspect-drawer.tsx";
import { consistentSearch } from "./contact-search.ts";
import type { ContactSearch } from "./contact-search.ts";
import { ContactsPage } from "./contacts-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const NEWS_ID = "lst_01h455vb4pex5vsknk084sn02q";
const RELEASES_ID = "lst_01h455vb4pex5vsknk084sn02r";

const NEWS = {
  confirmationEmail: {
    body: "Confirm subscription",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm subscription",
  },
  createdAt: "2026-11-02T09:00:00.000Z",
  doubleOptIn: false,
  id: NEWS_ID,
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly Dispatch",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 1, unsubscribed: 1 },
};

const RELEASES = {
  ...NEWS,
  id: RELEASES_ID,
  name: "Product Releases",
  subscriptions: { pending: 0, subscribed: 1, unsubscribed: 0 },
};

const CHRIS_ID = "cnt_01h455vb4pex5vsknk084sn02q";
const SAM_ID = "cnt_01h455vb4pex5vsknk084sn02p";
const OFFPAGE_ID = "cnt_01h455vb4pex5vsknk084sn02z";

const CHRIS = {
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  createdAt: "2026-02-14T09:00:00.000Z",
  email:
    "christopher.montgomery-smyth+newsletter-ops@enterprise-mail.nordicpay.co.uk",
  emailFrequency: "all",
  engagement: {
    bounced: 0,
    clicked: 7,
    complained: 0,
    humanClicked: 7,
    humanOpened: 10,
    lastClickedAt: "2026-03-20T12:00:00.000Z",
    lastHumanClickedAt: "2026-03-20T12:00:00.000Z",
    lastHumanOpenedAt: "2026-03-20T11:00:00.000Z",
    lastOpenedAt: "2026-03-20T11:00:00.000Z",
    lastSentAt: "2026-03-20T09:00:00.000Z",
    opened: 10,
    sent: 12,
    unsubscribed: 0,
  },
  fields: {
    billing_status: "Active",
    first_name: "Christopher",
    last_name: "Montgomery-Smyth",
    plan: "Pro",
  },
  id: CHRIS_ID,
  optedOutAt: null,
  openPixelAllowed: null,
  clickProfilingAllowed: null,
  snoozedUntil: null,
  subscriptions: [
    {
      consentExpiresAt: null,
      consentSource: "double-opt-in",
      legalBasis: "express",
      consentedAt: "2026-02-14T09:00:00.000Z",
      createdAt: "2026-02-14T09:00:00.000Z",
      listId: NEWS_ID,
      listName: "Weekly Dispatch",
      status: "subscribed",
      updatedAt: "2026-02-14T09:00:00.000Z",
    },
    {
      consentExpiresAt: null,
      consentSource: "member",
      legalBasis: "express",
      consentedAt: "2026-03-03T09:00:00.000Z",
      createdAt: "2026-03-03T09:00:00.000Z",
      listId: RELEASES_ID,
      listName: "Product Releases",
      status: "subscribed",
      updatedAt: "2026-03-03T09:00:00.000Z",
    },
  ],
  suppression: null,
  tags: [
    { id: "tag_01h455vb4pex5vsknk084sn02q", name: "Welcome completed" },
    { id: "tag_01h455vb4pex5vsknk084sn02r", name: "Pro plan" },
  ],
  locale: null,
};

const SAM = {
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  createdAt: "2026-01-09T09:00:00.000Z",
  email: "sam.okonkwo@brightleaf.org",
  emailFrequency: "all",
  engagement: {
    bounced: 1,
    clicked: 0,
    complained: 0,
    humanClicked: 0,
    humanOpened: 2,
    lastClickedAt: null,
    lastHumanClickedAt: null,
    lastHumanOpenedAt: "2026-02-19T11:00:00.000Z",
    lastOpenedAt: "2026-02-19T11:00:00.000Z",
    lastSentAt: "2026-03-28T09:00:00.000Z",
    opened: 2,
    sent: 4,
    unsubscribed: 1,
  },
  fields: {
    first_name: "Sam",
    last_name: "Okonkwo",
  },
  id: SAM_ID,
  optedOutAt: "2026-03-28T10:00:00.000Z",
  openPixelAllowed: null,
  clickProfilingAllowed: null,
  snoozedUntil: null,
  subscriptions: [
    {
      consentExpiresAt: null,
      consentSource: "member",
      legalBasis: "express",
      consentedAt: "2026-01-09T09:00:00.000Z",
      createdAt: "2026-01-09T09:00:00.000Z",
      listId: NEWS_ID,
      listName: "Weekly Dispatch",
      status: "unsubscribed",
      updatedAt: "2026-03-28T10:00:00.000Z",
    },
  ],
  suppression: {
    createdAt: "2026-03-28T10:00:00.000Z",
    id: "sup_01h455vb4pex5vsknk084sn02q",
    reason: "hard-bounce",
  },
  tags: [],
  locale: null,
};

const CUSTOM_FIELDS = [
  {
    createdAt: "2026-01-01T00:00:00.000Z",
    id: "fld_01h455vb4pex5vsknk084sn02q",
    key: "billing_status",
    name: "Billing status",
    type: "text",
  },
  {
    createdAt: "2026-01-01T00:00:00.000Z",
    id: "fld_01h455vb4pex5vsknk084sn02r",
    key: "plan",
    name: "Plan",
    type: "text",
  },
];

const CHRIS_TIMELINE = {
  items: [
    {
      automationId: null,
      automationName: null,
      automationRunId: null,
      automationStepId: null,
      botScore: 2,
      campaignId: "cmp_01h455vb4pex5vsknk084sn02q",
      campaignSubject: "Spring single-origin harvest",
      clickClassification: "human",
      id: "clk:1",
      kind: "link_clicked",
      occurredAt: "2026-03-20T12:00:00.000Z",
      summary: null,
      title: "Clicked link",
      url: "https://example.com/roast",
    },
  ],
  nextCursor: null,
};

const baseHandlers = (extra: readonly ReturnType<typeof http.get>[] = []) => [
  ...extra,
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([NEWS, RELEASES])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([
      {
        contactCount: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        id: "tag_01h455vb4pex5vsknk084sn02q",
        name: "Welcome completed",
      },
      {
        contactCount: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        id: "tag_01h455vb4pex5vsknk084sn02r",
        name: "Pro plan",
      },
    ])
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json(CUSTOM_FIELDS)
  ),
  http.get("*/api/organizations/:organizationId/contacts", () =>
    HttpResponse.json({
      contacts: [CHRIS, SAM],
      next: null,
      previous: null,
      start: 0,
      total: 2,
    })
  ),
  http.get(
    "*/api/organizations/:organizationId/contacts/:contactId/timeline",
    ({ params }) =>
      HttpResponse.json(
        params.contactId === CHRIS_ID
          ? CHRIS_TIMELINE
          : { items: [], nextCursor: null }
      )
  ),
];

const EMPTY_SEARCH: ContactSearch = {};

const StatefulContacts = ({
  initialSearch = EMPTY_SEARCH,
  onSearchSpy,
}: {
  readonly initialSearch?: ContactSearch;
  readonly onSearchSpy?: (
    next: ContactSearch,
    options?: { readonly replace?: boolean }
  ) => void;
}) => {
  const [search, setSearch] = useState<ContactSearch>(initialSearch);

  return (
    <ContactsPage
      onSearch={(next, options) => {
        onSearchSpy?.(next, options);
        setSearch(consistentSearch(next));
      }}
      organization={organization}
      search={search}
    />
  );
};

const decodeContactJson = Schema.decodeUnknownSync(Schema.toCodecJson(Contact));

describe("contact quick-inspect helpers", () => {
  it("derives display name, status tone, and truthful summaries for active and suppressed contacts", () => {
    const chris = decodeContactJson(CHRIS);
    const sam = decodeContactJson(SAM);

    expect({
      chrisName: contactDisplayName(chris),
      chrisStatus: contactPrimaryStatus(chris),
      chrisSummary: contactSummarySentence(chris),
      samName: contactDisplayName(sam),
      samStatus: contactPrimaryStatus(sam),
      samSummary: contactSummarySentence(sam),
    }).toStrictEqual({
      chrisName: "Christopher Montgomery-Smyth",
      chrisStatus: { label: "Subscribed", tone: "ink" },
      chrisSummary: "12 campaigns sent, 7 clicks, no suppressions.",
      samName: "Sam Okonkwo",
      samStatus: { label: "Opted out", tone: "pale" },
      samSummary:
        "4 campaigns sent, hard bounce on Mar 28, 2026. Excluded from all sends.",
    });
  });

  it("surfaces active snooze and expired implied consent in status and summary helpers", () => {
    const now = DateTime.makeUnsafe("2026-12-31T12:00:00.000Z");

    const snoozed = decodeContactJson({
      ...CHRIS,
      snoozedUntil: "2027-01-30T12:00:00.000Z",
    });

    const expired = decodeContactJson({
      ...CHRIS,
      subscriptions: [
        {
          consentExpiresAt: "2026-01-01T00:00:00.000Z",
          consentSource: "import",
          consentedAt: "2025-07-01T00:00:00.000Z",
          createdAt: "2025-07-01T00:00:00.000Z",
          legalBasis: "implied_purchase",
          listId: NEWS_ID,
          listName: "Weekly Dispatch",
          status: "subscribed",
          updatedAt: "2025-07-01T00:00:00.000Z",
        },
      ],
    });

    expect({
      expiredStatus: contactPrimaryStatus(expired, now),
      expiredSummary: contactSummarySentence(expired, now),
      snoozedStatus: contactPrimaryStatus(snoozed, now),
      snoozedSummary: contactSummarySentence(snoozed, now),
    }).toStrictEqual({
      expiredStatus: { label: "Consent expired", tone: "danger" },
      expiredSummary:
        "12 campaigns sent. Implied consent expired. Excluded from marketing sends.",
      snoozedStatus: { label: "Snoozed until Jan 30, 2027", tone: "warn" },
      snoozedSummary:
        "12 campaigns sent. Marketing campaigns and automations skip this contact until Jan 30, 2027. Transactional messages still send.",
    });
  });
});

describe("ContactQuickInspectDrawer", () => {
  it("opens from row click or email click, steps with Previous/Next, opens Edit contact above the drawer, and ignores checkbox/menu clicks", async () => {
    const onSearchSpy =
      vi.fn<
        (next: ContactSearch, options?: { readonly replace?: boolean }) => void
      >();

    server.use(...baseHandlers());

    renderWithOrganizations(<StatefulContacts onSearchSpy={onSearchSpy} />);

    const checkbox = await screen.findByRole("checkbox", {
      name: `Select ${CHRIS.email}`,
    });

    fireEvent.click(checkbox);
    fireEvent.click(
      screen.getByRole("button", { name: `More for ${CHRIS.email}` })
    );

    const stayedClosedOnRowControls =
      screen.queryByRole("dialog") === null &&
      screen.queryByRole("heading", { name: "Recent activity" }) === null;

    fireEvent.click(screen.getByRole("link", { name: CHRIS.email }));

    const dialog = await screen.findByRole("dialog", { name: CHRIS.email });

    await within(dialog).findByText(/Spring single-origin harvest/u);

    expect({
      billingValue: within(dialog).getByText("Active") !== null,
      fullProfileHref: within(dialog)
        .getByRole("link", { name: "Open full profile" })
        .getAttribute("href"),
      listShown: within(dialog).getByText("Weekly Dispatch") !== null,
      openedWithReplace: onSearchSpy.mock.calls.at(-1),
      prevDisabled: within(dialog)
        .getByRole("button", { name: "Previous contact" })
        .hasAttribute("disabled"),
      stayedClosedOnRowControls,
      tagShown: within(dialog).getByText("Welcome completed") !== null,
    }).toStrictEqual({
      billingValue: true,
      fullProfileHref: `/contacts/${CHRIS_ID}`,
      listShown: true,
      openedWithReplace: [
        { inspect: ContactIdSchema.make(CHRIS_ID) },
        { replace: true },
      ],
      prevDisabled: true,
      stayedClosedOnRowControls: true,
      tagShown: true,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Next contact" })
    );

    const nextDialog = await screen.findByRole("dialog", { name: SAM.email });

    fireEvent.click(
      within(nextDialog).getByRole("button", { name: "Edit contact" })
    );

    const editDialogOpened =
      (await screen.findByRole("dialog", { name: "Edit contact" })) !== null;

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit contact" })).toBeNull();
    });

    const drawerStillOpenAfterEdit =
      screen.queryByRole("dialog", { name: SAM.email }) !== null;

    expect({
      drawerStillOpenAfterEdit,
      editDialogOpened,
      nextDisabled: within(nextDialog)
        .getByRole("button", { name: "Next contact" })
        .hasAttribute("disabled"),
      noTags: within(nextDialog).getByText("No tags assigned.") !== null,
      suppressionChip:
        within(nextDialog).getByText("Suppressed: hard bounce") !== null,
    }).toStrictEqual({
      drawerStillOpenAfterEdit: true,
      editDialogOpened: true,
      nextDisabled: true,
      noTags: true,
      suppressionChip: true,
    });

    fireEvent.click(
      within(nextDialog).getByRole("button", {
        name: "Close contact inspector",
      })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: SAM.email })).toBeNull();
    });

    expect(onSearchSpy).toHaveBeenLastCalledWith({}, { replace: true });
  });

  it("ignores modifier clicks, portaled menu clicks, and updates drawer fields immediately after Edit contact saves without refetching the contacts list on ?inspect changes", async () => {
    let listRequests = 0;
    let currentChris = { ...CHRIS };

    server.use(
      ...baseHandlers([
        http.get("*/api/organizations/:organizationId/contacts", () => {
          listRequests += 1;

          return HttpResponse.json({
            contacts: [currentChris, SAM],
            next: null,
            previous: null,
            start: 0,
            total: 2,
          });
        }),
        http.put(
          `*/api/organizations/:organizationId/contacts/${CHRIS_ID}`,
          async ({ request }) => {
            const payload = Schema.decodeUnknownSync(
              Schema.Struct({
                fields: Schema.optionalKey(
                  Schema.Record(Schema.String, Schema.NullOr(Schema.String))
                ),
              })
            )(await request.json());

            const nextFields = { ...currentChris.fields };

            if (payload.fields?.plan) {
              nextFields.plan = payload.fields.plan;
            }

            currentChris = {
              ...currentChris,
              fields: nextFields,
            };

            return HttpResponse.json(currentChris);
          }
        ),
      ])
    );

    renderWithOrganizations(<StatefulContacts />);

    const emailLink = await screen.findByRole("link", { name: CHRIS.email });

    fireEvent.click(emailLink, { metaKey: true });

    const menuButton = screen.getByRole("button", {
      name: `More for ${CHRIS.email}`,
    });

    fireEvent.click(menuButton);
    const menu = await screen.findByRole("menu");
    fireEvent.click(menu);

    const stayedClosedAfterModifierAndPortal =
      screen.queryByRole("dialog", { name: CHRIS.email }) === null;

    const listRequestsBeforeInspect = listRequests;

    fireEvent.click(emailLink);

    const dialog = await screen.findByRole("dialog", { name: CHRIS.email });

    const listRequestsAfterInspect = listRequests;

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Edit contact" })
    );

    const editDialog = await screen.findByRole("dialog", {
      name: "Edit contact",
    });

    fireEvent.change(within(editDialog).getByLabelText("Plan"), {
      target: { value: "Enterprise" },
    });
    fireEvent.click(
      within(editDialog).getByRole("button", { name: "Save changes" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit contact" })).toBeNull();
    });

    await within(dialog).findByText("Enterprise");

    expect({
      listRequestsAfterInspect,
      listRequestsBeforeInspect,
      stayedClosedAfterModifierAndPortal,
    }).toStrictEqual({
      listRequestsAfterInspect: listRequestsBeforeInspect,
      listRequestsBeforeInspect,
      stayedClosedAfterModifierAndPortal: true,
    });
  });

  it("shows Contact not found gracefully when ?inspect names a missing contact ID", async () => {
    server.use(
      ...baseHandlers([
        http.get(
          `*/api/organizations/:organizationId/contacts/${OFFPAGE_ID}`,
          () =>
            HttpResponse.json(
              { _tag: "ContactNotFound", contactId: OFFPAGE_ID },
              { status: 404 }
            )
        ),
      ])
    );

    renderWithOrganizations(
      <StatefulContacts
        initialSearch={{ inspect: ContactIdSchema.make(OFFPAGE_ID) }}
      />
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Contact details",
    });

    await expect(
      within(dialog).findByText("Contact not found")
    ).resolves.toBeDefined();
  });

  it("deep-links to an off-page contact via ?inspect and shows retryable error state when timeline fails", async () => {
    let timelineAttempts = 0;

    server.use(
      ...baseHandlers([
        http.get(
          `*/api/organizations/:organizationId/contacts/${OFFPAGE_ID}`,
          () =>
            HttpResponse.json({
              ...CHRIS,
              email: "offpage@example.com",
              id: OFFPAGE_ID,
            })
        ),
        http.get(
          `*/api/organizations/:organizationId/contacts/${OFFPAGE_ID}/timeline`,
          () => {
            timelineAttempts += 1;

            if (timelineAttempts === 1) {
              return new HttpResponse(null, { status: 500 });
            }

            return HttpResponse.json(CHRIS_TIMELINE);
          }
        ),
      ])
    );

    renderWithOrganizations(
      <StatefulContacts
        initialSearch={{ inspect: ContactIdSchema.make(OFFPAGE_ID) }}
      />
    );

    const dialog = await screen.findByRole("dialog", {
      name: "offpage@example.com",
    });

    await expect(
      within(dialog).findByText("Recent activity didn’t load.")
    ).resolves.toBeDefined();

    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));

    await expect(
      within(dialog).findByText(/Spring single-origin harvest/u)
    ).resolves.toBeDefined();
  });

  it("renders snooze pause details inside the quick-inspect drawer for a snoozed contact", async () => {
    const snoozedChris = {
      ...CHRIS,
      snoozedUntil: "2099-07-15T12:00:00.000Z",
    };

    server.use(
      ...baseHandlers([
        http.get("*/api/organizations/:organizationId/contacts", () =>
          HttpResponse.json({
            contacts: [snoozedChris],
            next: null,
            previous: null,
            start: 0,
            total: 1,
          })
        ),
      ])
    );

    renderWithOrganizations(<StatefulContacts />);

    fireEvent.click(await screen.findByRole("link", { name: CHRIS.email }));

    const dialog = await screen.findByRole("dialog", { name: CHRIS.email });

    expect(
      within(dialog).getAllByText(/Snoozed until Jul 15, 2099/u).length
    ).toBeGreaterThanOrEqual(2);
    expect(within(dialog).getByText("Paused marketing emails")).toBeDefined();
    expect(
      within(dialog).getByText(
        /Marketing campaigns and automations skip this contact until Jul 15, 2099\./u
      )
    ).toBeDefined();
  });
});
