import { assert, layer } from "@effect/vitest";
import {
  addCalendarDays,
  ARCHIVE_PUBLIC_RATE_LIMIT,
  formatCalendarDayInTimeZone,
} from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithCookie,
  signedInClient,
  signedInPerson,
  uniqueEmail,
  uniqueIp,
} from "./accounts.ts";
import {
  APP_URL,
  AppFetch,
  InstanceAdminCookie,
  makeTestApp,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const fetchArchive = (pathname: string, ip = uniqueIp(), origin = APP_URL) =>
  Effect.gen(function* callArchive() {
    const fetch = yield* AppFetch;

    return yield* Effect.promise(() =>
      fetch(`${origin}${pathname}`, {
        headers: { [TRUSTED_IP_HEADER]: ip },
      })
    );
  });

layer(TestApp, { timeout: 60_000 })(
  "growth analytics and public web archive",
  (it) => {
    it.effect(
      "aggregates 7d/30d/90d growth, churn, human vs bot engagement, top campaigns, and enforces listId & tenant isolation",
      () =>
        Effect.gen(function* testGrowthAnalytics() {
          const client = yield* signedInClient;
          const otherClient = yield* signedInClient;
          const sql = yield* SqlClient.SqlClient;

          const org = yield* client.organizations.create({
            payload: { name: "Growth Analytics Co" },
          });

          const otherOrg = yield* otherClient.organizations.create({
            payload: { name: "Foreign Co" },
          });

          const listA = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "Newsletter" },
          });

          const listB = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "Product Updates" },
          });

          const foreignList = yield* otherClient.lists.create({
            params: { organizationId: otherOrg.id },
            payload: { name: "Other List" },
          });

          const c1 = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: uniqueEmail(), listIds: [listA.id] },
          });

          const c2 = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: uniqueEmail(), listIds: [listA.id] },
          });

          const c3 = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: uniqueEmail(), listIds: [listB.id] },
          });

          yield* client.contacts.unsubscribe({
            params: {
              contactId: c2.id,
              listId: listA.id,
              organizationId: org.id,
            },
          });

          yield* sql`
            update contacts
            set opted_out_at = now()
            where organization_id = ${org.id}
              and id = ${c3.id}
          `;

          yield* client.suppressions.add({
            params: { organizationId: org.id },
            payload: { emails: [uniqueEmail()] },
          });

          yield* sql`
            insert into suppressions (id, organization_id, email, reason)
            values
              ('sup_01h455vb4pex5vsknk084sn0a1', ${org.id}, ${uniqueEmail()}, 'hard-bounce'),
              ('sup_01h455vb4pex5vsknk084sn0a2', ${org.id}, ${uniqueEmail()}, 'complaint')
          `;

          const campaign = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "news@growth.example", name: "Growth" },
              html: "<p>Hello world</p>",
              listIds: [listA.id],
              providerConnectionId: null,
              subject: "Top Performer Issue",
              trackClicks: true,
              trackOpens: true,
            },
          });

          yield* sql`
            update campaigns
            set status = 'sent',
                recipients_total = 100,
                recipients_sent = 100,
                sent_at = now()
            where organization_id = ${org.id}
              and id = ${campaign.id}
          `;

          yield* sql`
            insert into campaign_totals (
              organization_id, campaign_id, sent, bounced, sync_bounced,
              hard_bounced, soft_bounced, complained, unsubscribed,
              opened, clicked, human_clicked, bot_clicks, review_clicks
            ) values (
              ${org.id}, ${campaign.id}, 100, 2, 0,
              2, 0, 0, 1,
              52, 24, 18, 5, 1
            )
          `;

          yield* sql`
            insert into delivery_events (
              organization_id, campaign_id, contact_id, kind,
              click_classification, bot_score, bot_reasons, occurred_at
            ) values
              (${org.id}, ${campaign.id}, ${c1.id}, 'sent', null, null, null, now()),
              (${org.id}, ${campaign.id}, ${c1.id}, 'opened', null, null, null, now()),
              (${org.id}, ${campaign.id}, ${c1.id}, 'clicked', 'human', 0, '[]'::jsonb, now()),
              (${org.id}, ${campaign.id}, ${c2.id}, 'clicked', 'bot', 85, '["known_scanner_ua"]'::jsonb, now()),
              (${org.id}, ${campaign.id}, ${c2.id}, 'bounced', null, null, null, now())
          `;

          const result7 = yield* client.analytics.growth({
            params: { organizationId: org.id },
            query: { days: "7" },
          });

          assert.strictEqual(result7.windowDays, 7);
          assert.strictEqual(result7.listId, null);
          assert.strictEqual(result7.growthSeries.length, 7);
          assert.strictEqual(result7.engagementSeries.length, 7);
          assert.strictEqual(result7.summary.activeSubscribedContacts, 1);
          assert.strictEqual(result7.summary.newContacts, 3);
          assert.strictEqual(result7.summary.unsubscribed, 1);
          assert.strictEqual(result7.summary.optedOut, 1);
          assert.strictEqual(result7.summary.bounced, 1);
          assert.strictEqual(result7.summary.complained, 1);
          assert.strictEqual(result7.summary.netDelta, -1);
          assert.strictEqual(result7.summary.totalSent, 1);
          assert.strictEqual(result7.summary.totalOpened, 1);
          assert.strictEqual(result7.summary.totalHumanClicked, 1);
          assert.strictEqual(result7.summary.totalBotClicked, 1);
          assert.strictEqual(result7.topCampaigns.length, 1);
          assert.strictEqual(result7.topCampaigns[0]?.id, campaign.id);
          assert.strictEqual(
            result7.topCampaigns[0]?.name,
            "Top Performer Issue"
          );
          assert.strictEqual(result7.topCampaigns[0]?.sentCount, 100);
          assert.isAbove(result7.topCampaigns[0]?.humanClickRate ?? 0, 0.17);

          const result90 = yield* client.analytics.growth({
            params: { organizationId: org.id },
            query: { days: "90" },
          });

          assert.strictEqual(result90.windowDays, 90);
          assert.strictEqual(result90.growthSeries.length, 90);
          assert.strictEqual(result90.engagementSeries.length, 90);

          const listScoped = yield* client.analytics.growth({
            params: { organizationId: org.id },
            query: { days: "30", listId: listA.id },
          });

          assert.strictEqual(listScoped.listId, listA.id);
          assert.strictEqual(listScoped.summary.activeSubscribedContacts, 1);
          assert.strictEqual(listScoped.summary.newContacts, 2);
          assert.strictEqual(listScoped.summary.unsubscribed, 1);
          assert.strictEqual(listScoped.summary.netDelta, 1);
          assert.strictEqual(listScoped.topCampaigns.length, 1);

          const legacyCampaign = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "news@growth.example", name: "Growth" },
              html: "<p>Legacy pre-NHI issue</p>",
              listIds: [listA.id],
              providerConnectionId: null,
              subject: "Legacy Pre-NHI Winner",
              trackClicks: true,
              trackOpens: true,
            },
          });

          yield* sql`
            update campaigns
            set status = 'sent',
                recipients_total = 100,
                recipients_sent = 100,
                sent_at = now()
            where organization_id = ${org.id}
              and id = ${legacyCampaign.id}
          `;

          yield* sql`
            insert into campaign_totals (
              organization_id, campaign_id, sent, bounced, sync_bounced,
              hard_bounced, soft_bounced, complained, unsubscribed,
              opened, clicked, human_clicked, bot_clicks, review_clicks
            ) values (
              ${org.id}, ${legacyCampaign.id}, 100, 0, 0,
              0, 0, 0, 0,
              60, 40, 0, 0, 0
            )
          `;

          const ranked = yield* client.analytics.growth({
            params: { organizationId: org.id },
            query: { days: "7", listId: listA.id },
          });

          assert.strictEqual(ranked.topCampaigns.length, 2);
          assert.strictEqual(ranked.topCampaigns[0]?.id, legacyCampaign.id);
          assert.strictEqual(ranked.topCampaigns[0]?.humanClickRate, 0.4);
          assert.strictEqual(ranked.topCampaigns[1]?.id, campaign.id);

          const listBScoped = yield* client.analytics.growth({
            params: { organizationId: org.id },
            query: { days: "30", listId: listB.id },
          });

          assert.strictEqual(listBScoped.summary.activeSubscribedContacts, 0);
          assert.strictEqual(listBScoped.topCampaigns.length, 0);

          const foreignListErr = yield* client.analytics
            .growth({
              params: { organizationId: org.id },
              query: { days: "30", listId: foreignList.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignListErr._tag, "ListNotFound");

          const crossOrgErr = yield* otherClient.analytics
            .growth({
              params: { organizationId: org.id },
              query: { days: "30" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(crossOrgErr._tag, "OrganizationNotFound");
        })
    );

    it.effect(
      "supports custom from/to historical ranges, upper-bound filtering, historical growthRate baseline, non-UTC tz bucketing, and 400 rejections",
      () =>
        Effect.gen(function* testCustomRangeAndTimezone() {
          const cookie = yield* signedInPerson;
          const client = yield* clientWithCookie(cookie);
          const fetch = yield* AppFetch;
          const sql = yield* SqlClient.SqlClient;

          const org = yield* client.organizations.create({
            payload: { name: "Historical Growth Co" },
          });

          const list = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "Main List" },
          });

          const todayUtc = formatCalendarDayInTimeZone(new Date(), "UTC");
          const baselineDay = addCalendarDays(todayUtc, -30);
          const windowStart = addCalendarDays(todayUtc, -20);
          const boundaryDay = addCalendarDays(todayUtc, -15);
          const nextBoundaryDay = addCalendarDays(todayUtc, -14);
          const windowEnd = addCalendarDays(todayUtc, -10);
          const postWindowDay = addCalendarDays(todayUtc, -2);
          const futureDay = addCalendarDays(todayUtc, 2);

          for (let i = 0; i < 4; i += 1) {
            const c = yield* client.contacts.create({
              params: { organizationId: org.id },
              payload: { email: uniqueEmail(), listIds: [list.id] },
            });

            yield* sql`
              update contacts
              set created_at = ${`${baselineDay}T12:00:00.000Z`}::timestamptz
              where organization_id = ${org.id} and id = ${c.id}
            `;

            yield* sql`
              update subscriptions
              set created_at = ${`${baselineDay}T12:00:00.000Z`}::timestamptz
              where organization_id = ${org.id} and contact_id = ${c.id}
            `;
          }

          const inWindow1 = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: uniqueEmail(), listIds: [list.id] },
          });

          const boundaryContact = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: uniqueEmail(), listIds: [list.id] },
          });

          yield* sql`
            update contacts
            set created_at = ${`${windowStart}T12:00:00.000Z`}::timestamptz
            where organization_id = ${org.id} and id = ${inWindow1.id}
          `;

          yield* sql`
            update subscriptions
            set created_at = ${`${windowStart}T12:00:00.000Z`}::timestamptz
            where organization_id = ${org.id} and contact_id = ${inWindow1.id}
          `;

          yield* sql`
            update contacts
            set created_at = ${`${boundaryDay}T20:00:00.000Z`}::timestamptz
            where organization_id = ${org.id} and id = ${boundaryContact.id}
          `;

          yield* sql`
            update subscriptions
            set created_at = ${`${boundaryDay}T20:00:00.000Z`}::timestamptz
            where organization_id = ${org.id} and contact_id = ${boundaryContact.id}
          `;

          for (let i = 0; i < 4; i += 1) {
            const c = yield* client.contacts.create({
              params: { organizationId: org.id },
              payload: { email: uniqueEmail(), listIds: [list.id] },
            });

            yield* sql`
              update contacts
              set created_at = ${`${postWindowDay}T12:00:00.000Z`}::timestamptz
              where organization_id = ${org.id} and id = ${c.id}
            `;

            yield* sql`
              update subscriptions
              set created_at = ${`${postWindowDay}T12:00:00.000Z`}::timestamptz
              where organization_id = ${org.id} and contact_id = ${c.id}
            `;
          }

          yield* sql`
            insert into suppressions (id, organization_id, email, reason, created_at)
            values (
              'sup_01h455vb4pex5vsknk084sn0z9',
              ${org.id},
              ${uniqueEmail()},
              'hard-bounce',
              ${`${postWindowDay}T12:00:00.000Z`}::timestamptz
            )
          `;

          const inWindowCampaign = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "news@hist.example", name: "Historical" },
              html: "<p>In window</p>",
              listIds: [list.id],
              providerConnectionId: null,
              subject: "Historical Issue",
              trackClicks: true,
              trackOpens: true,
            },
          });

          const postWindowCampaign = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "news@hist.example", name: "Historical" },
              html: "<p>Post window</p>",
              listIds: [list.id],
              providerConnectionId: null,
              subject: "Post-Window Issue",
              trackClicks: true,
              trackOpens: true,
            },
          });

          yield* sql`
            update campaigns
            set status = 'sent', recipients_total = 10, recipients_sent = 10,
                sent_at = ${`${boundaryDay}T20:00:00.000Z`}::timestamptz
            where organization_id = ${org.id} and id = ${inWindowCampaign.id}
          `;

          yield* sql`
            update campaigns
            set status = 'sent', recipients_total = 50, recipients_sent = 50,
                sent_at = ${`${postWindowDay}T12:00:00.000Z`}::timestamptz
            where organization_id = ${org.id} and id = ${postWindowCampaign.id}
          `;

          yield* sql.unsafe(`
            do $$
            declare
              m timestamp := date_trunc('month', now() at time zone 'UTC') - interval '1 month';
            begin
              execute format(
                'create table if not exists %I partition of delivery_events for values from (%L) to (%L)',
                'delivery_events_' || to_char(m, 'YYYY_MM'),
                m at time zone 'UTC',
                (m + interval '1 month') at time zone 'UTC'
              );
            end
            $$`);

          yield* sql`
            insert into delivery_events (
              organization_id, campaign_id, contact_id, kind,
              click_classification, bot_score, bot_reasons, occurred_at
            ) values
              (${org.id}, ${inWindowCampaign.id}, ${boundaryContact.id}, 'sent', null, null, null, ${`${boundaryDay}T20:00:00.000Z`}::timestamptz),
              (${org.id}, ${inWindowCampaign.id}, ${boundaryContact.id}, 'clicked', 'human', 0, '[]'::jsonb, ${`${boundaryDay}T20:00:00.000Z`}::timestamptz),
              (${org.id}, ${postWindowCampaign.id}, ${inWindow1.id}, 'sent', null, null, null, ${`${postWindowDay}T12:00:00.000Z`}::timestamptz),
              (${org.id}, ${postWindowCampaign.id}, ${inWindow1.id}, 'opened', null, null, null, ${`${postWindowDay}T12:00:00.000Z`}::timestamptz)
          `;

          const histUtc = yield* client.analytics.growth({
            params: { organizationId: org.id },
            query: { from: windowStart, to: windowEnd, tz: "UTC" },
          });

          assert.strictEqual(histUtc.from, windowStart);
          assert.strictEqual(histUtc.to, windowEnd);
          assert.strictEqual(histUtc.timeZone, "UTC");
          assert.strictEqual(histUtc.windowDays, 11);
          assert.strictEqual(histUtc.growthSeries.length, 11);
          assert.strictEqual(histUtc.summary.activeSubscribedContacts, 10);
          assert.strictEqual(histUtc.summary.newContacts, 2);
          assert.strictEqual(histUtc.summary.bounced, 0);
          assert.strictEqual(histUtc.summary.netDelta, 2);
          assert.strictEqual(histUtc.summary.growthRate, 0.5);
          assert.strictEqual(histUtc.summary.totalSent, 1);
          assert.strictEqual(histUtc.summary.totalOpened, 0);
          assert.strictEqual(histUtc.summary.totalHumanClicked, 1);
          assert.strictEqual(histUtc.topCampaigns.length, 1);
          assert.strictEqual(histUtc.topCampaigns[0]?.id, inWindowCampaign.id);

          const utcBoundaryGrowth = histUtc.growthSeries.find(
            (b) => b.date === boundaryDay
          );

          const utcNextGrowth = histUtc.growthSeries.find(
            (b) => b.date === nextBoundaryDay
          );

          const utcBoundaryEngagement = histUtc.engagementSeries.find(
            (b) => b.date === boundaryDay
          );

          assert.strictEqual(utcBoundaryGrowth?.newContacts, 1);
          assert.strictEqual(utcNextGrowth?.newContacts, 0);
          assert.strictEqual(utcBoundaryEngagement?.humanClicked, 1);

          const histIst = yield* client.analytics.growth({
            params: { organizationId: org.id },
            query: { from: windowStart, to: windowEnd, tz: "Asia/Kolkata" },
          });

          assert.strictEqual(histIst.timeZone, "Asia/Kolkata");
          assert.strictEqual(histIst.summary.newContacts, 2);
          assert.strictEqual(histIst.summary.growthRate, 0.5);

          const istBoundaryGrowth = histIst.growthSeries.find(
            (b) => b.date === boundaryDay
          );

          const istNextGrowth = histIst.growthSeries.find(
            (b) => b.date === nextBoundaryDay
          );

          const istNextEngagement = histIst.engagementSeries.find(
            (b) => b.date === nextBoundaryDay
          );

          assert.strictEqual(istBoundaryGrowth?.newContacts, 0);
          assert.strictEqual(istNextGrowth?.newContacts, 1);
          assert.strictEqual(istNextEngagement?.humanClicked, 1);

          for (const badQuery of [
            { from: windowStart },
            { from: windowEnd, to: windowStart },
            {
              from: addCalendarDays(todayUtc, -365),
              to: todayUtc,
            },
            { from: windowStart, to: futureDay },
          ]) {
            const err = yield* client.analytics
              .growth({
                params: { organizationId: org.id },
                query: badQuery,
              })
              .pipe(Effect.flip);

            assert.strictEqual(err._tag, "InvalidGrowthAnalyticsRange");
          }

          const badTzRes = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/api/organizations/${org.id}/analytics/growth?tz=Mars%2FOlympus_Mons`,
              { headers: { cookie } }
            )
          );

          assert.strictEqual(badTzRes.status, 400);

          const icuOnlyTzRes = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/api/organizations/${org.id}/analytics/growth?tz=US%2FPacific-New`,
              { headers: { cookie } }
            )
          );

          assert.strictEqual(icuOnlyTzRes.status, 400);

          const icuOnlyTzErr = yield* client.analytics
            .growth({
              params: { organizationId: org.id },
              query: { tz: "US/Pacific-New" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(icuOnlyTzErr._tag, "InvalidGrowthAnalyticsRange");

          const lowerCaseTzRes = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/api/organizations/${org.id}/analytics/growth?from=${windowStart}&to=${windowEnd}&tz=asia%2Fkolkata`,
              { headers: { cookie } }
            )
          );

          assert.strictEqual(lowerCaseTzRes.status, 200);

          const lowerCaseIst = yield* client.analytics.growth({
            params: { organizationId: org.id },
            query: { from: windowStart, to: windowEnd, tz: "asia/kolkata" },
          });

          assert.strictEqual(lowerCaseIst.timeZone, "Asia/Kolkata");
          assert.strictEqual(lowerCaseIst.summary.newContacts, 2);
          assert.strictEqual(
            lowerCaseIst.growthSeries.find((b) => b.date === nextBoundaryDay)
              ?.newContacts,
            1
          );
        })
    );

    it.effect(
      "serves opt-in public web archive and RSS with strict CSP: sandbox isolation, scrubbing, 404 privacy, and rate limits",
      () =>
        Effect.gen(function* testPublicArchive() {
          const client = yield* signedInClient;
          const otherClient = yield* signedInClient;
          const adminCookie = yield* InstanceAdminCookie;
          const adminClient = yield* clientWithCookie(adminCookie);
          const sql = yield* SqlClient.SqlClient;

          const org = yield* client.organizations.create({
            payload: { name: "Archive <Publisher> & Co" },
          });

          assert.isFalse(org.publicArchiveEnabled);
          assert.isNull(org.publicArchiveSlug);

          const otherOrg = yield* otherClient.organizations.create({
            payload: { name: "Second Publisher" },
          });

          const list = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "Readers" },
          });

          yield* client.lists.updateSignupForm({
            params: { listId: list.id, organizationId: org.id },
            payload: {
              buttonLabel: "Subscribe",
              description: null,
              enabled: true,
              heading: "Join Readers",
              slug: "archive-readers-signup",
              successMessage: null,
            },
          });

          const missingSlugErr = yield* client.organizations
            .updateArchiveSettings({
              params: { organizationId: org.id },
              payload: {
                description: null,
                enabled: true,
                slug: null,
                title: null,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(missingSlugErr._tag, "ArchiveSlugRequired");

          const enabledOrg = yield* client.organizations.updateArchiveSettings({
            params: { organizationId: org.id },
            payload: {
              description: `Notes & <script>bad()</script> updates`,
              enabled: true,
              slug: "fernhill-archive",
              title: `Fernhill <Dispatch>`,
            },
          });

          assert.isTrue(enabledOrg.publicArchiveEnabled);
          assert.strictEqual(enabledOrg.publicArchiveSlug, "fernhill-archive");

          const duplicateOrgSlugErr = yield* otherClient.organizations
            .updateArchiveSettings({
              params: { organizationId: otherOrg.id },
              payload: {
                description: null,
                enabled: true,
                slug: "fernhill-archive",
                title: null,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(duplicateOrgSlugErr._tag, "ArchiveSlugTaken");

          const draftCampaign = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "news@archive.example", name: "Fernhill" },
              html: [
                "<p>Hi {{ first_name | default: 'Subscriber' }} ({{ email }})!</p>",
                '<script>document.cookie="pwned=1"</script>',
                '<img src="/t/o?token=open_secret" alt="">',
                '<img src="https://cdn.example/pic.png" onerror="alert(1)" alt="cover">',
                '<a href="javascript:alert(2)">Bad</a>',
                '<a href="/t/c?token=click_secret">Tracked</a>',
                '<a href="/unsubscribe?token=unsub_secret">Unsub</a>',
              ].join(""),
              listIds: [list.id],
              preheader: "Issue <One> & Notes",
              providerConnectionId: null,
              subject: "Spring Issue & <Notes>",
            },
          });

          const unpublishedSent = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "news@archive.example", name: "Fernhill" },
              html: "<p>Private issue</p>",
              listIds: [list.id],
              providerConnectionId: null,
              subject: "Private Internal Update",
            },
          });

          yield* sql`
            update campaigns
            set status = 'sent', sent_at = now()
            where organization_id = ${org.id}
              and id = ${unpublishedSent.id}
          `;

          const updatedDraft = yield* client.campaigns.updateArchive({
            params: { campaignId: draftCampaign.id, organizationId: org.id },
            payload: {
              archiveSlug: "spring-issue-01",
              publishedToArchive: true,
            },
          });

          assert.isTrue(updatedDraft.publishedToArchive);
          assert.strictEqual(updatedDraft.archiveSlug, "spring-issue-01");
          assert.isNull(updatedDraft.archivedAt);

          const draftArchiveRes = yield* fetchArchive(
            "/archive/fernhill-archive/spring-issue-01"
          );

          assert.strictEqual(draftArchiveRes.status, 404);

          const draftBodyRes = yield* fetchArchive(
            "/archive/fernhill-archive/spring-issue-01/body"
          );

          assert.strictEqual(draftBodyRes.status, 404);

          const pausedCampaign = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "news@archive.example", name: "Fernhill" },
              html: "<p>Paused issue</p>",
              listIds: [list.id],
              providerConnectionId: null,
              subject: "Paused Issue",
            },
          });

          yield* client.campaigns.updateArchive({
            params: { campaignId: pausedCampaign.id, organizationId: org.id },
            payload: {
              archiveSlug: "paused-issue-01",
              publishedToArchive: true,
            },
          });

          yield* sql`
            update campaigns
            set status = 'paused'
            where organization_id = ${org.id}
              and id = ${pausedCampaign.id}
          `;

          const pausedRes = yield* fetchArchive(
            "/archive/fernhill-archive/paused-issue-01"
          );

          assert.strictEqual(pausedRes.status, 404);

          yield* sql`
            update campaigns
            set status = 'cancelled'
            where organization_id = ${org.id}
              and id = ${pausedCampaign.id}
          `;

          const cancelledRes = yield* fetchArchive(
            "/archive/fernhill-archive/paused-issue-01"
          );

          assert.strictEqual(cancelledRes.status, 404);

          yield* client.organizations.updateBrandKit({
            params: { organizationId: org.id },
            payload: {
              brandKit: {
                accentColor: "#D4380F",
                backgroundColor: "#FAFAFA",
                enforceBrandInCheck: true,
                fontFamily: "system-sans",
                footerAddress: "Fernhill Roasters, Portland OR",
                lockEmailStyleForMembers: false,
                logoUrl: null,
                maxHtmlKilobytes: 102,
                primaryColor: "#111113",
                socialLinks: [],
                textColor: "#111113",
              },
            },
          });

          const markdownCampaign = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              format: "markdown",
              from: { email: "news@archive.example", name: "Fernhill" },
              listIds: [list.id],
              markdown:
                "# Brand Kit Roast\n\nFresh **Ethiopian** beans from [Fernhill](https://fernhill.example).",
              providerConnectionId: null,
              subject: "Markdown Brand Kit Issue",
            },
          });

          yield* client.campaigns.updateArchive({
            params: {
              campaignId: markdownCampaign.id,
              organizationId: org.id,
            },
            payload: {
              archiveSlug: "markdown-brand-kit",
              publishedToArchive: true,
            },
          });

          yield* sql`
            update campaigns
            set status = 'sent', sent_at = now() - interval '1 hour', archived_at = now()
            where organization_id = ${org.id}
              and id = ${markdownCampaign.id}
          `;

          const mdBodyRes = yield* fetchArchive(
            "/archive/fernhill-archive/markdown-brand-kit/body"
          );

          assert.strictEqual(mdBodyRes.status, 200);
          const mdBodyHtml = yield* Effect.promise(() => mdBodyRes.text());

          assert.include(mdBodyHtml, "Brand Kit Roast");
          assert.include(mdBodyHtml, "<strong>Ethiopian</strong>");
          assert.include(mdBodyHtml, "#D4380F");
          assert.include(mdBodyHtml, 'target="_blank"');
          assert.include(mdBodyHtml, 'rel="noopener noreferrer"');

          const duplicateIssueSlugErr = yield* client.campaigns
            .updateArchive({
              params: {
                campaignId: unpublishedSent.id,
                organizationId: org.id,
              },
              payload: {
                archiveSlug: "spring-issue-01",
                publishedToArchive: true,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(duplicateIssueSlugErr._tag, "ArchiveSlugTaken");

          yield* sql`
            update campaigns
            set status = 'sent', sent_at = now(), archived_at = now()
            where organization_id = ${org.id}
              and id = ${draftCampaign.id}
          `;

          const indexRes = yield* fetchArchive("/archive/fernhill-archive");

          assert.strictEqual(indexRes.status, 200);
          assert.include(
            indexRes.headers.get("content-security-policy") ?? "",
            "default-src 'none'"
          );
          assert.include(
            indexRes.headers.get("content-security-policy") ?? "",
            "frame-ancestors 'none'"
          );
          assert.strictEqual(
            indexRes.headers.get("x-content-type-options"),
            "nosniff"
          );

          const indexHtml = yield* Effect.promise(() => indexRes.text());

          assert.include(indexHtml, "Fernhill &lt;Dispatch&gt;");
          assert.include(indexHtml, "Spring Issue &amp; &lt;Notes&gt;");
          assert.include(
            indexHtml,
            "/archive/fernhill-archive/spring-issue-01"
          );
          assert.include(indexHtml, "/archive/fernhill-archive/rss.xml");
          assert.include(indexHtml, "/subscribe/archive-readers-signup");
          assert.notInclude(indexHtml, "Private Internal Update");
          assert.notInclude(indexHtml, "<script>bad()");
          assert.include(indexHtml, "&lt;script&gt;bad()&lt;/script&gt;");

          const issueRes = yield* fetchArchive(
            "/archive/fernhill-archive/spring-issue-01"
          );

          assert.strictEqual(issueRes.status, 200);
          const issueHtml = yield* Effect.promise(() => issueRes.text());

          assert.include(
            issueHtml,
            'sandbox="allow-popups allow-popups-to-escape-sandbox"'
          );
          assert.include(
            issueHtml,
            "/archive/fernhill-archive/spring-issue-01/body"
          );

          const bodyRes = yield* fetchArchive(
            "/archive/fernhill-archive/spring-issue-01/body"
          );

          assert.strictEqual(bodyRes.status, 200);
          const bodyCsp = bodyRes.headers.get("content-security-policy") ?? "";

          assert.isTrue(
            bodyCsp.startsWith("sandbox "),
            `Expected sandbox CSP directive, got: ${bodyCsp}`
          );
          assert.notInclude(bodyCsp, "allow-same-origin");
          assert.notInclude(bodyCsp, "allow-scripts");
          assert.include(bodyCsp, "default-src 'none'");
          assert.include(bodyCsp, "style-src 'unsafe-inline'");
          assert.include(bodyCsp, "img-src https: data:");
          assert.include(bodyCsp, "frame-ancestors 'self'");
          assert.strictEqual(
            bodyRes.headers.get("x-content-type-options"),
            "nosniff"
          );
          assert.strictEqual(
            bodyRes.headers.get("x-frame-options"),
            "SAMEORIGIN"
          );

          const bodyHtml = yield* Effect.promise(() => bodyRes.text());

          assert.include(bodyHtml, "Hi Subscriber ()!");
          assert.notInclude(bodyHtml.toLowerCase(), "<script");
          assert.notInclude(bodyHtml.toLowerCase(), "onerror");
          assert.notInclude(bodyHtml.toLowerCase(), `${"java"}script:`);
          assert.notInclude(bodyHtml, "open_secret");
          assert.notInclude(bodyHtml, "click_secret");
          assert.notInclude(bodyHtml, "unsub_secret");

          const rssRes = yield* fetchArchive(
            "/archive/fernhill-archive/rss.xml"
          );

          assert.strictEqual(rssRes.status, 200);
          assert.strictEqual(
            rssRes.headers.get("content-type"),
            "application/rss+xml; charset=utf-8"
          );
          assert.strictEqual(
            rssRes.headers.get("cache-control"),
            "public, max-age=300"
          );

          const rssXml = yield* Effect.promise(() => rssRes.text());

          assert.include(rssXml, '<?xml version="1.0" encoding="UTF-8"?>');
          assert.include(rssXml, "<title>Fernhill &lt;Dispatch&gt;</title>");
          assert.include(
            rssXml,
            "<title>Spring Issue &amp; &lt;Notes&gt;</title>"
          );
          assert.notInclude(rssXml, "<script>");
          assert.notInclude(rssXml, "Private Internal Update");

          yield* adminClient.instance.suspendOrganization({
            params: { organizationId: org.id },
            payload: { reason: "Abuse review" },
          });

          const suspendedRes = yield* fetchArchive("/archive/fernhill-archive");

          assert.strictEqual(suspendedRes.status, 404);

          yield* adminClient.instance.unsuspendOrganization({
            params: { organizationId: org.id },
          });

          yield* client.organizations.updateArchiveSettings({
            params: { organizationId: org.id },
            payload: {
              description: null,
              enabled: false,
              slug: "fernhill-archive",
              title: null,
            },
          });

          const disabledRes = yield* fetchArchive("/archive/fernhill-archive");

          assert.strictEqual(disabledRes.status, 404);

          const rateLimitIp = uniqueIp();

          for (let i = 0; i < ARCHIVE_PUBLIC_RATE_LIMIT.max; i += 1) {
            const res = yield* fetchArchive(
              "/archive/nonexistent-slug",
              rateLimitIp
            );

            assert.strictEqual(res.status, 404);
          }

          const limitedRes = yield* fetchArchive(
            "/archive/nonexistent-slug",
            rateLimitIp
          );

          assert.strictEqual(limitedRes.status, 429);
          assert.isNotNull(limitedRes.headers.get("retry-after"));
        })
    );
  }
);

const HOSTED_PUBLIC_ORIGIN = "https://pages.mailquilt.test";

const HostedApp = makeTestApp({
  hosted: true,
  publicPagesUrl: HOSTED_PUBLIC_ORIGIN,
});

layer(HostedApp, { timeout: 60_000 })(
  "hosted origin isolation and read-only billing enforcement for archive routes",
  (it) => {
    it.effect(
      "serves /archive/* strictly on PUBLIC_PAGES_URL (404 on APP_URL) and blocks read-only writes",
      () =>
        Effect.gen(function* testHostedOriginAndReadOnlyArchive() {
          const client = yield* signedInClient;
          const sql = yield* SqlClient.SqlClient;

          const org = yield* client.organizations.create({
            payload: { name: "Hosted Archive Org" },
          });

          const list = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "Subscribers" },
          });

          yield* client.organizations.updateArchiveSettings({
            params: { organizationId: org.id },
            payload: {
              description: "Hosted dispatch",
              enabled: true,
              slug: "hosted-dispatch",
              title: "Hosted Dispatch",
            },
          });

          const campaign = yield* client.campaigns.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "news@hosted.example", name: "Hosted" },
              html: "<p>Hosted archive issue</p>",
              listIds: [list.id],
              providerConnectionId: null,
              subject: "Hosted Issue",
            },
          });

          yield* client.campaigns.updateArchive({
            params: { campaignId: campaign.id, organizationId: org.id },
            payload: {
              archiveSlug: "hosted-issue-1",
              publishedToArchive: true,
            },
          });

          yield* sql`
            update campaigns
            set status = 'sent', sent_at = now(), archived_at = now()
            where organization_id = ${org.id}
              and id = ${campaign.id}
          `;

          const appHostIndex = yield* fetchArchive(
            "/archive/hosted-dispatch",
            uniqueIp(),
            APP_URL
          );

          assert.strictEqual(appHostIndex.status, 404);

          const publicHostIndex = yield* fetchArchive(
            "/archive/hosted-dispatch",
            uniqueIp(),
            HOSTED_PUBLIC_ORIGIN
          );

          assert.strictEqual(publicHostIndex.status, 200);

          const publicHostBody = yield* fetchArchive(
            "/archive/hosted-dispatch/hosted-issue-1/body",
            uniqueIp(),
            HOSTED_PUBLIC_ORIGIN
          );

          assert.strictEqual(publicHostBody.status, 200);

          const publicHostRss = yield* fetchArchive(
            "/archive/hosted-dispatch/rss.xml",
            uniqueIp(),
            HOSTED_PUBLIC_ORIGIN
          );

          assert.strictEqual(publicHostRss.status, 200);
          const rssXml = yield* Effect.promise(() => publicHostRss.text());

          assert.include(
            rssXml,
            `${HOSTED_PUBLIC_ORIGIN}/archive/hosted-dispatch/hosted-issue-1`
          );

          yield* sql`
            update billing_accounts
            set status = 'read_only',
                read_only_since = now(),
                delete_after = now() + interval '30 days'
            where id = (
              select billing_account_id
              from organizations
              where id = ${org.id}
            )
          `;

          const orgArchiveErr = yield* client.organizations
            .updateArchiveSettings({
              params: { organizationId: org.id },
              payload: {
                description: null,
                enabled: true,
                slug: "hosted-readonly",
                title: null,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(orgArchiveErr._tag, "BillingAccountReadOnly");

          const campaignArchiveErr = yield* client.campaigns
            .updateArchive({
              params: { campaignId: campaign.id, organizationId: org.id },
              payload: { publishedToArchive: true },
            })
            .pipe(Effect.flip);

          assert.strictEqual(campaignArchiveErr._tag, "BillingAccountReadOnly");
        })
    );
  }
);
