import { createHash } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { AbuseContact, DeploymentMode } from "@repo/core";
import { Layer, Option } from "effect";
import { HttpRouter } from "effect/http";

import { LegalRoutes } from "../legal/routes.ts";
import {
  page,
  PublicPagesStylesheet,
  THEME_SCRIPT,
  THEME_SCRIPT_HASH,
} from "./shell.ts";

const makeLegalApp = (options: {
  readonly abuseEmail: string | null;
  readonly hosted: boolean;
  readonly stylesheet: string;
}) =>
  HttpRouter.toWebHandler(
    LegalRoutes.pipe(
      HttpRouter.provideRequest(
        Layer.mergeAll(
          Layer.succeed(AbuseContact, {
            email: Option.fromNullishOr(options.abuseEmail),
          }),
          Layer.succeed(DeploymentMode, { hosted: options.hosted }),
          Layer.succeed(PublicPagesStylesheet, options.stylesheet)
        )
      )
    ),
    { disableLogger: true }
  );

describe("public pages", () => {
  it("allow their theme script by the script's own hash, so the policy blocks any other", () => {
    assert.strictEqual(
      THEME_SCRIPT_HASH,
      `sha256-${createHash("sha256").update(THEME_SCRIPT).digest("base64")}`
    );
  });

  it("trims B2B links on recipient footers, keeps them on legal footers, and links custom hashed stylesheets", () => {
    const defaultHtml = page({ body: "Body", title: "Title" });

    assert.include(defaultHtml, 'href="/public-pages.css"');
    assert.notInclude(defaultHtml, 'href="/abuse"');
    assert.notInclude(defaultHtml, 'href="/legal/dpa"');
    assert.notInclude(defaultHtml, 'href="/legal/subprocessors"');
    assert.notInclude(defaultHtml, 'href="/legal/terms"');
    assert.notInclude(defaultHtml, 'href="/legal/acceptable-use"');
    assert.include(defaultHtml, 'href="/legal/privacy"');

    const footerLinkMatch =
      /<span>Sent with <a href="(?<href>[^"]+)" rel="noopener noreferrer" target="_blank">Mailquilt<\/a><\/span>/u.exec(
        defaultHtml
      );

    assert.isNotNull(footerLinkMatch?.groups?.href);

    const footerUrl = new URL(
      (footerLinkMatch?.groups?.href ?? "").replaceAll("&amp;", "&")
    );

    assert.strictEqual(footerUrl.origin, "https://mailquilt.com");
    assert.strictEqual(
      footerUrl.searchParams.get("utm_source"),
      "mailquilt_footer"
    );
    assert.strictEqual(footerUrl.searchParams.get("utm_medium"), "public_page");

    const selfHostedWithAbuse = page({
      body: "Body",
      footer: {
        hosted: false,
        showAbuseLink: true,
        stylesheet: "/public-pages.0123456789ab.css",
      },
      title: "Title",
    });

    assert.include(
      selfHostedWithAbuse,
      'href="/public-pages.0123456789ab.css"'
    );
    assert.include(selfHostedWithAbuse, 'href="/abuse"');
    assert.include(selfHostedWithAbuse, 'href="/legal/privacy"');
    assert.notInclude(selfHostedWithAbuse, 'href="/legal/terms"');
    assert.notInclude(selfHostedWithAbuse, 'href="/legal/acceptable-use"');
    assert.notInclude(selfHostedWithAbuse, 'href="/legal/dpa"');
    assert.notInclude(selfHostedWithAbuse, 'href="/legal/subprocessors"');

    const legalSelfHosted = page({
      body: "Body",
      footer: { hosted: false, showAbuseLink: false },
      footerVariant: "legal",
      title: "Title",
    });

    assert.include(legalSelfHosted, 'href="/legal/terms"');
    assert.include(legalSelfHosted, 'href="/legal/privacy"');
    assert.include(legalSelfHosted, 'href="/legal/acceptable-use"');
    assert.notInclude(legalSelfHosted, 'href="/legal/dpa"');
    assert.notInclude(legalSelfHosted, 'href="/legal/subprocessors"');

    const legalHostedWithoutAbuse = page({
      body: "Body",
      footer: { hosted: true, showAbuseLink: false },
      footerVariant: "legal",
      title: "Title",
    });

    assert.notInclude(legalHostedWithoutAbuse, 'href="/abuse"');
    assert.include(legalHostedWithoutAbuse, 'href="/legal/dpa"');
    assert.include(legalHostedWithoutAbuse, 'href="/legal/subprocessors"');

    const legalHostedWithAbuse = page({
      body: "Body",
      footer: { hosted: true, showAbuseLink: true },
      footerVariant: "legal",
      title: "Title",
    });

    assert.include(legalHostedWithAbuse, 'href="/abuse"');
    assert.include(legalHostedWithAbuse, 'href="/legal/dpa"');
    assert.include(legalHostedWithAbuse, 'href="/legal/subprocessors"');
  });

  it("renders Organization privacy and grievance links inside the footer landmark without duplicate mq-public-footer classes", () => {
    const html = page({
      body: "Body",
      footer: {
        grievanceOfficerContact: "mailto:privacy@example.test",
        hosted: false,
        privacyNoticeUrl: "https://example.test/privacy",
        showAbuseLink: false,
      },
      locale: "fr",
      title: "Title",
    });

    const footerStart = html.indexOf("<footer");
    const footerEnd = html.indexOf("</footer>");
    const orgNoticeIndex = html.indexOf("mq-public-org-notice");

    assert.isAbove(footerStart, -1);
    assert.isAbove(footerEnd, footerStart);
    assert.isAbove(orgNoticeIndex, footerStart);
    assert.isBelow(orgNoticeIndex, footerEnd);
    assert.notInclude(html, 'class="mq-public-footer mq-public-org-notice"');
    assert.strictEqual(
      html.match(/class="mq-public-footer"/gu)?.length,
      1,
      "only the footer landmark should carry mq-public-footer"
    );
  });

  it("absolutizes relative /images/... Brand Kit logos against footer.operatorBaseUrl on custom domains while preserving default-host relative paths and external HTTPS logos", () => {
    const customDomainHtml = page({
      body: "Body",
      brandLogoUrl: "/images/org_01h455vb4pex5vsknk084sn02q/img_logo",
      footer: {
        hosted: true,
        operatorBaseUrl: "https://pages.mailquilt.test",
        showAbuseLink: true,
      },
      sender: "Acme",
      title: "Title",
    });

    assert.include(
      customDomainHtml,
      'src="https://pages.mailquilt.test/images/org_01h455vb4pex5vsknk084sn02q/img_logo"'
    );

    const defaultHostHtml = page({
      body: "Body",
      brandLogoUrl: "/images/org_01h455vb4pex5vsknk084sn02q/img_logo",
      footer: {
        hosted: true,
        showAbuseLink: true,
      },
      sender: "Acme",
      title: "Title",
    });

    assert.include(
      defaultHostHtml,
      'src="/images/org_01h455vb4pex5vsknk084sn02q/img_logo"'
    );

    const externalLogoHtml = page({
      body: "Body",
      brandLogoUrl: "https://cdn.acme.example/logo.png",
      footer: {
        hosted: true,
        operatorBaseUrl: "https://pages.mailquilt.test",
        showAbuseLink: true,
      },
      sender: "Acme",
      title: "Title",
    });

    assert.include(externalLogoHtml, 'src="https://cdn.acme.example/logo.png"');
  });

  it("memoizes static legal and abuse pages keyed by abuseEmail, hosted mode, and stylesheet", async () => {
    const appA = makeLegalApp({
      abuseEmail: "abuse-a@example.test",
      hosted: false,
      stylesheet: "/public-pages.aaaaaaaaaaaa.css",
    });

    const appB = makeLegalApp({
      abuseEmail: "abuse-b@example.test",
      hosted: true,
      stylesheet: "/public-pages.bbbbbbbbbbbb.css",
    });

    try {
      const abuseA1Res = await appA.handler(
        new Request("https://pages.mailquilt.test/abuse")
      );

      const abuseA1 = await abuseA1Res.text();

      const abuseA2Res = await appA.handler(
        new Request("https://pages.mailquilt.test/abuse")
      );

      const abuseA2 = await abuseA2Res.text();

      const abuseBRes = await appB.handler(
        new Request("https://pages.mailquilt.test/abuse")
      );

      const abuseB = await abuseBRes.text();

      assert.strictEqual(abuseA1, abuseA2);
      assert.include(abuseA1, "abuse-a@example.test");
      assert.include(abuseA1, 'href="/public-pages.aaaaaaaaaaaa.css"');
      assert.notInclude(abuseA1, 'href="/legal/dpa"');

      assert.include(abuseB, "abuse-b@example.test");
      assert.notInclude(abuseB, "abuse-a@example.test");
      assert.include(abuseB, 'href="/public-pages.bbbbbbbbbbbb.css"');
      assert.include(abuseB, 'href="/legal/dpa"');

      const privacyARes = await appA.handler(
        new Request("https://pages.mailquilt.test/legal/privacy")
      );

      const privacyA = await privacyARes.text();

      const privacyBRes = await appB.handler(
        new Request("https://pages.mailquilt.test/legal/privacy")
      );

      const privacyB = await privacyBRes.text();

      assert.notInclude(privacyA, "PostHog");
      assert.include(privacyB, "PostHog");
      assert.include(privacyB, "POSTHOG_HOST");

      const etag = abuseA1Res.headers.get("etag");

      assert.isNotNull(etag);

      const notModified = await appA.handler(
        new Request("https://pages.mailquilt.test/abuse", {
          headers: { "if-none-match": etag ?? "" },
        })
      );

      assert.strictEqual(notModified.status, 304);

      const brRes = await appA.handler(
        new Request("https://pages.mailquilt.test/abuse", {
          headers: { "accept-encoding": "gzip, br" },
        })
      );

      assert.strictEqual(brRes.status, 200);
      assert.strictEqual(brRes.headers.get("content-encoding"), "br");
      assert.strictEqual(brRes.headers.get("vary"), "Accept-Encoding");
    } finally {
      await appA.dispose();
      await appB.dispose();
    }
  });
});
