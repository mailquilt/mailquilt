import { CampaignDraft, CampaignIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { EditCampaignPage, NewCampaignPage } from "./campaign-form-pages.tsx";
import { CampaignPage } from "./campaign-page.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  POSTMARK,
  ready,
  SENDING,
} from "./test-campaigns.ts";
import { parseWarmupIntervalHours } from "./warmup-ramp-fields.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const decodeDraft = Schema.decodeUnknownSync(CampaignDraft);

describe("Campaign progressive warm-up ramp UI", () => {
  it("validates custom warm-up limits before submitting", async () => {
    let submittedCount = 0;

    server.use(
      ...ready({ recipients: 6000 }),
      http.post(CAMPAIGNS, () => {
        submittedCount += 1;

        return HttpResponse.json(DRAFT, { status: 201 });
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Add list or segment/u })
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /Roast of the month/u })
    );

    const toggle = await screen.findByRole("switch", {
      name: "Progressive warm-up ramp",
    });

    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    await expect(
      screen.findByText("Day 1: 500, Day 2: 2,000, Day 3: 3,500")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("radio", { name: /Custom/u }));
    fireEvent.change(screen.getByLabelText("Daily limits"), {
      target: { value: "500, 200" },
    });

    await expect(
      screen.findByText(
        "Daily warm-up limits must stay the same or increase each day."
      )
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Warm-up launch" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    expect(submittedCount).toBe(0);
  });

  it("submits custom warmupRamp payload with live schedule preview", async () => {
    let submitted: typeof CampaignDraft.Type | undefined;

    server.use(
      ...ready({ recipients: 6000 }),
      http.post(CAMPAIGNS, async ({ request }) => {
        submitted = decodeDraft(await request.json());

        return HttpResponse.json(
          {
            ...DRAFT,
            warmupRamp: {
              dailyLimits: [500, 1500, 5000],
              intervalHours: 24,
              preset: "custom",
            },
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Add list or segment/u })
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /Roast of the month/u })
    );

    fireEvent.click(
      await screen.findByRole("switch", {
        name: "Progressive warm-up ramp",
      })
    );
    fireEvent.click(screen.getByRole("radio", { name: /Custom/u }));
    const dailyLimitsInput = screen.getByLabelText("Daily limits");

    expect(dailyLimitsInput.getAttribute("type")).toBe("text");
    expect(dailyLimitsInput.getAttribute("inputmode")).toBeNull();
    fireEvent.change(dailyLimitsInput, {
      target: { value: "500, 1500, 5000" },
    });
    await expect(
      screen.findByText("Day 1: 500, Day 2: 1,500, Day 3: 4,000")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Warm-up launch" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(submitted).toBeDefined();
    });

    expect(submitted?.warmupRamp).toStrictEqual({
      dailyLimits: [500, 1500, 5000],
      intervalHours: 24,
      preset: "custom",
    });
  });

  it("renders live warm-up progress on an active ramping campaign waiting for the next daily slice", async () => {
    const rampingCampaign = {
      ...SENDING,
      recipients: { failed: 0, sent: 2500, total: 14_000 },
      warmupCurrentDayLimit: 2000,
      warmupDay: 2,
      warmupDaySentCount: 2000,
      warmupNextSliceAt: "2026-11-26T10:42:00.000Z",
      warmupRamp: {
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 24,
        preset: "standard",
      },
    };

    server.use(
      ...ready({ recipients: 14_000 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(rampingCampaign))
    );

    renderWithOrganizations(
      <CampaignPage
        campaignId={CampaignIdSchema.make(rampingCampaign.id)}
        organization={organization}
      />
    );

    await expect(
      screen.findByRole("heading", {
        name: "Warm-up ramp waiting for next slice",
      })
    ).resolves.toBeDefined();
    expect(screen.getByText("Day 2 of 4")).toBeDefined();
    expect(screen.getByText(/Next slice \(Day 3\)/u)).toBeDefined();
  });

  it("surfaces guardrail pause clearly inside warm-up progress when auto-paused mid-ramp", async () => {
    const autoPausedRamp = {
      ...SENDING,
      pauseDetail:
        "Hard-bounce rate reached 3.2% (16 of 500 sent, limit: 2.0%).",
      pauseReason: "hard-bounce-rate",
      recipients: { failed: 0, sent: 500, total: 8000 },
      status: "paused",
      warmupCurrentDayLimit: 500,
      warmupDay: 1,
      warmupDaySentCount: 500,
      warmupNextSliceAt: "2026-11-26T10:42:00.000Z",
      warmupRamp: {
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 24,
        preset: "standard",
      },
    };

    server.use(
      ...ready({ recipients: 8000 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(autoPausedRamp))
    );

    renderWithOrganizations(
      <CampaignPage
        campaignId={CampaignIdSchema.make(autoPausedRamp.id)}
        organization={organization}
      />
    );

    await expect(
      screen.findByRole("heading", {
        name: "Warm-up ramp paused on Day 1",
      })
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Paused by deliverability guardrails. Delayed slices wait until you resume."
      )
    ).toBeDefined();
  });

  it("clamps sample size to Day 1 cap in SendCampaignDialog and adjusts copy when sample equals Day 1 cap", async () => {
    const conservativeSampleDraft = {
      ...DRAFT,
      sampleFirst: true,
      warmupRamp: {
        dailyLimits: [250, 1000, 3000, 10_000],
        intervalHours: 24,
        preset: "conservative",
      },
    };

    const feedbackConnection = {
      ...POSTMARK,
      name: "Amazon SES",
      webhookConfigured: true,
    };

    server.use(
      ...ready({ connections: [feedbackConnection], recipients: 20_000 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(conservativeSampleDraft))
    );

    renderWithOrganizations(
      <CampaignPage
        campaignId={CampaignIdSchema.make(conservativeSampleDraft.id)}
        organization={organization}
      />
    );

    const sendButton = await screen.findByRole("button", { name: "Send now" });

    await waitFor(() => {
      expect(sendButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(sendButton);

    const dialog = await screen.findByRole("dialog");

    expect(
      within(dialog).getByText("Send 250-contact sample first?")
    ).toBeDefined();
    expect(
      within(dialog).getByText(
        /Mailquilt sends a 250-contact sample \(Day 1’s full warm-up cap\) through Amazon SES, waits 30 minutes, then schedules Day 2 and later warm-up slices/u
      )
    ).toBeDefined();
    expect(within(dialog).queryByText(/finishes Day 1/u)).toBeNull();
  });

  it("hydrates existing draft intervalHours into input and quick-pick state and saves updated intervalHours", async () => {
    let submitted: typeof CampaignDraft.Type | undefined;

    const customIntervalDraft = {
      ...DRAFT,
      warmupRamp: {
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 36,
        preset: "standard",
      },
    };

    server.use(
      ...ready({ recipients: 6000 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(customIntervalDraft)),
      http.put(CAMPAIGN, async ({ request }) => {
        submitted = decodeDraft(await request.json());

        return HttpResponse.json({
          ...customIntervalDraft,
          revision: 2,
          warmupRamp: {
            dailyLimits: [500, 2000, 10_000],
            intervalHours: 24,
            preset: "standard",
          },
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(customIntervalDraft.id)}
        organization={organization}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    await expect(
      screen.findByText("Schedule preview (36 hours between slices)")
    ).resolves.toBeDefined();

    const intervalInput = screen.getByLabelText("Hours between slices");

    expect({
      pressed24: screen
        .getByRole("button", { name: "24h" })
        .getAttribute("aria-pressed"),
      pressed36: screen
        .getByRole("button", { name: "36h" })
        .getAttribute("aria-pressed"),
      value: intervalInput.getAttribute("value"),
    }).toStrictEqual({
      pressed24: "false",
      pressed36: "true",
      value: "36",
    });

    fireEvent.click(screen.getByRole("button", { name: "24h" }));
    expect({
      preview: screen.getByText("Schedule preview (24 hours between slices)")
        .textContent,
      value: intervalInput.getAttribute("value"),
    }).toStrictEqual({
      preview: "Schedule preview (24 hours between slices)",
      value: "24",
    });

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(submitted).toBeDefined();
    });

    expect(submitted?.warmupRamp).toStrictEqual({
      intervalHours: 24,
      preset: "standard",
    });
  });

  it("updates intervalHours via quick-pick buttons and submits selected intervalHours", async () => {
    let submitted: typeof CampaignDraft.Type | undefined;

    server.use(
      ...ready({ recipients: 6000 }),
      http.post(CAMPAIGNS, async ({ request }) => {
        submitted = decodeDraft(await request.json());

        return HttpResponse.json(
          {
            ...DRAFT,
            warmupRamp: {
              dailyLimits: [500, 2000, 10_000],
              intervalHours: 36,
              preset: "standard",
            },
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Add list or segment/u })
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /Roast of the month/u })
    );

    fireEvent.click(
      await screen.findByRole("switch", {
        name: "Progressive warm-up ramp",
      })
    );

    const intervalInput = screen.getByLabelText("Hours between slices");

    const readIntervalState = () => ({
      pressed12: screen
        .getByRole("button", { name: "12h" })
        .getAttribute("aria-pressed"),
      pressed24: screen
        .getByRole("button", { name: "24h" })
        .getAttribute("aria-pressed"),
      pressed36: screen
        .getByRole("button", { name: "36h" })
        .getAttribute("aria-pressed"),
      pressed48: screen
        .getByRole("button", { name: "48h" })
        .getAttribute("aria-pressed"),
      value: intervalInput.getAttribute("value"),
    });

    expect({
      ...readIntervalState(),
      inputMode: intervalInput.getAttribute("inputmode"),
      type: intervalInput.getAttribute("type"),
    }).toStrictEqual({
      inputMode: "numeric",
      pressed12: "false",
      pressed24: "true",
      pressed36: "false",
      pressed48: "false",
      type: "text",
      value: "24",
    });

    fireEvent.click(screen.getByRole("button", { name: "12h" }));

    const after12 = {
      ...readIntervalState(),
      preview: screen.getByText("Schedule preview (12 hours between slices)")
        .textContent,
    };

    fireEvent.click(screen.getByRole("button", { name: "48h" }));

    const after48 = {
      ...readIntervalState(),
      preview: screen.getByText("Schedule preview (48 hours between slices)")
        .textContent,
    };

    fireEvent.click(screen.getByRole("button", { name: "36h" }));

    const after36 = {
      ...readIntervalState(),
      preview: screen.getByText("Schedule preview (36 hours between slices)")
        .textContent,
    };

    expect({ after12, after36, after48 }).toStrictEqual({
      after12: {
        pressed12: "true",
        pressed24: "false",
        pressed36: "false",
        pressed48: "false",
        preview: "Schedule preview (12 hours between slices)",
        value: "12",
      },
      after36: {
        pressed12: "false",
        pressed24: "false",
        pressed36: "true",
        pressed48: "false",
        preview: "Schedule preview (36 hours between slices)",
        value: "36",
      },
      after48: {
        pressed12: "false",
        pressed24: "false",
        pressed36: "false",
        pressed48: "true",
        preview: "Schedule preview (48 hours between slices)",
        value: "48",
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Warm-up 36h launch" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(submitted).toBeDefined();
    });

    expect(submitted?.warmupRamp).toStrictEqual({
      intervalHours: 36,
      preset: "standard",
    });
  });

  it("supports typing a custom valid intervalHours integer and clears quick-pick pressed state", async () => {
    let submitted: typeof CampaignDraft.Type | undefined;

    server.use(
      ...ready({ recipients: 6000 }),
      http.post(CAMPAIGNS, async ({ request }) => {
        submitted = decodeDraft(await request.json());

        return HttpResponse.json(
          {
            ...DRAFT,
            warmupRamp: {
              dailyLimits: [500, 2000, 10_000],
              intervalHours: 18,
              preset: "standard",
            },
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Add list or segment/u })
    );
    fireEvent.click(
      await screen.findByRole("option", { name: /Roast of the month/u })
    );

    fireEvent.click(
      await screen.findByRole("switch", {
        name: "Progressive warm-up ramp",
      })
    );

    fireEvent.change(screen.getByLabelText("Hours between slices"), {
      target: { value: "18" },
    });

    for (const label of ["12h", "24h", "36h", "48h"]) {
      expect(
        screen.getByRole("button", { name: label }).getAttribute("aria-pressed")
      ).toBe("false");
    }

    await expect(
      screen.findByText("Schedule preview (18 hours between slices)")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Warm-up custom 18h" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(submitted).toBeDefined();
    });

    expect(submitted?.warmupRamp).toStrictEqual({
      intervalHours: 18,
      preset: "standard",
    });
  });

  it.each(["6", "72", "24.5", "", "abc"])(
    "shows inline validation error and blocks submission for invalid intervalHours %j",
    async (invalidValue) => {
      let submittedCount = 0;

      server.use(
        ...ready({ recipients: 6000 }),
        http.post(CAMPAIGNS, () => {
          submittedCount += 1;

          return HttpResponse.json(DRAFT, { status: 201 });
        })
      );

      renderWithOrganizations(<NewCampaignPage organization={organization} />);

      fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
      fireEvent.click(
        await screen.findByRole("switch", {
          name: "Progressive warm-up ramp",
        })
      );
      fireEvent.change(screen.getByLabelText("Hours between slices"), {
        target: { value: invalidValue },
      });

      await expect(
        screen.findByText("Enter a whole number between 12 and 48 hours.")
      ).resolves.toBeDefined();
      expect(
        screen
          .getByLabelText("Hours between slices")
          .getAttribute("aria-invalid")
      ).toBe("true");
      expect(screen.getByText("Schedule preview")).toBeDefined();
      expect(screen.queryByText(/hours between slices\)/u)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      fireEvent.change(screen.getByLabelText("Subject"), {
        target: { value: "Warm-up invalid interval" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Review & send" }));
      expect(submittedCount).toBe(0);
    }
  );

  it.each([
    [" 24 ", 24],
    ["024", 24],
    ["12", 12],
    ["48", 48],
    ["11", null],
    ["49", null],
    ["+24", null],
    ["24e0", null],
    ["NaN", null],
    ["٢٤", null],
  ] as const)(
    "parses warmup intervalHours edge input %j as %j",
    (raw, expected) => {
      expect(parseWarmupIntervalHours(raw)).toBe(expected);
    }
  );

  it("allows saving cleanly when progressive warm-up ramp is toggled off after an invalid interval", async () => {
    let submitted: typeof CampaignDraft.Type | undefined;

    server.use(
      ...ready({ recipients: 6000 }),
      http.post(CAMPAIGNS, async ({ request }) => {
        submitted = decodeDraft(await request.json());

        return HttpResponse.json(DRAFT, { status: 201 });
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));

    const toggle = await screen.findByRole("switch", {
      name: "Progressive warm-up ramp",
    });

    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Hours between slices"), {
      target: { value: "6" },
    });

    await expect(
      screen.findByText("Enter a whole number between 12 and 48 hours.")
    ).resolves.toBeDefined();

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Disable warmup after invalid interval" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(submitted).toBeDefined();
    });

    expect(submitted?.warmupRamp).toBeNull();
  });

  it("tracks dirty state across intervalHours edits and reconciles clean drafts on background refetch", async () => {
    const queryClient = createTestQueryClient();

    let currentDraft = {
      ...DRAFT,
      warmupRamp: {
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 36,
        preset: "standard" as const,
      },
    };

    server.use(
      ...ready({ recipients: 6000 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(currentDraft))
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />,
      { queryClient }
    );

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    await screen.findByText("Schedule preview (36 hours between slices)");

    const intervalInput = screen.getByLabelText<HTMLInputElement>(
      "Hours between slices"
    );

    fireEvent.click(screen.getByRole("button", { name: "24h" }));
    expect(intervalInput.value).toBe("24");

    currentDraft = {
      ...currentDraft,
      warmupRamp: {
        ...currentDraft.warmupRamp,
        intervalHours: 48,
      },
    };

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
      expect(intervalInput.value).toBe("24");
    });

    fireEvent.click(screen.getByRole("button", { name: "36h" }));

    await expect(
      screen.findByText("Schedule preview (48 hours between slices)")
    ).resolves.toBeDefined();
    expect(intervalInput.value).toBe("48");
  });

  it("shows configured warm-up slice interval in CampaignPage Delivery & tracking summary", async () => {
    const customIntervalDraft = {
      ...DRAFT,
      warmupRamp: {
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 36,
        preset: "standard" as const,
      },
    };

    server.use(
      ...ready({ recipients: 6000 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(customIntervalDraft))
    );

    renderWithOrganizations(
      <CampaignPage
        campaignId={CampaignIdSchema.make(customIntervalDraft.id)}
        organization={organization}
      />
    );

    await expect(
      screen.findByText(
        "Standard (Day 1: 500, Day 2: 2,000, Day 3: 3,500; 36 hours between slices)"
      )
    ).resolves.toBeDefined();
  });

  it("shows sample health check state inside warm-up progress during the 30-minute sample hold", async () => {
    const waitingSampleRamp = {
      ...SENDING,
      recipients: { failed: 0, sent: 100, total: 5000 },
      sampleEvaluateAt: "2026-11-24T11:12:00.000Z",
      sampleEvaluatedAt: null,
      sampleFirst: true,
      sampleSize: 100,
      warmupCurrentDayLimit: 500,
      warmupDay: 1,
      warmupDaySentCount: 100,
      warmupNextSliceAt: null,
      warmupRamp: {
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 24,
        preset: "standard",
      },
    };

    server.use(
      ...ready({ recipients: 5000 }),
      ...campaignPageDefaults,
      http.get(CAMPAIGN, () => HttpResponse.json(waitingSampleRamp))
    );

    renderWithOrganizations(
      <CampaignPage
        campaignId={CampaignIdSchema.make(waitingSampleRamp.id)}
        organization={organization}
      />
    );

    await expect(
      screen.findByRole("heading", {
        name: "Warm-up ramp waiting on sample check",
      })
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Sample health check underway. Remaining warm-up sends wait until it passes."
      )
    ).toBeDefined();
  });
});
