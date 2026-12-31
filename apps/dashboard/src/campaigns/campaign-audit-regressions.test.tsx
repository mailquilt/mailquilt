import { createEmail, richText } from "@mailquilt/core";
import type { MailquiltEditor } from "@mailquilt/editor";
import {
  Campaign,
  CampaignAbReport,
  CampaignIdSchema,
  CampaignTestSendRequest,
  CampaignUpdateDraft,
  List,
  Organization,
  ProviderConnectionSchema,
  SendingDomain,
} from "@repo/domain";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACME_DOMAIN } from "../domains/test-domains.ts";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AbTestComparisonLedger } from "./campaign-ab-report.tsx";
import { EditCampaignPage } from "./campaign-form-pages.tsx";
import { CampaignPage } from "./campaign-page.tsx";
import {
  CampaignPreflight,
  worstVariantClipEstimate,
} from "./campaign-preflight.tsx";
import { CampaignReviewDrawer } from "./campaign-studio-review-drawer.tsx";
import { CampaignSettingsDrawer } from "./campaign-studio-settings-drawer.tsx";
import {
  initialCampaignStudioDraft,
  removeCampaignLocaleVariant,
} from "./campaign-studio-state.ts";
import type { CampaignStudioDraft } from "./campaign-studio-state.ts";
import { CampaignStudio } from "./campaign-studio.tsx";
import { useRecipientCount } from "./campaigns-api.ts";
import { ResumeAutoPausedDialog } from "./resume-auto-paused-dialog.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  DRAFT,
  ORGANIZATION,
  POSTMARK,
  ready,
  ROAST,
  SENT,
} from "./test-campaigns.ts";

const CampaignJson = Schema.toCodecJson(Campaign);
const AbReportJson = Schema.toCodecJson(CampaignAbReport);
const UpdateDraftJson = Schema.toCodecJson(CampaignUpdateDraft);
const TestSendJson = Schema.toCodecJson(CampaignTestSendRequest);

const TEST_ORG = Schema.decodeUnknownSync(Organization)(ACME);
const DRAFT_CAMPAIGN = Schema.decodeUnknownSync(CampaignJson)(DRAFT);
const DRAFT_ID = CampaignIdSchema.make(DRAFT.id);

const DOMAIN = Schema.decodeUnknownSync(Schema.toCodecJson(SendingDomain))(
  ACME_DOMAIN
);

const CONNECTION = Schema.decodeUnknownSync(
  Schema.toCodecJson(ProviderConnectionSchema)
)(POSTMARK);

const LIST_ROAST = Schema.decodeUnknownSync(Schema.toCodecJson(List))(ROAST);

const noop = () => {
  // WARNING: intentional no-op callback for static dialog props in tests.
};

const PLAN_VOLUME_LIMIT_BODY = {
  _tag: "PlanVolumeLimitReached",
  allowance: 100_000,
  limit: 100_000,
  plan: "starter",
  scope: "account",
  sentCount: 100_000,
};

interface VisualDocTranslations {
  readonly [locale: string]: {
    readonly blocks: {
      readonly [blockId: string]: {
        readonly content: ReturnType<typeof richText>;
      };
    };
    readonly direction?: "ltr" | "rtl";
  };
}

const makeVisualDocWithText = (
  text: string,
  translations?: VisualDocTranslations
) => {
  const base = createEmail();

  const doc = {
    ...base,
    rows: [
      {
        columns: [
          {
            blocks: [
              {
                id: "blk_1",
                props: { content: richText(text) },
                type: "text" as const,
              },
            ],
            id: "col_1",
            props: {},
            width: 100,
          },
        ],
        id: "row_1",
        props: {},
      },
    ],
  };

  if (translations !== undefined) {
    return { ...doc, translations };
  }

  return doc;
};

const EMPTY_REPORT = {
  ab: null,
  bounced: 0,
  clicked: 0,
  complained: 0,
  delivered: 10,
  failed: 0,
  hardBounced: 0,
  links: [],
  opened: 0,
  sent: 10,
  softBounced: 0,
  total: 50,
  unsubscribed: 0,
};

const EMPTY_PREFLIGHT = {
  issues: [],
  localeBreakdown: [],
  localeChecks: [],
  score: 100,
  size: {
    estimatedDeliveredBytes: 1200,
    htmlBytes: 100,
    limitBytes: 104_448,
    status: "ok",
    warningBytes: 92_160,
  },
  status: "pass",
  summary: {
    errorCount: 0,
    imageCount: 0,
    imagesMissingAlt: 0,
    infoCount: 0,
    linkCount: 0,
    warningCount: 0,
  },
};

const installStudioDefaults = () => {
  server.use(
    ...ready(),
    organizationsHandler([TEST_ORG]),
    http.get(`${ORGANIZATION}/fields`, () => HttpResponse.json({ fields: [] })),
    http.get(`${ORGANIZATION}/segments`, () =>
      HttpResponse.json({ segments: [] })
    ),
    http.get(`${ORGANIZATION}/billing`, () => HttpResponse.json(null)),
    http.get(`${CAMPAIGN}/report`, () => HttpResponse.json(EMPTY_REPORT)),
    http.get(`${CAMPAIGN}/proofing`, () =>
      HttpResponse.json({
        approvals: [],
        comments: [],
        latestVersion: null,
        liveReportLink: null,
        proofingLink: null,
        versions: [],
      })
    )
  );
};

const SettingsDrawerHarness = ({
  initialDraft,
  organization,
}: {
  readonly initialDraft: CampaignStudioDraft;
  readonly organization: Organization;
}) => {
  const [draft, setDraft] = useState<CampaignStudioDraft>(initialDraft);

  const recipientCount = useRecipientCount(organization.id, {
    excludedListIds: [],
    excludedSegmentIds: [],
    listIds: [LIST_ROAST.id],
    segmentIds: [],
  });

  return (
    <CampaignSettingsDrawer
      connections={[CONNECTION]}
      draft={draft}
      errors={{}}
      lists={[LIST_ROAST]}
      onChangeDraft={(updater) => setDraft(updater)}
      onOpenChange={noop}
      open
      organization={organization}
      recipientCount={recipientCount}
      segments={[]}
      trackingDomainRequired
      triggerRef={{ current: null }}
      visualHtmlA=""
    />
  );
};

const ReviewDrawerWithCount = ({
  campaign,
  trackingDomainRequired,
}: {
  readonly campaign: Campaign;
  readonly trackingDomainRequired: boolean;
}) => {
  const recipientCount = useRecipientCount(TEST_ORG.id, {
    excludedListIds: [],
    excludedSegmentIds: [],
    listIds: [LIST_ROAST.id],
    segmentIds: [],
  });

  return (
    <CampaignReviewDrawer
      billing={undefined}
      campaign={campaign}
      connections={[CONNECTION]}
      domains={[DOMAIN]}
      lists={[LIST_ROAST]}
      onOpenChange={noop}
      onOpenSchedule={noop}
      onOpenSend={noop}
      onOpenSettings={noop}
      open
      organization={TEST_ORG}
      publicPagesOrigin="https://pages.mailquilt.test"
      recipientCount={recipientCount}
      refusal={undefined}
      savingBeforeReview={false}
      segments={[]}
      trackingDomainRequired={trackingDomainRequired}
      triggerRef={{ current: null }}
    />
  );
};

const PreflightWithCount = ({ campaign }: { readonly campaign: Campaign }) => {
  const count = useRecipientCount(TEST_ORG.id, {
    excludedListIds: [],
    excludedSegmentIds: [],
    listIds: [LIST_ROAST.id],
    segmentIds: [],
  });

  return (
    <CampaignPreflight
      campaign={campaign}
      connection={CONNECTION}
      connectionsCount={1}
      count={count}
      counted={25}
      defaultExpanded
      domain={DOMAIN}
      editHref={`/campaigns/${DRAFT.id}/edit`}
      lists={[LIST_ROAST]}
      organization={TEST_ORG}
      problem={undefined}
      publicPagesOrigin="https://pages.mailquilt.test"
      refusal={undefined}
      segments={[]}
      trackingDomainRequired={false}
      transactionalDefault={undefined}
      trialCap={undefined}
    />
  );
};

const installMutableDraftHandlers = (initial: Campaign) => {
  let serverCampaign = initial;
  const putBodies: (typeof CampaignUpdateDraft.Type)[] = [];

  server.use(
    http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
      HttpResponse.json(Schema.encodeSync(CampaignJson)(serverCampaign))
    ),
    http.put(`${CAMPAIGNS}/${DRAFT.id}`, async ({ request }) => {
      const body = Schema.decodeUnknownSync(UpdateDraftJson)(
        await request.json()
      );

      putBodies.push(body);

      serverCampaign = new Campaign({
        ...serverCampaign,
        document: body.document ?? null,
        format: body.format ?? serverCampaign.format,
        html: body.html ?? serverCampaign.html,
        markdown: body.markdown ?? null,
        revision: serverCampaign.revision + 1,
        subject: body.subject ?? serverCampaign.subject,
      });

      return HttpResponse.json(Schema.encodeSync(CampaignJson)(serverCampaign));
    })
  );

  return putBodies;
};

describe("campaign audit regressions", () => {
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps existing Track opens/clicks visible and allows turning them off when trackingBlocked is true (S13-1)", async () => {
    const unverifiedOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      trackingDomain: "trk.acme.example",
      trackingDomainVerifiedAt: null,
    });

    installStudioDefaults();
    server.use(organizationsHandler([unverifiedOrg]));

    const baseDraft = initialCampaignStudioDraft({
      campaign: {
        ...DRAFT_CAMPAIGN,
        trackClicks: true,
        trackOpens: true,
      },
      connections: [CONNECTION],
    }).draft;

    renderWithOrganizations(
      <SettingsDrawerHarness
        initialDraft={baseDraft}
        organization={unverifiedOrg}
      />
    );

    const opensSwitch = await screen.findByRole("switch", {
      name: "Track opens",
    });

    const clicksSwitch = screen.getByRole("switch", { name: "Track clicks" });

    const beforeToggle = {
      clicksCheckedWhenOn: clicksSwitch.getAttribute("aria-checked"),
      clicksDisabledWhenOn: clicksSwitch.hasAttribute("disabled"),
      opensCheckedWhenOn: opensSwitch.getAttribute("aria-checked"),
      opensDisabledWhenOn: opensSwitch.hasAttribute("disabled"),
    };

    fireEvent.click(opensSwitch);
    fireEvent.click(clicksSwitch);

    expect({
      ...beforeToggle,
      clicksCheckedWhenOff: clicksSwitch.getAttribute("aria-checked"),
      clicksDisabledWhenOff: clicksSwitch.hasAttribute("disabled"),
      opensCheckedWhenOff: opensSwitch.getAttribute("aria-checked"),
      opensDisabledWhenOff: opensSwitch.hasAttribute("disabled"),
    }).toStrictEqual({
      clicksCheckedWhenOff: "false",
      clicksCheckedWhenOn: "true",
      clicksDisabledWhenOff: true,
      clicksDisabledWhenOn: false,
      opensCheckedWhenOff: "false",
      opensCheckedWhenOn: "true",
      opensDisabledWhenOff: true,
      opensDisabledWhenOn: false,
    });
  });

  it("removes visual document.translations[locale] in removeCampaignLocaleVariant (S13-4)", () => {
    const doc = makeVisualDocWithText("English body", {
      de: { blocks: { blk_1: { content: richText("Deutscher Text") } } },
      fr: { blocks: { blk_1: { content: richText("Texte français") } } },
    });

    const baseDraft = {
      ...initialCampaignStudioDraft({
        connections: [CONNECTION],
      }).draft,
      document: doc,
      format: "visual" as const,
      localeVariants: [
        {
          html: "",
          locale: "de" as const,
          markdown: "",
          preheader: "",
          subject: "Hallo",
        },
        {
          html: "",
          locale: "fr" as const,
          markdown: "",
          preheader: "",
          subject: "Bonjour",
        },
      ],
    };

    const afterDe = removeCampaignLocaleVariant(baseDraft, "de");
    const afterFr = removeCampaignLocaleVariant(afterDe, "fr");

    expect({
      afterDeLocales: afterDe.localeVariants.map((variant) => variant.locale),
      afterDeTranslationDe: afterDe.document.translations?.de,
      afterDeTranslationFrPresent:
        afterDe.document.translations?.fr !== undefined,
      afterFrLocales: afterFr.localeVariants,
      afterFrTranslations: afterFr.document.translations,
    }).toStrictEqual({
      afterDeLocales: ["fr"],
      afterDeTranslationDe: undefined,
      afterDeTranslationFrPresent: true,
      afterFrLocales: [],
      afterFrTranslations: undefined,
    });
  });

  it("blocks Send now and Schedule in CampaignReviewDrawer on missed tracking-domain-required even when trackingDomainRequired is false (S13-5)", async () => {
    installStudioDefaults();

    const missedTrackingDraft = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      schedule: {
        at: "2026-11-24T10:00:00.000Z",
        missed: "tracking-domain-required",
        timeZone: "UTC",
      },
      trackOpens: true,
    });

    renderWithOrganizations(
      <ReviewDrawerWithCount
        campaign={missedTrackingDraft}
        trackingDomainRequired={false}
      />
    );

    const sendButton = await screen.findByRole("button", { name: "Send now" });
    const scheduleButton = screen.getByRole("button", { name: "Schedule" });

    expect({
      scheduleDisabled: scheduleButton.hasAttribute("disabled"),
      sendDisabled: sendButton.hasAttribute("disabled"),
    }).toStrictEqual({
      scheduleDisabled: true,
      sendDisabled: true,
    });
  });

  it("evaluates each multilingual variant under its own locale and labels clip/Apple Mail warnings as languages (S13-3)", async () => {
    installStudioDefaults();
    const heavyMarkup = `<p>${"x".repeat(95 * 1024)}</p>`;

    const multiCampaign = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      defaultLocale: "en",
      html: `<p><a href="https://acme.example/view">View in browser</a></p>${heavyMarkup}`,
      localeVariants: [
        {
          html: `<p><a href="https://acme.example/de">View in browser</a></p>${heavyMarkup}`,
          locale: "de",
          markdown: null,
          preheader: null,
          subject: "Deutsch",
        },
        {
          html: `<p><a href="https://acme.example/ar">View in browser</a></p>${heavyMarkup}`,
          locale: "ar",
          markdown: null,
          preheader: null,
          subject: "العربية",
        },
      ],
    });

    const worst = worstVariantClipEstimate({
      campaign: multiCampaign,
      organization: TEST_ORG,
      publicPagesOrigin: "https://pages.mailquilt.test",
    });

    renderWithOrganizations(<PreflightWithCount campaign={multiCampaign} />);

    await screen.findByText(
      "Apple Mail may summarize multiple languages poorly"
    );

    const text = document.body.textContent ?? "";

    expect({
      hasAbTitle: text.includes("Apple Mail may summarize A/B variants poorly"),
      hasMultilingualTitle: text.includes(
        "Apple Mail may summarize multiple languages poorly"
      ),
      hasVariantAr: text.includes("Variant AR"),
      hasVariantDe: text.includes("Variant DE"),
      worstKind: worst?.kind,
      worstLocaleIsNonDefault: worst?.locale !== "en",
    }).toStrictEqual({
      hasAbTitle: false,
      hasMultilingualTitle: true,
      hasVariantAr: false,
      hasVariantDe: false,
      worstKind: "locale",
      worstLocaleIsNonDefault: true,
    });
  });

  it("removes cached preflight queries on save so reopening Review & send refetches immediately (S13-2)", async () => {
    installStudioDefaults();
    let preflightCalls = 0;

    const initialCampaign = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      defaultLocale: "en",
      format: "html",
      html: "<p>English v1</p>",
      localeVariants: [
        {
          html: "<p>Deutsch v1</p>",
          locale: "de",
          markdown: null,
          preheader: null,
          subject: "Hallo v1",
        },
      ],
      revision: 1,
      subject: "Hello v1",
    });

    installMutableDraftHandlers(initialCampaign);

    server.use(
      http.post(`${CAMPAIGNS}/${DRAFT.id}/preflight`, () => {
        preflightCalls += 1;

        return HttpResponse.json({
          ...EMPTY_PREFLIGHT,
          localeBreakdown: [
            {
              exactCount: preflightCalls === 1 ? 10 : 42,
              fallbackCount: 0,
              isDefault: true,
              locale: "en",
              prefixCount: 0,
              samplePrefixLocale: null,
              totalCount: preflightCalls === 1 ? 10 : 42,
            },
            {
              exactCount: 5,
              fallbackCount: 0,
              isDefault: false,
              locale: "de",
              prefixCount: 0,
              samplePrefixLocale: null,
              totalCount: 5,
            },
          ],
          localeChecks: [
            {
              clipStatus: "ok",
              estimatedDeliveredBytes: 1200,
              hasSubject: true,
              htmlBytes: 100,
              isDefault: true,
              locale: "en",
            },
            {
              clipStatus: "ok",
              estimatedDeliveredBytes: 1200,
              hasSubject: true,
              htmlBytes: 100,
              isDefault: false,
              locale: "de",
            },
          ],
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage campaignId={DRAFT_ID} organization={TEST_ORG} />
    );

    await screen.findByDisplayValue("Hello v1");
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    const firstDialog = await screen.findByRole("dialog", {
      name: "Review & send",
    });

    await within(firstDialog).findByText("10");

    fireEvent.click(within(firstDialog).getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Review & send" })
      ).toBeNull();
    });

    const subjectInput = screen.getByLabelText("Subject");
    fireEvent.change(subjectInput, { target: { value: "Hello v2" } });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    const secondDialog = await screen.findByRole("dialog", {
      name: "Review & send",
    });

    await within(secondDialog).findByText("42");

    expect(preflightCalls).toBe(2);
  });

  it("preserves visual layout across 1.2s autosave after Visual -> Markdown -> Visual switch (S14-1)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    installStudioDefaults();

    const visualDoc = makeVisualDocWithText("Preserve this visual layout");

    const putBodies = installMutableDraftHandlers(
      Schema.decodeUnknownSync(CampaignJson)({
        ...DRAFT,
        document: visualDoc,
        format: "visual",
        html: "<p>Preserve this visual layout</p>",
        markdown: null,
        revision: 1,
        subject: "Visual keep test",
      })
    );

    renderWithOrganizations(
      <EditCampaignPage campaignId={DRAFT_ID} organization={TEST_ORG} />
    );

    await screen.findByDisplayValue("Visual keep test");

    fireEvent.click(screen.getByRole("tab", { name: "Markdown" }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Switch to Markdown" })
    );

    await act(() => vi.advanceTimersByTimeAsync(1400));

    await waitFor(() => {
      expect(putBodies).toHaveLength(1);
    });

    fireEvent.click(screen.getByRole("tab", { name: "Visual" }));

    await act(() => vi.advanceTimersByTimeAsync(1400));

    await waitFor(() => {
      expect(putBodies).toHaveLength(2);
    });

    expect({
      firstDoc: putBodies[0]?.document ?? null,
      firstFormat: putBodies[0]?.format,
      secondFormat: putBodies[1]?.format,
      secondPreservesText: JSON.stringify(putBodies[1]?.document).includes(
        "Preserve this visual layout"
      ),
    }).toStrictEqual({
      firstDoc: null,
      firstFormat: "markdown",
      secondFormat: "visual",
      secondPreservesText: true,
    });
  });

  it("converts and seeds all localeVariants when switching formats on a multilingual campaign (S14-2)", async () => {
    installStudioDefaults();

    const visualDoc = makeVisualDocWithText("English visual copy", {
      de: { blocks: { blk_1: { content: richText("Deutscher Visual-Text") } } },
    });

    const putBodies = installMutableDraftHandlers(
      Schema.decodeUnknownSync(CampaignJson)({
        ...DRAFT,
        defaultLocale: "en",
        document: visualDoc,
        format: "visual",
        html: "<p>English visual copy</p>",
        localeVariants: [
          {
            html: "<p>Old German HTML</p>",
            locale: "de",
            markdown: null,
            preheader: null,
            subject: "Deutscher Betreff",
          },
        ],
        markdown: null,
        revision: 1,
        subject: "English subject",
      })
    );

    server.use(
      http.post(`${CAMPAIGNS}/${DRAFT.id}/preflight`, () =>
        HttpResponse.json(EMPTY_PREFLIGHT)
      )
    );

    renderWithOrganizations(
      <EditCampaignPage campaignId={DRAFT_ID} organization={TEST_ORG} />
    );

    await screen.findByDisplayValue("English subject");

    fireEvent.click(screen.getByRole("tab", { name: "HTML" }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Switch to HTML" })
    );

    await screen.findByLabelText("HTML");

    fireEvent.click(screen.getByRole("tab", { name: /Deutsch/iu }));

    const deHtmlValue =
      screen.getByLabelText<HTMLTextAreaElement>("HTML").value;

    fireEvent.click(screen.getByRole("tab", { name: "Markdown" }));
    await screen.findByLabelText("Markdown");

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));
    await screen.findByRole("dialog", { name: "Review & send" });

    expect({
      deHtmlHasTranslation: deHtmlValue.includes("Deutscher Visual-Text"),
      putCount: putBodies.length,
      savedFormat: putBodies[0]?.format,
    }).toStrictEqual({
      deHtmlHasTranslation: true,
      putCount: 1,
      savedFormat: "markdown",
    });
  });

  it("extracts string validation error and passes active locale on Check Mode sendTest (S14-3)", async () => {
    installStudioDefaults();
    const sentPayloads: (typeof CampaignTestSendRequest.Type)[] = [];

    server.use(
      http.post(`${CAMPAIGNS}/${DRAFT.id}/test-send`, async ({ request }) => {
        sentPayloads.push(
          Schema.decodeUnknownSync(TestSendJson)(await request.json())
        );

        return HttpResponse.json({ messageId: "msg_test_1" });
      })
    );

    const visualDoc = makeVisualDocWithText("English body", {
      de: { blocks: { blk_1: { content: richText("Deutscher Inhalt") } } },
    });

    const multiVisualCampaign = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      defaultLocale: "en",
      document: visualDoc,
      format: "visual",
      html: "<p>English body</p>",
      localeVariants: [
        {
          html: "<p>Deutscher Inhalt</p>",
          locale: "de",
          markdown: null,
          preheader: null,
          subject: "Hallo Welt",
        },
      ],
      subject: "Hello world",
    });

    renderWithOrganizations(
      <CampaignStudio
        connections={[CONNECTION]}
        initialCampaign={multiVisualCampaign}
        lists={[LIST_ROAST]}
        organization={TEST_ORG}
        segments={[]}
      />
    );

    await screen.findByDisplayValue("Hello world");

    const tablist = screen.getByRole("tablist", { name: "Language variants" });
    fireEvent.click(within(tablist).getByRole("tab", { name: /Deutsch/iu }));
    await screen.findByDisplayValue("Hallo Welt");

    // SAFETY: `<mailquilt-editor>` is the custom element rendered in visual mode.
    const editorEl = document.querySelector("mailquilt-editor") as
      | (MailquiltEditor & {
          sendTest?: (email: {
            readonly html: string;
            readonly subject: string | undefined;
            readonly text: string;
          }) => Promise<void>;
        })
      | null;

    await editorEl?.sendTest?.({
      html: "<p>Deutscher Inhalt</p>",
      subject: "Hallo Welt",
      text: "Deutscher Inhalt",
    });

    fireEvent.change(screen.getByDisplayValue("Hallo Welt"), {
      target: { value: "" },
    });

    let caughtMessage = "";

    try {
      await editorEl?.sendTest?.({
        html: "<p>Deutscher Inhalt</p>",
        subject: "",
        text: "Deutscher Inhalt",
      });
    } catch (error) {
      caughtMessage = error instanceof Error ? error.message : String(error);
    }

    expect({
      caughtMessage,
      sentPayloads,
    }).toStrictEqual({
      caughtMessage: "Enter a subject line for DE.",
      sentPayloads: [
        {
          html: "<p>Deutscher Inhalt</p>",
          locale: "de",
          subject: "Hallo Welt",
        },
      ],
    });
  });

  it("switches activeLocale back to defaultLocale and shows alert when Review & send is clicked with blank default subject (S14-4)", async () => {
    installStudioDefaults();

    const multiCampaign = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      defaultLocale: "en",
      format: "html",
      html: "<p>English body</p>",
      localeVariants: [
        {
          html: "<p>Deutscher Inhalt</p>",
          locale: "de",
          markdown: null,
          preheader: null,
          subject: "Gültiger deutscher Betreff",
        },
      ],
      subject: "Initial English subject",
    });

    renderWithOrganizations(
      <CampaignStudio
        connections={[CONNECTION]}
        initialCampaign={multiCampaign}
        lists={[LIST_ROAST]}
        organization={TEST_ORG}
        segments={[]}
      />
    );

    const subjectInput = await screen.findByDisplayValue(
      "Initial English subject"
    );

    fireEvent.change(subjectInput, { target: { value: "" } });

    const tablist = screen.getByRole("tablist", { name: "Language variants" });
    fireEvent.click(within(tablist).getByRole("tab", { name: /Deutsch/iu }));
    await screen.findByDisplayValue("Gültiger deutscher Betreff");

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(
        within(tablist)
          .getByRole("tab", { name: /English/iu })
          .getAttribute("aria-selected")
      ).toBe("true");
    });

    expect(screen.getByRole("alert").textContent).toContain(
      "Enter a subject line before sending."
    );
  });

  it("shows PlanVolumeLimitReached copy and invalidates billing queries on manual resume, auto-pause resume, and A/B winner pick (S1B-1 & P1-2)", async () => {
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const pausedCampaign = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      pauseDetail: null,
      pauseReason: "manual",
      recipients: { failed: 0, sent: 10, total: 50 },
      sendingStartedAt: "2026-11-24T10:00:00.000Z",
      status: "paused",
    });

    installStudioDefaults();
    server.use(
      http.get(CAMPAIGN, () => HttpResponse.json(pausedCampaign)),
      http.post(`${CAMPAIGN}/resume`, () =>
        HttpResponse.json(PLAN_VOLUME_LIMIT_BODY, { status: 409 })
      ),
      http.post(`${CAMPAIGN}/ab-winner`, () =>
        HttpResponse.json(PLAN_VOLUME_LIMIT_BODY, { status: 409 })
      )
    );

    renderWithOrganizations(
      <CampaignPage campaignId={DRAFT_ID} organization={TEST_ORG} />,
      { queryClient }
    );

    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));

    await screen.findByText(
      /Your monthly send cap has been reached \(100,000 of 100,000 emails sent\)/u
    );

    const manualResumeInvalidations = invalidateSpy.mock.calls.length;

    const manualResumeHasFallback =
      document.body.textContent?.includes("couldn’t reach its server") ?? false;

    invalidateSpy.mockClear();
    cleanup();

    const autoPausedCampaign = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      pauseDetail: "hard bounce spike",
      pauseReason: "hard-bounce-rate",
      recipients: { failed: 0, sent: 10, total: 50 },
      sendingStartedAt: "2026-11-24T10:00:00.000Z",
      status: "paused",
    });

    renderWithOrganizations(
      <ResumeAutoPausedDialog
        campaign={autoPausedCampaign}
        finalFocus={{ current: null }}
        onOpenChange={noop}
        onOutdated={noop}
        onRefused={noop}
        onResumed={noop}
        open
        organization={TEST_ORG}
        report={undefined}
      />,
      { queryClient }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Resume sending" })
    );

    await screen.findByText(
      /Your monthly send cap has been reached \(100,000 of 100,000 emails sent\)/u
    );

    const autoResumeInvalidations = invalidateSpy.mock.calls.length;
    invalidateSpy.mockClear();
    cleanup();

    const sendingAbCampaign = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      recipients: { failed: 0, sent: 20, total: 100 },
      sendingStartedAt: "2026-11-24T10:00:00.000Z",
      status: "sending",
    });

    const baseCounts = {
      bounced: 0,
      complained: 0,
      delivered: 10,
      failed: 0,
      hardBounced: 0,
      softBounced: 0,
      unsubscribed: 0,
    };

    const abReport = Schema.decodeUnknownSync(AbReportJson)({
      axis: "subject_preheader",
      evaluationAt: "2026-11-24T14:00:00.000Z",
      evaluationWindowHours: 4,
      holdout: {
        ...baseCounts,
        delivered: 0,
        humanClicked: 0,
        rawClicked: 0,
        sent: 0,
        total: 80,
        verifiedHumanCtr: 0,
      },
      phase: "awaiting_winner",
      samplePercent: 20,
      testCount: 20,
      variants: [
        {
          ...baseCounts,
          humanClicked: 5,
          rawClicked: 5,
          sent: 10,
          subject: "Variant A subject",
          variantId: "A",
          verifiedHumanCtr: 0.5,
        },
        {
          ...baseCounts,
          humanClicked: 2,
          rawClicked: 2,
          sent: 10,
          subject: "Variant B subject",
          variantId: "B",
          verifiedHumanCtr: 0.2,
        },
      ],
      winnerSelectedAt: null,
      winnerSelectedBy: null,
      winnerVariantId: null,
      winningMetric: "manual",
    });

    renderWithOrganizations(
      <AbTestComparisonLedger
        ab={abReport}
        campaign={sendingAbCampaign}
        organizationId={TEST_ORG.id}
      />,
      { queryClient }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Pick winner now" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Send winner to holdout" })
    );

    await screen.findByText(
      /Your monthly send cap has been reached \(100,000 of 100,000 emails sent\)/u
    );

    expect({
      abPickInvalidated: invalidateSpy.mock.calls.length > 0,
      autoResumeInvalidated: autoResumeInvalidations > 0,
      manualResumeHasFallback,
      manualResumeInvalidated: manualResumeInvalidations > 0,
    }).toStrictEqual({
      abPickInvalidated: true,
      autoResumeInvalidated: true,
      manualResumeHasFallback: false,
      manualResumeInvalidated: true,
    });
  });

  it("exposes a locale switcher with RTL lang/dir on CampaignEmailSection and checks all localeVariants in EmailPreflightCard (S1A-1 & S1A-2)", async () => {
    const sentMultilingual = Schema.decodeUnknownSync(CampaignJson)({
      ...SENT,
      defaultLocale: "en",
      html: "<p>English newsletter body</p>",
      localeVariants: [
        {
          html: "<p>مرحبا بكم في النشرة</p>",
          locale: "ar",
          markdown: null,
          preheader: "ملخص عربي",
          subject: "النشرة العربية",
        },
      ],
      subject: "English newsletter",
    });

    installStudioDefaults();
    server.use(http.get(CAMPAIGN, () => HttpResponse.json(sentMultilingual)));

    renderWithOrganizations(
      <CampaignPage campaignId={DRAFT_ID} organization={TEST_ORG} />
    );

    const arTab = await screen.findByRole("tab", { name: /العربية/iu });
    fireEvent.click(arTab);

    await screen.findByText("النشرة العربية");

    const iframe = screen.getByTitle<HTMLIFrameElement>("Preview of the email");

    const sentResults = {
      hasArabicBody: iframe.srcdoc.includes("مرحبا بكم في النشرة"),
      hasDirRtl: iframe.srcdoc.includes('dir="rtl"'),
      hasLangAr: iframe.srcdoc.includes('lang="ar"'),
    };

    cleanup();

    const draftWithBrokenGermanLiquid = Schema.decodeUnknownSync(CampaignJson)({
      ...DRAFT,
      defaultLocale: "en",
      html: '<p>Healthy English email <a href="https://acme.example">Read more</a></p>',
      localeVariants: [
        {
          html: "<p>Hallo {% if contact.first_name %}ohne Ende</p>",
          locale: "de",
          markdown: null,
          preheader: null,
          subject: "Deutscher Betreff",
        },
      ],
      subject: "Healthy English subject",
    });

    server.use(
      http.get(CAMPAIGN, () => HttpResponse.json(draftWithBrokenGermanLiquid)),
      http.post(`${CAMPAIGN}/preview`, () =>
        HttpResponse.json({
          html: draftWithBrokenGermanLiquid.html,
          preheader: null,
          subject: draftWithBrokenGermanLiquid.subject,
          text: "Healthy English email",
        })
      )
    );

    renderWithOrganizations(
      <CampaignPage campaignId={DRAFT_ID} organization={TEST_ORG} />
    );

    await screen.findAllByText("German (DE)");

    const pageText = document.body.textContent ?? "";

    expect({
      ...sentResults,
      hasLanguagesMeta: pageText.includes("2 languages checked"),
      hasPassedHeadline: pageText.includes("Content preflight passed"),
    }).toStrictEqual({
      hasArabicBody: true,
      hasDirRtl: true,
      hasLangAr: true,
      hasLanguagesMeta: true,
      hasPassedHeadline: false,
    });
  });
});
