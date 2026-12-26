import {
  Campaign,
  CampaignArchiveUpdateInput,
  Organization,
} from "@repo/domain";
import type { CampaignArchiveUpdateInputValue } from "@repo/domain";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { CampaignArchiveSection } from "./campaign-archive-section.tsx";
import { SENT } from "./test-campaigns.ts";

const CampaignJson = Schema.toCodecJson(Campaign);

const ORG_WITH_ARCHIVE = Schema.decodeUnknownSync(Organization)({
  ...ACME,
  publicArchiveEnabled: true,
  publicArchiveSlug: "acme-dispatch",
});

const SENT_CAMPAIGN = Schema.decodeUnknownSync(CampaignJson)({
  ...SENT,
  archiveSlug: "december-roast",
  archivedAt: "2026-11-24T10:45:00.000Z",
  publishedToArchive: true,
});

const UNPUBLISHED_SENT_CAMPAIGN = Schema.decodeUnknownSync(CampaignJson)(SENT);

describe(CampaignArchiveSection, () => {
  afterEach(cleanup);

  it("shows the copyable public issue URL when a sent campaign is published", async () => {
    server.use(organizationsHandler());

    renderWithOrganizations(
      <CampaignArchiveSection
        campaign={SENT_CAMPAIGN}
        organization={ORG_WITH_ARCHIVE}
        publicPagesOrigin="https://pages.mailquilt.test"
      />
    );

    await expect(
      screen.findByText(
        "https://pages.mailquilt.test/archive/acme-dispatch/december-roast"
      )
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeDefined();
  });

  it("saves campaign archive publication toggle via PATCH endpoint", async () => {
    let payload: CampaignArchiveUpdateInputValue | null = null;

    server.use(
      organizationsHandler(),
      http.patch(
        "*/api/organizations/:organizationId/campaigns/:campaignId/archive",
        async ({ request }) => {
          payload = Schema.decodeUnknownSync(CampaignArchiveUpdateInput)(
            await request.json()
          );

          return HttpResponse.json({
            ...SENT,
            archiveSlug: "custom-issue",
            archivedAt: "2026-11-24T10:45:00.000Z",
            publishedToArchive: true,
          });
        }
      )
    );

    renderWithOrganizations(
      <CampaignArchiveSection
        campaign={UNPUBLISHED_SENT_CAMPAIGN}
        organization={ORG_WITH_ARCHIVE}
        publicPagesOrigin="https://pages.mailquilt.test"
      />
    );

    fireEvent.click(
      await screen.findByRole("switch", {
        name: "Publish this issue to the public web archive",
      })
    );
    fireEvent.change(screen.getByLabelText("Issue slug (optional)"), {
      target: { value: "custom-issue" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save archive setting" })
    );

    await expect(
      screen.findByText("Published campaign to public web archive")
    ).resolves.toBeDefined();

    expect(payload).toStrictEqual({
      archiveSlug: "custom-issue",
      publishedToArchive: true,
    });
  });

  it("syncs clean drafts when campaign refetches without overwriting dirty user input", async () => {
    server.use(organizationsHandler());

    const updatedRemote = Schema.decodeUnknownSync(CampaignJson)({
      ...SENT,
      archiveSlug: "other-remote-slug",
      archivedAt: "2026-11-24T10:45:00.000Z",
      publishedToArchive: true,
    });

    const Harness = () => {
      const [campaign, setCampaign] = useState(UNPUBLISHED_SENT_CAMPAIGN);

      return (
        <div>
          <button
            onClick={() => {
              setCampaign(SENT_CAMPAIGN);
            }}
            type="button"
          >
            Sync first
          </button>
          <button
            onClick={() => {
              setCampaign(updatedRemote);
            }}
            type="button"
          >
            Sync second
          </button>
          <CampaignArchiveSection
            campaign={campaign}
            organization={ORG_WITH_ARCHIVE}
            publicPagesOrigin="https://pages.mailquilt.test"
          />
        </div>
      );
    };

    renderWithOrganizations(<Harness />);

    const slugInput = await screen.findByLabelText<HTMLInputElement>(
      "Issue slug (optional)"
    );

    expect(slugInput.value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Sync first" }));

    expect(
      screen.getByLabelText<HTMLInputElement>("Issue slug (optional)").value
    ).toBe("december-roast");

    fireEvent.change(screen.getByLabelText("Issue slug (optional)"), {
      target: { value: "my-custom-slug" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Sync second" }));

    expect(
      screen.getByLabelText<HTMLInputElement>("Issue slug (optional)").value
    ).toBe("my-custom-slug");
  });
});
