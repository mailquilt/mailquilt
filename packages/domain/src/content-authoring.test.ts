import { assert, describe, it } from "@effect/vitest";
import { Result, Schema } from "effect";
import { Url } from "effect/http";

import {
  analyzeEmailPreflight,
  CampaignPreflightRequest,
} from "./campaigns/email-preflight.ts";
import {
  applyUtmParametersToHtml,
  applyUtmParametersToText,
  applyUtmParametersToUrl,
  normalizeUtmConfig,
  UtmConfigInputSchema,
} from "./campaigns/utm-config.ts";
import {
  absolutizePublicAssetUrl,
  BRAND_KIT_FONT_FAMILIES,
  BrandKitSchema,
  DEFAULT_BRAND_KIT,
  resolveBrandKitStyles,
} from "./organizations/brand-kit.ts";
import { ContentBlockInput } from "./templates/content-block.ts";
import {
  renderMarkdownBodyHtml,
  renderMarkdownEmailHtml,
} from "./templates/markdown-email.ts";
import { TemplateDraft } from "./templates/template-content.ts";

describe(BrandKitSchema, () => {
  it("accepts valid hex colors, https logo/social links, and allowlisted font stacks", () => {
    const decoded = Schema.decodeUnknownSync(BrandKitSchema)({
      accentColor: "#D4380F",
      backgroundColor: "#f4f4f5",
      fontFamily: "georgia",
      footerAddress: "123 Main St, Austin, TX 78701",
      logoUrl: "https://cdn.example.com/logo.png",
      primaryColor: "#111113",
      socialLinks: [
        { label: "Website", url: "https://example.com" },
        { label: "GitHub", url: "https://github.com/example" },
      ],
      textColor: "#18181b",
    });

    assert.strictEqual(decoded.fontFamily, "georgia");
    assert.strictEqual(decoded.socialLinks.length, 2);

    const styles = resolveBrandKitStyles(decoded);
    assert.include(styles.fontStack, "Georgia");
  });

  it("accepts Mailquilt uploaded image paths for logoUrl and rejects unsafe protocols", () => {
    const ok = Schema.decodeUnknownSync(BrandKitSchema)({
      ...DEFAULT_BRAND_KIT,
      logoUrl: "/images/organizations/org_123/img_456",
    });

    assert.strictEqual(ok.logoUrl, "/images/organizations/org_123/img_456");

    const scriptScheme = ["java", "script:"].join("");

    assert.throws(() =>
      Schema.decodeUnknownSync(BrandKitSchema)({
        ...DEFAULT_BRAND_KIT,
        logoUrl: `${scriptScheme}alert(1)`,
      })
    );

    assert.throws(() =>
      Schema.decodeUnknownSync(BrandKitSchema)({
        ...DEFAULT_BRAND_KIT,
        primaryColor: "red",
      })
    );

    assert.throws(() =>
      Schema.decodeUnknownSync(BrandKitSchema)({
        ...DEFAULT_BRAND_KIT,
        socialLinks: [{ label: "Bad", url: "http://insecure.example.com" }],
      })
    );
  });
});

describe(renderMarkdownEmailHtml, () => {
  it("renders CommonMark-subset blocks, CTA buttons, tables, and Brand Kit styling safely", () => {
    const md = [
      '# Hello {{ first_name | default: "friend" }}',
      "",
      "Check **bold**, *italic*, ~~old~~, and `code`.",
      "",
      "[[Read the release notes]](https://example.com/releases)",
      "",
      "- Item one with [a link](https://example.com/docs)",
      "- Item two",
      "",
      "| Plan | Price |",
      "| --- | --- |",
      "| Pro | $29 |",
      "",
      "> Built for reliable delivery.",
      "",
      '{% if plan == "pro" %}',
      "Thanks for upgrading!",
      "{% endif %}",
    ].join("\n");

    const html = renderMarkdownEmailHtml(md, {
      brandKit: {
        ...DEFAULT_BRAND_KIT,
        accentColor: "#0f766e",
        fontFamily: "helvetica",
        logoUrl: "https://cdn.example.com/brand.png",
        primaryColor: "#1e293b",
        socialLinks: [{ label: "Docs", url: "https://docs.example.com" }],
      },
      organizationName: "Acme Mail",
    });

    assert.include(html, "https://cdn.example.com/brand.png");
    assert.include(html, "#1e293b");
    assert.include(html, "#0f766e");
    assert.include(html, "Helvetica Neue");
    assert.include(html, '{{ first_name | default: "friend" }}');
    assert.include(html, '{% if plan == "pro" %}');
    assert.include(html, "<strong>bold</strong>");
    assert.include(html, "<em>italic</em>");
    assert.include(html, "<del>old</del>");
    assert.include(html, "<code");
    assert.include(html, 'href="https://example.com/releases"');
    assert.include(html, "<th");
    assert.include(html, "<blockquote");
    assert.include(html, "https://docs.example.com");
  });

  it("resolves uploaded /images/... paths in Brand Kit logo and inline Markdown images against publicPagesOrigin while preserving https URLs and rejecting unsafe schemes", () => {
    const scriptScheme = ["java", "script:"].join("");

    assert.strictEqual(
      absolutizePublicAssetUrl(
        "/images/org_1/img_1",
        "https://pages.example.com/"
      ),
      "https://pages.example.com/images/org_1/img_1"
    );
    assert.strictEqual(
      absolutizePublicAssetUrl("/images/org_1/img_1"),
      "/images/org_1/img_1"
    );
    assert.strictEqual(
      absolutizePublicAssetUrl(
        "https://cdn.example.com/logo.png",
        "https://pages.example.com"
      ),
      "https://cdn.example.com/logo.png"
    );
    assert.isNull(
      absolutizePublicAssetUrl(
        `${scriptScheme}alert(1)`,
        "https://pages.example.com"
      )
    );
    assert.isNull(
      absolutizePublicAssetUrl(
        "/images/org_1/../secret",
        "https://pages.example.com"
      )
    );
    assert.isNull(
      absolutizePublicAssetUrl(
        "data:image/svg+xml,<svg/>",
        "https://pages.example.com"
      )
    );

    const md = [
      "![Hero](/images/org_1/img_1)",
      "![External](https://cdn.example.com/photo.png)",
      `![Bad](${scriptScheme}alert(1))`,
    ].join("\n\n");

    const deliveredHtml = renderMarkdownEmailHtml(md, {
      brandKit: {
        ...DEFAULT_BRAND_KIT,
        logoUrl: "/images/org_1/logo_1",
      },
      organizationName: "Acme Mail",
      publicPagesOrigin: "https://pages.example.com",
    });

    assert.include(
      deliveredHtml,
      'src="https://pages.example.com/images/org_1/logo_1"'
    );
    assert.include(
      deliveredHtml,
      'src="https://pages.example.com/images/org_1/img_1"'
    );
    assert.include(deliveredHtml, 'src="https://cdn.example.com/photo.png"');
    assert.notInclude(deliveredHtml, 'src="/images/');
    assert.notInclude(deliveredHtml, scriptScheme);

    const previewHtml = renderMarkdownEmailHtml(md, {
      brandKit: {
        ...DEFAULT_BRAND_KIT,
        logoUrl: "/images/org_1/logo_1",
      },
      organizationName: "Acme Mail",
    });

    assert.include(previewHtml, 'src="/images/org_1/logo_1"');
    assert.include(previewHtml, 'src="/images/org_1/img_1"');
  });

  it("escapes raw HTML and strips dangerous URL schemes (XSS-safe)", () => {
    const scriptScheme = ["java", "script:"].join("");

    const md = [
      '<script>alert("xss")</script>',
      `[click](${scriptScheme}alert(1))`,
      "![bad](data:image/svg+xml,<svg onload=alert(1)>)",
      "[[bad cta]](vbscript:msgbox(1))",
    ].join("\n\n");

    const body = renderMarkdownBodyHtml(md);

    assert.notInclude(body, "<script>");
    assert.include(body, "&lt;script&gt;");
    assert.notInclude(body, scriptScheme);
    assert.notInclude(body, "vbscript:");
    assert.notInclude(body, "data:image");
  });

  it("never breaks out of double-quoted HTML style attributes across any allowlisted font family", () => {
    for (const fontFamily of BRAND_KIT_FONT_FAMILIES) {
      const html = renderMarkdownEmailHtml("# Hello", {
        brandKit: { ...DEFAULT_BRAND_KIT, fontFamily },
        organizationName: "Acme",
      });

      const bodyMatch = /<body\s+style="(?<style>[^"]+)"/u.exec(html);
      assert.isNotNull(bodyMatch);
      assert.include(bodyMatch?.groups?.["style"] ?? "", "font-size:15px");
      assert.include(bodyMatch?.groups?.["style"] ?? "", "color:#18181b");
    }
  });

  it("escapes raw HTML hidden inside Liquid tags, blocks Liquid protocol breakout, and stays linear-time on pathological inputs", () => {
    const scriptScheme = ["java", "script:"].join("");

    const md = [
      "{% if true %}<script>alert(1)</script>{% endif %}",
      "{{ <script>alert(1)</script> }}",
      '{{ "<img src=x onerror=alert(1)>" }}',
      "{% <img src=x onerror=alert(1)> %}",
      `[bad]({{missing}}${scriptScheme}alert(1))`,
      `[[bad cta]]({{missing}}${scriptScheme}alert(1))`,
      "[entity](&#106;avascript:alert(1))",
      "[[Outer [inner](https://evil.example)]](https://safe.example)",
      "{% if count < 5 %}",
      "[Unsub]({{ unsubscribe_url }})",
      "[Dynamic](https://safe.example/u/{{ slug }}?x=1)",
      "{% endif %}",
    ].join("\n\n");

    const body = renderMarkdownBodyHtml(md);

    assert.notInclude(body, "<script>");
    assert.notInclude(body, "<img ");
    assert.include(body, "&lt;script&gt;");
    assert.include(body, "&lt;img src=x onerror=alert(1)&gt;");
    assert.notInclude(body, scriptScheme);
    assert.include(body, "{% if count < 5 %}");
    assert.include(body, 'href="{{ unsubscribe_url }}"');
    assert.include(body, 'href="https://safe.example/u/{{ slug }}?x=1"');
    assert.notInclude(body, 'href="https://evil.example"');

    const startedAt = Date.now();

    const pathological = [
      "[".repeat(40_000),
      `${"[[".repeat(20_000)}]]`,
      "![".repeat(20_000),
      "[a](".repeat(15_000),
    ].join("\n\n");

    const renderedPathological = renderMarkdownBodyHtml(pathological);
    const elapsedMs = Date.now() - startedAt;

    assert.isAbove(renderedPathological.length, 0);
    assert.isBelow(elapsedMs, 500);
  });

  it("validates TemplateDraft with format markdown", () => {
    const draft = Schema.decodeUnknownSync(TemplateDraft)({
      format: "markdown",
      markdown: "# Welcome\n\nHello {{ email }}",
      name: "Welcome Markdown",
      subject: "Welcome!",
    });

    assert.strictEqual(draft.format, "markdown");
    assert.isUndefined(draft.html);
  });
});

describe(ContentBlockInput, () => {
  it("validates markdown/html blocks and requires valid JSON for visual blocks", () => {
    const mdBlock = Schema.decodeUnknownSync(ContentBlockInput)({
      category: "cta",
      content: "[[Get started]](https://example.com)",
      format: "markdown",
      name: "Primary CTA",
    });

    assert.strictEqual(mdBlock.category, "cta");

    assert.throws(() =>
      Schema.decodeUnknownSync(ContentBlockInput)({
        category: "custom",
        content: "not json",
        format: "visual",
        name: "Broken Visual",
      })
    );

    const arrayBlock = Schema.decodeUnknownSync(ContentBlockInput)({
      category: "custom",
      content: '[{"type":"text","value":"Hello"}]',
      format: "visual",
      name: "Array Visual",
    });

    assert.strictEqual(arrayBlock.format, "visual");
  });

  it("keeps Liquid filter pipes inside Markdown table cells intact", () => {
    const md = [
      '| {{ first_name | default: "Friend" }} | Score |',
      "| --- | --- |",
      '| {{ plan | default: "Free" }} | 42 |',
    ].join("\n");

    const html = renderMarkdownBodyHtml(md);

    assert.include(html, "<th");
    assert.include(html, '{{ first_name | default: "Friend" }}</th>');
    assert.include(html, '{{ plan | default: "Free" }}</td>');
    assert.include(html, ">42</td>");
  });
});

describe("UTM parameter injection", () => {
  const config = normalizeUtmConfig(
    Schema.decodeUnknownSync(UtmConfigInputSchema)({
      campaign: "spring_launch",
      content: "hero_cta",
      enabled: true,
      medium: "email",
      source: "newsletter",
    })
  );

  it("appends UTM params while preserving existing query params, fragments, and existing utm_* params", () => {
    const withExisting = applyUtmParametersToUrl(
      "https://example.com/pricing?ref=nav&utm_source=partner#plans",
      config
    );

    const parsed = Url.fromString(withExisting);
    assert.isTrue(Result.isSuccess(parsed));

    if (Result.isSuccess(parsed)) {
      assert.strictEqual(parsed.success.searchParams.get("ref"), "nav");
      assert.strictEqual(
        parsed.success.searchParams.get("utm_source"),
        "partner"
      );
      assert.strictEqual(
        parsed.success.searchParams.get("utm_medium"),
        "email"
      );
      assert.strictEqual(
        parsed.success.searchParams.get("utm_campaign"),
        "spring_launch"
      );
      assert.strictEqual(
        parsed.success.searchParams.get("utm_content"),
        "hero_cta"
      );
      assert.strictEqual(parsed.success.hash, "#plans");
    }
  });

  it("overwrites existing utm_* params when overwriteExisting is true", () => {
    const overwriteConfig = normalizeUtmConfig({
      campaign: "spring",
      enabled: true,
      medium: "email",
      overwriteExisting: true,
      source: "mailquilt",
    });

    const updated = applyUtmParametersToUrl(
      "https://example.com/?utm_source=old",
      overwriteConfig
    );

    const parsedUpdated = Url.fromString(updated);
    assert.isTrue(Result.isSuccess(parsedUpdated));

    if (Result.isSuccess(parsedUpdated)) {
      assert.strictEqual(
        parsedUpdated.success.searchParams.get("utm_source"),
        "mailquilt"
      );
    }
  });

  it("skips mailto, tel, anchors, and Mailquilt system unsubscribe/preferences links in HTML and text", () => {
    const internalOrigins = new Set(["https://app.mailquilt.example"]);

    const html = [
      '<a href="https://example.com/post?id=7#top">Post</a>',
      '<a href="mailto:help@example.com">Help</a>',
      '<a href="tel:+15550100">Call</a>',
      '<a href="#section-2">Jump</a>',
      '<a href="https://app.mailquilt.example/unsubscribe?token=abc">Unsub</a>',
      '<a href="https://app.mailquilt.example/preferences?token=abc">Prefs</a>',
    ].join("\n");

    const rewritten = applyUtmParametersToHtml(html, config, {
      internalOrigins,
    });

    assert.include(
      rewritten,
      "https://example.com/post?id=7&amp;utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring_launch&amp;utm_content=hero_cta#top"
    );
    assert.include(rewritten, 'href="mailto:help@example.com"');
    assert.include(rewritten, 'href="tel:+15550100"');
    assert.include(rewritten, 'href="#section-2"');
    assert.include(
      rewritten,
      'href="https://app.mailquilt.example/unsubscribe?token=abc"'
    );
    assert.include(
      rewritten,
      'href="https://app.mailquilt.example/preferences?token=abc"'
    );

    assert.strictEqual(
      applyUtmParametersToUrl(
        "https://app.mailquilt.example/onboarding-unsubscribe?token=xyz",
        config,
        { internalOrigins }
      ),
      "https://app.mailquilt.example/onboarding-unsubscribe?token=xyz"
    );

    const text =
      "Visit https://example.com/post. Or unsubscribe at https://app.mailquilt.example/unsubscribe?token=abc";

    const rewrittenText = applyUtmParametersToText(text, config, {
      internalOrigins,
    });

    assert.include(rewrittenText, "utm_campaign=spring_launch");
    assert.include(
      rewrittenText,
      "https://app.mailquilt.example/unsubscribe?token=abc"
    );
    assert.notInclude(rewrittenText, "token=abc&utm_source");

    const turkishText = "İstanbul: https://example.com/offer";
    const turkishRewritten = applyUtmParametersToText(turkishText, config);
    assert.include(
      turkishRewritten,
      "https://example.com/offer?utm_source=newsletter"
    );
  });
});

const repeatWords = (count: number) =>
  Array.from({ length: count }, (_, idx) => `word${idx + 1}`).join(" ");

describe(analyzeEmailPreflight, () => {
  it("flags size clipping, link issues, missing alt, spam phrases, and Liquid syntax errors", () => {
    const report = analyzeEmailPreflight({
      html: [
        "<p>ACT NOW!!! Claim your 100% free prize.</p>",
        '<a href="">Broken</a>',
        '<a href="http://insecure.example.com">HTTP</a>',
        '<a href="https://bit.ly/deal">Short</a>',
        '<a href="not-a-valid-url">Bad</a>',
        '<img src="https://cdn.example.com/hero.png" />',
        "<p>{% if unclosed</p>",
      ].join("\n"),
      preheader: null,
      subject: "ACT NOW!!! FREE MONEY",
      text: "",
    });

    const codes = new Set(report.issues.map((item) => item.code));
    assert.strictEqual(report.status, "fail");
    assert.isTrue(codes.has("empty_href"));
    assert.isTrue(codes.has("insecure_http_link"));
    assert.isTrue(codes.has("url_shortener"));
    assert.isTrue(codes.has("malformed_url"));
    assert.isTrue(codes.has("missing_unsubscribe_link"));
    assert.isTrue(codes.has("missing_image_alt"));
    assert.isTrue(codes.has("all_caps_subject"));
    assert.isTrue(codes.has("excessive_punctuation"));
    assert.isTrue(codes.has("spam_trigger_phrases"));
    assert.isTrue(codes.has("missing_preheader"));
    assert.isTrue(codes.has("liquid_syntax_error"));
  });

  it("passes cleanly for a well-formed email and flags Gmail 102 KiB clipping", () => {
    const clean = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: `<p>Welcome to our weekly engineering update. Here is a summary of everything we shipped this week across the platform and API.</p><p><a href="https://example.com/changelog">Read the changelog</a></p><img src="https://example.com/chart.png" alt="Delivery latency chart" />`,
      preheader: "Weekly engineering update and changelog",
      subject: "Weekly engineering update",
    });

    assert.strictEqual(clean.summary.errorCount, 0);
    assert.strictEqual(clean.summary.warningCount, 0);
    assert.strictEqual(clean.status, "pass");
    assert.strictEqual(clean.score, 100);

    const huge = analyzeEmailPreflight({
      html: `<p>${"a".repeat(106_000)}</p>`,
      preheader: "Long newsletter",
      subject: "Long newsletter",
    });

    assert.strictEqual(huge.size.status, "clipping");
    assert.isTrue(
      huge.issues.some((issue) => issue.code === "gmail_clip_exceeded")
    );
  });

  it("flags dangerous Liquid-in-href schemes, accepts uppercase MAILTO/TEL, and excludes canary links from link counts", () => {
    const scriptScheme = ["java", "script:"].join("");

    const report = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: [
        `<p>Hello! <a href="${scriptScheme}alert('{{ first_name }}')">Bad</a></p>`,
        '<p><a href="MAILTO:support@example.com">Email</a> <a href="TEL:+15550100">Call</a></p>',
        '<a data-mailquilt-canary="true" href="https://example.com/canary"></a>',
      ].join("\n"),
      preheader: "Update",
      subject: "Quick update",
    });

    const codes = new Set(report.issues.map((item) => item.code));
    assert.isTrue(codes.has("unsafe_link_protocol"));
    assert.isFalse(codes.has("malformed_url"));
    assert.strictEqual(report.summary.linkCount, 3);
  });

  it("treats Liquid control-tag hrefs as dynamic links without false malformed-URL errors", () => {
    const report = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: [
        '<p><a href="{{ url }}">Dynamic</a></p>',
        "<p><a href=\"{{ cta_url | default: 'https://example.com' }}\">Fallback</a></p>",
        '<p><a href="{% if vip %}https://vip.example{% else %}https://std.example{% endif %}">Portal</a></p>',
        '<p><a href="http://example.com/{% if vip %}vip{% endif %}">Legacy</a></p>',
      ].join("\n"),
      preheader: "Update",
      subject: "Quick update",
    });

    const codes = new Set(report.issues.map((item) => item.code));
    assert.isFalse(codes.has("malformed_url"));
    assert.isFalse(codes.has("unsafe_link_protocol"));
    assert.isTrue(codes.has("insecure_http_link"));
  });

  it("validates CampaignPreflightRequest bounds and NUL characters", () => {
    const valid = Schema.decodeUnknownSync(CampaignPreflightRequest)({
      html: "<p>Hello</p>",
      markdown: "# Hello",
      preheader: "Preview",
      subject: "Subject",
    });

    assert.strictEqual(valid.subject, "Subject");
    assert.throws(() =>
      Schema.decodeUnknownSync(CampaignPreflightRequest)({
        subject: "a".repeat(201),
      })
    );
    assert.throws(() =>
      Schema.decodeUnknownSync(CampaignPreflightRequest)({
        preheader: "Line 1\nLine 2",
      })
    );
    assert.throws(() =>
      Schema.decodeUnknownSync(CampaignPreflightRequest)({
        html: "<p>bad\0</p>",
      })
    );
    assert.throws(() =>
      Schema.decodeUnknownSync(CampaignPreflightRequest)({
        markdown: "bad\0",
      })
    );
  });

  it("extracts visible text accurately with quoted > attributes, HTML5 comments, spaced closing tags, and hidden blocks", () => {
    const report = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: [
        "<head><title>act now</title></head>",
        '<style>.a{color:red}</style ><div style="display:none">free money limited time offer hidden filler text that should not hide image heavy ratio</div>',
        "<!--><div><p>Hello world</p></div>",
        '<a title="a > act now" href="https://example.com">Read</a>',
        '<img src="https://example.com/hero.png" alt="Hero">',
      ].join(""),
      preheader: "Update",
      subject: "Weekly notes",
    });

    const codes = new Set(report.issues.map((item) => item.code));
    assert.isFalse(codes.has("spam_trigger_phrases"));
    assert.isTrue(codes.has("image_heavy_ratio"));
  });

  it("flags control-obfuscated dangerous schemes combined with Liquid expressions", () => {
    const report = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: '<a href="java&#9;script:{{url}}">Click</a>',
      preheader: "Update",
      subject: "Quick update",
    });

    const codes = new Set(report.issues.map((item) => item.code));
    assert.isTrue(codes.has("unsafe_link_protocol"));
    assert.isFalse(codes.has("malformed_url"));
  });

  it("flags generic link text as non-blocking info while ignoring descriptive, canary, and image-only links", () => {
    const flagged = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: [
        "<p>Welcome to our quarterly report summary with key revenue, retention, and product milestones from across the company.</p>",
        '<p><a href="https://example.com/a">Click here</a></p>',
        '<p><a href="https://example.com/b">Read more.</a></p>',
        '<p><a href="https://example.com/c">Learn more →</a></p>',
        '<p><a href="https://example.com/d">Download Q4 report</a></p>',
        '<p><a href="https://example.com/e"><img src="https://cdn.example.com/btn.png" alt="Learn more" /></a></p>',
        '<a data-mailquilt-canary="true" href="https://example.com/canary">Click here</a>',
      ].join("\n"),
      preheader: "Quarterly report",
      subject: "Q4 report is ready",
    });

    assert.strictEqual(flagged.status, "pass");
    assert.strictEqual(flagged.score, 100);

    const vagueIssue = flagged.issues.find(
      (issue) => issue.code === "vague_link_text"
    );

    assert.isDefined(vagueIssue);
    assert.strictEqual(vagueIssue?.severity, "info");
    assert.strictEqual(vagueIssue?.category, "links");
    assert.strictEqual(vagueIssue?.title, "Generic link text detected");
    assert.strictEqual(vagueIssue?.sample, "Click here");
    assert.include(vagueIssue?.detail ?? "", "3 links use generic text");

    const clean = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: [
        '<p><a href="https://example.com/report">Download Q4 report</a></p>',
        '<p><a href="https://example.com/btn"><img src="https://cdn.example.com/btn.png" alt="Read more" /></a></p>',
        '<a data-mailquilt-canary="true" href="https://example.com/canary">Click here</a>',
        '<p><a style="display:none" href="https://example.com/hidden">Click here</a></p>',
      ].join("\n"),
      preheader: "Quarterly report",
      subject: "Q4 report is ready",
    });

    assert.isFalse(
      clean.issues.some((issue) => issue.code === "vague_link_text")
    );
  });

  it("flags paragraphs over 90 words as non-blocking readability info while ignoring hidden and unsubscribe footers", () => {
    const boundary = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: [
        `<p>${repeatWords(90)}</p>`,
        `<div style="display:none"><p>${repeatWords(120)}</p></div>`,
        `<p>${repeatWords(110)} <a href="https://example.com/unsubscribe">Unsubscribe</a></p>`,
      ].join("\n"),
      preheader: "Summary",
      subject: "Weekly update",
    });

    assert.isFalse(
      boundary.issues.some((issue) => issue.code === "long_paragraph")
    );
    assert.strictEqual(boundary.status, "pass");
    assert.strictEqual(boundary.score, 100);

    const longReport = analyzeEmailPreflight({
      hasSystemUnsubscribeFooter: true,
      html: [`<p>${repeatWords(91)}</p>`, `<p>${repeatWords(125)}</p>`].join(
        "\n"
      ),
      preheader: "Summary",
      subject: "Weekly update",
    });

    assert.strictEqual(longReport.status, "pass");
    assert.strictEqual(longReport.score, 100);

    const longIssue = longReport.issues.find(
      (issue) => issue.code === "long_paragraph"
    );

    assert.isDefined(longIssue);
    assert.strictEqual(longIssue?.severity, "info");
    assert.strictEqual(longIssue?.category, "readability");
    assert.strictEqual(
      longIssue?.title,
      "Long paragraph may hurt scannability"
    );
    assert.strictEqual(longIssue?.sample, "125 words");
    assert.include(
      longIssue?.detail ?? "",
      "2 paragraphs exceed 90 words (longest: 125 words)."
    );
  });
});
