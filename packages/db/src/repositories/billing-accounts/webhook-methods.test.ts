import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import { BillingAccountIdSchema } from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Stream } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection } from "effect/sql";

import type { BillingSharedQueries, RawBillingAccountRow } from "./shared.ts";
import { makeBillingWebhookMethods } from "./webhook-methods.ts";

const NOW = DateTime.makeUnsafe("2026-04-01T12:00:00.000Z");
const PAST = new Date("2026-03-01T00:00:00.000Z");

const ACCOUNT_ID = BillingAccountIdSchema.make(
  "bac_01h455vb4pex5vsknk084sn02q"
);

const makeBetaRow = () =>
  ({
    betaMonthlyLimit: 100_000,
    billingInterval: "monthly",
    createdAt: PAST,
    deleteAfter: null,
    extraBurstBlocks: 0,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: null,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: ACCOUNT_ID,
    ownerUserId: "usr_owner_1",
    plan: "pro",
    provider: "creem",
    providerCustomerId: "cust_1",
    providerSubscriptionId: "sub_live_1",
    readOnlyLastReminderDay: null,
    readOnlySince: null,
    status: "beta",
    trialEndsAt: PAST,
    trialExtendedAt: null,
    updatedAt: PAST,
  }) satisfies RawBillingAccountRow;

const makeFakeDb = (
  onExecute: (
    query: string,
    params: readonly unknown[]
  ) => readonly (readonly unknown[])[]
) => {
  const connection: SqlConnection.Connection = {
    execute: (query, params) => Effect.succeed(onExecute(query, params)),
    executeRaw: (query, params) =>
      Effect.succeed({ rows: onExecute(query, params) }),
    executeStream: () => Stream.empty,
    executeUnprepared: (query, params) =>
      Effect.succeed(onExecute(query, params)),
    executeValues: (query, params) => Effect.succeed(onExecute(query, params)),
    executeValuesUnprepared: (query, params) =>
      Effect.succeed(onExecute(query, params)),
  };

  const compiler = Statement.makeCompiler({
    dialect: "pg",
    onCustom: () => ["", []],
    onIdentifier: (value) => value,
    onRecordUpdate: () => ["", []],
    placeholder: (index) => `$${index}`,
  });

  return Effect.gen(function* buildDb() {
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
  });
};

const unusedShared: BillingSharedQueries = {
  clearAlertsBelowNewThresholds: () => Effect.void,
  countOrganizations: () => Effect.succeed(1),
  orgPeriodUsageRow: () => Effect.succeed(undefined),
  ownerEmailsForBillingAccount: () => Effect.succeed([]),
  ownerEmailsForOrganizationAndBillingAccount: () => Effect.succeed([]),
  pauseActiveSendsForBillingAccounts: () => Effect.void,
  pauseActiveSendsForOrganizations: () => Effect.void,
  sumSentCountForAccountPeriod: () => Effect.succeed(0),
};

const runBetaWebhookCase = (
  tag: "subscription_canceled" | "subscription_past_due",
  eventId: string,
  subscriptionId: string
) =>
  Effect.gen(function* execCase() {
    const updates: {
      readonly params: readonly unknown[];
      readonly query: string;
    }[] = [];

    const db = yield* makeFakeDb((query, params) => {
      const lower = query.toLowerCase();

      if (lower.includes('insert into "billing_webhook_events"')) {
        return [[eventId]];
      }

      if (
        lower.includes('from "billing_accounts"') &&
        lower.includes("select")
      ) {
        const row = makeBetaRow();

        return [
          [
            row.id,
            row.ownerUserId,
            row.provider,
            row.providerCustomerId,
            row.providerSubscriptionId,
            row.plan,
            row.billingInterval,
            row.status,
            row.extraBurstBlocks,
            row.extraOrganizations,
            row.extraVolumeBlocks,
            row.betaMonthlyLimit,
            row.trialEndsAt,
            row.trialExtendedAt,
            row.firstSendAt,
            row.graceEndsAt,
            row.readOnlySince,
            row.deleteAfter,
            row.readOnlyLastReminderDay,
            row.highVolumeVerificationRequestedAt,
            row.highVolumeVerifiedAt,
            row.createdAt,
            row.updatedAt,
          ],
        ];
      }

      if (lower.includes('update "billing_accounts"')) {
        updates.push({ params, query });
      }

      return [];
    });

    const methods = makeBillingWebhookMethods({
      db,
      invalidateAccountCache: () => {},
      shared: unusedShared,
    });

    const result = yield* methods.applyWebhookEvent(
      {
        _tag: tag,
        billingAccountId: ACCOUNT_ID,
        eventId,
        occurredAt: NOW,
        provider: "creem",
        providerCustomerId: "cust_1",
        providerSubscriptionId: subscriptionId,
      },
      NOW
    );

    return { result, updates };
  });

describe("makeBillingWebhookMethods beta lifecycle handling", () => {
  it.effect(
    "clears providerSubscriptionId on matching canceled and past_due webhooks while keeping beta status, and ignores mismatched subscriptions",
    () =>
      Effect.gen(function* testBetaWebhookClearsSub() {
        const canceled = yield* runBetaWebhookCase(
          "subscription_canceled",
          "evt_cancel_beta",
          "sub_live_1"
        );

        assert.strictEqual(canceled.result.status, "ignored");
        assert.strictEqual(canceled.updates.length, 1);
        assert.include(
          canceled.updates[0]?.query.toLowerCase() ?? "",
          '"provider_subscription_id" = $2'
        );
        assert.isNull(canceled.updates[0]?.params[1]);

        const pastDue = yield* runBetaWebhookCase(
          "subscription_past_due",
          "evt_past_due_beta",
          "sub_live_1"
        );

        assert.strictEqual(pastDue.result.status, "ignored");
        assert.strictEqual(pastDue.updates.length, 1);
        assert.isNull(pastDue.updates[0]?.params[1]);

        const mismatched = yield* runBetaWebhookCase(
          "subscription_canceled",
          "evt_cancel_old_beta",
          "sub_old_999"
        );

        assert.strictEqual(mismatched.result.status, "ignored");
        assert.strictEqual(mismatched.updates.length, 0);
      }).pipe(Effect.provide(Layer.empty))
  );
});
