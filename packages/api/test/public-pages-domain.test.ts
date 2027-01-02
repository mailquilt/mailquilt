import { assert, layer } from "@effect/vitest";
import { SignedTokens } from "@repo/core";
import {
  CloudflareDnsOutbox,
  cnameRecord,
  DnsZone,
  nsRecord,
} from "@repo/core/testing";
import { DateTime, Effect, Redacted } from "effect";

import { API_CSP } from "../src/security-headers.ts";
import { adminClient, ownOrganization } from "./accounts.ts";
import { AppFetch, makeTestApp } from "./harness.ts";

const PAGES_ORIGIN = "https://pages.mailquilt.test";
const TRACKING_TARGET = "pages.mailquilt.test";
const TLS_SECRET = "tls-public-pages-secret";

const fetchOnHost = (
  host: string,
  method: string,
  path: string,
  init?: {
    readonly body?: string;
    readonly headers?: Readonly<Record<string, string>>;
  }
) =>
  Effect.gen(function* sendHostRequest() {
    const appFetch = yield* AppFetch;

    const requestInit: RequestInit = {
      headers: {
        host,
        ...init?.headers,
      },
      method,
    };

    if (init?.body !== undefined) {
      requestInit.body = init.body;
    }

    return yield* Effect.promise(() =>
      appFetch(`https://${host}${path}`, requestInit)
    );
  });

const assertTokenSafeNotFound = (response: Response) => {
  assert.strictEqual(response.status, 404);
  assert.strictEqual(response.headers.get("cache-control"), "no-store");
  assert.strictEqual(response.headers.get("referrer-policy"), "no-referrer");
  assert.strictEqual(response.headers.get("x-robots-tag"), "noindex");
  assert.strictEqual(response.headers.get("content-security-policy"), API_CSP);
  assert.isNull(response.headers.get("set-cookie"));
};

layer(
  makeTestApp({
    abuseEmail: "abuse@mailquilt.test",
    publicPagesUrl: PAGES_ORIGIN,
    tlsAllowSecret: TLS_SECRET,
    trackingCnameTarget: TRACKING_TARGET,
  }),
  { timeout: "2 minutes" }
)(
  "Public Pages Domain API, TLS allowlist, and strict host-header tenant isolation",
  (test) => {
    test.effect(
      "manages lifecycle (get/set/verify/cloudflare-dns/remove), cross-column uniqueness, TLS allowlist, signup embed URLs, footer links, and strict tenant isolation",
      () =>
        Effect.gen(function* verifyPublicPagesDomainEndToEnd() {
          const { client: clientA, params: paramsA } = yield* ownOrganization;
          const { client: clientB, params: paramsB } = yield* ownOrganization;
          const orgAId = paramsA.organizationId;
          const orgBId = paramsB.organizationId;
          const dnsZone = yield* DnsZone;
          const cloudflareOutbox = yield* CloudflareDnsOutbox;
          const appFetch = yield* AppFetch;

          const initialStatus =
            yield* clientA.organizations.getPublicPagesDomain({
              params: paramsA,
            });

          assert.strictEqual(initialStatus.status, "not_configured");
          assert.isNull(initialStatus.publicPagesDomain);
          assert.strictEqual(initialStatus.cnameTarget, TRACKING_TARGET);

          const verifyBeforeSave = yield* clientA.organizations
            .verifyPublicPagesDomain({ params: paramsA })
            .pipe(Effect.flip);

          assert.strictEqual(
            verifyBeforeSave._tag,
            "PublicPagesDomainRequired"
          );

          const reservedErr = yield* clientA.organizations
            .updatePublicPagesDomain({
              params: paramsA,
              payload: { publicPagesDomain: TRACKING_TARGET },
            })
            .pipe(Effect.flip);

          assert.strictEqual(reservedErr._tag, "PublicPagesDomainUnavailable");

          yield* clientA.organizations.updateTrackingDomain({
            params: paramsA,
            payload: { trackingDomain: "track.alpha.example" },
          });

          const sameAsTracking = yield* clientA.organizations
            .updatePublicPagesDomain({
              params: paramsA,
              payload: { publicPagesDomain: "track.alpha.example" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            sameAsTracking._tag,
            "PublicPagesDomainMatchesTrackingDomain"
          );

          const savedA = yield* clientA.organizations.updatePublicPagesDomain({
            params: paramsA,
            payload: { publicPagesDomain: "pages.alpha.example" },
          });

          assert.strictEqual(savedA.publicPagesDomain, "pages.alpha.example");
          assert.isNull(savedA.publicPagesDomainVerifiedAt);

          const dupPublicB = yield* clientB.organizations
            .updatePublicPagesDomain({
              params: paramsB,
              payload: { publicPagesDomain: "pages.alpha.example" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(dupPublicB._tag, "PublicPagesDomainUnavailable");

          const dupTrackingB = yield* clientB.organizations
            .updateTrackingDomain({
              params: paramsB,
              payload: { trackingDomain: "pages.alpha.example" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(dupTrackingB._tag, "TrackingDomainUnavailable");

          const tlsBeforeVerify = yield* Effect.promise(() =>
            appFetch(
              "http://mailquilt.test/api/internal/tls-allow?domain=pages.alpha.example",
              { headers: { authorization: `Bearer ${TLS_SECRET}` } }
            )
          );

          assert.strictEqual(tlsBeforeVerify.status, 403);

          const listA = yield* clientA.lists.create({
            params: paramsA,
            payload: { name: "Alpha Weekly" },
          });

          yield* clientA.lists.updateSignupForm({
            params: { ...paramsA, listId: listA.id },
            payload: {
              enabled: true,
              slug: "alpha-weekly",
              spamProtection: "altcha",
            },
          });

          const unverifiedFormA = yield* clientA.lists.getSignupForm({
            params: { ...paramsA, listId: listA.id },
          });

          assert.strictEqual(
            unverifiedFormA.hostedUrl,
            `${PAGES_ORIGIN}/subscribe/alpha-weekly`
          );

          const listB = yield* clientB.lists.create({
            params: paramsB,
            payload: { name: "Beta Weekly" },
          });

          yield* clientB.lists.updateSignupForm({
            params: { ...paramsB, listId: listB.id },
            payload: {
              enabled: true,
              slug: "beta-weekly",
              spamProtection: "altcha",
            },
          });

          yield* clientA.organizations.updateArchiveSettings({
            params: paramsA,
            payload: {
              description: "Alpha archive",
              enabled: true,
              slug: "alpha-archive",
              title: "Alpha Archive",
            },
          });

          yield* clientB.organizations.updateArchiveSettings({
            params: paramsB,
            payload: {
              description: "Beta archive",
              enabled: true,
              slug: "beta-archive",
              title: "Beta Archive",
            },
          });

          const unverifiedReq = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            "/subscribe/alpha-weekly"
          );

          assertTokenSafeNotFound(unverifiedReq);

          yield* dnsZone.set("alpha.example", [
            nsRecord("ada.ns.cloudflare.com."),
          ]);

          const cfPreview =
            yield* clientA.organizations.publishPublicPagesDomainCloudflareDns({
              params: paramsA,
              payload: {
                apiToken: Redacted.make("cf-valid-token-1234567890"),
                mode: "preview",
              },
            });

          assert.strictEqual(cfPreview.mode, "preview");
          assert.strictEqual(cfPreview.actions[0]?.type, "CNAME");

          yield* dnsZone.set("pages.alpha.example", [
            cnameRecord(`${TRACKING_TARGET}.`),
          ]);

          const cfApply =
            yield* clientA.organizations.publishPublicPagesDomainCloudflareDns({
              params: paramsA,
              payload: {
                apiToken: Redacted.make("cf-valid-token-1234567890"),
                mode: "apply",
              },
            });

          if (cfApply.mode !== "apply") {
            return assert.fail(`Expected apply result, got ${cfApply.mode}`);
          }

          assert.isNotNull(cfApply.organization.publicPagesDomainVerifiedAt);
          assert.isAbove((yield* cloudflareOutbox.created).length, 0);

          const tlsVerified = yield* Effect.promise(() =>
            appFetch(
              "http://mailquilt.test/api/internal/tls-allow?domain=pages.alpha.example",
              { headers: { authorization: `Bearer ${TLS_SECRET}` } }
            )
          );

          assert.strictEqual(tlsVerified.status, 200);

          const verifiedFormA = yield* clientA.lists.getSignupForm({
            params: { ...paramsA, listId: listA.id },
          });

          assert.strictEqual(
            verifiedFormA.hostedUrl,
            "https://pages.alpha.example/subscribe/alpha-weekly"
          );
          assert.strictEqual(
            verifiedFormA.altchaChallengeUrl,
            "https://pages.alpha.example/subscribe/alpha-weekly/challenge"
          );
          assert.include(
            verifiedFormA.embedHtml ?? "",
            'action="https://pages.alpha.example/subscribe/alpha-weekly"'
          );
          assert.include(
            verifiedFormA.embedHtml ?? "",
            'data-challenge-url="https://pages.alpha.example/subscribe/alpha-weekly/challenge"'
          );

          const signupOnCustom = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            "/subscribe/alpha-weekly"
          );

          assert.strictEqual(signupOnCustom.status, 200);
          assert.isNull(signupOnCustom.headers.get("set-cookie"));
          const signupHtml = yield* Effect.promise(() => signupOnCustom.text());

          assert.include(signupHtml, `${PAGES_ORIGIN}/legal/privacy`);
          assert.include(signupHtml, `${PAGES_ORIGIN}/abuse`);

          const signupOnDefault = yield* fetchOnHost(
            TRACKING_TARGET,
            "GET",
            "/subscribe/alpha-weekly"
          );

          assert.strictEqual(signupOnDefault.status, 200);

          const defaultSignupHtml = yield* Effect.promise(() =>
            signupOnDefault.text()
          );

          assert.include(defaultSignupHtml, 'href="/legal/privacy"');
          assert.notInclude(
            defaultSignupHtml,
            `href="${PAGES_ORIGIN}/legal/privacy"`
          );

          const challengeA = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            "/subscribe/alpha-weekly/challenge"
          );

          assert.strictEqual(challengeA.status, 200);

          const archiveA = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            "/archive/alpha-archive"
          );

          assert.strictEqual(archiveA.status, 200);
          const archiveHtml = yield* Effect.promise(() => archiveA.text());

          assert.include(
            archiveHtml,
            "https://pages.alpha.example/archive/alpha-archive"
          );

          assertTokenSafeNotFound(
            yield* fetchOnHost(
              "pages.alpha.example",
              "GET",
              "/subscribe/beta-weekly"
            )
          );
          assertTokenSafeNotFound(
            yield* fetchOnHost(
              "pages.alpha.example",
              "POST",
              "/subscribe/beta-weekly",
              {
                body: "email=cross-tenant@example.com",
                headers: {
                  "content-type": "application/x-www-form-urlencoded",
                },
              }
            )
          );
          assertTokenSafeNotFound(
            yield* fetchOnHost(
              "pages.alpha.example",
              "GET",
              "/archive/beta-archive"
            )
          );
          assertTokenSafeNotFound(
            yield* fetchOnHost(
              "pages.alpha.example",
              "GET",
              "/archive/beta-archive/rss.xml"
            )
          );

          for (const disallowedPath of [
            "/api/organizations",
            "/api/auth/get-session",
            "/api/internal/tls-allow?domain=pages.alpha.example",
            "/health",
            "/onboarding-unsubscribe?token=abc",
            "/legal/privacy",
            "/abuse",
            "/t/o?token=abc",
            "/t/c?token=abc",
          ]) {
            assertTokenSafeNotFound(
              yield* fetchOnHost("pages.alpha.example", "GET", disallowedPath)
            );
          }

          const contactB = yield* clientB.contacts.create({
            params: paramsB,
            payload: { email: "beta-member@example.com" },
          });

          const tokens = yield* SignedTokens;

          const prefTokenB = yield* tokens.sign(
            "preferences",
            `${orgBId}.${contactB.id}`
          );

          const unsubTokenB = yield* tokens.sign(
            "unsubscribe",
            `${orgBId}.cmp_01h455vb4pex5vsknk084sn02q.${contactB.id}`
          );

          const confirmTokenB = yield* tokens.sign(
            "confirmation",
            `${orgBId}.${listB.id}.${contactB.id}`,
            { expiresAt: DateTime.add(DateTime.nowUnsafe(), { days: 7 }) }
          );

          const reconfirmTokenB = yield* tokens.sign(
            "reconfirmation",
            `${orgBId}.${listB.id}.${contactB.id}`,
            { expiresAt: DateTime.add(DateTime.nowUnsafe(), { days: 30 }) }
          );

          for (const crossTenantTokenPath of [
            `/preferences?token=${encodeURIComponent(prefTokenB)}`,
            `/unsubscribe?token=${encodeURIComponent(unsubTokenB)}`,
            `/confirm?token=${encodeURIComponent(confirmTokenB)}`,
            `/reconfirm?token=${encodeURIComponent(reconfirmTokenB)}`,
          ]) {
            assertTokenSafeNotFound(
              yield* fetchOnHost(
                "pages.alpha.example",
                "GET",
                crossTenantTokenPath
              )
            );
          }

          yield* clientA.organizations.updateRecipientSettings({
            params: paramsA,
            payload: {
              grievanceOfficerContact: "privacy@alpha.example",
              legalFooter: null,
              privacyNoticeUrl: "https://alpha.example/privacy",
              recipientLocale: "en",
            },
          });

          yield* clientA.organizations.updateBrandKit({
            params: paramsA,
            payload: {
              brandKit: {
                accentColor: "#d4380f",
                backgroundColor: "#f4f4f5",
                enforceBrandInCheck: true,
                fontFamily: "system-sans",
                footerAddress: null,
                lockEmailStyleForMembers: false,
                logoUrl: `/images/${orgAId}/img_01h455vb4pex5vsknk084sn02q`,
                maxHtmlKilobytes: 102,
                primaryColor: "#111113",
                socialLinks: [],
                textColor: "#18181b",
              },
            },
          });

          const uploadedLogoPath = `/images/${orgAId}/img_01h455vb4pex5vsknk084sn02q`;
          const absoluteLogoUrl = `${PAGES_ORIGIN}${uploadedLogoPath}`;

          const contactA = yield* clientA.contacts.create({
            params: paramsA,
            payload: { email: "alpha-member@example.com" },
          });

          yield* clientA.lists.addContacts({
            params: { ...paramsA, listId: listA.id },
            payload: { contactIds: [contactA.id] },
          });

          const campaignA = yield* clientA.campaigns.create({
            params: paramsA,
            payload: {
              from: { email: "news@alpha.example", name: "Alpha" },
              html: "<p>Hello</p>",
              listIds: [listA.id],
              providerConnectionId: null,
              subject: "Alpha Issue",
            },
          });

          const prefTokenA = yield* tokens.sign(
            "preferences",
            `${orgAId}.${contactA.id}`
          );

          const unsubTokenA = yield* tokens.sign(
            "unsubscribe",
            `${orgAId}.${campaignA.id}.${contactA.id}`
          );

          const confirmTokenA = yield* tokens.sign(
            "confirmation",
            `${orgAId}.${listA.id}.${contactA.id}`,
            { expiresAt: DateTime.add(DateTime.nowUnsafe(), { days: 7 }) }
          );

          const prefPageA = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            `/preferences?token=${encodeURIComponent(prefTokenA)}`
          );

          assert.strictEqual(prefPageA.status, 200);
          assert.isNull(prefPageA.headers.get("set-cookie"));
          assert.include(
            prefPageA.headers.get("content-security-policy") ?? "",
            `img-src 'self' ${PAGES_ORIGIN}`
          );

          const prefHtmlA = yield* Effect.promise(() => prefPageA.text());

          assert.include(prefHtmlA, `src="${absoluteLogoUrl}"`);
          assert.notInclude(prefHtmlA, `src="${uploadedLogoPath}"`);
          assert.include(prefHtmlA, 'href="https://alpha.example/privacy"');
          assert.include(prefHtmlA, `href="${PAGES_ORIGIN}/legal/privacy"`);
          assert.notInclude(prefHtmlA, 'href="/legal/privacy"');
          assert.notInclude(prefHtmlA, 'href="/abuse"');

          const unsubPageA = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            `/unsubscribe?token=${encodeURIComponent(unsubTokenA)}`
          );

          assert.strictEqual(unsubPageA.status, 200);
          assert.include(
            unsubPageA.headers.get("content-security-policy") ?? "",
            `img-src 'self' ${PAGES_ORIGIN}`
          );

          const unsubHtmlA = yield* Effect.promise(() => unsubPageA.text());

          assert.include(unsubHtmlA, `src="${absoluteLogoUrl}"`);
          assert.notInclude(unsubHtmlA, `src="${uploadedLogoPath}"`);

          const confirmPageA = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            `/confirm?token=${encodeURIComponent(confirmTokenA)}`
          );

          assert.strictEqual(confirmPageA.status, 200);
          assert.include(
            confirmPageA.headers.get("content-security-policy") ?? "",
            `img-src 'self' ${PAGES_ORIGIN}`
          );

          const confirmHtmlA = yield* Effect.promise(() => confirmPageA.text());

          assert.include(confirmHtmlA, `src="${absoluteLogoUrl}"`);
          assert.notInclude(confirmHtmlA, `src="${uploadedLogoPath}"`);

          assertTokenSafeNotFound(
            yield* fetchOnHost("pages.alpha.example", "GET", uploadedLogoPath)
          );

          const prefPageDefaultHost = yield* fetchOnHost(
            TRACKING_TARGET,
            "GET",
            `/preferences?token=${encodeURIComponent(prefTokenA)}`
          );

          assert.strictEqual(prefPageDefaultHost.status, 200);
          assert.include(
            prefPageDefaultHost.headers.get("content-security-policy") ?? "",
            "img-src 'self';"
          );
          assert.include(
            yield* Effect.promise(() => prefPageDefaultHost.text()),
            `src="${uploadedLogoPath}"`
          );

          yield* clientA.organizations.updateArchiveSettings({
            params: paramsA,
            payload: {
              description: "Alpha weekly issues",
              enabled: true,
              slug: "alpha-news",
              title: "Alpha Archive",
            },
          });

          const archivePageA = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            "/archive/alpha-news"
          );

          assert.strictEqual(archivePageA.status, 200);

          const archiveHtmlA = yield* Effect.promise(() => archivePageA.text());

          assert.include(archiveHtmlA, `href="${PAGES_ORIGIN}/legal/privacy"`);
          assert.notInclude(archiveHtmlA, 'href="/legal/privacy"');
          assert.notInclude(archiveHtmlA, 'href="/legal/terms"');
          assert.notInclude(archiveHtmlA, 'href="/abuse"');

          const admin = yield* adminClient;

          yield* admin.instance.suspendOrganization({
            params: paramsA,
            payload: { reason: "Abuse report" },
          });

          const suspendedRes = yield* fetchOnHost(
            "pages.alpha.example",
            "GET",
            "/subscribe/alpha-weekly"
          );

          assertTokenSafeNotFound(suspendedRes);

          const tlsSuspended = yield* Effect.promise(() =>
            appFetch(
              "http://mailquilt.test/api/internal/tls-allow?domain=pages.alpha.example",
              { headers: { authorization: `Bearer ${TLS_SECRET}` } }
            )
          );

          assert.strictEqual(tlsSuspended.status, 403);

          yield* admin.instance.unsuspendOrganization({
            params: paramsA,
          });

          const removed = yield* clientA.organizations.removePublicPagesDomain({
            params: paramsA,
          });

          assert.isNull(removed.publicPagesDomain);
          assert.isNull(removed.publicPagesDomainVerifiedAt);

          const tlsAfterRemove = yield* Effect.promise(() =>
            appFetch(
              "http://mailquilt.test/api/internal/tls-allow?domain=pages.alpha.example",
              { headers: { authorization: `Bearer ${TLS_SECRET}` } }
            )
          );

          assert.strictEqual(tlsAfterRemove.status, 403);
        })
    );
  }
);
