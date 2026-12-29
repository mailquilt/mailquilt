import {
  CreateIncomingWebhookInput,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  IncomingWebhook,
} from "@repo/domain";
import { Redacted, Result, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  defaultHeaderPlaceholder,
  describeWebhookMapping,
  findWebhookPreset,
  formatPayloadBytes,
  supportsCustomAuthHeader,
  validateIncomingWebhookAuthHeader,
  validateIncomingWebhookEventName,
  validateIncomingWebhookName,
  validateIncomingWebhookSafeHeader,
  WEBHOOK_PRESET_CATALOG,
} from "./incoming-webhooks-shared.ts";

const decodeWebhook = Schema.decodeUnknownSync(
  Schema.toCodecJson(IncomingWebhook)
);

const makeWebhook = (overrides: Partial<typeof IncomingWebhook.Encoded> = {}) =>
  decodeWebhook({
    authHeader: null,
    authMode: "hmac-typeform",
    captureMode: false,
    createdAt: "2026-12-19T08:00:00.000Z",
    enabled: false,
    endpointUrl: "https://mail.fernhill.co/api/webhooks/incoming/1.tok.sig",
    id: "whk_01h455vb4pex5vsknk084sn02q",
    lastReceivedAt: null,
    mapping: EMPTY_INCOMING_WEBHOOK_MAPPING,
    name: "Signup hook",
    sampleCount: 0,
    updatedAt: "2026-12-19T08:00:00.000Z",
    ...overrides,
  });

describe("incoming-webhooks-shared", () => {
  it("validates webhook names and preserves domain schema errors", () => {
    expect(validateIncomingWebhookName("  Typeform waitlist  ")).toStrictEqual({
      ok: true,
      value: "Typeform waitlist",
    });
    expect(validateIncomingWebhookName("   ")).toStrictEqual({
      error: "Enter a name for the webhook.",
      ok: false,
    });
    expect(validateIncomingWebhookName("a".repeat(121))).toStrictEqual({
      error: "Use at most 120 characters.",
      ok: false,
    });
  });

  it("validates custom signature header names and blocks sensitive headers for routing/deduplication", () => {
    expect({
      authBad: validateIncomingWebhookAuthHeader("bad header!"),
      authLong: validateIncomingWebhookAuthHeader(`X-${"A".repeat(64)}`),
      authOk: validateIncomingWebhookAuthHeader("X-Custom-Sig-256"),
      safeAuthBlocked: validateIncomingWebhookSafeHeader("Authorization").ok,
      safeOk: validateIncomingWebhookSafeHeader("webhook-id"),
      safeStripeBlocked:
        validateIncomingWebhookSafeHeader("stripe-signature").ok,
    }).toStrictEqual({
      authBad: {
        error: "Header names can contain only letters, numbers, and hyphens.",
        ok: false,
      },
      authLong: {
        error: "Use at most 64 characters.",
        ok: false,
      },
      authOk: {
        ok: true,
        value: "X-Custom-Sig-256",
      },
      safeAuthBlocked: false,
      safeOk: {
        ok: true,
        value: "webhook-id",
      },
      safeStripeBlocked: false,
    });
  });

  it("exposes all 16 grouped standards and provider presets with pre-filled mappings", () => {
    expect(WEBHOOK_PRESET_CATALOG).toHaveLength(16);

    const groups = [...new Set(WEBHOOK_PRESET_CATALOG.map((p) => p.group))];

    expect(groups).toStrictEqual([
      "Standards",
      "Forms & scheduling",
      "Checkout & billing",
      "Auth & dev tools",
    ]);

    const stripe = findWebhookPreset("stripe");
    const github = findWebhookPreset("github");
    const creem = findWebhookPreset("creem");
    const clerk = findWebhookPreset("clerk");
    const gumroad = findWebhookPreset("gumroad");
    const custom = findWebhookPreset("hmac-custom");

    expect({
      clerkDedup: clerk?.mapping?.deduplication,
      clerkDetail: clerk?.detail,
      creemHeader: creem?.authHeader,
      customDetail: custom?.detail,
      githubDedup: github?.mapping?.deduplication,
      githubRoutingSource: github?.mapping?.eventRouting?.source,
      gumroadAuthHeader: gumroad?.authHeader,
      stripeAuthMode: stripe?.authMode,
      stripeFallbacks: stripe?.mapping?.fallbackEmailPaths.length,
    }).toStrictEqual({
      clerkDedup: { header: "svix-id", source: "header" },
      clerkDetail: "svix-signature",
      creemHeader: "creem-signature",
      customDetail: "X-Webhook-Signature",
      githubDedup: { header: "X-GitHub-Delivery", source: "header" },
      githubRoutingSource: "header",
      gumroadAuthHeader: null,
      stripeAuthMode: "hmac-stripe",
      stripeFallbacks: 3,
    });

    const decodeCreate = Schema.decodeUnknownResult(CreateIncomingWebhookInput);

    for (const preset of WEBHOOK_PRESET_CATALOG) {
      const decoded = decodeCreate(
        preset.mapping === undefined
          ? {
              authHeader: preset.authHeader,
              authMode: preset.authMode,
              name: preset.label,
              secret: Redacted.make("whsec_test_preset_secret"),
            }
          : {
              authHeader: preset.authHeader,
              authMode: preset.authMode,
              mapping: preset.mapping,
              name: preset.label,
              secret: Redacted.make("whsec_test_preset_secret"),
            }
      );

      expect(Result.isSuccess(decoded)).toBeTruthy();
    }
  });

  it("validates event names for allowed characters and max length", () => {
    expect(validateIncomingWebhookEventName("order.placed_v2-1")).toStrictEqual(
      {
        ok: true,
        value: "order.placed_v2-1",
      }
    );
    expect(validateIncomingWebhookEventName("Invalid Event!")).toMatchObject({
      ok: false,
    });
    expect(
      validateIncomingWebhookEventName(`event_${"a".repeat(64)}`)
    ).toStrictEqual({
      error: "Use at most 64 characters.",
      ok: false,
    });
  });

  it("identifies custom header presets, default placeholders, and payload size formatting", () => {
    expect({
      calcomCustom: supportsCustomAuthHeader("hmac-calcom"),
      customHmac: supportsCustomAuthHeader("hmac-custom"),
      customPlaceholder: defaultHeaderPlaceholder("hmac-custom"),
      kb: formatPayloadBytes(1536),
      sharedSecret: supportsCustomAuthHeader("shared-secret"),
      sharedSecretPlaceholder: defaultHeaderPlaceholder("shared-secret"),
      smallBytes: formatPayloadBytes(512),
      standardWebhooksCustom: supportsCustomAuthHeader("standard-webhooks"),
    }).toStrictEqual({
      calcomCustom: false,
      customHmac: true,
      customPlaceholder: "X-Webhook-Signature",
      kb: "1.5 KB",
      sharedSecret: true,
      sharedSecretPlaceholder: "X-Mailquilt-Secret",
      smallBytes: "512 B",
      standardWebhooksCustom: false,
    });
  });

  it("summarizes unmapped, list/event, routed events, custom-field, tag, and bare contact mappings", () => {
    const listNames = new Map([
      ["lst_01h455vb4pex5vsknk084sn02q", "Wholesale waitlist"],
    ]);

    expect({
      bare: describeWebhookMapping(
        makeWebhook({
          mapping: {
            ...EMPTY_INCOMING_WEBHOOK_MAPPING,
            emailPath: "email",
          },
        }),
        listNames
      ),
      customFields: describeWebhookMapping(
        makeWebhook({
          mapping: {
            ...EMPTY_INCOMING_WEBHOOK_MAPPING,
            customFields: { city: "address.city" },
            emailPath: "email",
          },
        }),
        listNames
      ),
      listAndEvent: describeWebhookMapping(
        makeWebhook({
          mapping: {
            ...EMPTY_INCOMING_WEBHOOK_MAPPING,
            emailPath: "email",
            event: { name: "booking_confirmed", properties: {} },
            listId: "lst_01h455vb4pex5vsknk084sn02q",
          },
        }),
        listNames
      ),
      routed: describeWebhookMapping(
        makeWebhook({
          mapping: {
            ...EMPTY_INCOMING_WEBHOOK_MAPPING,
            emailPath: "data.customer.email",
            eventRouting: {
              path: "event_type",
              properties: {},
              rules: [
                {
                  incomingEvent: "transaction.paid",
                  mailquiltEvent: "invoice_paid",
                },
                {
                  incomingEvent: "transaction.payment_failed",
                  mailquiltEvent: "payment_failed",
                },
              ],
              source: "body",
            },
          },
        }),
        listNames
      ),
      samplesWaiting: describeWebhookMapping(
        makeWebhook({ sampleCount: 2 }),
        listNames
      ),
      tagsOnly: describeWebhookMapping(
        makeWebhook({
          mapping: {
            ...EMPTY_INCOMING_WEBHOOK_MAPPING,
            dynamicTagPath: "tags",
            emailPath: "email",
          },
        }),
        listNames
      ),
      waiting: describeWebhookMapping(makeWebhook(), listNames),
    }).toStrictEqual({
      bare: "Creates or updates contacts",
      customFields: "Updates contacts (1 custom field)",
      listAndEvent:
        "Subscribes to Wholesale waitlist and records booking_confirmed",
      routed: "Routes 2 events",
      samplesWaiting: "2 samples captured, email field not mapped yet",
      tagsOnly: "Updates contacts and applies tags",
      waiting: "Waiting for a sample payload",
    });
  });
});
