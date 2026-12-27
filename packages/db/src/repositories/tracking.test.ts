import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import type { Organizations } from "@repo/core";
import {
  asMemberOf,
  asSignedIn,
  RateLimiter,
  Sessions,
  TrackingEvents,
} from "@repo/core";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
  UserIdSchema,
} from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Option, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection } from "effect/sql";

import { Database } from "../database.ts";
import { OrganizationsLive } from "./organizations.ts";
import { TrackingEventsLive } from "./tracking.ts";

const USER_ID = UserIdSchema.make("usr_tracking_unit");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const SessionLive = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "owner@example.com",
      id: USER_ID,
      ipAddress: Option.none(),
      organizationAccess: {
        organizationId: ORG_ID,
        role: "owner" as const,
        suspended: false,
      },
      signedInAt: DateTime.makeUnsafe("2026-04-01T00:00:00.000Z"),
    })
  ),
});

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const STEP_ID = StepIdSchema.make("send_step");
const CONTACT_A = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn01a");
const CONTACT_B = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02b");
const CONTACT_C = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn03c");
const CONTACT_D = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn04d");

const SENT_AT = new Date("2026-04-01T10:00:00.000Z");
const BEFORE_SENT = DateTime.makeUnsafe("2026-04-01T09:59:59.000Z");
const AFTER_SENT = DateTime.makeUnsafe("2026-04-01T10:01:00.000Z");

interface CapturedQuery {
  readonly params: readonly unknown[];
  readonly query: string;
}

const normalizeSql = (query: string) =>
  query.replaceAll(/\s+/gu, " ").trim().toLowerCase();

const makeFakeDatabaseLayer = (
  onExecute: (query: string, params: readonly unknown[]) => readonly unknown[]
) => {
  const connection: SqlConnection.Connection = {
    execute: (query, params) => Effect.succeed(onExecute(query, params)),
    executeRaw: (query, params) =>
      Effect.succeed({ rows: onExecute(query, params) }),
    executeStream: () => Stream.empty,
    executeUnprepared: (query, params) =>
      Effect.succeed(onExecute(query, params)),
    executeValues: () => Effect.succeed([]),
    executeValuesUnprepared: () => Effect.succeed([]),
  };

  const compiler = Statement.makeCompiler({
    dialect: "pg",
    onCustom: () => ["", []],
    onIdentifier: (value) => value,
    onRecordUpdate: () => ["", []],
    placeholder: (index) => `$${index}`,
  });

  return Layer.effect(
    Database,
    Effect.gen(function* buildDatabase() {
      const baseClient = yield* SqlClient.make({
        acquirer: Effect.succeed(connection),
        compiler,
        driver: "pg",
        spanAttributes: [],
      }).pipe(Effect.provide(Reactivity.layer));

      const pgClient: PgClient.PgClient & SqlClient.SqlClient = Object.assign(
        baseClient,
        {
          config: {},
          json: () => baseClient.literal("null"),
          listen: () => Effect.die(new Error("unused")),
          notify: () => Effect.die(new Error("unused")),
          poolStats: Effect.succeed({
            acquiring: 0,
            idle: 0,
            max: 1,
            min: 1,
            pending: 0,
            used: 1,
          }),
          queryTextValues: () => Effect.die(new Error("unused")),
          [PgClient.TypeId]: PgClient.TypeId,
          withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => effect,
        }
      );

      return yield* PgDrizzle.makeWithDefaults().pipe(
        Effect.provideService(PgClient.PgClient, pgClient)
      );
    })
  );
};

const AllowAllRateLimiter = Layer.succeed(RateLimiter, {
  consume: () =>
    Effect.succeed({
      allowed: true as const,
      limit: 1000,
      remaining: 999,
      resetSeconds: 60,
    }),
});

const runWithCapturedQueries = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    Organizations | RateLimiter | Sessions | TrackingEvents
  >,
  handler: (query: string, params: readonly unknown[]) => readonly unknown[]
) => {
  const captured: CapturedQuery[] = [];

  const dbLayer = makeFakeDatabaseLayer((query, params) => {
    captured.push({ params, query });

    return handler(query, params);
  });

  return effect.pipe(
    Effect.provide(
      Layer.mergeAll(
        SessionLive,
        AllowAllRateLimiter,
        OrganizationsLive.pipe(
          Layer.provide(dbLayer),
          Layer.provide(SecureRandom.layerWebCrypto)
        ),
        TrackingEventsLive.pipe(Layer.provide(dbLayer))
      )
    ),
    Effect.map((result) => ({ captured, result }))
  );
};

const isJsonArrayString = Schema.is(
  Schema.String.check(Schema.isPattern(/^\[/u))
);

const assertContactsLockedFirst = (
  captured: readonly CapturedQuery[],
  expectedChildTable: string,
  expectedSortedIds: readonly string[]
) => {
  const contactLockIndex = captured.findIndex((entry) => {
    const sql = normalizeSql(entry.query);

    return sql.includes("from contacts as c") && sql.includes("for key share");
  });

  const childLockIndex = captured.findIndex((entry) => {
    const sql = normalizeSql(entry.query);

    return (
      sql.includes(`from ${expectedChildTable}`) &&
      sql.includes("for no key update")
    );
  });

  assert.isAbove(
    contactLockIndex,
    -1,
    `Expected contacts FOR KEY SHARE before locking ${expectedChildTable}`
  );
  assert.isAbove(
    childLockIndex,
    -1,
    `Expected FOR NO KEY UPDATE on ${expectedChildTable}`
  );
  assert.isBelow(contactLockIndex, childLockIndex);

  const lockEntry = captured[contactLockIndex];
  const jsonParam = lockEntry?.params.find(isJsonArrayString);

  assert.strictEqual(jsonParam, JSON.stringify(expectedSortedIds));
};

const handleTrackingLockQueries = (query: string) => {
  const sql = normalizeSql(query);

  if (
    sql.includes("from campaign_recipients") &&
    sql.includes("for no key update")
  ) {
    return [
      {
        clicked_at: null,
        email: "ada@gmail.com",
        human_clicked_at: null,
        opened_at: null,
        processed_at: SENT_AT,
        provider_message_id: "msg-1",
      },
    ];
  }

  if (
    sql.includes("from automation_deliveries") &&
    sql.includes("for no key update")
  ) {
    return [
      {
        clicked_at: null,
        delivery_id: "del_1",
        human_clicked_at: null,
        human_opened_at: null,
        opened_at: null,
        provider_message_id: "msg-2",
        sent_at: SENT_AT,
      },
    ];
  }

  return [];
};

describe("TrackingEventsLive lock ordering and ISP click deltas", () => {
  it.effect(
    "locks contacts FOR KEY SHARE before campaign_recipients and automation_deliveries in single-event paths",
    () =>
      Effect.gen(function* testSingleEventLockOrder() {
        const openCampaign = yield* runWithCapturedQueries(
          Effect.gen(function* runOpen() {
            const tracking = yield* TrackingEvents;

            return yield* tracking.recordOpen(CAMPAIGN_ID, CONTACT_A, {
              receivedAt: AFTER_SENT,
            });
          }).pipe(asMemberOf(ORG_ID, "member"), asSignedIn()),
          handleTrackingLockQueries
        );

        assertContactsLockedFirst(
          openCampaign.captured,
          "campaign_recipients",
          [CONTACT_A]
        );

        const clickCampaign = yield* runWithCapturedQueries(
          Effect.gen(function* runClick() {
            const tracking = yield* TrackingEvents;

            return yield* tracking.recordClick(
              CAMPAIGN_ID,
              CONTACT_A,
              "https://example.com/a",
              { receivedAt: AFTER_SENT }
            );
          }).pipe(asMemberOf(ORG_ID, "member"), asSignedIn()),
          handleTrackingLockQueries
        );

        assertContactsLockedFirst(
          clickCampaign.captured,
          "campaign_recipients",
          [CONTACT_A]
        );

        const openAutomation = yield* runWithCapturedQueries(
          Effect.gen(function* runAutoOpen() {
            const tracking = yield* TrackingEvents;

            if (tracking.recordAutomationOpen === undefined) {
              return yield* Effect.die(
                new Error("Missing recordAutomationOpen")
              );
            }

            return yield* tracking.recordAutomationOpen(
              RUN_ID,
              STEP_ID,
              CONTACT_B,
              { receivedAt: AFTER_SENT }
            );
          }).pipe(asMemberOf(ORG_ID, "member"), asSignedIn()),
          handleTrackingLockQueries
        );

        assertContactsLockedFirst(
          openAutomation.captured,
          "automation_deliveries",
          [CONTACT_B]
        );

        const clickAutomation = yield* runWithCapturedQueries(
          Effect.gen(function* runAutoClick() {
            const tracking = yield* TrackingEvents;

            if (tracking.recordAutomationClick === undefined) {
              return yield* Effect.die(
                new Error("Missing recordAutomationClick")
              );
            }

            return yield* tracking.recordAutomationClick(
              RUN_ID,
              STEP_ID,
              CONTACT_B,
              "https://example.com/b",
              { receivedAt: AFTER_SENT }
            );
          }).pipe(asMemberOf(ORG_ID, "member"), asSignedIn()),
          handleTrackingLockQueries
        );

        assertContactsLockedFirst(
          clickAutomation.captured,
          "automation_deliveries",
          [CONTACT_B]
        );
      })
  );

  it.effect(
    "locks contacts FOR KEY SHARE in ascending id order before batch child locks and counts only human clicks in campaign_isp_totals",
    () =>
      Effect.gen(function* testBatchLockOrderAndIspHumanOnlyClicks() {
        const { captured } = yield* runWithCapturedQueries(
          Effect.gen(function* runBatch() {
            const tracking = yield* TrackingEvents;

            if (tracking.recordBatch === undefined) {
              return yield* Effect.die(new Error("Missing recordBatch"));
            }

            return yield* tracking.recordBatch([
              {
                kind: "click",
                receivedAt: BEFORE_SENT,
                target: {
                  campaignId: CAMPAIGN_ID,
                  contactId: CONTACT_D,
                  organizationId: ORG_ID,
                  url: "https://example.com/bot",
                },
              },
              {
                kind: "click",
                receivedAt: AFTER_SENT,
                target: {
                  campaignId: CAMPAIGN_ID,
                  contactId: CONTACT_A,
                  organizationId: ORG_ID,
                  url: "https://example.com/human-after-bot",
                },
              },
              {
                kind: "click",
                receivedAt: AFTER_SENT,
                target: {
                  campaignId: CAMPAIGN_ID,
                  contactId: CONTACT_B,
                  organizationId: ORG_ID,
                  url: "https://example.com/fresh-human",
                },
              },
              {
                kind: "click",
                receivedAt: AFTER_SENT,
                target: {
                  campaignId: CAMPAIGN_ID,
                  contactId: CONTACT_C,
                  organizationId: ORG_ID,
                  url: "https://example.com/repeat-human",
                },
              },
              {
                kind: "open",
                receivedAt: AFTER_SENT,
                target: {
                  automationRunId: RUN_ID,
                  automationStepId: STEP_ID,
                  contactId: CONTACT_A,
                  organizationId: ORG_ID,
                },
                userAgent: "Mozilla/5.0",
              },
            ]);
          }).pipe(asMemberOf(ORG_ID, "member"), asSignedIn()),
          (query) => {
            const sql = normalizeSql(query);

            if (sql.includes("from campaign_recipients cr")) {
              if (sql.includes("for no key update")) {
                return [
                  {
                    campaign_id: CAMPAIGN_ID,
                    clicked_at: SENT_AT,
                    contact_id: CONTACT_A,
                    email: "after-bot@gmail.com",
                    human_clicked_at: null,
                    opened_at: null,
                  },
                  {
                    campaign_id: CAMPAIGN_ID,
                    clicked_at: null,
                    contact_id: CONTACT_B,
                    email: "fresh@outlook.com",
                    human_clicked_at: null,
                    opened_at: null,
                  },
                  {
                    campaign_id: CAMPAIGN_ID,
                    clicked_at: SENT_AT,
                    contact_id: CONTACT_C,
                    email: "repeat@yahoo.com",
                    human_clicked_at: SENT_AT,
                    opened_at: null,
                  },
                  {
                    campaign_id: CAMPAIGN_ID,
                    clicked_at: null,
                    contact_id: CONTACT_D,
                    email: "bot@icloud.com",
                    human_clicked_at: null,
                    opened_at: null,
                  },
                ];
              }

              return [
                {
                  campaign_id: CAMPAIGN_ID,
                  clicked_at: SENT_AT,
                  contact_id: CONTACT_A,
                  human_clicked_at: null,
                  opened_at: null,
                  processed_at: SENT_AT,
                  provider_message_id: "msg-a",
                },
                {
                  campaign_id: CAMPAIGN_ID,
                  clicked_at: null,
                  contact_id: CONTACT_B,
                  human_clicked_at: null,
                  opened_at: null,
                  processed_at: SENT_AT,
                  provider_message_id: "msg-b",
                },
                {
                  campaign_id: CAMPAIGN_ID,
                  clicked_at: SENT_AT,
                  contact_id: CONTACT_C,
                  human_clicked_at: SENT_AT,
                  opened_at: null,
                  processed_at: SENT_AT,
                  provider_message_id: "msg-c",
                },
                {
                  campaign_id: CAMPAIGN_ID,
                  clicked_at: null,
                  contact_id: CONTACT_D,
                  human_clicked_at: null,
                  opened_at: null,
                  processed_at: SENT_AT,
                  provider_message_id: "msg-d",
                },
              ];
            }

            if (sql.includes("from automation_deliveries ad")) {
              if (sql.includes("for no key update")) {
                return [
                  {
                    clicked_at: null,
                    contact_id: CONTACT_A,
                    human_clicked_at: null,
                    human_opened_at: null,
                    opened_at: null,
                    run_id: RUN_ID,
                    step_id: STEP_ID,
                  },
                ];
              }

              return [
                {
                  clicked_at: null,
                  contact_id: CONTACT_A,
                  delivery_id: "del_a",
                  human_clicked_at: null,
                  human_opened_at: null,
                  opened_at: null,
                  provider_message_id: "msg-auto-a",
                  run_id: RUN_ID,
                  sent_at: SENT_AT,
                  step_id: STEP_ID,
                },
              ];
            }

            return [];
          }
        );

        assertContactsLockedFirst(captured, "campaign_recipients", [
          CONTACT_A,
          CONTACT_B,
          CONTACT_C,
          CONTACT_D,
        ]);
        assertContactsLockedFirst(captured, "automation_deliveries", [
          CONTACT_A,
          CONTACT_B,
          CONTACT_C,
          CONTACT_D,
        ]);

        const ispInsert = captured.find((entry) =>
          normalizeSql(entry.query).includes("insert into campaign_isp_totals")
        );

        assert.isDefined(ispInsert);

        const ispPayload = ispInsert?.params.find(isJsonArrayString);

        assert.isDefined(ispPayload);

        const parsed: unknown = JSON.parse(String(ispPayload));

        assert.deepStrictEqual(parsed, [
          {
            campaign_id: CAMPAIGN_ID,
            clicked: 1,
            mailbox_provider: "gmail",
          },
          {
            campaign_id: CAMPAIGN_ID,
            clicked: 1,
            mailbox_provider: "outlook",
          },
        ]);
      })
  );
});
