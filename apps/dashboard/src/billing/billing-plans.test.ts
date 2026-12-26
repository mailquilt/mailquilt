import { DateTime } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  canExtendTrial,
  isSafeBillingRedirectUrl,
  navigateToBillingUrl,
  openBillingPortalUrl,
} from "./billing-plans.ts";
import { resolveUsageCta } from "./billing-usage.ts";
import { buildBillingAccount, buildBillingUsage } from "./test-billing.ts";

const setWindowLocation = (
  href: string,
  assign = vi.fn<(url: string | URL) => void>()
) => {
  const parsed = new URL(href);

  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      assign,
      hostname: parsed.hostname,
      href,
      protocol: parsed.protocol,
    },
  });

  return assign;
};

const JS_SCHEME_URL = `${"javascript"}:alert(1)`;

describe("billing redirect URL safety", () => {
  const originalLocation = window.location;
  const originalOpen = window.open;

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- restores window.open after simulating a popup blocker in happy-dom.
    Object.defineProperty(window, "open", {
      configurable: true,
      value: originalOpen,
    });
  });

  it.each([
    { expected: true, label: "https URL", url: "https://creem.io/checkout/1" },
    { expected: false, label: "http remote host", url: "http://evil.com/pay" },
    {
      expected: false,
      label: "javascript scheme",
      url: JS_SCHEME_URL,
    },
    { expected: false, label: "data URI", url: "data:text/html,<script>" },
    { expected: false, label: "protocol-relative URL", url: "//evil.com/pay" },
    { expected: false, label: "ftp scheme", url: "ftp://creem.io/checkout" },
    { expected: false, label: "malformed URL", url: "not a url" },
  ])("classifies $label as safe=$expected", ({ expected, url }) => {
    setWindowLocation("https://app.mailquilt.test/billing");
    expect(isSafeBillingRedirectUrl(url)).toBe(expected);
  });

  it("allows http://localhost only when already running on local HTTP", () => {
    setWindowLocation("http://localhost:3000/billing");
    expect(
      isSafeBillingRedirectUrl("http://localhost:4000/checkout")
    ).toBeTruthy();
    expect(
      isSafeBillingRedirectUrl("http://127.0.0.1:4000/checkout")
    ).toBeTruthy();

    setWindowLocation("https://app.mailquilt.test/billing");
    expect(
      isSafeBillingRedirectUrl("http://localhost:4000/checkout")
    ).toBeFalsy();
  });

  it("navigates on safe checkout URLs and rejects unsafe URLs", () => {
    const assign = setWindowLocation("https://app.mailquilt.test/billing");

    expect(navigateToBillingUrl(JS_SCHEME_URL)).toBeFalsy();
    expect(assign).not.toHaveBeenCalled();

    expect(navigateToBillingUrl("https://creem.io/checkout/abc")).toBeTruthy();
    expect(assign).toHaveBeenCalledWith("https://creem.io/checkout/abc");
  });

  it("opens portal URLs in a new tab and falls back to location.assign when popups are blocked", () => {
    const assign = setWindowLocation("https://app.mailquilt.test/billing");
    const openCalls: (string | URL | undefined)[][] = [];

    // oxlint-disable-next-line landmines-testing/no-test-doubles -- happy-dom has no API to simulate a blocked popup returning null.
    Object.defineProperty(window, "open", {
      configurable: true,
      value: (url?: string | URL, target?: string, features?: string) => {
        openCalls.push([url, target, features]);

        return null;
      },
    });

    const rejected = openBillingPortalUrl("http://evil.com/portal");
    const opened = openBillingPortalUrl("https://creem.io/portal/cust_1");

    expect({
      assignCalls: assign.mock.calls,
      openCalls,
      opened,
      rejected,
    }).toStrictEqual({
      assignCalls: [["https://creem.io/portal/cust_1"]],
      openCalls: [
        ["https://creem.io/portal/cust_1", "_blank", "noopener,noreferrer"],
      ],
      opened: true,
      rejected: false,
    });
  });
});

describe(canExtendTrial, () => {
  const nowMs = Date.parse("2026-12-23T00:00:00.000Z");

  const eligibleTrial = buildBillingAccount({
    deleteAfter: null,
    firstSendAt: null,
    hasProviderCustomer: false,
    hasProviderSubscription: false,
    isBillingAccountOwner: true,
    status: "trialing",
    trialEndsAt: DateTime.makeUnsafe("2026-12-24T00:00:00.000Z"),
    trialExtendedAt: null,
  });

  it.each([
    {
      account: eligibleTrial,
      expected: true,
      label: "eligible 0-send owner on active trial",
      role: "owner" as const,
    },
    {
      account: buildBillingAccount({
        ...eligibleTrial,
        deleteAfter: DateTime.makeUnsafe("2027-01-21T00:00:00.000Z"),
        status: "read_only",
        trialEndsAt: DateTime.makeUnsafe("2026-12-22T00:00:00.000Z"),
      }),
      expected: true,
      label: "eligible owner on expired trial read_only before deleteAfter",
      role: "owner" as const,
    },
    {
      account: buildBillingAccount({
        ...eligibleTrial,
        deleteAfter: DateTime.makeUnsafe("2026-12-22T00:00:00.000Z"),
        status: "read_only",
      }),
      expected: false,
      label: "expired trial read_only past deleteAfter",
      role: "owner" as const,
    },
    {
      account: buildBillingAccount({
        ...eligibleTrial,
        firstSendAt: DateTime.makeUnsafe("2026-12-12T00:00:00.000Z"),
      }),
      expected: false,
      label: "already sent first email",
      role: "owner" as const,
    },
    {
      account: buildBillingAccount({
        ...eligibleTrial,
        trialExtendedAt: DateTime.makeUnsafe("2026-12-20T00:00:00.000Z"),
      }),
      expected: false,
      label: "already extended once",
      role: "owner" as const,
    },
    {
      account: buildBillingAccount({
        ...eligibleTrial,
        hasProviderSubscription: true,
      }),
      expected: false,
      label: "has provider subscription",
      role: "owner" as const,
    },
    {
      account: buildBillingAccount({
        ...eligibleTrial,
        isBillingAccountOwner: false,
      }),
      expected: false,
      label: "org owner who does not own shared billing account",
      role: "owner" as const,
    },
    {
      account: eligibleTrial,
      expected: false,
      label: "member role",
      role: "member" as const,
    },
    {
      account: buildBillingAccount({ status: "active" }),
      expected: false,
      label: "active paid plan",
      role: "owner" as const,
    },
  ])("returns $expected for $label", ({ account, expected, role }) => {
    expect(canExtendTrial(account, role, nowMs)).toBe(expected);
  });
});

describe(resolveUsageCta, () => {
  const usage = buildBillingUsage();

  it.each([
    {
      account: buildBillingAccount(),
      expected: { kind: "review-billing", label: "Review billing" },
      isOwner: false,
      label: "non-owner always gets Review billing",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({
        highVolumeVerifiedAt: DateTime.makeUnsafe("2026-12-05T00:00:00.000Z"),
        plan: "agency",
      }),
      expected: { kind: "review-billing", label: "Review billing" },
      isOwner: true,
      label: "organization-scoped Agency cap always gets Review billing",
      scope: "organization" as const,
    },
    {
      account: buildBillingAccount({ status: "trialing" }),
      expected: { kind: "choose-trial-plan", label: "Choose a plan" },
      isOwner: true,
      label: "trialing owner",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({ status: "beta" }),
      expected: { kind: "choose-paid-plan", label: "Choose a paid plan" },
      isOwner: true,
      label: "beta owner",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({ plan: "starter", status: "active" }),
      expected: { kind: "upgrade-to-pro", label: "Upgrade to Pro" },
      isOwner: true,
      label: "active Starter owner",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({ plan: "pro", status: "active" }),
      expected: { kind: "add-burst-block", label: "Add +1M burst" },
      isOwner: true,
      label: "active Pro owner under 10M self-serve cap",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({
        extraBurstBlocks: 9,
        highVolumeVerifiedAt: null,
        monthlySendLimit: 10_000_000,
        plan: "pro",
        status: "active",
      }),
      expected: {
        kind: "request-verification",
        label: "Request >10M verification",
      },
      isOwner: true,
      label: "unverified Pro owner at 10M cap",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({
        extraBurstBlocks: 0,
        highVolumeVerifiedAt: null,
        monthlySendLimit: 5_000_000,
        plan: "agency",
        status: "active",
      }),
      expected: { kind: "add-burst-block", label: "Add +1M burst" },
      isOwner: true,
      label: "unverified Agency owner under 10M self-serve cap",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({
        highVolumeVerifiedAt: DateTime.makeUnsafe("2026-12-05T00:00:00.000Z"),
        plan: "scale",
        status: "active",
      }),
      expected: { kind: "add-volume-block", label: "Add 10M block" },
      isOwner: true,
      label: "verified Scale owner",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({
        highVolumeVerificationRequestedAt: null,
        highVolumeVerifiedAt: null,
        plan: "scale",
        status: "active",
      }),
      expected: {
        kind: "request-verification",
        label: "Request >10M verification",
      },
      isOwner: true,
      label: "unverified Scale owner without request",
      scope: "account" as const,
    },
    {
      account: buildBillingAccount({
        highVolumeVerificationRequestedAt: DateTime.makeUnsafe(
          "2026-12-10T00:00:00.000Z"
        ),
        highVolumeVerifiedAt: null,
        plan: "scale",
        status: "active",
      }),
      expected: { kind: "review-billing", label: "Review billing" },
      isOwner: true,
      label: "unverified Scale owner with pending request",
      scope: "account" as const,
    },
  ])("resolves $label", ({ account, expected, isOwner, scope }) => {
    expect(
      resolveUsageCta({
        account,
        alert: { scope },
        isOwner,
        usage,
      })
    ).toStrictEqual(expected);
  });
});
