import {
  InvitationIdSchema,
  OrganizationIdSchema,
  PendingInvitation,
} from "@repo/domain";
import { fireEvent, screen } from "@testing-library/react";
import { DateTime } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { PendingInvitationsHome } from "./pending-invitations-section.tsx";
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";

const PENDING_INVITE = new PendingInvitation({
  createdAt: DateTime.makeUnsafe("2026-12-09T10:00:00.000Z"),
  expiresAt: DateTime.makeUnsafe("2026-12-16T10:00:00.000Z"),
  id: InvitationIdSchema.make("inv_01h455vb4pex5vsknk084sn02q"),
  organizationId: OrganizationIdSchema.make(BOLT.id),
  organizationName: BOLT.name,
  role: "admin",
});

describe("Pending invitations home section", () => {
  it("accepts a pending invitation in one click and confirms with a toast", async () => {
    let organizations: readonly (typeof BOLT)[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(organizations)),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      http.post(`*/api/invitations/pending/${PENDING_INVITE.id}/accept`, () => {
        organizations = [BOLT];

        return HttpResponse.json(BOLT);
      })
    );

    renderWithOrganizations(
      <PendingInvitationsHome
        firstName="Priya"
        invitations={[PENDING_INVITE]}
      />
    );

    await expect(
      screen.findByRole("heading", { name: /You have an invitation waiting/u })
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", {
        name: `Accept invitation to ${BOLT.name}`,
      })
    );

    await expect(
      screen.findByText(`Joined ${BOLT.name}`)
    ).resolves.toBeDefined();
  });

  it("shows a problem toast when accepting an expired pending invitation fails", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([])),
      http.post(`*/api/invitations/pending/${PENDING_INVITE.id}/accept`, () =>
        HttpResponse.json({ _tag: "InvitationNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(
      <PendingInvitationsHome
        firstName="Priya"
        invitations={[PENDING_INVITE]}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: `Accept invitation to ${BOLT.name}`,
      })
    );

    await expect(
      screen.findByText(`Couldn’t join ${BOLT.name}`)
    ).resolves.toBeDefined();
    await expect(
      screen.findByText("This invitation has expired or been revoked.")
    ).resolves.toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
