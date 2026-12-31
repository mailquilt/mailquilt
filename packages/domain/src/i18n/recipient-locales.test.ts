import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import { CampaignDraft } from "../campaigns/campaign-content.ts";
import {
  normalizeLegalFooter,
  withDocumentLocaleHtml,
  withFooterHtml,
  withFooterText,
} from "../campaigns/campaign-footer.ts";
import {
  confirmationEmailHtml,
  confirmationEmailText,
  DEFAULT_CONFIRMATION_BODY,
  DEFAULT_CONFIRMATION_BUTTON_LABEL,
  DEFAULT_CONFIRMATION_SUBJECT,
  resolveConfirmationEmailCopy,
} from "../lists/confirmation-email.ts";
import { SegmentDefinitionSchema } from "../segments/segment.ts";
import { RECIPIENT_CONFIRMATION_EMAIL_COPY } from "./confirmation-email-copy.ts";
import { RECIPIENT_EMAIL_FOOTER_COPY } from "./email-footer-copy.ts";
import {
  hasValidLocaleVariantKeys,
  MAX_LOCALE_VARIANTS,
} from "./locale-variants.ts";
import {
  GERMAN_IMPRESSUM_TEMPLATE,
  isRtlLocale,
  LegalFooter,
  MAX_LEGAL_FOOTER_LENGTH,
  normalizeRecipientLocale,
  RECIPIENT_LOCALE_CATALOG,
  RECIPIENT_LOCALE_INFO,
  RECIPIENT_LOCALES,
  resolveRecipientLocale,
  resolveRecipientLocaleVariant,
  textDirectionOf,
} from "./recipient-locales.ts";

const RTL_LOCALES = new Set(["ar", "he", "fa", "ur"]);

const UNSUBSCRIBE_URL = "https://mail.example/unsubscribe?token=1.a.b";
const PREFERENCES_URL = "https://mail.example/preferences?token=1.c.d";
const CONFIRM_URL = "https://mail.example/confirm?token=1.e.f";

const decodeLegalFooter = Schema.decodeUnknownOption(LegalFooter);

describe("recipient locales catalog and email copy", () => {
  it("defines exactly 50 unique locales with exact RTL direction for ar, he, fa, ur", () => {
    assert.strictEqual(RECIPIENT_LOCALES.length, 50);
    assert.strictEqual(new Set(RECIPIENT_LOCALES).size, 50);
    assert.strictEqual(RECIPIENT_LOCALE_CATALOG.length, 50);

    for (const locale of RECIPIENT_LOCALES) {
      const info = RECIPIENT_LOCALE_INFO[locale];

      assert.isDefined(info);
      assert.isAbove(info.englishName.trim().length, 0);
      assert.isAbove(info.nativeName.trim().length, 0);

      const expectedRtl = RTL_LOCALES.has(locale);

      assert.strictEqual(isRtlLocale(locale), expectedRtl);
      assert.strictEqual(textDirectionOf(locale), expectedRtl ? "rtl" : "ltr");
      assert.strictEqual(info.dir, expectedRtl ? "rtl" : "ltr");
    }

    assert.strictEqual(resolveRecipientLocale("de"), "de");
    assert.strictEqual(resolveRecipientLocale("zh-CN"), "zh-CN");
    assert.strictEqual(resolveRecipientLocale("unknown-XX"), "en");
    assert.strictEqual(resolveRecipientLocale(null), "en");
  });

  it("provides non-empty email footer and confirmation copy with valid placeholders for all 50 locales", () => {
    for (const locale of RECIPIENT_LOCALES) {
      const footerCopy = RECIPIENT_EMAIL_FOOTER_COPY[locale];

      assert.isAbove(footerCopy.htmlLine.trim().length, 0);
      assert.isAbove(footerCopy.unsubscribeLink.trim().length, 0);
      assert.isAbove(footerCopy.preferencesLink.trim().length, 0);
      assert.isAbove(footerCopy.textPreviewLine.trim().length, 0);
      assert.isAbove(footerCopy.textUnsubscribeLabel.trim().length, 0);
      assert.isAbove(footerCopy.textPreferencesLabel.trim().length, 0);
      assert.include(footerCopy.htmlLine, "{unsubscribe}");
      assert.include(footerCopy.htmlLine, "{preferences}");

      const html = withFooterHtml("<html><body><p>Hello</p></body></html>", {
        addressLine: "Acme <HQ>, 1 Main St",
        legalFooter: "Line 1 <tag>\nLine 2 & Co",
        locale,
        preferencesUrl: PREFERENCES_URL,
        unsubscribeUrl: UNSUBSCRIBE_URL,
      });

      assert.include(html, UNSUBSCRIBE_URL);
      assert.include(html, PREFERENCES_URL);
      assert.include(html, "Acme &lt;HQ&gt;, 1 Main St");
      assert.include(html, "Line 1 &lt;tag&gt;<br>Line 2 &amp; Co");
      assert.notInclude(html, "<tag>");
      assert.notInclude(html, "{unsubscribe}");
      assert.notInclude(html, "{preferences}");

      if (RTL_LOCALES.has(locale)) {
        assert.include(html, `<html lang="${locale}" dir="rtl">`);
        assert.include(html, `lang="${locale}" dir="rtl"`);
      }

      const confirmCopy = RECIPIENT_CONFIRMATION_EMAIL_COPY[locale];

      assert.isAbove(confirmCopy.subject.trim().length, 0);
      assert.isAbove(confirmCopy.body.trim().length, 0);
      assert.isAbove(confirmCopy.buttonLabel.trim().length, 0);
      assert.isAbove(confirmCopy.browserLinkHint.trim().length, 0);

      const confirmHtml = confirmationEmailHtml({
        addressLine: "Acme <HQ>, 1 Main St",
        body: confirmCopy.body,
        buttonLabel: confirmCopy.buttonLabel,
        confirmUrl: CONFIRM_URL,
        legalFooter: "Impressum <script>",
        listName: "News",
        locale,
        organizationName: "Acme",
      });

      const expectedDir = RTL_LOCALES.has(locale) ? "rtl" : "ltr";

      assert.include(
        confirmHtml,
        `<html lang="${locale}" dir="${expectedDir}">`
      );
      assert.include(confirmHtml, "Impressum &lt;script&gt;");
      assert.notInclude(confirmHtml, "<script>");
    }
  });

  it("localizes default DOI copy for non-English locales while preserving custom member text", () => {
    const localizedDefaults = resolveConfirmationEmailCopy(
      {
        body: DEFAULT_CONFIRMATION_BODY,
        buttonLabel: DEFAULT_CONFIRMATION_BUTTON_LABEL,
        subject: DEFAULT_CONFIRMATION_SUBJECT,
      },
      "de"
    );

    assert.deepStrictEqual(localizedDefaults, {
      body: RECIPIENT_CONFIRMATION_EMAIL_COPY.de.body,
      buttonLabel: RECIPIENT_CONFIRMATION_EMAIL_COPY.de.buttonLabel,
      subject: RECIPIENT_CONFIRMATION_EMAIL_COPY.de.subject,
    });

    const mixedCustom = resolveConfirmationEmailCopy(
      {
        body: "Custom welcome body",
        buttonLabel: DEFAULT_CONFIRMATION_BUTTON_LABEL,
        subject: "Custom subject",
      },
      "de"
    );

    assert.deepStrictEqual(mixedCustom, {
      body: "Custom welcome body",
      buttonLabel: RECIPIENT_CONFIRMATION_EMAIL_COPY.de.buttonLabel,
      subject: "Custom subject",
    });
  });

  it("validates legal footer length, trims, normalizes blank lines, and keeps § 5 DDG starter template clean", () => {
    assert.isTrue(Option.isNone(decodeLegalFooter("   ")));
    assert.isTrue(
      Option.isNone(decodeLegalFooter("a".repeat(MAX_LEGAL_FOOTER_LENGTH + 1)))
    );
    assert.isTrue(
      Option.isSome(decodeLegalFooter("a".repeat(MAX_LEGAL_FOOTER_LENGTH)))
    );
    assert.isTrue(Option.isSome(decodeLegalFooter(GERMAN_IMPRESSUM_TEMPLATE)));
    assert.include(GERMAN_IMPRESSUM_TEMPLATE, "§ 5 DDG");
    assert.notInclude(GERMAN_IMPRESSUM_TEMPLATE, "TMG");

    assert.deepStrictEqual(
      normalizeLegalFooter("\n  Line 1  \r\n\r\n\r\n  Line 2 \n  "),
      ["Line 1", "", "Line 2"]
    );
    assert.isNull(normalizeLegalFooter("   \n\t "));

    const text = withFooterText("Hello", {
      addressLine: "Acme, 1 Main St",
      legalFooter: "Angaben gemäß § 5 DDG\nMusterfirma GmbH",
      locale: "de",
      preferencesUrl: PREFERENCES_URL,
      unsubscribeUrl: UNSUBSCRIBE_URL,
    });

    assert.include(text, "Möchten Sie diese E-Mails nicht mehr erhalten?");
    assert.include(text, "Angaben gemäß § 5 DDG\nMusterfirma GmbH");

    const confirmText = confirmationEmailText({
      addressLine: "Acme, 1 Main St",
      body: "Bitte bestätigen.",
      buttonLabel: "Bestätigen",
      confirmUrl: CONFIRM_URL,
      legalFooter: "Angaben gemäß § 5 DDG\nMusterfirma GmbH",
      listName: "Newsletter",
      locale: "de",
      organizationName: "Acme",
    });

    assert.include(confirmText, "Angaben gemäß § 5 DDG\nMusterfirma GmbH");
  });

  it("replaces existing lang/dir attributes on <html> to match the target locale and preserves literal $& in URLs", () => {
    const editorHtml =
      '<!doctype html><html lang="und" dir="auto"><body><p>Hi</p></body></html>';

    const starterHtml =
      '<!doctype html><html lang="en" dir="auto"><body><p>Hi</p></body></html>';

    assert.strictEqual(
      withDocumentLocaleHtml(editorHtml, "de"),
      '<!doctype html><html lang="de" dir="ltr"><body><p>Hi</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(editorHtml, "ar"),
      '<!doctype html><html lang="ar" dir="rtl"><body><p>Hi</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(starterHtml, "de"),
      '<!doctype html><html lang="de" dir="ltr"><body><p>Hi</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(starterHtml, "ar"),
      '<!doctype html><html lang="ar" dir="rtl"><body><p>Hi</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(
        '<html dir="ltr" lang="en"><body><p>Hi</p></body></html>',
        "ar"
      ),
      '<html dir="rtl" lang="ar"><body><p>Hi</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(
        '<html lang="fr" dir="ltr"><body><p>Bonjour</p></body></html>',
        "de"
      ),
      '<html lang="de" dir="ltr"><body><p>Bonjour</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(
        '<html lang="ar" dir="rtl"><body><p>Hello</p></body></html>',
        "en"
      ),
      '<html lang="en" dir="ltr"><body><p>Hello</p></body></html>'
    );

    const dollarUrl = "https://mail.example/unsubscribe?token=a$&b";

    const footerHtml = withFooterHtml(editorHtml, {
      addressLine: "Acme",
      locale: "de",
      preferencesUrl: PREFERENCES_URL,
      unsubscribeUrl: dollarUrl,
    });

    assert.include(footerHtml, '<html lang="de" dir="ltr">');
    assert.include(
      footerHtml,
      'href="https://mail.example/unsubscribe?token=a$&amp;b"'
    );
    assert.notInclude(footerHtml, "{unsubscribe}");
  });

  it("normalizes BCP-47 locales and resolves exact, prefix, and fallback campaign variants", () => {
    assert.strictEqual(normalizeRecipientLocale("FR_ca"), "fr-CA");
    assert.strictEqual(normalizeRecipientLocale("  de  "), "de");
    assert.strictEqual(normalizeRecipientLocale("zh-tw"), "zh-TW");
    assert.strictEqual(normalizeRecipientLocale("zh-CN"), "zh-CN");
    assert.strictEqual(normalizeRecipientLocale("pt-BR"), "pt-BR");
    assert.strictEqual(normalizeRecipientLocale("pt-PT"), "pt");
    assert.strictEqual(normalizeRecipientLocale("en-US"), "en");
    assert.strictEqual(normalizeRecipientLocale("en_GB"), "en");
    assert.strictEqual(normalizeRecipientLocale("de-DE"), "de");
    assert.strictEqual(normalizeRecipientLocale("de-AT"), "de");
    assert.strictEqual(normalizeRecipientLocale("fr-FR"), "fr");
    assert.strictEqual(normalizeRecipientLocale("es-ES"), "es");
    assert.strictEqual(normalizeRecipientLocale("es-MX"), "es");
    assert.strictEqual(normalizeRecipientLocale("es-419"), "es");
    assert.strictEqual(normalizeRecipientLocale("it-IT"), "it");
    assert.strictEqual(normalizeRecipientLocale("ja-JP"), "ja");
    assert.strictEqual(normalizeRecipientLocale("zh-Hans-CN"), "zh-CN");
    assert.strictEqual(normalizeRecipientLocale("zh-Hant-TW"), "zh-TW");
    assert.strictEqual(normalizeRecipientLocale("zh-Hans"), "zh-CN");
    assert.strictEqual(normalizeRecipientLocale("zh-Hant"), "zh-TW");
    assert.strictEqual(normalizeRecipientLocale("zh-HK"), "zh-TW");
    assert.strictEqual(normalizeRecipientLocale("sr-Latn-RS"), "sr");
    assert.strictEqual(normalizeRecipientLocale("fr-Latn-CA"), "fr-CA");
    assert.isNull(normalizeRecipientLocale("xx-ZZ"));
    assert.isNull(normalizeRecipientLocale("sw-KE"));
    assert.isNull(normalizeRecipientLocale("en-INVALID"));
    assert.isNull(normalizeRecipientLocale("xx-INVALID"));
    assert.isNull(normalizeRecipientLocale("not-a-locale"));
    assert.isNull(normalizeRecipientLocale(""));

    const available = ["de", "fr", "ar"] as const;

    assert.deepStrictEqual(
      resolveRecipientLocaleVariant("de", "en", available),
      { locale: "de", matchKind: "exact" }
    );
    assert.deepStrictEqual(
      resolveRecipientLocaleVariant("FR_CA", "en", available),
      { locale: "fr", matchKind: "prefix" }
    );
    assert.deepStrictEqual(
      resolveRecipientLocaleVariant("ar-AE", "en", available),
      { locale: "ar", matchKind: "prefix" }
    );
    assert.deepStrictEqual(
      resolveRecipientLocaleVariant("en", "en", available),
      { locale: "en", matchKind: "exact" }
    );
    assert.deepStrictEqual(
      resolveRecipientLocaleVariant("en-GB", "en", available),
      { locale: "en", matchKind: "prefix" }
    );
    assert.deepStrictEqual(
      resolveRecipientLocaleVariant("ja", "en", available),
      { locale: "en", matchKind: "fallback" }
    );
    assert.deepStrictEqual(
      resolveRecipientLocaleVariant(null, "en", available),
      { locale: "en", matchKind: "fallback" }
    );
  });

  it("enforces locale variant limits, A/B mutual exclusion, and Segment locale predicates", () => {
    const twenty = RECIPIENT_LOCALES.slice(1, 1 + MAX_LOCALE_VARIANTS).map(
      (locale) => ({ locale })
    );

    const twentyOne = RECIPIENT_LOCALES.slice(1, 2 + MAX_LOCALE_VARIANTS).map(
      (locale) => ({ locale })
    );

    assert.isTrue(hasValidLocaleVariantKeys("en", twenty));
    assert.isFalse(hasValidLocaleVariantKeys("en", twentyOne));
    assert.isFalse(hasValidLocaleVariantKeys("en", [{ locale: "en" }]));
    assert.isFalse(
      hasValidLocaleVariantKeys("en", [{ locale: "de" }, { locale: "de" }])
    );

    const decodeCampaignDraft = Schema.decodeUnknownOption(CampaignDraft);

    assert.isTrue(
      Option.isNone(
        decodeCampaignDraft({
          abTest: {
            axis: "subject_preheader",
            variants: [
              { id: "A", subject: "Subject A" },
              { id: "B", subject: "Subject B" },
            ],
          },
          defaultLocale: "en",
          html: "<p>Hello</p>",
          localeVariants: [
            { html: "<p>Hallo</p>", locale: "de", subject: "Hallo" },
          ],
          providerConnectionId: null,
          subject: "Subject A",
          trackClicks: true,
        })
      )
    );

    const decodeSegment = Schema.decodeUnknownOption(SegmentDefinitionSchema);

    assert.isTrue(
      Option.isSome(
        decodeSegment({
          match: "any",
          rules: [
            {
              kind: "locale",
              operator: "is_one_of",
              values: ["de", "fr", "ar"],
            },
            { kind: "locale", operator: "starts_with", value: "fr" },
            { kind: "locale", operator: "equals", value: "fr-CA" },
            { kind: "locale", operator: "is_unset" },
          ],
        })
      )
    );
  });
});
