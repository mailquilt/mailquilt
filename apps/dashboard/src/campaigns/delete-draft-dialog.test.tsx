import { CampaignIdSchema, OrganizationIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { DeleteDraftDialog } from "./delete-draft-dialog.tsx";
import { CAMPAIGNS, DRAFT, ORGANIZATION } from "./test-campaigns.ts";

const ORGANIZATION_ID = OrganizationIdSchema.make(ACME.id);
const DRAFT_CAMPAIGN_ID = CampaignIdSchema.make(DRAFT.id);

const REFERENCING_SEGMENT = {
  createdAt: "2026-12-01T09:00:00.000Z",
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
  id: "seg_01h455vb4pex5vsknk084sn02q",
  name: "Launch openers",
  updatedAt: "2026-12-18T09:00:00.000Z",
};

const renderDialog = (
  onDeleted: (deleted: {
    readonly id: string;
    readonly subject: string;
  }) => void = () => {}
) =>
  renderWithOrganizations(
    <DeleteDraftDialog
      campaign={{ id: DRAFT_CAMPAIGN_ID, subject: DRAFT.subject }}
      finalFocus={createRef<HTMLElement | null>()}
      onDeleted={onDeleted}
      onExited={() => {}}
      onOpenChange={() => {}}
      open
      organizationId={ORGANIZATION_ID}
    />
  );

describe(DeleteDraftDialog, () => {
  it("warns via SegmentImpactNotice when a Segment references the draft Campaign and still allows deletion", async () => {
    const deletedTargets: {
      readonly id: string;
      readonly subject: string;
    }[] = [];

    let deleted = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`${ORGANIZATION}/segments`, () =>
        HttpResponse.json([REFERENCING_SEGMENT])
      ),
      http.delete(`${CAMPAIGNS}/:campaignId`, () => {
        deleted = true;

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderDialog((target) => deletedTargets.push(target));

    const dialog = await screen.findByRole("alertdialog", {
      name: `Delete “${DRAFT.subject}”?`,
    });

    await expect(
      within(dialog).findByText("Used in 1 segment")
    ).resolves.toBeDefined();

    const segmentLink = within(dialog).getByRole("link", {
      name: "Launch openers",
    });

    expect(segmentLink.getAttribute("href")).toBe(
      `/segments/${REFERENCING_SEGMENT.id}`
    );

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete draft" })
    );

    await waitFor(() => expect(deleted).toBeTruthy());
    expect(deletedTargets).toStrictEqual([
      { id: DRAFT.id, subject: DRAFT.subject },
    ]);
  });

  it("shows an alert banner when segments cannot be checked for references", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`${ORGANIZATION}/segments`, () =>
        HttpResponse.json({ _tag: "InternalError" }, { status: 500 })
      )
    );

    renderDialog();

    const dialog = await screen.findByRole("alertdialog", {
      name: `Delete “${DRAFT.subject}”?`,
    });

    await expect(
      within(dialog).findByText(
        "Couldn’t check whether any segments reference this campaign."
      )
    ).resolves.toBeDefined();
  });

  it("omits SegmentImpactNotice when no Segment references the draft Campaign", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`${ORGANIZATION}/segments`, () => HttpResponse.json([]))
    );

    renderDialog();

    const dialog = await screen.findByRole("alertdialog", {
      name: `Delete “${DRAFT.subject}”?`,
    });

    await waitFor(() =>
      expect(
        within(dialog).queryByText(/Checking whether any segments/u)
      ).toBeNull()
    );
    expect(within(dialog).queryByText(/Used in/u)).toBeNull();
  });
});
