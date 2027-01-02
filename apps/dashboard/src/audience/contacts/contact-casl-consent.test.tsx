import {
  ContactIdSchema,
  ListIdSchema,
  Organization,
  SubscriptionNotSubscribed,
} from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { updateQueryData } from "../../api.ts";
import { sidebarCountsKey } from "../../organizations/sidebar-counts-api.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../../test-query-client.ts";
import { server } from "../../test-setup.ts";
import {
  ContactDetailPage,
  sendReconfirmationFailureMessage,
  upgradeConsentFailureMessage,
} from "./contact-detail-page.tsx";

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
  emailFrequency: "all",
  engagement: {
    bounced: 0,
    clicked: 0,
    complained: 0,
    humanClicked: 0,
    humanOpened: 0,
    lastClickedAt: null,
    lastHumanClickedAt: null,
    lastHumanOpenedAt: null,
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
  snoozedUntil: null,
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

  it("invalidates segments cache after upgrading consent and invalidates billing or contact cache on re-confirmation refusals", async () => {
    const queryClient = createTestQueryClient();

    const segmentsQueryKey = [
      "organizations",
      organization.id,
      "audience",
      "segments",
    ] as const;

    const billingQueryKey = [
      "organizations",
      organization.id,
      "billing",
    ] as const;

    let reconfirmAttempt = 0;
    let contactFetches = 0;

    await updateQueryData(queryClient, segmentsQueryKey, []);
    await updateQueryData(queryClient, billingQueryKey, { hosted: false });

    setupHandlers();
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId",
        () => {
          contactFetches += 1;

          return HttpResponse.json(BASE_CONTACT);
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/:contactId/lists/:listId/reconfirm",
        () => {
          reconfirmAttempt += 1;

          if (reconfirmAttempt === 1) {
            return HttpResponse.json(
              {
                _tag: "PlanVolumeLimitReached",
                allowance: 1000,
                limit: 1000,
                plan: "starter",
                scope: "account",
                sentCount: 1000,
              },
              { status: 409 }
            );
          }

          return HttpResponse.json(
            {
              _tag: "SubscriptionNotSubscribed",
              detail:
                "Connect a sending provider before sending a re-confirmation email.",
            },
            { status: 409 }
          );
        }
      ),
      http.put(
        "*/api/organizations/:organizationId/contacts/:contactId/subscriptions/:listId/consent",
        () => HttpResponse.json(BASE_CONTACT)
      )
    );

    renderWithOrganizations(
      <ContactDetailPage contactId={CONTACT_ID} organization={organization} />,
      { queryClient }
    );

    const reconfirmButton = await screen.findByRole("button", {
      name: /Send re-confirmation for Roast Releases/iu,
    });

    fireEvent.click(reconfirmButton);

    await screen.findByText("Your plan’s monthly send limit has been reached.");
    expect(
      queryClient.getQueryState(billingQueryKey)?.isInvalidated
    ).toBeTruthy();

    const fetchesBeforeNotSubscribed = contactFetches;

    fireEvent.click(reconfirmButton);

    await screen.findByText(
      "Connect a sending provider before sending a re-confirmation email."
    );
    await waitFor(() => {
      expect(contactFetches).toBeGreaterThan(fetchesBeforeNotSubscribed);
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: /Upgrade to express for Wholesale Inquiries/iu,
      })
    );

    await screen.findByText("Upgraded to express consent");
    await waitFor(() => {
      expect(
        queryClient.getQueryState(segmentsQueryKey)?.isInvalidated
      ).toBeTruthy();
    });
  });

  it("invalidates audience queries and sidebar counts when re-confirmation fails with SendFailed so sync bounces refresh immediately", async () => {
    const queryClient = createTestQueryClient();

    const suppressionsQueryKey = [
      "organizations",
      organization.id,
      "audience",
      "suppressions",
    ] as const;

    const countsQueryKey = sidebarCountsKey(organization.id);
    let suppressed = false;
    let contactFetches = 0;

    await updateQueryData(queryClient, suppressionsQueryKey, []);
    await updateQueryData(queryClient, countsQueryKey, { suppressions: 0 });

    setupHandlers();
    server.use(
      http.get(
        "*/api/organizations/:organizationId/contacts/:contactId",
        () => {
          contactFetches += 1;

          return HttpResponse.json(
            suppressed
              ? {
                  ...BASE_CONTACT,
                  suppression: {
                    createdAt: nowIso,
                    email: BASE_CONTACT.email,
                    id: "sup_01h455vb4pex5vsknk084sn02q",
                    reason: "hard-bounce",
                  },
                }
              : BASE_CONTACT
          );
        }
      ),
      http.post(
        "*/api/organizations/:organizationId/contacts/:contactId/lists/:listId/reconfirm",
        () => {
          suppressed = true;

          return HttpResponse.json(
            {
              _tag: "SendFailed",
              detail: "550 5.1.1 User unknown",
              reason: "rejected",
            },
            { status: 502 }
          );
        }
      )
    );

    renderWithOrganizations(
      <ContactDetailPage contactId={CONTACT_ID} organization={organization} />,
      { queryClient }
    );

    const reconfirmButton = await screen.findByRole("button", {
      name: /Send re-confirmation for Roast Releases/iu,
    });

    const fetchesBeforeSend = contactFetches;

    fireEvent.click(reconfirmButton);

    await waitFor(() => {
      expect(contactFetches).toBeGreaterThan(fetchesBeforeSend);
      expect(
        queryClient.getQueryState(suppressionsQueryKey)?.isInvalidated
      ).toBeTruthy();
      expect(
        queryClient.getQueryState(countsQueryKey)?.isInvalidated
      ).toBeTruthy();
    });

    await expect(screen.findByText("Suppressed")).resolves.toBeDefined();
    expect(screen.getByText("Hard bounce")).toBeDefined();
  });

  it("prefers server SubscriptionNotSubscribed.detail before generic fallback copy", () => {
    const providerDetailError = new SubscriptionNotSubscribed({
      detail:
        "  Connect a sending provider before sending a re-confirmation email.  ",
    });

    const blankDetailError = new SubscriptionNotSubscribed({
      detail: "   ",
    });

    expect({
      reconfirmBlank: sendReconfirmationFailureMessage(blankDetailError),
      reconfirmDetail: sendReconfirmationFailureMessage(providerDetailError),
      upgradeBlank: upgradeConsentFailureMessage(blankDetailError),
      upgradeDetail: upgradeConsentFailureMessage(
        new SubscriptionNotSubscribed({
          detail: "Only subscribed contacts can update consent basis.",
        })
      ),
    }).toStrictEqual({
      reconfirmBlank:
        "This subscription is not eligible for a re-confirmation email.",
      reconfirmDetail:
        "Connect a sending provider before sending a re-confirmation email.",
      upgradeBlank: "This contact is no longer subscribed to that list.",
      upgradeDetail: "Only subscribed contacts can update consent basis.",
    });
  });
});
