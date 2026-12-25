import { assert, layer } from "@effect/vitest";
import {
  CloudflareDnsOutbox,
  cnameRecord,
  DnsZone,
  nsRecord,
} from "@repo/core/testing";
import { CLOUDFLARE_DNS_PUSH_LIMIT, DomainName } from "@repo/domain";
import { Effect, Redacted } from "effect";

import {
  adminClient,
  clientWithCookie,
  ownOrganization,
  signedInPerson,
} from "./accounts.ts";
import { newList, sentWith } from "./campaign-emails.ts";
import { APP_URL, AppFetch, makeTestApp, QueueWorker } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const PUBLIC_PAGES_ORIGIN = "https://pages.mailquilt.test";
const TRACKING_TARGET = "track.mailquilt.test";
const TLS_SECRET = "caddy-tls-allow-shared-secret-32chars";

const SMTP_SERVER = {
  from: { email: "hello@acme.example" },
  name: "Tracking Relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

layer(
  makeTestApp({
    hosted: true,
    publicPagesUrl: PUBLIC_PAGES_ORIGIN,
    tlsAllowSecret: TLS_SECRET,
    trackingCnameTarget: TRACKING_TARGET,
  }),
  { timeout: "2 minutes" }
)(
  "Guided Tracking Domain CNAME verification, Cloudflare push & internal TLS allow",
  (test) => {
    test.effect(
      "verifies CNAME against TRACKING_CNAME_TARGET, resets verification atomically on change/clear, and refuses reserved CNAME target",
      () =>
        Effect.gen(function* verificationLifecycle() {
          const { client, params } = yield* ownOrganization;
          const dnsZone = yield* DnsZone;

          const status = yield* client.instance.status();

          assert.strictEqual(status.trackingCnameTarget, TRACKING_TARGET);

          const verifyBeforeSave = yield* client.organizations
            .verifyTrackingDomain({ params })
            .pipe(Effect.flip);

          assert.strictEqual(verifyBeforeSave._tag, "TrackingDomainRequired");

          const reservedTarget = yield* client.organizations
            .updateTrackingDomain({
              params,
              payload: { trackingDomain: TRACKING_TARGET },
            })
            .pipe(Effect.flip);

          assert.strictEqual(reservedTarget._tag, "TrackingDomainUnavailable");

          const saved = yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.fernhill.example" },
          });

          assert.strictEqual(saved.trackingDomain, "track.fernhill.example");
          assert.isNull(saved.trackingDomainVerifiedAt);
          assert.isNull(saved.trackingDomainLastCheck);

          yield* dnsZone.set("fernhill.example", [
            nsRecord("ada.ns.cloudflare.com."),
          ]);

          const missing = yield* client.organizations.verifyTrackingDomain({
            params,
          });

          assert.isNull(missing.trackingDomainVerifiedAt);
          assert.strictEqual(
            missing.trackingDomainLastCheck?.status,
            "unverified"
          );
          assert.strictEqual(
            missing.trackingDomainLastCheck?.problem,
            "missing"
          );
          assert.strictEqual(
            missing.trackingDomainLastCheck?.dnsHost,
            "cloudflare"
          );
          assert.strictEqual(
            missing.trackingDomainLastCheck?.dnsZoneApex,
            "fernhill.example"
          );
          assert.strictEqual(
            missing.trackingDomainLastCheck?.cnameTarget,
            TRACKING_TARGET
          );

          yield* dnsZone.set("track.fernhill.example", [
            cnameRecord("legacy.other-mailer.example."),
          ]);

          const wrongTarget = yield* client.organizations.verifyTrackingDomain({
            params,
          });

          assert.isNull(wrongTarget.trackingDomainVerifiedAt);
          assert.strictEqual(
            wrongTarget.trackingDomainLastCheck?.status,
            "unverified"
          );
          assert.strictEqual(
            wrongTarget.trackingDomainLastCheck?.problem,
            "wrong-target"
          );
          assert.deepStrictEqual(
            wrongTarget.trackingDomainLastCheck?.foundTargets,
            ["legacy.other-mailer.example"]
          );

          yield* dnsZone.fail("track.fernhill.example", "Timeout");

          const lookupFailed = yield* client.organizations
            .verifyTrackingDomain({ params })
            .pipe(Effect.flip);

          assert.strictEqual(lookupFailed._tag, "DnsLookupFailed");

          const afterTimeout = yield* client.organizations.get({ params });

          assert.strictEqual(
            afterTimeout.trackingDomainLastCheck?.problem,
            "wrong-target"
          );

          yield* dnsZone.set("track.fernhill.example", [
            cnameRecord("TRACK.MAILQUILT.TEST."),
          ]);

          const verified = yield* client.organizations.verifyTrackingDomain({
            params,
          });

          assert.isNotNull(verified.trackingDomainVerifiedAt);
          assert.strictEqual(
            verified.trackingDomainLastCheck?.status,
            "verified"
          );
          assert.isNull(verified.trackingDomainLastCheck?.problem);
          assert.deepStrictEqual(
            verified.trackingDomainLastCheck?.foundTargets,
            [TRACKING_TARGET]
          );

          const unchanged = yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "Track.Fernhill.Example" },
          });

          assert.isNotNull(unchanged.trackingDomainVerifiedAt);

          const renamed = yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "links.fernhill.example" },
          });

          assert.strictEqual(renamed.trackingDomain, "links.fernhill.example");
          assert.isNull(renamed.trackingDomainVerifiedAt);
          assert.isNull(renamed.trackingDomainLastCheck);

          const cleared = yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: null },
          });

          assert.isNull(cleared.trackingDomain);
          assert.isNull(cleared.trackingDomainVerifiedAt);
          assert.isNull(cleared.trackingDomainLastCheck);
        })
    );

    test.effect(
      "previews and applies ephemeral Cloudflare CNAME push without overwriting conflicts, records security event, and rate-limits 10/10min per user",
      () =>
        Effect.gen(function* cloudflarePushFlow() {
          const { client, params } = yield* ownOrganization;
          const cfOutbox = yield* CloudflareDnsOutbox;
          const dnsZone = yield* DnsZone;

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.cf-org.example" },
          });

          yield* cfOutbox.setZoneName("cf-org.example");

          yield* cfOutbox.setExisting("track.cf-org.example", [
            {
              content: "legacy.other.example",
              id: "rec-conflict",
              name: "track.cf-org.example",
              type: "CNAME",
            },
          ]);

          const conflictPreview =
            yield* client.organizations.publishTrackingDomainCloudflareDns({
              params,
              payload: {
                apiToken: Redacted.make("cf_ephemeral_token_1"),
                mode: "preview",
              },
            });

          assert.strictEqual(conflictPreview.mode, "preview");
          assert.strictEqual(conflictPreview.zoneName, "cf-org.example");
          assert.strictEqual(
            conflictPreview.actions[0]?.action,
            "skip-existing-conflict"
          );

          yield* cfOutbox.setExisting("track.cf-org.example", []);

          const createPreview =
            yield* client.organizations.publishTrackingDomainCloudflareDns({
              params,
              payload: {
                apiToken: Redacted.make("cf_ephemeral_token_2"),
                mode: "preview",
              },
            });

          assert.strictEqual(createPreview.mode, "preview");
          assert.strictEqual(createPreview.actions[0]?.action, "create");
          assert.strictEqual(createPreview.actions[0]?.type, "CNAME");
          assert.strictEqual(
            createPreview.actions[0]?.content,
            TRACKING_TARGET
          );

          yield* dnsZone.set("track.cf-org.example", [
            cnameRecord(TRACKING_TARGET),
          ]);

          const applied =
            yield* client.organizations.publishTrackingDomainCloudflareDns({
              params,
              payload: {
                apiToken: Redacted.make("cf_ephemeral_token_2"),
                mode: "apply",
              },
            });

          assert.strictEqual(applied.mode, "apply");

          if (applied.mode === "apply") {
            assert.strictEqual(applied.appliedCount, 1);
            assert.strictEqual(applied.skippedCount, 0);
            assert.isNotNull(applied.organization.trackingDomainVerifiedAt);
          }

          const writes = yield* cfOutbox.created;

          const trackingWrite = writes.find(
            (write) => write.name === "track.cf-org.example"
          );

          assert.isDefined(trackingWrite);
          assert.strictEqual(trackingWrite?.type, "CNAME");
          assert.strictEqual(trackingWrite?.content, TRACKING_TARGET);

          const securityEvents = yield* client.securityEvents.list({
            params,
            query: {},
          });

          assert.isTrue(
            securityEvents.events.some(
              (event) => event.kind === "tracking_domain_dns_published"
            )
          );

          for (
            let index = 3;
            index < CLOUDFLARE_DNS_PUSH_LIMIT.max;
            index += 1
          ) {
            yield* client.organizations.publishTrackingDomainCloudflareDns({
              params,
              payload: {
                apiToken: Redacted.make("cf_ephemeral_token_rl"),
                mode: "preview",
              },
            });
          }

          const limited = yield* client.organizations
            .publishTrackingDomainCloudflareDns({
              params,
              payload: {
                apiToken: Redacted.make("cf_ephemeral_token_rl"),
                mode: "preview",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(limited._tag, "RateLimited");

          const secondOwnerCookie = yield* signedInPerson;
          const secondClient = yield* clientWithCookie(secondOwnerCookie);
          const fetchApp = yield* AppFetch;

          const secondOrg = yield* secondClient.organizations.create({
            payload: { name: "CF HTTP Rate Limit Org" },
          });

          yield* secondClient.organizations.updateTrackingDomain({
            params: { organizationId: secondOrg.id },
            payload: { trackingDomain: "track.cf-http-rl.example" },
          });

          for (
            let index = 0;
            index < CLOUDFLARE_DNS_PUSH_LIMIT.max;
            index += 1
          ) {
            const ok = yield* Effect.promise(() =>
              fetchApp(
                `${APP_URL}/api/organizations/${secondOrg.id}/tracking-domain/cloudflare-dns`,
                {
                  body: JSON.stringify({
                    apiToken: "cf_ephemeral_http_rl",
                    mode: "preview",
                  }),
                  headers: {
                    "content-type": "application/json",
                    cookie: secondOwnerCookie,
                    origin: APP_URL,
                  },
                  method: "POST",
                }
              )
            );

            assert.strictEqual(ok.status, 200);
          }

          const httpLimited = yield* Effect.promise(() =>
            fetchApp(
              `${APP_URL}/api/organizations/${secondOrg.id}/tracking-domain/cloudflare-dns`,
              {
                body: JSON.stringify({
                  apiToken: "cf_ephemeral_http_rl",
                  mode: "preview",
                }),
                headers: {
                  "content-type": "application/json",
                  cookie: secondOwnerCookie,
                  origin: APP_URL,
                },
                method: "POST",
              }
            )
          );

          assert.strictEqual(httpLimited.status, 429);
          assert.strictEqual(
            httpLimited.headers.get("ratelimit-limit"),
            String(CLOUDFLARE_DNS_PUSH_LIMIT.max)
          );
          assert.strictEqual(
            httpLimited.headers.get("ratelimit-remaining"),
            "0"
          );
          const retryAfter = Number(httpLimited.headers.get("retry-after"));
          assert.isTrue(Number.isFinite(retryAfter));
          assert.isAbove(retryAfter, 0);
          assert.isAtMost(retryAfter, CLOUDFLARE_DNS_PUSH_LIMIT.minutes * 60);
        })
    );

    test.effect(
      "enforces TLS_ALLOW_SECRET in constant time and allows only APP_URL, PUBLIC_PAGES_URL, and active verified tracking domains",
      () =>
        Effect.gen(function* tlsAllowChecks() {
          const { client, params } = yield* ownOrganization;
          const instanceAdmin = yield* adminClient;
          const fetchApp = yield* AppFetch;
          const dnsZone = yield* DnsZone;

          const ask = (
            query: string,
            options?: {
              readonly auth?: string | null;
              readonly origin?: string;
            }
          ) =>
            Effect.promise(() => {
              const headers: Record<string, string> = {};

              if (options?.auth !== null) {
                headers.authorization = options?.auth ?? `Bearer ${TLS_SECRET}`;
              }

              return fetchApp(
                `${options?.origin ?? APP_URL}/api/internal/tls-allow${query}`,
                { headers }
              );
            });

          assert.strictEqual(
            (yield* ask("?domain=mailquilt.test", { auth: null })).status,
            403
          );
          assert.strictEqual(
            (yield* ask("?domain=mailquilt.test", { auth: "Basic abc" }))
              .status,
            403
          );
          assert.strictEqual(
            (yield* ask("?domain=mailquilt.test", { auth: "Bearer " })).status,
            403
          );
          assert.strictEqual(
            (yield* ask("?domain=mailquilt.test", {
              auth: "Bearer wrong-secret",
            })).status,
            403
          );
          assert.strictEqual(
            (yield* ask("?domain=mailquilt.test", {
              auth: `Bearer ${TLS_SECRET}x`,
            })).status,
            403
          );

          assert.strictEqual((yield* ask("")).status, 403);
          assert.strictEqual((yield* ask("?domain=")).status, 403);
          assert.strictEqual(
            (yield* ask("?domain=a.example&domain=mailquilt.test")).status,
            403
          );
          assert.strictEqual(
            (yield* ask("?domain=*.mailquilt.test")).status,
            403
          );
          assert.strictEqual(
            (yield* ask("?domain=mailquilt.test:443")).status,
            403
          );
          assert.strictEqual(
            (yield* ask("?domain=unknown.attacker.example")).status,
            403
          );

          const appOk = yield* ask("?domain=MAILQUILT.TEST.");

          assert.strictEqual(appOk.status, 200);
          assert.strictEqual(appOk.headers.get("cache-control"), "no-store");

          assert.strictEqual(
            (yield* ask("?domain=pages.mailquilt.test")).status,
            200
          );

          assert.strictEqual(
            (yield* ask("?domain=pages.mailquilt.test", {
              origin: "http://127.0.0.1:3000",
            })).status,
            200
          );
          assert.strictEqual(
            (yield* ask("?domain=pages.mailquilt.test", {
              origin: PUBLIC_PAGES_ORIGIN,
            })).status,
            404
          );
          assert.strictEqual(
            (yield* Effect.promise(() =>
              fetchApp(
                `${APP_URL}/api/internal/tls-allow?domain=pages.mailquilt.test`,
                {
                  headers: {
                    authorization: `Bearer ${TLS_SECRET}`,
                    host: "pages.mailquilt.test.",
                  },
                }
              )
            )).status,
            404
          );
          assert.strictEqual(
            (yield* Effect.promise(() =>
              fetchApp(
                `${APP_URL}/api/internal/tls-allow?domain=pages.mailquilt.test`,
                {
                  headers: {
                    authorization: `Bearer ${TLS_SECRET}`,
                    host: "evil.example/path",
                  },
                }
              )
            )).status,
            404
          );
          assert.strictEqual(
            (yield* Effect.promise(() =>
              fetchApp(
                `${APP_URL}/api/internal/tls-allow?domain=pages.mailquilt.test`,
                {
                  headers: {
                    authorization: `Bearer ${TLS_SECRET}`,
                    host: ".",
                  },
                }
              )
            )).status,
            404
          );

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.tls-org.example" },
          });

          assert.strictEqual(
            (yield* ask("?domain=track.tls-org.example")).status,
            403
          );

          yield* dnsZone.set("track.tls-org.example", [
            cnameRecord(TRACKING_TARGET),
          ]);
          yield* client.organizations.verifyTrackingDomain({ params });

          assert.strictEqual(
            (yield* ask("?domain=Track.Tls-Org.Example.")).status,
            200
          );
          assert.strictEqual(
            (yield* ask("?domain=evil.track.tls-org.example")).status,
            403
          );

          yield* instanceAdmin.instance.suspendOrganization({
            params,
            payload: { reason: "Abuse investigation" },
          });

          assert.strictEqual(
            (yield* ask("?domain=track.tls-org.example")).status,
            403
          );

          yield* instanceAdmin.instance.unsuspendOrganization({ params });

          assert.strictEqual(
            (yield* ask("?domain=track.tls-org.example")).status,
            200
          );

          yield* dnsZone.set("track.tls-org.example", []);
          yield* client.organizations.verifyTrackingDomain({ params });

          assert.strictEqual(
            (yield* ask("?domain=track.tls-org.example")).status,
            403
          );
        })
    );

    test.effect(
      "refuses /t/o and /t/c on hosted installs when a previously verified tracking domain loses verification",
      () =>
        Effect.gen(function* hostedTrackingRequiresVerification() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const fetchApp = yield* AppFetch;
          const worker = yield* QueueWorker;
          const dnsZone = yield* DnsZone;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });
          yield* addReadySendingDomain(owner, DomainName.make("acme.example"));

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_SERVER,
          });

          const list = yield* newList(owner, "Subscribers");

          yield* client.lists.update({
            params: { ...params, listId: list.id },
            payload: { doubleOptIn: false, name: "Subscribers" },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "reader@example.com", listIds: [list.id] },
          });

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.revoked-hosted.example" },
          });
          yield* dnsZone.set("track.revoked-hosted.example", [
            cnameRecord(TRACKING_TARGET),
          ]);
          yield* client.organizations.verifyTrackingDomain({ params });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p><a href="https://example.com/offer">Offer</a></p>',
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Hosted verification check",
              trackClicks: true,
              trackOpens: true,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const [email] = yield* sentWith("Hosted verification check");
          const html = email?.html ?? "";

          const openMatch =
            /https:\/\/track\.revoked-hosted\.example(?<path>\/t\/o\?token=[^"&]+)/u.exec(
              html
            );

          const clickMatch =
            /https:\/\/track\.revoked-hosted\.example(?<path>\/t\/c\?token=[^"&]+)/u.exec(
              html
            );

          assert.isNotNull(openMatch);
          assert.isNotNull(clickMatch);

          yield* dnsZone.set("track.revoked-hosted.example", []);
          yield* client.organizations.verifyTrackingDomain({ params });

          const openBlocked = yield* Effect.promise(() =>
            fetchApp(
              `https://track.revoked-hosted.example${openMatch?.groups?.path ?? ""}`,
              { redirect: "manual" }
            )
          );

          const clickBlocked = yield* Effect.promise(() =>
            fetchApp(
              `https://track.revoked-hosted.example${clickMatch?.groups?.path ?? ""}`,
              { redirect: "manual" }
            )
          );

          assert.strictEqual(openBlocked.status, 404);
          assert.strictEqual(clickBlocked.status, 404);
        })
    );
  }
);

layer(makeTestApp(), { timeout: "2 minutes" })(
  "Internal TLS allow endpoint when TLS_ALLOW_SECRET is unset",
  (test) => {
    test.effect("returns 404 when TLS_ALLOW_SECRET is not configured", () =>
      Effect.gen(function* disabledTlsAllow() {
        const fetchApp = yield* AppFetch;

        const response = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}/api/internal/tls-allow?domain=mailquilt.test`, {
            headers: { authorization: `Bearer ${TLS_SECRET}` },
          })
        );

        assert.strictEqual(response.status, 404);
        assert.strictEqual(response.headers.get("cache-control"), "no-store");
      })
    );
  }
);
