import { fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import type { OrganizationSettingsTab } from "./organization-settings-page.tsx";
import { useOrganizations } from "./organizations.tsx";
import { BOLT, renderWithOrganizations } from "./test-organizations.tsx";

const Page = ({
  initialTab = "general",
}: {
  readonly initialTab?: OrganizationSettingsTab;
}) => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <OrganizationSettingsPage activeTab={initialTab} organization={active} />
  );
};

describe("Organization settings tabs (Direction A)", () => {
  it("lists members and invitations, invites a member, and revokes an invitation", async () => {
    let invited: unknown;
    let revokedId: string | undefined;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            email: "ada@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02q",
            name: "Ada Lovelace",
            role: "owner",
          },
        ])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-02T10:00:00.000Z",
            email: "alex@fernhillcoffee.com",
            expiresAt: "2026-12-09T10:00:00.000Z",
            id: "inv_01h455vb4pex5vsknk084sn02q",
            role: "member",
          },
        ])
      ),
      http.post(
        `*/api/organizations/${BOLT.id}/invitations`,
        async ({ request }) => {
          invited = await request.json();

          return HttpResponse.json(
            {
              createdAt: "2026-12-04T10:00:00.000Z",
              email: "sam@fernhillcoffee.com",
              expiresAt: "2026-12-11T10:00:00.000Z",
              id: "inv_01h455vb4pex5vsknk084sn02r",
              role: "member",
            },
            { status: 201 }
          );
        }
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/invitations/:invitationId`,
        ({ params }) => {
          revokedId = String(params.invitationId);

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    await expect(screen.findByText("Ada Lovelace")).resolves.toBeDefined();
    await expect(
      screen.findByText("alex@fernhillcoffee.com")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Invite member" }));
    fireEvent.change(await screen.findByLabelText("Email address"), {
      target: { value: "sam@fernhillcoffee.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));

    await expect
      .poll(() => invited)
      .toStrictEqual({
        email: "sam@fernhillcoffee.com",
        role: "member",
      });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Revoke invite for alex@fernhillcoffee.com",
      })
    );
    await expect.poll(() => revokedId).toBe("inv_01h455vb4pex5vsknk084sn02q");
  });

  it("falls back to email when a member has no name", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            email: "ada@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02q",
            name: "Ada Lovelace",
            role: "owner",
          },
          {
            createdAt: "2026-12-02T10:00:00.000Z",
            email: "magic@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02r",
            name: null,
            role: "member",
          },
        ])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    await expect(
      screen.findAllByText("magic@example.com")
    ).resolves.toHaveLength(1);
    expect(screen.getByLabelText("Role for magic@example.com")).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove magic@example.com" })
    );
    await expect(
      screen.findByText(
        `magic@example.com will lose access to ${BOLT.name} immediately.`
      )
    ).resolves.toBeDefined();
  });

  it("creates an API key, displays its secret once, and revokes keys", async () => {
    let createdPayload: unknown;
    let revokedKeyId: string | undefined;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/api-keys`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            id: "key_01h455vb4pex5vsknk084sn02q",
            lastUsedAt: null,
            name: "Shopify sync",
            prefix: "mq_live_8f9",
            revokedAt: null,
            scopes: ["contacts:read"],
          },
        ])
      ),
      http.post(
        `*/api/organizations/${BOLT.id}/api-keys`,
        async ({ request }) => {
          createdPayload = await request.json();

          return HttpResponse.json(
            {
              apiKey: {
                createdAt: "2026-12-04T10:00:00.000Z",
                id: "key_01h455vb4pex5vsknk084sn02r",
                lastUsedAt: null,
                name: "Analytics export",
                prefix: "mq_live_3c1",
                revokedAt: null,
                scopes: ["contacts:read"],
              },
              token: "mq_live_3c10secretvalue1234567890",
            },
            { status: 201 }
          );
        }
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/api-keys/:apiKeyId`,
        ({ params }) => {
          revokedKeyId = String(params.apiKeyId);

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    renderWithOrganizations(<Page initialTab="api-keys" />);

    await expect(screen.findByText("Shopify sync")).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Create API key" }));
    fireEvent.change(await screen.findByLabelText("Key name"), {
      target: { value: "Analytics export" },
    });

    const submitButton = screen
      .getAllByRole("button", { name: "Create API key" })
      .at(-1);

    if (submitButton) {
      fireEvent.click(submitButton);
    }

    await expect(
      screen.findByText("mq_live_3c10secretvalue1234567890")
    ).resolves.toBeDefined();
    expect(createdPayload).toStrictEqual({
      name: "Analytics export",
      scopes: ["contacts:read"],
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Revoke Shopify sync" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Revoke API key" })
    );

    await expect
      .poll(() => revokedKeyId)
      .toBe("key_01h455vb4pex5vsknk084sn02q");
  });

  it("renders security events with actor, IP, and pagination", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/security-events`, () =>
        HttpResponse.json({
          events: [
            {
              actorEmail: "ada@example.com",
              actorUserId: "usr_01J00000000000000000000001",
              id: "sec_01h455vb4pex5vsknk084sn02q",
              ipAddress: "203.0.113.42",
              kind: "api_key_created",
              occurredAt: "2026-12-04T12:00:00.000Z",
              summary: "Created API key “Shopify sync”.",
            },
          ],
          next: "sec_01h455vb4pex5vsknk084sn02q",
          previous: null,
          start: 0,
          total: 25,
        })
      )
    );

    renderWithOrganizations(<Page initialTab="security" />);

    await expect(
      screen.findByText("Created API key “Shopify sync”.")
    ).resolves.toBeDefined();
    expect(screen.getByText("ada@example.com · 203.0.113.42")).toBeDefined();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDefined();
  });

  it("requires typing the organization name before deleting", async () => {
    let deleted = false;
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.delete(`*/api/organizations/${BOLT.id}`, () => {
        deleted = true;

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderWithOrganizations(<Page initialTab="general" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete organization" })
    );
    const input = await screen.findByLabelText("Organization name");
    fireEvent.change(input, { target: { value: "Wrong Name" } });

    const confirmButton = screen
      .getAllByRole("button", { name: "Delete organization" })
      .at(-1);

    if (confirmButton) {
      fireEvent.click(confirmButton);
    }

    await expect(
      screen.findByText(`Type “${BOLT.name}” to confirm deletion.`)
    ).resolves.toBeDefined();
    expect(deleted).toBeFalsy();

    fireEvent.change(input, { target: { value: BOLT.name } });

    if (confirmButton) {
      fireEvent.click(confirmButton);
    }

    await expect.poll(() => deleted).toBe(true);
  });

  it("resends pending invitations atomically without revoking first when RecentSignInRequired is returned", async () => {
    const invitationId = "inv_01h455vb4pex5vsknk084sn02q";
    let deleteCalled = false;
    let resendCalled = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T00:00:00.000Z",
            email: "invitee@example.com",
            expiresAt: "2026-12-08T00:00:00.000Z",
            id: invitationId,
            role: "member",
          },
        ])
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/invitations/${invitationId}`,
        () => {
          deleteCalled = true;

          return new HttpResponse(null, { status: 204 });
        }
      ),
      http.post(
        `*/api/organizations/${BOLT.id}/invitations/${invitationId}/resend`,
        () => {
          resendCalled = true;

          return HttpResponse.json(
            { _tag: "RecentSignInRequired" },
            { status: 403 }
          );
        }
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    await expect(
      screen.findByText("invitee@example.com")
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Resend invitation to invitee@example.com",
      })
    );

    const alert = await screen.findByRole("alert");

    expect(resendCalled).toBeTruthy();
    expect(deleteCalled).toBeFalsy();
    expect(alert.textContent).toContain("last 10 minutes");
    expect(screen.getByText("invitee@example.com")).toBeDefined();
  });
});
