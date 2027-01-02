import { Organization } from "@repo/domain";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BillingTwoFactorRequiredState } from "../billing/billing-two-factor-required.tsx";
import { DomainsPage } from "../domains/domains-page.tsx";
import { PublicPagesDomainCloudflareDialog } from "../domains/public-pages-domain-cloudflare-dialog.tsx";
import { PublicPagesDomainPage } from "../domains/public-pages-domain-page.tsx";
import { DashboardI18nProvider } from "../i18n/i18n-context.tsx";
import { resetLocaleLoaderCache } from "../i18n/loader.ts";
import {
  instanceStatusHandler,
  makeInstanceStatus,
} from "../layout/app.fixture.ts";
import { ProvidersPage } from "../providers/providers-page.tsx";
import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import { useOrganizations } from "./organizations.tsx";
import { PostalAddressDialog } from "./postal-address-dialog.tsx";
import {
  BOLT,
  renderInAppRouter,
  renderWithOrganizations,
} from "./test-organizations.tsx";

const DECODED_BOLT = Schema.decodeSync(Organization)(BOLT);

const INSTANCE_STATUS = makeInstanceStatus({
  hosted: true,
  signUp: "open",
  trackingCnameTarget: "pages.mailquilt.test",
});

const OrgSettingsProbe = () => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <OrganizationSettingsPage organization={active} />
  );
};

const PublicPagesProbe = () => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <PublicPagesDomainPage organization={active} />
  );
};

const DomainsProbe = () => {
  const { active } = useOrganizations();

  return active === null ? null : <DomainsPage organization={active} />;
};

const ProvidersProbe = () => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <ProvidersPage organization={active} testEmailTo="ada@example.com" />
  );
};

describe("settings namespace German (de) translations", () => {
  afterEach(() => {
    cleanup();
    resetLocaleLoaderCache();
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
  });

  it("renders OrganizationSettingsPage tabs, PreferenceCenterSection, and PublicArchiveSection in German", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <OrgSettingsProbe />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Einstellungen/u })
      ).toBeDefined();
    });

    expect({
      archiveTitle: screen.queryByText("Öffentliches Webarchiv") !== null,
      brandKitTab: screen.queryByRole("tab", { name: "Brand-Kit" }) !== null,
      generalTab: screen.queryByRole("tab", { name: "Allgemein" }) !== null,
      membersTab: screen.queryByRole("tab", { name: "Mitglieder" }) !== null,
      prefCenterTitle: screen.queryByText("Präferenzcenter") !== null,
      securityTab: screen.queryByRole("tab", { name: "Sicherheit" }) !== null,
      snoozeHeading: screen.queryByText("Pause-Voreinstellungen") !== null,
    }).toStrictEqual({
      archiveTitle: true,
      brandKitTab: true,
      generalTab: true,
      membersTab: true,
      prefCenterTitle: true,
      securityTab: true,
      snoozeHeading: true,
    });
  });

  it("renders PublicPagesDomainPage headings, status, and actions in German", async () => {
    server.use(
      instanceStatusHandler(INSTANCE_STATUS),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <PublicPagesProbe />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Domain für öffentliche Seiten",
        })
      ).toBeDefined();
    });

    expect({
      helperNoTracking:
        screen.queryByText(
          "Verwende eine dedizierte Subdomain wie pages.deinedomain.de. Verwende nicht deine Hauptdomain oder einen Hostnamen, der bereits eine Website ausliefert."
        ) !== null,
      notConfigured: screen.queryByText("Nicht eingerichtet") !== null,
      saveButton:
        screen.queryByRole("button", { name: "Domain speichern" }) !== null,
      step1Title: screen.queryByText("Subdomain wählen") !== null,
      step2Title:
        screen.queryByText("CNAME-Eintrag setzen und DNS prüfen") !== null,
    }).toStrictEqual({
      helperNoTracking: true,
      notConfigured: true,
      saveButton: true,
      step1Title: true,
      step2Title: true,
    });
  });

  it("renders PublicPagesDomainPage distinct-tracking helper and DNS instructions in German", async () => {
    const boltWithTracking = {
      ...BOLT,
      trackingDomain: "links.bolt.test",
    };

    server.use(
      instanceStatusHandler(INSTANCE_STATUS),
      http.get("*/api/organizations", () =>
        HttpResponse.json([boltWithTracking])
      )
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <PublicPagesProbe />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByText(
          "Verwende eine eigene Subdomain, die sich von deiner Tracking-Domain (links.bolt.test) unterscheidet."
        )
      ).toBeDefined();
    });

    cleanup();

    const boltWithPendingPublicPages = {
      ...BOLT,
      publicPagesDomain: "pages.bolt.test",
      publicPagesDomainLastCheck: {
        checkedAt: "2026-01-01T00:00:00.000Z",
        cnameTarget: "pages.mailquilt.test",
        dnsHost: "unknown" as const,
        dnsZoneApex: null,
        foundTargets: [],
        problem: "missing" as const,
        status: "unverified" as const,
      },
      publicPagesDomainVerifiedAt: null,
    };

    server.use(
      instanceStatusHandler(INSTANCE_STATUS),
      http.get("*/api/organizations", () =>
        HttpResponse.json([boltWithPendingPublicPages])
      )
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <PublicPagesProbe />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByText("Warte auf CNAME-Eintrag. Noch nicht gefunden.")
      ).toBeDefined();
    });

    expect({
      addCnameHelp:
        screen.queryByText(
          "Füge diesen CNAME-Eintrag bei deinem DNS-Anbieter hinzu. Bis zur Verifizierung nutzen Empfänger-Links weiterhin die Standard-URL von Mailquilt."
        ) !== null,
      dnsOnlyValue: screen.queryByText("Nur DNS") !== null,
    }).toStrictEqual({
      addCnameHelp: true,
      dnsOnlyValue: true,
    });
  });

  it("renders Cloudflare DNS dialog, postal address dialog, and billing 2FA gate in German", async () => {
    const focusRef = createRef<HTMLElement>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT]))
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <PublicPagesDomainCloudflareDialog
          finalFocus={focusRef}
          onOpenChange={vi.fn<(open: boolean) => void>()}
          open
          organization={DECODED_BOLT}
          publicPagesDomain="pages.bolt.test"
        />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          name: "CNAME zu Cloudflare hinzufügen",
        })
      ).toBeDefined();
    });

    expect({
      previewButton:
        screen.queryByRole("button", { name: "Änderungen prüfen" }) !== null,
      tokenHelp:
        screen.queryByText(
          "Wählt Zone Read und DNS Edit vor. Du kannst das Token danach direkt in Cloudflare widerrufen."
        ) !== null,
      tokenLink:
        screen.queryByRole("link", {
          name: /Einmal-Token in Cloudflare erstellen/u,
        }) !== null,
    }).toStrictEqual({
      previewButton: true,
      tokenHelp: true,
      tokenLink: true,
    });

    cleanup();

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <PostalAddressDialog
          finalFocus={focusRef}
          onOpenChange={vi.fn<(open: boolean) => void>()}
          open
          organization={DECODED_BOLT}
        />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Postanschrift hinzufügen" })
      ).toBeDefined();
    });

    expect({
      previewCaption: screen.queryByText("So endet jede Kampagne") !== null,
      saveButton:
        screen.queryByRole("button", { name: "Postanschrift speichern" }) !==
        null,
    }).toStrictEqual({
      previewCaption: true,
      saveButton: true,
    });

    cleanup();

    renderInAppRouter(
      <DashboardI18nProvider initialUserLocale="de">
        <BillingTwoFactorRequiredState
          error={new Error("2FA required for billing")}
        />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByText("Zwei-Faktor-Authentifizierung erforderlich")
      ).toBeDefined();
    });

    expect(
      screen.getByRole("link", {
        name: "Zwei-Faktor-Authentifizierung einrichten",
      })
    ).toBeDefined();
  });

  it("renders DomainsPage and ProvidersPage empty states and primary actions in German", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/sending-domains`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${BOLT.id}/provider-connections`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <DomainsProbe />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Noch keine Domains")).toBeDefined();
    });

    expect(
      screen.getByRole("link", { name: "Domain hinzufügen" })
    ).toBeDefined();

    cleanup();

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <ProvidersProbe />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Anbieter" })
      ).toBeDefined();
    });

    expect({
      connectLink:
        screen.queryByRole("link", { name: "Anbieter verbinden" }) !== null,
      emptyTitle: screen.queryByText("Noch kein Anbieter verbunden") !== null,
    }).toStrictEqual({
      connectLink: true,
      emptyTitle: true,
    });
  });
});
