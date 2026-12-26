import { assert, layer } from "@effect/vitest";
import {
  DeploymentMode,
  makeInMemoryRateLimiter,
  makeTrackingDomainCache,
  Organizations,
  PublicPagesUrl,
  signClickToken,
  SignedTokens,
  signedTokensLayer,
  signOpenToken,
  StartScheduledCampaign,
  TrackingDomainCache,
  TrackingRecorder,
} from "@repo/core";
import { cnameRecord, DnsZone } from "@repo/core/testing";
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { Clock, Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter } from "effect/http";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { AuthConfig } from "../src/auth/config.ts";
import { API_CSP } from "../src/security-headers.ts";
import { TrackingRateLimiter, TrackingRoutes } from "../src/tracking/routes.ts";
import { ownOrganization } from "./accounts.ts";
import { newList, sentWith } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  AppFetchWithClock,
  makeTestApp,
  QueueWorker,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const SMTP_SERVER = {
  from: { email: "hello@acme.example" },
  name: "Tracking Relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

const TRACK_OPEN_SRC = /<img src="(?<src>[^"]*\/t\/o\?token=[^"]+)"/u;

const TRACK_CLICK_HREFS = /href="(?<href>[^"]*\/t\/c\?token=[^"]+)"/gu;

const JS_ALERT_URL = ["javascript", "alert(1)"].join(":");

const setupOrganization = Effect.gen(function* setUpOrg() {
  const owner = yield* ownOrganization;
  const { client, params } = owner;

  const connection = yield* client.providerConnections.create({
    params,
    payload: SMTP_SERVER,
  });

  const list = yield* newList(owner, "Newsletter");

  yield* client.organizations.updatePostalAddress({
    params,
    payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
  });
  yield* addReadySendingDomain(owner);

  return { ...owner, connectionId: connection.id, listId: list.id };
});

const fetchNoRedirect = (path: string) =>
  Effect.gen(function* fetchRaw() {
    const fetch = yield* AppFetch;

    return yield* Effect.promise(() =>
      fetch(`${APP_URL}${path}`, { redirect: "manual" })
    );
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Open and click tracking (self-hosted)",
  (test) => {
    test.effect(
      "sets, normalizes, and clears an Organization's tracking domain",
      () =>
        Effect.gen(function* trackingDomainCrud() {
          const { client, params } = yield* ownOrganization;

          const initial = yield* client.organizations.get({ params });

          assert.isNull(initial.trackingDomain);

          const updated = yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "Track.Acme.Example" },
          });

          assert.strictEqual(updated.trackingDomain, "track.acme.example");

          const cleared = yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: null },
          });

          assert.isNull(cleared.trackingDomain);
        })
    );

    test.effect(
      "leaves HTML untouched when tracking toggles are off (default)",
      () =>
        Effect.gen(function* trackingOff() {
          const owner = yield* setupOrganization;
          const { client, params } = owner;

          yield* client.contacts.create({
            params,
            payload: { email: "plain@example.com", listIds: [owner.listId] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<html><body><p><a href="https://example.com/story">Story</a></p></body></html>',
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Untracked issue",
            },
          });

          assert.isFalse(campaign.trackOpens);
          assert.isFalse(campaign.trackClicks);

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* (yield* QueueWorker).deliverAll;

          const [email] = yield* sentWith("Untracked issue");

          assert.isDefined(email);
          const html = email.html ?? "";

          assert.include(html, 'href="https://example.com/story"');
          assert.notMatch(html, TRACK_OPEN_SRC);
          assert.strictEqual([...html.matchAll(TRACK_CLICK_HREFS)].length, 0);
        })
    );

    test.effect(
      "rewrites links, injects pixel, records opens and clicks, and rejects invalid or dangerous tokens",
      () =>
        Effect.gen(function* fullTrackingFlow() {
          const owner = yield* setupOrganization;
          const { client, params } = owner;
          const sql = yield* SqlClient.SqlClient;

          const contact = yield* client.contacts.create({
            params,
            payload: { email: "reader@example.com", listIds: [owner.listId] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: [
                "<html><body>",
                '<p><a href="https://example.com/article?ref=mail&amp;page=2">Article</a></p>',
                '<p><a href="mailto:hello@acme.example">Email</a></p>',
                '<p><a href="#footer">Jump</a></p>',
                "</body></html>",
              ].join(""),
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Tracked issue",
              trackClicks: true,
              trackOpens: true,
            },
          });

          assert.isTrue(campaign.trackOpens);
          assert.isTrue(campaign.trackClicks);

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* (yield* QueueWorker).deliverAll;

          const [email] = yield* sentWith("Tracked issue");

          assert.isDefined(email);
          const html = email.html ?? "";

          assert.include(
            email.text,
            "https://example.com/article?ref=mail&page=2"
          );
          assert.notInclude(email.text, "/t/c?token=");
          assert.notInclude(email.text, "/t/o?token=");

          assert.include(html, 'href="mailto:hello@acme.example"');
          assert.include(html, 'href="#footer"');
          assert.include(html, `${APP_URL}/unsubscribe?token=`);
          assert.include(html, `${APP_URL}/preferences?token=`);

          const openMatch = TRACK_OPEN_SRC.exec(html);
          const clickMatches = [...html.matchAll(TRACK_CLICK_HREFS)];

          assert.isNotNull(openMatch);
          assert.strictEqual(clickMatches.length, 1);

          const openUrl = openMatch?.groups?.src ?? "";
          const clickUrl = clickMatches[0]?.groups?.href ?? "";

          assert.isTrue(openUrl.startsWith(`${APP_URL}/t/o?token=`));
          assert.isTrue(clickUrl.startsWith(`${APP_URL}/t/c?token=`));

          const openPath = openUrl.slice(APP_URL.length);
          const clickPath = clickUrl.slice(APP_URL.length);

          const openRes = yield* fetchNoRedirect(openPath);

          const gifBytes = new Uint8Array(
            yield* Effect.promise(() => openRes.arrayBuffer())
          );

          assert.strictEqual(openRes.status, 200);
          assert.strictEqual(openRes.headers.get("content-type"), "image/gif");
          assert.strictEqual(
            openRes.headers.get("cache-control"),
            "no-store, no-cache, must-revalidate, private"
          );
          assert.strictEqual(
            openRes.headers.get("x-content-type-options"),
            "nosniff"
          );
          assert.strictEqual(openRes.headers.get("x-frame-options"), "DENY");
          assert.strictEqual(
            openRes.headers.get("referrer-policy"),
            "no-referrer"
          );
          assert.strictEqual(openRes.headers.get("x-robots-tag"), "noindex");
          assert.strictEqual(
            openRes.headers.get("content-security-policy"),
            API_CSP
          );
          assert.isNull(openRes.headers.get("set-cookie"));
          assert.deepStrictEqual(
            gifBytes.slice(0, 6),
            new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
          );

          const openRes2 = yield* fetchNoRedirect(openPath);

          assert.strictEqual(openRes2.status, 200);

          const clickRes = yield* fetchNoRedirect(clickPath);

          assert.strictEqual(clickRes.status, 302);
          assert.strictEqual(
            clickRes.headers.get("location"),
            "https://example.com/article?ref=mail&page=2"
          );
          assert.strictEqual(clickRes.headers.get("cache-control"), "no-store");
          assert.strictEqual(
            clickRes.headers.get("referrer-policy"),
            "no-referrer"
          );
          assert.strictEqual(
            clickRes.headers.get("x-content-type-options"),
            "nosniff"
          );
          assert.strictEqual(clickRes.headers.get("x-frame-options"), "DENY");
          assert.strictEqual(clickRes.headers.get("x-robots-tag"), "noindex");
          assert.strictEqual(
            clickRes.headers.get("content-security-policy"),
            API_CSP
          );
          assert.isNull(clickRes.headers.get("set-cookie"));

          const clickRes2 = yield* fetchNoRedirect(clickPath);

          assert.strictEqual(clickRes2.status, 302);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.opened, 1);
          assert.strictEqual(report.clicked, 1);
          assert.isTrue(report.opensInflatedByPrivacyProtection);
          assert.strictEqual(report.links.length, 1);
          assert.strictEqual(
            report.links[0]?.url,
            "https://example.com/article?ref=mail&page=2"
          );
          assert.strictEqual(report.links[0]?.totalClicks, 2);
          assert.strictEqual(report.links[0]?.uniqueClicks, 1);

          const refreshedContact = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.strictEqual(refreshedContact.engagement.opened, 1);
          assert.strictEqual(refreshedContact.engagement.clicked, 1);
          assert.isNotNull(refreshedContact.engagement.lastOpenedAt);
          assert.isNotNull(refreshedContact.engagement.lastClickedAt);

          const rawEvents = yield* sql<{
            readonly kind: string;
            readonly url: string | null;
            readonly count: number;
          }>`
            select kind, url, count(*)::int as count
            from delivery_events
            where campaign_id = ${campaign.id}
              and kind in ('opened', 'clicked')
            group by kind, url
            order by kind
          `;

          assert.deepStrictEqual(rawEvents, [
            {
              count: 2,
              kind: "clicked",
              url: "https://example.com/article?ref=mail&page=2",
            },
            { count: 2, kind: "opened", url: null },
          ]);

          const openToken = openPath.slice("/t/o?token=".length);
          const clickToken = clickPath.slice("/t/c?token=".length);
          const tagStart = clickToken.lastIndexOf(".") + 1;
          const tamperedClick = `${clickToken.slice(0, tagStart)}${clickToken[tagStart] === "a" ? "b" : "a"}${clickToken.slice(tagStart + 1)}`;

          const missingOpen = yield* fetchNoRedirect("/t/o");
          const missingClick = yield* fetchNoRedirect("/t/c");

          const tamperedClickRes = yield* fetchNoRedirect(
            `/t/c?token=${tamperedClick}`
          );

          const crossPurposeOpen = yield* fetchNoRedirect(
            `/t/o?token=${clickToken}`
          );

          const crossPurposeClick = yield* fetchNoRedirect(
            `/t/c?token=${openToken}`
          );

          assert.strictEqual(missingOpen.status, 404);
          assert.strictEqual(missingClick.status, 404);
          assert.strictEqual(tamperedClickRes.status, 404);
          assert.strictEqual(crossPurposeOpen.status, 404);
          assert.strictEqual(crossPurposeClick.status, 404);

          const dangerousToken = yield* Effect.gen(function* signDangerous() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(
              "track-click",
              JSON.stringify([
                params.organizationId,
                campaign.id,
                contact.id,
                JS_ALERT_URL,
              ])
            );
          }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

          const dangerousRes = yield* fetchNoRedirect(
            `/t/c?token=${dangerousToken}`
          );

          assert.strictEqual(dangerousRes.status, 404);
          assert.isNull(dangerousRes.headers.get("location"));
        })
    );

    test.effect(
      "uses the Organization's custom trackingDomain in rewritten links and pixel",
      () =>
        Effect.gen(function* customTrackingDomain() {
          const owner = yield* setupOrganization;
          const { client, params } = owner;

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.acme.example" },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "custom@example.com", listIds: [owner.listId] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p><a href="https://example.com/offer">Offer</a></p>',
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Custom domain issue",
              trackClicks: true,
              trackOpens: true,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* (yield* QueueWorker).deliverAll;

          const [email] = yield* sentWith("Custom domain issue");

          assert.isDefined(email);
          assert.include(email.html, "https://track.acme.example/t/o?token=");
          assert.include(email.html, "https://track.acme.example/t/c?token=");

          const openMatch = TRACK_OPEN_SRC.exec(email.html ?? "");

          const clickMatches = [
            ...(email.html ?? "").matchAll(TRACK_CLICK_HREFS),
          ];

          assert.isNotNull(openMatch);
          assert.strictEqual(clickMatches.length, 1);

          const openUrl = openMatch?.groups?.src ?? "";
          const clickUrl = clickMatches[0]?.groups?.href ?? "";
          const openPath = openUrl.slice("https://track.acme.example".length);
          const clickPath = clickUrl.slice("https://track.acme.example".length);
          const fetch = yield* AppFetch;

          const openOnAppHost = yield* fetchNoRedirect(openPath);
          const clickOnAppHost = yield* fetchNoRedirect(clickPath);

          assert.strictEqual(openOnAppHost.status, 404);
          assert.strictEqual(clickOnAppHost.status, 404);
          assert.isNull(clickOnAppHost.headers.get("location"));

          const openOnWrongHost = yield* Effect.promise(() =>
            fetch(`https://other.example${openPath}`, { redirect: "manual" })
          );

          const clickOnWrongHost = yield* Effect.promise(() =>
            fetch(`https://other.example${clickPath}`, { redirect: "manual" })
          );

          assert.strictEqual(openOnWrongHost.status, 404);
          assert.strictEqual(clickOnWrongHost.status, 404);
          assert.isNull(clickOnWrongHost.headers.get("location"));

          const openOnCustomHost = yield* Effect.promise(() =>
            fetch(openUrl, { redirect: "manual" })
          );

          const clickOnCustomHost = yield* Effect.promise(() =>
            fetch(clickUrl, { redirect: "manual" })
          );

          assert.strictEqual(openOnCustomHost.status, 200);
          assert.strictEqual(clickOnCustomHost.status, 302);
          assert.strictEqual(
            clickOnCustomHost.headers.get("location"),
            "https://example.com/offer"
          );

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.opened, 1);
          assert.strictEqual(report.clicked, 1);
        })
    );
  }
);

layer(makeTestApp({ hosted: true }), { timeout: "2 minutes" })(
  "Open and click tracking (hosted mode enforcement)",
  (test) => {
    test.effect(
      "requires a configured trackingDomain to create, update, send, or schedule a tracked Campaign on hosted installs",
      () =>
        Effect.gen(function* hostedGuards() {
          const owner = yield* setupOrganization;
          const { client, params } = owner;

          yield* client.contacts.create({
            params,
            payload: { email: "hosted@example.com", listIds: [owner.listId] },
          });

          const untracked = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p><a href="https://example.com">Hello</a></p>',
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Hosted untracked",
            },
          });

          const createWithOpens = yield* client.campaigns
            .create({
              params,
              payload: {
                excludedListIds: [],
                from: { email: "news@acme.example" },
                html: "<p>Hello</p>",
                listIds: [owner.listId],
                providerConnectionId: owner.connectionId,
                subject: "Hosted opens",
                trackOpens: true,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(createWithOpens._tag, "TrackingDomainRequired");

          const updateWithClicks = yield* client.campaigns
            .update({
              params: { ...params, campaignId: untracked.id },
              payload: {
                excludedListIds: [],
                from: { email: "news@acme.example" },
                html: '<p><a href="https://example.com">Hello</a></p>',
                listIds: [owner.listId],
                providerConnectionId: owner.connectionId,
                subject: "Hosted clicks",
                trackClicks: true,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(updateWithClicks._tag, "TrackingDomainRequired");

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.hosted.example" },
          });

          const stillUnverified = yield* client.campaigns
            .update({
              params: { ...params, campaignId: untracked.id },
              payload: {
                excludedListIds: [],
                from: { email: "news@acme.example" },
                html: '<p><a href="https://example.com">Hello</a></p>',
                listIds: [owner.listId],
                providerConnectionId: owner.connectionId,
                subject: "Hosted unverified",
                trackClicks: true,
                trackOpens: true,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(stillUnverified._tag, "TrackingDomainRequired");

          const dnsZone = yield* DnsZone;

          yield* dnsZone.set("track.hosted.example", [
            cnameRecord("mailquilt.test"),
          ]);
          yield* client.organizations.verifyTrackingDomain({ params });

          const tracked = yield* client.campaigns.update({
            params: { ...params, campaignId: untracked.id },
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p><a href="https://example.com">Hello</a></p>',
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Hosted tracked",
              trackClicks: true,
              trackOpens: true,
            },
          });

          assert.isTrue(tracked.trackOpens);
          assert.isTrue(tracked.trackClicks);

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: null },
          });

          const sendBlocked = yield* client.campaigns
            .send({ params: { ...params, campaignId: tracked.id } })
            .pipe(Effect.flip);

          assert.strictEqual(sendBlocked._tag, "TrackingDomainRequired");

          const scheduleBlocked = yield* client.campaigns
            .schedule({
              params: { ...params, campaignId: tracked.id },
              payload: {
                localDateTime: "2099-12-01T09:00",
                timeZone: "Europe/London",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(scheduleBlocked._tag, "TrackingDomainRequired");
        })
    );

    test.effect(
      "returns a scheduled tracked Campaign to draft with tracking-domain-required and blocks resuming a paused tracked Campaign when trackingDomain is cleared",
      () =>
        Effect.gen(function* hostedScheduledAndResumeGuards() {
          const owner = yield* setupOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;

          const singleOptInList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Hosted Single Opt-In" },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "scheduled-hosted@example.com",
              listIds: [singleOptInList.id],
            },
          });

          const dnsZone = yield* DnsZone;

          yield* dnsZone.set("track.hosted.example", [
            cnameRecord("mailquilt.test"),
          ]);
          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.hosted.example" },
          });
          yield* client.organizations.verifyTrackingDomain({ params });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p><a href="https://example.com">Hello</a></p>',
              listIds: [singleOptInList.id],
              providerConnectionId: owner.connectionId,
              subject: "Hosted scheduled tracked",
              trackClicks: true,
              trackOpens: true,
            },
          });

          const campaignParams = { ...params, campaignId: campaign.id };

          const scheduled = yield* client.campaigns.schedule({
            params: campaignParams,
            payload: {
              localDateTime: "2099-12-01T09:00",
              timeZone: "Europe/London",
            },
          });

          assert.isNotNull(scheduled.schedule);

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: null },
          });

          if (scheduled.schedule !== null) {
            yield* worker.deliver(
              new StartScheduledCampaign({
                at: scheduled.schedule.at,
                campaignId: campaign.id,
                organizationId: params.organizationId,
              })
            );
          }

          const missed = yield* client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(missed.status, "draft");
          assert.strictEqual(
            missed.schedule?.missed,
            "tracking-domain-required"
          );
          assert.isEmpty(yield* sentWith("Hosted scheduled tracked"));

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.hosted.example" },
          });
          yield* client.organizations.verifyTrackingDomain({ params });

          yield* client.campaigns.send({ params: campaignParams });
          yield* client.campaigns.pause({ params: campaignParams });

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: null },
          });

          const resumeBlocked = yield* client.campaigns
            .resume({ params: campaignParams })
            .pipe(Effect.flip);

          assert.strictEqual(resumeBlocked._tag, "TrackingDomainRequired");

          const stillPaused = yield* client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(stillPaused.status, "paused");

          yield* client.organizations.updateTrackingDomain({
            params,
            payload: { trackingDomain: "track.hosted.example" },
          });
          yield* client.organizations.verifyTrackingDomain({ params });

          const resumed = yield* client.campaigns.resume({
            params: campaignParams,
          });

          assert.strictEqual(resumed.status, "sending");

          yield* worker.deliverAll;
        })
    );
  }
);

layer(makeTestApp({ trackingRecorder: "batched" }), { timeout: "2 minutes" })(
  "Open and click tracking (micro-batched recorder)",
  (test) => {
    test.effect(
      "returns 200 GIF and 302 redirect immediately with security headers, preserves receivedAt for likely_machine_open, coalesces aggregates, and triggers matching Automations after flush",
      () =>
        Effect.gen(function* batchedHttpTrackingFlow() {
          const now = yield* TestClock.withLive(Clock.currentTimeMillis);

          yield* TestClock.setTime(now);

          const owner = yield* setupOrganization;
          const { client, params } = owner;
          const fetchWithClock = yield* AppFetchWithClock;
          const recorder = yield* TrackingRecorder;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const humanTag = yield* client.tags.create({
            params,
            payload: { name: "Batched Human Open" },
          });

          const clickTag = yield* client.tags.create({
            params,
            payload: { name: "Batched Link Click" },
          });

          const humanOpenAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "tag_human",
                steps: [
                  {
                    id: "tag_human",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: humanTag.id,
                  },
                ],
                trigger: {
                  excludeMachineOpens: true,
                  kind: "email_opened",
                  reEntry: "once",
                },
              },
              name: "Batched Human Open Trigger",
            },
          });

          const clickAuto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "tag_click",
                steps: [
                  {
                    id: "tag_click",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: clickTag.id,
                  },
                ],
                trigger: {
                  kind: "link_clicked",
                  reEntry: "once",
                  url: "https://example.com/batched-article",
                },
              },
              name: "Batched Click Trigger",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: humanOpenAuto.id },
          });
          yield* client.automations.publish({
            params: { ...params, automationId: clickAuto.id },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: "batched@example.com",
              listIds: [owner.listId],
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p><a href="https://example.com/batched-article">Read</a></p>',
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Batched tracked issue",
              trackClicks: true,
              trackOpens: true,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const [email] = yield* sentWith("Batched tracked issue");
          const html = email?.html ?? "";
          const openMatch = TRACK_OPEN_SRC.exec(html);
          const clickMatches = [...html.matchAll(TRACK_CLICK_HREFS)];

          assert.isNotNull(openMatch);
          assert.strictEqual(clickMatches.length, 1);

          const openUrl = openMatch?.groups?.src ?? "";
          const clickUrl = clickMatches[0]?.groups?.href ?? "";

          const machineOpenRes = yield* fetchWithClock(openUrl, {
            headers: {
              "user-agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124.0.0.0",
            },
            redirect: "manual",
          });

          assert.strictEqual(machineOpenRes.status, 200);
          assert.strictEqual(
            machineOpenRes.headers.get("content-type"),
            "image/gif"
          );
          assert.strictEqual(
            machineOpenRes.headers.get("cache-control"),
            "no-store, no-cache, must-revalidate, private"
          );
          assert.strictEqual(
            machineOpenRes.headers.get("referrer-policy"),
            "no-referrer"
          );
          assert.strictEqual(
            machineOpenRes.headers.get("content-security-policy"),
            API_CSP
          );
          assert.strictEqual(
            machineOpenRes.headers.get("x-content-type-options"),
            "nosniff"
          );
          assert.strictEqual(
            machineOpenRes.headers.get("x-robots-tag"),
            "noindex"
          );

          yield* TestClock.adjust("5 seconds");
          yield* recorder.flush;
          yield* worker.deliverAll;

          const afterSubTwoSecondOpen = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.deepStrictEqual(afterSubTwoSecondOpen.tags, []);

          const humanOpenRes = yield* fetchWithClock(openUrl, {
            headers: {
              "user-agent":
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124.0.0.0",
            },
            redirect: "manual",
          });

          const clickRes1 = yield* fetchWithClock(clickUrl, {
            redirect: "manual",
          });

          const clickRes2 = yield* fetchWithClock(clickUrl, {
            redirect: "manual",
          });

          assert.strictEqual(humanOpenRes.status, 200);
          assert.strictEqual(clickRes1.status, 302);
          assert.strictEqual(clickRes2.status, 302);
          assert.strictEqual(
            clickRes1.headers.get("location"),
            "https://example.com/batched-article"
          );
          assert.strictEqual(
            clickRes1.headers.get("cache-control"),
            "no-store"
          );
          assert.strictEqual(
            clickRes1.headers.get("referrer-policy"),
            "no-referrer"
          );
          assert.strictEqual(
            clickRes1.headers.get("content-security-policy"),
            API_CSP
          );

          yield* recorder.flush;
          yield* worker.deliverAll;

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.opened, 1);
          assert.strictEqual(report.clicked, 1);
          assert.strictEqual(report.humanClicked, 1);
          assert.strictEqual(report.links.length, 1);
          assert.strictEqual(
            report.links[0]?.url,
            "https://example.com/batched-article"
          );
          assert.strictEqual(report.links[0]?.totalClicks, 2);
          assert.strictEqual(report.links[0]?.uniqueClicks, 1);
          assert.strictEqual(report.links[0]?.humanClicks, 2);
          assert.strictEqual(report.links[0]?.uniqueHumanClicks, 1);

          const refreshedContact = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.strictEqual(refreshedContact.engagement.opened, 1);
          assert.strictEqual(refreshedContact.engagement.clicked, 1);
          assert.deepStrictEqual(
            refreshedContact.tags.map((tag) => tag.id).toSorted(),
            [clickTag.id, humanTag.id].toSorted()
          );

          const rawOpens = yield* sql<{
            readonly likely_machine_open: boolean;
          }>`
            select likely_machine_open
            from delivery_events
            where campaign_id = ${campaign.id}
              and kind = 'opened'
            order by id asc
          `;

          assert.deepStrictEqual(rawOpens, [
            { likely_machine_open: true },
            { likely_machine_open: false },
          ]);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "returns 200/302 without writing extra delivery_events when tracking hits per-target rate limits",
      () =>
        Effect.gen(function* throttledTracking() {
          const owner = yield* setupOrganization;
          const { client, params } = owner;
          const { organizationId } = params;
          const worker = yield* QueueWorker;
          const recorder = yield* TrackingRecorder;
          const fetchWithClock = yield* AppFetchWithClock;
          const sql = yield* SqlClient.SqlClient;

          yield* client.contacts.create({
            params,
            payload: { email: "throttle@example.com", listIds: [owner.listId] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<html><body><p><a href="https://example.com/throttle">Link</a></p></body></html>',
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Throttle test",
              trackClicks: true,
              trackOpens: true,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const sent = yield* sentWith("Throttle test");
          const openUrl = sent[0]?.html?.match(TRACK_OPEN_SRC)?.groups?.src;

          const clickUrl = [
            ...(sent[0]?.html?.matchAll(TRACK_CLICK_HREFS) ?? []),
          ][0]?.groups?.href;

          assert.isDefined(openUrl);
          assert.isDefined(clickUrl);

          for (let attempt = 0; attempt < 13; attempt += 1) {
            const openRes = yield* fetchWithClock(openUrl, {
              headers: {
                "user-agent":
                  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/124.0.0.0",
              },
              redirect: "manual",
            });

            const clickRes = yield* fetchWithClock(clickUrl, {
              redirect: "manual",
            });

            assert.strictEqual(openRes.status, 200);
            assert.strictEqual(
              openRes.headers.get("content-type"),
              "image/gif"
            );
            assert.strictEqual(clickRes.status, 302);
            assert.strictEqual(
              clickRes.headers.get("location"),
              "https://example.com/throttle"
            );
          }

          yield* recorder.flush;

          const rows = yield* sql<{
            readonly count: number;
            readonly kind: string;
          }>`
            select kind, count(*)::int as count
            from delivery_events
            where organization_id = ${organizationId}
              and campaign_id = ${campaign.id}
            group by kind
            order by kind asc
          `;

          assert.deepStrictEqual(rows, [
            { count: 10, kind: "clicked" },
            { count: 10, kind: "opened" },
            { count: 1, kind: "sent" },
          ]);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "returns 200/302 without recording when TrackingRateLimiter throws a defect",
      () =>
        Effect.gen(function* defectingTrackingLimiter() {
          let recordedOpens = 0;
          let recordedClicks = 0;

          const orgId = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn02q"
          );

          const campaignId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084sn02q"
          );

          const contactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn02q"
          );

          const tokensLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          const openToken = yield* signOpenToken({
            campaignId,
            contactId,
            organizationId: orgId,
          }).pipe(Effect.provide(tokensLayer));

          const clickToken = yield* signClickToken({
            campaignId,
            contactId,
            organizationId: orgId,
            url: "https://example.com/safe-redirect",
          }).pipe(Effect.provide(tokensLayer));

          const testDeps = Layer.mergeAll(
            tokensLayer,
            Layer.succeed(AuthConfig, {
              appUrl: APP_URL,
              clientIpHeader: Option.none(),
              secret: Redacted.make("test-auth-secret-at-least-32-chars!!"),
              socialProviders: {
                github: Option.none(),
                google: Option.none(),
              },
            }),
            Layer.succeed(TrackingDomainCache, makeTrackingDomainCache()),
            Layer.succeed(DeploymentMode, { hosted: false }),
            Layer.succeed(PublicPagesUrl, {
              origin: APP_URL,
              separateDomain: false,
            }),
            Layer.mock(Organizations, {
              trackingDomain: Effect.succeed(
                Option.some({
                  domain: null,
                  verifiedAt: null,
                })
              ),
            }),
            Layer.succeed(TrackingRateLimiter, {
              consume: () => Effect.die(new Error("limiter crashed")),
            }),
            Layer.succeed(TrackingRecorder, {
              flush: Effect.void,
              recordClick: () =>
                Effect.sync(() => {
                  recordedClicks += 1;
                }),
              recordOpen: () =>
                Effect.sync(() => {
                  recordedOpens += 1;
                }),
            })
          );

          const ctx = yield* Layer.build(testDeps);
          const { dispose, handler } = HttpRouter.toWebHandler(TrackingRoutes);

          try {
            const openRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${APP_URL}/t/o?token=${encodeURIComponent(openToken)}`
                ),
                ctx
              )
            );

            const clickRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${APP_URL}/t/c?token=${encodeURIComponent(clickToken)}`,
                  { redirect: "manual" }
                ),
                ctx
              )
            );

            assert.strictEqual(openRes.status, 200);
            assert.strictEqual(
              openRes.headers.get("content-type"),
              "image/gif"
            );
            assert.strictEqual(clickRes.status, 302);
            assert.strictEqual(
              clickRes.headers.get("location"),
              "https://example.com/safe-redirect"
            );
            assert.strictEqual(recordedOpens, 0);
            assert.strictEqual(recordedClicks, 0);
          } finally {
            yield* Effect.promise(() => dispose());
          }
        })
    );

    test.effect(
      "swallows TrackingRecorder defects and still returns 200 GIF and 302 redirect with security headers",
      () =>
        Effect.gen(function* defectingTrackingRecorder() {
          const orgId = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn02q"
          );

          const campaignId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084sn02q"
          );

          const contactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn02q"
          );

          const tokensLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);

          const openToken = yield* signOpenToken({
            campaignId,
            contactId,
            organizationId: orgId,
          }).pipe(Effect.provide(tokensLayer));

          const clickToken = yield* signClickToken({
            campaignId,
            contactId,
            organizationId: orgId,
            url: "https://example.com/still-redirects",
          }).pipe(Effect.provide(tokensLayer));

          const testDeps = Layer.mergeAll(
            tokensLayer,
            Layer.succeed(AuthConfig, {
              appUrl: APP_URL,
              clientIpHeader: Option.none(),
              secret: Redacted.make("test-auth-secret-at-least-32-chars!!"),
              socialProviders: {
                github: Option.none(),
                google: Option.none(),
              },
            }),
            Layer.succeed(TrackingDomainCache, makeTrackingDomainCache()),
            Layer.succeed(DeploymentMode, { hosted: false }),
            Layer.succeed(PublicPagesUrl, {
              origin: APP_URL,
              separateDomain: false,
            }),
            Layer.mock(Organizations, {
              trackingDomain: Effect.succeed(
                Option.some({
                  domain: null,
                  verifiedAt: null,
                })
              ),
            }),
            Layer.succeed(TrackingRecorder, {
              flush: Effect.void,
              recordClick: () => Effect.die(new Error("click recorder failed")),
              recordOpen: () => Effect.die(new Error("open recorder failed")),
            })
          );

          const ctx = yield* Layer.build(testDeps);
          const { dispose, handler } = HttpRouter.toWebHandler(TrackingRoutes);

          try {
            const openRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${APP_URL}/t/o?token=${encodeURIComponent(openToken)}`
                ),
                ctx
              )
            );

            const clickRes = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${APP_URL}/t/c?token=${encodeURIComponent(clickToken)}`,
                  { redirect: "manual" }
                ),
                ctx
              )
            );

            assert.strictEqual(openRes.status, 200);
            assert.strictEqual(
              openRes.headers.get("content-type"),
              "image/gif"
            );
            assert.strictEqual(
              openRes.headers.get("content-security-policy"),
              API_CSP
            );
            assert.strictEqual(clickRes.status, 302);
            assert.strictEqual(
              clickRes.headers.get("location"),
              "https://example.com/still-redirects"
            );
            assert.strictEqual(
              clickRes.headers.get("referrer-policy"),
              "no-referrer"
            );
          } finally {
            yield* Effect.promise(() => dispose());
          }
        })
    );

    test.effect(
      "enforces per-IP 120/min tracking rate limit while still returning 200 GIF / 302 redirect and allowing other IPs",
      () =>
        Effect.gen(function* perIpTrackingRateLimit() {
          let recordedOpens = 0;
          let recordedClicks = 0;

          const orgId = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn02q"
          );

          const campaignId = CampaignIdSchema.make(
            "cmp_01h455vb4pex5vsknk084sn02q"
          );

          const tokensLayer = signedTokensLayer(TEST_ENCRYPTION_KEYS);
          const limiter = makeInMemoryRateLimiter();

          const openTokens = yield* Effect.forEach(
            Array.from({ length: 122 }, (_, index) => index),
            (index) =>
              signOpenToken({
                campaignId,
                contactId: ContactIdSchema.make(
                  `cnt_01h455vb4pex5vsknk084${String(index).padStart(5, "0")}`
                ),
                organizationId: orgId,
              })
          ).pipe(Effect.provide(tokensLayer));

          const clickTokens = yield* Effect.forEach(
            Array.from({ length: 122 }, (_, index) => index),
            (index) =>
              signClickToken({
                campaignId,
                contactId: ContactIdSchema.make(
                  `cnt_01h455vb4pex5vsknk084${String(index).padStart(5, "0")}`
                ),
                organizationId: orgId,
                url: `https://example.com/p/${index}`,
              })
          ).pipe(Effect.provide(tokensLayer));

          const testDeps = Layer.mergeAll(
            tokensLayer,
            Layer.succeed(AuthConfig, {
              appUrl: APP_URL,
              clientIpHeader: Option.some("x-forwarded-for"),
              secret: Redacted.make("test-auth-secret-at-least-32-chars!!"),
              socialProviders: {
                github: Option.none(),
                google: Option.none(),
              },
            }),
            Layer.succeed(TrackingDomainCache, makeTrackingDomainCache()),
            Layer.succeed(DeploymentMode, { hosted: false }),
            Layer.succeed(PublicPagesUrl, {
              origin: APP_URL,
              separateDomain: false,
            }),
            Layer.mock(Organizations, {
              trackingDomain: Effect.succeed(
                Option.some({
                  domain: null,
                  verifiedAt: null,
                })
              ),
            }),
            Layer.succeed(TrackingRateLimiter, limiter),
            Layer.succeed(TrackingRecorder, {
              flush: Effect.void,
              recordClick: () =>
                Effect.sync(() => {
                  recordedClicks += 1;
                }),
              recordOpen: () =>
                Effect.sync(() => {
                  recordedOpens += 1;
                }),
            })
          );

          const ctx = yield* Layer.build(testDeps);
          const { dispose, handler } = HttpRouter.toWebHandler(TrackingRoutes);

          try {
            for (let index = 0; index < 121; index += 1) {
              const token = openTokens[index] ?? assert.fail();

              const res = yield* Effect.promise(() =>
                handler(
                  new Request(
                    `${APP_URL}/t/o?token=${encodeURIComponent(token)}`,
                    { headers: { "x-forwarded-for": "203.0.113.50" } }
                  ),
                  ctx
                )
              );

              assert.strictEqual(res.status, 200);
            }

            assert.strictEqual(recordedOpens, 120);

            const otherIpOpen = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${APP_URL}/t/o?token=${encodeURIComponent(openTokens[121] ?? assert.fail())}`,
                  { headers: { "x-forwarded-for": "203.0.113.51" } }
                ),
                ctx
              )
            );

            assert.strictEqual(otherIpOpen.status, 200);
            assert.strictEqual(recordedOpens, 121);

            for (let index = 0; index < 121; index += 1) {
              const token = clickTokens[index] ?? assert.fail();

              const res = yield* Effect.promise(() =>
                handler(
                  new Request(
                    `${APP_URL}/t/c?token=${encodeURIComponent(token)}`,
                    {
                      headers: { "x-forwarded-for": "203.0.113.60" },
                      redirect: "manual",
                    }
                  ),
                  ctx
                )
              );

              assert.strictEqual(res.status, 302);
            }

            assert.strictEqual(recordedClicks, 120);

            const otherIpClick = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${APP_URL}/t/c?token=${encodeURIComponent(clickTokens[121] ?? assert.fail())}`,
                  {
                    headers: { "x-forwarded-for": "203.0.113.61" },
                    redirect: "manual",
                  }
                ),
                ctx
              )
            );

            assert.strictEqual(otherIpClick.status, 302);
            assert.strictEqual(recordedClicks, 121);
          } finally {
            yield* Effect.promise(() => dispose());
          }
        })
    );
  }
);
