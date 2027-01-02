import { Toasty } from "@cloudflare/kumo";
import type { InstanceBillingAccount } from "@repo/domain";
import {
  SetBillingAccountBetaInput,
  SetBillingAccountHighVolumeVerificationInput,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { DateTime } from "effect";
import { Deferred, Effect, Exit, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { InstanceSettingsPage } from "./instance-settings-page.tsx";

const SETTINGS_RESPONSE = {
  imageStorage: "none",
  pendingLocalStorageSync: false,
  signUp: "open",
  systemMailer: {
    from: { email: "accounts@example.com", name: "Mailquilt" },
    provider: "smtp",
    signsIn: true,
    smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
    source: "settings",
  },
  telemetry: { enabled: true, source: "settings" },
} as const;

const ACCOUNTS = [
  {
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: "2026-11-01T00:00:00.000Z",
    deleteAfter: null,
    extraBurstBlocks: 0,
    extraOrganizations: 5,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: null,
    highVolumeVerificationRequestedAt: "2026-12-19T00:00:00.000Z",
    highVolumeVerifiedAt: null,
    id: "bac_01jq8m4k9v2x7m3n5p8q1r2s3a",
    monthlyAllowance: 10_000_000,
    monthlySendLimit: 10_000_000,
    organizationCount: 10,
    organizationLimit: 10,
    ownerEmail: "maya@northstar.studio",
    ownerUserId: "usr_01jq8m4k9v2x7m3n5p8q1r2s3a",
    perOrganizationMonthlySendLimit: 1_000_000,
    plan: "agency",
    provider: "creem",
    providerCustomerId: "cust_1",
    providerSubscriptionId: "sub_1",
    readOnlySince: null,
    sentCount: 8_420_000,
    status: "active",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: "2026-12-10T00:00:00.000Z",
  },
  {
    betaMonthlyLimit: 2_500_000,
    billingInterval: "monthly",
    createdAt: "2026-11-05T00:00:00.000Z",
    deleteAfter: null,
    extraBurstBlocks: 0,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: null,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: "bac_01jq7r2n5w8p7m3n5p8q1r2s3b",
    monthlyAllowance: 2_500_000,
    monthlySendLimit: 2_500_000,
    organizationCount: 1,
    organizationLimit: 1,
    ownerEmail: "dev@kestrellabs.io",
    ownerUserId: "usr_01jq7r2n5w8p7m3n5p8q1r2s3b",
    perOrganizationMonthlySendLimit: null,
    plan: "pro",
    provider: "creem",
    providerCustomerId: null,
    providerSubscriptionId: null,
    readOnlySince: null,
    sentCount: 0,
    status: "beta",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: "2026-12-12T00:00:00.000Z",
  },
  {
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: "2026-11-10T00:00:00.000Z",
    deleteAfter: null,
    extraBurstBlocks: 0,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: "2026-12-23T00:00:00.000Z",
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: "bac_01jq6c9t1m4h7m3n5p8q1r2s3c",
    monthlyAllowance: 1_000_000,
    monthlySendLimit: 1_000_000,
    organizationCount: 1,
    organizationLimit: 1,
    ownerEmail: "samira@fernhillcoffee.com",
    ownerUserId: "usr_01jq6c9t1m4h7m3n5p8q1r2s3c",
    perOrganizationMonthlySendLimit: null,
    plan: "pro",
    provider: "creem",
    providerCustomerId: "cust_3",
    providerSubscriptionId: "sub_3",
    readOnlySince: null,
    sentCount: 0,
    status: "past_due",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: "2026-12-16T00:00:00.000Z",
  },
] as const;

const renderInstancePage = () => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/instance"] }),
    routeTree: root.addChildren([
      createRoute({
        component: InstanceSettingsPage,
        getParentRoute: () => root,
        path: "/instance",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <Toasty>
        <RouterProvider router={router} />
      </Toasty>
    </QueryClientProvider>
  );
};

const instanceStatus = (hosted: boolean) => ({
  hosted,
  imageUploadsEnabled: false,
  magicLinkEnabled: hosted,
  setUp: true,
  signUp: hosted ? "open" : "invite-only",
  socialProviders: { github: false, google: false },
  publicPagesOrigin: null,
  telemetryEnvDisabled: false,
  securityLogRetentionDays: 365,
  trackingCnameTarget: null,
  authCaptchaProvider: "none",
  hcaptchaSiteKey: null,
  turnstileSiteKey: null,
});

const makeSignal = <T,>() => {
  const deferred = Deferred.makeUnsafe<T>();

  return {
    promise: Effect.runPromise(Deferred.await(deferred)),
    resolve: (value: T) => {
      Deferred.doneUnsafe(deferred, Exit.succeed(value));
    },
  };
};

type InstanceBillingAccountJson = {
  readonly [
    K in keyof typeof InstanceBillingAccount.Encoded
  ]: (typeof InstanceBillingAccount.Encoded)[K] extends infer V
    ? V extends DateTime.Utc
      ? string
      : V
    : never;
};

const billingAccountsPageResponse = (
  accounts: readonly InstanceBillingAccountJson[],
  requestUrl: string,
  pageSize = 10
) => {
  const url = new URL(requestUrl);
  const status = url.searchParams.get("status");
  const q = url.searchParams.get("q")?.trim().toLowerCase() ?? "";
  const after = url.searchParams.get("after");
  const before = url.searchParams.get("before");

  const matching = accounts.filter((account) => {
    if (status === "verification_requested") {
      if (
        account.highVolumeVerificationRequestedAt === null ||
        account.highVolumeVerifiedAt !== null
      ) {
        return false;
      }
    } else if (status !== null && account.status !== status) {
      return false;
    }

    if (q === "") {
      return true;
    }

    const emailMatch = account.ownerEmail?.toLowerCase().includes(q) ?? false;
    const idMatch = account.id.toLowerCase().includes(q);

    const statusLabels = {
      active: ["active"],
      beta: ["beta"],
      past_due: ["past due", "past_due"],
      read_only: ["read-only", "read only", "read_only"],
      trialing: ["trial", "trialing"],
    };

    const statusMatch = statusLabels[account.status].some((label) =>
      label.includes(q)
    );

    const verificationMatch =
      account.highVolumeVerificationRequestedAt !== null &&
      account.highVolumeVerifiedAt === null &&
      "verification requested".includes(q);

    return emailMatch || idMatch || statusMatch || verificationMatch;
  });

  let start = 0;

  if (after !== null) {
    const idx = matching.findIndex((item) => item.id === after);

    start = idx === -1 ? 0 : idx + 1;
  } else if (before !== null) {
    const idx = matching.findIndex((item) => item.id === before);

    start = idx === -1 ? 0 : Math.max(0, idx - pageSize);
  }

  const pageItems = matching.slice(start, start + pageSize);

  return {
    accounts: pageItems,
    next:
      start + pageItems.length < matching.length
        ? (pageItems.at(-1)?.id ?? null)
        : null,
    previous: start > 0 ? (pageItems[0]?.id ?? null) : null,
    start,
    total: matching.length,
    totalCapped: false,
  };
};

const hostedHandlers = (
  accounts: readonly InstanceBillingAccountJson[] = ACCOUNTS
) => [
  http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
  http.get("*/api/instance/settings", () =>
    HttpResponse.json(SETTINGS_RESPONSE)
  ),
  http.get("*/api/instance/organizations", () => HttpResponse.json([])),
  http.get("*/api/instance/billing-accounts", ({ request }) =>
    HttpResponse.json(billingAccountsPageResponse(accounts, request.url))
  ),
];

const PAGED_ACCOUNTS = Array.from({ length: 11 }, (_, idx) => ({
  ...ACCOUNTS[0],
  id: `bac_01jq8m4k9v2x7m3n5p8q1r2s${String(idx).padStart(2, "0")}`,
  ownerEmail: `owner${idx + 1}@example.com`,
}));

describe("Instance Settings Billing accounts", () => {
  it("completely hides Billing accounts on self-hosted installs without requesting /instance/billing-accounts", async () => {
    let billingAccountRequests = 0;

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(instanceStatus(false))
      ),
      http.get("*/api/instance/settings", () =>
        HttpResponse.json(SETTINGS_RESPONSE)
      ),
      http.get("*/api/instance/organizations", () => HttpResponse.json([])),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: null,
          releaseUrl: null,
          updateAvailable: false,
        })
      ),
      http.get("*/api/instance/billing-accounts", () => {
        billingAccountRequests += 1;

        return HttpResponse.json({
          accounts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
          totalCapped: false,
        });
      })
    );

    renderInstancePage();

    await expect(
      screen.findByRole("region", { name: "Organizations 0" })
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("region", { name: /Billing accounts/u })
    ).toBeNull();
    expect(billingAccountRequests).toBe(0);
  });

  it("shows LoadFailed instead of silently omitting Billing accounts when /api/instance fails", async () => {
    let failing = true;

    server.use(
      http.get("*/api/instance", () => {
        if (failing) {
          return HttpResponse.error();
        }

        return HttpResponse.json(instanceStatus(true));
      }),
      http.get("*/api/instance/settings", () =>
        HttpResponse.json(SETTINGS_RESPONSE)
      ),
      http.get("*/api/instance/organizations", () => HttpResponse.json([])),
      http.get("*/api/instance/billing-accounts", ({ request }) =>
        HttpResponse.json(billingAccountsPageResponse(ACCOUNTS, request.url))
      )
    );

    renderInstancePage();

    const retryButton = await screen.findByRole("button", {
      name: "Try again",
    });

    failing = false;
    fireEvent.click(retryButton);

    await expect(
      screen.findByRole("region", { name: "Billing accounts 3" })
    ).resolves.toBeDefined();
  });

  it("toggles >10M high-volume verification using a WCAG 2.5.3 matching switch label", async () => {
    const accounts = ACCOUNTS.map((item) => ({ ...item }));
    const toggled = makeSignal<unknown>();

    server.use(
      ...hostedHandlers(accounts),
      http.put(
        "*/api/instance/billing-accounts/:billingAccountId/high-volume-verification",
        async ({ params, request }) => {
          const body = Schema.decodeUnknownSync(
            SetBillingAccountHighVolumeVerificationInput
          )(await request.json());

          toggled.resolve({ id: params.billingAccountId, ...body });
          const target = accounts.find((a) => a.id === params.billingAccountId);

          if (!target) {
            return HttpResponse.json(
              { _tag: "BillingAccountNotFound" },
              { status: 404 }
            );
          }

          return HttpResponse.json({
            ...target,
            highVolumeVerifiedAt: body.verified
              ? "2026-12-20T00:00:00.000Z"
              : null,
          });
        }
      )
    );

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 3",
    });

    fireEvent.click(
      within(section).getByRole("switch", {
        name: ">10M verified for maya@northstar.studio",
      })
    );

    await expect(toggled.promise).resolves.toStrictEqual({
      id: ACCOUNTS[0].id,
      verified: true,
    });
    await expect(
      screen.findByText("Approved >10M volume for maya@northstar.studio")
    ).resolves.toBeDefined();
  });

  it("searches billing accounts and restores focus to search when clearing filters", async () => {
    server.use(...hostedHandlers());

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 3",
    });

    const searchInput = within(section).getByRole("searchbox", {
      name: "Search billing accounts",
    });

    fireEvent.change(searchInput, { target: { value: "kestrel" } });
    fireEvent.submit(searchInput);
    await expect
      .poll(() => section.textContent)
      .not.toContain("maya@northstar.studio");
    expect(section.textContent).toContain("dev@kestrellabs.io");

    fireEvent.change(searchInput, { target: { value: "nonexistent" } });
    fireEvent.submit(searchInput);
    fireEvent.click(
      await within(section).findByRole("button", { name: "Clear filters" })
    );

    expect(document.activeElement).toBe(searchInput);
    await expect
      .poll(() => section.textContent)
      .toContain("maya@northstar.studio");
  });

  it("moves focus to the beta limit input and announces an error on invalid submission", async () => {
    server.use(...hostedHandlers());

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 3",
    });

    fireEvent.click(
      within(section).getByRole("button", {
        name: "Manage dev@kestrellabs.io",
      })
    );

    const limitInput = within(section).getByLabelText(
      "Beta monthly send limit"
    );

    fireEvent.change(limitInput, { target: { value: "not-a-number" } });
    fireEvent.click(
      within(section).getByRole("button", { name: "Save limit" })
    );

    await expect(within(section).findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "Enter a whole number between 1 and 1,000,000,000, or leave blank."
    );
    expect(document.activeElement).toBe(limitInput);
  });

  it("hands focus to the opposite arrow when reaching the first or last billing accounts page", async () => {
    server.use(...hostedHandlers(PAGED_ACCOUNTS));

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 11",
    });

    const nextButton = within(section).getByRole("button", {
      name: "Next billing accounts page",
    });

    const prevButton = within(section).getByRole("button", {
      name: "Previous billing accounts page",
    });

    nextButton.focus();
    fireEvent.click(nextButton);
    await expect.poll(() => document.activeElement).toBe(prevButton);

    fireEvent.click(prevButton);
    await expect.poll(() => document.activeElement).toBe(nextButton);
  });

  it("saves a beta monthly send limit and confirms ending beta access via ActionDialog", async () => {
    const accounts = ACCOUNTS.map((item) => ({ ...item }));
    const savedLimit = makeSignal<unknown>();
    const endedBeta = makeSignal<unknown>();

    server.use(
      ...hostedHandlers(accounts),
      http.put(
        "*/api/instance/billing-accounts/:billingAccountId/beta",
        async ({ params, request }) => {
          const body = Schema.decodeUnknownSync(SetBillingAccountBetaInput)(
            await request.json()
          );

          const payload = { id: params.billingAccountId, ...body };

          if (body.enabled) {
            savedLimit.resolve(payload);
          } else {
            endedBeta.resolve(payload);
          }

          const target = accounts.find((a) => a.id === params.billingAccountId);

          if (!target) {
            return HttpResponse.json(
              { _tag: "BillingAccountNotFound" },
              { status: 404 }
            );
          }

          return HttpResponse.json({
            ...target,
            betaMonthlyLimit: body.enabled ? body.betaMonthlyLimit : null,
            monthlyAllowance: body.enabled
              ? (body.betaMonthlyLimit ?? 1_000_000)
              : 1_000_000,
            monthlySendLimit: body.enabled
              ? (body.betaMonthlyLimit ?? 1_000_000)
              : 1_000_000,
            status: body.enabled ? "beta" : "active",
          });
        }
      )
    );

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 3",
    });

    fireEvent.click(
      within(section).getByRole("button", {
        name: "Manage dev@kestrellabs.io",
      })
    );

    fireEvent.change(
      within(section).getByLabelText("Beta monthly send limit"),
      { target: { value: "5,000,000" } }
    );
    fireEvent.click(
      within(section).getByRole("button", { name: "Save limit" })
    );

    await expect(savedLimit.promise).resolves.toStrictEqual({
      betaMonthlyLimit: 5_000_000,
      enabled: true,
      id: ACCOUNTS[1].id,
    });

    fireEvent.click(
      await within(section).findByRole("button", {
        name: "Manage dev@kestrellabs.io",
      })
    );
    fireEvent.click(
      within(section).getByRole("button", { name: "End beta access" })
    );

    const confirmDialog = await screen.findByRole("alertdialog", {
      name: "End beta access",
    });

    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "End beta access" })
    );

    await expect(endedBeta.promise).resolves.toStrictEqual({
      betaMonthlyLimit: null,
      enabled: false,
      id: ACCOUNTS[1].id,
    });
  });

  it("displays current-period usage counts, Verification requested badge, and filters by Verification requested", async () => {
    server.use(...hostedHandlers());

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 3",
    });

    expect(section.textContent).toContain("8,420,000 / 10,000,000 sent");
    expect(within(section).getByText("Verification requested")).toBeDefined();

    const trigger = within(section).getByRole("combobox", {
      name: "Filter by status",
    });

    fireEvent.click(trigger);

    const option = await screen.findByRole("option", {
      name: "Verification requested",
    });

    fireEvent.pointerDown(option);
    fireEvent.mouseUp(option);
    fireEvent.click(option);

    await expect
      .poll(() => section.textContent)
      .not.toContain("dev@kestrellabs.io");
    expect(section.textContent).toContain("maya@northstar.studio");
    expect(section.textContent).not.toContain("samira@fernhillcoffee.com");
  });

  it("confirms revoking active >10M verification via destructive ActionDialog and restores focus on cancel", async () => {
    const accounts = ACCOUNTS.map((item) =>
      item.id === ACCOUNTS[0].id
        ? { ...item, highVolumeVerifiedAt: "2026-12-20T00:00:00.000Z" }
        : { ...item }
    );

    const calls: unknown[] = [];

    server.use(
      ...hostedHandlers(accounts),
      http.put(
        "*/api/instance/billing-accounts/:billingAccountId/high-volume-verification",
        async ({ params, request }) => {
          const body = Schema.decodeUnknownSync(
            SetBillingAccountHighVolumeVerificationInput
          )(await request.json());

          calls.push({ id: params.billingAccountId, ...body });

          return HttpResponse.json({
            ...accounts[0],
            highVolumeVerifiedAt: body.verified
              ? "2026-12-20T00:00:00.000Z"
              : null,
          });
        }
      )
    );

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 3",
    });

    const toggle = within(section).getByRole("switch", {
      name: ">10M verified for maya@northstar.studio",
    });

    toggle.focus();
    fireEvent.click(toggle);

    const dialog = await screen.findByRole("alertdialog", {
      name: "Remove >10M verification?",
    });

    expect(calls).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await expect
      .poll(() =>
        screen.queryByRole("alertdialog", {
          name: "Remove >10M verification?",
        })
      )
      .toBeNull();
    expect(calls).toHaveLength(0);
    await expect.poll(() => document.activeElement).toBe(toggle);

    fireEvent.click(toggle);

    const reopen = await screen.findByRole("alertdialog", {
      name: "Remove >10M verification?",
    });

    fireEvent.click(
      within(reopen).getByRole("button", { name: "Remove verification" })
    );

    await expect
      .poll(() => calls)
      .toStrictEqual([{ id: ACCOUNTS[0].id, verified: false }]);
    await expect(
      screen.findByText("Removed >10M verification for maya@northstar.studio")
    ).resolves.toBeDefined();
  });

  it("declines a pending >10M verification request via destructive ActionDialog", async () => {
    const declined = makeSignal<unknown>();

    server.use(
      ...hostedHandlers(),
      http.put(
        "*/api/instance/billing-accounts/:billingAccountId/high-volume-verification",
        async ({ params, request }) => {
          const body = Schema.decodeUnknownSync(
            SetBillingAccountHighVolumeVerificationInput
          )(await request.json());

          declined.resolve({ id: params.billingAccountId, ...body });

          return HttpResponse.json({
            ...ACCOUNTS[0],
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
          });
        }
      )
    );

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 3",
    });

    fireEvent.click(
      within(section).getByRole("button", {
        name: "Decline >10M verification request for maya@northstar.studio",
      })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Decline >10M verification request?",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Decline request" })
    );

    await expect(declined.promise).resolves.toStrictEqual({
      id: ACCOUNTS[0].id,
      verified: false,
    });
    await expect(
      screen.findByText(
        "Declined >10M verification request for maya@northstar.studio"
      )
    ).resolves.toBeDefined();
  });

  it("labels expired cardless trials as Trial (expired) instead of Pro", async () => {
    const expiredTrial = {
      ...ACCOUNTS[0],
      plan: "pro" as const,
      providerSubscriptionId: null,
      status: "read_only" as const,
      trialEndsAt: "2026-11-10T00:00:00.000Z",
    };

    server.use(...hostedHandlers([expiredTrial]));

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 1",
    });

    expect(section.textContent).toContain("Trial (expired)");
    expect(section.textContent).not.toContain("Pro,");
  });

  it("sets aria-busy via transitioning and preserves row errors across concurrent >10M toggles", async () => {
    const first = makeSignal<Response>();
    const second = makeSignal<Response>();

    const firstAccount = {
      ...ACCOUNTS[0],
      highVolumeVerifiedAt: null,
    };

    const secondAccount = {
      ...ACCOUNTS[1],
      highVolumeVerifiedAt: null,
    };

    server.use(
      ...hostedHandlers([firstAccount, secondAccount]),
      http.put(
        "*/api/instance/billing-accounts/:billingAccountId/high-volume-verification",
        ({ params }) =>
          params.billingAccountId === firstAccount.id
            ? first.promise
            : second.promise
      )
    );

    renderInstancePage();

    const section = await screen.findByRole("region", {
      name: "Billing accounts 2",
    });

    const firstSwitch = within(section).getByRole("switch", {
      name: `>10M verified for ${firstAccount.ownerEmail}`,
    });

    const secondSwitch = within(section).getByRole("switch", {
      name: `>10M verified for ${secondAccount.ownerEmail}`,
    });

    fireEvent.click(firstSwitch);
    await expect.poll(() => firstSwitch.getAttribute("aria-busy")).toBe("true");
    expect(secondSwitch.getAttribute("aria-busy")).toBeNull();

    fireEvent.click(secondSwitch);
    await expect
      .poll(() => secondSwitch.getAttribute("aria-busy"))
      .toBe("true");

    first.resolve(
      HttpResponse.json({ message: "Server unavailable" }, { status: 503 })
    );

    await screen.findByText(
      "Mailquilt couldn’t update high-volume verification. Check your connection, then try again."
    );
    expect(
      screen.getByText(`Couldn’t verify ${firstAccount.ownerEmail}`)
    ).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();

    second.resolve(
      HttpResponse.json({
        ...secondAccount,
        highVolumeVerifiedAt: "2026-12-01T00:00:00.000Z",
      })
    );

    await screen.findByText(
      `Approved >10M volume for ${secondAccount.ownerEmail}`
    );
    expect(
      screen.getByText(
        "Mailquilt couldn’t update high-volume verification. Check your connection, then try again."
      )
    ).toBeDefined();
  });
});
