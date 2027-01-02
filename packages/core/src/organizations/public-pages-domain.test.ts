import { assert, describe, it } from "@effect/vitest";
import {
  applyUtmParametersToHtml,
  CampaignIdSchema,
  ContactIdSchema,
  DomainName,
  Organization,
  OrganizationIdSchema,
  PublicPagesDomainName,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { compileCampaignTemplate } from "../campaigns/campaign-render.ts";
import { unsubscribeUrl } from "../campaigns/unsubscribe.ts";
import {
  makeTrackingDomainCache,
  TrackingDomainCache,
} from "../delivery/tracking-domain-cache.ts";
import { TrackingDomainConfig } from "../delivery/tracking-domain-config.ts";
import { rewriteLinksForTracking } from "../delivery/tracking.ts";
import { PublicPagesUrl, PublicUrl } from "../instance/instance-config.ts";
import { preferencesUrl } from "../lists/preferences-link.ts";
import {
  makeSignupPageCache,
  SignupPageCache,
} from "../lists/signup-page-cache.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { signedTokensLayer } from "../security/signed-tokens.ts";
import {
  cnameRecord,
  DnsZone,
  nsRecord,
  ScriptedDnsLive,
} from "../sending-domains/scripted-dns.ts";
import { RecordingCloudflareDnsLive } from "../testing.ts";
import { CurrentMembership } from "./current-membership.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { Organizations } from "./organizations.ts";
import {
  getPublicPagesDomainStatus,
  publishPublicPagesDomainToCloudflare,
  removePublicPagesDomain,
  resolvePublicPagesOrigin,
  updatePublicPagesDomain,
  verifyPublicPagesDomain,
} from "./public-pages-domain.ts";
import { SecurityEvents } from "./security-events.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_public_pages_test");

const decodePublicPagesDomain = Schema.decodeUnknownSync(PublicPagesDomainName);

const makeOrg = (overrides?: Partial<typeof Organization.Type>) =>
  new Organization({
    brandKit: null,
    grievanceOfficerContact: null,
    id: ORG_ID,
    legalFooter: null,
    name: "Acme Dispatch",
    onboardingGoal: null,
    ownBillingAccount: true,
    postalAddress: "123 Market St",
    preferenceCenterShowBrandLogo: true,
    preferenceCenterShowFrequency: true,
    privacyNoticeUrl: null,
    publicArchiveDescription: null,
    publicArchiveEnabled: false,
    publicArchiveSlug: null,
    publicArchiveTitle: null,
    publicPagesDomain: null,
    publicPagesDomainLastCheck: null,
    publicPagesDomainVerifiedAt: null,
    recipientLocale: "en",
    requireTwoFactor: false,
    role: "owner",
    snoozePresetsDays: [7, 30, 60],
    suspendedAt: null,
    suspendedReason: null,
    trackingDomain: null,
    trackingDomainLastCheck: null,
    trackingDomainVerifiedAt: null,
    trackingPrivacyProfile: "standard",
    transactionalBodyRetentionDays: 30,
    ...overrides,
  });

const baseOriginsLayer = Layer.mergeAll(
  Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.mailquilt.example",
    separateDomain: true,
  }),
  Layer.succeed(TrackingDomainConfig, {
    cnameTarget: "pages.mailquilt.example",
  })
);

describe("PublicPagesDomainName validation", () => {
  it("normalizes uppercase domains and rejects localhost, reserved TLDs, and IP literals", () => {
    assert.strictEqual(
      decodePublicPagesDomain("  Pages.Acme.Example  "),
      "pages.acme.example"
    );

    for (const invalid of [
      "localhost",
      "sub.localhost",
      "pages.local",
      "pages.internal",
      "1.2.3.4",
      "::1",
      "127.0.0.1",
      "not a domain",
      "",
    ]) {
      assert.throws(() => decodePublicPagesDomain(invalid));
    }
  });
});

describe("public pages domain use cases", () => {
  it.effect(
    "validates reserved install hostnames, verifies CNAME records, publishes to Cloudflare DNS, and clears cleanly",
    () =>
      Effect.gen(function* testPublicPagesDomainLifecycle() {
        let state = makeOrg();
        const securityEvents: string[] = [];
        const trackingCache = makeTrackingDomainCache();
        const signupCache = makeSignupPageCache();

        const organizationsLayer = Layer.succeed(Organizations, {
          addressCheckSettings: Effect.die("unused"),
          create: () => Effect.die("unused"),
          current: Effect.sync(() => state),
          isSuspended: Effect.succeed(false),
          isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
          listAll: Effect.die("unused"),
          listFor: () => Effect.die("unused"),
          ownerAlertTargetsForUser: () => Effect.die("unused"),
          ownerEmails: Effect.die("unused"),
          publicPagesDomain: Effect.sync(() =>
            Option.some({
              domain: state.publicPagesDomain,
              verifiedAt: state.publicPagesDomainVerifiedAt,
            })
          ),
          remove: Effect.die("unused"),
          roleOf: () => Effect.die("unused"),
          savePublicPagesDomainCheck: (expectedDomain, check) =>
            Effect.sync(() => {
              if (state.publicPagesDomain === expectedDomain) {
                state = makeOrg({
                  ...state,
                  publicPagesDomainLastCheck: check,
                  publicPagesDomainVerifiedAt:
                    check.status === "verified" ? check.checkedAt : null,
                });
              }

              return state;
            }),
          saveTrackingDomainCheck: () => Effect.die("unused"),
          sidebarCounts: Effect.die("unused"),
          suspend: () => Effect.die("unused"),
          trackingDomain: Effect.succeed(Option.none()),
          unsuspend: () => Effect.die("unused"),
          updateAddressCheckSettings: () => Effect.die("unused"),
          updateName: () => Effect.die("unused"),
          updateOnboardingGoal: () => Effect.die("unused"),
          updatePostalAddress: () => Effect.die("unused"),
          updatePublicPagesDomain: (nextDomain) =>
            Effect.sync(() => {
              state = makeOrg({
                ...state,
                publicPagesDomain:
                  nextDomain === null
                    ? null
                    : Schema.decodeSync(DomainName)(nextDomain),
                publicPagesDomainLastCheck: null,
                publicPagesDomainVerifiedAt: null,
              });

              return state;
            }),
          updateTrackingDomain: () => Effect.die("unused"),
        });

        const runtimeLayer = Layer.mergeAll(
          baseOriginsLayer,
          ScriptedDnsLive,
          organizationsLayer,
          RecordingCloudflareDnsLive,
          Layer.succeed(TrackingDomainCache, trackingCache),
          Layer.succeed(SignupPageCache, signupCache),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentMembership, { actor: "member", role: "owner" }),
          Layer.succeed(CurrentUser, {
            email: "owner@acme.example",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
          }),
          Layer.mock(RateLimiter, {
            consume: () =>
              Effect.succeed({
                allowed: true,
                limit: 100,
                remaining: 99,
                resetSeconds: 60,
              }),
          }),
          Layer.mock(SecurityEvents, {
            record: (event) =>
              Effect.sync(() => {
                securityEvents.push(event.kind);
              }),
          })
        );

        yield* Effect.gen(function* runFlow() {
          const dnsZone = yield* DnsZone;

          yield* dnsZone.set("acme.example", [
            nsRecord("ada.ns.cloudflare.com."),
          ]);
          yield* dnsZone.set("pages.acme.example", [
            cnameRecord("pages.mailquilt.example."),
          ]);

          const initial = yield* getPublicPagesDomainStatus;

          assert.strictEqual(initial.status, "not_configured");
          assert.strictEqual(initial.cnameTarget, "pages.mailquilt.example");

          const verifyUnset = yield* verifyPublicPagesDomain.pipe(Effect.flip);

          assert.strictEqual(verifyUnset._tag, "PublicPagesDomainRequired");

          for (const reserved of [
            "app.mailquilt.example",
            "pages.mailquilt.example",
            "sub.localhost",
          ]) {
            const err = yield* updatePublicPagesDomain(reserved).pipe(
              Effect.flip
            );

            assert.strictEqual(err._tag, "PublicPagesDomainUnavailable");
          }

          const saved = yield* updatePublicPagesDomain("Pages.Acme.Example.");

          assert.strictEqual(saved.publicPagesDomain, "pages.acme.example");
          assert.isNull(saved.publicPagesDomainVerifiedAt);

          const pending = yield* getPublicPagesDomainStatus;

          assert.strictEqual(pending.status, "pending");

          const verified = yield* verifyPublicPagesDomain;

          assert.isNotNull(verified.publicPagesDomainVerifiedAt);
          assert.strictEqual(
            verified.publicPagesDomainLastCheck?.status,
            "verified"
          );

          const ready = yield* getPublicPagesDomainStatus;

          assert.strictEqual(ready.status, "verified");

          const preview = yield* publishPublicPagesDomainToCloudflare({
            apiToken: Redacted.make("cf-ephemeral-token-1234567890"),
            mode: "preview",
          });

          assert.strictEqual(preview.mode, "preview");
          assert.strictEqual(preview.actions[0]?.type, "CNAME");

          const applied = yield* publishPublicPagesDomainToCloudflare({
            apiToken: Redacted.make("cf-ephemeral-token-1234567890"),
            mode: "apply",
          });

          assert.strictEqual(applied.mode, "apply");
          assert.include(securityEvents, "tracking_domain_dns_published");

          const removed = yield* removePublicPagesDomain;

          assert.isNull(removed.publicPagesDomain);
          assert.isNull(removed.publicPagesDomainVerifiedAt);
        }).pipe(Effect.provide(runtimeLayer));
      })
  );
});

describe("custom public_pages_domain link builders and UTM/click exclusions", () => {
  it.effect(
    "uses verified public_pages_domain for recipient links and excludes custom-domain public links from UTM tagging and click tracking",
    () =>
      Effect.gen(function* verifyLinkBuildersAndUtm() {
        const defaultOrigin = "https://pages.mailquilt.example";

        assert.strictEqual(
          resolvePublicPagesOrigin(defaultOrigin, {
            publicPagesDomain: "news.acme.example",
            publicPagesDomainVerifiedAt: null,
          }),
          defaultOrigin
        );

        const customOrigin = resolvePublicPagesOrigin(defaultOrigin, {
          publicPagesDomain: "news.acme.example",
          publicPagesDomainVerifiedAt: DateTime.makeUnsafe(
            "2026-12-05T10:10:00Z"
          ),
        });

        assert.strictEqual(customOrigin, "https://news.acme.example");

        const tokensLayer = signedTokensLayer(
          Redacted.make(`1:${Buffer.alloc(32, 7).toString("base64")}`)
        );

        const contactId = ContactIdSchema.make(
          "cnt_01h455vb4pex5vsknk084sn02q"
        );

        const campaignId = CampaignIdSchema.make(
          "cmp_01h455vb4pex5vsknk084sn02q"
        );

        yield* Effect.gen(function* verifyTokensAndUtm() {
          const unsub = yield* unsubscribeUrl(
            { campaignId, contactId, organizationId: ORG_ID },
            customOrigin
          );

          const prefs = yield* preferencesUrl(
            { contactId, organizationId: ORG_ID },
            customOrigin
          );

          assert.isTrue(
            unsub.startsWith("https://news.acme.example/unsubscribe?token=")
          );
          assert.isTrue(
            prefs.startsWith("https://news.acme.example/preferences?token=")
          );

          const html = [
            '<a href="https://news.acme.example/preferences?token=abc">Prefs</a>',
            '<a href="https://news.acme.example/subscribe/weekly">Subscribe</a>',
            '<a href="https://news.acme.example/archive/acme/issue-1">Archive</a>',
            '<a href="https://news.acme.example/reconfirm?token=rc1">Reconfirm</a>',
            '<a href="https://customer.example/blog">Blog</a>',
          ].join(" ");

          const utmHtml = applyUtmParametersToHtml(
            html,
            {
              campaign: "spring",
              content: null,
              enabled: true,
              medium: "email",
              overwriteExisting: false,
              source: "newsletter",
              term: null,
            },
            { internalOrigins: new Set([customOrigin]) }
          );

          assert.include(
            utmHtml,
            'href="https://news.acme.example/preferences?token=abc"'
          );
          assert.include(
            utmHtml,
            'href="https://news.acme.example/subscribe/weekly"'
          );
          assert.include(
            utmHtml,
            'href="https://news.acme.example/archive/acme/issue-1"'
          );
          assert.include(
            utmHtml,
            'href="https://news.acme.example/reconfirm?token=rc1"'
          );
          assert.include(
            utmHtml,
            'href="https://customer.example/blog?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=spring"'
          );

          const tracked = yield* rewriteLinksForTracking(html, {
            campaignId,
            contactId,
            organizationId: ORG_ID,
            publicPagesDomain: "news.acme.example",
            trackingDomain: "track.acme.example",
          });

          assert.include(
            tracked,
            'href="https://news.acme.example/preferences?token=abc"'
          );
          assert.include(
            tracked,
            'href="https://news.acme.example/subscribe/weekly"'
          );
          assert.include(
            tracked,
            'href="https://news.acme.example/archive/acme/issue-1"'
          );
          assert.include(
            tracked,
            'href="https://track.acme.example/t/c?token='
          );

          const compiled = yield* compileCampaignTemplate({
            canTrack: true,
            html,
            publicPagesDomain: "news.acme.example",
            subject: "Hello",
            trackClicks: true,
            trackingDomain: "track.acme.example",
            trackOpens: true,
            utmConfig: {
              campaign: "spring",
              content: null,
              enabled: true,
              medium: "email",
              overwriteExisting: false,
              source: "newsletter",
              term: null,
            },
          });

          assert.isTrue(
            compiled.internalOrigins.has("https://news.acme.example")
          );
        }).pipe(Effect.provide(Layer.mergeAll(baseOriginsLayer, tokensLayer)));
      })
  );
});
