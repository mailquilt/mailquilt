import {
  dashboardTextDirectionOf,
  resolveBrowserDashboardLocale,
} from "@repo/domain";
import type { DashboardUiLocale } from "@repo/domain";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DateTime } from "effect";
import { useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  formatLocaleDate,
  formatLocaleDateTime,
  formatLocaleNumber,
  formatLocalePercent,
} from "./formatters.ts";
import { DashboardI18nProvider, useI18n, useT } from "./i18n-context.tsx";
import { resetLocaleLoaderCache } from "./loader.ts";
import { readCachedUiLocale, writeCachedUiLocale } from "./storage.ts";

const Probe = () => {
  const {
    browserLocale,
    dir,
    formatNumber,
    locale,
    setUserLocale,
    userLocale,
  } = useI18n();

  const tShell = useT("shell");
  const tCommon = useT("common");

  return (
    <div>
      <span data-testid="locale">{locale}</span>
      <span data-testid="dir">{dir}</span>
      <span data-testid="browser">{browserLocale}</span>
      <span data-testid="user">{userLocale ?? "browser"}</span>
      <span data-testid="nav-campaigns">{tShell("navCampaigns")}</span>
      <span data-testid="interpolated">
        {tShell("footerAlertMany", { count: 4 })}
      </span>
      <span data-testid="cancel">{tCommon("cancel")}</span>
      <span data-testid="formatted-number">{formatNumber(12_345.5)}</span>
      <button
        onClick={() => {
          void setUserLocale("fr");
        }}
        type="button"
      >
        Switch to French
      </button>
      <button
        onClick={() => {
          void setUserLocale("de");
          void setUserLocale("en");
        }}
        type="button"
      >
        Rapid switch to English
      </button>
      <button
        onClick={() => {
          void setUserLocale(null);
        }}
        type="button"
      >
        Use browser default
      </button>
    </div>
  );
};

const SyncEffect = ({
  uiLocale,
}: {
  readonly uiLocale: DashboardUiLocale | null;
}) => {
  const { syncAccountLocale } = useI18n();

  useEffect(() => {
    syncAccountLocale(uiLocale);
  }, [syncAccountLocale, uiLocale]);

  return null;
};

const SyncHarness = ({
  uiLocale,
}: {
  readonly uiLocale: DashboardUiLocale | null;
}) => (
  <DashboardI18nProvider browserLanguages={["en-US"]}>
    <SyncEffect uiLocale={uiLocale} />
    <Probe />
  </DashboardI18nProvider>
);

describe("dashboard i18n runtime", () => {
  afterEach(() => {
    resetLocaleLoaderCache();
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
  });

  it("resolves browser language tags and reports RTL direction for future RTL locales", () => {
    expect({
      browserResolution: [
        resolveBrowserDashboardLocale(["de-AT", "en-US"]),
        resolveBrowserDashboardLocale(["pt-BR"]),
        resolveBrowserDashboardLocale(["ja", "ko"]),
        resolveBrowserDashboardLocale(["ja", "fr-CA"]),
      ],
      directions: [
        dashboardTextDirectionOf("en"),
        dashboardTextDirectionOf("de"),
        dashboardTextDirectionOf("ar"),
        dashboardTextDirectionOf("ar-EG"),
        dashboardTextDirectionOf("he"),
        dashboardTextDirectionOf("he-IL"),
      ],
    }).toStrictEqual({
      browserResolution: ["de", "pt", "en", "fr"],
      directions: ["ltr", "ltr", "rtl", "rtl", "rtl", "rtl"],
    });
  });

  it("formats dates, date-times, numbers, and percents using the active UI locale", () => {
    const instant = DateTime.makeUnsafe("2026-11-22T14:30:00.000Z");

    expect({
      dateFr: formatLocaleDate(instant, "fr"),
      dateTimeEs: formatLocaleDateTime(instant, "es"),
      invalidDate: formatLocaleDate("not-a-date", "en"),
      invalidDateTime: formatLocaleDateTime("not-a-date", "en"),
      numDe: formatLocaleNumber(12_345.5, "de"),
      numEn: formatLocaleNumber(12_345.5, "en"),
      pctDe: formatLocalePercent(0.245, "de"),
      pctEn: formatLocalePercent(0.245, "en"),
    }).toStrictEqual({
      dateFr: new Intl.DateTimeFormat("fr", { dateStyle: "medium" }).format(
        DateTime.toDate(instant)
      ),
      dateTimeEs: new Intl.DateTimeFormat("es", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(DateTime.toDate(instant)),
      invalidDate: "",
      invalidDateTime: "",
      numDe: new Intl.NumberFormat("de").format(12_345.5),
      numEn: new Intl.NumberFormat("en").format(12_345.5),
      pctDe: new Intl.NumberFormat("de", {
        maximumFractionDigits: 1,
        style: "percent",
      }).format(0.245),
      pctEn: new Intl.NumberFormat("en", {
        maximumFractionDigits: 1,
        style: "percent",
      }).format(0.245),
    });
  });

  it("falls back to browser locale when user.uiLocale is null, lets explicit user locale override it, and syncs document lang/dir", async () => {
    render(
      <DashboardI18nProvider
        browserLanguages={["de-AT", "en-US"]}
        initialUserLocale={null}
      >
        <Probe />
      </DashboardI18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("nav-campaigns").textContent).toBe("Kampagnen");
    });

    expect({
      browser: screen.getByTestId("browser").textContent,
      cancel: screen.getByTestId("cancel").textContent,
      dir: screen.getByTestId("dir").textContent,
      docDir: document.documentElement.dir,
      docLang: document.documentElement.lang,
      interpolated: screen.getByTestId("interpolated").textContent,
      locale: screen.getByTestId("locale").textContent,
    }).toStrictEqual({
      browser: "de",
      cancel: "Abbrechen",
      dir: "ltr",
      docDir: "ltr",
      docLang: "de",
      interpolated: "4 Hinweise",
      locale: "de",
    });

    fireEvent.click(screen.getByRole("button", { name: "Switch to French" }));

    await waitFor(() => {
      expect(screen.getByTestId("locale").textContent).toBe("fr");
    });

    expect({
      cached: readCachedUiLocale(),
      cancel: screen.getByTestId("cancel").textContent,
      docDir: document.documentElement.dir,
      docLang: document.documentElement.lang,
      interpolated: screen.getByTestId("interpolated").textContent,
      nav: screen.getByTestId("nav-campaigns").textContent,
      user: screen.getByTestId("user").textContent,
    }).toStrictEqual({
      cached: "fr",
      cancel: "Annuler",
      docDir: "ltr",
      docLang: "fr",
      interpolated: "4 alertes",
      nav: "Campagnes",
      user: "fr",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Use browser default" })
    );

    await waitFor(() => {
      expect({
        cached: readCachedUiLocale(),
        locale: screen.getByTestId("locale").textContent,
        user: screen.getByTestId("user").textContent,
      }).toStrictEqual({
        cached: null,
        locale: "de",
        user: "browser",
      });
    });
  });

  it("syncs authenticated user.uiLocale over cached storage via AccountLocaleSync", async () => {
    writeCachedUiLocale("it");

    const { rerender } = render(<SyncHarness uiLocale="es" />);

    await waitFor(() => {
      expect({
        cached: readCachedUiLocale(),
        locale: screen.getByTestId("locale").textContent,
        nav: screen.getByTestId("nav-campaigns").textContent,
      }).toStrictEqual({
        cached: "es",
        locale: "es",
        nav: "Campañas",
      });
    });

    rerender(<SyncHarness uiLocale={null} />);

    await waitFor(() => {
      expect({
        cached: readCachedUiLocale(),
        docLang: document.documentElement.lang,
        locale: screen.getByTestId("locale").textContent,
        nav: screen.getByTestId("nav-campaigns").textContent,
      }).toStrictEqual({
        cached: null,
        docLang: "en",
        locale: "en",
        nav: "Campaigns",
      });
    });
  });

  it("ignores stale async setUserLocale completions when a newer switch wins", async () => {
    render(
      <DashboardI18nProvider
        browserLanguages={["en-US"]}
        initialUserLocale={null}
      >
        <Probe />
      </DashboardI18nProvider>
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Rapid switch to English" })
    );

    await waitFor(() => {
      expect({
        cached: readCachedUiLocale(),
        docLang: document.documentElement.lang,
        locale: screen.getByTestId("locale").textContent,
        nav: screen.getByTestId("nav-campaigns").textContent,
        user: screen.getByTestId("user").textContent,
      }).toStrictEqual({
        cached: "en",
        docLang: "en",
        locale: "en",
        nav: "Campaigns",
        user: "en",
      });
    });
  });
});
