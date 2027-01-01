import { LinkProvider, Toasty } from "@cloudflare/kumo";
import {
  CampaignIdSchema,
  Organization,
  OrganizationHealthDnsSummary,
  OrganizationHealthIspAnomaly,
  OrganizationHealthPausedCampaign,
  OrganizationHealthProviderSummary,
  OrganizationHealthRow,
  OrganizationIdSchema,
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
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { OrganizationsContext } from "../organizations/organizations.tsx";
import { ACME, BOLT } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { invalidateSiblingBillingQueries } from "./billing-api.ts";
import { OrganizationsHealthTab } from "./organizations-health-tab.tsx";
import {
  computeOrgQuotaMeter,
  countHealthBuckets,
  filterAndSortHealthOrganizations,
  formatPausedCampaignReason,
  resolveOrganizationHealthBadge,
  summarizeDnsIssuesKpi,
  summarizePausedCampaignsKpi,
  validateOrgQuotaForm,
} from "./organizations-health.ts";
import { BILLING_URL } from "./test-billing.ts";

const makeHealthRow = (
  overrides: Partial<
    ConstructorParameters<typeof OrganizationHealthRow>[0]
  > = {}
) =>
  new OrganizationHealthRow({
    bounced30d: 100,
    complained30d: 2,
    dns: new OrganizationHealthDnsSummary({
      dmarcFailingDomains: 0,
      failingDomains: 0,
      primaryIssueDomain: null,
      primaryIssueKind: null,
      status: "passing",
      totalDomains: 1,
      warningDomains: 0,
    }),
    hardBounced30d: 40,
    ispAnomalies: [],
    monthlyHardSendQuota: 50_000,
    monthlySentCount: 20_000,
    monthlySoftSendQuota: 40_000,
    organizationId: OrganizationIdSchema.make(BOLT.id),
    organizationName: "Bolt News",
    orgSoftQuotaAlertSentAt: null,
    pausedCampaigns: [],
    provider: new OrganizationHealthProviderSummary({
      primaryProvider: "ses",
      sesEnforcementStatus: "HEALTHY",
      sesTenantStatus: "ENABLED",
    }),
    role: "owner",
    sent30d: 20_000,
    suspended: false,
    ...overrides,
  });

const HEALTH_URL = `${BILLING_URL}/organizations-health`;

const SAMPLE_HEALTH_JSON = {
  billingAccountId: "bac_01jq8m4k9v2x7m3n5p8q1r2s3t",
  combinedAllowance: 500_000,
  combinedSentCount: 113_420,
  organizations: [
    {
      bounced30d: 270,
      complained30d: 14,
      dns: {
        dmarcFailingDomains: 0,
        failingDomains: 0,
        primaryIssueDomain: null,
        primaryIssueKind: null,
        status: "passing",
        totalDomains: 2,
        warningDomains: 0,
      },
      hardBounced30d: 90,
      ispAnomalies: [],
      monthlyHardSendQuota: 45_000,
      monthlySentCount: 45_000,
      monthlySoftSendQuota: 36_000,
      organizationId: BOLT.id,
      organizationName: "Harborlight Roasters",
      orgSoftQuotaAlertSentAt: "2026-12-12T00:00:00.000Z",
      pausedCampaigns: [],
      provider: {
        primaryProvider: "ses",
        sesEnforcementStatus: "HEALTHY",
        sesTenantStatus: "ENABLED",
      },
      role: "owner",
      sent30d: 45_000,
      suspended: false,
    },
    {
      bounced30d: 2668,
      complained30d: 123,
      dns: {
        dmarcFailingDomains: 1,
        failingDomains: 1,
        primaryIssueDomain: "meridian.example",
        primaryIssueKind: "dmarc-missing",
        status: "failing",
        totalDomains: 1,
        warningDomains: 0,
      },
      hardBounced30d: 2100,
      ispAnomalies: [
        {
          bounceDenominator: 20_000,
          complained: 20,
          complaintSpike: true,
          hardBounced: 1280,
          hardBounceSpike: true,
          provider: "outlook",
          sent: 20_000,
        },
      ],
      monthlyHardSendQuota: 80_000,
      monthlySentCount: 68_420,
      monthlySoftSendQuota: 65_000,
      organizationId: ACME.id,
      organizationName: "Meridian Lighting",
      orgSoftQuotaAlertSentAt: "2026-12-14T00:00:00.000Z",
      pausedCampaigns: [
        {
          id: "cmp_01jq8m4k9v2x7m3n5p8q1r2s3t",
          pauseDetail: "Complaint rate reached 0.18%",
          pauseReason: "complaint-rate",
          subject: "Winter catalog",
        },
      ],
      provider: {
        primaryProvider: "ses",
        sesEnforcementStatus: "HEALTHY",
        sesTenantStatus: "DISABLED",
      },
      role: "owner",
      sent30d: 68_420,
      suspended: false,
    },
  ],
  periodEnd: "2027-01-01T00:00:00.000Z",
  periodStart: "2026-12-01T00:00:00.000Z",
  plan: "agency",
  status: "active",
};

const BOLT_ORG = new Organization({
  ...BOLT,
  id: OrganizationIdSchema.make(BOLT.id),
});

const ACME_ORG = new Organization({
  ...ACME,
  id: OrganizationIdSchema.make(ACME.id),
});

const renderHealthTab = (
  choose: (organizationId: string) => void = vi.fn<
    (organizationId: string) => void
  >()
) => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/billing"] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => (
          <OrganizationsHealthTab
            organizationId={OrganizationIdSchema.make(BOLT.id)}
          />
        ),
        getParentRoute: () => root,
        path: "/billing",
      }),
    ]),
  });

  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <Toasty>
          <OrganizationsContext
            value={{
              acknowledgeFallback: vi.fn<() => void>(),
              active: BOLT_ORG,
              choose,
              clearChoice: vi.fn<() => void>(),
              fallbackNotice: null,
              organizations: [BOLT_ORG, ACME_ORG],
              retry: vi.fn<() => void>(),
              retrying: false,
              status: "ready",
              suppressFallback: vi.fn<(organizationId: string) => void>(),
            }}
          >
            <RouterProvider router={router} />
          </OrganizationsContext>
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe("organizations health pure helpers", () => {
  it("maps every Campaign pause reason to plain English without raw enum slugs", () => {
    expect({
      complaintRate: formatPausedCampaignReason("complaint-rate"),
      hardBounceRate: formatPausedCampaignReason("hard-bounce-rate"),
      manual: formatPausedCampaignReason("manual"),
      missing: formatPausedCampaignReason(null),
      sampleFailed: formatPausedCampaignReason("sample-failed"),
      sesTenantDisabled: formatPausedCampaignReason("ses-tenant-disabled"),
    }).toStrictEqual({
      complaintRate: "High complaints",
      hardBounceRate: "High hard bounces",
      manual: "Paused manually",
      missing: "Paused manually",
      sampleFailed: "Sample check failed",
      sesTenantDisabled: "SES tenant disabled",
    });
  });

  it("prioritizes badges, counts buckets, computes quota meters, and summarizes KPIs", () => {
    const healthy = makeHealthRow();

    const hardReached = makeHealthRow({
      monthlyHardSendQuota: 45_000,
      monthlySentCount: 45_000,
      monthlySoftSendQuota: 36_000,
      organizationId: OrganizationIdSchema.make(ACME.id),
      organizationName: "Acme",
    });

    const pausedWithDns = makeHealthRow({
      dns: new OrganizationHealthDnsSummary({
        dmarcFailingDomains: 1,
        failingDomains: 1,
        primaryIssueDomain: "paused.example",
        primaryIssueKind: "dmarc-missing",
        status: "failing",
        totalDomains: 1,
        warningDomains: 0,
      }),
      ispAnomalies: [
        new OrganizationHealthIspAnomaly({
          bounceDenominator: 1000,
          complained: 0,
          complaintSpike: false,
          hardBounced: 71,
          hardBounceSpike: true,
          provider: "yahoo",
          sent: 1000,
        }),
      ],
      monthlyHardSendQuota: null,
      monthlySentCount: 25_000,
      monthlySoftSendQuota: null,
      pausedCampaigns: [
        new OrganizationHealthPausedCampaign({
          id: CampaignIdSchema.make("cmp_01jq8m4k9v2x7m3n5p8q1r2s3t"),
          pauseDetail: "Complaint rate reached 0.12%",
          pauseReason: "complaint-rate",
          subject: "Promo",
        }),
      ],
    });

    const rows = [healthy, hardReached, pausedWithDns];

    expect({
      buckets: countHealthBuckets(rows),
      dnsKpi: summarizeDnsIssuesKpi(rows),
      hardBadge: resolveOrganizationHealthBadge(hardReached).label,
      hardMeter: computeOrgQuotaMeter(hardReached, 500_000),
      healthyBadge: resolveOrganizationHealthBadge(healthy).label,
      pausedBadge: resolveOrganizationHealthBadge(pausedWithDns),
      pausedKpi: summarizePausedCampaignsKpi(rows),
      quotaFiltered: filterAndSortHealthOrganizations(rows, {
        filter: "quota",
        search: "",
        sort: "attention",
      }).map((row) => row.organizationName),
      sharedMeter: computeOrgQuotaMeter(pausedWithDns, 500_000),
    }).toMatchObject({
      buckets: { all: 3, attention: 2, paused: 1, quota: 1 },
      dnsKpi: { detail: "DMARC failing on 1 domain", total: 1, urgent: true },
      hardBadge: "Hard quota reached",
      hardMeter: {
        caption: "Hard cap reached (45,000)",
        denominatorLabel: "45,000",
        percent: 100,
        tone: "danger",
      },
      healthyBadge: "Healthy",
      pausedBadge: {
        detail: "Missing p= record on paused.example",
        label: "DMARC failing",
        severity: "critical",
      },
      pausedKpi: { detail: "1 high complaints", total: 1, urgent: true },
      quotaFiltered: ["Acme"],
      sharedMeter: {
        caption: "No per-org cap",
        denominatorLabel: "500,000 shared pool",
        tone: "default",
      },
    });
  });

  it("validates SetOrgQuotaDialog form values through SetOrganizationSendQuotaInput", () => {
    expect(validateOrgQuotaForm("36,000", "45,000")).toMatchObject({
      ok: true,
      payload: { monthlyHardSendQuota: 45_000, monthlySoftSendQuota: 36_000 },
    });
    expect(validateOrgQuotaForm("", "")).toMatchObject({
      ok: true,
      payload: { monthlyHardSendQuota: null, monthlySoftSendQuota: null },
    });
    expect(validateOrgQuotaForm("60000", "45000")).toStrictEqual({
      hardError: null,
      ok: false,
      softError:
        "Soft alert threshold must be less than or equal to the hard send cap.",
    });
    expect(validateOrgQuotaForm("0", "")).toMatchObject({
      ok: false,
      softError: "Soft alert threshold must be between 1 and 1,000,000,000.",
    });
  });
});

describe(OrganizationsHealthTab, () => {
  it("renders multi-org health summary, ISP anomaly chips, SES status, plain-English pause reasons, filtering, and org switching", async () => {
    const choose = vi.fn<(organizationId: string) => void>();

    server.use(
      http.get(HEALTH_URL, () => HttpResponse.json(SAMPLE_HEALTH_JSON))
    );

    renderHealthTab(choose);

    const table = await screen.findByRole("table", {
      name: "Organizations health",
    });

    const columnHeaders = within(table)
      .getAllByRole("columnheader")
      .map((header) => header.textContent);

    expect({
      columnHeaders,
      dnsPassing: Boolean(within(table).getByText("DNS passing")),
      harborlight: Boolean(within(table).getByText("Harborlight Roasters")),
      hardQuota: Boolean(within(table).getByText("Hard quota reached")),
      highComplaints: Boolean(within(table).getByText("High complaints")),
      meridian: Boolean(within(table).getByText("Meridian Lighting")),
      noRawSlug: screen.queryByText("complaint-rate") === null,
      noRedundantSubtitle:
        screen.queryByText(/Visible only to the billing account owner/iu) ===
        null,
      outlookChip: Boolean(within(table).getByText("Outlook 6.4% bounce")),
      sesDisabled: Boolean(within(table).getByText("SES: Disabled")),
    }).toStrictEqual({
      columnHeaders: [
        "Organization",
        "Deliverability (30d)",
        "Health & DNS",
        "Monthly quota",
        "Actions",
      ],
      dnsPassing: true,
      harborlight: true,
      hardQuota: true,
      highComplaints: true,
      meridian: true,
      noRawSlug: true,
      noRedundantSubtitle: true,
      outlookChip: true,
      sesDisabled: true,
    });

    fireEvent.click(
      within(table).getByRole("button", { name: "Meridian Lighting" })
    );
    expect(choose).toHaveBeenCalledWith(ACME.id);

    fireEvent.change(screen.getByPlaceholderText("Search organizations"), {
      target: { value: "nonexistent" },
    });
    expect(
      screen.getByText("No organizations match “nonexistent”")
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(within(table).getByText("Harborlight Roasters")).toBeDefined();
  });

  it("validates soft <= hard inline in SetOrgQuotaDialog without duplicate alert banner and saves valid quotas", async () => {
    let savedPayload: {
      readonly monthlyHardSendQuota: number | null;
      readonly monthlySoftSendQuota: number | null;
    } | null = null;

    server.use(
      http.get(HEALTH_URL, () => HttpResponse.json(SAMPLE_HEALTH_JSON)),
      http.put(
        `${BILLING_URL}/organizations/${BOLT.id}/quota`,
        async ({ request }) => {
          // SAFETY: MSW handler decodes the JSON request sent by our own typed SetOrganizationSendQuota mutation.
          const body = (await request.json()) as {
            readonly monthlyHardSendQuota: number | null;
            readonly monthlySoftSendQuota: number | null;
          };

          savedPayload = body;

          return HttpResponse.json({
            monthlyHardSendQuota: body.monthlyHardSendQuota,
            monthlySoftSendQuota: body.monthlySoftSendQuota,
            organizationId: BOLT.id,
            orgSoftQuotaAlertSentAt: null,
          });
        }
      )
    );

    renderHealthTab();

    const table = await screen.findByRole("table", {
      name: "Organizations health",
    });

    const [firstButton] = within(table).getAllByRole("button", {
      name: "Set quota",
    });

    if (firstButton === undefined) {
      throw new Error("Expected Set quota button");
    }

    fireEvent.click(firstButton);

    const dialog = await screen.findByRole("dialog");

    expect({
      contextStrip: Boolean(
        within(dialog).getByText(
          "45,000 sent this month (386,580 of 500,000 left in Agency pool)"
        )
      ),
      hardHelper: Boolean(
        within(dialog).getByText(
          "Stops campaign and transactional sends for this organization once reached. Leave blank to draw from the shared pool."
        )
      ),
      noClearButton:
        within(dialog).queryByRole("button", { name: "Clear fields" }) === null,
      noClearHelperBox:
        within(dialog).queryByText(
          /Clear both fields and click Save quota/iu
        ) === null,
    }).toStrictEqual({
      contextStrip: true,
      hardHelper: true,
      noClearButton: true,
      noClearHelperBox: true,
    });

    const softInput = within(dialog).getByLabelText(
      /Monthly soft alert threshold/iu
    );

    const hardInput = within(dialog).getByLabelText(/Monthly hard send cap/iu);

    fireEvent.change(softInput, { target: { value: "60000" } });
    fireEvent.change(hardInput, { target: { value: "45000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save quota" }));

    await expect(
      within(dialog).findByText(
        "Soft alert threshold must be less than or equal to the hard send cap."
      )
    ).resolves.toBeDefined();
    expect({
      alertCount: within(dialog).getAllByRole("alert").length,
      savedPayload,
    }).toStrictEqual({
      alertCount: 1,
      savedPayload: null,
    });

    fireEvent.change(softInput, { target: { value: "50000" } });
    fireEvent.change(hardInput, { target: { value: "60000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save quota" }));

    await vi.waitFor(() => {
      expect(savedPayload).toStrictEqual({
        monthlyHardSendQuota: 60_000,
        monthlySoftSendQuota: 50_000,
      });
    });
  });

  it("renders empty-state DNS and provider labels and saves blank fields as null quotas", async () => {
    let savedPayload: {
      readonly monthlyHardSendQuota: number | null;
      readonly monthlySoftSendQuota: number | null;
    } | null = null;

    server.use(
      http.get(HEALTH_URL, () =>
        HttpResponse.json({
          ...SAMPLE_HEALTH_JSON,
          organizations: [
            {
              ...SAMPLE_HEALTH_JSON.organizations[0],
              bounced30d: 0,
              complained30d: 0,
              dns: {
                dmarcFailingDomains: 0,
                failingDomains: 0,
                primaryIssueDomain: null,
                primaryIssueKind: null,
                status: "unconfigured",
                totalDomains: 0,
                warningDomains: 0,
              },
              hardBounced30d: 0,
              ispAnomalies: [],
              monthlyHardSendQuota: 45_000,
              monthlySentCount: 0,
              monthlySoftSendQuota: 36_000,
              pausedCampaigns: [],
              provider: {
                primaryProvider: null,
                sesEnforcementStatus: null,
                sesTenantStatus: null,
              },
              sent30d: 0,
            },
          ],
        })
      ),
      http.put(
        `${BILLING_URL}/organizations/${BOLT.id}/quota`,
        async ({ request }) => {
          // SAFETY: MSW handler decodes the JSON request sent by our own typed SetOrganizationSendQuota mutation.
          const body = (await request.json()) as {
            readonly monthlyHardSendQuota: number | null;
            readonly monthlySoftSendQuota: number | null;
          };

          savedPayload = body;

          return HttpResponse.json({
            monthlyHardSendQuota: body.monthlyHardSendQuota,
            monthlySoftSendQuota: body.monthlySoftSendQuota,
            organizationId: BOLT.id,
            orgSoftQuotaAlertSentAt: null,
          });
        }
      )
    );

    renderHealthTab();

    const table = await screen.findByRole("table", {
      name: "Organizations health",
    });

    expect({
      noDomains: Boolean(within(table).getByText("No domains yet")),
      noProvider: Boolean(within(table).getByText("No provider connected")),
      noSends: Boolean(within(table).getByText("No sends yet")),
    }).toStrictEqual({
      noDomains: true,
      noProvider: true,
      noSends: true,
    });

    fireEvent.click(within(table).getByRole("button", { name: "Set quota" }));

    const dialog = await screen.findByRole("dialog");

    fireEvent.change(
      within(dialog).getByLabelText(/Monthly soft alert threshold/iu),
      { target: { value: "" } }
    );
    fireEvent.change(within(dialog).getByLabelText(/Monthly hard send cap/iu), {
      target: { value: "" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save quota" }));

    await vi.waitFor(() => {
      expect(savedPayload).toStrictEqual({
        monthlyHardSendQuota: null,
        monthlySoftSendQuota: null,
      });
    });
  });

  it("renders LoadFailed with Try again when organizations health fails to load", async () => {
    server.use(http.get(HEALTH_URL, () => HttpResponse.error()));

    renderHealthTab();

    await expect(
      screen.findByText("Organizations health didn’t load")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("renders a 2FA-required notice instead of LoadFailed when a sibling organization requires 2FA", async () => {
    const serverDetail =
      "This billing account includes an organization that requires two-factor authentication. Set up 2FA on your account to continue.";

    server.use(
      http.get(HEALTH_URL, () =>
        HttpResponse.json(
          {
            _tag: "OrganizationTwoFactorRequired",
            detail: serverDetail,
            organizationId: ACME.id,
            organizationName: ACME.name,
          },
          { status: 403 }
        )
      )
    );

    renderHealthTab();

    await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });

    expect(
      screen.getByText(`Required by ${ACME.name}. ${serverDetail}`)
    ).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Set up two-factor authentication" })
        .getAttribute("href")
    ).toBe("/account?tab=two-factor&next=%2Fbilling");
    expect(screen.queryByText("Organizations health didn’t load")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("invalidates active-org organizations-health and sibling billing queries without invalidating the active org summary", async () => {
    const queryClient = createTestQueryClient();

    const activeSummaryKey = ["organizations", BOLT.id, "billing"] as const;

    const activeHealthKey = [
      "organizations",
      BOLT.id,
      "billing",
      "organizations-health",
    ] as const;

    const siblingSummaryKey = ["organizations", ACME.id, "billing"] as const;

    const siblingHealthKey = [
      "organizations",
      ACME.id,
      "billing",
      "organizations-health",
    ] as const;

    for (const key of [
      activeSummaryKey,
      activeHealthKey,
      siblingSummaryKey,
      siblingHealthKey,
    ]) {
      queryClient.setQueryData(key, { ok: true });
    }

    await invalidateSiblingBillingQueries(
      queryClient,
      OrganizationIdSchema.make(BOLT.id)
    );

    expect({
      activeHealthInvalid:
        queryClient.getQueryState(activeHealthKey)?.isInvalidated,
      activeSummaryInvalid:
        queryClient.getQueryState(activeSummaryKey)?.isInvalidated,
      siblingHealthInvalid:
        queryClient.getQueryState(siblingHealthKey)?.isInvalidated,
      siblingSummaryInvalid:
        queryClient.getQueryState(siblingSummaryKey)?.isInvalidated,
    }).toStrictEqual({
      activeHealthInvalid: true,
      activeSummaryInvalid: false,
      siblingHealthInvalid: true,
      siblingSummaryInvalid: true,
    });
  });
});
