import { assert, describe, it, vi } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  renderMergeTagsHtml,
  StepIdSchema,
  UserIdSchema,
} from "@repo/domain";
import {
  DateTime,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { Automations } from "../automations/automations-port.ts";
import { InstanceAdmin } from "../instance/instance-admin.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import {
  suspendOrganization,
  unsuspendOrganization,
} from "../organizations/organization-suspension.ts";
import {
  Organizations,
  updateTrackingDomain,
} from "../organizations/organizations.ts";
import { SecurityEvents } from "../organizations/security-events.ts";
import { Queue } from "../queue/queue.ts";
import { SignedTokens, signedTokensLayer } from "../security/signed-tokens.ts";
import {
  TrackingDomainCache,
  trackingDomainCacheLayer,
} from "./tracking-domain-cache.ts";
import { TrackingDomainConfig } from "./tracking-domain-config.ts";
import { isTlsDomainAllowed } from "./tracking-domain.ts";
import {
  makeTrackingRecorderBatchedLayer,
  TrackingRecorder,
} from "./tracking-recorder.ts";
import {
  clickTrackingUrl,
  injectOpenPixel,
  isTrackingHostAllowed,
  MAX_TRACKABLE_URL_LENGTH,
  openTrackingUrl,
  parseTrackableUrl,
  rewriteLinksForTracking,
  signClickToken,
  signOpenToken,
  TrackingEvents,
  trackingOriginFor,
  verifyClickToken,
  verifyOpenToken,
} from "./tracking.ts";
import type { RecordedTrackingEvent, TrackingEventInput } from "./tracking.ts";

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

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02z"
);

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02r");

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02s");

const AUTOMATION_RUN_ID = AutomationRunIdSchema.make(
  "aur_01h455vb4pex5vsknk084sn02t"
);

const STEP_ID = StepIdSchema.make("step_send_1");

const TARGET = {
  campaignId: CAMPAIGN_ID,
  contactId: CONTACT_ID,
  organizationId: ORG_ID,
} as const;

const AUTOMATION_TARGET = {
  automationRunId: AUTOMATION_RUN_ID,
  automationStepId: STEP_ID,
  contactId: CONTACT_ID,
  organizationId: ORG_ID,
} as const;

const JS_ALERT_URL = ["javascript", "alert(1)"].join(":");

const JS_VOID_URL = ["javascript", "void(0)"].join(":");

const unused = () => Effect.die("unused in tracking test");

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
    "parses click token JSON only once for both Campaign and Automation targets and rejects malformed payloads",
    () =>
      Effect.gen(function* testSingleParseClickTokens() {
        const destination = "https://example.com/landing?ref=1";

        const campaignToken = yield* signClickToken({
          ...TARGET,
          url: destination,
        });

        const automationToken = yield* signClickToken({
          ...AUTOMATION_TARGET,
          url: destination,
        });

        const parseSpy = vi.spyOn(JSON, "parse");

        try {
          const verifiedCampaign = yield* verifyClickToken(campaignToken);

          assert.deepStrictEqual(verifiedCampaign, {
            ...TARGET,
            url: destination,
          });
          assert.strictEqual(parseSpy.mock.calls.length, 1);

          parseSpy.mockClear();

          const verifiedAutomation = yield* verifyClickToken(automationToken);

          assert.deepStrictEqual(verifiedAutomation, {
            ...AUTOMATION_TARGET,
            url: destination,
          });
          assert.strictEqual(parseSpy.mock.calls.length, 1);
        } finally {
          parseSpy.mockRestore();
        }

        const tokens = yield* SignedTokens;

        for (const badPayload of [
          "not-json",
          JSON.stringify({ organizationId: ORG_ID }),
          JSON.stringify([ORG_ID, CAMPAIGN_ID, CONTACT_ID]),
          JSON.stringify([
            ORG_ID,
            AUTOMATION_RUN_ID,
            STEP_ID,
            CONTACT_ID,
            destination,
            "extra",
          ]),
        ]) {
          const signedBad = yield* tokens.sign("track-click", badPayload);
          const error = yield* verifyClickToken(signedBad).pipe(Effect.flip);

          assert.strictEqual(error._tag, "InvalidToken");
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

describe(TrackingDomainCache, () => {
  it.effect(
    "caches Organization tracking domain and TLS-allow positive/negative lookups with TTL expiration and invalidation",
    () =>
      Effect.gen(function* testTrackingDomainCache() {
        let orgLookups = 0;
        let tlsLookups = 0;
        let currentDomain: string | null = "track.acme.example";

        let currentVerifiedAt: DateTime.Utc | null = DateTime.makeUnsafe(
          "2026-12-20T00:00:00Z"
        );

        let tlsAllowed = true;

        const fakeOrgs = Layer.succeed(Organizations, {
          addressCheckSettings: unused(),
          create: unused,
          current: unused(),
          isSuspended: unused(),
          isVerifiedTrackingDomainAllowed: () =>
            Effect.sync(() => {
              tlsLookups += 1;

              return tlsAllowed;
            }),
          listAll: unused(),
          listFor: unused,
          ownerAlertTargetsForUser: unused,
          ownerEmails: unused(),
          remove: unused(),
          roleOf: unused,
          saveTrackingDomainCheck: unused,
          sidebarCounts: unused(),
          suspend: unused,
          trackingDomain: Effect.sync(() => {
            orgLookups += 1;

            return Option.some({
              domain: currentDomain,
              verifiedAt: currentVerifiedAt,
            });
          }),
          unsuspend: unused,
          updateAddressCheckSettings: unused,
          updateName: unused,
          updateOnboardingGoal: unused,
          updatePostalAddress: unused,
          updateTrackingDomain: unused,
        });

        const cacheLayer = trackingDomainCacheLayer({
          maxOrgEntries: 2,
          maxTlsAllowEntries: 2,
          orgTtlMs: 15_000,
          tlsAllowTtlMs: 15_000,
        });

        const env = Layer.mergeAll(
          TestLayer,
          fakeOrgs,
          cacheLayer,
          Layer.succeed(DeploymentMode, { hosted: true })
        );

        yield* Effect.gen(function* runCacheChecks() {
          assert.isTrue(
            yield* isTrackingHostAllowed(TARGET, "track.acme.example")
          );
          assert.isTrue(
            yield* isTrackingHostAllowed(TARGET, "track.acme.example")
          );
          assert.strictEqual(orgLookups, 1);

          assert.isTrue(yield* isTlsDomainAllowed("track.acme.example"));
          assert.isTrue(yield* isTlsDomainAllowed("track.acme.example"));
          assert.strictEqual(tlsLookups, 1);

          tlsAllowed = false;
          assert.isFalse(yield* isTlsDomainAllowed("unknown.acme.example"));
          assert.isFalse(yield* isTlsDomainAllowed("unknown.acme.example"));
          assert.strictEqual(tlsLookups, 2);

          currentVerifiedAt = null;
          assert.isTrue(
            yield* isTrackingHostAllowed(TARGET, "track.acme.example")
          );
          assert.strictEqual(orgLookups, 1);

          yield* TestClock.adjust("15 seconds");

          assert.isFalse(
            yield* isTrackingHostAllowed(TARGET, "track.acme.example")
          );
          assert.strictEqual(orgLookups, 2);

          assert.isFalse(yield* isTlsDomainAllowed("track.acme.example"));
          assert.strictEqual(tlsLookups, 3);

          currentDomain = "links.acme.example";
          currentVerifiedAt = DateTime.makeUnsafe("2026-12-20T00:01:00Z");

          yield* TestClock.adjust("15 seconds");

          assert.isTrue(
            yield* isTrackingHostAllowed(TARGET, "links.acme.example")
          );
          assert.strictEqual(orgLookups, 3);

          const cache = yield* TrackingDomainCache;

          tlsAllowed = true;
          assert.isTrue(yield* isTlsDomainAllowed("host-a.acme.example"));
          assert.isTrue(yield* isTlsDomainAllowed("host-b.acme.example"));
          const lookupsBeforeHostEvict = tlsLookups;

          cache.invalidateHost("host-a.acme.example");
          assert.isTrue(yield* isTlsDomainAllowed("host-b.acme.example"));
          assert.strictEqual(tlsLookups, lookupsBeforeHostEvict);
          assert.isTrue(yield* isTlsDomainAllowed("host-a.acme.example"));
          assert.strictEqual(tlsLookups, lookupsBeforeHostEvict + 1);

          cache.clear();
          assert.isTrue(
            yield* isTrackingHostAllowed(TARGET, "links.acme.example")
          );
          assert.strictEqual(orgLookups, 4);
          assert.isTrue(yield* isTlsDomainAllowed("host-b.acme.example"));
          assert.strictEqual(tlsLookups, lookupsBeforeHostEvict + 2);
        }).pipe(Effect.provide(env));
      })
  );

  it.effect(
    "invalidates tracking-domain and TLS-allow caches immediately on updateTrackingDomain, suspendOrganization, and unsuspendOrganization",
    () =>
      Effect.gen(function* testCacheInvalidation() {
        let orgLookups = 0;
        let tlsLookups = 0;
        let currentDomain: string | null = "track.acme.example";

        let currentVerifiedAt: DateTime.Utc | null = DateTime.makeUnsafe(
          "2026-12-20T00:00:00Z"
        );

        let suspended = false;

        const fakeOrgs = Layer.succeed(Organizations, {
          addressCheckSettings: unused(),
          create: unused,
          current: unused(),
          isSuspended: unused(),
          isVerifiedTrackingDomainAllowed: (hostname) =>
            Effect.sync(() => {
              tlsLookups += 1;

              return (
                !suspended &&
                currentDomain !== null &&
                currentVerifiedAt !== null &&
                hostname === currentDomain
              );
            }),
          listAll: unused(),
          listFor: unused,
          ownerAlertTargetsForUser: unused,
          ownerEmails: unused(),
          remove: unused(),
          roleOf: unused,
          saveTrackingDomainCheck: unused,
          sidebarCounts: unused(),
          suspend: (organizationId) =>
            Effect.sync(() => {
              suspended = true;

              return {
                changed: true,
                organization: {
                  createdAt: DateTime.makeUnsafe("2026-12-20T00:00:00Z"),
                  id: organizationId,
                  name: "Acme",
                  postalAddress: null,
                  suspendedAt: DateTime.makeUnsafe("2026-12-20T00:01:00Z"),
                  suspendedReason: "Abuse",
                  trackingDomain: currentDomain,
                },
              };
            }),
          trackingDomain: Effect.sync(() => {
            orgLookups += 1;

            return Option.some({
              domain: currentDomain,
              verifiedAt: currentVerifiedAt,
            });
          }),
          unsuspend: (organizationId) =>
            Effect.sync(() => {
              suspended = false;

              return {
                changed: true,
                organization: {
                  createdAt: DateTime.makeUnsafe("2026-12-20T00:00:00Z"),
                  id: organizationId,
                  name: "Acme",
                  postalAddress: null,
                  suspendedAt: null,
                  suspendedReason: null,
                  trackingDomain: currentDomain,
                },
              };
            }),
          updateAddressCheckSettings: unused,
          updateName: unused,
          updateOnboardingGoal: unused,
          updatePostalAddress: unused,
          updateTrackingDomain: (nextDomain) =>
            Effect.sync(() => {
              currentDomain = nextDomain;
              currentVerifiedAt = null;

              return {
                id: ORG_ID,
                name: "Acme",
                onboardingGoal: null,
                ownBillingAccount: false,
                postalAddress: null,
                role: "owner" as const,
                suspendedAt: null,
                suspendedReason: null,
                trackingDomain: currentDomain,
                trackingDomainLastCheck: null,
                trackingDomainVerifiedAt: null,
              };
            }),
        });

        const fakeSecurityEvents = Layer.succeed(SecurityEvents, {
          page: unused,
          pruneOlderThan: unused,
          record: () => Effect.void,
          recordForEmailOrganizations: unused,
          recordForUserOrganizations: unused,
          withTransaction: (effect) => effect,
        });

        const adminUserId = UserIdSchema.make("usr_cache_admin");

        const env = Layer.mergeAll(
          TestLayer,
          fakeOrgs,
          fakeSecurityEvents,
          trackingDomainCacheLayer({ orgTtlMs: 30_000, tlsAllowTtlMs: 30_000 }),
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(TrackingDomainConfig, {
            cnameTarget: "cname.mailquilt.test",
          }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "admin@example.com",
            id: adminUserId,
            ipAddress: Option.none(),
            signedInAt: DateTime.makeUnsafe("2026-12-20T00:00:00Z"),
          }),
          Layer.succeed(InstanceAdmin, { id: adminUserId })
        );

        yield* Effect.gen(function* runInvalidationFlow() {
          assert.isTrue(
            yield* isTrackingHostAllowed(TARGET, "track.acme.example")
          );
          assert.isTrue(yield* isTlsDomainAllowed("track.acme.example"));
          assert.strictEqual(orgLookups, 1);
          assert.strictEqual(tlsLookups, 1);

          yield* suspendOrganization(ORG_ID, "Abuse");

          assert.isFalse(yield* isTlsDomainAllowed("track.acme.example"));
          assert.strictEqual(tlsLookups, 2);

          yield* unsuspendOrganization(ORG_ID);

          assert.isTrue(yield* isTlsDomainAllowed("track.acme.example"));
          assert.strictEqual(tlsLookups, 3);

          yield* updateTrackingDomain(null);

          assert.isFalse(
            yield* isTrackingHostAllowed(TARGET, "track.acme.example")
          );
          assert.isFalse(yield* isTlsDomainAllowed("track.acme.example"));
          assert.strictEqual(orgLookups, 2);
          assert.strictEqual(tlsLookups, 4);
        }).pipe(Effect.provide(env));
      })
  );
});

describe("TrackingRecorderBatchedLive", () => {
  it.effect(
    "enqueues without blocking, flushes on batch size and interval, groups by Organization, skips no-op Automations, caps buffer size, and drains on scope shutdown",
    () =>
      Effect.gen(function* testBatchedRecorder() {
        const flushedBatches: {
          readonly events: readonly TrackingEventInput[];
          readonly organizationId: string;
        }[] = [];

        const activeTriggerChecks: string[] = [];
        const enrolledSignals: string[] = [];

        const fakeTrackingEvents = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.gen(function* recordFakeBatch() {
              const organizationId = yield* currentOrganizationId;

              flushedBatches.push({ events: [...events], organizationId });

              return events.map((event) =>
                event.kind === "open"
                  ? ({
                      contactId: event.target.contactId,
                      kind: "open",
                      likelyMachineOpen: false,
                    } satisfies RecordedTrackingEvent)
                  : ({
                      contactId: event.target.contactId,
                      kind: "click",
                      url: event.target.url,
                    } satisfies RecordedTrackingEvent)
              );
            }),
          recordClick: unused,
          recordOpen: unused,
        });

        const fakeAutomations = Layer.succeed(Automations, {
          activeTriggerKinds: (kinds) =>
            Effect.gen(function* checkActive() {
              const orgId = yield* currentOrganizationId;

              activeTriggerChecks.push(`${orgId}:${kinds.join(",")}`);

              return orgId === ORG_ID
                ? new Set(["email_opened" as const])
                : new Set();
            }),
          advancePastExecutedStep: unused,
          archive: unused,
          claimSendStep: unused,
          completeExitStep: unused,
          completeStepAndAdvance: unused,
          completeWaitStep: unused,
          create: unused,
          preflightSendStep: unused,
          enrollMatching: (signal) =>
            Effect.sync(() => {
              enrolledSignals.push(`${signal.kind}:${signal.contactId}`);
            }),
          enterWaitStep: unused,
          evaluateBranchCondition: unused,
          executeTagStep: unused,
          executeUpdateFieldStep: unused,
          get: unused,
          getRunSteps: unused,
          getStepCounts: unused,
          list: unused,
          listRuns: unused,
          loadRun: unused,
          pause: unused,
          publish: unused,
          recordSendStepFailed: unused,
          recordSendStepSent: unused,
          releaseSendStepClaim: unused,
          remove: unused,
          resume: unused,
          simulate: unused,
          update: unused,
        });

        const fakeQueue = Layer.succeed(Queue, {
          enqueue: () => Effect.void,
        });

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 3,
          flushInterval: "250 millis",
          maxBufferSize: 4,
        }).pipe(
          Layer.provide(fakeTrackingEvents),
          Layer.provide(fakeAutomations),
          Layer.provide(fakeQueue)
        );

        yield* Effect.scoped(
          Effect.gen(function* runInsideScope() {
            const context = yield* Layer.build(recorderLayer);
            const recorder = yield* Effect.provide(TrackingRecorder, context);

            const t1 = DateTime.makeUnsafe("2026-12-20T00:00:01Z");

            yield* recorder.recordOpen(TARGET, {
              receivedAt: t1,
              userAgent: "Mozilla/5.0 Chrome/124",
            });
            yield* recorder.recordClick(
              {
                campaignId: CAMPAIGN_ID,
                contactId: CONTACT_ID,
                organizationId: OTHER_ORG_ID,
                url: "https://example.com/a",
              },
              { receivedAt: t1 }
            );

            assert.strictEqual(flushedBatches.length, 0);

            yield* TestClock.adjust("250 millis");

            assert.strictEqual(flushedBatches.length, 2);
            assert.strictEqual(flushedBatches[0]?.organizationId, ORG_ID);
            assert.strictEqual(flushedBatches[1]?.organizationId, OTHER_ORG_ID);
            assert.strictEqual(activeTriggerChecks.length, 2);
            assert.deepStrictEqual(enrolledSignals, [
              `email_opened:${CONTACT_ID}`,
            ]);

            yield* recorder.recordOpen(TARGET, { receivedAt: t1 });
            yield* recorder.recordClick(
              { ...TARGET, url: "https://example.com/b" },
              { receivedAt: t1 }
            );
            yield* recorder.recordOpen(TARGET, { receivedAt: t1 });

            yield* Effect.yieldNow;
            yield* recorder.flush;

            assert.strictEqual(flushedBatches.length, 3);
            assert.strictEqual(flushedBatches[2]?.events.length, 3);
            assert.strictEqual(enrolledSignals.length, 3);

            yield* recorder.recordClick(
              { ...TARGET, url: "https://example.com/shutdown-drain" },
              { receivedAt: t1 }
            );

            assert.strictEqual(flushedBatches.length, 3);
          })
        );

        assert.strictEqual(flushedBatches.length, 4);
        assert.strictEqual(flushedBatches[3]?.events.length, 1);

        const releaseFlush = yield* Deferred.make<undefined>();
        const flushStarted = yield* Deferred.make<undefined>();
        const overflowBatches: TrackingEventInput[][] = [];

        const slowTracking = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.gen(function* slowBatch() {
              overflowBatches.push([...events]);

              if (overflowBatches.length === 1) {
                yield* Deferred.succeed(flushStarted, undefined);
                yield* Deferred.await(releaseFlush);
              }

              return [];
            }),
          recordClick: unused,
          recordOpen: unused,
        });

        const boundedLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 1,
          flushInterval: "10 seconds",
          maxBufferSize: 2,
        }).pipe(Layer.provide(slowTracking));

        yield* Effect.scoped(
          Effect.gen(function* testBufferCap() {
            const context = yield* Layer.build(boundedLayer);
            const recorder = yield* Effect.provide(TrackingRecorder, context);
            const now = DateTime.makeUnsafe("2026-12-20T00:00:05Z");

            yield* recorder.recordClick(
              { ...TARGET, url: "https://example.com/1" },
              { receivedAt: now }
            );

            yield* Deferred.await(flushStarted);

            yield* recorder.recordClick(
              { ...TARGET, url: "https://example.com/2-dropped" },
              { receivedAt: now }
            );
            yield* recorder.recordClick(
              { ...TARGET, url: "https://example.com/3-kept" },
              { receivedAt: now }
            );
            yield* recorder.recordClick(
              { ...TARGET, url: "https://example.com/4-kept" },
              { receivedAt: now }
            );

            const finishFiber = yield* Effect.forkChild(
              Deferred.succeed(releaseFlush, undefined)
            );

            yield* Fiber.join(finishFiber);
          })
        );

        const keptUrls = overflowBatches.flatMap((batch) =>
          batch.map((event) =>
            event.kind === "click" ? event.target.url : "open"
          )
        );

        assert.deepStrictEqual(keptUrls, [
          "https://example.com/1",
          "https://example.com/3-kept",
          "https://example.com/4-kept",
        ]);
      })
  );

  it.effect(
    "does not collapse into micro-batches when events arrive mid-flush, caches activeTriggerKinds for 15s, and prevents slow Automation enrollment from head-of-line blocking other tenants",
    () =>
      Effect.gen(function* testBatchedHardening() {
        const batchSizes: number[] = [];
        const firstFlushEntered = yield* Deferred.make<undefined>();
        const releaseFirstFlush = yield* Deferred.make<undefined>();
        const slowEnrollEntered = yield* Deferred.make<undefined>();
        const releaseSlowEnroll = yield* Deferred.make<undefined>();
        const activeTriggerChecks: string[] = [];
        const flushedOrgOrder: string[] = [];
        let recordCalls = 0;

        const fakeTrackingEvents = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.gen(function* recordTrackedBatch() {
              const organizationId = yield* currentOrganizationId;

              recordCalls += 1;
              batchSizes.push(events.length);
              flushedOrgOrder.push(organizationId);

              if (recordCalls === 1) {
                yield* Deferred.succeed(firstFlushEntered, undefined);
                yield* Deferred.await(releaseFirstFlush);
              }

              return events.map((event) =>
                event.kind === "open"
                  ? ({
                      contactId: event.target.contactId,
                      kind: "open",
                      likelyMachineOpen: false,
                    } satisfies RecordedTrackingEvent)
                  : ({
                      contactId: event.target.contactId,
                      kind: "click",
                      url: event.target.url,
                    } satisfies RecordedTrackingEvent)
              );
            }),
          recordClick: unused,
          recordOpen: unused,
        });

        const fakeAutomations = Layer.succeed(Automations, {
          activeTriggerKinds: (kinds) =>
            Effect.gen(function* recordTriggerCheck() {
              const orgId = yield* currentOrganizationId;

              activeTriggerChecks.push(`${orgId}:${kinds.join(",")}`);

              return orgId === ORG_ID
                ? new Set(["email_opened" as const])
                : new Set();
            }),
          advancePastExecutedStep: unused,
          archive: unused,
          claimSendStep: unused,
          preflightSendStep: unused,
          completeExitStep: unused,
          completeStepAndAdvance: unused,
          completeWaitStep: unused,
          create: unused,
          enrollMatching: () =>
            Effect.gen(function* slowEnroll() {
              yield* Deferred.succeed(slowEnrollEntered, undefined);
              yield* Deferred.await(releaseSlowEnroll);
            }),
          enterWaitStep: unused,
          evaluateBranchCondition: unused,
          executeTagStep: unused,
          executeUpdateFieldStep: unused,
          get: unused,
          getRunSteps: unused,
          getStepCounts: unused,
          list: unused,
          listRuns: unused,
          loadRun: unused,
          pause: unused,
          publish: unused,
          recordSendStepFailed: unused,
          recordSendStepSent: unused,
          releaseSendStepClaim: unused,
          remove: unused,
          resume: unused,
          simulate: unused,
          update: unused,
        });

        const fakeQueue = Layer.succeed(Queue, {
          enqueue: () => Effect.void,
        });

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 3,
          flushInterval: "10 seconds",
          maxBufferSize: 100,
        }).pipe(
          Layer.provide(fakeTrackingEvents),
          Layer.provide(fakeAutomations),
          Layer.provide(fakeQueue)
        );

        yield* Effect.scoped(
          Effect.gen(function* runHardeningChecks() {
            const context = yield* Layer.build(recorderLayer);
            const recorder = yield* Effect.provide(TrackingRecorder, context);
            const now = DateTime.makeUnsafe("2026-12-20T00:00:10Z");

            yield* recorder.recordOpen(TARGET, { receivedAt: now });
            yield* recorder.recordOpen(TARGET, { receivedAt: now });
            yield* recorder.recordOpen(TARGET, { receivedAt: now });

            yield* Deferred.await(firstFlushEntered);

            yield* recorder.recordOpen(
              { ...TARGET, organizationId: OTHER_ORG_ID },
              { receivedAt: now }
            );
            yield* recorder.recordOpen(
              { ...TARGET, organizationId: OTHER_ORG_ID },
              { receivedAt: now }
            );

            yield* Deferred.succeed(releaseFirstFlush, undefined);
            yield* Deferred.await(slowEnrollEntered);

            yield* Effect.yieldNow;
            yield* Effect.yieldNow;

            assert.deepStrictEqual(batchSizes, [3]);

            yield* recorder.recordOpen(
              { ...TARGET, organizationId: OTHER_ORG_ID },
              { receivedAt: now }
            );

            yield* Effect.yieldNow;
            yield* Effect.yieldNow;

            assert.deepStrictEqual(batchSizes, [3, 3]);
            assert.deepStrictEqual(flushedOrgOrder, [ORG_ID, OTHER_ORG_ID]);

            yield* Deferred.succeed(releaseSlowEnroll, undefined);
            yield* recorder.flush;

            const checksAfterFirstWindow = activeTriggerChecks.length;

            yield* recorder.recordOpen(TARGET, { receivedAt: now });
            yield* recorder.flush;

            assert.strictEqual(
              activeTriggerChecks.length,
              checksAfterFirstWindow
            );

            yield* TestClock.adjust("16 seconds");

            yield* recorder.recordOpen(TARGET, { receivedAt: now });
            yield* recorder.flush;

            assert.strictEqual(
              activeTriggerChecks.length,
              checksAfterFirstWindow + 1
            );
          })
        );
      })
  );
});

describe("TrackingDomainCache snapshot & per-key invalidation", () => {
  it.effect(
    "serves random-SNI TLS probes from a cached verified-domain snapshot with zero extra DB queries and falls back when snapshot exceeds cap",
    () =>
      Effect.gen(function* testTlsSnapshot() {
        let snapshotCalls = 0;
        let pointLookups = 0;
        let overflowMode = false;

        const fakeOrgs = Layer.mock(Organizations, {
          isVerifiedTrackingDomainAllowed: (hostname) =>
            Effect.sync(() => {
              pointLookups += 1;

              return hostname === "overflow-allowed.example";
            }),
          listVerifiedTrackingDomains: (limit) =>
            Effect.sync(() => {
              snapshotCalls += 1;

              if (overflowMode) {
                return Array.from(
                  { length: limit },
                  (_, index) => `d${index}.example`
                );
              }

              return ["track.acme.example", "links.beta.example"];
            }),
        });

        const env = Layer.mergeAll(
          TestLayer,
          fakeOrgs,
          trackingDomainCacheLayer({ tlsAllowTtlMs: 15_000 })
        );

        yield* Effect.gen(function* runSnapshotChecks() {
          assert.isTrue(yield* isTlsDomainAllowed("track.acme.example"));
          assert.isTrue(yield* isTlsDomainAllowed("links.beta.example"));

          for (let index = 0; index < 100; index += 1) {
            assert.isFalse(
              yield* isTlsDomainAllowed(`random-sni-${index}.attacker.example`)
            );
          }

          assert.isTrue(yield* isTlsDomainAllowed("track.acme.example"));
          assert.strictEqual(snapshotCalls, 1);
          assert.strictEqual(pointLookups, 0);

          const cache = yield* TrackingDomainCache;

          overflowMode = true;
          cache.clear();

          assert.isTrue(yield* isTlsDomainAllowed("overflow-allowed.example"));
          assert.strictEqual(snapshotCalls, 2);
          assert.strictEqual(pointLookups, 1);
        }).pipe(Effect.provide(env));
      })
  );

  it.effect(
    "isolates per-key invalidation so invalidating org A does not discard org B's in-flight cache fill",
    () =>
      Effect.gen(function* testPerKeyInvalidation() {
        const enteredOrgB = yield* Deferred.make<undefined>();
        const releaseOrgB = yield* Deferred.make<undefined>();
        let orgBLoads = 0;

        const env = trackingDomainCacheLayer({ orgTtlMs: 30_000 });

        yield* Effect.gen(function* runPerKeyChecks() {
          const cache = yield* TrackingDomainCache;

          const fiberB = yield* cache
            .getOrLoadOrgTrackingDomain(OTHER_ORG_ID, () =>
              Effect.gen(function* loadOrgB() {
                orgBLoads += 1;
                yield* Deferred.succeed(enteredOrgB, undefined);
                yield* Deferred.await(releaseOrgB);

                return Option.some({
                  domain: "track.beta.example",
                  verifiedAt: DateTime.makeUnsafe("2026-12-20T00:00:00Z"),
                });
              })
            )
            .pipe(Effect.forkChild);

          yield* Deferred.await(enteredOrgB);
          cache.invalidateOrganization(ORG_ID);
          yield* Deferred.succeed(releaseOrgB, undefined);

          const firstB = yield* Fiber.join(fiberB);

          assert.isTrue(Option.isSome(firstB));
          assert.strictEqual(orgBLoads, 1);

          const cachedB = yield* cache.getOrLoadOrgTrackingDomain(
            OTHER_ORG_ID,
            () =>
              Effect.sync(() => {
                orgBLoads += 1;

                return Option.none();
              })
          );

          assert.isTrue(Option.isSome(cachedB));
          assert.strictEqual(orgBLoads, 1);
        }).pipe(Effect.provide(env));
      })
  );
});
