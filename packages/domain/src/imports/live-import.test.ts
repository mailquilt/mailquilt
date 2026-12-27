import { Redacted, Result, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  LiveImportListsInput,
  LiveImportPullInput,
  normalizeLiveImportSourceName,
  parseKitApiKey,
  parseListmonkBaseUrl,
  parseMailchimpApiKey,
} from "./live-import.ts";
import {
  buildPlatformDispositionIndex,
  resolvePlatformRowDisposition,
} from "./platform-import.ts";

const decodeListsInput = Schema.decodeUnknownResult(LiveImportListsInput);
const decodePullInput = Schema.decodeUnknownResult(LiveImportPullInput);

describe("live contact import domain schemas", () => {
  it("parses valid Mailchimp API keys and rejects spoofed datacenters or colons", () => {
    expect(parseMailchimpApiKey("  mc-00000000-US14  ")).toStrictEqual({
      apiKey: "mc-00000000-US14",
      datacenter: "us14",
      host: "us14.api.mailchimp.com",
    });

    const invalidKeys = [
      "",
      "no-datacenter",
      "00000000-us14.bad",
      "00000000-us14/aa",
      "00000000-us14@aa",
      "00000000-u",
      "00000000-aaaaaaaaa",
      "00000000:a-us14",
      "-us14",
      "00000000-",
      "0000 0000-us14",
    ];

    expect(invalidKeys.map(parseMailchimpApiKey)).toStrictEqual(
      invalidKeys.map(() => null)
    );
  });

  it("parses valid Kit v4 API keys and rejects whitespace or control chars", () => {
    expect([
      parseKitApiKey("  kit-00000000  "),
      parseKitApiKey(""),
      parseKitApiKey("bad key with space"),
      parseKitApiKey("bad\nkey"),
    ]).toStrictEqual(["kit-00000000", null, null, null]);
  });

  it("strictly enforces https:// listmonk base URLs without credentials or query strings", () => {
    expect(parseListmonkBaseUrl("https://lists.example.com/")).toStrictEqual({
      baseUrl: "https://lists.example.com",
      hostname: "lists.example.com",
      pathPrefix: "",
      port: 443,
    });

    expect(
      parseListmonkBaseUrl("https://lists.example.com:8443/listmonk///")
    ).toStrictEqual({
      baseUrl: "https://lists.example.com:8443/listmonk",
      hostname: "lists.example.com",
      pathPrefix: "/listmonk",
      port: 8443,
    });

    const invalidUrls = [
      "http://lists.example.com",
      "https://user:pass@lists.example.com",
      "https://lists.example.com?foo=bar",
      "https://lists.example.com#frag",
      "https://lists.example.com\\evil",
      "https://lists.example.com/path with spaces",
      "ftp://lists.example.com",
      "not-a-url",
    ];

    expect(invalidUrls.map(parseListmonkBaseUrl)).toStrictEqual(
      invalidUrls.map(() => null)
    );
  });

  it("decodes secrets as Redacted across all three platforms", () => {
    const mc = decodeListsInput({
      apiKey: "mc-00000000-us19",
      platform: "mailchimp",
    });

    const mcUnwrapped =
      Result.isSuccess(mc) && mc.success.platform === "mailchimp"
        ? {
            isRedacted: Redacted.isRedacted(mc.success.apiKey),
            value: Redacted.value(mc.success.apiKey),
          }
        : null;

    const kit = decodePullInput({
      apiKey: "kit-00000000",
      platform: "kit",
      sourceId: "tag:42",
      sourceName: "VIP",
    });

    const lm = decodePullInput({
      apiToken: "lm-00000000",
      baseUrl: "https://lists.example.com",
      platform: "listmonk",
      sourceId: "7",
      username: "api-user",
    });

    const badKitSource = decodePullInput({
      apiKey: "kit-00000000",
      platform: "kit",
      sourceId: "../admin",
    });

    const badLmUser = decodePullInput({
      apiToken: "lm-00000000",
      baseUrl: "https://lists.example.com",
      platform: "listmonk",
      sourceId: "all",
      username: "bad:colon",
    });

    expect({
      badKitFailed: Result.isFailure(badKitSource),
      badLmFailed: Result.isFailure(badLmUser),
      kitOk: Result.isSuccess(kit),
      lmOk: Result.isSuccess(lm),
      mcUnwrapped,
    }).toStrictEqual({
      badKitFailed: true,
      badLmFailed: true,
      kitOk: true,
      lmOk: true,
      mcUnwrapped: {
        isRedacted: true,
        value: "mc-00000000-us19",
      },
    });
  });

  it("maps Mailchimp, Kit, and listmonk unconfirmed and non-subscribed statuses to non_subscribed", () => {
    const mcIndex = buildPlatformDispositionIndex(["Email Address", "status"]);
    const kitIndex = buildPlatformDispositionIndex(["email", "status"]);
    const lmIndex = buildPlatformDispositionIndex(["email", "status"]);

    expect([
      resolvePlatformRowDisposition(
        "mailchimp",
        mcIndex,
        ["pending@example.com", "pending"],
        null,
        "mailchimp-audience.csv"
      ),
      resolvePlatformRowDisposition(
        "mailchimp",
        mcIndex,
        ["tx@example.com", "transactional"],
        null,
        "mailchimp-audience.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIndex,
        ["a@example.com", "non-subscribed"],
        null,
        "kit-all.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIndex,
        ["b@example.com", "non_subscribed"],
        null,
        "kit-all.csv"
      ),
      resolvePlatformRowDisposition(
        "kit",
        kitIndex,
        ["c@example.com", "unconfirmed"],
        null,
        "kit-all.csv"
      ),
      resolvePlatformRowDisposition(
        "listmonk",
        lmIndex,
        ["d@example.com", "unconfirmed"],
        null,
        "listmonk-all.csv"
      ),
      resolvePlatformRowDisposition(
        "listmonk",
        lmIndex,
        ["e@example.com", "non-subscribed"],
        null,
        "listmonk-all.csv"
      ),
      resolvePlatformRowDisposition(
        "listmonk",
        lmIndex,
        ["f@example.com", "non_subscribed"],
        null,
        "listmonk-all.csv"
      ),
    ]).toStrictEqual([
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
      "non_subscribed",
    ]);
  });

  it("clamps and strips NUL bytes when normalizing remote source names", () => {
    const overlong = `  ${"a".repeat(120)}\0${"b".repeat(120)}  `;
    const normalized = normalizeLiveImportSourceName(overlong);

    expect(normalized).toHaveLength(200);
    expect(normalized).not.toContain("\0");
    expect(normalizeLiveImportSourceName("  \0  ")).toBe("");
  });

  it("strips IPv6 brackets from parsed listmonk hostnames while preserving URL origin", () => {
    expect(
      parseListmonkBaseUrl("https://[2606:4700::1]:8443/lm/")
    ).toStrictEqual({
      baseUrl: "https://[2606:4700::1]:8443/lm",
      hostname: "2606:4700::1",
      pathPrefix: "/lm",
      port: 8443,
    });
  });
});
