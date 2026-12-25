import { IncomingWebhook } from "@repo/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  defaultHeaderPlaceholder,
  describeWebhookMapping,
  formatPayloadBytes,
  supportsCustomAuthHeader,
  validateIncomingWebhookAuthHeader,
  validateIncomingWebhookEventName,
  validateIncomingWebhookName,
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
    mapping: {
      customFields: {},
      dynamicTagPath: null,
      emailPath: null,
      event: null,
      listId: null,
      tagIds: [],
    },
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

  it("validates custom signature header names for allowed characters and max length", () => {
    expect(validateIncomingWebhookAuthHeader("X-Custom-Sig-256")).toStrictEqual(
      {
        ok: true,
        value: "X-Custom-Sig-256",
      }
    );
    expect(validateIncomingWebhookAuthHeader("bad header!")).toStrictEqual({
      error: "Header names can contain only letters, numbers, and hyphens.",
      ok: false,
    });
    expect(
      validateIncomingWebhookAuthHeader(`X-${"A".repeat(64)}`)
    ).toStrictEqual({
      error: "Use at most 64 characters.",
      ok: false,
    });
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
    }).toStrictEqual({
      calcomCustom: false,
      customHmac: true,
      customPlaceholder: "X-Webhook-Signature",
      kb: "1.5 KB",
      sharedSecret: true,
      sharedSecretPlaceholder: "X-Mailquilt-Secret",
      smallBytes: "512 B",
    });
  });

  it("summarizes unmapped, list/event, custom-field, tag, and bare contact mappings", () => {
    const listNames = new Map([
      ["lst_01h455vb4pex5vsknk084sn02q", "Wholesale waitlist"],
    ]);

    expect({
      bare: describeWebhookMapping(
        makeWebhook({
          mapping: {
            customFields: {},
            dynamicTagPath: null,
            emailPath: "email",
            event: null,
            listId: null,
            tagIds: [],
          },
        }),
        listNames
      ),
      customFields: describeWebhookMapping(
        makeWebhook({
          mapping: {
            customFields: { city: "address.city" },
            dynamicTagPath: null,
            emailPath: "email",
            event: null,
            listId: null,
            tagIds: [],
          },
        }),
        listNames
      ),
      listAndEvent: describeWebhookMapping(
        makeWebhook({
          mapping: {
            customFields: {},
            dynamicTagPath: null,
            emailPath: "email",
            event: { name: "booking_confirmed", properties: {} },
            listId: "lst_01h455vb4pex5vsknk084sn02q",
            tagIds: [],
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
            customFields: {},
            dynamicTagPath: "tags",
            emailPath: "email",
            event: null,
            listId: null,
            tagIds: [],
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
      samplesWaiting: "2 samples captured, email field not mapped yet",
      tagsOnly: "Updates contacts and applies tags",
      waiting: "Waiting for a sample payload",
    });
  });
});
