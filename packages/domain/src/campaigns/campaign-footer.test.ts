import { assert, describe, it } from "@effect/vitest";

import {
  postalAddressLine,
  withDocumentLocaleHtml,
  withFooterHtml,
  withFooterText,
} from "./campaign-footer.ts";

const URL = "https://mail.acme.example/unsubscribe?token=1.abc.def";

const PREFERENCES = "https://mail.acme.example/preferences?token=1.ghi.jkl";

describe("a Campaign email's footer", () => {
  it("puts the name and each line of the postal address on one line, leaving out blank lines", () => {
    assert.strictEqual(
      postalAddressLine(
        "Acme",
        " 14 Mill Lane \r\n\nBristol BS1 4XE\rUnited Kingdom "
      ),
      "Acme, 14 Mill Lane, Bristol BS1 4XE, United Kingdom"
    );
  });

  it("escapes HTML characters in the postal address", () => {
    const html = withFooterHtml("<p>Hi</p>", {
      addressLine: `Acme <HQ> & "Team" '1'`,
      preferencesUrl: PREFERENCES,
      unsubscribeUrl: URL,
    });

    assert.include(
      html,
      ">Acme &lt;HQ&gt; &amp; &quot;Team&quot; &#39;1&#39;</p>"
    );
  });

  it("ends the HTML inside its body, with the unsubscribe and preferences links and then the address", () => {
    const html = withFooterHtml("<html><body><p>Hi</p></body></html>", {
      addressLine: "Acme, 14 Mill Lane",
      preferencesUrl: PREFERENCES,
      unsubscribeUrl: URL,
    });

    assert.match(
      html,
      /<p>Hi<\/p><p [^>]+>Don’t want these emails\? <a href="https:\/\/mail\.acme\.example\/unsubscribe\?token=1\.abc\.def" [^>]+>Unsubscribe<\/a> or <a href="https:\/\/mail\.acme\.example\/preferences\?token=1\.ghi\.jkl" [^>]+>manage your preferences<\/a><\/p><p [^>]+>Acme, 14 Mill Lane<\/p><\/body><\/html>$/u
    );
  });

  it("ends the plain text with the unsubscribe and preferences links and then the address", () => {
    assert.strictEqual(
      withFooterText("Hi", {
        addressLine: "Acme, 14 Mill Lane",
        preferencesUrl: PREFERENCES,
        unsubscribeUrl: URL,
      }),
      `Hi\n\nDon’t want these emails? Unsubscribe:\n${URL}\nManage your preferences:\n${PREFERENCES}\n\nAcme, 14 Mill Lane`
    );
  });

  it("places the footer before the real </body> via HTML scanning rather than inside comments or rawtext", () => {
    const commented = withFooterHtml(
      "<html><body><p>Hi</p></body></html><!-- old template </body> -->",
      { addressLine: "Acme", preferencesUrl: PREFERENCES, unsubscribeUrl: URL }
    );

    assert.match(
      commented,
      /Acme<\/p><\/body><\/html><!-- old template <\/body> -->$/u
    );

    const rawtext = withFooterHtml("<style>/* </body> */</style><p>hi</p>", {
      addressLine: "Acme",
      preferencesUrl: PREFERENCES,
      unsubscribeUrl: URL,
    });

    assert.isTrue(
      rawtext.startsWith("<style>/* </body> */</style><p>hi</p><p ")
    );
    assert.match(rawtext, /Acme<\/p>$/u);
  });

  it("rewrites existing non-matching lang and dir attributes on <html> for LTR and RTL target variants", () => {
    assert.strictEqual(
      withDocumentLocaleHtml(
        '<html lang="ar" dir="rtl"><body><p>Hello</p></body></html>',
        "en"
      ),
      '<html lang="en" dir="ltr"><body><p>Hello</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(
        '<html lang="ar" dir="rtl"><body><p>Hallo</p></body></html>',
        "de"
      ),
      '<html lang="de" dir="ltr"><body><p>Hallo</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(
        '<html lang="ar" dir="rtl"><body><p>שלום</p></body></html>',
        "he"
      ),
      '<html lang="he" dir="rtl"><body><p>שלום</p></body></html>'
    );
    assert.strictEqual(
      withDocumentLocaleHtml(
        '<html dir="rtl"><body><p>Hello</p></body></html>',
        "en"
      ),
      '<html dir="ltr"><body><p>Hello</p></body></html>'
    );
  });
});
