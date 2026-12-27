import { describe, expect, it } from "vitest";

import { MAX_CAMPAIGN_HTML_BYTES } from "../campaigns/campaign-content.ts";
import {
  renderMergeTagsHtml,
  validateLiquidSyntax,
} from "../campaigns/merge-tags.ts";
import { MAX_TEMPLATE_SOURCE_BYTES } from "./template-content.ts";
import { importTemplateSource } from "./template-importer.ts";
import type { ImportTemplateSourceOutcome } from "./template-importer.ts";

const expectImported = (outcome: ImportTemplateSourceOutcome) => {
  if (!outcome.ok) {
    throw new Error(`Expected import to succeed, got: ${outcome.detail}`);
  }

  return outcome.report;
};

const JS_PROTOCOL = ["javascript", ":"].join("");
const MAX_LINEAR_IMPORT_MS = 1000;

describe(importTemplateSource, () => {
  it("converts Mailchimp merge tags, conditionals, compliance tags, and CDN images into valid Mailquilt Liquid", () => {
    const source = `<!DOCTYPE html>
<html>
<head>
  <title>Spring Launch for *|FNAME|*</title>
  <style type="text/css">
    @media only screen and (max-width: 600px) { .wrap { width: 100% !important; } }
  </style>
</head>
<body>
  <div class="mcnPreviewText" style="display:none;max-height:0;overflow:hidden;">Fresh beans just dropped&zwnj;&nbsp;</div>
  <!--[if mso]>
  <table role="presentation" width="600"><tr><td>MSO wrapper</td></tr></table>
  <![endif]-->
  <table role="presentation" width="600" cellpadding="0" cellspacing="0">
    <tr>
      <td>
        <img src="https://mcusercontent.com/org123/images/hero.png" alt="Spring roast" />
        <img src="https://gallery.mailchimp.com/abc/logo.png" alt="Logo" />
        <p>Hi *|TITLE:FNAME|* (*|UPPER:LNAME|* / *|LOWER:EMAIL|*)</p>
        *|IF:FNAME|*
        <p>Welcome back, *|FNAME|* from *|COMPANY_NAME|*!</p>
        *|ELSE:|*
        <p>Welcome to our roastery!</p>
        *|END:IF|*
        <p>*|MC:TOC|*</p>
        <footer>
          <a href="*|UNSUB|*">Unsubscribe</a>
          <a href="*|UPDATE_PROFILE|*">Preferences</a>
          <span>*|LIST:ADDRESSLINE|*</span>
        </footer>
      </td>
    </tr>
  </table>
</body>
</html>`;

    const report = expectImported(
      importTemplateSource({
        format: "html",
        platform: "auto",
        source,
      })
    );

    expect({
      convertedTagCount: report.convertedTagCount,
      detectedPlatform: report.detectedPlatform,
      externalImageCount: report.externalImageCount,
      mjml: report.mjml,
      name: report.name,
      preheader: report.preheader,
      strippedElementCount: report.strippedElementCount,
      subject: report.subject,
    }).toStrictEqual({
      convertedTagCount: 9,
      detectedPlatform: "mailchimp",
      externalImageCount: 2,
      mjml: null,
      name: "Spring Launch for {{ first_name }}",
      preheader: "Fresh beans just dropped",
      strippedElementCount: 0,
      subject: "Spring Launch for {{ first_name }}",
    });

    expect({
      hasCapitalize: report.html.includes("{{ first_name | capitalize }}"),
      hasCompany: report.html.includes("{{ company_name }}"),
      hasDowncase: report.html.includes("{{ email | downcase }}"),
      hasIf: report.html.includes("{% if first_name %}"),
      hasMediaQuery: report.html.includes(
        "@media only screen and (max-width: 600px)"
      ),
      hasMso:
        report.html.includes("<!--[if mso]>") &&
        report.html.includes("<![endif]-->"),
      hasUnsupported: report.html.includes("*|MC:TOC|*"),
      hasUpcase: report.html.includes("{{ last_name | upcase }}"),
      strippedAddress: !report.html.includes("*|LIST:ADDRESSLINE|*"),
      strippedUnsub: !report.html.includes("*|UNSUB|*"),
    }).toStrictEqual({
      hasCapitalize: true,
      hasCompany: true,
      hasDowncase: true,
      hasIf: true,
      hasMediaQuery: true,
      hasMso: true,
      hasUnsupported: true,
      hasUpcase: true,
      strippedAddress: true,
      strippedUnsub: true,
    });

    expect(validateLiquidSyntax(report.html).valid).toBeTruthy();

    const rendered = renderMergeTagsHtml(report.html, {
      email: "ADA@EXAMPLE.COM",
      fields: {
        company_name: "Analytical Engines",
        first_name: "ada",
        last_name: "lovelace",
      },
    });

    expect(rendered).toContain("Hi Ada (LOVELACE / ada@example.com)");

    expect(report.warnings.map((w) => w.code).toSorted()).toStrictEqual([
      "compliance_footer",
      "external_images",
      "preheader_extracted",
      "unsupported_tag",
    ]);
  });

  it("converts Klaviyo syntax, lookup filters, compliance tags, and flags unsupported tags and CDN assets", () => {
    const source = `<html>
<head><title>Your cart is waiting</title></head>
<body>
  <img src="https://d3k81ch9hvuctc.cloudfront.net/company/banner.jpg" alt="Cart" />
  <p>Hey {{ first_name|default:'there' }} ({{ person.email }})!</p>
  <p>Company: {{ person|lookup:'company' }}</p>
  <p>Last: {{ person.last_name|upper }}</p>
  {% if person.first_name %}
    <p>Items: {{ event.extra.items }}</p>
  {% elif person.last_name %}
    <p>Hello friend</p>
  {% endif %}
  {% catalog 'SKU-123' %}
  <p>{% unsubscribe %} | {% manage_preferences %}</p>
  <p>{{ organization.full_address }}</p>
</body>
</html>`;

    const report = expectImported(
      importTemplateSource({
        format: "html",
        name: "Abandoned Cart",
        platform: "auto",
        source,
        subject: "Don’t forget your items",
      })
    );

    expect({
      convertedTagCount: report.convertedTagCount,
      detectedPlatform: report.detectedPlatform,
      externalImageCount: report.externalImageCount,
      name: report.name,
      subject: report.subject,
    }).toStrictEqual({
      convertedTagCount: 6,
      detectedPlatform: "klaviyo",
      externalImageCount: 1,
      name: "Abandoned Cart",
      subject: "Don’t forget your items",
    });

    expect({
      hasCompany: report.html.includes("{{ company }}"),
      hasDefault: report.html.includes('{{ first_name | default: "there" }}'),
      hasElsif: report.html.includes("{% elsif last_name %}"),
      hasEmail: report.html.includes("{{ email }}"),
      hasEventItems: report.html.includes("{{ event.extra.items }}"),
      hasIf: report.html.includes("{% if first_name %}"),
      hasUnsupported: report.html.includes("{% catalog 'SKU-123' %}"),
      hasUpcase: report.html.includes("{{ last_name | upcase }}"),
      removedOrgAddress: !report.html.includes(
        "{{ organization.full_address }}"
      ),
      removedUnsub: !report.html.includes("{% unsubscribe %}"),
    }).toStrictEqual({
      hasCompany: true,
      hasDefault: true,
      hasElsif: true,
      hasEmail: true,
      hasEventItems: true,
      hasIf: true,
      hasUnsupported: true,
      hasUpcase: true,
      removedOrgAddress: true,
      removedUnsub: true,
    });

    const warningByCode = new Map(report.warnings.map((w) => [w.code, w]));

    expect({
      hasCompliance: warningByCode.has("compliance_footer"),
      hasImages: warningByCode.has("external_images"),
      unsupportedTag: warningByCode.get("unsupported_tag")?.tag,
    }).toStrictEqual({
      hasCompliance: true,
      hasImages: true,
      unsupportedTag: "{% catalog 'SKU-123' %}",
    });
  });

  it("strips unsafe XSS tags, event handlers, meta refresh, and dangerous URL schemes including inside MSO conditional comments", () => {
    const source = `<!DOCTYPE html>
<html>
<head>
  <base href="https://evil.example/" />
  <meta charset="utf-8" />
  <meta http-equiv="refresh" content="0;url=https://evil.example/" />
  <title>Security Audit</title>
  <style>.btn { color: #111; }</style>
  <script>alert("xss")</script>
</head>
<body onload="steal()">
  <!--[if mso]>
  <script>alert("mso-xss")</script>
  <table role="presentation"><tr><td><a href="${JS_PROTOCOL}alert(1)">Safe text</a></td></tr></table>
  <![endif]-->
  <iframe src="https://evil.example/frame"></iframe>
  <object data="https://evil.example/obj"></object>
  <embed src="https://evil.example/embed" />
  <form action="https://evil.example/phish"><input type="password" /></form>
  <a href="JaVaScRiPt:alert(1)" onclick="bad()">Click</a>
  <a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;:alert(2)">Entity</a>
  <a href="vbscript:msgbox(1)">VBS</a>
  <a href="data:text/html,<script>alert(1)</script>">Data HTML</a>
  <img src="https://example.com/ok.png" onerror="boom()" alt="Safe" />
  <a href="https://example.com/good">Good link</a>
</body>
</html>`;

    const report = expectImported(
      importTemplateSource({
        format: "html",
        platform: "generic",
        source,
      })
    );

    expect(report.detectedPlatform).toBe("generic");
    expect(report.strippedElementCount).toBeGreaterThanOrEqual(13);

    expect({
      hasBase: report.html.includes("<base"),
      hasDataHtml: report.html.includes("data:text/html"),
      hasEmbed: report.html.includes("<embed"),
      hasForm: report.html.includes("<form"),
      hasIframe: report.html.includes("<iframe"),
      hasJsUrl: report.html.toLowerCase().includes(JS_PROTOCOL),
      hasMetaRefresh: report.html.includes("http-equiv="),
      hasObject: report.html.includes("<object"),
      hasOnclick: report.html.includes("onclick="),
      hasOnerror: report.html.includes("onerror="),
      hasOnload: report.html.includes("onload="),
      hasScript: report.html.includes("<script"),
      hasVbscript: report.html.includes("vbscript:"),
    }).toStrictEqual({
      hasBase: false,
      hasDataHtml: false,
      hasEmbed: false,
      hasForm: false,
      hasIframe: false,
      hasJsUrl: false,
      hasMetaRefresh: false,
      hasObject: false,
      hasOnclick: false,
      hasOnerror: false,
      hasOnload: false,
      hasScript: false,
      hasVbscript: false,
    });

    expect({
      hasGoodImg: report.html.includes('src="https://example.com/ok.png"'),
      hasGoodLink: report.html.includes('href="https://example.com/good"'),
      hasMetaCharset: report.html.includes('<meta charset="utf-8" />'),
      hasMso: report.html.includes("<!--[if mso]>"),
      hasSanitizeWarning: report.warnings.some(
        (w) => w.code === "sanitized_content"
      ),
      hasStyle: report.html.includes("<style>.btn { color: #111; }</style>"),
    }).toStrictEqual({
      hasGoodImg: true,
      hasGoodLink: true,
      hasMetaCharset: true,
      hasMso: true,
      hasSanitizeWarning: true,
      hasStyle: true,
    });
  });

  it("imports MJML sources with fallback HTML or sanitized compiledHtml", () => {
    const mjmlSource = `<mjml>
  <mj-head>
    <mj-title>Weekly Digest</mj-title>
    <mj-preview>Three stories for *|FNAME|*</mj-preview>
  </mj-head>
  <mj-body>
    <mj-section>
      <mj-column>
        <mj-text>Hello *|FNAME|*!</mj-text>
        <mj-button href="https://example.com">Read now</mj-button>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;

    const fallbackReport = expectImported(
      importTemplateSource({
        format: "mjml",
        source: mjmlSource,
      })
    );

    expect({
      format: fallbackReport.format,
      hasFallbackWarning: fallbackReport.warnings.some(
        (w) => w.code === "mjml_fallback_html"
      ),
      hasHtmlButton: fallbackReport.html.includes('href="https://example.com"'),
      hasHtmlGreeting: fallbackReport.html.includes("Hello {{ first_name }}!"),
      hasMjmlGreeting:
        fallbackReport.mjml?.includes("Hello {{ first_name }}!") ?? false,
      name: fallbackReport.name,
      preheader: fallbackReport.preheader,
      subject: fallbackReport.subject,
    }).toStrictEqual({
      format: "mjml",
      hasFallbackWarning: true,
      hasHtmlButton: true,
      hasHtmlGreeting: true,
      hasMjmlGreeting: true,
      name: "Weekly Digest",
      preheader: "Three stories for {{ first_name }}",
      subject: "Weekly Digest",
    });

    const compiledReport = expectImported(
      importTemplateSource({
        compiledHtml:
          "<!doctype html><html><body><script>bad()</script><p>Hello {{ first_name }}!</p></body></html>",
        format: "mjml",
        source: mjmlSource,
      })
    );

    expect({
      hasFallbackWarning: compiledReport.warnings.some(
        (w) => w.code === "mjml_fallback_html"
      ),
      hasGreeting: compiledReport.html.includes("Hello {{ first_name }}!"),
      hasSanitizeWarning: compiledReport.warnings.some(
        (w) => w.code === "sanitized_content"
      ),
      hasScript: compiledReport.html.includes("<script>"),
      strippedElementCount: compiledReport.strippedElementCount,
    }).toStrictEqual({
      hasFallbackWarning: false,
      hasGreeting: true,
      hasSanitizeWarning: true,
      hasScript: false,
      strippedElementCount: 1,
    });
  });

  it("neutralizes multi-pass re-constituted tags and post-compliance-removal XSS across source, compiledHtml, and MJML fallback", () => {
    const vectors = [
      {
        label: "nested base+script",
        source: "<p>Safe</p><<base>script>alert(1)<</base>/script>",
      },
      {
        label: "nested embed+img onerror",
        source: "<p>Safe</p><<embed>img src=x onerror=alert(1)>",
      },
      {
        label: "mailchimp REWARDS split script",
        source: "<p>Safe</p><*|REWARDS|*script>alert(1)</*|REWARDS|*script>",
      },
      {
        label: "mailchimp REWARDS split javascript href",
        source: `<p>Safe</p><a href="java*|REWARDS|*script:alert(1)">Click</a>`,
      },
      {
        label: "klaviyo unsubscribe split script",
        source:
          "<p>Safe</p><{% unsubscribe %}script>alert(1)</{% unsubscribe %}script>",
      },
      {
        label: "klaviyo unsubscribe split img onerror",
        source: "<p>Safe</p><img {% unsubscribe %}onerror=alert(1)>",
      },
    ] as const;

    for (const vector of vectors) {
      const report = expectImported(
        importTemplateSource({
          format: "html",
          platform: "auto",
          source: vector.source,
        })
      );

      expect({
        hasJs: report.html.toLowerCase().includes(JS_PROTOCOL),
        hasOnerror: report.html.toLowerCase().includes("onerror"),
        hasSafe: report.html.includes("<p>Safe</p>"),
        hasScript: report.html.toLowerCase().includes("<script"),
        label: vector.label,
      }).toStrictEqual({
        hasJs: false,
        hasOnerror: false,
        hasSafe: true,
        hasScript: false,
        label: vector.label,
      });
    }

    const compiledPostConvert = expectImported(
      importTemplateSource({
        compiledHtml:
          "<p>Safe</p><*|REWARDS|*script>alert(1)</*|REWARDS|*script>",
        format: "mjml",
        platform: "mailchimp",
        source: "<mjml><mj-body><mj-text>Safe</mj-text></mj-body></mjml>",
      })
    );

    expect(compiledPostConvert.html.toLowerCase()).not.toContain("<script");
    expect(compiledPostConvert.strippedElementCount).toBeGreaterThanOrEqual(1);

    const mjmlFallbackXss = expectImported(
      importTemplateSource({
        format: "mjml",
        platform: "mailchimp",
        source: `<mjml><mj-body><mj-text><*|REWARDS|*script>alert(1)</*|REWARDS|*script>Safe</mj-text><mj-button href="java*|REWARDS|*script:alert(1)">Go</mj-button></mj-body></mjml>`,
      })
    );

    expect(mjmlFallbackXss.html.toLowerCase()).not.toContain("<script");
    expect(mjmlFallbackXss.html.toLowerCase()).not.toContain(JS_PROTOCOL);

    const nonStabilizing = importTemplateSource({
      format: "html",
      platform: "generic",
      source:
        "<p>Safe</p><<<<<<base>base>base>base>base>script>alert(1)</script>",
    });

    expect(nonStabilizing.ok).toBeFalsy();
  });

  it("enforces WHATWG HTML5 comment closers and fails closed on malformed or over-nested MSO conditionals", () => {
    const source = [
      "<p>Safe</p>",
      "<!--><script>alert(1)</script>",
      "<!---><script>alert(2)</script>",
      "<!-- comment --!><script>alert(3)</script>",
      "<!--[if(mso)]><script>alert(4)</script><p>Valid MSO</p><![endif] -->",
      "<!--[if mso]><script>alert(5)</script>-->",
      "<!--[if mso><script>alert(6)</script>]><![endif]-->",
      `${"<!--[if mso]>".repeat(6)}<script>alert(7)</script>${"<![endif]-->".repeat(6)}`,
    ].join("\n");

    const report = expectImported(
      importTemplateSource({
        format: "html",
        platform: "generic",
        source,
      })
    );

    expect({
      hasAlert: report.html.includes("alert("),
      hasSafe: report.html.includes("<p>Safe</p>"),
      hasScript: report.html.toLowerCase().includes("<script"),
      hasValidMso: report.html.includes(
        "<!--[if(mso)]><p>Valid MSO</p><![endif] -->"
      ),
    }).toStrictEqual({
      hasAlert: false,
      hasSafe: true,
      hasScript: false,
      hasValidMso: true,
    });
  });

  it("handles HTML5 RCDATA/RAWTEXT elements and self-closing raw-text tags across HTML, MJML compiledHtml, and MJML fallback", () => {
    const rawtextPayload = [
      "<p>Safe</p>",
      "<title><!--</title><script>alert(1)</script>--></title>",
      "<title/><!--</title><img src=x onerror=alert(2)>--></title>",
      "<style/><!--</style><script>alert(3)</script>--></style>",
      "<textarea><!--</textarea><script>alert(4)</script>--></textarea>",
      '<noscript><p title="</noscript><img src=x onerror=alert(5)>"></noscript>',
      "<xmp><!--</xmp><script>alert(6)</script>--></xmp>",
      "<noembed><!--</noembed><img src=x onerror=alert(7)>--></noembed>",
      "<noframes><!--</noframes><script>alert(8)</script>--></noframes>",
    ].join("");

    const htmlReport = expectImported(
      importTemplateSource({
        format: "html",
        platform: "generic",
        source: rawtextPayload,
      })
    );

    expect({
      hasNoembed: htmlReport.html.toLowerCase().includes("<noembed"),
      hasNoframes: htmlReport.html.toLowerCase().includes("<noframes"),
      hasNoscript: htmlReport.html.toLowerCase().includes("<noscript"),
      hasOnerror: htmlReport.html.toLowerCase().includes("onerror"),
      hasSafe: htmlReport.html.includes("<p>Safe</p>"),
      hasScript: htmlReport.html.toLowerCase().includes("<script"),
      hasTextarea: htmlReport.html.toLowerCase().includes("<textarea"),
      hasXmp: htmlReport.html.toLowerCase().includes("<xmp"),
    }).toStrictEqual({
      hasNoembed: false,
      hasNoframes: false,
      hasNoscript: false,
      hasOnerror: false,
      hasSafe: true,
      hasScript: false,
      hasTextarea: false,
      hasXmp: false,
    });

    const compiledReport = expectImported(
      importTemplateSource({
        compiledHtml: rawtextPayload,
        format: "mjml",
        platform: "generic",
        source: "<mjml><mj-body><mj-text>Safe</mj-text></mj-body></mjml>",
      })
    );

    expect({
      hasOnerror: compiledReport.html.toLowerCase().includes("onerror"),
      hasSafe: compiledReport.html.includes("<p>Safe</p>"),
      hasScript: compiledReport.html.toLowerCase().includes("<script"),
      hasTextarea: compiledReport.html.toLowerCase().includes("<textarea"),
    }).toStrictEqual({
      hasOnerror: false,
      hasSafe: true,
      hasScript: false,
      hasTextarea: false,
    });

    const fallbackReport = expectImported(
      importTemplateSource({
        format: "mjml",
        platform: "generic",
        source: `<mjml><mj-body><mj-text>${rawtextPayload}</mj-text></mj-body></mjml>`,
      })
    );

    expect({
      hasOnerror: fallbackReport.html.toLowerCase().includes("onerror"),
      hasSafe: fallbackReport.html.includes("Safe"),
      hasScript: fallbackReport.html.toLowerCase().includes("<script"),
      hasTextarea: fallbackReport.html.toLowerCase().includes("<textarea"),
    }).toStrictEqual({
      hasOnerror: false,
      hasSafe: true,
      hasScript: false,
      hasTextarea: false,
    });
  });

  it("neutralizes backtick URLs, enforces a strict raster data: image allowlist, and strips svg/math/animate/set/foreignobject", () => {
    const source = `<div>
      <a href=\`${JS_PROTOCOL}alert(1)\`>Backtick JS</a>
      <a href="data:application/xml,<x/>">XML</a>
      <a href="data:text/xml,<x/>">Text XML</a>
      <a href="data:text/javascript,alert(1)">Data JS</a>
      <a href="data:image/png;base64,iVBORw0KGgo=">Link PNG</a>
      <img src="data:image/svg+xml;base64,PHN2Zz4=" alt="Bad SVG" />
      <img src="data:image/png;base64,iVBORw0KGgo=" alt="Good PNG" />
      <img src="data:image/webp;base64,UklGRh4AAABXRUJQVlA4" alt="Good WEBP" />
      <svg><a href="#"><animate attributeName="href" values="${JS_PROTOCOL}alert(1)"/></a><set attributeName="x" to="1"/><foreignObject><script>alert(2)</script></foreignObject></svg>
      <math><mtext><script>alert(3)</script></mtext></math>
      <p>Keep me</p>
    </div>`;

    const report = expectImported(
      importTemplateSource({
        format: "html",
        platform: "generic",
        source,
      })
    );

    expect({
      hasAnimate: report.html.toLowerCase().includes("<animate"),
      hasAppXml: report.html.includes("data:application/xml"),
      hasDataJs: report.html.includes("data:text/javascript"),
      hasForeignObject: report.html.toLowerCase().includes("<foreignobject"),
      hasGoodPng: report.html.includes(
        'src="data:image/png;base64,iVBORw0KGgo="'
      ),
      hasGoodWebp: report.html.includes(
        'src="data:image/webp;base64,UklGRh4AAABXRUJQVlA4"'
      ),
      hasJs: report.html.toLowerCase().includes(JS_PROTOCOL),
      hasKeep: report.html.includes("<p>Keep me</p>"),
      hasLinkPng: report.html.includes(
        'href="data:image/png;base64,iVBORw0KGgo="'
      ),
      hasMath: report.html.toLowerCase().includes("<math"),
      hasSet: report.html.toLowerCase().includes("<set"),
      hasSvg: report.html.toLowerCase().includes("<svg"),
      hasSvgData: report.html.includes("data:image/svg+xml"),
      hasTextXml: report.html.includes("data:text/xml"),
    }).toStrictEqual({
      hasAnimate: false,
      hasAppXml: false,
      hasDataJs: false,
      hasForeignObject: false,
      hasGoodPng: true,
      hasGoodWebp: true,
      hasJs: false,
      hasKeep: true,
      hasLinkPng: false,
      hasMath: false,
      hasSet: false,
      hasSvg: false,
      hasSvgData: false,
      hasTextXml: false,
    });
  });

  it("runs in linear O(N) time on repeated malformed MSO comments and large MJML documents", () => {
    const msoPayload = `${"<!--[if a]>-->".repeat(16_000)}<p>ok</p>`;
    const mjmlPayload = `<mjml><mj-body>${"<mj-text>a</mj-text>".repeat(15_000)}</mj-body></mjml>`;

    const t0 = Date.now();

    const msoOutcome = importTemplateSource({
      format: "html",
      platform: "generic",
      source: msoPayload,
    });

    const msoMs = Date.now() - t0;

    const t1 = Date.now();

    const mjmlOutcome = importTemplateSource({
      format: "mjml",
      platform: "generic",
      source: mjmlPayload,
    });

    const mjmlMs = Date.now() - t1;

    expect(msoOutcome.ok).toBeTruthy();
    expect(mjmlOutcome.ok).toBeFalsy();
    expect(msoMs).toBeLessThan(MAX_LINEAR_IMPORT_MS);
    expect(mjmlMs).toBeLessThan(MAX_LINEAR_IMPORT_MS);
  });

  it("emits valid Mailquilt Liquid for Klaviyo hyphenated keys, lookup conditions, trim tags, Mailchimp equality quotes, and legacy fallback", () => {
    const klaviyoSource = `<div>
      <p>Color: {{ person|lookup:"favorite-color" }}</p>
      {{- person.first_name -}}
      {%- if person.favorite-color -%}
        <p>Has color</p>
      {%- elsif person|lookup:"vip" == "yes" -%}
        <p>VIP</p>
      {%- elif person|lookup:"tier-level" -%}
        <p>Tier</p>
      {%- endif -%}
      <p>Legacy: {{ first_name | "there" }}</p>
    </div>`;

    const klaviyoReport = expectImported(
      importTemplateSource({
        format: "html",
        platform: "auto",
        source: klaviyoSource,
      })
    );

    expect({
      hasElifConverted: klaviyoReport.html.includes("{%- elsif tier_level -%}"),
      hasFavoriteColor: klaviyoReport.html.includes("{{ favorite_color }}"),
      hasIfFavorite: klaviyoReport.html.includes("{%- if favorite_color -%}"),
      hasLegacyFallback: klaviyoReport.html.includes(
        '{{ first_name | "there" }}'
      ),
      hasTrimOutput: klaviyoReport.html.includes("{{- first_name -}}"),
      hasVipLookup: klaviyoReport.html.includes('{%- elsif vip == "yes" -%}'),
      liquidValid: validateLiquidSyntax(klaviyoReport.html).valid,
      unsupportedWarnings: klaviyoReport.warnings.filter(
        (w) => w.code === "unsupported_tag"
      ),
    }).toStrictEqual({
      hasElifConverted: true,
      hasFavoriteColor: true,
      hasIfFavorite: true,
      hasLegacyFallback: true,
      hasTrimOutput: true,
      hasVipLookup: true,
      liquidValid: true,
      unsupportedWarnings: [],
    });

    const badKlaviyoCond = expectImported(
      importTemplateSource({
        format: "html",
        platform: "klaviyo",
        source: `{% if person|lookup:"bad key!" %}<p>Hi</p>{% endif %}`,
      })
    );

    expect(
      badKlaviyoCond.warnings.some((w) => w.code === "unsupported_tag")
    ).toBeTruthy();

    const mailchimpEq = expectImported(
      importTemplateSource({
        format: "html",
        platform: "mailchimp",
        source:
          '*|IF:FNAME="Alice"|*<p>A</p>*|ELSEIF:FNAME==Bob|*<p>B</p>*|END:IF|*',
      })
    );

    expect({
      hasAlice: mailchimpEq.html.includes('{% if first_name == "Alice" %}'),
      hasBob: mailchimpEq.html.includes('{% elsif first_name == "Bob" %}'),
      liquidValid: validateLiquidSyntax(mailchimpEq.html).valid,
    }).toStrictEqual({
      hasAlice: true,
      hasBob: true,
      liquidValid: true,
    });
  });

  it("avoids double-escaping &amp; in MJML fallback HTML and uses null for absent warning tags", () => {
    const report = expectImported(
      importTemplateSource({
        format: "mjml",
        platform: "generic",
        source: `<mjml><mj-body>
          <mj-image src="https://example.com/hero.png?w=600&amp;h=400" alt="Coffee &amp; Tea" />
          <mj-button href="https://example.com/?a=1&amp;b=2">Read more</mj-button>
        </mj-body></mjml>`,
      })
    );

    expect({
      hasButtonHref: report.html.includes(
        'href="https://example.com/?a=1&amp;b=2"'
      ),
      hasDoubleEscaped: report.html.includes("&amp;amp;"),
      hasImgAlt: report.html.includes('alt="Coffee &amp; Tea"'),
      hasImgSrc: report.html.includes(
        'src="https://example.com/hero.png?w=600&amp;h=400"'
      ),
      fallbackWarningTag: report.warnings.find(
        (w) => w.code === "mjml_fallback_html"
      )?.tag,
    }).toStrictEqual({
      fallbackWarningTag: null,
      hasButtonHref: true,
      hasDoubleEscaped: false,
      hasImgAlt: true,
      hasImgSrc: true,
    });
  });

  it("rejects empty, NUL-containing, invalid MJML, script-only, and oversized sources", () => {
    expect({
      empty: importTemplateSource({ format: "html", source: "   " }).ok,
      invalidMjml: importTemplateSource({
        format: "mjml",
        source: "<html><body>Not MJML</body></html>",
      }).ok,
      nulChar: importTemplateSource({ format: "html", source: "<p>Hi\0</p>" })
        .ok,
      oversizedHtml: importTemplateSource({
        format: "html",
        source: `<p>${"x".repeat(MAX_CAMPAIGN_HTML_BYTES + 10)}</p>`,
      }).ok,
      oversizedMjml: importTemplateSource({
        format: "mjml",
        source: `<mjml><mj-body>${"x".repeat(MAX_TEMPLATE_SOURCE_BYTES + 10)}</mj-body></mjml>`,
      }).ok,
      scriptOnly: importTemplateSource({
        format: "html",
        source: "<script>alert(1)</script>",
      }).ok,
    }).toStrictEqual({
      empty: false,
      invalidMjml: false,
      nulChar: false,
      oversizedHtml: false,
      oversizedMjml: false,
      scriptOnly: false,
    });
  });

  it("strips malformed MSO headers with --, detects uppercase CDN schemes, and preserves quoted delimiters in Klaviyo tags", () => {
    const msoReport = expectImported(
      importTemplateSource({
        format: "html",
        platform: "generic",
        source:
          '<!--[if gte mso 9--]><script>alert(1)</script><![endif]--><p>Safe</p><img src="HTTPS://mcusercontent.com/org1/hero.png" alt="Hero">',
      })
    );

    expect(msoReport.html).not.toContain("<!--[if gte mso 9--]");
    expect(msoReport.html).not.toContain("<script");
    expect(msoReport.externalImageCount).toBe(1);

    const klaviyoReport = expectImported(
      importTemplateSource({
        format: "html",
        platform: "klaviyo",
        source: '<p>{{ person.first_name | default: "a}}b" }}</p>',
      })
    );

    expect(klaviyoReport.html).toContain('{{ first_name | default: "a}}b" }}');
  });
});
