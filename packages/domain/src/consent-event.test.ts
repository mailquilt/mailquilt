import { describe, expect, it } from "vitest";

import {
  MAX_CONSENT_IP_LENGTH,
  MAX_CONSENT_USER_AGENT_LENGTH,
  normalizeConsentIp,
  scrubConsentUserAgent,
} from "./consent-event.ts";

describe(normalizeConsentIp, () => {
  it("returns null for missing or blank values and strips control characters", () => {
    expect({
      blank: normalizeConsentIp("   \r\n\t "),
      control: normalizeConsentIp("203.0.113.42\u0000\r\n"),
      ipv6: normalizeConsentIp("  2001:db8::1  "),
      missing: normalizeConsentIp(undefined),
      nullValue: normalizeConsentIp(null),
      overlong: normalizeConsentIp("a".repeat(MAX_CONSENT_IP_LENGTH + 20))
        ?.length,
    }).toStrictEqual({
      blank: null,
      control: "203.0.113.42",
      ipv6: "2001:db8::1",
      missing: null,
      nullValue: null,
      overlong: MAX_CONSENT_IP_LENGTH,
    });
  });
});

describe(scrubConsentUserAgent, () => {
  it("strips control characters, redacts sensitive tokens and emails, and truncates safely", () => {
    const dirty =
      "Mozilla/5.0\u0000\n (user@example.com; Bearer secret123; mq_abc123; https://alice:pass@proxy.example/?token=tok_xyz)";

    const scrubbed = scrubConsentUserAgent(dirty);

    expect(scrubbed).toBe(
      "Mozilla/5.0 ([redacted-email]; Bearer [redacted]; [redacted]; https://[redacted]@proxy.example/?token=[redacted])"
    );

    const longWithSurrogates = `${"A".repeat(MAX_CONSENT_USER_AGENT_LENGTH - 1)}😀tail`;
    const truncated = scrubConsentUserAgent(longWithSurrogates);

    expect({
      blank: scrubConsentUserAgent(" \t\u0000 "),
      length: truncated?.length,
      validUtf16: truncated !== null && !/[\uD800-\uDFFF]/u.test(truncated),
    }).toStrictEqual({
      blank: null,
      length: MAX_CONSENT_USER_AGENT_LENGTH - 1,
      validUtf16: true,
    });
  });
});
