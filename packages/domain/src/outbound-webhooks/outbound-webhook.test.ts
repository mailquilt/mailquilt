import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  CreateOutboundWebhookInput,
  OutboundWebhookEvents,
  OutboundWebhookUrl,
  parseOutboundWebhookUrl,
} from "./outbound-webhook.ts";

describe(OutboundWebhookUrl, () => {
  it("accepts valid https URLs and normalizes port/path", () => {
    const parsed = parseOutboundWebhookUrl(
      "https://hooks.example.com/mailquilt?source=prod"
    );

    expect(parsed).toStrictEqual({
      hostname: "hooks.example.com",
      normalizedUrl: "https://hooks.example.com/mailquilt?source=prod",
      path: "/mailquilt?source=prod",
      port: 443,
    });

    const withPort = parseOutboundWebhookUrl("https://hooks.example.com:8443");

    expect(withPort).toStrictEqual({
      hostname: "hooks.example.com",
      normalizedUrl: "https://hooks.example.com:8443/",
      path: "/",
      port: 8443,
    });
  });

  it("rejects non-HTTPS URLs, embedded credentials, backslashes, and whitespace", () => {
    const invalid = [
      "http://hooks.example.com/webhook",
      "https://user:pass@hooks.example.com/webhook",
      "https://user@hooks.example.com/webhook",
      "ftp://hooks.example.com/webhook",
      "https://hooks.example.com\\evil",
      "https://hooks.example.com/path with spaces",
      "",
    ];

    for (const url of invalid) {
      expect(parseOutboundWebhookUrl(url)).toBeNull();
      expect(Schema.is(OutboundWebhookUrl)(url)).toBeFalsy();
    }
  });
});

describe(CreateOutboundWebhookInput, () => {
  it("rejects duplicate or empty event lists", () => {
    expect(Schema.is(OutboundWebhookEvents)([])).toBeFalsy();
    expect(
      Schema.is(OutboundWebhookEvents)(["contact.created", "contact.created"])
    ).toBeFalsy();
    expect(
      Schema.is(OutboundWebhookEvents)(["contact.created", "email.bounced"])
    ).toBeTruthy();

    const decoded = Schema.decodeUnknownSync(CreateOutboundWebhookInput)({
      description: "  CRM sync  ",
      events: ["contact.created", "transactional.sent"],
      url: "https://hooks.example.com/events",
    });

    expect(decoded.description).toBe("CRM sync");
    expect(decoded.events).toStrictEqual([
      "contact.created",
      "transactional.sent",
    ]);
  });

  it("accepts Wave 0 v0.14 outbound webhook events", () => {
    expect(
      Schema.is(OutboundWebhookEvents)([
        "contact.snoozed",
        "contact.sunsetted",
        "link_trigger.triggered",
      ])
    ).toBeTruthy();
  });
});
