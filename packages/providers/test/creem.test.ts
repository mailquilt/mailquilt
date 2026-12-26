import { createHmac } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import {
  BillingProvider,
  HostLookupFailed,
  HostNotFound,
  OutboundBlocked,
  OutboundGuard,
} from "@repo/core";
import { BillingAccountIdSchema } from "@repo/domain";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
} from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import {
  CREEM_TIMEOUT,
  creemBillingProviderLayer,
  verifyCreemSignature,
} from "../src/creem.ts";
import type { CreemBillingConfig } from "../src/creem.ts";

const SECRET_API_KEY = "creem_live_secret_key_for_tests";
const TEST_API_KEY = "creem_test_secret_key_for_tests";
const WEBHOOK_SECRET = "whsec_creem_super_secret_for_tests";

const BILLING_ACCOUNT_ID = BillingAccountIdSchema.make(
  "bac_01h455vb4pex5vsknk084sn02q"
);

const DEFAULT_CONFIG: CreemBillingConfig = {
  addOns: {
    extraBurstAnnual: "prod_extra_burst_yr",
    extraBurstMonthly: "prod_extra_burst_mo",
    extraOrganizationAnnual: "prod_extra_org_yr",
    extraOrganizationMonthly: "prod_extra_org_mo",
    extraVolumeAnnual: "prod_extra_vol_yr",
    extraVolumeMonthly: "prod_extra_vol_mo",
  },
  apiKey: Redacted.make(SECRET_API_KEY),
  products: {
    agencyAnnual: "prod_agency_yr",
    agencyMonthly: "prod_agency_mo",
    proAnnual: "prod_pro_yr",
    proMonthly: "prod_pro_mo",
    scaleAnnual: "prod_scale_yr",
    scaleMonthly: "prod_scale_mo",
    starterAnnual: "prod_starter_yr",
    starterMonthly: "prod_starter_mo",
  },
  webhookSecret: Redacted.make(WEBHOOK_SECRET),
};

const signPayload = (body: string, secret = WEBHOOK_SECRET) =>
  createHmac("sha256", secret).update(body, "utf-8").digest("hex");

interface CapturedRequest {
  readonly apiKeyHeader: string | undefined;
  readonly body: string;
  readonly method: string;
  readonly url: string;
}

type PlannedResponse =
  | {
      readonly body: string;
      readonly status: number;
    }
  | "never"
  | "transport-error";

class FakeCreem extends Context.Service<
  FakeCreem,
  {
    readonly blockHost: (host: string) => Effect.Effect<void>;
    readonly checkedHosts: Effect.Effect<readonly string[]>;
    readonly lastRequestInit: Effect.Effect<
      Option.Option<globalThis.RequestInit>
    >;
    readonly nextResponse: (response: PlannedResponse) => Effect.Effect<void>;
    readonly requests: Effect.Effect<readonly CapturedRequest[]>;
  }
>()("test/FakeCreem") {}

const makeFakeCreemLayer = (config: CreemBillingConfig = DEFAULT_CONFIG) =>
  Layer.effectContext(
    Effect.gen(function* setupFakeCreem() {
      const requests = yield* Ref.make<readonly CapturedRequest[]>([]);
      const checkedHosts = yield* Ref.make<readonly string[]>([]);
      const blockedHosts = yield* Ref.make<ReadonlySet<string>>(new Set());

      const lastRequestInit = yield* Ref.make(
        Option.none<globalThis.RequestInit>()
      );

      const planned = yield* Ref.make(Option.none<PlannedResponse>());

      const http = HttpClient.make((request) =>
        Effect.gen(function* handleRequest() {
          const bodyText =
            request.body._tag === "Uint8Array"
              ? new TextDecoder("utf-8").decode(request.body.body)
              : "";

          yield* Ref.update(requests, (list) => [
            ...list,
            {
              apiKeyHeader: request.headers["x-api-key"],
              body: bodyText,
              method: request.method,
              url: request.url,
            },
          ]);

          yield* Ref.set(
            lastRequestInit,
            yield* Effect.serviceOption(FetchHttpClient.RequestInit)
          );

          const next = yield* Ref.getAndSet(planned, Option.none());

          if (Option.isNone(next)) {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                checkout_url: "https://checkout.creem.io/ch_default",
                id: "ch_default",
              })
            );
          }

          if (next.value === "never") {
            return yield* Effect.never;
          }

          if (next.value === "transport-error") {
            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                cause: new Error(
                  `connect ECONNREFUSED ${SECRET_API_KEY} ${request.url}`
                ),
                request,
              }),
            });
          }

          return HttpClientResponse.fromWeb(
            request,
            new Response(next.value.body, { status: next.value.status })
          );
        })
      );

      const guard = OutboundGuard.of({
        check: (host, port) =>
          Effect.gen(function* checkHost() {
            yield* Ref.update(checkedHosts, (list) => [...list, host]);

            if ((yield* Ref.get(blockedHosts)).has(host)) {
              return yield* new OutboundBlocked({ host });
            }

            return NetAddress.inetAddressFromIpStringUnsafe(
              "203.0.113.55",
              port
            );
          }),
      });

      const provider = yield* Layer.build(
        creemBillingProviderLayer(config).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(Layer.succeed(OutboundGuard, guard))
        )
      );

      return provider.pipe(
        Context.add(FakeCreem, {
          blockHost: (host) =>
            Ref.update(blockedHosts, (set) => new Set([...set, host])),
          checkedHosts: Ref.get(checkedHosts),
          lastRequestInit: Ref.get(lastRequestInit),
          nextResponse: (response) => Ref.set(planned, Option.some(response)),
          requests: Ref.get(requests),
        })
      );
    })
  );

describe("Creem BillingProvider adapter", () => {
  it.effect(
    "serializes checkout, portal, and subscription upgrade requests through OutboundGuard with redirect manual",
    () =>
      Effect.gen(function* testCreemRequests() {
        const billing = yield* BillingProvider;
        const fake = yield* FakeCreem;

        yield* fake.nextResponse({
          body: JSON.stringify({
            checkout_url: "https://checkout.creem.io/ch_123",
            id: "ch_123",
          }),
          status: 200,
        });

        const checkout = yield* billing.createCheckoutSession({
          billingAccountId: BILLING_ACCOUNT_ID,
          billingInterval: "annual",
          customerEmail: "owner@example.com",
          plan: "agency",
          successUrl: "https://app.mailquilt.com/settings/billing",
        });

        assert.strictEqual(
          checkout.checkoutUrl,
          "https://checkout.creem.io/ch_123"
        );

        yield* fake.nextResponse({
          body: JSON.stringify({
            customer_portal_link: "https://creem.io/portal/cust_99",
          }),
          status: 200,
        });

        const portal = yield* billing.createPortalSession({
          providerCustomerId: "cust_99",
        });

        assert.strictEqual(portal.portalUrl, "https://creem.io/portal/cust_99");

        yield* fake.nextResponse({
          body: JSON.stringify({ id: "sub_77", status: "active" }),
          status: 200,
        });

        yield* billing.updateSubscription({
          billingAccountId: BILLING_ACCOUNT_ID,
          billingInterval: "monthly",
          extraBurstBlocks: 1,
          extraOrganizations: 3,
          extraVolumeBlocks: 2,
          plan: "agency",
          providerSubscriptionId: "sub_77",
        });

        const captured = yield* fake.requests;
        const hosts = yield* fake.checkedHosts;
        const init = yield* fake.lastRequestInit;

        assert.strictEqual(captured.length, 3);
        assert.deepStrictEqual(hosts, [
          "api.creem.io",
          "api.creem.io",
          "api.creem.io",
        ]);
        assert.deepStrictEqual(Option.getOrUndefined(init), {
          redirect: "manual",
        });

        const [checkoutReq, portalReq, upgradeReq] = captured;
        assert.strictEqual(checkoutReq?.method, "POST");
        assert.strictEqual(
          checkoutReq?.url,
          "https://api.creem.io/v1/checkouts"
        );
        assert.strictEqual(checkoutReq?.apiKeyHeader, SECRET_API_KEY);
        assert.deepStrictEqual(JSON.parse(checkoutReq?.body ?? "{}"), {
          customer: { email: "owner@example.com" },
          metadata: {
            billingAccountId: BILLING_ACCOUNT_ID,
            billingInterval: "annual",
            plan: "agency",
          },
          product_id: "prod_agency_yr",
          request_id: BILLING_ACCOUNT_ID,
          success_url: "https://app.mailquilt.com/settings/billing",
          units: 1,
        });

        assert.strictEqual(
          portalReq?.url,
          "https://api.creem.io/v1/customers/billing"
        );
        assert.deepStrictEqual(JSON.parse(portalReq?.body ?? "{}"), {
          customer_id: "cust_99",
        });

        assert.strictEqual(
          upgradeReq?.url,
          "https://api.creem.io/v1/subscriptions/sub_77/upgrade"
        );
        assert.deepStrictEqual(JSON.parse(upgradeReq?.body ?? "{}"), {
          items: [
            { product_id: "prod_agency_mo", units: 1 },
            { product_id: "prod_extra_org_mo", units: 3 },
            { product_id: "prod_extra_burst_mo", units: 1 },
            { product_id: "prod_extra_vol_mo", units: 2 },
          ],
          metadata: {
            billingAccountId: BILLING_ACCOUNT_ID,
            billingInterval: "monthly",
            extraBurstBlocks: 1,
            extraOrganizations: 3,
            extraVolumeBlocks: 2,
            plan: "agency",
          },
          product_id: "prod_agency_mo",
          update_behavior: "proration-charge-immediately",
        });
      }).pipe(Effect.provide(makeFakeCreemLayer()))
  );

  it.effect(
    "refuses updateSubscription with BillingNotConfigured and makes zero HTTP calls when requested add-on product IDs are missing",
    () =>
      Effect.gen(function* testMissingAddOnProducts() {
        const billing = yield* BillingProvider;
        const fake = yield* FakeCreem;

        const missingOrgMonthly = yield* billing
          .updateSubscription({
            billingAccountId: BILLING_ACCOUNT_ID,
            billingInterval: "monthly",
            extraBurstBlocks: 0,
            extraOrganizations: 2,
            extraVolumeBlocks: 0,
            plan: "agency",
            providerSubscriptionId: "sub_missing_org_mo",
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingOrgMonthly._tag, "BillingNotConfigured");

        const missingOrgAnnual = yield* billing
          .updateSubscription({
            billingAccountId: BILLING_ACCOUNT_ID,
            billingInterval: "annual",
            extraBurstBlocks: 0,
            extraOrganizations: 1,
            extraVolumeBlocks: 0,
            plan: "agency",
            providerSubscriptionId: "sub_missing_org_yr",
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingOrgAnnual._tag, "BillingNotConfigured");

        const missingBurstMonthly = yield* billing
          .updateSubscription({
            billingAccountId: BILLING_ACCOUNT_ID,
            billingInterval: "monthly",
            extraBurstBlocks: 1,
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            plan: "pro",
            providerSubscriptionId: "sub_missing_burst_mo",
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingBurstMonthly._tag, "BillingNotConfigured");

        const missingVolumeMonthly = yield* billing
          .updateSubscription({
            billingAccountId: BILLING_ACCOUNT_ID,
            billingInterval: "monthly",
            extraBurstBlocks: 0,
            extraOrganizations: 0,
            extraVolumeBlocks: 1,
            plan: "scale",
            providerSubscriptionId: "sub_missing_vol_mo",
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingVolumeMonthly._tag, "BillingNotConfigured");

        const missingVolumeAnnual = yield* billing
          .updateSubscription({
            billingAccountId: BILLING_ACCOUNT_ID,
            billingInterval: "annual",
            extraBurstBlocks: 0,
            extraOrganizations: 0,
            extraVolumeBlocks: 2,
            plan: "agency",
            providerSubscriptionId: "sub_missing_vol_yr",
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingVolumeAnnual._tag, "BillingNotConfigured");
        assert.deepStrictEqual(yield* fake.requests, []);

        yield* fake.nextResponse({
          body: JSON.stringify({ id: "sub_base_only", status: "active" }),
          status: 200,
        });

        yield* billing.updateSubscription({
          billingAccountId: BILLING_ACCOUNT_ID,
          billingInterval: "monthly",
          extraBurstBlocks: 0,
          extraOrganizations: 0,
          extraVolumeBlocks: 0,
          plan: "scale",
          providerSubscriptionId: "sub_base_only",
        });

        assert.strictEqual((yield* fake.requests).length, 1);
      }).pipe(
        Effect.provide(
          makeFakeCreemLayer({
            ...DEFAULT_CONFIG,
            addOns: undefined,
          })
        )
      )
  );

  it.effect(
    "targets test-api.creem.io when configured with a creem_test_ API key",
    () =>
      Effect.gen(function* testModeHost() {
        const billing = yield* BillingProvider;
        const fake = yield* FakeCreem;

        yield* fake.nextResponse({
          body: JSON.stringify({
            customer_portal_link: "https://test.creem.io/portal/cust_1",
          }),
          status: 200,
        });

        yield* billing.createPortalSession({ providerCustomerId: "cust_1" });

        const captured = yield* fake.requests;
        assert.strictEqual(
          captured[0]?.url,
          "https://test-api.creem.io/v1/customers/billing"
        );
      }).pipe(
        Effect.provide(
          makeFakeCreemLayer({
            ...DEFAULT_CONFIG,
            apiKey: Redacted.make(TEST_API_KEY),
          })
        )
      )
  );

  it.effect(
    "refuses requests blocked by OutboundGuard before making any HTTP call",
    () =>
      Effect.gen(function* ssrfBlocked() {
        const billing = yield* BillingProvider;
        const fake = yield* FakeCreem;

        yield* fake.blockHost("api.creem.io");

        const error = yield* billing
          .createPortalSession({ providerCustomerId: "cust_1" })
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "BillingProviderUnavailable");
        assert.deepStrictEqual(yield* fake.requests, []);

        if (error._tag === "BillingProviderUnavailable") {
          assert.isFalse(error.detail.includes(SECRET_API_KEY));
        }
      }).pipe(Effect.provide(makeFakeCreemLayer()))
  );

  it.effect(
    "reports HostLookupFailed and HostNotFound accurately instead of claiming an outbound guard refusal",
    () =>
      Effect.gen(function* reportsDnsErrors() {
        const cases = [
          {
            error: new HostNotFound({ host: "api.creem.io" }),
            expected: "Creem API host has no address.",
          },
          {
            error: new HostLookupFailed({
              detail: "ETIMEOUT",
              host: "api.creem.io",
            }),
            expected: "Couldn't look up Creem API host.",
          },
        ] as const;

        for (const testCase of cases) {
          const http = HttpClient.make(() =>
            Effect.die("should not call Creem HTTP endpoint")
          );

          const guard = OutboundGuard.of({
            check: () => Effect.fail(testCase.error),
          });

          const error = yield* BillingProvider.pipe(
            Effect.flatMap((billing) =>
              billing.createPortalSession({ providerCustomerId: "cust_1" })
            ),
            Effect.flip,
            Effect.provide(
              creemBillingProviderLayer(DEFAULT_CONFIG).pipe(
                Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
                Layer.provide(Layer.succeed(OutboundGuard, guard))
              )
            )
          );

          assert.strictEqual(error._tag, "BillingProviderUnavailable");

          if (error._tag === "BillingProviderUnavailable") {
            assert.strictEqual(error.detail, testCase.expected);
          }
        }
      })
  );

  it.effect(
    "fails with BillingProviderUnavailable on timeout (TestClock), 302 redirect, 5xx, malformed JSON, non-https URL, oversized body, and transport error without leaking secrets",
    () =>
      Effect.gen(function* resilienceTests() {
        const billing = yield* BillingProvider;
        const fake = yield* FakeCreem;

        yield* fake.nextResponse("never");

        const fiber = yield* Effect.forkChild(
          billing
            .createPortalSession({ providerCustomerId: "cust_slow" })
            .pipe(Effect.flip)
        );

        yield* TestClock.adjust(
          Duration.sum(CREEM_TIMEOUT, Duration.seconds(1))
        );

        const timeoutExit = yield* Fiber.await(fiber);
        assert.isTrue(Exit.isSuccess(timeoutExit));

        if (Exit.isSuccess(timeoutExit)) {
          assert.strictEqual(
            timeoutExit.value._tag,
            "BillingProviderUnavailable"
          );
        }

        const failureCases: readonly PlannedResponse[] = [
          { body: "", status: 302 },
          { body: "Service Unavailable", status: 503 },
          { body: "{not valid json", status: 200 },
          {
            body: JSON.stringify({
              customer_portal_link: "ftp://insecure.example/portal",
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              customer_portal_link: "http://insecure.example/portal",
            }),
            status: 200,
          },
          { body: "x".repeat(140 * 1024), status: 200 },
          "transport-error",
        ];

        for (const planned of failureCases) {
          yield* fake.nextResponse(planned);

          const error = yield* billing
            .createPortalSession({ providerCustomerId: "cust_err" })
            .pipe(Effect.flip);

          assert.strictEqual(error._tag, "BillingProviderUnavailable");

          if (error._tag === "BillingProviderUnavailable") {
            assert.isFalse(error.detail.includes(SECRET_API_KEY));
            assert.isFalse(error.detail.includes(WEBHOOK_SECRET));
          }
        }
      }).pipe(Effect.provide(makeFakeCreemLayer()))
  );

  it.effect(
    "verifies HMAC-SHA256 webhook signatures in constant time and parses recorded Creem webhook events",
    () =>
      Effect.gen(function* verifyAndParseWebhooks() {
        const billing = yield* BillingProvider;
        const createdAtMs = 1_765_000_000_000;

        const expectedOccurredAt = DateTime.fromDateUnsafe(
          new Date(createdAtMs)
        );

        const checkoutPayload = JSON.stringify({
          created_at: createdAtMs,
          eventType: "checkout.completed",
          id: "evt_creem_1",
          object: {
            customer: { id: "cust_1" },
            metadata: {
              billingAccountId: BILLING_ACCOUNT_ID,
              extraOrganizations: 1000,
              extraVolumeBlocks: 100,
            },
            product: { id: "prod_agency_yr" },
            subscription: { id: "sub_1" },
          },
        });

        const validSignature = signPayload(checkoutPayload);

        yield* billing.verifyWebhookSignature(checkoutPayload, validSignature);

        const badSignatures = [
          undefined,
          "",
          "not-hex",
          "0".repeat(63),
          "0".repeat(64),
          signPayload(`${checkoutPayload} `),
          signPayload(checkoutPayload, "wrong-secret"),
        ];

        for (const bad of badSignatures) {
          const sigError = yield* billing
            .verifyWebhookSignature(checkoutPayload, bad)
            .pipe(Effect.flip);

          assert.strictEqual(sigError._tag, "InvalidBillingWebhookSignature");
          assert.isFalse(
            verifyCreemSignature(WEBHOOK_SECRET, checkoutPayload, bad)
          );
        }

        const parsedCheckout =
          yield* billing.parseWebhookEvent(checkoutPayload);

        assert.strictEqual(parsedCheckout._tag, "checkout_completed");

        if (parsedCheckout._tag === "checkout_completed") {
          assert.strictEqual(parsedCheckout.eventId, "evt_creem_1");
          assert.strictEqual(
            parsedCheckout.billingAccountId,
            BILLING_ACCOUNT_ID
          );
          assert.strictEqual(parsedCheckout.providerCustomerId, "cust_1");
          assert.strictEqual(parsedCheckout.providerSubscriptionId, "sub_1");
          assert.strictEqual(parsedCheckout.plan, "agency");
          assert.strictEqual(parsedCheckout.billingInterval, "annual");
          assert.strictEqual(parsedCheckout.extraOrganizations, 0);
          assert.strictEqual(parsedCheckout.extraVolumeBlocks, 0);
          assert.strictEqual(
            DateTime.toEpochMillis(parsedCheckout.occurredAt),
            DateTime.toEpochMillis(expectedOccurredAt)
          );
        }

        const parsedSubUpdate = yield* billing.parseWebhookEvent(
          JSON.stringify({
            created_at: createdAtMs,
            eventType: "subscription.update",
            id: "evt_creem_sub_update",
            object: {
              customer: { id: "cust_1" },
              id: "sub_1",
              metadata: {
                billingAccountId: BILLING_ACCOUNT_ID,
                extraOrganizations: 1000,
                extraVolumeBlocks: 100,
              },
              product: { id: "prod_agency_yr" },
            },
          })
        );

        assert.strictEqual(parsedSubUpdate._tag, "subscription_updated");

        if (parsedSubUpdate._tag === "subscription_updated") {
          assert.isNull(parsedSubUpdate.extraOrganizations);
          assert.isNull(parsedSubUpdate.extraVolumeBlocks);
          assert.strictEqual(
            DateTime.toEpochMillis(parsedSubUpdate.occurredAt),
            createdAtMs
          );
        }

        const pastDue = yield* billing.parseWebhookEvent(
          JSON.stringify({
            created_at: createdAtMs,
            eventType: "subscription.payment_failed",
            id: "evt_creem_2",
            object: {
              customer: "cust_1",
              id: "sub_1",
            },
          })
        );

        assert.strictEqual(pastDue._tag, "subscription_past_due");

        if (pastDue._tag === "subscription_past_due") {
          assert.strictEqual(pastDue.providerCustomerId, "cust_1");
          assert.strictEqual(pastDue.providerSubscriptionId, "sub_1");
          assert.strictEqual(
            DateTime.toEpochMillis(pastDue.occurredAt),
            createdAtMs
          );
        }

        const canceled = yield* billing.parseWebhookEvent(
          JSON.stringify({
            created_at: createdAtMs,
            eventType: "subscription.canceled",
            id: "evt_creem_3",
            object: {
              customer: { id: "cust_1" },
              id: "sub_1",
            },
          })
        );

        assert.strictEqual(canceled._tag, "subscription_canceled");
        assert.strictEqual(
          DateTime.toEpochMillis(canceled.occurredAt),
          createdAtMs
        );

        const ignored = yield* billing.parseWebhookEvent(
          JSON.stringify({
            created_at: createdAtMs,
            eventType: "refund.created",
            id: "evt_creem_4",
            object: { id: "ref_1" },
          })
        );

        assert.strictEqual(ignored._tag, "ignored");
        assert.strictEqual(
          DateTime.toEpochMillis(ignored.occurredAt),
          createdAtMs
        );

        const malformedPayloads = [
          "{not json",
          JSON.stringify({ id: "evt_only" }),
          JSON.stringify({
            created_at: createdAtMs,
            eventType: "checkout.completed",
            id: "",
            object: {},
          }),
          JSON.stringify({
            created_at: createdAtMs,
            eventType: "checkout.completed",
            id: "evt_missing_ids",
            object: {},
          }),
          JSON.stringify({
            eventType: "subscription.canceled",
            id: "evt_missing_created_at",
            object: { customer: "cust_1", id: "sub_1" },
          }),
          JSON.stringify({
            created_at: "2026-12-01T00:00:00Z",
            eventType: "subscription.canceled",
            id: "evt_string_created_at",
            object: { customer: "cust_1", id: "sub_1" },
          }),
          JSON.stringify({
            created_at: 0,
            eventType: "subscription.canceled",
            id: "evt_zero_created_at",
            object: { customer: "cust_1", id: "sub_1" },
          }),
          JSON.stringify({
            created_at: -1000,
            eventType: "subscription.canceled",
            id: "evt_negative_created_at",
            object: { customer: "cust_1", id: "sub_1" },
          }),
          JSON.stringify({
            created_at: 1_765_000_000_000.5,
            eventType: "subscription.canceled",
            id: "evt_float_created_at",
            object: { customer: "cust_1", id: "sub_1" },
          }),
        ];

        for (const payload of malformedPayloads) {
          const parseError = yield* billing
            .parseWebhookEvent(payload)
            .pipe(Effect.flip);

          assert.strictEqual(parseError._tag, "InvalidBillingWebhookPayload");
        }
      }).pipe(Effect.provide(makeFakeCreemLayer()))
  );
});
