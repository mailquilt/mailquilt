import { CampaignDraft, CampaignIdSchema, Organization } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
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

    const toggle = await screen.findByRole("switch", {
      name: "Progressive warm-up ramp",
    });

    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(
      screen.getByText("Day 1: 500, Day 2: 2,000, Day 3: 3,500")
    ).toBeDefined();

    fireEvent.click(screen.getByRole("radio", { name: /Custom/u }));
    fireEvent.change(screen.getByLabelText("Daily limits"), {
      target: { value: "500, 200" },
    });
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Warm-up launch" },
    });
    fireEvent.change(screen.getByLabelText("Content"), {
      target: { value: "<p>Hello!</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await expect(
      screen.findByText(
        "Daily warm-up limits must stay the same or increase each day."
      )
    ).resolves.toBeDefined();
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
    expect(
      screen.getByText("Day 1: 500, Day 2: 1,500, Day 3: 4,000")
    ).toBeDefined();

    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Warm-up launch" },
    });
    fireEvent.change(screen.getByLabelText("Content"), {
      target: { value: "<p>Hello!</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => {
      expect(submitted).toBeDefined();
    });

    expect(submitted?.warmupRamp).toStrictEqual({
      dailyLimits: [500, 1500, 5000],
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

  it("reflects non-24h intervalHours in the warm-up schedule preview when editing a draft", async () => {
    const customIntervalDraft = {
      ...DRAFT,
      warmupRamp: {
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 12,
        preset: "standard",
      },
    };

    server.use(
      ...ready({ recipients: 6000 }),
      http.get(CAMPAIGN, () => HttpResponse.json(customIntervalDraft))
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(customIntervalDraft.id)}
        organization={organization}
      />
    );

    await expect(
      screen.findByText("Schedule preview (12 hours between slices)")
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
