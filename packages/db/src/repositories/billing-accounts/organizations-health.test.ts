import { PgClient } from "@effect/sql-pg";
import { BillingAccountIdSchema, OrganizationIdSchema } from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { DateTime, Duration, Effect, Option, Stream } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection } from "effect/sql";
import { describe, expect, it } from "vitest";

import {
  buildIspAnomalies,
  makeBillingOrganizationsHealthMethods,
  summarizeOrganizationDns,
  summarizeOrganizationProvider,
} from "./organizations-health.ts";
import { makeBillingUsageFlusher } from "./usage-flusher.ts";

describe("organizations-health aggregation helpers", () => {
  it("summarizes DNS/DMARC states with failing > warning > passing priority", () => {
    expect(summarizeOrganizationDns([])).toStrictEqual({
      dmarcFailingDomains: 0,
      failingDomains: 0,
      primaryIssueDomain: null,
      primaryIssueKind: null,
      status: "unconfigured",
      totalDomains: 0,
      warningDomains: 0,
    });

    const readyCheck = {
      checkedAt: "2026-12-20T00:00:00.000Z",
      dkim: [
        {
          name: "mq._domainkey.ok.example",
          problem: null,
          selector: "mq",
          status: "pass",
        },
      ],
      dmarc: {
        name: "_dmarc.ok.example",
        policy: "quarantine",
        problem: null,
        record: "v=DMARC1; p=quarantine",
        status: "pass",
      },
      dnsHost: "cloudflare",
      dnsZoneApex: "ok.example",
      returnPath: {
        aligned: true,
        hasMx: true,
        name: "bounce.ok.example",
        status: "pass",
      },
      spf: {
        name: "ok.example",
        problem: null,
        record: "v=spf1 include:amazonses.com ~all",
        status: "pass",
      },
      status: "ready",
    };

    const dmarcMissingCheck = {
      ...readyCheck,
      dmarc: {
        name: "_dmarc.fail.example",
        policy: null,
        problem: "missing",
        record: null,
        status: "fail",
      },
      status: "blocked",
    };

    expect(
      summarizeOrganizationDns([
        { domain: "ok.example", lastCheck: readyCheck },
        { domain: "unchecked.example", lastCheck: null },
        { domain: "fail.example", lastCheck: dmarcMissingCheck },
      ])
    ).toStrictEqual({
      dmarcFailingDomains: 1,
      failingDomains: 1,
      primaryIssueDomain: "fail.example",
      primaryIssueKind: "dmarc-missing",
      status: "failing",
      totalDomains: 3,
      warningDomains: 1,
    });
  });

  it("picks worst-case SES tenant and enforcement states across connections", () => {
    expect(summarizeOrganizationProvider([])).toStrictEqual({
      primaryProvider: null,
      sesEnforcementStatus: null,
      sesTenantStatus: null,
    });

    expect(
      summarizeOrganizationProvider([
        {
          defaultForCampaigns: true,
          defaultForTransactional: false,
          provider: "postmark",
          sesEnforcementStatus: null,
          sesTenantStatus: null,
        },
        {
          defaultForCampaigns: false,
          defaultForTransactional: true,
          provider: "ses",
          sesEnforcementStatus: "HEALTHY",
          sesTenantStatus: "DISABLED",
        },
      ])
    ).toStrictEqual({
      primaryProvider: "ses",
      sesEnforcementStatus: "HEALTHY",
      sesTenantStatus: "DISABLED",
    });

    expect(
      summarizeOrganizationProvider([
        {
          defaultForCampaigns: true,
          defaultForTransactional: true,
          provider: "ses",
          sesEnforcementStatus: "HEALTHY",
          sesTenantStatus: "ENABLED",
        },
        {
          defaultForCampaigns: false,
          defaultForTransactional: false,
          provider: "ses",
          sesEnforcementStatus: "HEALTHY",
          sesTenantStatus: "REINSTATED",
        },
      ])
    ).toStrictEqual({
      primaryProvider: "ses",
      sesEnforcementStatus: "HEALTHY",
      sesTenantStatus: "REINSTATED",
    });
  });

  it("filters rolling 30d ISP aggregates to providers crossing bounce or complaint spikes", () => {
    const anomalies = buildIspAnomalies([
      {
        bounced: 1,
        complained: 0,
        hard_bounced: 1,
        mailbox_provider: "gmail",
        sent: 1000,
        sync_bounced: 0,
      },
      {
        bounced: 64,
        complained: 0,
        hard_bounced: 64,
        mailbox_provider: "outlook",
        sent: 1000,
        sync_bounced: 0,
      },
      {
        bounced: 71,
        complained: 2,
        hard_bounced: 71,
        mailbox_provider: "yahoo",
        sent: 1000,
        sync_bounced: 0,
      },
      {
        bounced: 2,
        complained: 0,
        hard_bounced: 2,
        mailbox_provider: "apple",
        sent: 10,
        sync_bounced: 0,
      },
    ]);

    expect(anomalies).toStrictEqual([
      {
        bounceDenominator: 1000,
        complained: 2,
        complaintSpike: true,
        hardBounced: 71,
        hardBounceSpike: true,
        provider: "yahoo",
        sent: 1000,
      },
      {
        bounceDenominator: 1000,
        complained: 0,
        complaintSpike: false,
        hardBounced: 64,
        hardBounceSpike: true,
        provider: "outlook",
        sent: 1000,
      },
    ]);
  });

  it("flushes pending usage before starting the quota update transaction when coalescing is enabled", async () => {
    const order: string[] = [];

    const accountId = BillingAccountIdSchema.make(
      "bac_01h455vb4pex5vsknk084sn05a"
    );

    const orgId = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn05a");
    const periodStart = new Date("2026-04-01T00:00:00.000Z");
    const periodEnd = new Date("2026-05-01T00:00:00.000Z");
    const now = DateTime.makeUnsafe("2026-04-10T12:00:00.000Z");

    const connection: SqlConnection.Connection = {
      execute: (query) => {
        if (query.includes("jsonb_to_recordset")) {
          order.push("flush");
        }

        return Effect.succeed([]);
      },
      executeRaw: (query) => {
        if (query.includes("jsonb_to_recordset")) {
          order.push("flush");
        }

        return Effect.succeed({ rows: [] });
      },
      executeStream: () => Stream.empty,
      executeUnprepared: () => Effect.succeed([]),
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

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* runQuotaFlushOrdering() {
          const baseClient = yield* SqlClient.make({
            acquirer: Effect.succeed(connection),
            compiler,
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer));

          const pgClient: PgClient.PgClient & SqlClient.SqlClient =
            Object.assign(baseClient, {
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
              withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
                Effect.sync(() => {
                  order.push("transaction");
                }).pipe(Effect.andThen(effect)),
            });

          const db = yield* PgDrizzle.makeWithDefaults().pipe(
            Effect.provideService(PgClient.PgClient, pgClient)
          );

          const flusher = yield* makeBillingUsageFlusher({
            coalesceUsage: true,
            db,
            flushInterval: Duration.minutes(10),
            guardCacheTtlMs: 60_000,
            shared: {
              clearAlertsBelowNewThresholds: () => Effect.void,
              countOrganizations: () => Effect.succeed(1),
              orgPeriodUsageRow: () => Effect.succeed(undefined),
              ownerEmailsForBillingAccount: () => Effect.succeed([]),
              ownerEmailsForOrganizationAndBillingAccount: () =>
                Effect.succeed([]),
              pauseActiveSendsForBillingAccounts: () => Effect.void,
              pauseActiveSendsForOrganizations: () => Effect.void,
              sumSentCountForAccountPeriod: () => Effect.succeed(0),
            },
            usageAlerts: {
              claimAccountScopeAlert: () => Effect.succeed(Option.none()),
              claimAgencyUsageAlert: () => Effect.succeed(Option.none()),
              claimOrganizationSoftQuotaAlert: () =>
                Effect.succeed(Option.none()),
              dispatchClaimedAlertBestEffort: () => Effect.void,
              hasSystemMailer: true,
            },
          });

          flusher.setCachedGuard(orgId, {
            accountRow: {
              betaMonthlyLimit: 1_000_000,
              billingInterval: "month",
              createdAt: periodStart,
              deleteAfter: null,
              extraBurstBlocks: 0,
              extraOrganizations: 0,
              extraVolumeBlocks: 0,
              firstSendAt: periodStart,
              graceEndsAt: null,
              highVolumeVerificationRequestedAt: null,
              highVolumeVerifiedAt: null,
              id: accountId,
              lastWebhookOccurredAt: null,
              ownerUserId: "usr_owner_1",
              plan: "pro",
              provider: "creem",
              providerCustomerId: "cus_1",
              providerSubscriptionId: "sub_1",
              readOnlyLastReminderDay: null,
              readOnlySince: null,
              status: "beta",
              trialEndsAt: null,
              trialExtendedAt: null,
              updatedAt: periodStart,
            },
            billingAccountId: accountId,
            combinedAllowance: 1_000_000,
            combinedSentCount: 100,
            expiresAtMs: Date.now() + 60_000,
            firstSendRecorded: true,
            hasOrgSentCount: true,
            hasUsageSnapshot: true,
            limits: {
              betaMonthlyLimit: 1_000_000,
              extraBurstBlocks: 0,
              extraVolumeBlocks: 0,
              plan: "pro",
              status: "beta",
            },
            monthlyHardSendQuota: null,
            monthlySoftSendQuota: null,
            organizationName: "Acme",
            orgSentCount: 100,
            orgSoftQuotaAlertSent: false,
            periodEnd,
            periodStart,
            perOrgAllowance: null,
            plan: "pro",
            readOnly: false,
          });

          yield* flusher.recordAcceptedSendsForOrg(orgId, 25, now);

          const methods = makeBillingOrganizationsHealthMethods({
            coalesceUsage: true,
            db,
            usageFlusher: flusher,
          });

          return yield* methods.setOrganizationSendQuota({
            billingAccountId: accountId,
            monthlyHardSendQuota: 50_000,
            monthlySoftSendQuota: 40_000,
            now,
            targetOrganizationId: orgId,
          });
        })
      )
    );

    expect({ none: Option.isNone(result), order }).toStrictEqual({
      none: true,
      order: ["flush", "transaction"],
    });
  });
});
