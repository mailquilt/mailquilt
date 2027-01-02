import { assert, describe, it } from "@effect/vitest";
import {
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  ListIdSchema,
  OrganizationIdSchema,
  RECIPIENT_LOCALES,
  textDirectionOf,
} from "@repo/domain";

import { confirmedPage, confirmSubscriptionPage } from "../confirm/pages.ts";
import { preferencesPage } from "../preferences/pages.ts";
import { signupFormPage, submittedSignupPage } from "../signup/pages.ts";
import { confirmPage, stoppedAllPage } from "../unsubscribe/pages.ts";
import { PUBLIC_PAGES_COPY, SIGNUP_V2_COPY } from "./i18n.ts";
import type { PublicPagesCopy } from "./i18n.ts";

const RTL_LOCALES = new Set(["ar", "he", "fa", "ur"]);

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const collectStrings = (copy: PublicPagesCopy) => {
  const sections: readonly (readonly [
    string,
    Readonly<Record<string, string>>,
  ])[] = [
    ["common", copy.common],
    ["confirm", copy.confirm],
    ["preferences", copy.preferences],
    ["signup", copy.signup],
    ["unsubscribe", copy.unsubscribe],
  ];

  const entries: [string, string][] = [];

  for (const [sectionName, section] of sections) {
    for (const [fieldName, text] of Object.entries(section)) {
      entries.push([`${sectionName}.${fieldName}`, text]);
    }
  }

  return entries;
};

const placeholderTokens = (text: string) =>
  [...text.matchAll(/\{[a-zA-Z0-9_]+\}/gu)].map((match) => match[0]).toSorted();

describe("public pages 50-locale dictionary and rendering", () => {
  it("has non-empty translations with exact placeholder parity for every one of the 50 locales", () => {
    const englishEntries = collectStrings(PUBLIC_PAGES_COPY.en);

    assert.isAbove(englishEntries.length, 60);

    const englishPlaceholders = new Map(
      englishEntries.map(([path, text]) => [path, placeholderTokens(text)])
    );

    for (const locale of RECIPIENT_LOCALES) {
      const entries = collectStrings(PUBLIC_PAGES_COPY[locale]);

      assert.strictEqual(
        entries.length,
        englishEntries.length,
        `${locale} entry count mismatch`
      );

      for (const [path, text] of entries) {
        assert.isAbove(
          text.trim().length,
          0,
          `${locale}.${path} must be non-empty`
        );
        assert.deepStrictEqual(
          placeholderTokens(text),
          englishPlaceholders.get(path),
          `${locale}.${path} placeholders must match English`
        );
      }

      const v2Entries = Object.entries(SIGNUP_V2_COPY[locale]);

      assert.strictEqual(
        v2Entries.length,
        Object.keys(SIGNUP_V2_COPY.en).length
      );

      for (const [key, text] of v2Entries) {
        assert.isAbove(
          text.trim().length,
          0,
          `${locale}.signupV2.${key} must be non-empty`
        );
      }
    }
  });

  it("renders all 4 public pages with exact lang/dir, escaped values, and legal footer links across all 50 locales", () => {
    const unsafeOrg = 'Acme <Org> & "Co"';
    const unsafeList = "Weekly <Digest>";
    const email = "reader@example.test";
    const footer = { hosted: true, showAbuseLink: true };

    for (const locale of RECIPIENT_LOCALES) {
      const expectedDir = RTL_LOCALES.has(locale) ? "rtl" : "ltr";

      assert.strictEqual(textDirectionOf(locale), expectedDir);

      const unsubHtml = confirmPage(
        {
          email,
          listNames: [unsafeList],
          optOutOnUnsubscribe: false,
          optedOut: false,
          organizationName: unsafeOrg,
          preferencesPath: "/preferences?token=tok",
          recipientLocale: locale,
          subscribed: true,
        },
        "/unsubscribe?token=tok",
        "/unsubscribe/all?token=tok",
        footer
      );

      const stoppedHtml = stoppedAllPage(
        {
          email,
          listNames: [unsafeList],
          optOutOnUnsubscribe: false,
          optedOut: true,
          organizationName: unsafeOrg,
          preferencesPath: "/preferences?token=tok",
          recipientLocale: locale,
          subscribed: false,
        },
        footer
      );

      const prefsHtml = preferencesPage(
        {
          email,
          lists: [{ id: LIST_ID, name: unsafeList, status: "subscribed" }],
          optedOut: false,
          organizationName: unsafeOrg,
          recipientLocale: locale,
        },
        {
          stopAll: "/preferences/all?token=tok",
          subscribe: "/preferences/subscribe?token=tok",
          unsubscribe: "/preferences/unsubscribe?token=tok",
        },
        { change: "subscribed", listId: LIST_ID },
        footer
      );

      const confirmHtml = confirmSubscriptionPage(
        {
          email,
          listName: unsafeList,
          optedOut: true,
          organizationName: unsafeOrg,
          recipientLocale: locale,
          status: "pending",
        },
        "/confirm?token=tok",
        footer
      );

      const confirmedHtml = confirmedPage(
        {
          email,
          listName: unsafeList,
          optedOut: false,
          organizationName: unsafeOrg,
          preferencesPath: "/preferences?token=tok",
          recipientLocale: locale,
          status: "subscribed",
        },
        footer
      );

      const form = {
        addressCheckSettings: DEFAULT_ADDRESS_CHECK_SETTINGS,
        buttonLabel: "Subscribe",
        description: null,
        doubleOptIn: true,
        heading: null,
        listId: LIST_ID,
        listName: unsafeList,
        organizationId: ORG_ID,
        organizationName: unsafeOrg,
        recipientLocale: locale,
        slug: "weekly",
        successMessage: null,
      };

      const signupHtml = signupFormPage({
        action: "/subscribe/weekly",
        challenge: { fieldName: "website", kind: "honeypot" },
        email: "alice@gmial.com",
        footer,
        form,
        typoSuggestion: {
          original: "alice@gmial.com",
          suggested: "alice@gmail.com",
          suggestedDomain: "gmail.com",
        },
      });

      const submittedHtml = submittedSignupPage(form, footer);

      for (const html of [
        unsubHtml,
        stoppedHtml,
        prefsHtml,
        confirmHtml,
        confirmedHtml,
        signupHtml,
        submittedHtml,
      ]) {
        assert.include(
          html,
          `<html lang="${locale}" dir="${expectedDir}" data-theme="mailquilt">`
        );
        assert.include(html, "Acme &lt;Org&gt; &amp; &quot;Co&quot;");
        assert.notInclude(html, "<Org>");
        assert.notInclude(html, "<Digest>");
        assert.include(html, 'href="/abuse"');
        assert.include(html, 'href="/legal/privacy"');
        assert.notInclude(html, 'href="/legal/terms"');
        assert.notInclude(html, 'href="/legal/acceptable-use"');
        assert.notInclude(html, 'href="/legal/dpa"');
        assert.notInclude(html, 'href="/legal/subprocessors"');
      }

      assert.include(unsubHtml, 'dir="ltr"');
      assert.include(unsubHtml, "reader");
      assert.include(signupHtml, "alice@gmail.com");
      assert.include(signupHtml, "gmail.com");
    }
  });
});
