import { assert, describe, it } from "@effect/vitest";
import { Exit, Option, Schema } from "effect";

import {
  buildArchiveRssXml,
  CampaignArchiveSlug,
  deriveCampaignArchiveSlug,
  escapeXml,
  PublicArchiveSlug,
  renderArchivedCampaignContent,
  RESERVED_ARCHIVE_SLUGS,
  scrubArchivedEmailHtml,
} from "./public-archive.ts";

const decodeOrgSlug = Schema.decodeUnknownOption(PublicArchiveSlug);
const decodeCampaignSlug = Schema.decodeUnknownOption(CampaignArchiveSlug);

describe("public web archive domain helpers", () => {
  it("validates organization archive slugs and rejects reserved route names", () => {
    assert.isTrue(Option.isSome(decodeOrgSlug("acme-dispatch")));
    assert.isTrue(Option.isSome(decodeOrgSlug("a1b")));
    assert.isTrue(Option.isNone(decodeOrgSlug("ab")));
    assert.isTrue(Option.isNone(decodeOrgSlug("Acme-Dispatch")));
    assert.isTrue(Option.isNone(decodeOrgSlug("-acme")));
    assert.isTrue(Option.isNone(decodeOrgSlug("acme-")));
    assert.isTrue(Option.isNone(decodeOrgSlug("acme_dispatch")));

    for (const reserved of [
      "api",
      "admin",
      "auth",
      "setup",
      "health",
      "mcp",
      "archive",
      "public",
      "static",
      "assets",
    ]) {
      assert.isTrue(RESERVED_ARCHIVE_SLUGS.has(reserved));
      assert.isTrue(
        Option.isNone(decodeOrgSlug(reserved)),
        `Expected reserved slug "${reserved}" to be rejected`
      );
    }

    assert.isTrue(Option.isSome(decodeCampaignSlug("spring-issue-01")));
    assert.isTrue(Option.isNone(decodeCampaignSlug("body")));
    assert.isTrue(Option.isNone(decodeCampaignSlug("rss")));
  });

  it("derives valid deterministic campaign archive slugs", () => {
    const derived = deriveCampaignArchiveSlug(
      "Spring 2026: Fresh Roasts & Notes!",
      "cmp_01h455vb4pex5vsknk084sn02q"
    );

    assert.isTrue(Option.isSome(decodeCampaignSlug(derived)));
    assert.strictEqual(
      derived,
      deriveCampaignArchiveSlug(
        "Spring 2026: Fresh Roasts & Notes!",
        "cmp_01h455vb4pex5vsknk084sn02q"
      )
    );

    const symbolsOnly = deriveCampaignArchiveSlug(
      "!!!",
      "cmp_01h455vb4pex5vsknk084sn02q"
    );

    assert.isTrue(Option.isSome(decodeCampaignSlug(symbolsOnly)));

    const longSubject =
      "quarterly product roundup and engineering deep dive notes for subscribers";

    const longDerived = deriveCampaignArchiveSlug(
      longSubject,
      "cmp_01h455vb4pex5vsknk084sn02q"
    );

    assert.strictEqual(longDerived.length, 63);
    assert.isTrue(Option.isSome(decodeCampaignSlug(longDerived)));
    assert.match(longDerived, /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/u);

    const sixtyThree = "a".repeat(63);
    const sixtyFour = "a".repeat(64);

    assert.isTrue(Option.isSome(decodeOrgSlug(sixtyThree)));
    assert.isTrue(Option.isSome(decodeCampaignSlug(sixtyThree)));

    const orgTooLong = Schema.decodeUnknownExit(PublicArchiveSlug)(sixtyFour);
    const cmpTooLong = Schema.decodeUnknownExit(CampaignArchiveSlug)(sixtyFour);

    if (Exit.isFailure(orgTooLong)) {
      assert.include(String(orgTooLong.cause), "at most 63");
    } else {
      assert.fail("Expected 64-character organization archive slug to fail");
    }

    if (Exit.isFailure(cmpTooLong)) {
      assert.include(String(cmpTooLong.cause), "at most 63");
    } else {
      assert.fail("Expected 64-character campaign archive slug to fail");
    }
  });

  it("strips scripts, event handlers, dangerous URLs, and tracking/recipient links while keeping safe content", () => {
    const dirty = [
      "<p>Hello {{ first_name | default: 'reader' }} ({{ email }})!</p>",
      '<script>alert("xss")</script>',
      '<img src="/t/o?token=secret_open_tok" width="1" height="1">',
      '<img src="data:image/png;base64,iVBORw0KGgo=" onerror="alert(1)" alt="logo">',
      '<a href="javascript:alert(2)" onclick="steal()">Click</a>',
      '<a href="/t/c?token=secret_click_tok">Tracked</a>',
      '<a href="/unsubscribe?token=secret_unsub_tok">Unsubscribe</a>',
      '<iframe src="https://evil.example/frame"></iframe>',
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
    ].join("");

    const rendered = renderArchivedCampaignContent({
      html: dirty,
      preheader: "Welcome {{ first_name | default: 'friend' }}",
      subject: "Weekly Dispatch for {{ email }}",
    });

    assert.strictEqual(rendered.subject, "Weekly Dispatch for");
    assert.strictEqual(rendered.excerpt, "Welcome friend");
    assert.include(rendered.html, "Hello reader ()!");
    assert.notInclude(rendered.html.toLowerCase(), "<script");
    assert.notInclude(rendered.html.toLowerCase(), "<iframe");
    assert.notInclude(rendered.html.toLowerCase(), "onerror");
    assert.notInclude(rendered.html.toLowerCase(), "onclick");
    assert.notInclude(rendered.html.toLowerCase(), `${"java"}script:`);
    assert.notInclude(rendered.html, "/t/o");
    assert.notInclude(rendered.html, "/t/c");
    assert.notInclude(rendered.html, "/unsubscribe");
    assert.include(rendered.html, "data:image/png;base64,iVBORw0KGgo=");
    assert.notInclude(rendered.html.toLowerCase(), "http-equiv");

    const nested = scrubArchivedEmailHtml(
      "<scr<script>ipt>alert(1)</script><p>Safe</p>"
    );

    assert.notInclude(nested.toLowerCase(), "<script");
    assert.include(nested, "<p>Safe</p>");
  });

  it("blocks HTML5 comment closers, backtick/entity URLs, active SVG/Math/form/base/embed/object tags, and protocol-relative tracking URLs", () => {
    const adversarial = [
      "<!--><script>alert('c1')</script><!-- -->",
      "<!---><script>alert('c2')</script><!-- -->",
      "<!-- ok --!><script>alert('c3')</script><!-- -->",
      '<base href="https://evil.example/">',
      '<link rel="stylesheet" href="https://evil.example/track.css">',
      '<meta http-equiv="&#114;efresh" content="0;url=https://evil.example">',
      '<form action="https://evil.example"><input name="x"></form>',
      '<object data="https://evil.example/a.swf"></object>',
      '<embed src="https://evil.example/a.swf">',
      '<svg><animate attributeName="href" values="javascript:alert(1)"></animate></svg>',
      "<math><mtext><script>alert(1)</script></mtext></math>",
      "<a href=`javascript:alert(3)`>Backtick</a>",
      '<a href="&#x6a;avascript:alert(4)">Entity</a>',
      '<a href="//track.example/t/c?token=proto_click">ProtoClick</a>',
      '<img src="//track.example/t/o?token=proto_open" alt="">',
      '<a href="/onboarding-unsubscribe?token=onboard_tok">Onboarding</a>',
      '<a href="/preferences?token=pref_tok">Prefs</a>',
      '<a href="/confirm?token=confirm_tok">Confirm</a>',
      '<a href="https://example.org/read">Read online</a>',
    ].join("");

    const scrubbed = scrubArchivedEmailHtml(adversarial);
    const lower = scrubbed.toLowerCase();

    assert.notInclude(lower, "<script");
    assert.notInclude(lower, "<base");
    assert.notInclude(lower, "<link");
    assert.notInclude(lower, "http-equiv");
    assert.notInclude(lower, "<form");
    assert.notInclude(lower, "<object");
    assert.notInclude(lower, "<embed");
    assert.notInclude(lower, "<svg");
    assert.notInclude(lower, "<animate");
    assert.notInclude(lower, "<math");
    assert.notInclude(lower, `${"java"}script:`);
    assert.notInclude(scrubbed, "proto_click");
    assert.notInclude(scrubbed, "proto_open");
    assert.notInclude(scrubbed, "onboard_tok");
    assert.notInclude(scrubbed, "pref_tok");
    assert.notInclude(scrubbed, "confirm_tok");
    assert.include(
      scrubbed,
      '<a href="https://example.org/read" target="_blank" rel="noopener noreferrer">Read online</a>'
    );
  });

  it("blocks HTML5 RAWTEXT/RCDATA comment smuggling and strips textarea, title, xmp, noembed, noframes, and noscript", () => {
    const rawtextSmuggling = [
      '<style>/* <!-- */</style><meta http-equiv="refresh" content="0;url=https://evil.example"> --></style>',
      '<style/>/* <!-- */</style><script>alert("style-selfclose")</script></style>',
      '<style><!-- </STYLE ><img src="/t/o?token=style_open" alt="">--></style>',
      '<style><!-- </style><a href="/unsubscribe?token=style_unsub">Unsub</a>--></style>',
      '<style><!-- </style><p onmouseover="alert(1)">Hover</p>--></style>',
      '<textarea><!--</textarea><script>alert("ta")</script>--></textarea>',
      '<title><!--</title><script>alert("ti")</script>--></title>',
      '<xmp><!--</xmp><script>alert("xmp")</script>--></xmp>',
      '<noembed><!--</noembed><img src="x" onerror="alert(1)">--></noembed>',
      '<noframes><!--</noframes><script>alert("nf")</script>--></noframes>',
      '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
      "<p>Safe body</p>",
    ].join("");

    const scrubbed = scrubArchivedEmailHtml(rawtextSmuggling);
    const lower = scrubbed.toLowerCase();

    assert.notInclude(lower, "<textarea");
    assert.notInclude(lower, "<title");
    assert.notInclude(lower, "<xmp");
    assert.notInclude(lower, "<noembed");
    assert.notInclude(lower, "<noframes");
    assert.notInclude(lower, "<noscript");
    assert.notInclude(lower, "<script");
    assert.notInclude(lower, "http-equiv");
    assert.notInclude(lower, "onerror");
    assert.notInclude(lower, "onmouseover");
    assert.notInclude(scrubbed, "style_open");
    assert.notInclude(scrubbed, "style_unsub");
    assert.include(scrubbed, "<p>Safe body</p>");
  });

  it("sanitizes opening tags longer than 16 KiB and fails closed on unclosed opening tags", () => {
    const pad = "x".repeat(17_000);

    const oversized = [
      `<meta data-pad="${pad}" http-equiv="refresh" content="0;url=https://evil.example">`,
      `<script data-pad="${pad}">alert("big-script")</script>`,
      `<a data-pad="${pad}" href="/unsubscribe?token=big_unsub">Unsub</a>`,
      `<img data-pad="${pad}" src="/t/o?token=big_open" alt="px">`,
      "<p>After oversized</p>",
    ].join("");

    const scrubbed = scrubArchivedEmailHtml(oversized);
    const lower = scrubbed.toLowerCase();

    assert.notInclude(lower, "http-equiv");
    assert.notInclude(lower, "<script");
    assert.notInclude(lower, "big-script");
    assert.notInclude(scrubbed, "big_unsub");
    assert.notInclude(scrubbed, "big_open");
    assert.include(scrubbed, "<p>After oversized</p>");

    const unclosed = scrubArchivedEmailHtml(
      '<meta http-equiv="refresh" content="0;url=https://evil.example'
    );

    assert.notInclude(unclosed.toLowerCase(), "<meta");
    assert.include(unclosed, "&lt;meta");

    const unclosedBeforeScript = scrubArchivedEmailHtml(
      '<a title="unclosed><script>alert(1)</script>'
    );

    assert.notInclude(unclosedBeforeScript.toLowerCase(), "<script");
    assert.include(unclosedBeforeScript, "&lt;a");
  });

  it("escapes XML entities and strips illegal XML 1.0 control characters in RSS 2.0", () => {
    assert.strictEqual(
      escapeXml(
        `A & B <tag> ]]> "quoted" 'single'\u0000\u0008\u000B\u000C\u000E\u001F\uD800`
      ),
      "A &amp; B &lt;tag&gt; ]]&gt; &quot;quoted&quot; &apos;single&apos;"
    );

    const xml = buildArchiveRssXml({
      archiveUrl: "https://mail.example/archive/acme",
      description: `Notes & <updates>\u0007`,
      feedUrl: "https://mail.example/archive/acme/rss.xml",
      items: [
        {
          description: `Summary with <script>alert(1)</script> & "quotes"`,
          link: "https://mail.example/archive/acme/issue-one",
          publishedAt: new Date("2026-04-01T12:00:00.000Z"),
          title: `Issue #1: Coffee & <Tea>`,
        },
      ],
      language: "en",
      title: `Acme <Dispatch> & Co`,
    });

    assert.include(xml, '<?xml version="1.0" encoding="UTF-8"?>');
    assert.include(xml, "<title>Acme &lt;Dispatch&gt; &amp; Co</title>");
    assert.include(
      xml,
      "<description>Notes &amp; &lt;updates&gt;</description>"
    );
    assert.include(xml, "<title>Issue #1: Coffee &amp; &lt;Tea&gt;</title>");
    assert.notInclude(xml, "<script>");
    assert.notInclude(xml, "\u0007");
  });

  it("blocks backtick attribute hiding and stays linear on repeated malformed tags", () => {
    const backtickHtml = [
      '<a title=`foo href="javascript:alert(1)"`>click</a>',
      '<img alt=`x src="/t/o?token=secret" onerror="alert(1)"`>',
      '<meta name=`x http-equiv="refresh" content="0;url=https://evil.example"`>',
      "<p>Safe</p>",
    ].join("");

    const scrubbedBackticks = scrubArchivedEmailHtml(backtickHtml);

    assert.notInclude(scrubbedBackticks.toLowerCase(), "alert(1)");
    assert.notInclude(scrubbedBackticks.toLowerCase(), "onerror");
    assert.notInclude(scrubbedBackticks.toLowerCase(), "/t/o");
    assert.notInclude(scrubbedBackticks.toLowerCase(), "http-equiv");
    assert.include(scrubbedBackticks, "<p>Safe</p>");

    const repeatedQuotes = '<a b="'.repeat(20_000);
    const repeatedOpens = `${"<a ".repeat(20_000)}>`;
    const scrubbedQuotes = scrubArchivedEmailHtml(repeatedQuotes);
    const scrubbedOpens = scrubArchivedEmailHtml(repeatedOpens);

    assert.isFalse(scrubbedQuotes.includes("<a"));
    assert.isTrue(scrubbedQuotes.startsWith("&lt;a"));
    assert.isTrue(scrubbedOpens.endsWith("<a >"));
    assert.isFalse(scrubbedOpens.slice(0, -4).includes("<a"));
    assert.isTrue(scrubbedOpens.startsWith("&lt;a"));
  });

  it("scrubs normalized/percent-encoded relative tracking URLs, ping attributes, and style url() values", () => {
    const html = [
      '<a href="/a/../t/c?token=dot">Dot</a>',
      '<a href="/./t/c?token=cur">Cur</a>',
      '<a href="/t/\tc?token=tab">Tab</a>',
      '<a href="/%74/c?token=pct">Pct</a>',
      '<a href="https://example.org/post" ping="/t/c?token=ping">Ping</a>',
      "<div style=\"color:red;background:url(/t/o?token=css_open);background-image:url('javascript:alert(1)')\">Box</div>",
      '<p style="background:url(https://cdn.example.org/bg.png)">SafeBg</p>',
    ].join("");

    const scrubbed = scrubArchivedEmailHtml(html);

    assert.notInclude(scrubbed, "token=dot");
    assert.notInclude(scrubbed, "token=cur");
    assert.notInclude(scrubbed, "token=tab");
    assert.notInclude(scrubbed, "token=pct");
    assert.notInclude(scrubbed, "ping=");
    assert.notInclude(scrubbed, "css_open");
    assert.notInclude(scrubbed.toLowerCase(), `${"java"}script:`);
    assert.include(scrubbed, "color:red");
    assert.include(scrubbed, "https://cdn.example.org/bg.png");
  });

  it("strips /reconfirm, /proof, and /report recipient or share links from archived campaign HTML", () => {
    const html = [
      '<a href="/reconfirm?token=rc_tok_1">Reconfirm relative</a>',
      '<a href="https://pages.example.org/reconfirm?token=rc_tok_2">Reconfirm absolute</a>',
      '<a href="/proof/proof_tok_1">Proof relative</a>',
      '<a href="https://pages.example.org/proof/proof_tok_2/comments">Proof absolute</a>',
      '<a href="/report/report_tok_1">Report relative</a>',
      '<a href="https://pages.example.org/report/report_tok_2">Report absolute</a>',
      '<a href="https://example.org/article">Keep article</a>',
    ].join("");

    const scrubbed = scrubArchivedEmailHtml(html);

    for (const stripped of [
      "rc_tok_1",
      "rc_tok_2",
      "proof_tok_1",
      "proof_tok_2",
      "report_tok_1",
      "report_tok_2",
      "/reconfirm",
      "/proof/",
      "/report/",
    ]) {
      assert.notInclude(scrubbed, stripped);
    }

    assert.include(scrubbed, 'href="https://example.org/article"');
  });

  it("absolutizes uploaded /images/... src attributes against publicPagesOrigin for sandboxed archive iframes", () => {
    const html = [
      '<img src="/images/org_1/logo_1" alt="Logo">',
      '<img src="https://cdn.example.org/photo.png" alt="Photo">',
      '<img src="/images/org_1/../secret" alt="Traversal">',
    ].join("");

    const scrubbed = scrubArchivedEmailHtml(html, {
      publicPagesOrigin: "https://pages.example.org",
    });

    assert.include(
      scrubbed,
      'src="https://pages.example.org/images/org_1/logo_1"'
    );
    assert.include(scrubbed, 'src="https://cdn.example.org/photo.png"');
    assert.notInclude(scrubbed, 'src="/images/');
    assert.notInclude(scrubbed, "secret");
  });
});
