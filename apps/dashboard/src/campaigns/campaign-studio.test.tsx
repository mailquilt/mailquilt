import { LinkProvider, Sidebar, Toasty } from "@cloudflare/kumo";
import { createEmail, richText } from "@mailquilt/core";
import { CampaignIdSchema, Organization, TemplateIdSchema } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import { parentRouteForOrganizationSwitch } from "../organizations/organizations.tsx";
import {
  ACME,
  renderWithOrganizations,
  TestOrganizationsProvider,
} from "../organizations/test-organizations.tsx";
import { Route as StudioRoute } from "../routes/_app/campaigns/_studio.tsx";
import { Route as EditStudioRoute } from "../routes/_app/campaigns/_studio/$campaignId/edit.tsx";
import { Route as NewStudioRoute } from "../routes/_app/campaigns/_studio/new.tsx";
import { TEMPLATE_VERSION_DEFAULTS } from "../templates/test-templates.ts";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { EditCampaignPage, NewCampaignPage } from "./campaign-form-pages.tsx";
import { StudioEmailClipMeter } from "./email-clip-meter.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  ORGANIZATION,
  POSTMARK,
  ready,
  ROAST,
} from "./test-campaigns.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02z");
const TEMPLATES_URL = `${ORGANIZATION}/templates`;

const makeVisualDoc = (text: string) => {
  const base = createEmail();

  return {
    ...base,
    rows: [
      {
        columns: [
          {
            blocks: [
              {
                id: "blk_visual_1",
                props: { content: richText(text) },
                type: "text" as const,
              },
            ],
            id: "col_visual_1",
            props: {},
            width: 100,
          },
        ],
        id: "row_visual_1",
        props: {},
      },
    ],
  };
};

const VISUAL_DOC = makeVisualDoc("Hello from visual template");

const VISUAL_TEMPLATE = {
  ...TEMPLATE_VERSION_DEFAULTS,
  createdAt: "2026-11-20T09:00:00.000Z",
  document: VISUAL_DOC,
  format: "visual",
  html: "<p>Hello from visual template</p>",
  id: TEMPLATE_ID,
  markdown: null,
  mjml: null,
  name: "Visual Roast Letter",
  requiredVariables: [],
  subject: "Autumn harvest",
  text: "Hello from visual template",
  updatedAt: "2026-11-20T09:00:00.000Z",
};

const Body = Schema.Record(Schema.String, Schema.Unknown);

const StarterOrgRefreshHarness = () => {
  const [org, setOrg] = useState(organization);

  return (
    <>
      <button
        onClick={() =>
          setOrg(new Organization({ ...organization, name: "Renamed Org" }))
        }
        type="button"
      >
        Refresh org
      </button>
      <NewCampaignPage organization={org} starter />
    </>
  );
};

describe("Campaign Studio (#921)", () => {
  it("preserves visual Template document and format instead of flattening to raw HTML", async () => {
    let createdPayload: typeof Body.Type | null = null;

    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST] }),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(VISUAL_TEMPLATE)
      ),
      http.post(CAMPAIGNS, async ({ request }) => {
        createdPayload = Schema.decodeUnknownSync(Body)(await request.json());

        return HttpResponse.json(
          {
            ...DRAFT,
            document: VISUAL_DOC,
            format: "visual",
            html: VISUAL_TEMPLATE.html,
            revision: 1,
            subject: VISUAL_TEMPLATE.subject,
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(
      <NewCampaignPage organization={organization} templateId={TEMPLATE_ID} />
    );

    await expect(
      screen.findByDisplayValue("Autumn harvest")
    ).resolves.toBeDefined();

    expect(
      screen.getByRole("tab", { name: "Visual" }).getAttribute("aria-selected")
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(createdPayload).not.toBeNull();
    });

    expect(createdPayload).toMatchObject({
      document: VISUAL_DOC,
      format: "visual",
      subject: "Autumn harvest",
    });
  });

  it("blocks Review & send with an inline error when Subject is empty", async () => {
    let saveCalls = 0;

    server.use(
      ...ready({ connections: [], lists: [], recipients: 0 }),
      http.post(CAMPAIGNS, () => {
        saveCalls += 1;

        return HttpResponse.json(DRAFT, { status: 201 });
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Review & send" })
    );

    await expect(
      screen.findByText("Enter a subject line before sending.")
    ).resolves.toBeDefined();
    expect(saveCalls).toBe(0);
    expect(screen.queryByRole("heading", { name: "Review & send" })).toBeNull();
  });

  it("reveals and hides the collapsible Preview text row cleanly", async () => {
    server.use(...ready());

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    expect(screen.queryByLabelText("Preview text")).toBeNull();

    fireEvent.click(
      await screen.findByRole("button", { name: "Preview text" })
    );

    const previewInput =
      await screen.findByLabelText<HTMLInputElement>("Preview text");

    fireEvent.change(previewInput, {
      target: { value: "Freshly roasted beans inside" },
    });
    expect(previewInput.value).toBe("Freshly roasted beans inside");

    fireEvent.click(screen.getByRole("button", { name: "Hide preview text" }));
    expect(screen.queryByLabelText("Preview text")).toBeNull();
  });

  it("handles 409 CampaignRevisionConflict with Keep my draft and Reload latest recovery", async () => {
    const putRevisions: unknown[] = [];

    server.use(
      ...ready(),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          revision: 2,
          subject: "Initial server subject",
        })
      ),
      http.put(CAMPAIGN, async ({ request }) => {
        const body = Schema.decodeUnknownSync(Body)(await request.json());
        putRevisions.push(body.expectedRevision);

        if (body.expectedRevision === 2) {
          return HttpResponse.json(
            {
              _tag: "CampaignRevisionConflict",
              campaignId: DRAFT.id,
              currentRevision: 5,
              expectedRevision: 2,
            },
            { status: 409 }
          );
        }

        return HttpResponse.json({
          ...DRAFT,
          revision: 6,
          subject: String(body.subject),
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    const subject = await screen.findByLabelText<HTMLInputElement>("Subject");
    fireEvent.change(subject, { target: { value: "My local revision" } });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await expect(
      screen.findByText("This draft was updated in another tab")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Keep my draft" }));

    await waitFor(() => {
      expect(putRevisions).toStrictEqual([2, 5]);
    });

    await waitFor(() => {
      expect(
        screen.queryByText("This draft was updated in another tab")
      ).toBeNull();
    });
  });

  it("reloads the latest server draft when clicking Reload latest on conflict", async () => {
    let serverSubject = "Original draft";
    let serverRevision = 1;

    server.use(
      ...ready(),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          revision: serverRevision,
          subject: serverSubject,
        })
      ),
      http.put(CAMPAIGN, () => {
        serverSubject = "Updated in another tab";
        serverRevision = 3;

        return HttpResponse.json(
          {
            _tag: "CampaignRevisionConflict",
            campaignId: DRAFT.id,
            currentRevision: 3,
            expectedRevision: 1,
          },
          { status: 409 }
        );
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    fireEvent.change(await screen.findByLabelText("Subject"), {
      target: { value: "Stale local edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await expect(
      screen.findByText("This draft was updated in another tab")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Reload latest" }));

    await expect(
      screen.findByDisplayValue("Updated in another tab")
    ).resolves.toBeDefined();
  });

  it("confirms before switching away from Visual when visual blocks exist", async () => {
    server.use(
      ...ready(),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          document: VISUAL_DOC,
          format: "visual",
          html: "<p>Visual content</p>",
          revision: 1,
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue(DRAFT.subject);

    fireEvent.click(screen.getByRole("tab", { name: "HTML" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Switch to HTML?",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Switch to HTML" })
    );

    await expect(screen.findByLabelText("HTML")).resolves.toBeDefined();
  });

  it("opens Review & send drawer with readiness blockers and allows inline test send when ready", async () => {
    let sentTestTo: string | null = null;

    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 3 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(`${CAMPAIGN}/test-send`, async ({ request }) => {
        const body = Schema.decodeUnknownSync(Body)(await request.json());
        sentTestTo = String(body.to);

        return HttpResponse.json({
          messageId: "<test@acme.example>",
          to: sentTestTo,
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Review & send" })
    );

    const drawerHeading = await screen.findByRole("heading", {
      name: "Review & send",
    });

    expect(drawerHeading).toBeDefined();

    const testEmailInput = screen.getByLabelText("Send a test email");
    fireEvent.change(testEmailInput, { target: { value: "qa@acme.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Send test" }));

    await waitFor(() => {
      expect(sentTestTo).toBe("qa@acme.example");
    });

    await expect(
      screen.findByText("Test email sent to qa@acme.example.")
    ).resolves.toBeDefined();
  });

  it("escalates StudioEmailClipMeter in place to a clickable danger popover over 102 KB", async () => {
    const hugeHtml = `<p>${"coffee ".repeat(20_000)}</p>`;

    render(
      <StudioEmailClipMeter
        html={hugeHtml}
        organization={organization}
        preheader={null}
        publicPagesOrigin={null}
        trackClicks={false}
        trackOpens={false}
      />
    );

    const clipButton = screen.getByRole("button", {
      name: /Gmail will clip this email/u,
    });

    fireEvent.click(clipButton);

    await expect(
      screen.findByText(/Gmail hides footers over 102 KB/u)
    ).resolves.toBeDefined();
  });

  it("chains edits made while the initial create save is in flight onto PUT with the created ID", async () => {
    let postCount = 0;

    const putCalls: {
      readonly id: string;
      readonly subject: string;
      readonly expectedRevision: unknown;
    }[] = [];

    const { promise: postGate, resolve: resolvePost } =
      Promise.withResolvers<undefined>();

    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 3 }),
      ...campaignPageDefaults,
      http.post(CAMPAIGNS, async ({ request }) => {
        postCount += 1;
        const body = Schema.decodeUnknownSync(Body)(await request.json());
        await postGate;

        return HttpResponse.json(
          {
            ...DRAFT,
            revision: 1,
            subject: String(body.subject),
          },
          { status: 201 }
        );
      }),
      http.put(`${CAMPAIGNS}/:campaignId`, async ({ params, request }) => {
        const body = Schema.decodeUnknownSync(Body)(await request.json());

        putCalls.push({
          expectedRevision: body.expectedRevision,
          id: String(params.campaignId),
          subject: String(body.subject),
        });

        return HttpResponse.json({
          ...DRAFT,
          revision: 2,
          subject: String(body.subject),
        });
      })
    );

    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      renderWithOrganizations(<NewCampaignPage organization={organization} />);

      const subject = await screen.findByLabelText<HTMLInputElement>("Subject");
      fireEvent.change(subject, { target: { value: "First subject" } });
      await vi.advanceTimersByTimeAsync(1300);

      await waitFor(() => {
        expect(postCount).toBe(1);
      });

      fireEvent.change(subject, { target: { value: "Edited mid-flight" } });
      fireEvent.click(screen.getByRole("button", { name: "Review & send" }));
      resolvePost(undefined);

      await waitFor(() => {
        expect(putCalls).toStrictEqual([
          {
            expectedRevision: 1,
            id: DRAFT.id,
            subject: "Edited mid-flight",
          },
        ]);
      });

      expect(postCount).toBe(1);
      await expect(
        screen.findByRole("heading", { name: "Review & send" })
      ).resolves.toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("recovers a corrupt visual campaign into HTML mode when clicking Open as HTML", async () => {
    server.use(
      ...ready(),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          document: { broken: true },
          format: "visual",
          html: "<p>Fallback HTML</p>",
          revision: 1,
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Open as HTML" })
    );

    await expect(
      screen.findByDisplayValue("<p>Fallback HTML</p>")
    ).resolves.toBeDefined();
  });

  it("seeds a Brand Kit-styled visual starter draft when opened with starter=true and zero providers/lists, preserves edits across org refetches, and still enforces send guardrails", async () => {
    server.use(
      ...ready({ connections: [], lists: [] }),
      ...campaignPageDefaults,
      http.post(CAMPAIGNS, async ({ request }) => {
        const body = Schema.decodeUnknownSync(Body)(await request.json());

        return HttpResponse.json(
          {
            ...DRAFT,
            from: null,
            listIds: [],
            providerConnectionId: null,
            revision: 1,
            subject: String(body.subject),
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<StarterOrgRefreshHarness />);

    const subjectInput = await screen.findByLabelText<HTMLInputElement>(
      "Subject",
      {},
      { timeout: 5000 }
    );

    expect(subjectInput.value).toBe(`Welcome to ${organization.name}`);

    fireEvent.change(subjectInput, {
      target: { value: "Our spring launch note" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh org" }));

    expect(subjectInput.value).toBe("Our spring launch note");

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    const reviewDrawer = await screen.findByRole(
      "dialog",
      { name: "Review & send" },
      { timeout: 5000 }
    );

    expect(
      within(reviewDrawer)
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled")
    ).toBeTruthy();
  });

  it("stops retrying autosave after a non-conflict save failure until the user edits", async () => {
    let putCount = 0;

    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 3 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          revision: 1,
          subject: "Original subject",
        })
      ),
      http.put(CAMPAIGN, () => {
        putCount += 1;

        return HttpResponse.json(
          { _tag: "BillingAccountReadOnly" },
          { status: 402 }
        );
      })
    );

    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      renderWithOrganizations(
        <EditCampaignPage
          campaignId={CampaignIdSchema.make(DRAFT.id)}
          organization={organization}
        />
      );

      const subject = await screen.findByLabelText<HTMLInputElement>("Subject");
      fireEvent.change(subject, { target: { value: "Edited once" } });
      await vi.advanceTimersByTimeAsync(1300);

      await waitFor(() => {
        expect(putCount).toBe(1);
      });

      await vi.advanceTimersByTimeAsync(4000);
      expect(putCount).toBe(1);

      fireEvent.change(subject, { target: { value: "Edited twice" } });
      await vi.advanceTimersByTimeAsync(1300);

      await waitFor(() => {
        expect(putCount).toBe(2);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes Review & send drawer when clicking Edit email on a clip warning", async () => {
    const hugeHtml = `<p>${"roast ".repeat(20_000)}</p>`;

    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 3 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          format: "html",
          html: hugeHtml,
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Review & send" })
    );

    const reviewDrawer = await screen.findByRole("dialog", {
      name: "Review & send",
    });

    fireEvent.click(
      within(reviewDrawer).getByRole("button", { name: "Edit email" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Review & send" })
      ).toBeNull();
    });
  });

  it("surfaces gone and already refusals inside Review & send drawer with error banners", async () => {
    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 3 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT)),
      http.post(`${CAMPAIGN}/send`, () =>
        HttpResponse.json(
          { _tag: "CampaignNotFound", campaignId: DRAFT.id },
          { status: 404 }
        )
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Review & send" })
    );

    const reviewDrawer = await screen.findByRole("dialog", {
      name: "Review & send",
    });

    fireEvent.click(
      within(reviewDrawer).getByRole("button", { name: "Send now" })
    );

    const confirmDialog = await screen.findByRole("dialog", {
      name: "Send this campaign now?",
    });

    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Send now" })
    );

    await expect(
      within(reviewDrawer).findByText("This campaign was deleted")
    ).resolves.toBeDefined();
    expect(
      within(reviewDrawer)
        .getByRole("button", { name: "Send now" })
        .hasAttribute("disabled")
    ).toBeTruthy();
  });

  it("keeps Review & send drawer open when pressing Escape inside SendCampaignDialog", async () => {
    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 3 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(DRAFT))
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Review & send" })
    );

    const reviewDrawer = await screen.findByRole("dialog", {
      name: "Review & send",
    });

    fireEvent.click(
      within(reviewDrawer).getByRole("button", { name: "Send now" })
    );

    const confirmDialog = await screen.findByRole("dialog", {
      name: "Send this campaign now?",
    });

    fireEvent.keyDown(confirmDialog, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Send this campaign now?" })
      ).toBeNull();
    });

    expect(screen.getByRole("dialog", { name: "Review & send" })).toBeDefined();
  });

  it("clears stale recipient counts when removing all lists in Settings", async () => {
    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 500 }),
      ...campaignPageDefaults
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    const settingsDrawer = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    fireEvent.click(
      within(settingsDrawer).getByRole("switch", { name: "A/B test" })
    );
    await expect(
      within(settingsDrawer).findByText(
        /10% Variant A \(50\), 10% Variant B \(50\)/u
      )
    ).resolves.toBeDefined();

    fireEvent.click(
      within(settingsDrawer).getByRole("button", {
        name: `Remove list ${ROAST.name}`,
      })
    );

    await expect(
      within(settingsDrawer).findByText(
        "Split: 10% Variant A, 10% Variant B, 80% holdout sent after 4 hours."
      )
    ).resolves.toBeDefined();
  });

  it("keeps CampaignSettingsDrawer open when pressing Escape while a sibling dialog is open", async () => {
    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 500 }),
      ...campaignPageDefaults
    );

    renderWithOrganizations(
      <>
        <NewCampaignPage organization={organization} />
        <dialog aria-label="Sibling dialog" open>
          <button type="button">Inside sibling</button>
        </dialog>
      </>
    );

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    const settingsDrawer = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    fireEvent.keyDown(document, { key: "Escape" });

    expect(settingsDrawer).toBeDefined();
    expect(
      screen.getByRole("dialog", { name: "Campaign settings" })
    ).toBeDefined();
  });

  it("keeps CampaignStudio mounted and Subject focused across first autosave on /_app/campaigns/_studio and resets on /campaigns/new", async () => {
    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST], recipients: 3 }),
      ...campaignPageDefaults,
      http.post(CAMPAIGNS, () =>
        HttpResponse.json(
          {
            ...DRAFT,
            revision: 1,
            subject: "Router synced draft",
          },
          { status: 201 }
        )
      )
    );

    const history = createMemoryHistory({
      initialEntries: ["/campaigns/new"],
    });

    const rootRoute = createRootRoute({ component: Outlet });

    const appRoute = createRoute({
      component: () => (
        <AccountContext
          value={{
            email: "ada@example.com",
            id: "u",
            instanceAdmin: false,
            name: "Ada",
          }}
        >
          <TestOrganizationsProvider>
            <LinkProvider component={RouterLink}>
              <Toasty>
                <Sidebar.Provider>
                  <Outlet />
                </Sidebar.Provider>
              </Toasty>
            </LinkProvider>
          </TestOrganizationsProvider>
        </AccountContext>
      ),
      getParentRoute: () => rootRoute,
      id: "_app",
    });

    const StudioComponent = StudioRoute.options.component;
    const NewComponent = NewStudioRoute.options.component;
    const EditComponent = EditStudioRoute.options.component;

    const campaignsRoute = createRoute({
      component: Outlet,
      getParentRoute: () => appRoute,
      path: "/campaigns",
    });

    const studioRoute = createRoute({
      component: StudioComponent,
      getParentRoute: () => campaignsRoute,
      id: "_studio",
    });

    const newRoute = createRoute({
      component: NewComponent,
      getParentRoute: () => studioRoute,
      path: "/new",
    });

    const editRoute = createRoute({
      component: EditComponent,
      getParentRoute: () => studioRoute,
      path: "/$campaignId/edit",
    });

    const router = createRouter({
      history,
      routeTree: rootRoute.addChildren([
        appRoute.addChildren([
          campaignsRoute.addChildren([
            studioRoute.addChildren([newRoute, editRoute]),
          ]),
        ]),
      ]),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    const initialSubject = await screen.findByLabelText("Subject");
    initialSubject.focus();
    fireEvent.change(initialSubject, {
      target: { value: "Router synced draft" },
    });

    expect(document.activeElement).toBe(initialSubject);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        `/campaigns/${DRAFT.id}/edit`
      );
    });

    expect({
      activeAfterSave: document.activeElement === initialSubject,
      orgSwitchTarget: parentRouteForOrganizationSwitch(
        router.state.location.pathname
      ),
      sameInputNode: screen.getByLabelText("Subject") === initialSubject,
    }).toStrictEqual({
      activeAfterSave: true,
      orgSwitchTarget: { to: "/campaigns" },
      sameInputNode: true,
    });

    await router.navigate({ to: "/campaigns/new" });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/campaigns/new");
    });

    const resetSubject = await screen.findByLabelText("Subject");
    expect({
      isFreshInput: resetSubject !== initialSubject,
      value: resetSubject instanceof HTMLInputElement ? resetSubject.value : "",
    }).toStrictEqual({
      isFreshInput: true,
      value: "",
    });
  });
});
