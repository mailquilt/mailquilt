import { describe, expect, it } from "vitest";

import {
  buildPlatformDispositionIndex,
  resolvePlatformRowDisposition,
} from "./platform-import.ts";

describe("platform import fail-closed disposition rules", () => {
  it("fails closed on blank or unknown statuses for Mailchimp, Kit, and listmonk", () => {
    const mcIdx = buildPlatformDispositionIndex(["email", "status"]);
    const kitIdx = buildPlatformDispositionIndex(["email", "status"]);
    const lmIdx = buildPlatformDispositionIndex(["email", "status"]);

    expect([
      resolvePlatformRowDisposition(
        "mailchimp",
        mcIdx,
        ["a@example.com", "subscribed"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "mailchimp",
        mcIdx,
        ["b@example.com", ""],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "mailchimp",
        mcIdx,
        ["c@example.com", "suppressed"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIdx,
        ["d@example.com", ""],
        null,
        "kit.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIdx,
        ["e@example.com", "pending"],
        null,
        "kit.csv"
      ),
      resolvePlatformRowDisposition(
        "listmonk",
        lmIdx,
        ["f@example.com", ""],
        null,
        "listmonk.csv"
      ),
      resolvePlatformRowDisposition(
        "listmonk",
        lmIdx,
        ["g@example.com", "pending"],
        null,
        "listmonk.csv"
      ),
    ]).toStrictEqual([
      "subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
    ]);
  });

  it("handles Beehiiv Reason columns, Brevo suppression columns, Klaviyo mixed consent arrays, and shared reason tokens", () => {
    const beehiivReasonIdx = buildPlatformDispositionIndex(["email", "Reason"]);

    const brevoSuppIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "SUPPRESSED",
      "LIST_SUPPRESSIONS",
      "UNSUBSCRIBE_REASON",
    ]);

    const brevoBlacklistIdx = buildPlatformDispositionIndex([
      "EMAIL",
      "BLACKLISTED",
    ]);

    const klaviyoConsentIdx = buildPlatformDispositionIndex([
      "Email",
      "Consent",
    ]);

    expect([
      resolvePlatformRowDisposition(
        "beehiiv",
        beehiivReasonIdx,
        ["spam@example.com", "SPAM_REPORT"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoSuppIdx,
        ["s@example.com", "fbl", "", ""],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoSuppIdx,
        ["u@example.com", "", "", "mailbox_not_found"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "brevo",
        brevoBlacklistIdx,
        ["b@example.com", "undeliverable"],
        null,
        "export.csv"
      ),
      resolvePlatformRowDisposition(
        "klaviyo",
        klaviyoConsentIdx,
        ["mixed@example.com", "['email', 'unsubscribed']"],
        null,
        "profiles.csv"
      ),
    ]).toStrictEqual([
      "complaint",
      "complaint",
      "hard_bounce",
      "hard_bounce",
      "unsubscribed",
    ]);
  });
});
