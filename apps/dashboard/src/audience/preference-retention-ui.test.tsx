import { LinkProvider, Toasty } from "@cloudflare/kumo";
import {
  CampaignHtml,
  CampaignIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import type { Campaign, List, Organization } from "@repo/domain";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DateTime } from "effect";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { CampaignPreflight } from "../campaigns/campaign-preflight.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { OutboundWebhooksTab } from "../organizations/outbound-webhooks-tab.tsx";
import { PreferenceCenterSection } from "../organizations/preference-center-section.tsx";
import { ACME } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { ListPublicTopicSection } from "./lists/list-public-topic-section.tsx";
import {
  compileDraftRule,
  defaultRuleForAttribute,
  summarizeSegmentDefinition,
} from "./segments/segment-summary.ts";

const ORG_ID = OrganizationIdSchema.make(ACME.id);
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

interface SavedListTopicPayload {
  readonly doubleOptIn?: boolean;
  readonly name?: string;
  readonly publicTopicDescription?: string | null;
  readonly publicTopicEnabled?: boolean;
}

const makeAccount = () =>
  ({
    email: "ada@acme.example",
    id: "usr_ada",
    instanceAdmin: false,
    name: "Ada Lovelace",
    signedInAt: new Date("2027-01-01T00:00:00.000Z"),
    twoFactorEnabled: true,
  }) satisfies Account;

interface SavedPreferenceCenterPayload {
  readonly preferenceCenterShowBrandLogo?: boolean;
  readonly preferenceCenterShowFrequency?: boolean;
  readonly snoozePresetsDays?: readonly number[];
}

const makeOrg = (overrides: Partial<Organization> = {}) =>
  ({
    ...ACME,
    id: ORG_ID,
    ...overrides,
  }) satisfies Organization;

const makeList = (overrides: Partial<List> = {}) =>
  ({
    confirmationEmail: {
      body: "Confirm your subscription.",
      buttonLabel: "Confirm",
      providerConnectionId: null,
      subject: "Confirm",
    },
    createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00Z"),
    doubleOptIn: false,
    id: LIST_ID,
    lastImportedAt: null,
    lastSentAt: null,
    name: "Weekly Roast",
    publicTopicDescription: null,
    publicTopicEnabled: false,
    signupFormUrl: null,
    subscriptions: { pending: 0, subscribed: 4, unsubscribed: 0 },
    ...overrides,
  }) satisfies List;

const makeDraftCampaign = () =>
  ({
    abState: null,
    abTest: null,
    archiveSlug: null,
    archivedAt: null,
    createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00Z"),
    defaultLocale: "en",
    document: null,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    from: { email: "hello@acme.example", name: "Acme" },
    html: CampaignHtml.make("<p>Hello world</p>"),
    id: CAMPAIGN_ID,
    listIds: [LIST_ID],
    localeVariants: [],
    markdown: null,
    pauseDetail: null,
    pauseReason: null,
    preheader: null,
    providerConnectionId: null,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 0, total: 0 },
    replyTo: null,
    revision: 1,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: null,
    segmentIds: [],
    sendingStartedAt: null,
    sentAt: null,
    status: "draft",
    subject: "Autumn Dispatch",
    trackClicks: false,
    trackOpens: false,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
  }) satisfies Campaign;

const PreflightWithResolvedCount = ({
  count,
  snoozedExcluded,
}: {
  readonly count: number;
  readonly snoozedExcluded: number;
}) => {
  const countQuery = useQuery({
    initialData: count,
    queryFn: () => count,
    queryKey: ["test-preflight-count", count],
  });

  return (
    <CampaignPreflight
      campaign={makeDraftCampaign()}
      connection={undefined}
      connectionsCount={0}
      count={countQuery}
      counted={count}
      domain={undefined}
      editHref={`/campaigns/${CAMPAIGN_ID}/edit`}
      lists={[makeList()]}
      organization={makeOrg()}
      problem={undefined}
      refusal={undefined}
      segments={[]}
      snoozedExcluded={snoozedExcluded}
      trackingDomainRequired={false}
    />
  );
};

const renderWithProviders = (ui: ReactNode) => {
  const queryClient = createTestQueryClient();

  return render(
    <QueryClientProvider client={queryClient}>
      <LinkProvider>
        <Toasty>
          <AccountContext value={makeAccount()}>{ui}</AccountContext>
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe("Preference Center, Snooze & Email Frequency dashboard UI", () => {
  it("edits and saves Public Topic toggle and 300-character description with live counter", async () => {
    let savedBody: SavedListTopicPayload | undefined;

    server.use(
      http.put(
        `*/api/organizations/${ORG_ID}/lists/${LIST_ID}`,
        async ({ request }) => {
          // SAFETY: MSW receives the JSON object sent by ListPublicTopicSection's updateList mutation.
          const payload = (await request.json()) as SavedListTopicPayload;

          savedBody = payload;

          return HttpResponse.json({
            ...makeList({
              publicTopicDescription: payload.publicTopicDescription ?? null,
              publicTopicEnabled: payload.publicTopicEnabled ?? false,
            }),
            createdAt: "2026-11-01T09:00:00.000Z",
          });
        }
      )
    );

    renderWithProviders(
      <ListPublicTopicSection list={makeList()} organization={makeOrg()} />
    );

    expect(screen.getByText("0 / 300")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("switch", {
        name: "Show as a public topic on the preference center",
      })
    );

    const textarea = screen.getByLabelText("Topic description");

    fireEvent.change(textarea, {
      target: { value: "Weekly harvest notes and roast releases." },
    });

    expect(screen.getByText("40 / 300")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Save topic settings" })
    );

    await waitFor(() => {
      expect(savedBody).toStrictEqual({
        doubleOptIn: false,
        name: "Weekly Roast",
        publicTopicDescription: "Weekly harvest notes and roast releases.",
        publicTopicEnabled: true,
      });
    });
  });

  it("configures Preference Center presets and toggles for admins and renders read-only summary for members", async () => {
    let savedPayload: SavedPreferenceCenterPayload | undefined;

    server.use(
      http.put(
        `*/api/organizations/${ORG_ID}/preference-center`,
        async ({ request }) => {
          // SAFETY: MSW receives the JSON object sent by PreferenceCenterSection's mutation.
          const payload =
            (await request.json()) as SavedPreferenceCenterPayload;

          savedPayload = payload;

          return HttpResponse.json({
            ...ACME,
            preferenceCenterShowBrandLogo: Boolean(
              payload.preferenceCenterShowBrandLogo
            ),
            preferenceCenterShowFrequency: Boolean(
              payload.preferenceCenterShowFrequency
            ),
            snoozePresetsDays: payload.snoozePresetsDays ?? [7, 30, 60],
          });
        }
      )
    );

    const { unmount } = renderWithProviders(
      <PreferenceCenterSection organization={makeOrg()} />
    );

    fireEvent.click(screen.getByText("14 days"));
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Show email frequency selector (All updates, Weekly digest, Monthly highlights)",
      })
    );
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Show Brand Kit logo on preference center, unsubscribe, and confirmation pages",
      })
    );

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(savedPayload).toStrictEqual({
        preferenceCenterShowBrandLogo: true,
        preferenceCenterShowFrequency: false,
        snoozePresetsDays: [7, 14, 30, 60],
      });
    });

    unmount();

    renderWithProviders(
      <PreferenceCenterSection
        organization={makeOrg({
          preferenceCenterShowBrandLogo: true,
          preferenceCenterShowFrequency: false,
          role: "member",
          snoozePresetsDays: [7, 30],
        })}
      />
    );

    expect(screen.getByText("7 days, 30 days")).toBeTruthy();
    expect(screen.getByText("Hidden")).toBeTruthy();
    expect(screen.getByText("Shown")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("surfaces snoozed Contact exclusions in CampaignPreflight Audience check", () => {
    renderWithProviders(
      <PreflightWithResolvedCount count={12} snoozedExcluded={3} />
    );

    fireEvent.click(screen.getByRole("button", { name: /passed/iu }));

    expect(screen.getByText(/3 snoozed Contacts excluded/u)).toBeTruthy();
  });

  it("compiles and describes snoozed and email_frequency Segment rules", () => {
    const context = {
      campaigns: [],
      fields: [],
      lists: [],
      tags: [],
    };

    const snoozedDraft = defaultRuleForAttribute("snoozed", context, "r1");
    const snoozedCompiled = compileDraftRule(snoozedDraft, context);

    expect(snoozedCompiled).toStrictEqual({
      ok: true,
      predicate: {
        kind: "snoozed",
        operator: "eq",
        value: true,
      },
    });
    expect(
      summarizeSegmentDefinition(
        {
          match: "all",
          rules: [{ kind: "snoozed", operator: "eq", value: true }],
        },
        context
      )
    ).toBe("Snoozed (paused)");

    const freqDraft = {
      ...defaultRuleForAttribute("email_frequency", context, "r2"),
      value: "weekly",
    };

    const freqCompiled = compileDraftRule(freqDraft, context);

    expect(freqCompiled).toStrictEqual({
      ok: true,
      predicate: {
        kind: "email_frequency",
        operator: "eq",
        value: "weekly",
      },
    });
    expect(
      summarizeSegmentDefinition(
        {
          match: "all",
          rules: [{ kind: "email_frequency", operator: "eq", value: "weekly" }],
        },
        context
      )
    ).toBe("Email frequency is Weekly digest");
  });

  it("exposes contact.snoozed event when creating an Outbound Webhook", async () => {
    server.use(
      http.get(`*/api/organizations/${ORG_ID}/outbound-webhooks`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ORG_ID}/operations/failed-jobs`, () =>
        HttpResponse.json({ jobs: [] })
      )
    );

    renderWithProviders(
      <OutboundWebhooksTab organization={makeOrg()} view="endpoints" />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Add endpoint" })
    );

    await expect(screen.findByText("Contact snoozed")).resolves.toBeTruthy();
  });
});
