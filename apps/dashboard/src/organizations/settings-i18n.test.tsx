import { cleanup, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { DomainsPage } from "../domains/domains-page.tsx";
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
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";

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
      notConfigured: screen.queryByText("Nicht eingerichtet") !== null,
      saveButton:
        screen.queryByRole("button", { name: "Domain speichern" }) !== null,
      step1Title: screen.queryByText("Subdomain wählen") !== null,
      step2Title:
        screen.queryByText("CNAME-Eintrag setzen und DNS prüfen") !== null,
    }).toStrictEqual({
      notConfigured: true,
      saveButton: true,
      step1Title: true,
      step2Title: true,
    });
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
