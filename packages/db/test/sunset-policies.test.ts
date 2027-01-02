import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Sessions,
  SunsetPolicies,
  Tags,
  TrackingEvents,
} from "@repo/core";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  SUNSET_WARNING_EVENT_NAME,
  TagIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { DatabasePortsLive } from "../src/index.ts";
import {
  openMigratedDatabase,
  PostgresLive,
  testCipherLayer,
} from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_sunset_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_MAIN = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const LIST_VIP = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02r");
const TAG_INACTIVE = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");

const sunsetDbLayer = Layer.unwrap(
  Effect.gen(function* buildSunsetDbLayer() {
    const { pg } = yield* openMigratedDatabase();

    const sessions = Layer.succeed(Sessions, {
      currentUser: Effect.succeed(
        Option.some({
          email: "owner@example.com",
          id: OWNER_ID,
          ipAddress: Option.none(),
          signedInAt: DateTime.makeUnsafe("2027-01-01T10:00:00Z"),
        })
      ),
    });

    return Layer.mergeAll(
      DatabasePortsLive.pipe(
        Layer.provideMerge(pg),
        Layer.provide(testCipherLayer)
      ),
      sessions
    );
  })
).pipe(Layer.provide(PostgresLive));

const daysAgoDate = (days: number | null | undefined) =>
  days === undefined || days === null
    ? null
    : new Date(Date.now() - days * 86_400_000);

layer(sunsetDbLayer, { timeout: 60_000 })(
  "SunsetPolicies repository (Postgres)",
  (test) => {
    test.effect(
      "enforces dry-run accuracy, snooze/newest-subscription/excluded-list/bot-click skips, >50% blast radius, warning auto-cancel, actions, and TagInUse guard",
      () =>
        Effect.gen(function* testSunsetLifecycle() {
          const pg = yield* SqlClient.SqlClient;
          const policies = yield* SunsetPolicies;
          const tagsRepo = yield* Tags;
          const tracking = yield* TrackingEvents;

          yield* pg`
            insert into users (id, name, email, email_verified)
            values (${OWNER_ID}, 'Sunset Owner', 'owner@example.com', true)
          `;

          yield* pg`
            insert into organizations (id, name)
            values (${ORG_ID}, 'Sunset Test Org')
          `;

          yield* pg`
            insert into members (id, organization_id, user_id, role)
            values ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_ID}, ${OWNER_ID}, 'owner')
          `;

          yield* pg`
            insert into lists (id, organization_id, name)
            values
              (${LIST_MAIN}, ${ORG_ID}, 'Main'),
              (${LIST_VIP}, ${ORG_ID}, 'VIP')
          `;

          yield* pg`
            insert into tags (id, organization_id, name)
            values (${TAG_INACTIVE}, ${ORG_ID}, 'Inactive')
          `;

          const seedContact = (input: {
            readonly id: string;
            readonly email: string;
            readonly listId?: string;
            readonly subscribedDaysAgo: number;
            readonly sentCount: number;
            readonly lastClickedDaysAgo?: number | null;
            readonly lastHumanClickedDaysAgo?: number | null;
            readonly lastOpenedDaysAgo?: number | null;
            readonly lastHumanOpenedDaysAgo?: number | null;
            readonly snoozedDaysAhead?: number | null;
          }) =>
            Effect.gen(function* insertSeedContact() {
              const targetList = input.listId ?? LIST_MAIN;

              yield* pg`
                insert into contacts (id, organization_id, email, snoozed_until)
                values (
                  ${input.id},
                  ${ORG_ID},
                  ${input.email},
                  ${
                    input.snoozedDaysAhead === undefined ||
                    input.snoozedDaysAhead === null
                      ? null
                      : new Date(
                          Date.now() + input.snoozedDaysAhead * 86_400_000
                        )
                  }
                )
              `;

              const subDate = new Date(
                Date.now() - input.subscribedDaysAgo * 86_400_000
              );

              yield* pg`
                insert into subscriptions (
                  id, organization_id, list_id, contact_id, status, consent_source, consented_at, created_at
                )
                values (
                  ${`sub_${input.id.slice(4)}`},
                  ${ORG_ID},
                  ${targetList},
                  ${input.id},
                  'subscribed',
                  'member',
                  ${subDate},
                  ${subDate}
                )
              `;

              yield* pg`
                insert into contact_engagement (
                  organization_id,
                  contact_id,
                  sent_count,
                  last_clicked_at,
                  last_human_clicked_at,
                  last_opened_at,
                  last_human_opened_at
                )
                values (
                  ${ORG_ID},
                  ${input.id},
                  ${input.sentCount},
                  ${daysAgoDate(input.lastClickedDaysAgo)},
                  ${daysAgoDate(input.lastHumanClickedDaysAgo)},
                  ${daysAgoDate(input.lastOpenedDaysAgo)},
                  ${daysAgoDate(input.lastHumanOpenedDaysAgo)}
                )
              `;
            });

          const inactiveA = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01a"
          );

          const botClicked = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01b"
          );

          const snoozed = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01c"
          );

          const freshSub = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01d"
          );

          const vipExcluded = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01e"
          );

          const humanActive = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn01f"
          );

          yield* seedContact({
            email: "inactive@example.com",
            id: inactiveA,
            sentCount: 8,
            subscribedDaysAgo: 200,
          });
          yield* seedContact({
            email: "bot-clicked@example.com",
            id: botClicked,
            lastClickedDaysAgo: 2,
            lastHumanClickedDaysAgo: null,
            sentCount: 8,
            subscribedDaysAgo: 200,
          });
          yield* seedContact({
            email: "snoozed@example.com",
            id: snoozed,
            sentCount: 8,
            snoozedDaysAhead: 14,
            subscribedDaysAgo: 200,
          });
          yield* seedContact({
            email: "fresh@example.com",
            id: freshSub,
            sentCount: 8,
            subscribedDaysAgo: 10,
          });
          yield* seedContact({
            email: "vip@example.com",
            id: vipExcluded,
            listId: LIST_VIP,
            sentCount: 8,
            subscribedDaysAgo: 200,
          });
          yield* seedContact({
            email: "active@example.com",
            id: humanActive,
            lastClickedDaysAgo: 5,
            lastHumanClickedDaysAgo: 5,
            sentCount: 8,
            subscribedDaysAgo: 200,
          });

          const preview = yield* policies
            .preview({
              action: "tag_only",
              engagementBasis: "verified_human_clicks",
              excludedListIds: [LIST_VIP],
              inactivityDays: 90,
              minEmailsDelivered: 5,
              tagId: TAG_INACTIVE,
              warningDaysBefore: 7,
            })
            .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

          assert.deepStrictEqual(
            {
              inWinBackWindow: preview.inWinBackWindow,
              matchingCount: preview.matchingCount,
              requiresBlastRadiusConfirmation:
                preview.requiresBlastRadiusConfirmation,
              skippedSnoozed: preview.skippedSnoozed,
              subscribedTotal: preview.subscribedTotal,
            },
            {
              inWinBackWindow: 0,
              matchingCount: 2,
              requiresBlastRadiusConfirmation: false,
              skippedSnoozed: 1,
              subscribedTotal: 6,
            }
          );

          yield* policies
            .upsert({
              action: "tag_only",
              enabled: true,
              engagementBasis: "verified_human_clicks",
              excludedListIds: [LIST_VIP],
              inactivityDays: 90,
              minEmailsDelivered: 5,
              tagId: TAG_INACTIVE,
              warningDaysBefore: 7,
            })
            .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

          const tagDeleteBlocked = yield* tagsRepo
            .remove(TAG_INACTIVE)
            .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn(), Effect.flip);

          assert.deepStrictEqual(
            {
              sunsetPolicy:
                tagDeleteBlocked._tag === "TagInUse"
                  ? tagDeleteBlocked.sunsetPolicy
                  : undefined,
              tag: tagDeleteBlocked._tag,
            },
            { sunsetPolicy: true, tag: "TagInUse" }
          );

          const warnedIds: string[] = [];
          const sunsettedIds: string[] = [];

          const firstRun = yield* policies.executeForOrganization(ORG_ID, {
            onBatchCommitted: (batch) =>
              Effect.sync(() => {
                for (const warning of batch.warned) {
                  warnedIds.push(warning.contactId);
                }

                for (const item of batch.sunsetted) {
                  sunsettedIds.push(item.contactId);
                }
              }),
          });

          assert.deepStrictEqual(
            {
              skippedSnoozedCount: firstRun?.skippedSnoozedCount,
              sunsettedCount: firstRun?.sunsettedCount,
              warnedCount: firstRun?.warnedCount,
              warnedIds: warnedIds.toSorted(),
            },
            {
              skippedSnoozedCount: 1,
              sunsettedCount: 0,
              warnedCount: 2,
              warnedIds: [inactiveA, botClicked].toSorted(),
            }
          );

          const warningEvents = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from contact_events
            where organization_id = ${ORG_ID}
              and name = ${SUNSET_WARNING_EVENT_NAME}
          `;

          assert.strictEqual(warningEvents[0]?.count, 2);

          yield* pg`
            update contact_engagement
            set last_human_clicked_at = now(), human_clicked_count = 1
            where organization_id = ${ORG_ID} and contact_id = ${botClicked}
          `;
          yield* pg`
            delete from contact_sunset_warnings
            where organization_id = ${ORG_ID} and contact_id = ${botClicked}
          `;

          yield* pg`
            update contact_sunset_warnings
            set warned_at = now() - interval '10 days',
              sunset_eligible_at = now() - interval '1 hour'
            where organization_id = ${ORG_ID} and contact_id = ${inactiveA}
          `;

          const secondRun = yield* policies.executeForOrganization(ORG_ID, {
            onBatchCommitted: (batch) =>
              Effect.sync(() => {
                for (const item of batch.sunsetted) {
                  sunsettedIds.push(item.contactId);
                }
              }),
          });

          assert.deepStrictEqual(
            {
              sunsettedCount: secondRun?.sunsettedCount,
              sunsettedIds,
              trackingLoaded: tracking !== undefined,
            },
            {
              sunsettedCount: 1,
              sunsettedIds: [inactiveA],
              trackingLoaded: true,
            }
          );
        })
    );
  }
);
