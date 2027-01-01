import { ContactIdSchema, ListIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { server } from "../../test-setup.ts";
import { ContactDetailPage } from "./contact-detail-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const EXPRESS_LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const EXPIRING_LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02r");
const EXPIRED_LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02s");

const nowIso = "2027-01-01T00:00:00.000Z";
const in14DaysIso = new Date(Date.now() + 14 * 86_400_000).toISOString();
const expiredIso = new Date(Date.now() - 10 * 86_400_000).toISOString();

const BASE_CONTACT = {
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  clickProfilingAllowed: null,
  createdAt: nowIso,
  email: "casl.reader@fernhill.ca",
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
  locale: "en",
  openPixelAllowed: null,
  optedOutAt: null,
  subscriptions: [
    {
      consentExpiresAt: null,
      consentSource: "double-opt-in",
      consentedAt: nowIso,
      createdAt: nowIso,
      legalBasis: "express",
      listId: EXPRESS_LIST_ID,
      listName: "Weekly Dispatch",
      status: "subscribed",
      updatedAt: nowIso,
    },
    {
      consentExpiresAt: in14DaysIso,
      consentSource: "import",
      consentedAt: nowIso,
      createdAt: nowIso,
      legalBasis: "implied_purchase",
      listId: EXPIRING_LIST_ID,
      listName: "Roast Releases",
      status: "subscribed",
      updatedAt: nowIso,
    },
    {
      consentExpiresAt: expiredIso,
      consentSource: "api",
      consentedAt: nowIso,
      createdAt: nowIso,
      legalBasis: "implied_inquiry",
      listId: EXPIRED_LIST_ID,
      listName: "Wholesale Inquiries",
      status: "subscribed",
      updatedAt: nowIso,
    },
  ],
  suppression: null,
  tags: [],
};

const setupHandlers = () => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/organizations/:organizationId/lists", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/contact-fields", () =>
      HttpResponse.json([])
    ),
    http.get("*/api/organizations/:organizationId/tags", () =>
      HttpResponse.json([])
    ),
    http.get(
      "*/api/organizations/:organizationId/contacts/:contactId/events",
      () => HttpResponse.json({ events: [], next: null })
    ),
    http.get(
      "*/api/organizations/:organizationId/contacts/:contactId/consent-events",
      () => HttpResponse.json([])
    ),
    http.get(
      "*/api/organizations/:organizationId/contacts/:contactId/activity",
      () => HttpResponse.json({ items: [], next: null })
    )
  );
};

describe("Contact Detail CASL consent badges and actions", () => {
  it("renders express, expiring-soon, and expired legal basis chips and summary counts", async () => {
    setupHandlers();
    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(BASE_CONTACT)
      )
    );

    renderWithOrganizations(
      <ContactDetailPage contactId={CONTACT_ID} organization={organization} />
    );

    await expect(screen.findByText("Express")).resolves.toBeDefined();
    expect(screen.getByText("Implied purchase")).toBeDefined();
    expect(screen.getByText("Implied inquiry")).toBeDefined();
    expect(screen.getByText("Expired")).toBeDefined();
    expect(screen.getByText("2 subscribed, 1 expired")).toBeDefined();
  });

  it("sends re-confirmation emails and upgrades expired subscriptions to express", async () => {
    let reconfirmCalls = 0;
    const upgradePayloads: unknown[] = [];
    let currentContact = BASE_CONTACT;

    setupHandlers();
    server.use(
      http.get("*/api/organizations/:organizationId/contacts/:contactId", () =>
        HttpResponse.json(currentContact)
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/:contactId/lists/:listId/reconfirm",
        () => {
          reconfirmCalls += 1;

          return new HttpResponse(null, { status: 204 });
        }
      ),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/consent",
        async ({ params, request }) => {
          upgradePayloads.push(await request.json());
          currentContact = {
            ...currentContact,
            subscriptions: currentContact.subscriptions.map((sub) =>
              sub.listId === params.listId
                ? {
                    ...sub,
                    consentExpiresAt: null,
                    legalBasis: "express",
                  }
                : sub
            ),
          };

          return HttpResponse.json(currentContact);
        }
      )
    );

    renderWithOrganizations(
      <ContactDetailPage contactId={CONTACT_ID} organization={organization} />
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Send re-confirmation for Roast Releases/iu,
      })
    );

    await expect(
      screen.findByText("Re-confirmation email sent")
    ).resolves.toBeDefined();
    expect(reconfirmCalls).toBe(1);

    fireEvent.click(
      screen.getByRole("button", {
        name: /Upgrade to express for Wholesale Inquiries/iu,
      })
    );

    await expect(
      screen.findByText("Upgraded to express consent")
    ).resolves.toBeDefined();
    expect(upgradePayloads).toStrictEqual([
      { consentExpiresAt: null, legalBasis: "express" },
    ]);
    await expect(screen.findByText("3 subscribed")).resolves.toBeDefined();
  });
});
