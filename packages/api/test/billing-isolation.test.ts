import { assert, layer } from "@effect/vitest";
import { API_KEY_SCOPES, ContactEmail, DomainName } from "@repo/domain";
import type {
  OrganizationBilling,
  OrganizationId,
  PlanVolumeLimitReached,
} from "@repo/domain";
import { DateTime, Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithApiKey,
  clientWithCookie,
  disableTwoFactorFor,
  enableTwoFactorFor,
  inviteAndJoin,
  signedInAccount,
  signUpVerified,
  uniqueEmail,
} from "./accounts.ts";
import type { signedInClient } from "./accounts.ts";
import {
  CREEM_CONFIG,
  makeFakeCreemProvider,
  postCreemWebhook,
} from "./creem-helpers.ts";
import {
  billingAccountOwnerOnlyEntries,
  billingMutationEndpointsInContract,
  seedEndpointMatrixTarget,
} from "./endpoint-matrix.ts";
import { makeTestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

type Client = Effect.Success<typeof signedInClient>;

const setUpAgencyClientOrg = (
  owner: Client,
  name: string,
  domainName: string
) =>
  Effect.gen(function* setupOrg() {
    const org = yield* owner.organizations.create({ payload: { name } });
    const params = { organizationId: org.id };

    yield* owner.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const domain = DomainName.make(domainName);
    yield* addReadySendingDomain({ client: owner, params }, domain);

    const connection = yield* owner.providerConnections.create({
      params,
      payload: {
        from: { email: `news@${domain}`, name },
        name: "SMTP",
        provider: "smtp",
        smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      },
    });

    const list = yield* owner.lists.create({
      params,
      payload: { doubleOptIn: false, name: "Subscribers" },
    });

    yield* owner.contacts.create({
      params,
      payload: {
        email: ContactEmail.make(uniqueEmail()),
        listIds: [list.id],
      },
    });

    return { connection, domain, list, org, params };
  });

const seedUsageRow = (input: {
  readonly alert100SentAt: Date | null;
  readonly alert80SentAt: Date | null;
  readonly billingAccountId: string;
  readonly organizationId: OrganizationId;
  readonly periodEnd: DateTime.Utc;
  readonly periodStart: DateTime.Utc;
  readonly sentCount: number;
}) =>
  Effect.gen(function* upsertUsageRow() {
    const sql = yield* SqlClient.SqlClient;
    const periodStartDate = DateTime.toDateUtc(input.periodStart);
    const periodEndDate = DateTime.toDateUtc(input.periodEnd);

    yield* sql`
      insert into billing_usage_periods (
        billing_account_id,
        organization_id,
        period_start,
        period_end,
        sent_count,
        alert_80_sent_at,
        alert_100_sent_at
      )
      values (
        ${input.billingAccountId},
        ${input.organizationId},
        ${periodStartDate},
        ${periodEndDate},
        ${input.sentCount},
        ${input.alert80SentAt},
        ${input.alert100SentAt}
      )
      on conflict (billing_account_id, organization_id, period_start)
      do update set
        sent_count = excluded.sent_count,
        alert_80_sent_at = excluded.alert_80_sent_at,
        alert_100_sent_at = excluded.alert_100_sent_at
    `;
  });

const assertOwnerBillingView = (
  billing: OrganizationBilling,
  expected: {
    readonly combinedAllowance: number;
    readonly combinedSentCount: number;
    readonly organizationIds: readonly OrganizationId[];
  }
) => {
  assert.strictEqual(billing.billingAccount?.isBillingAccountOwner, true);
  assert.isNotNull(billing.billingAccount?.ownerUserId);
  assert.strictEqual(
    billing.billingAccount?.organizationCount,
    expected.organizationIds.length
  );
  assert.isNotNull(billing.usage?.alert80SentAt);
  assert.isNotNull(billing.usage?.alert100SentAt);
  assert.strictEqual(
    billing.usage?.combinedAllowance,
    expected.combinedAllowance
  );
  assert.strictEqual(
    billing.usage?.combinedSentCount,
    expected.combinedSentCount
  );
  assert.deepStrictEqual(
    (billing.usage?.organizationBreakdown ?? [])
      .map((entry) => entry.organizationId)
      .toSorted(),
    [...expected.organizationIds].toSorted()
  );
};

const assertRedactedClientBillingView = (
  billing: OrganizationBilling,
  orgId: OrganizationId,
  expectedSentCount: number
) => {
  const account = billing.billingAccount;
  const { usage } = billing;

  assert.isNotNull(account);
  assert.isNotNull(usage);

  assert.strictEqual(account?.isBillingAccountOwner, false);
  assert.isNull(account?.ownerUserId);
  assert.strictEqual(account?.organizationCount, 1);
  assert.strictEqual(account?.organizationLimit, 1);
  assert.strictEqual(account?.extraBurstBlocks, 0);
  assert.strictEqual(account?.extraOrganizations, 0);
  assert.strictEqual(account?.extraVolumeBlocks, 0);
  assert.isNull(account?.firstSendAt);
  assert.isNull(account?.highVolumeVerificationRequestedAt);
  assert.isNull(account?.highVolumeVerifiedAt);

  assert.isNull(usage?.alert80SentAt);
  assert.isNull(usage?.alert100SentAt);
  assert.isNull(usage?.combinedAllowance);
  assert.isNull(usage?.combinedSentCount);
  assert.isNull(usage?.combinedSoftBufferLimit);
  assert.isNull(usage?.highVolumeVerificationRequestedAt);
  assert.strictEqual(usage?.sentCount, expectedSentCount);
  assert.deepStrictEqual(
    (usage?.organizationBreakdown ?? []).map((entry) => entry.organizationId),
    [orgId]
  );
};

const assertRedactedAccountCapError = (
  error: { readonly _tag: string } | PlanVolumeLimitReached
) => {
  assert.strictEqual(error._tag, "PlanVolumeLimitReached");

  if (error._tag === "PlanVolumeLimitReached" && "scope" in error) {
    assert.strictEqual(error.scope, "account");
    assert.isNull(error.allowance);
    assert.isNull(error.limit);
    assert.isNull(error.sentCount);
  }
};

layer(
  makeTestApp({
    billingProvider: makeFakeCreemProvider(),
    hosted: true,
    publicPagesUrl: "https://pages.mailquilt.test",
  }),
  { timeout: "2 minutes" }
)("Billing Account non-owner Agency isolation matrix", (test) => {
  test.effect(
    "covers every mutating tenant billing endpoint in MailquiltApi and enforces full isolation for a non-billing-owner Agency client-org owner and an Org API key",
    () =>
      Effect.gen(function* verifyAgencyNonOwnerIsolationMatrix() {
        const contractMutations = billingMutationEndpointsInContract();
        const matrixEntries = billingAccountOwnerOnlyEntries();

        assert.isAbove(contractMutations.length, 0);
        assert.deepStrictEqual(
          matrixEntries.map(([key]) => key),
          contractMutations
        );

        const agencyOwner = yield* signUpVerified(uniqueEmail());
        const sql = yield* SqlClient.SqlClient;

        const org1 = yield* setUpAgencyClientOrg(
          agencyOwner,
          "Agency Matrix Client One",
          "agency-matrix-one.example"
        );

        const initial = yield* agencyOwner.billing.get({ params: org1.params });
        const billingAccountId = initial.billingAccount?.id;

        if (billingAccountId === undefined) {
          return yield* Effect.die(new Error("Missing billingAccountId"));
        }

        const agencyWebhook = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_isolation_matrix_agency_1",
          object: {
            customer: { id: "cust_isolation_matrix_agency" },
            metadata: { billingAccountId },
            product: { id: CREEM_CONFIG.products.agencyMonthly },
            subscription: { id: "sub_isolation_matrix_agency" },
          },
        });

        assert.strictEqual(agencyWebhook.status, 200);

        const org2 = yield* setUpAgencyClientOrg(
          agencyOwner,
          "Agency Matrix Client Two",
          "agency-matrix-two.example"
        );

        const { client: clientOrgOwner } = yield* inviteAndJoin(
          agencyOwner,
          org1.org.id,
          "owner"
        );

        const org1ApiKey = yield* agencyOwner.apiKeys.create({
          params: org1.params,
          payload: {
            name: "Agency Client One Full Key",
            scopes: [...API_KEY_SCOPES],
          },
        });

        const org1ApiKeyClient = yield* clientWithApiKey(org1ApiKey.token);

        const alertTimestamp = new Date("2026-12-10T12:00:00.000Z");

        yield* sql`
          update billing_accounts
          set
            extra_burst_blocks = 1,
            extra_organizations = 2,
            extra_volume_blocks = 1,
            first_send_at = ${alertTimestamp},
            high_volume_verification_requested_at = ${alertTimestamp},
            high_volume_verified_at = ${alertTimestamp}
          where id = ${billingAccountId}
        `;

        const ownerBeforeUsage = yield* agencyOwner.billing.get({
          params: org1.params,
        });

        if (ownerBeforeUsage.usage === null) {
          return yield* Effect.die(new Error("Expected agency usage"));
        }

        const { periodEnd, periodStart } = ownerBeforeUsage.usage;
        const { combinedAllowance } = ownerBeforeUsage.usage;

        if (combinedAllowance === null) {
          return yield* Effect.die(new Error("Expected combinedAllowance"));
        }

        const softLimit = ownerBeforeUsage.usage.combinedSoftBufferLimit;

        if (softLimit === null) {
          return yield* Effect.die(
            new Error("Expected combinedSoftBufferLimit")
          );
        }

        yield* seedUsageRow({
          alert100SentAt: alertTimestamp,
          alert80SentAt: alertTimestamp,
          billingAccountId,
          organizationId: org1.org.id,
          periodEnd,
          periodStart,
          sentCount: 250_000,
        });

        yield* seedUsageRow({
          alert100SentAt: null,
          alert80SentAt: null,
          billingAccountId,
          organizationId: org2.org.id,
          periodEnd,
          periodStart,
          sentCount: softLimit - 250_000,
        });

        const ownerBilling = yield* agencyOwner.billing.get({
          params: org1.params,
        });

        assertOwnerBillingView(ownerBilling, {
          combinedAllowance,
          combinedSentCount: softLimit,
          organizationIds: [org1.org.id, org2.org.id],
        });

        const clientBilling = yield* clientOrgOwner.billing.get({
          params: org1.params,
        });

        assertRedactedClientBillingView(clientBilling, org1.org.id, 250_000);

        const apiKeyBillingErr = yield* org1ApiKeyClient.billing
          .get({ params: org1.params })
          .pipe(Effect.flip);

        assert.strictEqual(apiKeyBillingErr._tag, "SignInRequired");

        const campaign = yield* agencyOwner.campaigns.create({
          params: org1.params,
          payload: {
            excludedListIds: [],
            from: { email: `news@${org1.domain}`, name: "Agency Matrix One" },
            html: "<p>Cap check</p>",
            listIds: [org1.list.id],
            providerConnectionId: org1.connection.id,
            subject: "Cap check",
          },
        });

        const ownerCampaignBlocked = yield* agencyOwner.campaigns
          .send({
            params: { campaignId: campaign.id, organizationId: org1.org.id },
          })
          .pipe(Effect.flip);

        assert.strictEqual(ownerCampaignBlocked._tag, "PlanVolumeLimitReached");

        if (ownerCampaignBlocked._tag === "PlanVolumeLimitReached") {
          assert.strictEqual(ownerCampaignBlocked.scope, "account");
          assert.strictEqual(ownerCampaignBlocked.allowance, combinedAllowance);
          assert.strictEqual(ownerCampaignBlocked.limit, combinedAllowance);
          assert.strictEqual(ownerCampaignBlocked.sentCount, softLimit);
        }

        const [
          clientCampaignBlocked,
          apiKeyCampaignBlocked,
          clientTrxBlocked,
          apiKeyTrxBlocked,
        ] = yield* Effect.all([
          clientOrgOwner.campaigns
            .send({
              params: { campaignId: campaign.id, organizationId: org1.org.id },
            })
            .pipe(Effect.flip),
          org1ApiKeyClient.campaigns
            .send({
              params: { campaignId: campaign.id, organizationId: org1.org.id },
            })
            .pipe(Effect.flip),
          clientOrgOwner.transactional
            .send({
              headers: {},
              params: org1.params,
              payload: {
                html: "<p>Client trx cap</p>",
                subject: "Client trx cap",
                to: ContactEmail.make(uniqueEmail()),
              },
            })
            .pipe(Effect.flip),
          org1ApiKeyClient.transactional
            .send({
              headers: {},
              params: org1.params,
              payload: {
                html: "<p>API key trx cap</p>",
                subject: "API key trx cap",
                to: ContactEmail.make(uniqueEmail()),
              },
            })
            .pipe(Effect.flip),
        ]);

        assertRedactedAccountCapError(clientCampaignBlocked);
        assertRedactedAccountCapError(apiKeyCampaignBlocked);
        assertRedactedAccountCapError(clientTrxBlocked);
        assertRedactedAccountCapError(apiKeyTrxBlocked);

        const matrixTarget = yield* seedEndpointMatrixTarget(agencyOwner, {
          organizationId: org1.org.id,
        });

        for (const [endpointKey, entry] of matrixEntries) {
          const clientOwnerErr = yield* entry
            .call(clientOrgOwner, matrixTarget)
            .pipe(Effect.flip);

          assert.strictEqual(
            clientOwnerErr._tag,
            "InsufficientRole",
            `${endpointKey} must refuse a non-billing-owner client-org owner with InsufficientRole`
          );

          const apiKeyErr = yield* entry
            .call(org1ApiKeyClient, matrixTarget)
            .pipe(Effect.flip);

          assert.strictEqual(
            apiKeyErr._tag,
            "SignInRequired",
            `${endpointKey} must refuse an Org API key with SignInRequired`
          );
        }

        const otherAccountOwner = yield* signUpVerified(uniqueEmail());

        const otherOrg = yield* setUpAgencyClientOrg(
          otherAccountOwner,
          "Foreign Billing Account Org",
          "foreign-billing-org.example"
        );

        const crossAccountQuotaErr = yield* agencyOwner.billing
          .setOrganizationQuota({
            params: {
              organizationId: org1.org.id,
              targetOrganizationId: otherOrg.org.id,
            },
            payload: {
              monthlyHardSendQuota: 10_000,
              monthlySoftSendQuota: 8000,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(crossAccountQuotaErr._tag, "OrganizationNotFound");

        const health = yield* agencyOwner.billing.organizationsHealth({
          params: org1.params,
        });

        assert.deepStrictEqual(
          health.organizations.map((row) => row.organizationId).toSorted(),
          [org1.org.id, org2.org.id].toSorted()
        );

        const updatedQuota = yield* agencyOwner.billing.setOrganizationQuota({
          params: {
            organizationId: org1.org.id,
            targetOrganizationId: org1.org.id,
          },
          payload: {
            monthlyHardSendQuota: 250_000,
            monthlySoftSendQuota: 200_000,
          },
        });

        assert.strictEqual(updatedQuota.monthlyHardSendQuota, 250_000);
        assert.strictEqual(updatedQuota.monthlySoftSendQuota, 200_000);

        yield* sql`
          update billing_usage_periods
          set sent_count = 0
          where billing_account_id = ${billingAccountId}
            and organization_id = ${org2.org.id}
            and period_start = ${DateTime.toDateUtc(periodStart)}
        `;

        const org1HardBlocked = yield* agencyOwner.transactional
          .send({
            headers: {},
            params: org1.params,
            payload: {
              html: "<p>Org1 hard cap</p>",
              subject: "Org1 hard cap",
              to: ContactEmail.make(uniqueEmail()),
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(org1HardBlocked._tag, "PlanVolumeLimitReached");

        if (org1HardBlocked._tag === "PlanVolumeLimitReached") {
          assert.strictEqual(org1HardBlocked.scope, "organization");
          assert.strictEqual(org1HardBlocked.limit, 250_000);
          assert.strictEqual(org1HardBlocked.allowance, 250_000);
          assert.strictEqual(org1HardBlocked.sentCount, 250_000);
        }

        const org2Allowed = yield* agencyOwner.transactional.send({
          headers: {},
          params: org2.params,
          payload: {
            html: "<p>Sibling org unaffected</p>",
            subject: "Sibling org unaffected",
            to: ContactEmail.make(uniqueEmail()),
          },
        });

        assert.strictEqual(org2Allowed.status, "queued");
      })
  );

  test.effect(
    "blocks unenrolled Billing Account owners from pivoting through a non-2FA sibling Organization and prevents client owners from locking out an unenrolled Billing Account owner",
    () =>
      Effect.gen(function* testHostedBillingTwoFactorIsolation() {
        const agencyAccount = yield* signedInAccount;
        const agencyRaw = yield* clientWithCookie(agencyAccount.cookie);

        const openOrg = yield* agencyRaw.organizations.create({
          payload: { name: "Open Sibling Org" },
        });

        const initialBilling = yield* agencyRaw.billing.get({
          params: { organizationId: openOrg.id },
        });

        const billingAccountId = initialBilling.billingAccount?.id;

        if (billingAccountId === undefined) {
          return yield* Effect.die(new Error("Expected hosted BillingAccount"));
        }

        yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_agency_2fa_pivot_setup",
          object: {
            customer: { id: "cust_agency_2fa_pivot" },
            metadata: { billingAccountId },
            product: { id: CREEM_CONFIG.products.agencyMonthly },
            subscription: { id: "sub_agency_2fa_pivot" },
          },
        });

        const protectedOrg = yield* agencyRaw.organizations.create({
          payload: { name: "Protected Sibling Org" },
        });

        const clientCoOwner = yield* inviteAndJoin(
          agencyRaw,
          protectedOrg.id,
          "owner"
        );

        const enrolledClientCoOwner = yield* enableTwoFactorFor(
          clientCoOwner.cookie
        );

        const billingOwnerUnenrolledErr = yield* Effect.flip(
          enrolledClientCoOwner.client.organizations.updateTwoFactorPolicy({
            params: { organizationId: protectedOrg.id },
            payload: { requireTwoFactor: true },
          })
        );

        assert.strictEqual(
          billingOwnerUnenrolledErr._tag,
          "TwoFactorEnrollmentRequired"
        );

        const enrolledAgency = yield* enableTwoFactorFor(agencyAccount.cookie);

        yield* enrolledAgency.client.organizations.updateTwoFactorPolicy({
          params: { organizationId: protectedOrg.id },
          payload: { requireTwoFactor: true },
        });

        const openOnlyMember = yield* inviteAndJoin(
          enrolledAgency.client,
          openOrg.id,
          "member"
        );

        const unenrolledAgency = yield* disableTwoFactorFor(
          enrolledAgency.cookie
        );

        const openOrgMemberBilling = yield* openOnlyMember.client.billing.get({
          params: { organizationId: openOrg.id },
        });

        assert.strictEqual(openOrgMemberBilling.hosted, true);

        const pivotQuotaErr = yield* Effect.flip(
          unenrolledAgency.client.billing.setOrganizationQuota({
            params: {
              organizationId: openOrg.id,
              targetOrganizationId: protectedOrg.id,
            },
            payload: {
              monthlyHardSendQuota: 1000,
              monthlySoftSendQuota: 500,
            },
          })
        );

        assert.strictEqual(pivotQuotaErr._tag, "OrganizationTwoFactorRequired");

        const pivotHealthErr = yield* Effect.flip(
          unenrolledAgency.client.billing.organizationsHealth({
            params: { organizationId: openOrg.id },
          })
        );

        assert.strictEqual(
          pivotHealthErr._tag,
          "OrganizationTwoFactorRequired"
        );

        const pivotBillingGetErr = yield* Effect.flip(
          unenrolledAgency.client.billing.get({
            params: { organizationId: openOrg.id },
          })
        );

        assert.strictEqual(
          pivotBillingGetErr._tag,
          "OrganizationTwoFactorRequired"
        );

        const pivotPortalErr = yield* Effect.flip(
          unenrolledAgency.client.billing.createPortal({
            params: { organizationId: openOrg.id },
          })
        );

        assert.strictEqual(
          pivotPortalErr._tag,
          "OrganizationTwoFactorRequired"
        );
      })
  );

  test.effect(
    "rejects stale expectedUpdatedAt on PUT /billing/plan with 409 BillingPlanChangeNotAllowed before calling Creem",
    () =>
      Effect.gen(function* rejectStaleExpectedUpdatedAt() {
        const ownerAccount = yield* signedInAccount;
        const ownerClient = yield* clientWithCookie(ownerAccount.cookie);

        const org = yield* ownerClient.organizations.create({
          payload: { name: "Concurrent Plan Co" },
        });

        const params = { organizationId: org.id };
        const before = yield* ownerClient.billing.get({ params });
        const billingAccountId = before.billingAccount?.id;

        assert.isDefined(billingAccountId);

        if (billingAccountId === undefined) {
          return;
        }

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update billing_accounts
          set status = 'active',
              plan = 'agency',
              provider_customer_id = 'cus_stale_test',
              provider_subscription_id = 'sub_stale_test',
              extra_organizations = 2
          where id = ${billingAccountId}
        `;

        const active = yield* ownerClient.billing.get({ params });
        const currentUpdatedAt = active.billingAccount?.updatedAt;

        assert.isDefined(currentUpdatedAt);

        if (currentUpdatedAt === undefined) {
          return;
        }

        const staleErr = yield* ownerClient.billing
          .updatePlan({
            params,
            payload: {
              billingInterval: "monthly",
              expectedUpdatedAt: DateTime.subtractDuration(
                currentUpdatedAt,
                Duration.minutes(5)
              ),
              extraOrganizations: 0,
              extraVolumeBlocks: 0,
              plan: "agency",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(staleErr._tag, "BillingPlanChangeNotAllowed");

        const unchanged = yield* ownerClient.billing.get({ params });

        assert.strictEqual(unchanged.billingAccount?.extraOrganizations, 2);
      })
  );
});
