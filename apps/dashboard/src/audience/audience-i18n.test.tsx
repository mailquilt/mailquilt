import { ListIdSchema, Organization } from "@repo/domain";
import type { List } from "@repo/domain";
import { screen, waitFor } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DashboardI18nProvider } from "../i18n/i18n-context.tsx";
import { resetLocaleLoaderCache } from "../i18n/loader.ts";
import {
  ACME,
  renderInAppRouter,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { ContactsPage } from "./contacts/contacts-page.tsx";
import { ListPublicTopicSection } from "./lists/list-public-topic-section.tsx";
import { SunsetPolicyPage } from "./sunset/sunset-page.tsx";

const ORG = Schema.decodeUnknownSync(Organization)({ ...ACME, role: "admin" });

const SAMPLE_LIST: List = {
  confirmationEmail: {
    body: "Confirm your subscription.",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm",
  },
  createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00Z"),
  doubleOptIn: false,
  id: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q"),
  lastImportedAt: null,
  lastSentAt: null,
  name: "Weekly Roast",
  publicTopicDescription: null,
  publicTopicEnabled: false,
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 4, unsubscribed: 0 },
};

const renderGerman = (ui: React.ReactNode) =>
  renderInAppRouter(
    <DashboardI18nProvider initialUserLocale="de">{ui}</DashboardI18nProvider>
  );

describe("audience dashboard i18n (de)", () => {
  afterEach(() => {
    resetLocaleLoaderCache();
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
  });

  it("renders ContactsPage with German headings, actions, and table columns", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG.id}/lists`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG.id}/tags`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [
            {
              addressFlags: [],
              addressVerificationStatus: null,
              addressVerifiedAt: null,
              clickProfilingAllowed: null,
              createdAt: "2026-11-21T09:00:00.000Z",
              email: "ada@example.com",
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
              id: "cnt_01h455vb4pex5vsknk084sn02q",
              locale: null,
              openPixelAllowed: null,
              optedOutAt: null,
              snoozedUntil: null,
              subscriptions: [],
              suppression: null,
              tags: [],
            },
          ],
          next: null,
          previous: null,
          start: 1,
          total: 1,
        })
      )
    );

    renderGerman(
      <ContactsPage
        onSearch={vi.fn<() => void>()}
        organization={ORG}
        search={{}}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Kontakte/u })
      ).toBeDefined();
      expect(screen.getByText("Keine Listen")).toBeDefined();
    });

    expect({
      addButton: screen.getByRole("button", { name: "Kontakt hinzufügen" })
        .textContent,
      colAdded: screen.getByRole("columnheader", { name: "Hinzugefügt" })
        .textContent,
      colEmail: screen.getByRole("columnheader", { name: "E-Mail" })
        .textContent,
      colLists: screen.getByRole("columnheader", { name: "Listen" })
        .textContent,
      importLink: screen.getByRole("link", { name: "CSV importieren" })
        .textContent,
      noListsCell: screen.getByText("Keine Listen").textContent,
    }).toStrictEqual({
      addButton: "Kontakt hinzufügen",
      colAdded: "Hinzugefügt",
      colEmail: "E-Mail",
      colLists: "Listen",
      importLink: "CSV importieren",
      noListsCell: "Keine Listen",
    });
  });

  it("renders SunsetPolicyPage with German headings, metrics, and form labels", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG.id}/sunset-policy`, () =>
        HttpResponse.json({
          policy: {
            action: "unsubscribe_all_lists",
            createdAt: "2027-01-01T00:00:00.000Z",
            enabled: false,
            engagementBasis: "verified_human_clicks",
            excludedListIds: [],
            id: "sun_01h455vb4pex5vsknk084sn02q",
            inactivityDays: 180,
            lastRunAt: null,
            minEmailsDelivered: 5,
            organizationId: ORG.id,
            tagId: null,
            updatedAt: "2027-01-01T00:00:00.000Z",
            warningDaysBefore: 14,
          },
          recentRuns: [],
        })
      ),
      http.get(`*/api/organizations/${ORG.id}/lists`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG.id}/tags`, () =>
        HttpResponse.json([])
      ),
      http.post(`*/api/organizations/${ORG.id}/sunset-policy/preview`, () =>
        HttpResponse.json({
          inWinBackWindow: 4,
          matchingCount: 12,
          percentage: 12,
          requiresBlastRadiusConfirmation: false,
          sampleContacts: [],
          skippedSnoozed: 2,
          subscribedTotal: 100,
        })
      )
    );

    renderGerman(<SunsetPolicyPage organization={ORG} />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Automatische Bereinigung",
        })
      ).toBeDefined();
      expect(
        screen.getByRole("button", { name: "Vorschau aktualisieren" })
      ).toBeDefined();
    });

    expect({
      enableButton: screen.getByRole("button", {
        name: "Richtlinie aktivieren",
      }).textContent,
      inactivityLabel: screen.getByText("Inaktivitätszeitraum").textContent,
      metricMatching: screen.getByText("Inaktive Treffer").textContent,
      metricShare: screen.getByText("Anteil Angemeldete").textContent,
      recentRunsHeading: screen.getByRole("heading", { name: "Letzte Läufe" })
        .textContent,
      refreshButton: screen.getByRole("button", {
        name: "Vorschau aktualisieren",
      }).textContent,
      rulesHeading: screen.getByRole("heading", { name: "Inaktivitätsregeln" })
        .textContent,
    }).toStrictEqual({
      enableButton: "Richtlinie aktivieren",
      inactivityLabel: "Inaktivitätszeitraum",
      metricMatching: "Inaktive Treffer",
      metricShare: "Anteil Angemeldete",
      recentRunsHeading: "Letzte Läufe",
      refreshButton: "Vorschau aktualisieren",
      rulesHeading: "Inaktivitätsregeln",
    });
  });

  it("renders ListPublicTopicSection with German section title, switch, and submit button", async () => {
    renderGerman(
      <ListPublicTopicSection list={SAMPLE_LIST} organization={ORG} />
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Öffentliches Thema" })
      ).toBeDefined();
    });

    expect({
      descLabel: screen.getByLabelText("Themenbeschreibung").tagName,
      saveButton: screen.getByRole("button", { name: "Thema speichern" })
        .textContent,
      switchControl: screen
        .getByRole("switch", {
          name: "Als öffentliches Thema im Präferenzcenter anzeigen",
        })
        .getAttribute("aria-checked"),
    }).toStrictEqual({
      descLabel: "TEXTAREA",
      saveButton: "Thema speichern",
      switchControl: "false",
    });
  });
});
