import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  renderMergeTagsHtml,
} from "@repo/domain";
import { Effect, Layer, Redacted } from "effect";

import { PublicPagesUrl } from "./public-pages-url.ts";
import { PublicUrl } from "./public-url.ts";
import { SignedTokens, signedTokensLayer } from "./signed-tokens.ts";
import {
  clickTrackingUrl,
  injectOpenPixel,
  MAX_TRACKABLE_URL_LENGTH,
  openTrackingUrl,
  parseTrackableUrl,
  rewriteLinksForTracking,
  signClickToken,
  signOpenToken,
  trackingOriginFor,
  verifyClickToken,
  verifyOpenToken,
} from "./tracking.ts";

const TEST_KEYS = Redacted.make(
  "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
);

const TEST_PUBLIC_URL = "https://mail.example.com";

const TestLayer = Layer.mergeAll(
  signedTokensLayer(TEST_KEYS),
  Layer.succeed(PublicUrl, { origin: TEST_PUBLIC_URL }),
  Layer.succeed(PublicPagesUrl, {
    origin: TEST_PUBLIC_URL,
    separateDomain: false,
  })
);

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02r");

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02s");

const TARGET = {
  campaignId: CAMPAIGN_ID,
  contactId: CONTACT_ID,
  organizationId: ORG_ID,
} as const;

const JS_ALERT_URL = ["javascript", "alert(1)"].join(":");

const JS_VOID_URL = ["javascript", "void(0)"].join(":");

describe("trackable URL validation", () => {
  it("accepts absolute http and https URLs", () => {
    assert.strictEqual(
      parseTrackableUrl("https://example.com/path?a=1&b=2#top"),
      "https://example.com/path?a=1&b=2#top"
    );
    assert.strictEqual(
      parseTrackableUrl("  HTTP://EXAMPLE.COM/news  "),
      "http://example.com/news"
    );
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
    ["javascript scheme", JS_ALERT_URL],
    ["data scheme", "data:text/html,<script>alert(1)</script>"],
    ["vbscript scheme", "vbscript:msgbox(1)"],
    ["mailto link", "mailto:hello@example.com"],
    ["tel link", "tel:+15551234567"],
    ["fragment only", "#section"],
    ["protocol-relative URL", "//evil.example/phish"],
    ["relative path", "/dashboard/campaigns"],
    ["embedded newline", "https://example.com/a\r\nSet-Cookie: x=1"],
    ["embedded null byte", "https://example.com/a\u0000b"],
    [
      "over max length",
      `https://example.com/${"a".repeat(MAX_TRACKABLE_URL_LENGTH)}`,
    ],
    [
      "percent-encoded over max length",
      `https://example.com/${"界".repeat(500)}`,
    ],
  ])("rejects %s", (_label, candidate) => {
    assert.isNull(parseTrackableUrl(candidate));
  });
});

describe(trackingOriginFor, () => {
  it.effect(
    "prefers trackingDomain when set and falls back to PublicPagesUrl (PUBLIC_PAGES_URL)",
    () =>
      Effect.gen(function* testTrackingOrigin() {
        const custom = yield* trackingOriginFor("track.acme.example");
        assert.strictEqual(custom, "https://track.acme.example");

        const fallback = yield* trackingOriginFor(null);
        assert.strictEqual(fallback, "https://pages.mail.example.com");
      }).pipe(
        Effect.provide(
          Layer.succeed(PublicPagesUrl, {
            origin: "https://pages.mail.example.com",
            separateDomain: true,
          })
        )
      )
  );
});

describe("signed open and click tokens", () => {
  it.effect(
    "signs and verifies open tokens, rejecting tampering and wrong purposes",
    () =>
      Effect.gen(function* testOpenTokens() {
        const token = yield* signOpenToken(TARGET);
        const verified = yield* verifyOpenToken(token);

        assert.deepStrictEqual(verified, TARGET);

        const tagStart = token.lastIndexOf(".") + 1;
        const tampered = `${token.slice(0, tagStart)}${token[tagStart] === "a" ? "b" : "a"}${token.slice(tagStart + 1)}`;

        const tamperedError = yield* verifyOpenToken(tampered).pipe(
          Effect.flip
        );

        assert.strictEqual(tamperedError._tag, "InvalidToken");

        const clickToken = yield* signClickToken({
          ...TARGET,
          url: "https://example.com/article",
        });

        const wrongPurpose = yield* verifyOpenToken(clickToken).pipe(
          Effect.flip
        );

        assert.strictEqual(wrongPurpose._tag, "InvalidToken");
      }).pipe(Effect.provide(TestLayer))
  );

  it.effect(
    "signs and verifies click tokens, rejecting tampered tokens, wrong purposes, and non-http URLs",
    () =>
      Effect.gen(function* testClickTokens() {
        const destination = "https://example.com/promo?utm_source=email&id=42";
        const token = yield* signClickToken({ ...TARGET, url: destination });
        const verified = yield* verifyClickToken(token);

        assert.deepStrictEqual(verified, { ...TARGET, url: destination });

        const tagStart = token.lastIndexOf(".") + 1;
        const tampered = `${token.slice(0, tagStart)}${token[tagStart] === "a" ? "b" : "a"}${token.slice(tagStart + 1)}`;

        const tamperedError = yield* verifyClickToken(tampered).pipe(
          Effect.flip
        );

        assert.strictEqual(tamperedError._tag, "InvalidToken");

        const openToken = yield* signOpenToken(TARGET);

        const wrongPurpose = yield* verifyClickToken(openToken).pipe(
          Effect.flip
        );

        assert.strictEqual(wrongPurpose._tag, "InvalidToken");

        const badSign = yield* signClickToken({
          ...TARGET,
          url: JS_ALERT_URL,
        }).pipe(Effect.flip);

        assert.strictEqual(badSign._tag, "InvalidToken");

        const tokens = yield* SignedTokens;

        for (const dangerous of [
          JS_ALERT_URL,
          "data:text/html,hi",
          "//evil.example/redirect",
        ]) {
          const forged = yield* tokens.sign(
            "track-click",
            JSON.stringify([ORG_ID, CAMPAIGN_ID, CONTACT_ID, dangerous])
          );

          const rejected = yield* verifyClickToken(forged).pipe(Effect.flip);

          assert.strictEqual(rejected._tag, "InvalidToken");
        }
      }).pipe(Effect.provide(TestLayer))
  );

  it.effect(
    "uses custom trackingDomain when set and falls back to PublicUrl",
    () =>
      Effect.gen(function* testOrigins() {
        const defaultOpen = yield* openTrackingUrl(TARGET, null);
        const customOpen = yield* openTrackingUrl(TARGET, "track.acme.example");

        const defaultClick = yield* clickTrackingUrl(
          { ...TARGET, url: "https://example.com" },
          null
        );

        const customClick = yield* clickTrackingUrl(
          { ...TARGET, url: "https://example.com" },
          "track.acme.example"
        );

        assert.isTrue(defaultOpen.startsWith(`${TEST_PUBLIC_URL}/t/o?token=`));
        assert.isTrue(
          customOpen.startsWith("https://track.acme.example/t/o?token=")
        );
        assert.isTrue(defaultClick.startsWith(`${TEST_PUBLIC_URL}/t/c?token=`));
        assert.isTrue(
          customClick.startsWith("https://track.acme.example/t/c?token=")
        );
      }).pipe(Effect.provide(TestLayer))
  );
});

describe("HTML link rewriting and open pixel injection", () => {
  it.effect(
    "rewrites trackable links while preserving mailto, tel, anchors, comments, and Mailquilt links",
    () =>
      Effect.gen(function* testRewrite() {
        const html = [
          "<html><body>",
          '<p><a href="https://example.com/a?x=1&amp;y=2">Read more</a></p>',
          '<p><a href="https://shop.example/buy?sku=1&#38;coupon=SAVE">Numeric entity</a></p>',
          '<p><a data-href="https://placeholder.example" href="https://shop.example/real">Prefixed attr</a></p>',
          `<p><a href="https://example.com/${"界".repeat(500)}">Too long encoded</a></p>`,
          "<p><A HREF='http://blog.example.org/post'>Blog</A></p>",
          "<p><a href=https://example.com/unquoted>Unquoted</a></p>",
          '<p><a href="mailto:hi@example.com">Email us</a></p>',
          '<p><a href="tel:+15551234567">Call us</a></p>',
          '<p><a href="#top">Back to top</a></p>',
          `<p><a href="${JS_VOID_URL}">Ignore JS</a></p>`,
          '<p><a href="//protocol-relative.example/x">Ignore protocol-relative</a></p>',
          `<p><a href="${TEST_PUBLIC_URL}/unsubscribe?token=abc">Unsubscribe</a></p>`,
          `<p><a href="${TEST_PUBLIC_URL}/preferences?token=abc">Preferences</a></p>`,
          `<p><a href="${TEST_PUBLIC_URL}/confirm?token=abc">Confirm</a></p>`,
          '<!-- <a href="https://commented.example.com">Hidden</a> -->',
          "<article>Not an anchor</article>",
          "</body></html>",
        ].join("\n");

        const rewritten = yield* rewriteLinksForTracking(html, {
          ...TARGET,
          trackingDomain: "track.acme.example",
        });

        const trackedMatches = [
          ...rewritten.matchAll(
            /href="(?<tracked>https:\/\/track\.acme\.example\/t\/c\?token=[^"]+)"/gu
          ),
        ];

        assert.strictEqual(trackedMatches.length, 5);

        const decodedDestinations: string[] = [];

        for (const match of trackedMatches) {
          const url = match.groups?.tracked ?? "";

          const token = url.slice(
            "https://track.acme.example/t/c?token=".length
          );

          const verified = yield* verifyClickToken(token);

          decodedDestinations.push(verified.url);
        }

        assert.deepStrictEqual(decodedDestinations, [
          "https://example.com/a?x=1&y=2",
          "https://shop.example/buy?sku=1&coupon=SAVE",
          "https://shop.example/real",
          "http://blog.example.org/post",
          "https://example.com/unquoted",
        ]);

        assert.include(rewritten, 'data-href="https://placeholder.example"');
        assert.include(
          rewritten,
          `href="https://example.com/${"界".repeat(500)}"`
        );

        assert.include(rewritten, 'href="mailto:hi@example.com"');
        assert.include(rewritten, 'href="tel:+15551234567"');
        assert.include(rewritten, 'href="#top"');
        assert.include(rewritten, `href="${JS_VOID_URL}"`);
        assert.include(rewritten, 'href="//protocol-relative.example/x"');
        assert.include(
          rewritten,
          `href="${TEST_PUBLIC_URL}/unsubscribe?token=abc"`
        );
        assert.include(
          rewritten,
          `href="${TEST_PUBLIC_URL}/preferences?token=abc"`
        );
        assert.include(
          rewritten,
          `href="${TEST_PUBLIC_URL}/confirm?token=abc"`
        );
        assert.include(
          rewritten,
          '<!-- <a href="https://commented.example.com">Hidden</a> -->'
        );
      }).pipe(Effect.provide(TestLayer))
  );

  it.effect(
    "tokenizes anchor tags across quoted > characters, adversarial preceding attributes, and HTML5 comments",
    () =>
      Effect.gen(function* testTokenizedRewrite() {
        const merged = renderMergeTagsHtml(
          [
            '<p><a title="1 > 0" href="https://good.example/gt">Double-quoted gt</a></p>',
            `<p><a title='1 > 0' href='https://good.example/sq-gt'>Single-quoted gt</a></p>`,
            `<p><a title="{{ name }}" href="https://good.example/merged">Merged attr</a></p>`,
            `<p><a title="{{ quoted_attack }}" href="https://good.example/quoted">Quoted attack</a></p>`,
            '<p><div title="<a href=\'https://fake.example/inside-div\'>"></div><a href="https://good.example/after-div">Real</a></p>',
            '<!-- <a href="https://commented.example/bang">Hidden</a> --!><a href="https://good.example/after-bang">After bang</a>',
            '<!--><a href="https://good.example/after-empty-comment">After empty comment</a>',
            '<!---><a href="https://good.example/after-dash-comment">After dash comment</a>',
          ].join("\n"),
          {
            fields: {
              name: "For a href=https://a.example href=https://evil.example x=",
              quoted_attack: 'foo" href="https://evil.example',
            },
          }
        );

        const rewritten = yield* rewriteLinksForTracking(merged, {
          ...TARGET,
          trackingDomain: "track.acme.example",
        });

        const trackedMatches = [
          ...rewritten.matchAll(
            /href="(?<tracked>https:\/\/track\.acme\.example\/t\/c\?token=[^"]+)"/gu
          ),
        ];

        assert.strictEqual(trackedMatches.length, 8);

        const decodedDestinations: string[] = [];

        for (const match of trackedMatches) {
          const url = match.groups?.tracked ?? "";

          const token = url.slice(
            "https://track.acme.example/t/c?token=".length
          );

          const verified = yield* verifyClickToken(token);

          decodedDestinations.push(verified.url);
        }

        assert.deepStrictEqual(decodedDestinations, [
          "https://good.example/gt",
          "https://good.example/sq-gt",
          "https://good.example/merged",
          "https://good.example/quoted",
          "https://good.example/after-div",
          "https://good.example/after-bang",
          "https://good.example/after-empty-comment",
          "https://good.example/after-dash-comment",
        ]);

        assert.include(
          rewritten,
          'title="For a href=https://a.example href=https://evil.example x="'
        );
        assert.include(
          rewritten,
          'title="foo&quot; href=&quot;https://evil.example"'
        );
        assert.include(
          rewritten,
          `title="<a href='https://fake.example/inside-div'>"`
        );
        assert.include(
          rewritten,
          '<!-- <a href="https://commented.example/bang">Hidden</a> --!>'
        );
      }).pipe(Effect.provide(TestLayer))
  );

  it("injects the 1x1 pixel before the last real </body>, ignoring commented </body>", () => {
    const pixelUrl = "https://track.acme.example/t/o?token=1.abc.def";

    const withBody = "<html><body><p>Hello</p><!-- </body> --></body></html>";

    const injected = injectOpenPixel(withBody, pixelUrl);

    assert.isTrue(
      injected.endsWith(
        `<img src="${pixelUrl}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;margin:0;padding:0;overflow:hidden" /></body></html>`
      )
    );

    for (const template of [
      "<html><body><p>Hello</p><!-- </body> --!></body></html>",
      "<html><body><p>Hello</p><!--></body></html>",
      "<html><body><p>Hello</p><!---></body></html>",
    ]) {
      const result = injectOpenPixel(template, pixelUrl);

      assert.isTrue(
        result.endsWith(
          `<img src="${pixelUrl}" alt="" width="1" height="1" style="display:block;width:1px;height:1px;border:0;margin:0;padding:0;overflow:hidden" /></body></html>`
        )
      );
    }

    const withoutBody = "<p>Hello</p>";
    const appended = injectOpenPixel(withoutBody, pixelUrl);

    assert.isTrue(appended.startsWith("<p>Hello</p><img src="));
  });
});
