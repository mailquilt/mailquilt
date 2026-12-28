import {
  CampaignIdSchema,
  Organization,
  SegmentIdSchema,
  TemplateIdSchema,
} from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { billingPayload } from "../billing/test-billing.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import {
  makeTemplateSummaryFixture,
  TEMPLATE_VERSION_DEFAULTS,
} from "../templates/test-templates.ts";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { EditCampaignPage, NewCampaignPage } from "./campaign-form-pages.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  OFFERS,
  ORGANIZATION,
  POSTMARK,
  ready,
  RECIPIENT_COUNT,
  ROAST,
  SENDING,
  SENT,
} from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const RESEND = {
  ...POSTMARK,
  defaultForCampaigns: true,
  from: { email: "hello@roast.example", name: "Roast Dispatch" },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "Resend",
};

const VIP_SEGMENT = {
  createdAt: "2026-11-10T09:00:00.000Z",
  definition: {
    match: "all" as const,
    rules: [
      {
        campaignId: DRAFT.id,
        kind: "campaign_activity" as const,
        operator: "opened" as const,
      },
    ],
  },
  id: SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sn02q"),
  name: "VIP subscribers",
  updatedAt: "2026-11-10T09:00:00.000Z",
};

const TEMPLATES_URL = `${ORGANIZATION}/templates`;
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const HTML_TEMPLATE = {
  ...TEMPLATE_VERSION_DEFAULTS,
  createdAt: "2026-11-20T09:00:00.000Z",
  document: null,
  format: "html",
  html: "<p>Template HTML body</p>",
  id: TEMPLATE_ID,
  markdown: null,
  mjml: null,
  name: "Spring Dispatch",
  requiredVariables: [],
  subject: "Spring roast is here",
  text: "Template HTML body",
  updatedAt: "2026-11-20T09:00:00.000Z",
};

const Body = Schema.Record(Schema.String, Schema.Unknown);

const answerWith = (
  campaign: Omit<typeof DRAFT, "from" | "providerConnectionId"> & {
    readonly from: typeof DRAFT.from | null;
    readonly providerConnectionId: string | null;
  },
  status: number
) => {
  const received = Deferred.makeUnsafe<typeof Body.Type>();

  return {
    handler: async ({ request }: { request: Request }) => {
      Deferred.doneUnsafe(
        received,
        Effect.succeed(Schema.decodeUnknownSync(Body)(await request.json()))
      );

      return HttpResponse.json(campaign, { status });
    },
    received: Effect.runPromise(Deferred.await(received)),
  };
};

describe("writing and editing a campaign", () => {
  it("opens Campaign Studio directly with 0 lists and 0 providers and saves a flexible draft", async () => {
    const saved = {
      ...DRAFT,
      from: null,
      listIds: [],
      providerConnectionId: null,
      subject: "Draft without setup",
    };

    const create = answerWith(saved, 201);

    server.use(
      ...ready({ connections: [], lists: [], recipients: 0 }),
      http.post(CAMPAIGNS, create.handler)
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const subject = await screen.findByLabelText("Subject");
    fireEvent.change(subject, { target: { value: "Draft without setup" } });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await expect(create.received).resolves.toMatchObject({
      format: "visual",
      from: null,
      listIds: [],
      providerConnectionId: null,
      subject: "Draft without setup",
    });

    await expect(
      screen.findByRole("heading", { name: "Review & send" })
    ).resolves.toBeDefined();
  });

  it("starts a new draft with the Organization's default connection for Campaigns", async () => {
    const create = answerWith(
      { ...DRAFT, providerConnectionId: RESEND.id },
      201
    );

    server.use(
      ...ready({ connections: [POSTMARK, RESEND] }),
      http.post(CAMPAIGNS, create.handler)
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.change(await screen.findByLabelText("Subject"), {
      target: { value: "Default provider draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await expect(create.received).resolves.toMatchObject({
      from: { email: RESEND.from.email, name: RESEND.from.name },
      providerConnectionId: RESEND.id,
    });
  });

  it("preserves customized From name and From email independently when switching Provider connections", async () => {
    server.use(...ready({ connections: [POSTMARK, RESEND] }));

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    const fromName =
      await screen.findByLabelText<HTMLInputElement>("From name");

    const fromEmail = screen.getByLabelText<HTMLInputElement>("From email");

    expect(fromName.value).toBe("Roast Dispatch");
    expect(fromEmail.value).toBe("hello@roast.example");

    fireEvent.change(fromName, { target: { value: "Custom Sender" } });

    const providerSelect = screen.getByRole("combobox", {
      name: /Provider connection/u,
    });

    fireEvent.click(providerSelect);

    const postmarkOption = await screen.findByRole("option", {
      name: "Postmark",
    });

    fireEvent.pointerDown(postmarkOption, { pointerType: "mouse" });
    fireEvent.pointerUp(postmarkOption, { pointerType: "mouse" });
    fireEvent.click(postmarkOption);

    await waitFor(() => {
      expect(fromEmail.value).toBe("news@acme.example");
    });
    expect(fromName.value).toBe("Custom Sender");
  });

  it("picks included and excluded lists without overlap and shows Segment-only consent boundary", async () => {
    server.use(
      ...ready({
        lists: [ROAST, OFFERS],
        recipients: 18,
        segments: [VIP_SEGMENT],
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    fireEvent.click(
      await screen.findByRole("button", { name: /Add list or segment/u })
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /VIP subscribers/u })
    );

    await expect(
      screen.findByText(/Segment-only sends still reach only contacts/u)
    ).resolves.toBeDefined();

    fireEvent.click(
      await screen.findByRole("option", { name: /Roast of the month/u })
    );

    await waitFor(() => {
      expect(
        screen.queryByText(/Segment-only sends still reach only contacts/u)
      ).toBeNull();
    });

    await expect(screen.findByText("18 recipients")).resolves.toBeDefined();
  });

  it("shows count retry button when recipient count fails", async () => {
    let attempts = 0;

    server.use(
      http.get(RECIPIENT_COUNT, () => {
        attempts += 1;

        if (attempts === 1) {
          return HttpResponse.json({ message: "boom" }, { status: 500 });
        }

        return HttpResponse.json({ recipients: 12 });
      }),
      ...ready({ lists: [ROAST] })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Add list or segment/u })
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /Roast of the month/u })
    );

    await expect(screen.findByText("Couldn’t count")).resolves.toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await expect(screen.findByText("12 recipients")).resolves.toBeDefined();
  });

  it("shows an inline alert and stays on the page when creating a draft fails", async () => {
    server.use(
      ...ready(),
      http.post(CAMPAIGNS, () =>
        HttpResponse.json({ message: "server error" }, { status: 500 })
      )
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.change(await screen.findByLabelText("Subject"), {
      target: { value: "Will fail" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await expect(screen.findByText("Save failed")).resolves.toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>("Subject").value).toBe(
      "Will fail"
    );
  });

  it("disables open and click tracking on hosted installs without a verified tracking domain", async () => {
    server.use(
      ...ready({
        hosted: true,
        organization: {
          ...ACME,
          trackingDomain: null,
          trackingDomainVerifiedAt: null,
        },
      }),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json(billingPayload())
      )
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    const opensSwitch = await screen.findByRole("switch", {
      name: "Track opens",
    });

    const clicksSwitch = screen.getByRole("switch", {
      name: "Track clicks",
    });

    expect(opensSwitch.dataset.disabled).toBeDefined();
    expect(clicksSwitch.dataset.disabled).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Set up tracking domain" })
        .getAttribute("href")
    ).toBe("/settings/tracking-domain");
  });

  it("waits for /api/instance before rendering NewCampaignPage so hosted installs never flash enabled tracking switches", async () => {
    const instanceDeferred = Promise.withResolvers<Response>();

    server.use(
      ...ready({ hosted: true }),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json(billingPayload())
      ),
      http.get("*/api/instance", () => instanceDeferred.promise)
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();

    instanceDeferred.resolve(
      HttpResponse.json({
        hosted: true,
        imageUploadsEnabled: false,
        magicLinkEnabled: false,
        publicPagesOrigin: null,
        setUp: true,
        signUp: "invite-only",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: false,
        trackingCnameTarget: "track.mailquilt.test",
        turnstileSiteKey: null,
      })
    );

    await expect(
      screen.findByRole("button", { name: "Settings" })
    ).resolves.toBeDefined();
  });

  it("shows missing or non-draft states on EditCampaignPage", async () => {
    server.use(
      ...ready(),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({ _tag: "CampaignNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await expect(
      screen.findByRole("heading", { name: "This campaign isn’t here" })
    ).resolves.toBeDefined();
    cleanup();

    server.use(
      ...ready(),
      http.get(CAMPAIGN, () => HttpResponse.json(SENT))
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(SENT.id)}
        organization={organization}
      />
    );

    await expect(
      screen.findByRole("heading", { name: "This campaign can’t be changed" })
    ).resolves.toBeDefined();
  });

  it("preselects segmentId on NewCampaignPage and reports missing segments", async () => {
    server.use(...ready({ segments: [VIP_SEGMENT] }));

    renderWithOrganizations(
      <NewCampaignPage organization={organization} segmentId={VIP_SEGMENT.id} />
    );

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    await expect(screen.findByText("VIP subscribers")).resolves.toBeDefined();
    cleanup();

    server.use(...ready({ segments: [] }));

    renderWithOrganizations(
      <NewCampaignPage organization={organization} segmentId={VIP_SEGMENT.id} />
    );

    await expect(
      screen.findByRole("heading", { name: "Segment not found" })
    ).resolves.toBeDefined();
  });

  it("lets a user pick a template via More menu and keeps existing subject on replacement", async () => {
    server.use(
      ...ready(),
      ...campaignPageDefaults,
      http.get(TEMPLATES_URL, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [
            makeTemplateSummaryFixture({
              id: HTML_TEMPLATE.id,
              name: HTML_TEMPLATE.name,
              subject: HTML_TEMPLATE.subject,
            }),
          ],
          total: 1,
          totalCapped: false,
        })
      ),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(HTML_TEMPLATE)
      )
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.change(await screen.findByLabelText("Subject"), {
      target: { value: "My existing subject" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "More campaign actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Start from template" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Start from template",
    });

    fireEvent.click(
      await within(dialog).findByRole("button", { name: /Spring Dispatch/u })
    );

    await expect(
      screen.findByDisplayValue("<p>Template HTML body</p>")
    ).resolves.toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>("Subject").value).toBe(
      "My existing subject"
    );
  });

  it("keeps a dirty draft mounted when background refetches return non-draft or null and removes cached preview on save", async () => {
    const queryClient = createTestQueryClient();
    let current: typeof DRAFT | typeof SENDING = DRAFT;

    queryClient.setQueryData(
      [
        "organizations",
        organization.id,
        "campaigns",
        "one",
        DRAFT.id,
        "preview",
      ],
      { html: "<p>stale</p>", preheader: null, subject: "stale", text: "stale" }
    );

    server.use(
      ...ready(),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(current)),
      http.put(CAMPAIGN, async ({ request }) => {
        const body = Schema.decodeUnknownSync(Body)(await request.json());

        return HttpResponse.json({
          ...DRAFT,
          revision: 2,
          subject: String(body.subject),
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />,
      { queryClient }
    );

    const subject = await screen.findByLabelText<HTMLInputElement>("Subject");
    fireEvent.change(subject, { target: { value: "Edited while open" } });

    current = SENDING;
    await queryClient.invalidateQueries({
      queryKey: [
        "organizations",
        organization.id,
        "campaigns",
        "one",
        DRAFT.id,
      ],
    });

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("Subject").value).toBe(
        "Edited while open"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await expect(
      screen.findByRole("heading", { name: "Review & send" })
    ).resolves.toBeDefined();

    expect(
      queryClient.getQueryData([
        "organizations",
        organization.id,
        "campaigns",
        "one",
        DRAFT.id,
        "preview",
      ])
    ).toBeUndefined();
  });
});
