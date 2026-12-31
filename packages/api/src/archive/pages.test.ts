import { assert, describe, it } from "@effect/vitest";
import type { PublicArchiveOrganization } from "@repo/core";
import { OrganizationIdSchema } from "@repo/domain";

import { archiveIndexPage, archiveIssuePage } from "./pages.ts";

const ORG: PublicArchiveOrganization = {
  description: "Weekly deliverability and email engineering notes.",
  id: OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q"),
  name: "Acme Dispatch",
  recipientLocale: "en",
  signupFormSlug: "newsletter",
  slug: "acme-dispatch",
  title: "Acme Dispatch",
};

const FOOTER = {
  hosted: true,
  showAbuseLink: true,
};

describe("public archive HTML metadata", () => {
  it("emits canonical URL and Open Graph website tags on the archive index", () => {
    const canonicalUrl = "https://pages.mailquilt.test/archive/acme-dispatch";

    const html = archiveIndexPage({
      canonicalUrl,
      footer: FOOTER,
      issues: [],
      organization: ORG,
      rssHref: "/archive/acme-dispatch/rss.xml",
      subscribeHref: "/subscribe/newsletter",
    });

    assert.include(html, `<link rel="canonical" href="${canonicalUrl}">`);
    assert.include(html, '<meta property="og:type" content="website">');
    assert.include(html, '<meta property="og:title" content="Acme Dispatch">');
    assert.include(html, `<meta property="og:url" content="${canonicalUrl}">`);
    assert.include(
      html,
      '<meta property="og:description" content="Weekly deliverability and email engineering notes.">'
    );

    const footerLinkMatch =
      /<span>Published with <a href="(?<href>[^"]+)" rel="noopener noreferrer" target="_blank">Mailquilt<\/a><\/span>/u.exec(
        html
      );

    assert.isNotNull(footerLinkMatch?.groups?.href);

    const footerUrl = new URL(
      (footerLinkMatch?.groups?.href ?? "").replaceAll("&amp;", "&")
    );

    assert.strictEqual(footerUrl.origin, "https://mailquilt.com");
    assert.strictEqual(
      footerUrl.searchParams.get("utm_source"),
      "mailquilt_archive"
    );
    assert.strictEqual(footerUrl.searchParams.get("utm_medium"), "public_page");
  });

  it("emits canonical URL, article Open Graph tags, published time, and hyphen title on issue pages", () => {
    const canonicalUrl =
      "https://pages.mailquilt.test/archive/acme-dispatch/issue-1";

    const publishedAt = new Date("2026-12-30T09:15:00.000Z");

    const html = archiveIssuePage({
      bodyFrameHref: "/archive/acme-dispatch/issue-1/body",
      canonicalUrl,
      description: "How SPF and DMARC checks run before dispatch.",
      footer: FOOTER,
      indexHref: "/archive/acme-dispatch",
      organization: ORG,
      publishedAt,
      rssHref: "/archive/acme-dispatch/rss.xml",
      subject: "Issue #1",
      subscribeHref: "/subscribe/newsletter",
    });

    assert.include(html, "<title>Issue #1 - Acme Dispatch</title>");
    assert.include(html, `<link rel="canonical" href="${canonicalUrl}">`);
    assert.include(html, '<meta property="og:type" content="article">');
    assert.include(
      html,
      '<meta property="og:title" content="Issue #1 - Acme Dispatch">'
    );
    assert.include(html, `<meta property="og:url" content="${canonicalUrl}">`);
    assert.include(
      html,
      '<meta property="og:description" content="How SPF and DMARC checks run before dispatch.">'
    );
    assert.include(
      html,
      '<meta property="article:published_time" content="2026-12-30T09:15:00.000Z">'
    );
  });
});
