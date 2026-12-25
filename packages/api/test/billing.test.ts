import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { mailquiltOpenApiDocument } from "@repo/contract";
import {
  CampaignDispatchLaneResolver,
  maintainBillingLifecycle,
  OutboundGuard,
  SendCampaignBatch,
} from "@repo/core";
import type { TelemetryCaptureInput } from "@repo/core";
import {
  InMemoryStorage,
  QueueInbox,
  SmtpOutbox,
  SystemMailerOutbox,
  TelemetryOutbox,
} from "@repo/core/testing";
import {
  BILLING_PAYMENT_FAILED_EMAIL_SUBJECT,
  billingHighVolumeVerificationEmailSubject,
  billingReadOnlyReminderEmailSubject,
  CampaignIdSchema,
  ContactEmail,
  DomainName,
  imageStorageKey,
  READ_ONLY_RETENTION_DAYS,
  TRIAL_DURATION_DAYS,
  TRIAL_EXTENSION_DAYS,
} from "@repo/domain";
import type { OrganizationBilling, OrganizationId } from "@repo/domain";
import { creemBillingProviderLayer } from "@repo/providers/creem";
import type { CreemBillingConfig } from "@repo/providers/creem";
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  adminClient,
  clientWithCookie,
  inviteAndJoin,
  PASSWORD,
  send,
  sessionCookie,
  signedInAccount,
  signedInClient,
  signIn,
  signUp,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
} from "./accounts.ts";
import {
  APP_URL,
  AppFetch,
  AppFetchWithClock,
  makeTestApp,
  QueueWorker,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const CREEM_WEBHOOK_SECRET = "whsec_hosted_billing_test_secret";

const CREEM_CONFIG = {
  addOns: {
    extraOrganizationAnnual: "prod_extra_org_yr",
    extraOrganizationMonthly: "prod_extra_org_mo",
    extraVolumeAnnual: "prod_extra_vol_yr",
    extraVolumeMonthly: "prod_extra_vol_mo",
  },
  apiKey: Redacted.make("creem_test_api_key_hosted"),
  products: {
    agencyAnnual: "prod_agency_yr",
    agencyMonthly: "prod_agency_mo",
    proAnnual: "prod_pro_yr",
    proMonthly: "prod_pro_mo",
    scaleAnnual: "prod_scale_yr",
    scaleMonthly: "prod_scale_mo",
  },
  webhookSecret: Redacted.make(CREEM_WEBHOOK_SECRET),
};

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const signCreemBody = (rawBody: string, secret = CREEM_WEBHOOK_SECRET) =>
  createHmac("sha256", secret).update(rawBody, "utf-8").digest("hex");

const decodeCheckoutRequest = Schema.decodeUnknownOption(
  Schema.Struct({ success_url: Schema.String })
);

let lastCheckoutSuccessUrl: string | null = null;

type Client = Effect.Success<typeof signedInClient>;

const assertNonOwnerBillingIsolated = (
  billing: OrganizationBilling,
  expectedAccountId: string,
  expectedOrganizationReadOnly = false
) => {
  assert.strictEqual(billing.billingAccount?.id, expectedAccountId);
  assert.strictEqual(billing.billingAccount?.isBillingAccountOwner, false);
  assert.isNull(billing.billingAccount?.ownerUserId);
  assert.strictEqual(billing.billingAccount?.organizationCount, 1);
  assert.strictEqual(billing.billingAccount?.organizationLimit, 1);
  assert.strictEqual(
    billing.billingAccount?.organizationReadOnly,
    expectedOrganizationReadOnly
  );
  assert.strictEqual(billing.billingAccount?.extraOrganizations, 0);
  assert.strictEqual(billing.billingAccount?.extraVolumeBlocks, 0);
  assert.isNull(billing.billingAccount?.firstSendAt);
  assert.isNull(billing.billingAccount?.highVolumeVerificationRequestedAt);
  assert.isNull(billing.billingAccount?.highVolumeVerifiedAt);
  assert.isNull(billing.usage?.highVolumeVerificationRequestedAt);
  assert.isNull(billing.usage?.combinedSentCount);
  assert.isNull(billing.usage?.combinedAllowance);
  assert.isNull(billing.usage?.combinedSoftBufferLimit);
};

const assertClientOwnerMutationsRefused = (
  client: Client,
  params: { readonly organizationId: OrganizationId }
) =>
  Effect.gen(function* verifyRefusedMutations() {
    const errors = yield* Effect.all([
      client.billing
        .createCheckout({
          params,
          payload: { billingInterval: "monthly", plan: "agency" },
        })
        .pipe(Effect.flip),
      client.billing.createPortal({ params }).pipe(Effect.flip),
      client.billing
        .updatePlan({
          params,
          payload: {
            billingInterval: "annual",
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            plan: "agency",
          },
        })
        .pipe(Effect.flip),
      client.billing
        .requestHighVolumeVerification({ params })
        .pipe(Effect.flip),
      client.billing.extendTrial({ params }).pipe(Effect.flip),
    ]);

    assert.strictEqual(errors.length, 5);

    for (const error of errors) {
      assert.strictEqual(error._tag, "InsufficientRole");
    }
  });

const makeFakeCreemProvider = (config: CreemBillingConfig = CREEM_CONFIG) => {
  const http = HttpClient.make((request) => {
    if (request.url.endsWith("/v1/checkouts")) {
      if (request.body._tag === "Uint8Array") {
        const parsed = decodeCheckoutRequest(
          JSON.parse(new TextDecoder().decode(request.body.body))
        );

        if (Option.isSome(parsed)) {
          lastCheckoutSuccessUrl = parsed.value.success_url;
        }
      }

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            checkout_url: "https://checkout.creem.io/ch_hosted_test",
            id: "ch_hosted_test",
          })
        )
      );
    }

    if (request.url.endsWith("/v1/customers/billing")) {
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            customer_portal_link: "https://creem.io/portal/cust_hosted_test",
          })
        )
      );
    }

    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({ id: "sub_updated", status: "active" })
      )
    );
  });

  const guard = OutboundGuard.of({
    check: (_host, port) =>
      Effect.succeed(
        NetAddress.inetAddressFromIpStringUnsafe("203.0.113.10", port)
      ),
  });

  return creemBillingProviderLayer(config).pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    Layer.provide(Layer.succeed(OutboundGuard, guard))
  );
};

interface CreemTestWebhookPayload {
  readonly created_at?: number | null;
  readonly eventType: string;
  readonly id: string;
  readonly object: {
    readonly customer?: string | { readonly id: string };
    readonly id?: string;
    readonly metadata?: {
      readonly billingAccountId?: string | undefined;
      readonly extraOrganizations?: number | undefined;
      readonly extraVolumeBlocks?: number | undefined;
    };
    readonly product?: { readonly id: string };
    readonly subscription?: { readonly id: string };
  };
}

const postCreemWebhook = (
  payload: CreemTestWebhookPayload,
  options: {
    readonly signature?: string | null;
    readonly useClock?: boolean;
  } = {}
) =>
  Effect.gen(function* sendCreemWebhook() {
    const defaultCreatedAt = options.useClock
      ? DateTime.toEpochMillis(yield* DateTime.now)
      : Date.now();

    const envelope =
      payload.created_at === null
        ? {
            eventType: payload.eventType,
            id: payload.id,
            object: payload.object,
          }
        : {
            created_at: payload.created_at ?? defaultCreatedAt,
            eventType: payload.eventType,
            id: payload.id,
            object: payload.object,
          };

    const rawBody = JSON.stringify(envelope);
    const headers = new Headers({ "content-type": "application/json" });

    if (options.signature === undefined) {
      headers.set("creem-signature", signCreemBody(rawBody));
    } else if (options.signature !== null) {
      headers.set("creem-signature", options.signature);
    }

    if (options.useClock) {
      const fetchWithClock = yield* AppFetchWithClock;

      return yield* fetchWithClock(`${APP_URL}/api/webhooks/creem`, {
        body: rawBody,
        headers,
        method: "POST",
      });
    }

    const fetchApp = yield* AppFetch;

    return yield* Effect.promise(() =>
      fetchApp(`${APP_URL}/api/webhooks/creem`, {
        body: rawBody,
        headers,
        method: "POST",
      })
    );
  });

const setUpSendingOrganization = (
  client: Effect.Success<typeof signedInClient>,
  name: string,
  domainName: string
) =>
  Effect.gen(function* setupOrg() {
    const org = yield* client.organizations.create({ payload: { name } });
    const params = { organizationId: org.id };

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const domain = DomainName.make(domainName);
    yield* addReadySendingDomain({ client, params }, domain);

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        from: { email: `news@${domain}`, name },
        name: "SMTP",
        provider: "smtp",
        smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      },
    });

    const list = yield* client.lists.create({
      params,
      payload: { doubleOptIn: false, name: "Subscribers" },
    });

    const contact = yield* client.contacts.create({
      params,
      payload: {
        email: ContactEmail.make(uniqueEmail()),
        listIds: [list.id],
      },
    });

    const campaign = yield* client.campaigns.create({
      params,
      payload: {
        excludedListIds: [],
        from: { email: `news@${domain}`, name },
        html: "<p>Hello billing test</p>",
        listIds: [list.id],
        providerConnectionId: connection.id,
        subject: "Billing test campaign",
      },
    });

    return { campaign, connection, contact, domain, list, org, params };
  });

layer(TestApp, { timeout: "2 minutes" })(
  "self-hosted billing bypass (MAILQUILT_HOSTED=false)",
  (test) => {
    test.effect(
      "completely bypasses Billing Accounts, org limits, webhooks, and maintenance when MAILQUILT_HOSTED=false",
      () =>
        Effect.gen(function* testSelfHostedBypass() {
          const client = yield* signedInClient;
          const sql = yield* SqlClient.SqlClient;

          const org1 = yield* client.organizations.create({
            payload: { name: "Self-Hosted 1" },
          });

          const org2 = yield* client.organizations.create({
            payload: { name: "Self-Hosted 2" },
          });

          const billing = yield* client.billing.get({
            params: { organizationId: org1.id },
          });

          assert.isFalse(billing.hosted);
          assert.isNull(billing.billingAccount);
          assert.isFalse(billing.billingConfigured);

          const checkoutError = yield* client.billing
            .createCheckout({
              params: { organizationId: org1.id },
              payload: { billingInterval: "monthly", plan: "pro" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(checkoutError._tag, "BillingNotConfigured");

          const webhookResponse = yield* postCreemWebhook({
            eventType: "checkout.completed",
            id: "evt_self_hosted_1",
            object: {},
          });

          assert.strictEqual(webhookResponse.status, 404);

          const billingRows = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from billing_accounts
          `;

          assert.strictEqual(billingRows[0]?.count, 0);

          const orgRows = yield* sql<{
            readonly billing_account_id: string | null;
          }>`
            select billing_account_id
            from organizations
            where id in (${org1.id}, ${org2.id})
          `;

          assert.strictEqual(orgRows.length, 2);
          assert.isTrue(
            orgRows.every((row) => row.billing_account_id === null)
          );

          const maintenance = yield* maintainBillingLifecycle;
          assert.strictEqual(maintenance.expiredTransitioned, 0);
          assert.strictEqual(maintenance.remindersSent, 0);
          assert.strictEqual(maintenance.purgedOrganizations, 0);

          const laneResolver = yield* CampaignDispatchLaneResolver;
          assert.strictEqual(yield* laneResolver.laneFor(org1.id), "standard");
        })
    );
  }
);

const assertBillingCheckoutAndConversionTelemetry = (
  events: readonly TelemetryCaptureInput[],
  expected: {
    readonly billingAccountId: string;
    readonly organizationId: string;
  }
) => {
  const checkoutEvents = events.filter(
    (entry) => entry.event === "billing_checkout_started"
  );

  assert.strictEqual(checkoutEvents.length, 1);
  assert.strictEqual(
    checkoutEvents[0]?.billingAccountId,
    expected.billingAccountId
  );
  assert.strictEqual(
    checkoutEvents[0]?.organizationId,
    expected.organizationId
  );
  assert.isDefined(checkoutEvents[0]?.userId);
  assert.deepStrictEqual(checkoutEvents[0]?.properties, {
    billing_interval: "monthly",
    plan: "pro",
  });

  const convertedEvents = events.filter(
    (entry) => entry.event === "billing_trial_converted"
  );

  assert.strictEqual(convertedEvents.length, 1);
  assert.strictEqual(
    convertedEvents[0]?.billingAccountId,
    expected.billingAccountId
  );
  assert.strictEqual(convertedEvents[0]?.dedupKey, expected.billingAccountId);
  assert.isDefined(convertedEvents[0]?.userId);
  assert.deepStrictEqual(convertedEvents[0]?.properties, {
    billing_interval: "monthly",
    plan: "pro",
  });
};

const supersededWebhookPayloads = (billingAccountId: string) =>
  [
    {
      eventType: "subscription.canceled",
      id: "evt_superseded_canceled",
      object: {
        customer: "cust_pin_1",
        id: "sub_old_1",
        metadata: { billingAccountId },
      },
    },
    {
      eventType: "subscription.expired",
      id: "evt_superseded_expired",
      object: {
        customer: "cust_pin_1",
        id: "sub_old_1",
      },
    },
    {
      eventType: "subscription.unpaid",
      id: "evt_superseded_unpaid",
      object: {
        customer: "cust_pin_1",
        id: "sub_old_1",
        metadata: { billingAccountId },
      },
    },
    {
      eventType: "subscription.past_due",
      id: "evt_superseded_past_due",
      object: {
        customer: "cust_pin_1",
        id: "sub_old_1",
        metadata: { billingAccountId },
      },
    },
    {
      eventType: "subscription.payment_failed",
      id: "evt_superseded_payment_failed",
      object: {
        customer: "cust_pin_1",
        id: "sub_old_1",
      },
    },
    {
      eventType: "subscription.update",
      id: "evt_superseded_update",
      object: {
        customer: "cust_pin_1",
        id: "sub_old_1",
        metadata: {
          billingAccountId,
          extraOrganizations: 99,
          extraVolumeBlocks: 99,
        },
        product: { id: "prod_pro_mo" },
      },
    },
    {
      eventType: "subscription.paid",
      id: "evt_superseded_paid",
      object: {
        customer: { id: "cust_pin_1" },
        id: "sub_old_1",
        metadata: { billingAccountId },
        product: { id: "prod_pro_mo" },
      },
    },
    {
      eventType: "subscription.active",
      id: "evt_superseded_active",
      object: {
        customer: { id: "cust_pin_1" },
        id: "sub_old_1",
        metadata: { billingAccountId },
        product: { id: "prod_pro_mo" },
      },
    },
    {
      eventType: "checkout.completed",
      id: "evt_superseded_checkout",
      object: {
        customer: { id: "cust_pin_1" },
        metadata: {
          billingAccountId,
          extraOrganizations: 99,
          extraVolumeBlocks: 99,
        },
        product: { id: "prod_pro_mo" },
        subscription: { id: "sub_old_1" },
      },
    },
    {
      eventType: "subscription.canceled",
      id: "evt_missing_sub_canceled",
      object: {
        customer: "cust_pin_1",
        metadata: { billingAccountId },
      },
    },
  ] satisfies readonly CreemTestWebhookPayload[];

const staleWebhookPayloads = (startMs: number) =>
  [
    {
      created_at: startMs - Duration.toMillis(Duration.days(8)),
      eventType: "subscription.canceled",
      id: "evt_stale_8d",
      object: { customer: "cust_pin_1", id: "sub_active_1" },
    },
    {
      created_at: startMs - Duration.toMillis(Duration.days(31)),
      eventType: "subscription.canceled",
      id: "evt_stale_31d",
      object: { customer: "cust_pin_1", id: "sub_active_1" },
    },
    {
      created_at: startMs + Duration.toMillis(Duration.minutes(20)),
      eventType: "subscription.canceled",
      id: "evt_future_20m",
      object: { customer: "cust_pin_1", id: "sub_active_1" },
    },
    {
      created_at: null,
      eventType: "subscription.canceled",
      id: "evt_missing_ts",
      object: { customer: "cust_pin_1", id: "sub_active_1" },
    },
  ] satisfies readonly CreemTestWebhookPayload[];

const assertPostCreemStatus = (
  payload: CreemTestWebhookPayload,
  expectedStatus: "ignored" | "processed"
) =>
  Effect.gen(function* verifyWebhookStatus() {
    const res = yield* postCreemWebhook(payload, { useClock: true });
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(yield* Effect.promise(() => res.json()), {
      status: expectedStatus,
    });
  });

const createPinnedAgencyBilling = (
  owner: Client,
  admin: Client,
  params: { readonly organizationId: OrganizationId }
) =>
  Effect.gen(function* setupPinnedAgency() {
    const initial = yield* owner.billing.get({ params });
    const billingAccountId = initial.billingAccount?.id;

    if (billingAccountId === undefined) {
      return yield* Effect.die(new Error("Expected Billing Account ID"));
    }

    const activateRes = yield* postCreemWebhook(
      {
        eventType: "checkout.completed",
        id: "evt_pin_activate",
        object: {
          customer: { id: "cust_pin_1" },
          metadata: { billingAccountId },
          product: { id: "prod_agency_mo" },
          subscription: { id: "sub_active_1" },
        },
      },
      { useClock: true }
    );

    assert.strictEqual(activateRes.status, 200);

    yield* admin.instance.setBillingAccountHighVolumeVerification({
      params: { billingAccountId },
      payload: { verified: true },
    });

    const upgraded = yield* owner.billing.updatePlan({
      params,
      payload: {
        billingInterval: "monthly",
        extraOrganizations: 2,
        extraVolumeBlocks: 1,
        plan: "agency",
      },
    });

    assert.strictEqual(upgraded.billingAccount?.extraOrganizations, 2);
    assert.strictEqual(upgraded.billingAccount?.extraVolumeBlocks, 1);
    assert.strictEqual(upgraded.billingAccount?.organizationLimit, 7);

    let seventhOrgId: OrganizationId | null = null;

    for (let index = 2; index <= 7; index += 1) {
      const extra = yield* owner.organizations.create({
        payload: { name: `Pinned Agency Org ${index}` },
      });

      if (index === 7) {
        seventhOrgId = extra.id;
      }
    }

    if (seventhOrgId === null) {
      return yield* Effect.die(new Error("Expected 7th Organization"));
    }

    return { billingAccountId, seventhOrgId };
  });

const assertAgencyActiveWithAddOns = (
  owner: Client,
  params: { readonly organizationId: OrganizationId }
) =>
  Effect.gen(function* verifyAgencyAddOns() {
    const billing = yield* owner.billing.get({ params });
    assert.strictEqual(billing.billingAccount?.status, "active");
    assert.strictEqual(billing.billingAccount?.plan, "agency");
    assert.strictEqual(billing.billingAccount?.extraOrganizations, 2);
    assert.strictEqual(billing.billingAccount?.extraVolumeBlocks, 1);
    assert.strictEqual(billing.billingAccount?.organizationLimit, 7);
    assert.isNull(billing.billingAccount?.graceEndsAt);
    assert.isNull(billing.billingAccount?.readOnlySince);
    assert.isNull(billing.billingAccount?.deleteAfter);
  });

layer(
  makeTestApp({
    billingProvider: makeFakeCreemProvider(),
    hosted: true,
    publicPagesUrl: "https://pages.mailquilt.test",
  }),
  { timeout: "2 minutes" }
)("hosted Billing Accounts, Creem webhooks, and lifecycle", (test) => {
  test.effect(
    "creates a 14-day trialing Billing Account lazily on first Organization creation (allowing 2 trial Organizations), enforces webhook HMAC + atomic replay deduplication, and walks past_due (7d) -> read_only (30d, day 1/23/29 emails, write blocking + exports open) -> permanent DB & S3 deletion",
    () =>
      Effect.gen(function* testFullLifecycle() {
        const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
        yield* TestClock.setTime(startMs);

        const ownerEmail = uniqueEmail();
        const signedUp = yield* signUp(ownerEmail);
        assert.strictEqual(signedUp.status, 200);

        const link = yield* verificationLinkFor(ownerEmail);

        if (link === undefined) {
          return yield* Effect.die(new Error("Missing verification email"));
        }

        yield* send("GET", link.slice(APP_URL.length));

        const signInResponse = yield* signIn(ownerEmail, PASSWORD, uniqueIp());

        assert.strictEqual(signInResponse.status, 200);

        const admin = yield* adminClient;
        const allBeforeOrg = yield* admin.instance.listBillingAccounts();

        const createdAtSignup = allBeforeOrg.find(
          (account) => account.ownerEmail?.toLowerCase() === ownerEmail
        );

        assert.isUndefined(createdAtSignup);

        const owner = yield* clientWithCookie(sessionCookie(signInResponse));

        const setup = yield* setUpSendingOrganization(
          owner,
          "Hosted Alpha",
          "hosted-alpha.example"
        );

        const { campaign, contact, list, org, params } = setup;

        const uploadedImage = yield* owner.images.upload({
          params,
          payload: Stream.make(PNG_BYTES),
          query: { filename: "logo.png" },
        });

        const storage = yield* InMemoryStorage;
        const storedKey = imageStorageKey(org.id, uploadedImage.id);
        assert.isTrue((yield* storage.keys).includes(storedKey));

        yield* owner.lists.updateSignupForm({
          params: { listId: list.id, organizationId: org.id },
          payload: {
            buttonLabel: "Subscribe",
            description: "Join us",
            enabled: true,
            heading: "Newsletter",
            slug: "hosted-alpha-news",
            successMessage: "Subscribed!",
          },
        });

        const billingInitial = yield* owner.billing.get({ params });
        assert.isTrue(billingInitial.hosted);
        assert.isTrue(billingInitial.billingConfigured);

        const { billingAccount } = billingInitial;

        if (billingAccount === null) {
          return yield* Effect.die(
            new Error("Expected first Organization to create a Billing Account")
          );
        }

        const billingAccountId = billingAccount.id;

        assert.strictEqual(billingAccount.status, "trialing");
        assert.strictEqual(billingAccount.plan, "pro");
        assert.strictEqual(billingAccount.isBillingAccountOwner, true);
        assert.strictEqual(billingAccount.organizationCount, 1);
        assert.strictEqual(billingAccount.organizationLimit, 2);
        assert.strictEqual(billingAccount.monthlySendLimit, 10_000);
        assert.isNotNull(billingAccount.trialEndsAt);

        const secondTrialOrg = yield* owner.organizations.create({
          payload: { name: "Hosted Trial Second" },
        });

        const thirdOrgError = yield* owner.organizations
          .create({ payload: { name: "Blocked Third Org" } })
          .pipe(Effect.flip);

        assert.strictEqual(thirdOrgError._tag, "OrganizationLimitReached");

        const proCheckoutWithTwoOrgsBlocked = yield* owner.billing
          .createCheckout({
            params,
            payload: {
              billingInterval: "monthly",
              plan: "pro",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          proCheckoutWithTwoOrgsBlocked._tag,
          "BillingPlanChangeNotAllowed"
        );

        yield* owner.organizations.delete({
          params: { organizationId: secondTrialOrg.id },
        });

        const appFetch = yield* AppFetch;
        const checkoutTestUser = yield* signedInAccount;
        const checkoutTestCookie = checkoutTestUser.cookie;

        const checkoutTestClient = yield* clientWithCookie(checkoutTestCookie);

        const checkoutTestOrg = yield* checkoutTestClient.organizations.create({
          payload: { name: "Checkout Add-On Schema Org" },
        });

        const checkoutExtraVolumeRes = yield* Effect.promise(() =>
          appFetch(
            `${APP_URL}/api/organizations/${checkoutTestOrg.id}/billing/checkout`,
            {
              body: JSON.stringify({
                billingInterval: "monthly",
                extraVolumeBlocks: 1,
                plan: "scale",
              }),
              headers: {
                "content-type": "application/json",
                cookie: checkoutTestCookie,
                origin: APP_URL,
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(checkoutExtraVolumeRes.status, 400);

        const checkoutExtraOrgsRes = yield* Effect.promise(() =>
          appFetch(
            `${APP_URL}/api/organizations/${checkoutTestOrg.id}/billing/checkout`,
            {
              body: JSON.stringify({
                billingInterval: "monthly",
                extraOrganizations: 1,
                plan: "agency",
              }),
              headers: {
                "content-type": "application/json",
                cookie: checkoutTestCookie,
                origin: APP_URL,
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(checkoutExtraOrgsRes.status, 400);

        yield* checkoutTestClient.organizations.delete({
          params: { organizationId: checkoutTestOrg.id },
        });

        const telemetryOutbox = yield* TelemetryOutbox;
        yield* telemetryOutbox.clear;

        const checkout = yield* owner.billing.createCheckout({
          params,
          payload: { billingInterval: "monthly", plan: "pro" },
        });

        assert.strictEqual(
          checkout.checkoutUrl,
          "https://checkout.creem.io/ch_hosted_test"
        );
        assert.strictEqual(
          lastCheckoutSuccessUrl,
          `${APP_URL}/billing?checkout=success`
        );

        const portalBeforeCheckout = yield* owner.billing
          .createPortal({ params })
          .pipe(Effect.flip);

        assert.strictEqual(
          portalBeforeCheckout._tag,
          "BillingPlanChangeNotAllowed"
        );

        const badSigRes = yield* postCreemWebhook(
          {
            eventType: "checkout.completed",
            id: "evt_bad_sig",
            object: {},
          },
          { signature: "0".repeat(64) }
        );

        assert.strictEqual(badSigRes.status, 401);
        assert.strictEqual(badSigRes.headers.get("cache-control"), "no-store");

        const activateEvent = {
          eventType: "checkout.completed",
          id: "evt_activate_1",
          object: {
            customer: { id: "cust_hosted_1" },
            metadata: {
              billingAccountId,
              extraOrganizations: 1000,
              extraVolumeBlocks: 100,
            },
            product: { id: "prod_pro_mo" },
            subscription: { id: "sub_hosted_1" },
          },
        };

        const activatedRes = yield* postCreemWebhook(activateEvent, {
          useClock: true,
        });

        assert.strictEqual(activatedRes.status, 200);
        assert.deepStrictEqual(
          yield* Effect.promise(() => activatedRes.json()),
          { status: "processed" }
        );

        assertBillingCheckoutAndConversionTelemetry(
          yield* telemetryOutbox.events,
          {
            billingAccountId,
            organizationId: org.id,
          }
        );

        const duplicateRes = yield* postCreemWebhook(activateEvent, {
          useClock: true,
        });

        assert.strictEqual(duplicateRes.status, 200);
        assert.deepStrictEqual(
          yield* Effect.promise(() => duplicateRes.json()),
          { status: "duplicate" }
        );

        const afterActivate = yield* owner.billing.get({ params });
        assert.strictEqual(afterActivate.billingAccount?.status, "active");
        assert.strictEqual(afterActivate.billingAccount?.extraOrganizations, 0);
        assert.strictEqual(afterActivate.billingAccount?.extraVolumeBlocks, 0);
        assert.isTrue(afterActivate.billingAccount?.hasProviderCustomer);
        assert.isTrue(afterActivate.billingAccount?.hasProviderSubscription);

        const portal = yield* owner.billing.createPortal({ params });
        assert.strictEqual(
          portal.portalUrl,
          "https://creem.io/portal/cust_hosted_test"
        );

        const betaEnabled = yield* admin.instance.setBillingAccountBeta({
          params: { billingAccountId },
          payload: { betaMonthlyLimit: 250_000, enabled: true },
        });

        assert.strictEqual(betaEnabled.status, "beta");
        assert.strictEqual(betaEnabled.betaMonthlyLimit, 250_000);
        assert.strictEqual(betaEnabled.monthlySendLimit, 250_000);

        const betaDisabled = yield* admin.instance.setBillingAccountBeta({
          params: { billingAccountId },
          payload: { betaMonthlyLimit: null, enabled: false },
        });

        assert.strictEqual(betaDisabled.status, "active");
        assert.isNull(betaDisabled.betaMonthlyLimit);

        const ownerOrgs = yield* owner.organizations.list();
        assert.isTrue(
          ownerOrgs.find((entry) => entry.id === org.id)?.ownBillingAccount
        );

        const outbox = yield* SystemMailerOutbox;

        yield* owner.billing.requestHighVolumeVerification({ params });

        yield* admin.instance.setBillingAccountHighVolumeVerification({
          params: { billingAccountId },
          payload: { verified: false },
        });

        const declinedEmails = (yield* outbox.sent).filter(
          (email) =>
            email.to.toLowerCase() === ownerEmail &&
            email.subject ===
              billingHighVolumeVerificationEmailSubject("declined")
        );

        assert.strictEqual(declinedEmails.length, 1);

        const highVolOn =
          yield* admin.instance.setBillingAccountHighVolumeVerification({
            params: { billingAccountId },
            payload: { verified: true },
          });

        assert.isNotNull(highVolOn.highVolumeVerifiedAt);

        const approvedEmails = (yield* outbox.sent).filter(
          (email) =>
            email.to.toLowerCase() === ownerEmail &&
            email.subject ===
              billingHighVolumeVerificationEmailSubject("approved")
        );

        assert.strictEqual(approvedEmails.length, 1);
        assert.include(approvedEmails[0]?.text ?? "", `${APP_URL}/billing`);

        yield* admin.instance.setBillingAccountHighVolumeVerification({
          params: { billingAccountId },
          payload: { verified: true },
        });

        const approvedEmailsAfterNoOp = (yield* outbox.sent).filter(
          (email) =>
            email.to.toLowerCase() === ownerEmail &&
            email.subject ===
              billingHighVolumeVerificationEmailSubject("approved")
        );

        assert.strictEqual(approvedEmailsAfterNoOp.length, 1);

        yield* admin.instance.setBillingAccountHighVolumeVerification({
          params: { billingAccountId },
          payload: { verified: false },
        });

        const revokedEmails = (yield* outbox.sent).filter(
          (email) =>
            email.to.toLowerCase() === ownerEmail &&
            email.subject ===
              billingHighVolumeVerificationEmailSubject("revoked")
        );

        assert.strictEqual(revokedEmails.length, 1);

        const nonAdminErr = yield* owner.instance
          .listBillingAccounts()
          .pipe(Effect.flip);

        assert.strictEqual(nonAdminErr._tag, "InstanceAdminRequired");

        const pastDueRes = yield* postCreemWebhook(
          {
            eventType: "subscription.payment_failed",
            id: "evt_past_due_1",
            object: {
              customer: "cust_hosted_1",
              id: "sub_hosted_1",
            },
          },
          { useClock: true }
        );

        assert.strictEqual(pastDueRes.status, 200);

        const duringGrace = yield* owner.billing.get({ params });
        assert.strictEqual(duringGrace.billingAccount?.status, "past_due");
        assert.isNotNull(duringGrace.billingAccount?.graceEndsAt);

        const paymentFailedEmails = (yield* outbox.sent).filter(
          (mail) =>
            mail.to === ownerEmail &&
            mail.subject === BILLING_PAYMENT_FAILED_EMAIL_SUBJECT
        );

        assert.strictEqual(paymentFailedEmails.length, 1);

        const sentCampaign = yield* owner.campaigns.send({
          params: { campaignId: campaign.id, organizationId: org.id },
        });

        assert.strictEqual(sentCampaign.status, "sending");

        const worker = yield* QueueWorker;
        yield* TestClock.withLive(worker.deliverAll);

        const smtpOutbox = yield* SmtpOutbox;
        assert.isAbove((yield* smtpOutbox.sent).length, 0);

        yield* telemetryOutbox.clear;

        yield* TestClock.adjust(Duration.days(7));

        const day1Run = yield* maintainBillingLifecycle;
        assert.strictEqual(day1Run.expiredTransitioned, 1);
        assert.strictEqual(day1Run.remindersSent, 1);
        assert.strictEqual(day1Run.purgedOrganizations, 0);

        const pastDueExpiredTelemetry = (yield* telemetryOutbox.events).filter(
          (entry) => entry.event === "billing_trial_expired"
        );

        assert.strictEqual(pastDueExpiredTelemetry.length, 0);

        const inReadOnly = yield* owner.billing.get({ params });
        assert.strictEqual(inReadOnly.billingAccount?.status, "read_only");
        assert.isNotNull(inReadOnly.billingAccount?.readOnlySince);
        assert.isNotNull(inReadOnly.billingAccount?.deleteAfter);

        const day1Emails = (yield* outbox.sent).filter(
          (mail) =>
            mail.to === ownerEmail &&
            mail.subject === billingReadOnlyReminderEmailSubject(1)
        );

        assert.strictEqual(day1Emails.length, 1);

        const repeatDay1 = yield* maintainBillingLifecycle;
        assert.strictEqual(repeatDay1.remindersSent, 0);

        const blockedContact = yield* owner.contacts
          .create({
            params,
            payload: { email: ContactEmail.make(uniqueEmail()) },
          })
          .pipe(Effect.flip);

        assert.strictEqual(blockedContact._tag, "BillingAccountReadOnly");

        const blockedList = yield* owner.lists
          .create({ params, payload: { name: "Blocked List" } })
          .pipe(Effect.flip);

        assert.strictEqual(blockedList._tag, "BillingAccountReadOnly");

        const blockedImport = yield* owner.contactImports
          .upload({
            params,
            payload: Stream.make(
              new TextEncoder().encode(`email\n${uniqueEmail()}\n`)
            ),
            query: { filename: "blocked.csv" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(blockedImport._tag, "BillingAccountReadOnly");

        const blockedTransactional = yield* owner.transactional
          .send({
            headers: {},
            params,
            payload: {
              html: "<p>Nope</p>",
              subject: "Blocked",
              to: ContactEmail.make(uniqueEmail()),
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(blockedTransactional._tag, "BillingAccountReadOnly");

        const blockedCampaignCreate = yield* owner.campaigns
          .create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${setup.domain}`, name: "Alpha" },
              html: "<p>Nope</p>",
              listIds: [list.id],
              providerConnectionId: setup.connection.id,
              subject: "Blocked",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          blockedCampaignCreate._tag,
          "BillingAccountReadOnly"
        );

        const blockedCampaignDelete = yield* owner.campaigns
          .delete({
            params: {
              ...params,
              campaignId: CampaignIdSchema.make(
                "cmp_01h455vb4pex5vsknk084sn02q"
              ),
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          blockedCampaignDelete._tag,
          "BillingAccountReadOnly"
        );

        const blockedNewOrg = yield* owner.organizations
          .create({ payload: { name: "Blocked New Org" } })
          .pipe(Effect.flip);

        assert.strictEqual(blockedNewOrg._tag, "BillingAccountReadOnly");

        const fetchApp = yield* AppFetch;

        const signupPageRes = yield* Effect.promise(() =>
          fetchApp("https://pages.mailquilt.test/subscribe/hosted-alpha-news")
        );

        assert.strictEqual(signupPageRes.status, 404);

        const smtpCountBefore = (yield* smtpOutbox.sent).length;

        yield* TestClock.withLive(
          worker.deliver(
            new SendCampaignBatch({
              batch: 0,
              campaignId: campaign.id,
              organizationId: org.id,
            })
          )
        );

        assert.strictEqual((yield* smtpOutbox.sent).length, smtpCountBefore);

        const report = yield* owner.campaigns.report({
          params: { campaignId: campaign.id, organizationId: org.id },
        });

        assert.strictEqual(report.sent, 1);

        const csvExport = yield* owner.contacts.export({
          params,
          query: {},
        });

        assert.include(
          csvExport.headers["content-disposition"],
          "contacts.csv"
        );

        const gdprExport = yield* owner.contacts.exportContact({
          params: { contactId: contact.id, organizationId: org.id },
        });

        assert.strictEqual(gdprExport.body.contact.id, contact.id);

        const reactivationCheckout = yield* owner.billing.createCheckout({
          params,
          payload: { billingInterval: "monthly", plan: "pro" },
        });

        assert.isNotEmpty(reactivationCheckout.checkoutUrl);

        yield* TestClock.adjust(Duration.days(23));
        const day23Run = yield* maintainBillingLifecycle;
        assert.strictEqual(day23Run.remindersSent, 1);
        assert.strictEqual(day23Run.purgedOrganizations, 0);

        const day23Emails = (yield* outbox.sent).filter(
          (mail) =>
            mail.to === ownerEmail &&
            mail.subject === billingReadOnlyReminderEmailSubject(23)
        );

        assert.strictEqual(day23Emails.length, 1);

        yield* TestClock.adjust(Duration.days(6));
        const day29Run = yield* maintainBillingLifecycle;
        assert.strictEqual(day29Run.remindersSent, 1);
        assert.strictEqual(day29Run.purgedOrganizations, 0);

        const day29Emails = (yield* outbox.sent).filter(
          (mail) =>
            mail.to === ownerEmail &&
            mail.subject === billingReadOnlyReminderEmailSubject(29)
        );

        assert.strictEqual(day29Emails.length, 1);

        yield* TestClock.adjust(Duration.days(2));
        const deleteRun = yield* maintainBillingLifecycle;
        assert.strictEqual(deleteRun.purgedOrganizations, 1);

        const orgAfterPurge = yield* owner.organizations
          .get({ params })
          .pipe(Effect.flip);

        assert.strictEqual(orgAfterPurge._tag, "OrganizationNotFound");
        assert.isFalse((yield* storage.keys).includes(storedKey));
      }).pipe(Effect.provide(TestClock.layer()))
  );

  test.effect(
    "expires a cardless 14-day trial into read_only after 14 days and restores full access when reactivated via webhook",
    () =>
      Effect.gen(function* testTrialExpiryAndReactivation() {
        const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
        yield* TestClock.setTime(startMs);

        const account = yield* signedInAccount;
        const owner = yield* clientWithCookie(account.cookie);

        const org = yield* owner.organizations.create({
          payload: { name: "Trial Expiry Org" },
        });

        const params = { organizationId: org.id };

        const beforeExpiry = yield* owner.billing.get({ params });
        assert.strictEqual(beforeExpiry.billingAccount?.status, "trialing");

        yield* TestClock.adjust(Duration.days(TRIAL_DURATION_DAYS - 1));
        yield* maintainBillingLifecycle;

        const stillTrial = yield* owner.billing.get({ params });
        assert.strictEqual(stillTrial.billingAccount?.status, "trialing");

        const telemetryOutbox = yield* TelemetryOutbox;
        yield* telemetryOutbox.clear;

        yield* TestClock.adjust(Duration.days(2));
        yield* maintainBillingLifecycle;

        const expired = yield* owner.billing.get({ params });
        assert.strictEqual(expired.billingAccount?.status, "read_only");

        const trialExpiredEvents = (yield* telemetryOutbox.events).filter(
          (entry) => entry.event === "billing_trial_expired"
        );

        assert.strictEqual(trialExpiredEvents.length, 1);
        assert.strictEqual(
          trialExpiredEvents[0]?.billingAccountId,
          expired.billingAccount?.id
        );
        assert.strictEqual(
          trialExpiredEvents[0]?.dedupKey,
          expired.billingAccount?.id
        );
        assert.isDefined(trialExpiredEvents[0]?.userId);
        assert.deepStrictEqual(trialExpiredEvents[0]?.properties, {});

        const blocked = yield* owner.lists
          .create({ params, payload: { name: "Blocked After Trial" } })
          .pipe(Effect.flip);

        assert.strictEqual(blocked._tag, "BillingAccountReadOnly");

        const reactivateRes = yield* postCreemWebhook(
          {
            eventType: "subscription.active",
            id: "evt_reactivate_trial_1",
            object: {
              customer: { id: "cust_trial_reactivated" },
              id: "sub_trial_reactivated",
              metadata: {
                billingAccountId: expired.billingAccount?.id,
                extraOrganizations: 1000,
                extraVolumeBlocks: 100,
              },
              product: { id: "prod_scale_mo" },
            },
          },
          { useClock: true }
        );

        assert.strictEqual(reactivateRes.status, 200);

        const reactivated = yield* owner.billing.get({ params });
        assert.strictEqual(reactivated.billingAccount?.status, "active");
        assert.strictEqual(reactivated.billingAccount?.plan, "scale");
        assert.strictEqual(reactivated.billingAccount?.extraOrganizations, 0);
        assert.strictEqual(reactivated.billingAccount?.extraVolumeBlocks, 0);
        assert.isNull(reactivated.billingAccount?.readOnlySince);
        assert.isNull(reactivated.billingAccount?.deleteAfter);

        const createdList = yield* owner.lists.create({
          params,
          payload: { name: "Allowed After Reactivation" },
        });

        assert.strictEqual(createdList.name, "Allowed After Reactivation");
      }).pipe(Effect.provide(TestClock.layer()))
  );

  test.effect(
    "enforces Agency 5-Org bundle + extra Org limits while keeping sibling Organizations strictly isolated (ADR 0007)",
    () =>
      Effect.gen(function* testAgencyMultiOrgAndIsolation() {
        const owner = yield* signedInClient;

        const org1 = yield* owner.organizations.create({
          payload: { name: "Agency Client 1" },
        });

        const params1 = { organizationId: org1.id };
        const initialBilling = yield* owner.billing.get({ params: params1 });
        const billingAccountId = initialBilling.billingAccount?.id;
        assert.isDefined(billingAccountId);

        const agencyRes = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_agency_activate",
          object: {
            customer: { id: "cust_agency_1" },
            metadata: { billingAccountId },
            product: { id: "prod_agency_mo" },
            subscription: { id: "sub_agency_1" },
          },
        });

        assert.strictEqual(agencyRes.status, 200);

        const createdOrgs: OrganizationId[] = [org1.id];

        for (let index = 2; index <= 5; index += 1) {
          const next = yield* owner.organizations.create({
            payload: { name: `Agency Client ${index}` },
          });

          createdOrgs.push(next.id);
        }

        assert.strictEqual(createdOrgs.length, 5);

        const sixthErr = yield* owner.organizations
          .create({ payload: { name: "Agency Client 6" } })
          .pipe(Effect.flip);

        assert.strictEqual(sixthErr._tag, "OrganizationLimitReached");

        if (sixthErr._tag === "OrganizationLimitReached") {
          assert.strictEqual(sixthErr.limit, 5);
          assert.strictEqual(sixthErr.plan, "agency");
        }

        const downgradeErr = yield* owner.billing
          .updatePlan({
            params: params1,
            payload: {
              billingInterval: "monthly",
              extraOrganizations: 0,
              extraVolumeBlocks: 0,
              plan: "pro",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(downgradeErr._tag, "BillingPlanChangeNotAllowed");

        const expanded = yield* owner.billing.updatePlan({
          params: params1,
          payload: {
            billingInterval: "monthly",
            extraOrganizations: 2,
            extraVolumeBlocks: 0,
            plan: "agency",
          },
        });

        assert.strictEqual(expanded.billingAccount?.organizationLimit, 7);
        assert.strictEqual(expanded.billingAccount?.extraOrganizations, 2);

        const org6 = yield* owner.organizations.create({
          payload: { name: "Agency Client 6" },
        });

        const org7 = yield* owner.organizations.create({
          payload: { name: "Agency Client 7" },
        });

        assert.isDefined(org6.id);
        assert.isDefined(org7.id);

        const eighthErr = yield* owner.organizations
          .create({ payload: { name: "Agency Client 8" } })
          .pipe(Effect.flip);

        assert.strictEqual(eighthErr._tag, "OrganizationLimitReached");

        const [, org2Id] = createdOrgs;

        if (org2Id === undefined) {
          return yield* Effect.die(new Error("Expected sibling org 2"));
        }

        const org1List = yield* owner.lists.create({
          params: params1,
          payload: { name: "Client 1 Secret List" },
        });

        const org1Contact = yield* owner.contacts.create({
          params: params1,
          payload: {
            email: ContactEmail.make("client1-secret@example.com"),
            listIds: [org1List.id],
          },
        });

        const org2Contacts = yield* owner.contacts.list({
          params: { organizationId: org2Id },
          query: {},
        });

        assert.strictEqual(org2Contacts.contacts.length, 0);

        const org2GetOrg1Contact = yield* owner.contacts
          .get({
            params: { contactId: org1Contact.id, organizationId: org2Id },
          })
          .pipe(Effect.flip);

        assert.strictEqual(org2GetOrg1Contact._tag, "ContactNotFound");

        const org1OnlyMember = yield* inviteAndJoin(owner, org1.id, "member");

        const memberOrgs = yield* org1OnlyMember.client.organizations.list();
        assert.isFalse(
          memberOrgs.find((entry) => entry.id === org1.id)?.ownBillingAccount
        );

        const memberCanReadOrg1Billing =
          yield* org1OnlyMember.client.billing.get({ params: params1 });

        assertNonOwnerBillingIsolated(
          memberCanReadOrg1Billing,
          billingAccountId
        );

        const org1ClientOwner = yield* inviteAndJoin(owner, org1.id, "owner");

        const clientOwnerBilling = yield* org1ClientOwner.client.billing.get({
          params: params1,
        });

        assertNonOwnerBillingIsolated(clientOwnerBilling, billingAccountId);
        yield* assertClientOwnerMutationsRefused(
          org1ClientOwner.client,
          params1
        );

        const mailerOutbox = yield* SystemMailerOutbox;
        const sentBeforeCancel = (yield* mailerOutbox.sent).length;

        const memberCannotManageOrg1Checkout =
          yield* org1OnlyMember.client.billing
            .createCheckout({
              params: params1,
              payload: { billingInterval: "monthly", plan: "agency" },
            })
            .pipe(Effect.flip);

        assert.strictEqual(
          memberCannotManageOrg1Checkout._tag,
          "InsufficientRole"
        );

        const memberBlockedFromOrg2 = yield* org1OnlyMember.client.contacts
          .list({ params: { organizationId: org2Id }, query: {} })
          .pipe(Effect.flip);

        assert.strictEqual(memberBlockedFromOrg2._tag, "OrganizationNotFound");

        const memberBlockedFromOrg2Billing =
          yield* org1OnlyMember.client.billing
            .get({ params: { organizationId: org2Id } })
            .pipe(Effect.flip);

        assert.strictEqual(
          memberBlockedFromOrg2Billing._tag,
          "OrganizationNotFound"
        );

        const cancelRes = yield* postCreemWebhook({
          eventType: "subscription.canceled",
          id: "evt_agency_cancel",
          object: {
            customer: "cust_agency_1",
            id: "sub_agency_1",
          },
        });

        assert.strictEqual(cancelRes.status, 200);

        const cancelEmails = (yield* mailerOutbox.sent)
          .slice(sentBeforeCancel)
          .filter((email) => email.subject.includes("read-only"));

        assert.strictEqual(cancelEmails.length, 1);
        assert.notInclude(
          cancelEmails.map((email) => email.to),
          org1ClientOwner.email
        );

        const org1WriteBlocked = yield* owner.lists
          .create({ params: params1, payload: { name: "Blocked 1" } })
          .pipe(Effect.flip);

        const org2WriteBlocked = yield* owner.lists
          .create({
            params: { organizationId: org2Id },
            payload: { name: "Blocked 2" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(org1WriteBlocked._tag, "BillingAccountReadOnly");
        assert.strictEqual(org2WriteBlocked._tag, "BillingAccountReadOnly");

        const org1Export = yield* owner.contacts.exportContact({
          params: { contactId: org1Contact.id, organizationId: org1.id },
        });

        assert.strictEqual(org1Export.body.contact.id, org1Contact.id);

        const billingAfterCancel = yield* owner.billing.get({
          params: params1,
        });

        const since = billingAfterCancel.billingAccount?.readOnlySince;
        const deleteAfter = billingAfterCancel.billingAccount?.deleteAfter;

        assert.isNotNull(since);
        assert.isNotNull(deleteAfter);

        if (
          since !== null &&
          since !== undefined &&
          deleteAfter !== null &&
          deleteAfter !== undefined
        ) {
          const diffDays =
            (DateTime.toEpochMillis(deleteAfter) -
              DateTime.toEpochMillis(since)) /
            86_400_000;

          assert.strictEqual(diffDays, READ_ONLY_RETENTION_DAYS);
        }
      })
  );

  test.effect(
    "ignores untrusted add-on counts in Creem webhook metadata across checkout, updates, and reactivation",
    () =>
      Effect.gen(function* testUntrustedWebhookAddOnMetadata() {
        const owner = yield* signedInClient;

        const org = yield* owner.organizations.create({
          payload: { name: "Webhook Addon Guard Org" },
        });

        const params = { organizationId: org.id };
        const initial = yield* owner.billing.get({ params });
        const billingAccountId = initial.billingAccount?.id;

        if (billingAccountId === undefined) {
          return yield* Effect.die(new Error("Expected Billing Account ID"));
        }

        const forgedCheckoutRes = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_forged_checkout_addons",
          object: {
            customer: { id: "cust_guard_1" },
            metadata: {
              billingAccountId,
              extraOrganizations: 1000,
              extraVolumeBlocks: 100,
            },
            product: { id: "prod_agency_mo" },
            subscription: { id: "sub_guard_1" },
          },
        });

        assert.strictEqual(forgedCheckoutRes.status, 200);

        const afterCheckout = yield* owner.billing.get({ params });
        assert.strictEqual(afterCheckout.billingAccount?.extraOrganizations, 0);
        assert.strictEqual(afterCheckout.billingAccount?.extraVolumeBlocks, 0);
        assert.strictEqual(afterCheckout.billingAccount?.organizationLimit, 5);
        assert.strictEqual(
          afterCheckout.billingAccount?.monthlySendLimit,
          10_000_000
        );

        const upgraded = yield* owner.billing.updatePlan({
          params,
          payload: {
            billingInterval: "monthly",
            extraOrganizations: 2,
            extraVolumeBlocks: 0,
            plan: "agency",
          },
        });

        assert.strictEqual(upgraded.billingAccount?.extraOrganizations, 2);

        const forgedUpdateRes = yield* postCreemWebhook({
          eventType: "subscription.update",
          id: "evt_forged_update_addons",
          object: {
            customer: "cust_guard_1",
            id: "sub_guard_1",
            metadata: {
              billingAccountId,
              extraOrganizations: 1000,
              extraVolumeBlocks: 100,
            },
            product: { id: "prod_agency_mo" },
          },
        });

        assert.strictEqual(forgedUpdateRes.status, 200);

        const afterUpdate = yield* owner.billing.get({ params });
        assert.strictEqual(afterUpdate.billingAccount?.extraOrganizations, 2);
        assert.strictEqual(afterUpdate.billingAccount?.extraVolumeBlocks, 0);

        const cancelRes = yield* postCreemWebhook({
          eventType: "subscription.canceled",
          id: "evt_guard_cancel",
          object: { customer: "cust_guard_1", id: "sub_guard_1" },
        });

        assert.strictEqual(cancelRes.status, 200);

        const reactivateCheckout = yield* owner.billing.createCheckout({
          params,
          payload: {
            billingInterval: "monthly",
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            plan: "agency",
          },
        });

        assert.isNotEmpty(reactivateCheckout.checkoutUrl);

        const reactivateRes = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_guard_reactivate",
          object: {
            customer: { id: "cust_guard_1" },
            metadata: {
              billingAccountId,
              extraOrganizations: 1000,
              extraVolumeBlocks: 100,
            },
            product: { id: "prod_agency_mo" },
            subscription: { id: "sub_guard_2" },
          },
        });

        assert.strictEqual(reactivateRes.status, 200);

        const afterReactivate = yield* owner.billing.get({ params });
        assert.strictEqual(afterReactivate.billingAccount?.status, "active");
        assert.strictEqual(
          afterReactivate.billingAccount?.extraOrganizations,
          0
        );
        assert.strictEqual(
          afterReactivate.billingAccount?.extraVolumeBlocks,
          0
        );
      })
  );

  test.effect(
    "routes hosted Scale Plan Campaigns to the scale dispatch lane and Pro/Agency/trialing/beta/read_only to standard",
    () =>
      Effect.gen(function* testHostedDispatchLanes() {
        const owner = yield* signedInClient;
        const admin = yield* adminClient;
        const laneResolver = yield* CampaignDispatchLaneResolver;
        const inbox = yield* QueueInbox;

        const setup = yield* setUpSendingOrganization(
          owner,
          "Lane Routing Org",
          "lane-routing.example"
        );

        const { campaign, domain, list, org, params } = setup;

        const billing = yield* owner.billing.get({ params });
        const billingAccountId = billing.billingAccount?.id;
        assert.isDefined(billingAccountId);

        assert.strictEqual(yield* laneResolver.laneFor(org.id), "standard");

        const scaleRes = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_lane_scale_active",
          object: {
            customer: { id: "cust_lane_1" },
            metadata: { billingAccountId },
            product: { id: "prod_scale_mo" },
            subscription: { id: "sub_lane_1" },
          },
        });

        assert.strictEqual(scaleRes.status, 200);
        assert.strictEqual(yield* laneResolver.laneFor(org.id), "scale");

        yield* owner.campaigns.send({
          params: { campaignId: campaign.id, organizationId: org.id },
        });

        const scaleBatches = (yield* inbox.takeAll).filter(
          (entry): entry is SendCampaignBatch =>
            entry._tag === "SendCampaignBatch" &&
            entry.campaignId === campaign.id
        );

        assert.isAbove(scaleBatches.length, 0);
        assert.isTrue(scaleBatches.every((entry) => entry.lane === "scale"));

        const pastDueRes = yield* postCreemWebhook({
          eventType: "subscription.payment_failed",
          id: "evt_lane_scale_past_due",
          object: { customer: "cust_lane_1", id: "sub_lane_1" },
        });

        assert.strictEqual(pastDueRes.status, 200);
        assert.strictEqual(yield* laneResolver.laneFor(org.id), "scale");

        if (billingAccountId !== undefined) {
          yield* admin.instance.setBillingAccountBeta({
            params: { billingAccountId },
            payload: { betaMonthlyLimit: null, enabled: true },
          });

          assert.strictEqual(yield* laneResolver.laneFor(org.id), "standard");

          yield* admin.instance.setBillingAccountBeta({
            params: { billingAccountId },
            payload: { betaMonthlyLimit: null, enabled: false },
          });
        }

        const proRes = yield* postCreemWebhook({
          eventType: "subscription.update",
          id: "evt_lane_pro_active",
          object: {
            customer: "cust_lane_1",
            id: "sub_lane_1",
            product: { id: "prod_pro_mo" },
          },
        });

        assert.strictEqual(proRes.status, 200);
        assert.strictEqual(yield* laneResolver.laneFor(org.id), "standard");

        const proCampaign = yield* owner.campaigns.create({
          params,
          payload: {
            excludedListIds: [],
            from: { email: `news@${domain}`, name: "Lane Routing Org" },
            html: "<p>Standard lane</p>",
            listIds: [list.id],
            providerConnectionId: setup.connection.id,
            subject: "Pro lane campaign",
          },
        });

        yield* owner.campaigns.send({
          params: { campaignId: proCampaign.id, organizationId: org.id },
        });

        const proBatches = (yield* inbox.takeAll).filter(
          (entry): entry is SendCampaignBatch =>
            entry._tag === "SendCampaignBatch" &&
            entry.campaignId === proCampaign.id
        );

        assert.isAbove(proBatches.length, 0);
        assert.isTrue(proBatches.every((entry) => entry.lane === "standard"));

        const agencyRes = yield* postCreemWebhook({
          eventType: "subscription.update",
          id: "evt_lane_agency_active",
          object: {
            customer: "cust_lane_1",
            id: "sub_lane_1",
            product: { id: "prod_agency_mo" },
          },
        });

        assert.strictEqual(agencyRes.status, 200);
        assert.strictEqual(yield* laneResolver.laneFor(org.id), "standard");

        const cancelRes = yield* postCreemWebhook({
          eventType: "subscription.canceled",
          id: "evt_lane_canceled",
          object: { customer: "cust_lane_1", id: "sub_lane_1" },
        });

        assert.strictEqual(cancelRes.status, 200);
        assert.strictEqual(yield* laneResolver.laneFor(org.id), "standard");
      })
  );

  test.effect(
    "allows owner Organization deletion while read_only to unblock Pro/Scale checkout and skips read_only reminders when zero Organizations remain",
    () =>
      Effect.gen(function* testReadOnlyDeleteAndZeroOrgReminders() {
        const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
        yield* TestClock.setTime(startMs);

        const ownerEmail = uniqueEmail();
        yield* signUp(ownerEmail);
        const link = yield* verificationLinkFor(ownerEmail);

        if (link === undefined) {
          return yield* Effect.die(new Error("Missing verification email"));
        }

        yield* send("GET", link.slice(APP_URL.length));
        const signInResponse = yield* signIn(ownerEmail, PASSWORD, uniqueIp());
        const owner = yield* clientWithCookie(sessionCookie(signInResponse));

        const org1 = yield* owner.organizations.create({
          payload: { name: "Trial Primary" },
        });

        const org2 = yield* owner.organizations.create({
          payload: { name: "Trial Sandbox" },
        });

        yield* TestClock.adjust(Duration.days(TRIAL_DURATION_DAYS + 1));
        yield* maintainBillingLifecycle;

        const proBlocked = yield* owner.billing
          .createCheckout({
            params: { organizationId: org1.id },
            payload: { billingInterval: "monthly", plan: "pro" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(proBlocked._tag, "BillingPlanChangeNotAllowed");

        yield* owner.organizations.delete({
          params: { organizationId: org2.id },
        });

        const proAllowed = yield* owner.billing.createCheckout({
          params: { organizationId: org1.id },
          payload: { billingInterval: "monthly", plan: "pro" },
        });

        assert.isNotEmpty(proAllowed.checkoutUrl);

        yield* owner.organizations.delete({
          params: { organizationId: org1.id },
        });

        const outbox = yield* SystemMailerOutbox;

        const emailsBeforeDay23 = (yield* outbox.sent).filter(
          (mail) => mail.to === ownerEmail
        ).length;

        yield* TestClock.adjust(Duration.days(23));
        yield* maintainBillingLifecycle;

        const emailsAfterDay23 = (yield* outbox.sent).filter(
          (mail) => mail.to === ownerEmail
        ).length;

        assert.strictEqual(emailsAfterDay23, emailsBeforeDay23);
      }).pipe(Effect.provide(TestClock.layer()))
  );

  test.effect(
    "guards an open 1-Org Pro checkout race by placing excess Organizations created during trial into read_only until deleted or upgraded",
    () =>
      Effect.gen(function* testOpenCheckoutSecondOrgRace() {
        const owner = yield* signedInClient;

        const org1 = yield* owner.organizations.create({
          payload: { name: "Race Org One" },
        });

        const params1 = { organizationId: org1.id };
        const initial = yield* owner.billing.get({ params: params1 });
        const billingAccountId = initial.billingAccount?.id;

        if (billingAccountId === undefined) {
          return yield* Effect.die(new Error("Expected Billing Account ID"));
        }

        const checkout = yield* owner.billing.createCheckout({
          params: params1,
          payload: { billingInterval: "monthly", plan: "pro" },
        });

        assert.isNotEmpty(checkout.checkoutUrl);

        const org2 = yield* owner.organizations.create({
          payload: { name: "Race Org Two" },
        });

        const admin = yield* adminClient;

        const betaOnTwoOrgs = yield* admin.instance.setBillingAccountBeta({
          params: { billingAccountId },
          payload: { betaMonthlyLimit: null, enabled: true },
        });

        assert.strictEqual(betaOnTwoOrgs.status, "beta");
        assert.strictEqual(betaOnTwoOrgs.organizationLimit, 2);

        const org2BetaList = yield* owner.lists.create({
          params: { organizationId: org2.id },
          payload: { name: "Beta Org Two List" },
        });

        assert.strictEqual(org2BetaList.name, "Beta Org Two List");

        yield* admin.instance.setBillingAccountBeta({
          params: { billingAccountId },
          payload: { betaMonthlyLimit: null, enabled: false },
        });

        const activateRes = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_race_pro_1",
          object: {
            customer: { id: "cust_race_1" },
            metadata: { billingAccountId },
            product: { id: "prod_pro_mo" },
            subscription: { id: "sub_race_1" },
          },
        });

        assert.strictEqual(activateRes.status, 200);

        const afterActivate = yield* owner.billing.get({ params: params1 });
        assert.strictEqual(afterActivate.billingAccount?.status, "active");
        assert.strictEqual(afterActivate.billingAccount?.organizationCount, 2);
        assert.strictEqual(afterActivate.billingAccount?.organizationLimit, 1);
        assert.strictEqual(
          afterActivate.billingAccount?.organizationReadOnly,
          false
        );

        const org2AfterActivate = yield* owner.billing.get({
          params: { organizationId: org2.id },
        });

        assert.strictEqual(
          org2AfterActivate.billingAccount?.organizationReadOnly,
          true
        );

        const org1List = yield* owner.lists.create({
          params: params1,
          payload: { name: "Primary List" },
        });

        assert.strictEqual(org1List.name, "Primary List");

        const org2Blocked = yield* owner.lists
          .create({
            params: { organizationId: org2.id },
            payload: { name: "Blocked Excess List" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(org2Blocked._tag, "BillingAccountReadOnly");

        yield* owner.organizations.delete({
          params: { organizationId: org2.id },
        });

        const afterDelete = yield* owner.billing.get({ params: params1 });
        assert.strictEqual(afterDelete.billingAccount?.organizationCount, 1);
      })
  );

  test.effect(
    "exposes organizationReadOnly without leaking sibling org counts to non-owners in excess Agency organizations",
    () =>
      Effect.gen(function* testExcessAgencyNonOwnerReadOnly() {
        const owner = yield* signedInClient;

        const org1 = yield* owner.organizations.create({
          payload: { name: "Excess Agency Org 1" },
        });

        const params1 = { organizationId: org1.id };
        const initial = yield* owner.billing.get({ params: params1 });
        const billingAccountId = initial.billingAccount?.id;

        if (billingAccountId === undefined) {
          return yield* Effect.die(new Error("Expected Billing Account ID"));
        }

        const activateRes = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_excess_agency_activate",
          object: {
            customer: { id: "cust_excess_agency_1" },
            metadata: { billingAccountId },
            product: { id: "prod_agency_mo" },
            subscription: { id: "sub_excess_agency_1" },
          },
        });

        assert.strictEqual(activateRes.status, 200);

        const upgraded = yield* owner.billing.updatePlan({
          params: params1,
          payload: {
            billingInterval: "monthly",
            extraOrganizations: 1,
            extraVolumeBlocks: 0,
            plan: "agency",
          },
        });

        assert.strictEqual(upgraded.billingAccount?.organizationLimit, 6);

        let sixthOrgId = org1.id;

        for (let index = 2; index <= 6; index += 1) {
          const created = yield* owner.organizations.create({
            payload: { name: `Excess Agency Org ${index}` },
          });

          if (index === 6) {
            sixthOrgId = created.id;
          }
        }

        const org1Member = yield* inviteAndJoin(owner, org1.id, "member");
        const org6Member = yield* inviteAndJoin(owner, sixthOrgId, "member");

        const cancelRes = yield* postCreemWebhook({
          eventType: "subscription.canceled",
          id: "evt_excess_agency_cancel",
          object: {
            customer: "cust_excess_agency_1",
            id: "sub_excess_agency_1",
          },
        });

        assert.strictEqual(cancelRes.status, 200);

        const reactivateRes = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_excess_agency_reactivate",
          object: {
            customer: { id: "cust_excess_agency_1" },
            metadata: { billingAccountId },
            product: { id: "prod_agency_mo" },
            subscription: { id: "sub_excess_agency_2" },
          },
        });

        assert.strictEqual(reactivateRes.status, 200);

        const afterReactivate = yield* owner.billing.get({ params: params1 });
        assert.strictEqual(afterReactivate.billingAccount?.status, "active");
        assert.strictEqual(
          afterReactivate.billingAccount?.extraOrganizations,
          0
        );
        assert.strictEqual(
          afterReactivate.billingAccount?.organizationLimit,
          5
        );
        assert.strictEqual(
          afterReactivate.billingAccount?.organizationCount,
          6
        );

        const org1MemberBilling = yield* org1Member.client.billing.get({
          params: params1,
        });

        assertNonOwnerBillingIsolated(
          org1MemberBilling,
          billingAccountId,
          false
        );

        const org6MemberBilling = yield* org6Member.client.billing.get({
          params: { organizationId: sixthOrgId },
        });

        assertNonOwnerBillingIsolated(
          org6MemberBilling,
          billingAccountId,
          true
        );
      })
  );

  test("declares BillingAccountReadOnly (403) on every mutating Organization endpoint except billing management, owner Organization deletion, defensive security revocations, and read-only previews", () => {
    const EXEMPT_MUTATING_ENDPOINTS = new Set([
      "DELETE /api/organizations/{organizationId}",
      "DELETE /api/organizations/{organizationId}/api-keys/{apiKeyId}",
      "DELETE /api/organizations/{organizationId}/incoming-webhooks/{webhookId}",
      "DELETE /api/organizations/{organizationId}/integrations/address-verification",
      "DELETE /api/organizations/{organizationId}/invitations/{invitationId}",
      "DELETE /api/organizations/{organizationId}/members/{memberId}",
      "DELETE /api/organizations/{organizationId}/provider-connections/{providerConnectionId}",
      "DELETE /api/organizations/{organizationId}/provider-connections/{providerConnectionId}/smtp-bounce-mailbox",
      "DELETE /api/organizations/{organizationId}/provider-connections/{providerConnectionId}/smtp-webhooks/signing-secret",
      "POST /api/organizations/{organizationId}/automations/{automationId}/simulate",
      "POST /api/organizations/{organizationId}/billing/checkout",
      "POST /api/organizations/{organizationId}/billing/extend-trial",
      "POST /api/organizations/{organizationId}/billing/high-volume-verification-request",
      "POST /api/organizations/{organizationId}/billing/portal",
      "PUT /api/organizations/{organizationId}/billing/plan",
      "POST /api/organizations/{organizationId}/campaigns/{campaignId}/preview",
      "POST /api/organizations/{organizationId}/segments/preview",
    ]);

    const MUTATING_METHODS = ["post", "put", "patch", "delete"] as const;
    const spec = mailquiltOpenApiDocument();
    const checked: string[] = [];
    const missing: string[] = [];

    for (const [path, pathItem] of Object.entries(spec.paths)) {
      const isOrgScoped =
        path === "/api/organizations" ||
        path === "/api/organizations/{organizationId}" ||
        path.startsWith("/api/organizations/{organizationId}/");

      if (!isOrgScoped) {
        continue;
      }

      for (const method of MUTATING_METHODS) {
        const operation = pathItem[method];

        if (!operation) {
          continue;
        }

        const key = `${method.toUpperCase()} ${path}`;

        if (EXEMPT_MUTATING_ENDPOINTS.has(key)) {
          continue;
        }

        checked.push(key);

        const forbidden = JSON.stringify(operation.responses["403"] ?? "");

        if (!forbidden.includes("BillingAccountReadOnly")) {
          missing.push(key);
        }
      }
    }

    assert.isAbove(checked.length, 40);
    assert.deepStrictEqual(missing, []);
  });

  test.effect(
    "permits defensive security revocations and credential removals while read_only while blocking creates and role changes",
    () =>
      Effect.gen(function* testReadOnlySecurityRevocations() {
        const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
        yield* TestClock.setTime(startMs);

        const ownerEmail = uniqueEmail();
        yield* signUp(ownerEmail);
        const link = yield* verificationLinkFor(ownerEmail);

        if (link === undefined) {
          return yield* Effect.die(new Error("Missing verification email"));
        }

        yield* send("GET", link.slice(APP_URL.length));
        const signInResponse = yield* signIn(ownerEmail, PASSWORD, uniqueIp());
        const owner = yield* clientWithCookie(sessionCookie(signInResponse));

        const org = yield* owner.organizations.create({
          payload: { name: "Read-Only Security Actions Org" },
        });

        const params = { organizationId: org.id };

        const apiKey = yield* owner.apiKeys.create({
          params,
          payload: { name: "Active Key", scopes: ["contacts:read"] },
        });

        const joined = yield* inviteAndJoin(owner, org.id, "member");

        const pendingInvite = yield* owner.invitations.create({
          params,
          payload: { email: uniqueEmail(), role: "member" },
        });

        yield* owner.integrations.connectAddressVerification({
          params,
          payload: {
            apiKey: Redacted.make("zb-test-key-read-only"),
            vendor: "zerobounce",
          },
        });

        const connection = yield* owner.providerConnections.create({
          params,
          payload: {
            from: { email: "ops@example.com", name: "Ops" },
            name: "Read-Only SMTP",
            provider: "smtp",
            smtp: {
              host: "smtp.example.com",
              port: 587,
              security: "starttls",
            },
          },
        });

        yield* owner.providerConnections.saveSmtpBounceMailbox({
          params: { ...params, providerConnectionId: connection.id },
          payload: {
            credentials: {
              password: Redacted.make("imap-secret-pass"),
              username: Redacted.make("imap-user"),
            },
            host: "imap.example.com",
            port: 993,
            security: "tls",
          },
        });

        yield* owner.providerConnections.saveSmtpWebhookSecret({
          params: { ...params, providerConnectionId: connection.id },
          payload: { signingSecret: Redacted.make("a".repeat(32)) },
        });

        const incomingWebhook = yield* owner.incomingWebhooks.create({
          params,
          payload: {
            authMode: "hmac-typeform",
            name: "Read-Only Webhook",
            secret: Redacted.make("tf_secret_read_only"),
          },
        });

        yield* TestClock.adjust(Duration.days(TRIAL_DURATION_DAYS + 1));
        yield* maintainBillingLifecycle;

        const current = yield* owner.billing.get({ params });
        assert.strictEqual(current.billingAccount?.status, "read_only");

        const blockedKeyCreate = yield* owner.apiKeys
          .create({
            params,
            payload: { name: "Blocked Key", scopes: ["contacts:read"] },
          })
          .pipe(Effect.flip);

        assert.strictEqual(blockedKeyCreate._tag, "BillingAccountReadOnly");

        const blockedInviteCreate = yield* owner.invitations
          .create({
            params,
            payload: { email: uniqueEmail(), role: "member" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(blockedInviteCreate._tag, "BillingAccountReadOnly");

        const blockedRoleUpdate = yield* owner.members
          .updateRole({
            params: { ...params, memberId: joined.member.id },
            payload: { role: "admin" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(blockedRoleUpdate._tag, "BillingAccountReadOnly");

        yield* owner.apiKeys.revoke({
          params: { ...params, apiKeyId: apiKey.apiKey.id },
        });
        yield* owner.invitations.revoke({
          params: { ...params, invitationId: pendingInvite.id },
        });
        yield* owner.members.remove({
          params: { ...params, memberId: joined.member.id },
        });
        yield* owner.incomingWebhooks.remove({
          params: { ...params, webhookId: incomingWebhook.id },
        });
        yield* owner.integrations.disconnectAddressVerification({ params });

        const withoutBounceMailbox =
          yield* owner.providerConnections.removeSmtpBounceMailbox({
            params: { ...params, providerConnectionId: connection.id },
          });

        assert.isNull(withoutBounceMailbox.bounceMailbox);

        const withoutWebhookSecret =
          yield* owner.providerConnections.removeSmtpWebhookSecret({
            params: { ...params, providerConnectionId: connection.id },
          });

        assert.isFalse(withoutWebhookSecret.webhookConfigured);

        yield* owner.providerConnections.delete({
          params: { ...params, providerConnectionId: connection.id },
        });

        assert.deepStrictEqual(
          yield* owner.incomingWebhooks.list({ params }),
          []
        );
        assert.isNull(
          yield* owner.integrations.getAddressVerification({ params })
        );
        assert.deepStrictEqual(
          yield* owner.providerConnections.list({ params }),
          []
        );
        assert.deepStrictEqual(yield* owner.invitations.list({ params }), []);
        assert.strictEqual((yield* owner.members.list({ params })).length, 1);
      }).pipe(Effect.provide(TestClock.layer()))
  );

  test.effect(
    "extends an eligible trial once by 7 days, restores unexpired read_only trials, enforces eligibility gates, and preserves billing_usage_periods when an organization is deleted",
    () =>
      Effect.gen(function* testTrialExtensionAndUsagePreservation() {
        const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
        yield* TestClock.setTime(startMs);

        const account = yield* signedInAccount;
        const owner = yield* clientWithCookie(account.cookie);
        const sql = yield* SqlClient.SqlClient;
        const telemetryOutbox = yield* TelemetryOutbox;

        const org = yield* owner.organizations.create({
          payload: { name: "Extendable Trial Org" },
        });

        const params = { organizationId: org.id };
        const before = yield* owner.billing.get({ params });
        const billingAccountId = before.billingAccount?.id;
        assert.isDefined(billingAccountId);
        assert.isNotNull(before.billingAccount?.trialEndsAt);
        assert.isNull(before.billingAccount?.trialExtendedAt);
        assert.isNull(before.billingAccount?.firstSendAt);

        const originalTrialEndsAt = DateTime.toEpochMillis(
          before.billingAccount.trialEndsAt
        );

        yield* TestClock.adjust(Duration.days(TRIAL_DURATION_DAYS + 1));
        yield* maintainBillingLifecycle;

        const expired = yield* owner.billing.get({ params });
        assert.strictEqual(expired.billingAccount?.status, "read_only");

        yield* telemetryOutbox.clear;

        const extended = yield* owner.billing.extendTrial({ params });
        assert.strictEqual(extended.billingAccount?.status, "trialing");
        assert.isNotNull(extended.billingAccount?.trialExtendedAt);
        assert.isNull(extended.billingAccount?.readOnlySince);
        assert.isNull(extended.billingAccount?.deleteAfter);

        assert.isNotNull(extended.billingAccount?.trialEndsAt);

        const extendedEndsAt = DateTime.toEpochMillis(
          extended.billingAccount.trialEndsAt
        );

        assert.isAtLeast(
          extendedEndsAt,
          originalTrialEndsAt +
            Duration.toMillis(Duration.days(TRIAL_EXTENSION_DAYS)) -
            1000
        );

        const extendEvents = (yield* telemetryOutbox.events).filter(
          (entry) => entry.event === "billing_trial_extended"
        );

        assert.strictEqual(extendEvents.length, 1);
        assert.strictEqual(extendEvents[0]?.billingAccountId, billingAccountId);
        assert.deepStrictEqual(extendEvents[0]?.properties, {});

        const secondExtendErr = yield* owner.billing
          .extendTrial({ params })
          .pipe(Effect.flip);

        assert.strictEqual(secondExtendErr._tag, "TrialExtensionNotEligible");

        const firstSendAccount = yield* signedInAccount;
        const firstSendOwner = yield* clientWithCookie(firstSendAccount.cookie);

        const sentOrg = yield* firstSendOwner.organizations.create({
          payload: { name: "Sent Trial Org" },
        });

        const sentParams = { organizationId: sentOrg.id };

        const sentBefore = yield* firstSendOwner.billing.get({
          params: sentParams,
        });

        const sentAccountId = sentBefore.billingAccount?.id;
        assert.isDefined(sentAccountId);

        yield* sql`
          update billing_accounts
          set first_send_at = now()
          where id = ${sentAccountId}
        `;

        const sentExtendErr = yield* firstSendOwner.billing
          .extendTrial({ params: sentParams })
          .pipe(Effect.flip);

        assert.strictEqual(sentExtendErr._tag, "TrialExtensionNotEligible");

        const legacyAccount = yield* signedInAccount;
        const legacyOwner = yield* clientWithCookie(legacyAccount.cookie);

        const legacyOrg = yield* legacyOwner.organizations.create({
          payload: { name: "Legacy Usage Org" },
        });

        const legacyParams = { organizationId: legacyOrg.id };

        const legacyBefore = yield* legacyOwner.billing.get({
          params: legacyParams,
        });

        const legacyBillingId = legacyBefore.billingAccount?.id;
        assert.isDefined(legacyBillingId);

        const nowDate = yield* DateTime.now;
        const periodStart = DateTime.toDateUtc(nowDate);

        const periodEnd = DateTime.toDateUtc(
          DateTime.addDuration(nowDate, Duration.days(14))
        );

        yield* sql`
          insert into billing_usage_periods (
            billing_account_id,
            organization_id,
            period_start,
            period_end,
            sent_count
          )
          values (
            ${legacyBillingId},
            ${legacyOrg.id},
            ${periodStart},
            ${periodEnd},
            5
          )
        `;

        const legacyExtendErr = yield* legacyOwner.billing
          .extendTrial({ params: legacyParams })
          .pipe(Effect.flip);

        assert.strictEqual(legacyExtendErr._tag, "TrialExtensionNotEligible");

        yield* sql`
          insert into billing_usage_periods (
            billing_account_id,
            organization_id,
            period_start,
            period_end,
            sent_count
          )
          values (
            ${billingAccountId},
            ${org.id},
            ${periodStart},
            ${periodEnd},
            42
          )
        `;

        yield* owner.organizations.delete({ params });

        const preserved = yield* sql<{ readonly sent_count: string }>`
          select sent_count::text as sent_count
          from billing_usage_periods
          where billing_account_id = ${billingAccountId}
            and organization_id = ${org.id}
        `;

        assert.strictEqual(preserved.length, 1);
        assert.strictEqual(Number(preserved[0]?.sent_count), 42);
      }).pipe(Effect.provide(TestClock.layer()))
  );

  test.effect(
    "pins lifecycle webhooks to the active providerSubscriptionId, preserves paid add-ons on same-subscription read_only recovery and delayed checkout.completed, and rejects stale webhooks",
    () =>
      Effect.gen(function* testPinningAddOnPreservationAndReplayWindow() {
        const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
        yield* TestClock.setTime(startMs);

        const ownerEmail = uniqueEmail();
        yield* signUp(ownerEmail);
        const link = yield* verificationLinkFor(ownerEmail);

        if (link === undefined) {
          return yield* Effect.die(new Error("Missing verification email"));
        }

        yield* send("GET", link.slice(APP_URL.length));
        const signInResponse = yield* signIn(ownerEmail, PASSWORD, uniqueIp());
        const owner = yield* clientWithCookie(sessionCookie(signInResponse));
        const admin = yield* adminClient;
        const sql = yield* SqlClient.SqlClient;
        const outbox = yield* SystemMailerOutbox;

        const setup = yield* setUpSendingOrganization(
          owner,
          "Pinned Agency Primary",
          "pinned-agency.example"
        );

        const { campaign, connection, domain, list, org, params } = setup;

        const { billingAccountId, seventhOrgId } =
          yield* createPinnedAgencyBilling(owner, admin, params);

        yield* owner.campaigns.send({
          params: { campaignId: campaign.id, organizationId: org.id },
        });

        const automation = yield* owner.automations.create({
          params,
          payload: {
            definition: {
              entryStepId: "send_step",
              steps: [
                {
                  fromEmail: `news@${domain}`,
                  fromName: "Pinned Agency",
                  html: "<p>Welcome</p>",
                  id: "send_step",
                  kind: "send",
                  nextStepId: null,
                  providerConnectionId: connection.id,
                  replyTo: null,
                  subject: "Welcome",
                  text: null,
                  trackClicks: false,
                  trackOpens: false,
                },
              ],
              trigger: {
                kind: "list_joined",
                listId: list.id,
                reEntry: "once",
              },
            },
            name: "Pinned Active Automation",
          },
        });

        yield* owner.automations.publish({
          params: { automationId: automation.id, organizationId: org.id },
        });

        const emailsBeforeSuperseded = (yield* outbox.sent).filter(
          (mail) => mail.to === ownerEmail
        ).length;

        for (const superseded of supersededWebhookPayloads(billingAccountId)) {
          yield* assertPostCreemStatus(superseded, "ignored");
        }

        const emailsAfterSuperseded = (yield* outbox.sent).filter(
          (mail) => mail.to === ownerEmail
        ).length;

        assert.strictEqual(emailsAfterSuperseded, emailsBeforeSuperseded);
        yield* assertAgencyActiveWithAddOns(owner, params);

        const [pinnedRow] = yield* sql<{
          readonly provider_subscription_id: string | null;
        }>`
          select provider_subscription_id
          from billing_accounts
          where id = ${billingAccountId}
        `;

        assert.strictEqual(pinnedRow?.provider_subscription_id, "sub_active_1");

        const liveCampaign = yield* owner.campaigns.get({
          params: { campaignId: campaign.id, organizationId: org.id },
        });

        assert.strictEqual(liveCampaign.status, "sending");

        const liveAutomation = yield* owner.automations.get({
          params: { automationId: automation.id, organizationId: org.id },
        });

        assert.strictEqual(liveAutomation.status, "active");

        yield* assertPostCreemStatus(
          {
            eventType: "checkout.completed",
            id: "evt_delayed_checkout_active",
            object: {
              customer: { id: "cust_pin_1" },
              metadata: {
                billingAccountId,
                extraOrganizations: 50,
                extraVolumeBlocks: 50,
              },
              product: { id: "prod_pro_mo" },
              subscription: { id: "sub_active_1" },
            },
          },
          "ignored"
        );

        yield* assertAgencyActiveWithAddOns(owner, params);

        yield* assertPostCreemStatus(
          {
            eventType: "subscription.past_due",
            id: "evt_pin_past_due",
            object: { customer: "cust_pin_1", id: "sub_active_1" },
          },
          "processed"
        );

        const pastDueBeforeIgnored = yield* owner.billing.get({ params });

        const expectedGraceEndsAt =
          pastDueBeforeIgnored.billingAccount?.graceEndsAt;

        assert.strictEqual(
          pastDueBeforeIgnored.billingAccount?.status,
          "past_due"
        );
        assert.isNotNull(expectedGraceEndsAt);

        yield* assertPostCreemStatus(
          {
            eventType: "checkout.completed",
            id: "evt_delayed_checkout_past_due",
            object: {
              customer: { id: "cust_pin_1" },
              metadata: { billingAccountId },
              product: { id: "prod_agency_mo" },
              subscription: { id: "sub_active_1" },
            },
          },
          "ignored"
        );

        yield* assertPostCreemStatus(
          {
            eventType: "subscription.paid",
            id: "evt_superseded_paid_past_due",
            object: {
              customer: { id: "cust_pin_1" },
              id: "sub_old_1",
              metadata: { billingAccountId },
              product: { id: "prod_pro_mo" },
            },
          },
          "ignored"
        );

        const stillPastDue = yield* owner.billing.get({ params });
        assert.strictEqual(stillPastDue.billingAccount?.status, "past_due");
        assert.deepStrictEqual(
          stillPastDue.billingAccount?.graceEndsAt,
          expectedGraceEndsAt
        );

        for (const stale of staleWebhookPayloads(startMs)) {
          const res = yield* postCreemWebhook(stale, { useClock: true });
          assert.strictEqual(res.status, 400);
        }

        const staleRows = yield* sql<{ readonly count: number }>`
          select count(*)::int as count
          from billing_webhook_events
          where event_id in (
            'evt_stale_8d',
            'evt_stale_31d',
            'evt_future_20m',
            'evt_missing_ts'
          )
        `;

        assert.strictEqual(staleRows[0]?.count, 0);

        yield* assertPostCreemStatus(
          {
            eventType: "subscription.canceled",
            id: "evt_pin_cancel",
            object: { customer: "cust_pin_1", id: "sub_active_1" },
          },
          "processed"
        );

        const readOnlyBilling = yield* owner.billing.get({ params });
        assert.strictEqual(readOnlyBilling.billingAccount?.status, "read_only");
        assert.isNotNull(readOnlyBilling.billingAccount?.deleteAfter);

        yield* assertPostCreemStatus(
          {
            eventType: "subscription.paid",
            id: "evt_pin_recover_paid",
            object: {
              customer: { id: "cust_pin_1" },
              id: "sub_active_1",
              product: { id: "prod_agency_mo" },
            },
          },
          "processed"
        );

        yield* assertAgencyActiveWithAddOns(owner, params);

        const seventhOrgList = yield* owner.lists.create({
          params: { organizationId: seventhOrgId },
          payload: { name: "Still Unlocked Org 7 List" },
        });

        assert.strictEqual(seventhOrgList.name, "Still Unlocked Org 7 List");
      }).pipe(Effect.provide(TestClock.layer()))
  );
});

layer(
  makeTestApp({
    billingProvider: makeFakeCreemProvider({
      ...CREEM_CONFIG,
      addOns: undefined,
    }),
    hosted: true,
  }),
  { timeout: "2 minutes" }
)("hosted Billing Accounts without Creem add-on product IDs", (test) => {
  test.effect(
    "refuses PUT /billing/plan add-on upgrades with BillingNotConfigured without mutating Postgres",
    () =>
      Effect.gen(function* testMissingAddOnProductIdsNoMutation() {
        const owner = yield* signedInClient;

        const org = yield* owner.organizations.create({
          payload: { name: "No Add-On Products Org" },
        });

        const params = { organizationId: org.id };
        const initial = yield* owner.billing.get({ params });
        const billingAccountId = initial.billingAccount?.id;
        assert.isDefined(billingAccountId);

        const activateRes = yield* postCreemWebhook({
          eventType: "checkout.completed",
          id: "evt_no_addons_activate",
          object: {
            customer: { id: "cust_no_addons_1" },
            metadata: { billingAccountId },
            product: { id: "prod_agency_mo" },
            subscription: { id: "sub_no_addons_1" },
          },
        });

        assert.strictEqual(activateRes.status, 200);

        const updateErr = yield* owner.billing
          .updatePlan({
            params,
            payload: {
              billingInterval: "monthly",
              extraOrganizations: 2,
              extraVolumeBlocks: 0,
              plan: "agency",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(updateErr._tag, "BillingNotConfigured");

        const afterFailedUpdate = yield* owner.billing.get({ params });
        assert.strictEqual(
          afterFailedUpdate.billingAccount?.extraOrganizations,
          0
        );
        assert.strictEqual(
          afterFailedUpdate.billingAccount?.organizationLimit,
          5
        );
      })
  );
});
