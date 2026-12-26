import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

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
});
