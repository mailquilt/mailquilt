import { assert, layer } from "@effect/vitest";
import { addCalendarDays, formatCalendarDayInTimeZone } from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithCookie,
  signedInClient,
  signedInPerson,
} from "./accounts.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

let txCounter = 0;

const nextTrxId = () => {
  txCounter += 1;
  const suffix = String(txCounter).padStart(4, "0");

  return `trx_01h455vb4pex5vsknk084s${suffix}`;
};

layer(TestApp, { timeout: 60_000 })("transactional analytics API", (it) => {
  it.effect(
    "aggregates live sends, excludes sandbox/non-settled rows, reconciles delivery issues, computes 7d rolling average with lookback, groups top templates, respects tz boundaries, and enforces tenant isolation",
    () =>
      Effect.gen(function* testTransactionalAnalytics() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);
        const otherClient = yield* signedInClient;
        const sql = yield* SqlClient.SqlClient;

        const org = yield* client.organizations.create({
          payload: { name: "Transactional Analytics Co" },
        });

        const otherOrg = yield* otherClient.organizations.create({
          payload: { name: "Other Analytics Co" },
        });

        const resetTemplate = yield* client.templates.create({
          params: { organizationId: org.id },
          payload: {
            format: "html",
            html: "<p>Reset your password</p>",
            name: "Password Reset",
            subject: "Reset your password",
          },
        });

        const receiptTemplate = yield* client.templates.create({
          params: { organizationId: org.id },
          payload: {
            format: "html",
            html: "<p>Your receipt</p>",
            name: "Order Receipt",
            subject: "Your receipt",
          },
        });

        const insertTx = (row: {
          readonly cancelledAt?: string | null;
          readonly failedAt?: string | null;
          readonly failureDetail?: string | null;
          readonly failureReason?: string | null;
          readonly hardBouncedAt?: string | null;
          readonly organizationId?: string;
          readonly sandbox?: boolean;
          readonly scheduledFor?: string | null;
          readonly sentAt?: string | null;
          readonly status: string;
          readonly templateId?: string | null;
        }) =>
          sql`
            insert into transactional_messages (
              id,
              organization_id,
              to_email,
              from_email,
              subject,
              html,
              text,
              template_id,
              status,
              sandbox,
              scheduled_for,
              cancelled_at,
              failure_reason,
              failure_detail,
              sent_at,
              failed_at,
              hard_bounced_at
            )
            values (
              ${nextTrxId()},
              ${row.organizationId ?? org.id},
              'recipient@example.com',
              'no-reply@example.com',
              'Transactional test',
              '<p>Test</p>',
              'Test',
              ${row.templateId ?? null},
              ${row.status},
              ${row.sandbox ?? false},
              ${row.scheduledFor ?? null}::timestamptz,
              ${row.cancelledAt ?? null}::timestamptz,
              ${row.failureReason ?? null},
              ${row.failureDetail ?? null},
              ${row.sentAt ?? null}::timestamptz,
              ${row.failedAt ?? null}::timestamptz,
              ${row.hardBouncedAt ?? null}::timestamptz
            )
          `;

        for (let i = 0; i < 7; i += 1) {
          yield* insertTx({
            sentAt: "2026-03-08T12:00:00.000Z",
            status: "sent",
            templateId: resetTemplate.id,
          });
        }

        for (let i = 0; i < 3; i += 1) {
          yield* insertTx({
            sentAt: "2026-03-10T10:00:00.000Z",
            status: "sent",
            templateId: resetTemplate.id,
          });
        }

        yield* insertTx({
          hardBouncedAt: "2026-03-10T10:05:00.000Z",
          sentAt: "2026-03-10T10:00:00.000Z",
          status: "sent",
          templateId: resetTemplate.id,
        });

        yield* insertTx({
          failedAt: "2026-03-10T11:00:00.000Z",
          failureDetail: "550 5.1.1 user unknown",
          failureReason: "rejected",
          hardBouncedAt: "2026-03-10T11:00:00.000Z",
          status: "failed",
          templateId: receiptTemplate.id,
        });

        yield* insertTx({
          sandbox: true,
          status: "sandbox",
          templateId: resetTemplate.id,
        });

        yield* insertTx({
          scheduledFor: "2026-03-10T15:00:00.000Z",
          status: "scheduled",
          templateId: resetTemplate.id,
        });

        yield* insertTx({
          status: "queued",
          templateId: resetTemplate.id,
        });

        yield* insertTx({
          cancelledAt: "2026-03-10T12:00:00.000Z",
          status: "cancelled",
          templateId: resetTemplate.id,
        });

        yield* insertTx({
          sentAt: "2026-03-10T20:00:00.000Z",
          status: "sent",
          templateId: null,
        });

        for (let i = 0; i < 2; i += 1) {
          yield* insertTx({
            sentAt: "2026-03-12T08:00:00.000Z",
            status: "sent",
            templateId: null,
          });
        }

        yield* insertTx({
          organizationId: otherOrg.id,
          sentAt: "2026-03-10T12:00:00.000Z",
          status: "sent",
          templateId: null,
        });

        const utcRange = yield* client.analytics.transactional({
          params: { organizationId: org.id },
          query: { from: "2026-03-10", to: "2026-03-12", tz: "UTC" },
        });

        assert.deepStrictEqual(
          { ...utcRange.summary },
          {
            averagePerDay: 2.7,
            delivered: 6,
            deliveryRate: 0.75,
            failed: 1,
            hardBounced: 1,
            sent: 8,
            zeroIssueDays: 2,
          }
        );

        assert.deepStrictEqual(
          utcRange.daily.map((d) => ({
            date: d.date,
            delivered: d.delivered,
            failed: d.failed,
            hardBounced: d.hardBounced,
            rollingAverage7d: d.rollingAverage7d,
            sent: d.sent,
          })),
          [
            {
              date: "2026-03-10",
              delivered: 4,
              failed: 1,
              hardBounced: 1,
              rollingAverage7d: 1.9,
              sent: 6,
            },
            {
              date: "2026-03-11",
              delivered: 0,
              failed: 0,
              hardBounced: 0,
              rollingAverage7d: 1.9,
              sent: 0,
            },
            {
              date: "2026-03-12",
              delivered: 2,
              failed: 0,
              hardBounced: 0,
              rollingAverage7d: 2.1,
              sent: 2,
            },
          ]
        );

        assert.deepStrictEqual(
          utcRange.topTemplates.map((row) => ({
            delivered: row.delivered,
            failed: row.failed,
            hardBounced: row.hardBounced,
            sent: row.sent,
            templateId: row.templateId,
            templateName: row.templateName,
          })),
          [
            {
              delivered: 3,
              failed: 0,
              hardBounced: 1,
              sent: 4,
              templateId: resetTemplate.id,
              templateName: "Password Reset",
            },
            {
              delivered: 3,
              failed: 0,
              hardBounced: 0,
              sent: 3,
              templateId: null,
              templateName: null,
            },
            {
              delivered: 0,
              failed: 1,
              hardBounced: 0,
              sent: 1,
              templateId: receiptTemplate.id,
              templateName: "Order Receipt",
            },
          ]
        );

        const istRange = yield* client.analytics.transactional({
          params: { organizationId: org.id },
          query: { from: "2026-03-10", to: "2026-03-12", tz: "Asia/Kolkata" },
        });

        assert.deepStrictEqual(
          istRange.daily.map((d) => ({ date: d.date, sent: d.sent })),
          [
            { date: "2026-03-10", sent: 5 },
            { date: "2026-03-11", sent: 1 },
            { date: "2026-03-12", sent: 2 },
          ]
        );

        const zeroIssues = yield* client.analytics.transactional({
          params: { organizationId: org.id },
          query: { from: "2026-03-11", to: "2026-03-12", tz: "UTC" },
        });

        assert.deepStrictEqual(
          { ...zeroIssues.summary },
          {
            averagePerDay: 1,
            delivered: 2,
            deliveryRate: 1,
            failed: 0,
            hardBounced: 0,
            sent: 2,
            zeroIssueDays: 2,
          }
        );

        const emptyRange = yield* client.analytics.transactional({
          params: { organizationId: org.id },
          query: { from: "2025-01-01", to: "2025-01-07", tz: "UTC" },
        });

        assert.deepStrictEqual(
          { ...emptyRange.summary },
          {
            averagePerDay: 0,
            delivered: 0,
            deliveryRate: 0,
            failed: 0,
            hardBounced: 0,
            sent: 0,
            zeroIssueDays: 7,
          }
        );
        assert.strictEqual(emptyRange.topTemplates.length, 0);

        const rolling7 = yield* client.analytics.transactional({
          params: { organizationId: org.id },
          query: { days: "7" },
        });

        assert.strictEqual(rolling7.windowDays, 7);
        assert.strictEqual(rolling7.daily.length, 7);
        assert.strictEqual(rolling7.timeZone, "UTC");

        const foreignErr = yield* Effect.flip(
          otherClient.analytics.transactional({
            params: { organizationId: org.id },
            query: {},
          })
        );

        assert.strictEqual(foreignErr._tag, "OrganizationNotFound");

        const todayUtc = formatCalendarDayInTimeZone(new Date(), "UTC");
        const tomorrowUtc = addCalendarDays(todayUtc, 1);

        const futureErr = yield* Effect.flip(
          client.analytics.transactional({
            params: { organizationId: org.id },
            query: { from: todayUtc, to: tomorrowUtc, tz: "UTC" },
          })
        );

        assert.strictEqual(futureErr._tag, "InvalidGrowthAnalyticsRange");

        const invertedErr = yield* Effect.flip(
          client.analytics.transactional({
            params: { organizationId: org.id },
            query: { from: "2026-03-15", to: "2026-03-10", tz: "UTC" },
          })
        );

        assert.strictEqual(invertedErr._tag, "InvalidGrowthAnalyticsRange");

        const fetch = yield* AppFetch;

        const invalidTzRes = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}/api/organizations/${org.id}/analytics/transactional?tz=Mars%2FOlympus_Mons`,
            { headers: { cookie } }
          )
        );

        assert.strictEqual(invalidTzRes.status, 400);

        const icuOnlyTzRes = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}/api/organizations/${org.id}/analytics/transactional?tz=US%2FPacific-New`,
            { headers: { cookie } }
          )
        );

        assert.strictEqual(icuOnlyTzRes.status, 400);

        const icuOnlyTzErr = yield* Effect.flip(
          client.analytics.transactional({
            params: { organizationId: org.id },
            query: { tz: "US/Pacific-New" },
          })
        );

        assert.strictEqual(icuOnlyTzErr._tag, "InvalidGrowthAnalyticsRange");

        const lowerCaseTzRes = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}/api/organizations/${org.id}/analytics/transactional?from=2026-03-10&to=2026-03-12&tz=asia%2Fkolkata`,
            { headers: { cookie } }
          )
        );

        assert.strictEqual(lowerCaseTzRes.status, 200);

        const lowerCaseIst = yield* client.analytics.transactional({
          params: { organizationId: org.id },
          query: { from: "2026-03-10", to: "2026-03-12", tz: "asia/kolkata" },
        });

        assert.strictEqual(lowerCaseIst.timeZone, "Asia/Kolkata");
        assert.deepStrictEqual(
          lowerCaseIst.daily.map((d) => ({ date: d.date, sent: d.sent })),
          [
            { date: "2026-03-10", sent: 5 },
            { date: "2026-03-11", sent: 1 },
            { date: "2026-03-12", sent: 2 },
          ]
        );
      })
  );
});
