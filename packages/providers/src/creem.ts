import { createHmac, timingSafeEqual } from "node:crypto";

import {
  BillingProvider,
  InvalidBillingWebhookPayload,
  InvalidBillingWebhookSignature,
  OutboundGuard,
} from "@repo/core";
import type { BillingWebhookEvent } from "@repo/core";
import {
  BillingAccountIdSchema,
  BillingCheckoutSession,
  BillingIntervalSchema,
  BillingNotConfigured,
  BillingPortalSession,
  BillingProviderUnavailable,
  PlanSchema,
} from "@repo/domain";
import type { BillingAccountId, BillingInterval, Plan } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { boundedBodyText } from "./provider-http.ts";

const CREEM_LIVE_HOST = "api.creem.io";

const CREEM_TEST_HOST = "test-api.creem.io";

const HTTPS_PORT = 443;

/** Strict per-request timeout for Creem API calls. */
export const CREEM_TIMEOUT = Duration.seconds(15);

const MAX_RESPONSE_BYTES = 128 * 1024;

const HEX_64 = /^[0-9a-f]{64}$/iu;

/** Creem product IDs for the four Mailquilt Cloud Plans across monthly and annual intervals. */
export interface CreemPlanProducts {
  readonly agencyAnnual: string;
  readonly agencyMonthly: string;
  readonly proAnnual: string;
  readonly proMonthly: string;
  readonly scaleAnnual: string;
  readonly scaleMonthly: string;
  readonly starterAnnual: string;
  readonly starterMonthly: string;
}

interface CreemAddOnProducts {
  readonly extraBurstAnnual?: string | undefined;
  readonly extraBurstMonthly?: string | undefined;
  readonly extraOrganizationAnnual?: string | undefined;
  readonly extraOrganizationMonthly?: string | undefined;
  readonly extraVolumeAnnual?: string | undefined;
  readonly extraVolumeMonthly?: string | undefined;
}

/** Configuration for the Creem Merchant of Record adapter (`CREEM_*` env vars). */
export interface CreemBillingConfig {
  readonly addOns?: CreemAddOnProducts | undefined;
  readonly apiKey: Redacted.Redacted<string>;
  readonly products: CreemPlanProducts;
  readonly webhookSecret: Redacted.Redacted<string>;
}

interface CreemCheckoutRequestBody {
  readonly customer: { readonly email: string };
  readonly metadata: {
    readonly billingAccountId: BillingAccountId;
    readonly billingInterval: BillingInterval;
    readonly plan: Plan;
  };
  readonly product_id: string;
  readonly request_id: BillingAccountId;
  readonly success_url: string;
  readonly units: 1;
}

interface CreemPortalRequestBody {
  readonly customer_id: string;
}

interface CreemUpgradeRequestBody {
  readonly items: readonly {
    readonly product_id: string;
    readonly units: number;
  }[];
  readonly metadata: {
    readonly billingAccountId: BillingAccountId;
    readonly billingInterval: BillingInterval;
    readonly extraBurstBlocks: number;
    readonly extraOrganizations: number;
    readonly extraVolumeBlocks: number;
    readonly plan: Plan;
  };
  readonly product_id: string;
  readonly update_behavior: "proration-charge-immediately";
}

type CreemRequestBody =
  | CreemCheckoutRequestBody
  | CreemPortalRequestBody
  | CreemUpgradeRequestBody;

const CheckoutResponseSchema = Schema.Struct({
  checkout_url: Schema.String,
  id: Schema.optionalKey(Schema.String),
});

const PortalResponseSchema = Schema.Struct({
  customer_portal_link: Schema.String,
});

const CreemIdOrObjectSchema = Schema.Union([
  Schema.String,
  Schema.Struct({
    id: Schema.String,
  }),
]);

const CreemWebhookMetadataSchema = Schema.Struct({
  billingAccountId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  billingInterval: Schema.optionalKey(Schema.NullOr(Schema.String)),
  plan: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const CreemWebhookObjectSchema = Schema.Struct({
  customer: Schema.optionalKey(Schema.NullOr(CreemIdOrObjectSchema)),
  id: Schema.optionalKey(Schema.String),
  metadata: Schema.optionalKey(Schema.NullOr(CreemWebhookMetadataSchema)),
  product: Schema.optionalKey(Schema.NullOr(CreemIdOrObjectSchema)),
  request_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  subscription: Schema.optionalKey(Schema.NullOr(CreemIdOrObjectSchema)),
});

const CreemWebhookEnvelopeSchema = Schema.Struct({
  created_at: Schema.Number,
  eventType: Schema.String,
  id: Schema.String,
  object: Schema.optionalKey(CreemWebhookObjectSchema),
});

type CreemWebhookEnvelope = typeof CreemWebhookEnvelopeSchema.Type;

type CreemWebhookMetadata = typeof CreemWebhookMetadataSchema.Type;

const decodeCheckoutResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(CheckoutResponseSchema)
);

const decodePortalResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(PortalResponseSchema)
);

const decodeWebhookEnvelope = Schema.decodeUnknownOption(
  Schema.fromJsonString(CreemWebhookEnvelopeSchema)
);

const decodeBillingAccountId = Schema.decodeUnknownOption(
  BillingAccountIdSchema
);

const decodePlan = Schema.decodeUnknownOption(PlanSchema);

const decodeInterval = Schema.decodeUnknownOption(BillingIntervalSchema);

const creemHostForApiKey = (apiKey: string) =>
  apiKey.startsWith("creem_test_") ? CREEM_TEST_HOST : CREEM_LIVE_HOST;

const productIdForPlan = (
  products: CreemPlanProducts,
  plan: Plan,
  interval: BillingInterval
) => {
  if (plan === "agency") {
    return interval === "annual"
      ? products.agencyAnnual
      : products.agencyMonthly;
  }

  if (plan === "scale") {
    return interval === "annual" ? products.scaleAnnual : products.scaleMonthly;
  }

  if (plan === "starter") {
    return interval === "annual"
      ? products.starterAnnual
      : products.starterMonthly;
  }

  return interval === "annual" ? products.proAnnual : products.proMonthly;
};

interface ResolvedPlanInfo {
  readonly billingInterval: BillingInterval;
  readonly plan: Plan;
}

const reversePlanLookup = (products: CreemPlanProducts) =>
  new Map<string, ResolvedPlanInfo>([
    [products.starterMonthly, { billingInterval: "monthly", plan: "starter" }],
    [products.starterAnnual, { billingInterval: "annual", plan: "starter" }],
    [products.proMonthly, { billingInterval: "monthly", plan: "pro" }],
    [products.proAnnual, { billingInterval: "annual", plan: "pro" }],
    [products.scaleMonthly, { billingInterval: "monthly", plan: "scale" }],
    [products.scaleAnnual, { billingInterval: "annual", plan: "scale" }],
    [products.agencyMonthly, { billingInterval: "monthly", plan: "agency" }],
    [products.agencyAnnual, { billingInterval: "annual", plan: "agency" }],
  ]);

const extractEntityId = (
  value: string | { readonly id: string } | null | undefined
) => {
  if (value === undefined || value === null) {
    return null;
  }

  const id = Predicate.isString(value) ? value.trim() : value.id.trim();

  return id === "" ? null : id;
};

const decodeNullableString = <A>(
  raw: string | null | undefined,
  decode: (value: string) => Option.Option<A>
) => (Predicate.isString(raw) ? Option.getOrNull(decode(raw)) : null);

const resolveWebhookPlanInfo = (
  product: CreemWebhookEnvelope["object"],
  metadata: CreemWebhookMetadata | null | undefined,
  planByProductId: ReadonlyMap<string, ResolvedPlanInfo>
) => {
  const productId = extractEntityId(product?.product);

  const productPlan =
    productId === null ? undefined : planByProductId.get(productId);

  const plan =
    productPlan?.plan ?? decodeNullableString(metadata?.plan, decodePlan);

  const billingInterval =
    productPlan?.billingInterval ??
    decodeNullableString(metadata?.billingInterval, decodeInterval);

  return { billingInterval, plan };
};

const extractWebhookFields = (
  envelope: CreemWebhookEnvelope,
  eventType: string,
  planByProductId: ReadonlyMap<string, ResolvedPlanInfo>
) => {
  const { object } = envelope;
  const metadata: CreemWebhookMetadata | null | undefined = object?.metadata;

  const billingAccountId =
    decodeNullableString(metadata?.billingAccountId, decodeBillingAccountId) ??
    decodeNullableString(object?.request_id, decodeBillingAccountId);

  const { billingInterval, plan } = resolveWebhookPlanInfo(
    object,
    metadata,
    planByProductId
  );

  const providerCustomerId = extractEntityId(object?.customer);

  const providerSubscriptionId =
    extractEntityId(object?.subscription) ??
    (eventType.startsWith("subscription.")
      ? extractEntityId(object?.id)
      : null);

  return {
    billingAccountId,
    billingInterval,
    plan,
    providerCustomerId,
    providerSubscriptionId,
  };
};

type ExtractedWebhookFields = ReturnType<typeof extractWebhookFields>;

const ACTIVATION_EVENT_TAGS = new Map<
  string,
  "checkout_completed" | "subscription_active" | "subscription_updated"
>([
  ["checkout.completed", "checkout_completed"],
  ["subscription.active", "subscription_active"],
  ["subscription.paid", "subscription_active"],
  ["subscription.update", "subscription_updated"],
]);

const PAST_DUE_EVENT_TYPES = new Set([
  "subscription.past_due",
  "subscription.payment_failed",
]);

const CANCELED_EVENT_TYPES = new Set([
  "subscription.canceled",
  "subscription.expired",
  "subscription.unpaid",
]);

const classifyWebhookEvent = (
  eventId: string,
  eventType: string,
  occurredAt: DateTime.Utc,
  fields: ExtractedWebhookFields
) => {
  const activationTag = ACTIVATION_EVENT_TAGS.get(eventType);

  if (activationTag !== undefined) {
    if (
      fields.providerCustomerId === null ||
      fields.providerSubscriptionId === null
    ) {
      return Effect.fail(
        new InvalidBillingWebhookPayload({
          detail: `Creem ${eventType} event is missing customer or subscription identifiers.`,
        })
      );
    }

    return Effect.succeed({
      _tag: activationTag,
      billingAccountId: fields.billingAccountId,
      billingInterval: fields.billingInterval,
      eventId,
      extraBurstBlocks: activationTag === "checkout_completed" ? 0 : null,
      extraOrganizations: activationTag === "checkout_completed" ? 0 : null,
      extraVolumeBlocks: activationTag === "checkout_completed" ? 0 : null,
      occurredAt,
      plan: fields.plan,
      provider: "creem",
      providerCustomerId: fields.providerCustomerId,
      providerSubscriptionId: fields.providerSubscriptionId,
    } satisfies BillingWebhookEvent);
  }

  if (PAST_DUE_EVENT_TYPES.has(eventType)) {
    return Effect.succeed({
      _tag: "subscription_past_due",
      billingAccountId: fields.billingAccountId,
      eventId,
      occurredAt,
      provider: "creem",
      providerCustomerId: fields.providerCustomerId,
      providerSubscriptionId: fields.providerSubscriptionId,
    } satisfies BillingWebhookEvent);
  }

  if (CANCELED_EVENT_TYPES.has(eventType)) {
    return Effect.succeed({
      _tag: "subscription_canceled",
      billingAccountId: fields.billingAccountId,
      eventId,
      occurredAt,
      provider: "creem",
      providerCustomerId: fields.providerCustomerId,
      providerSubscriptionId: fields.providerSubscriptionId,
    } satisfies BillingWebhookEvent);
  }

  return Effect.succeed({
    _tag: "ignored",
    eventId,
    eventType,
    occurredAt,
    provider: "creem",
  } satisfies BillingWebhookEvent);
};

/**
 * Verifies a Creem `creem-signature` HMAC-SHA256 hex digest against `rawBody`
 * using constant-time byte comparison.
 */
export const verifyCreemSignature = (
  secret: string,
  rawBody: string,
  signatureHeader: string | undefined
) => {
  const trimmed = signatureHeader?.trim() ?? "";

  if (!HEX_64.test(trimmed)) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(rawBody, "utf-8")
    .digest();

  const received = Buffer.from(trimmed, "hex");

  if (expected.byteLength !== received.byteLength) {
    return false;
  }

  return timingSafeEqual(expected, received);
};

/**
 * Creem implementation of the vendor-neutral `BillingProvider` port (ADR 0028).
 * Connects strictly to Creem's official API host (`api.creem.io` or
 * `test-api.creem.io`) after checking `OutboundGuard` (ADR 0010), refuses
 * redirects, enforces a strict timeout, bounds response bodies, verifies
 * webhooks with constant-time HMAC-SHA256, and never leaks `CREEM_API_KEY` or
 * `CREEM_WEBHOOK_SECRET` in error messages.
 */
export const creemBillingProviderLayer = (config: CreemBillingConfig) =>
  Layer.effect(
    BillingProvider,
    Effect.gen(function* makeCreemBillingProvider() {
      const http = yield* HttpClient.HttpClient;
      const guard = yield* OutboundGuard;

      const rawApiKey = Redacted.value(config.apiKey);
      const rawWebhookSecret = Redacted.value(config.webhookSecret);
      const host = creemHostForApiKey(rawApiKey);
      const baseUrl = `https://${host}`;
      const planByProductId = reversePlanLookup(config.products);

      // WARNING: never include raw `HttpClientError` messages or secrets in returned errors.
      const postJson = (path: string, body: CreemRequestBody) =>
        Effect.gen(function* callCreem() {
          yield* guard.check(host, HTTPS_PORT).pipe(
            Effect.catchTags({
              HostLookupFailed: () =>
                Effect.fail(
                  new BillingProviderUnavailable({
                    detail: "Couldn't look up Creem API host.",
                  })
                ),
              HostNotFound: () =>
                Effect.fail(
                  new BillingProviderUnavailable({
                    detail: "Creem API host has no address.",
                  })
                ),
              OutboundBlocked: () =>
                Effect.fail(
                  new BillingProviderUnavailable({
                    detail: "Creem API host was refused by the outbound guard.",
                  })
                ),
            })
          );

          const request = HttpClientRequest.post(`${baseUrl}${path}`).pipe(
            HttpClientRequest.setHeader("accept", "application/json"),
            HttpClientRequest.setHeader("x-api-key", rawApiKey),
            HttpClientRequest.bodyJsonUnsafe(body)
          );

          const response = yield* http.execute(request).pipe(
            Effect.provideService(FetchHttpClient.RequestInit, {
              redirect: "manual",
            }),
            Effect.mapError(
              () =>
                new BillingProviderUnavailable({
                  detail: "Creem billing API could not be reached.",
                })
            )
          );

          if (response.status < 200 || response.status >= 300) {
            yield* response.stream.pipe(
              Stream.take(1),
              Stream.runDrain,
              Effect.ignore
            );

            return yield* new BillingProviderUnavailable({
              detail: `Creem billing API answered with HTTP ${response.status}.`,
            });
          }

          return yield* boundedBodyText(
            response,
            "Creem",
            MAX_RESPONSE_BYTES
          ).pipe(
            Effect.mapError(
              (failure) =>
                new BillingProviderUnavailable({ detail: failure.detail })
            )
          );
        }).pipe(
          Effect.timeout(CREEM_TIMEOUT),
          Effect.catchTag("TimeoutError", () =>
            Effect.fail(
              new BillingProviderUnavailable({
                detail: `Creem billing API didn't answer within ${Duration.format(CREEM_TIMEOUT)}.`,
              })
            )
          )
        );

      const parseWebhookEvent = (rawBody: string) => {
        const decoded = decodeWebhookEnvelope(rawBody);

        if (Option.isNone(decoded)) {
          return Effect.fail(
            new InvalidBillingWebhookPayload({
              detail: "Creem webhook body is not a valid event envelope.",
            })
          );
        }

        const envelope = decoded.value;
        const eventId = envelope.id.trim();
        const eventType = envelope.eventType.trim();

        if (eventId === "" || eventType === "") {
          return Effect.fail(
            new InvalidBillingWebhookPayload({
              detail: "Creem webhook event is missing an id or eventType.",
            })
          );
        }

        const createdAtMs = envelope.created_at;

        if (!Number.isSafeInteger(createdAtMs) || createdAtMs <= 0) {
          return Effect.fail(
            new InvalidBillingWebhookPayload({
              detail:
                "Creem webhook event is missing a valid created_at timestamp.",
            })
          );
        }

        const occurredAt = DateTime.make(createdAtMs);

        if (Option.isNone(occurredAt)) {
          return Effect.fail(
            new InvalidBillingWebhookPayload({
              detail:
                "Creem webhook event is missing a valid created_at timestamp.",
            })
          );
        }

        const fields = extractWebhookFields(
          envelope,
          eventType,
          planByProductId
        );

        return classifyWebhookEvent(
          eventId,
          eventType,
          DateTime.toUtc(occurredAt.value),
          fields
        );
      };

      const addOnItemsFor = (
        billingInterval: BillingInterval,
        extraOrganizations: number,
        extraBurstBlocks: number,
        extraVolumeBlocks: number
      ) => {
        const items: {
          readonly product_id: string;
          readonly units: number;
        }[] = [];

        const extraOrgProductId =
          billingInterval === "annual"
            ? config.addOns?.extraOrganizationAnnual
            : config.addOns?.extraOrganizationMonthly;

        if (extraOrganizations > 0) {
          if (
            extraOrgProductId === undefined ||
            extraOrgProductId.trim() === ""
          ) {
            return Effect.fail(new BillingNotConfigured());
          }

          items.push({
            product_id: extraOrgProductId,
            units: extraOrganizations,
          });
        }

        const extraBurstProductId =
          billingInterval === "annual"
            ? config.addOns?.extraBurstAnnual
            : config.addOns?.extraBurstMonthly;

        if (extraBurstBlocks > 0) {
          if (
            extraBurstProductId === undefined ||
            extraBurstProductId.trim() === ""
          ) {
            return Effect.fail(new BillingNotConfigured());
          }

          items.push({
            product_id: extraBurstProductId,
            units: extraBurstBlocks,
          });
        }

        const extraVolumeProductId =
          billingInterval === "annual"
            ? config.addOns?.extraVolumeAnnual
            : config.addOns?.extraVolumeMonthly;

        if (extraVolumeBlocks > 0) {
          if (
            extraVolumeProductId === undefined ||
            extraVolumeProductId.trim() === ""
          ) {
            return Effect.fail(new BillingNotConfigured());
          }

          items.push({
            product_id: extraVolumeProductId,
            units: extraVolumeBlocks,
          });
        }

        return Effect.succeed(items);
      };

      return {
        configured: true,
        createCheckoutSession: (input) =>
          Effect.gen(function* createCreemCheckout() {
            const productId = productIdForPlan(
              config.products,
              input.plan,
              input.billingInterval
            );

            const text = yield* postJson("/v1/checkouts", {
              customer: { email: input.customerEmail },
              metadata: {
                billingAccountId: input.billingAccountId,
                billingInterval: input.billingInterval,
                plan: input.plan,
              },
              product_id: productId,
              request_id: input.billingAccountId,
              success_url: input.successUrl,
              units: 1,
            });

            const parsed = decodeCheckoutResponse(text);

            if (Option.isNone(parsed)) {
              return yield* new BillingProviderUnavailable({
                detail: "Creem returned an unreadable checkout response.",
              });
            }

            const checkoutUrl = parsed.value.checkout_url.trim();
            const parsedUrl = URL.parse(checkoutUrl);

            if (parsedUrl === null || parsedUrl.protocol !== "https:") {
              return yield* new BillingProviderUnavailable({
                detail: "Creem returned an invalid checkout URL.",
              });
            }

            return new BillingCheckoutSession({ checkoutUrl });
          }),

        createPortalSession: (input) =>
          Effect.gen(function* createCreemPortal() {
            const text = yield* postJson("/v1/customers/billing", {
              customer_id: input.providerCustomerId,
            });

            const parsed = decodePortalResponse(text);

            if (Option.isNone(parsed)) {
              return yield* new BillingProviderUnavailable({
                detail:
                  "Creem returned an unreadable customer portal response.",
              });
            }

            const portalUrl = parsed.value.customer_portal_link.trim();
            const parsedUrl = URL.parse(portalUrl);

            if (parsedUrl === null || parsedUrl.protocol !== "https:") {
              return yield* new BillingProviderUnavailable({
                detail: "Creem returned an invalid customer portal URL.",
              });
            }

            return new BillingPortalSession({ portalUrl });
          }),

        parseWebhookEvent,
        provider: "creem",

        updateSubscription: (input) =>
          Effect.gen(function* updateCreemSubscription() {
            const productId = productIdForPlan(
              config.products,
              input.plan,
              input.billingInterval
            );

            const addOnItems = yield* addOnItemsFor(
              input.billingInterval,
              input.extraOrganizations,
              input.extraBurstBlocks,
              input.extraVolumeBlocks
            );

            const payload: CreemUpgradeRequestBody = {
              items: [{ product_id: productId, units: 1 }, ...addOnItems],
              metadata: {
                billingAccountId: input.billingAccountId,
                billingInterval: input.billingInterval,
                extraBurstBlocks: input.extraBurstBlocks,
                extraOrganizations: input.extraOrganizations,
                extraVolumeBlocks: input.extraVolumeBlocks,
                plan: input.plan,
              },
              product_id: productId,
              update_behavior: "proration-charge-immediately",
            };

            yield* postJson(
              `/v1/subscriptions/${encodeURIComponent(input.providerSubscriptionId)}/upgrade`,
              payload
            );
          }),

        verifyWebhookSignature: (rawBody, signatureHeader) =>
          verifyCreemSignature(rawWebhookSecret, rawBody, signatureHeader)
            ? Effect.void
            : Effect.fail(
                new InvalidBillingWebhookSignature({
                  detail: "Missing or invalid Creem webhook signature.",
                })
              ),
      };
    })
  );
