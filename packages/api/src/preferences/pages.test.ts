import { assert, describe, it } from "@effect/vitest";
import { ListIdSchema } from "@repo/domain";

import { noListsPage, preferencesPage } from "./pages.ts";

const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const SECOND_LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02r");
const THIRD_LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02s");

const ACTIONS = {
  stopAll: "/preferences/all?token=t",
  subscribe: "/preferences/subscribe?token=t",
  unsubscribe: "/preferences/unsubscribe?token=t",
};

const WITHOUT_BREAKS = /<wbr\/>/gu;

describe("preferences page", () => {
  it("shows names and addresses as text, never as markup", () => {
    const html = preferencesPage(
      {
        email: `"><img src=x onerror=alert(1)>@example.com`,
        lists: [
          {
            id: LIST_ID,
            name: "<script>alert(1)</script>",
            status: "subscribed",
          },
        ],
        optedOut: false,
        organizationName: `Acme </title><script>alert(2)</script>`,
      },
      ACTIONS,
      { change: "subscribed", listId: LIST_ID }
    ).replaceAll(WITHOUT_BREAKS, "");

    assert.notInclude(html, "<script>alert");
    assert.notInclude(html, "<img src=x");
    assert.include(html, "&lt;script&gt;alert(1)&lt;/script&gt;");
    assert.include(
      html,
      "Acme &lt;/title&gt;&lt;script&gt;alert(2)&lt;/script&gt;"
    );
    assert.include(
      html,
      "&quot;&gt;&lt;img src=x onerror=alert(1)&gt;@example.com"
    );
  });

  it("distinguishes pending subscriptions from unsubscribed ones unless opted out", () => {
    const activeHtml = preferencesPage(
      {
        email: "ada@example.com",
        lists: [
          { id: LIST_ID, name: "Weekly", status: "subscribed" },
          { id: SECOND_LIST_ID, name: "Digest", status: "pending" },
          { id: THIRD_LIST_ID, name: "Offers", status: "unsubscribed" },
        ],
        optedOut: false,
        organizationName: "Acme",
      },
      ACTIONS
    );

    assert.include(activeHtml, "You get these");
    assert.include(activeHtml, "Waiting for confirmation");
    assert.include(activeHtml, "You don’t get these");
    assert.include(activeHtml, 'aria-label="Subscribe to Digest"');

    const optedOutHtml = preferencesPage(
      {
        email: "ada@example.com",
        lists: [{ id: SECOND_LIST_ID, name: "Digest", status: "pending" }],
        optedOut: true,
        organizationName: "Acme",
      },
      ACTIONS,
      { change: "stopped" }
    );

    assert.notInclude(optedOutHtml, "Waiting for confirmation");
    assert.include(optedOutHtml, "You don’t get these");
    assert.include(optedOutHtml, 'role="status"');
    assert.include(optedOutHtml, "You’ve stopped all marketing email.");
    assert.include(
      optedOutHtml,
      "<title>You’ve stopped all marketing email</title>"
    );
    assert.notInclude(optedOutHtml, "Stop all marketing email</button>");

    const falseStoppedNotice = preferencesPage(
      {
        email: "ada@example.com",
        lists: [{ id: LIST_ID, name: "Weekly", status: "subscribed" }],
        optedOut: false,
        organizationName: "Acme",
      },
      ACTIONS,
      { change: "stopped" }
    );

    assert.notInclude(falseStoppedNotice, 'role="status"');
  });

  it("offers Stop all marketing email on the no-lists page and announces opt-out afterwards", () => {
    const activeHtml = noListsPage(
      {
        email: "ada@example.com",
        lists: [],
        optedOut: false,
        organizationName: "Acme",
      },
      ACTIONS
    );

    assert.include(activeHtml, "You’re not on any lists");
    assert.notInclude(activeHtml, "nothing to change here");
    assert.include(activeHtml, 'action="/preferences/all?token=t"');
    assert.include(activeHtml, "Stop all marketing email");

    const stoppedHtml = noListsPage(
      {
        email: "ada@example.com",
        lists: [],
        optedOut: true,
        organizationName: "Acme",
      },
      ACTIONS,
      { change: "stopped" }
    );

    assert.include(stoppedHtml, "You’ve stopped all marketing email");
    assert.include(
      stoppedHtml,
      "<title>You’ve stopped all marketing email</title>"
    );
    assert.include(stoppedHtml, 'role="status"');
    assert.include(stoppedHtml, "You’ve stopped all marketing email.");
    assert.notInclude(stoppedHtml, 'action="/preferences/all?token=t"');
  });

  it("renders Email tracking privacy controls in English and fr-CA with confirmation notices", () => {
    const offHtml = preferencesPage(
      {
        clickProfilingAllowed: null,
        email: "camille@example.ca",
        lists: [{ id: LIST_ID, name: "Infolettre", status: "subscribed" }],
        openPixelAllowed: null,
        optedOut: false,
        organizationName: "Studio Nord",
        recipientLocale: "fr-CA",
        trackingPrivacyProfile: "strict_default_off",
      },
      { ...ACTIONS, tracking: "/preferences/tracking?token=t" },
      { change: "tracking_off" }
    );

    assert.include(offHtml, "Confidentialité du suivi des courriels");
    assert.include(offHtml, "Désactivé (protégé)");
    assert.include(offHtml, "Autoriser la mesure des ouvertures et des clics");
    assert.include(offHtml, 'class="mq-notice"');

    const onHtml = preferencesPage(
      {
        clickProfilingAllowed: true,
        email: "ada@example.com",
        lists: [{ id: LIST_ID, name: "Weekly", status: "subscribed" }],
        openPixelAllowed: true,
        optedOut: false,
        organizationName: "Acme",
        trackingPrivacyProfile: "strict_default_off",
      },
      { ...ACTIONS, tracking: "/preferences/tracking?token=t" },
      { change: "tracking_on" }
    );

    assert.include(onHtml, "Email tracking privacy");
    assert.include(onHtml, "Turn off open and click measurement");
    assert.include(
      onHtml,
      "Open and click measurement is now on for your emails."
    );

    const staleOnNotice = preferencesPage(
      {
        clickProfilingAllowed: false,
        email: "ada@example.com",
        lists: [{ id: LIST_ID, name: "Weekly", status: "subscribed" }],
        openPixelAllowed: false,
        optedOut: false,
        organizationName: "Acme",
        trackingPrivacyProfile: "strict_default_off",
      },
      { ...ACTIONS, tracking: "/preferences/tracking?token=t" },
      { change: "tracking_on" }
    );

    assert.notInclude(staleOnNotice, 'role="status"');

    const staleOffNotice = preferencesPage(
      {
        clickProfilingAllowed: true,
        email: "ada@example.com",
        lists: [{ id: LIST_ID, name: "Weekly", status: "subscribed" }],
        openPixelAllowed: true,
        optedOut: false,
        organizationName: "Acme",
        trackingPrivacyProfile: "strict_default_off",
      },
      { ...ACTIONS, tracking: "/preferences/tracking?token=t" },
      { change: "tracking_off" }
    );

    assert.notInclude(staleOffNotice, 'role="status"');
  });

  it("stamps lang='en' dir='ltr' on English fallback tracking privacy controls and notices for RTL locales", () => {
    for (const locale of ["ar", "he", "fa", "ur"] as const) {
      const html = preferencesPage(
        {
          clickProfilingAllowed: true,
          email: "reader@example.org",
          lists: [{ id: LIST_ID, name: "Updates", status: "subscribed" }],
          openPixelAllowed: true,
          optedOut: false,
          organizationName: "Acme",
          recipientLocale: locale,
          trackingPrivacyProfile: "strict_default_off",
        },
        { ...ACTIONS, tracking: "/preferences/tracking?token=t" },
        { change: "tracking_on" }
      );

      assert.include(html, `<html lang="${locale}" dir="rtl"`);
      assert.include(
        html,
        '<section aria-labelledby="mq-tracking-privacy-heading" class="mq-tracking-privacy" dir="ltr" lang="en">'
      );
      assert.include(
        html,
        '<div class="mq-notice" dir="ltr" lang="en" role="status">'
      );
    }

    const frHtml = preferencesPage(
      {
        clickProfilingAllowed: true,
        email: "camille@example.fr",
        lists: [{ id: LIST_ID, name: "Infolettre", status: "subscribed" }],
        openPixelAllowed: true,
        optedOut: false,
        organizationName: "Studio Nord",
        recipientLocale: "fr",
        trackingPrivacyProfile: "strict_default_off",
      },
      { ...ACTIONS, tracking: "/preferences/tracking?token=t" },
      { change: "tracking_on" }
    );

    assert.include(
      frHtml,
      '<section aria-labelledby="mq-tracking-privacy-heading" class="mq-tracking-privacy">'
    );
    assert.include(frHtml, '<div class="mq-notice" role="status">');
  });
});
