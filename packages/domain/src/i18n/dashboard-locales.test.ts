import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { Contact, ContactEngagement } from "../contacts/contact.ts";
import {
  EMAIL_FREQUENCIES,
  EmailFrequencySchema,
} from "../contacts/email-frequency.ts";
import {
  DASHBOARD_UI_LOCALES,
  DashboardUiLocaleSchema,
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

  it("validates EmailFrequencySchema and applies backward-compatible Contact defaults", () => {
    const isEmailFrequency = Schema.is(EmailFrequencySchema);

    expect(EMAIL_FREQUENCIES).toStrictEqual(["all", "weekly", "monthly"]);

    for (const frequency of EMAIL_FREQUENCIES) {
      expect(isEmailFrequency(frequency)).toBeTruthy();
    }

    expect(isEmailFrequency("daily")).toBeFalsy();

    const decodeEngagement = Schema.decodeUnknownSync(
      Schema.toCodecJson(ContactEngagement)
    );

    const decodedEngagement = decodeEngagement({
      bounced: 0,
      clicked: 2,
      complained: 0,
      lastClickedAt: "2026-06-01T00:00:00.000Z",
      lastOpenedAt: null,
      lastSentAt: null,
      opened: 3,
      sent: 5,
      unsubscribed: 0,
    });

    expect({
      humanClicked: decodedEngagement.humanClicked,
      humanOpened: decodedEngagement.humanOpened,
      lastHumanClickedAt: decodedEngagement.lastHumanClickedAt,
      lastHumanOpenedAt: decodedEngagement.lastHumanOpenedAt,
    }).toStrictEqual({
      humanClicked: 0,
      humanOpened: 0,
      lastHumanClickedAt: null,
      lastHumanOpenedAt: null,
    });

    const decodeContact = Schema.decodeUnknownSync(Schema.toCodecJson(Contact));

    const decodedContact = decodeContact({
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
        lastClickedAt: null,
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
    });

    expect({
      emailFrequency: decodedContact.emailFrequency,
      snoozedUntil: decodedContact.snoozedUntil,
    }).toStrictEqual({
      emailFrequency: "all",
      snoozedUntil: null,
    });
  });
});
