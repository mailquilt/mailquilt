import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { Contact, ContactEngagement } from "../contacts/contact.ts";
import {
  EMAIL_FREQUENCIES,
  EmailFrequencySchema,
} from "../contacts/email-frequency.ts";
import {
  AccountUiLocalePreference,
  DASHBOARD_UI_LOCALE_CATALOG,
  DASHBOARD_UI_LOCALE_INFO,
  DASHBOARD_UI_LOCALES,
  DashboardUiLocaleSchema,
  dashboardTextDirectionOf,
  DEFAULT_DASHBOARD_UI_LOCALE,
  normalizeDashboardUiLocale,
  resolveBrowserDashboardLocale,
  UpdateAccountUiLocaleInput,
} from "./dashboard-locales.ts";

describe("dashboard UI locales and Contact v0.14 defaults", () => {
  it("accepts all 6 shipped dashboard UI locales and rejects unsupported values", () => {
    const isDashboardLocale = Schema.is(DashboardUiLocaleSchema);

    expect(DASHBOARD_UI_LOCALES).toStrictEqual([
      "en",
      "de",
      "fr",
      "es",
      "it",
      "pt",
    ]);

    for (const locale of DASHBOARD_UI_LOCALES) {
      expect(isDashboardLocale(locale)).toBeTruthy();
    }

    expect(isDashboardLocale("en-US")).toBeFalsy();
    expect(isDashboardLocale("ja")).toBeFalsy();
    expect(isDashboardLocale("")).toBeFalsy();
  });

  it("normalizes BCP-47 tags, resolves browser language lists, and reports text direction including RTL", () => {
    const decodeInput = Schema.decodeUnknownSync(UpdateAccountUiLocaleInput);
    const pref = new AccountUiLocalePreference({ uiLocale: "fr" });

    expect({
      catalogLength: DASHBOARD_UI_LOCALE_CATALOG.length,
      defaultLocale: DEFAULT_DASHBOARD_UI_LOCALE,
      nativeNames: [
        DASHBOARD_UI_LOCALE_INFO.de.nativeName,
        DASHBOARD_UI_LOCALE_INFO.fr.nativeName,
        DASHBOARD_UI_LOCALE_INFO.pt.nativeName,
      ],
      normalized: [
        normalizeDashboardUiLocale("de-AT"),
        normalizeDashboardUiLocale("pt_BR"),
        normalizeDashboardUiLocale("FR-ca"),
        normalizeDashboardUiLocale("ja"),
        normalizeDashboardUiLocale(""),
        normalizeDashboardUiLocale(null),
      ],
      resolvedBrowser: [
        resolveBrowserDashboardLocale(["de-AT", "en-US"]),
        resolveBrowserDashboardLocale(["ja-JP", "pt-BR"]),
        resolveBrowserDashboardLocale(["ja-JP", "ko-KR"]),
        resolveBrowserDashboardLocale([]),
        resolveBrowserDashboardLocale(null),
      ],
    }).toStrictEqual({
      catalogLength: 6,
      defaultLocale: "en",
      nativeNames: ["Deutsch", "Français", "Português"],
      normalized: ["de", "pt", "fr", null, null, null],
      resolvedBrowser: ["de", "pt", "en", "en", "en"],
    });

    expect({
      decodedLocale: decodeInput({ uiLocale: "de" }),
      decodedNull: decodeInput({ uiLocale: null }),
      ltrShipped: DASHBOARD_UI_LOCALES.map((locale) =>
        dashboardTextDirectionOf(locale)
      ),
      prefLocale: pref.uiLocale,
      rtlDirections: [
        dashboardTextDirectionOf("ar"),
        dashboardTextDirectionOf("ar-SA"),
        dashboardTextDirectionOf("he"),
        dashboardTextDirectionOf("he-IL"),
        dashboardTextDirectionOf("fa"),
        dashboardTextDirectionOf("ur"),
        dashboardTextDirectionOf(null),
      ],
    }).toStrictEqual({
      decodedLocale: { uiLocale: "de" },
      decodedNull: { uiLocale: null },
      ltrShipped: ["ltr", "ltr", "ltr", "ltr", "ltr", "ltr"],
      prefLocale: "fr",
      rtlDirections: ["rtl", "rtl", "rtl", "rtl", "rtl", "rtl", "ltr"],
    });
  });

  it("validates EmailFrequencySchema and requires explicit Contact and ContactEngagement fields", () => {
    const isEmailFrequency = Schema.is(EmailFrequencySchema);

    expect(EMAIL_FREQUENCIES).toStrictEqual(["all", "weekly", "monthly"]);

    for (const frequency of EMAIL_FREQUENCIES) {
      expect(isEmailFrequency(frequency)).toBeTruthy();
    }

    expect(isEmailFrequency("daily")).toBeFalsy();

    const decodeEngagement = Schema.decodeUnknownSync(
      Schema.toCodecJson(ContactEngagement)
    );

    expect(() =>
      decodeEngagement({
        bounced: 0,
        clicked: 2,
        complained: 0,
        lastClickedAt: "2026-06-01T00:00:00.000Z",
        lastOpenedAt: null,
        lastSentAt: null,
        opened: 3,
        sent: 5,
        unsubscribed: 0,
      })
    ).toThrow(/Missing key/u);

    const decodedEngagement = decodeEngagement({
      bounced: 0,
      clicked: 2,
      complained: 0,
      humanClicked: 1,
      humanOpened: 2,
      lastClickedAt: "2026-06-01T00:00:00.000Z",
      lastHumanClickedAt: "2026-06-01T00:00:00.000Z",
      lastHumanOpenedAt: null,
      lastOpenedAt: null,
      lastSentAt: null,
      opened: 3,
      sent: 5,
      unsubscribed: 0,
    });

    const decodeContact = Schema.decodeUnknownSync(Schema.toCodecJson(Contact));

    expect(() =>
      decodeContact({
        addressFlags: [],
        addressVerificationStatus: null,
        addressVerifiedAt: null,
        clickProfilingAllowed: null,
        createdAt: "2026-06-01T00:00:00.000Z",
        email: "ada@example.com",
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
        subscriptions: [],
        suppression: null,
        tags: [],
      })
    ).toThrow(/Missing key/u);

    const decodedContact = decodeContact({
      addressFlags: [],
      addressVerificationStatus: null,
      addressVerifiedAt: null,
      clickProfilingAllowed: null,
      createdAt: "2026-06-01T00:00:00.000Z",
      email: "ada@example.com",
      emailFrequency: "weekly",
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
    });

    expect({
      emailFrequency: decodedContact.emailFrequency,
      humanClicked: decodedEngagement.humanClicked,
      humanOpened: decodedEngagement.humanOpened,
      lastHumanOpenedAt: decodedEngagement.lastHumanOpenedAt,
      snoozedUntil: decodedContact.snoozedUntil,
    }).toStrictEqual({
      emailFrequency: "weekly",
      humanClicked: 1,
      humanOpened: 2,
      lastHumanOpenedAt: null,
      snoozedUntil: null,
    });
  });
});
