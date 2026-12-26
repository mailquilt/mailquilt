import { createHmac } from "node:crypto";

import { OutboundGuard } from "@repo/core";
import { creemBillingProviderLayer } from "@repo/providers/creem";
import type { CreemBillingConfig } from "@repo/providers/creem";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";

import { APP_URL, AppFetch, AppFetchWithClock } from "./harness.ts";

const CREEM_WEBHOOK_SECRET = "whsec_hosted_billing_test_secret";

export const CREEM_CONFIG = {
  addOns: {
    extraBurstAnnual: "prod_extra_burst_yr",
    extraBurstMonthly: "prod_extra_burst_mo",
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
    starterAnnual: "prod_starter_yr",
    starterMonthly: "prod_starter_mo",
  },
  webhookSecret: Redacted.make(CREEM_WEBHOOK_SECRET),
};

const signCreemBody = (rawBody: string, secret = CREEM_WEBHOOK_SECRET) =>
  createHmac("sha256", secret).update(rawBody, "utf-8").digest("hex");

const decodeCheckoutRequest = Schema.decodeUnknownOption(
  Schema.Struct({ success_url: Schema.String })
);

export interface FakeCreemProviderOptions {
  readonly onCheckoutSuccessUrl?: (url: string) => void;
}

export const makeFakeCreemProvider = (
  config: CreemBillingConfig = CREEM_CONFIG,
  options: FakeCreemProviderOptions = {}
) => {
  const http = HttpClient.make((request) => {
    if (request.url.endsWith("/v1/checkouts")) {
      if (
        options.onCheckoutSuccessUrl !== undefined &&
        request.body._tag === "Uint8Array"
      ) {
        const parsed = decodeCheckoutRequest(
          JSON.parse(new TextDecoder().decode(request.body.body))
        );

        if (Option.isSome(parsed)) {
          options.onCheckoutSuccessUrl(parsed.value.success_url);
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

export interface CreemTestWebhookPayload {
  readonly created_at?: number | null;
  readonly eventType: string;
  readonly id: string;
  readonly object: {
    readonly customer?: string | { readonly id: string };
    readonly id?: string;
    readonly metadata?: {
      readonly billingAccountId?: string | undefined;
      readonly extraBurstBlocks?: number | undefined;
      readonly extraOrganizations?: number | undefined;
      readonly extraVolumeBlocks?: number | undefined;
    };
    readonly product?: { readonly id: string };
    readonly subscription?: { readonly id: string };
  };
}

export const postCreemWebhook = (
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
