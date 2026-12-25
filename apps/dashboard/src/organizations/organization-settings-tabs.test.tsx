import { Sidebar } from "@cloudflare/kumo";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Deferred, Effect } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import { server } from "../test-setup.ts";
import { OrganizationSettingsPage } from "./organization-settings-page.tsx";
import type { OrganizationSettingsTab } from "./organization-settings-page.tsx";
import { useOrganizations } from "./organizations.tsx";
import {
  BOLT,
  renderInAppRouter,
  renderWithOrganizations,
  TestOrganizationsProvider,
} from "./test-organizations.tsx";

const INSTANCE_ADMIN = {
  email: "ada@example.com",
  id: "u",
  instanceAdmin: true,
  name: "Ada",
} as const;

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
  beforeEach(() => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        })
      )
    );
  });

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
    expect(
      screen.queryByText(
        "Account emails aren’t configured, so invitation emails can’t be delivered yet"
      )
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Invite member" }));
    fireEvent.change(await screen.findByLabelText("Email address"), {
      target: { value: "sam@fernhillcoffee.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));

    await screen.findByText("Invited sam@fernhillcoffee.com");
    expect(invited).toStrictEqual({
      email: "sam@fernhillcoffee.com",
      role: "member",
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Revoke invite for alex@fernhillcoffee.com",
      })
    );
    await screen.findByText("Revoked invitation to alex@fernhillcoffee.com");
    expect(revokedId).toBe("inv_01h455vb4pex5vsknk084sn02q");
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

    const copyButton = screen.getByRole("button", { name: "Copy key" });

    await expect.poll(() => document.activeElement).toBe(copyButton);
    expect(createdPayload).toStrictEqual({
      name: "Analytics export",
      scopes: ["contacts:read"],
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    const dismissDialog = await screen.findByRole("alertdialog", {
      name: "Dismiss without copying?",
    });

    fireEvent.click(
      within(dismissDialog).getByRole("button", { name: "Go back" })
    );
    await expect.poll(() => screen.queryByRole("alertdialog")).toBeNull();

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

  it("groups all API key scopes with presets and allows one-click dismiss after copying", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/api-keys`, () =>
        HttpResponse.json([])
      ),
      http.post(`*/api/organizations/${BOLT.id}/api-keys`, () =>
        HttpResponse.json(
          {
            apiKey: {
              createdAt: "2026-12-04T10:00:00.000Z",
              id: "key_01h455vb4pex5vsknk084sn02r",
              lastUsedAt: null,
              name: "Transactional",
              prefix: "mq_live_3c1",
              revokedAt: null,
              scopes: ["transactional:send", "transactional:read"],
            },
            token: "mq_live_3c10secretvalue1234567890",
          },
          { status: 201 }
        )
      )
    );

    renderWithOrganizations(<Page initialTab="api-keys" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Create API key" })
    );

    const dialog = within(await screen.findByRole("dialog"));

    expect({
      checkboxCount: dialog.getAllByRole("checkbox").length,
      groupVisible: dialog.queryByText("Contacts and audience") !== null,
      presetVisible: dialog.queryByText("Transactional sending") !== null,
    }).toStrictEqual({
      checkboxCount: 18,
      groupVisible: true,
      presetVisible: true,
    });

    fireEvent.click(
      dialog.getByRole("button", { name: "Transactional sending" })
    );
    expect(dialog.getByText("2 of 18 selected")).toBeDefined();

    fireEvent.change(dialog.getByLabelText("Key name"), {
      target: { value: "Transactional" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Create API key" }));

    const copyButton = await screen.findByRole("button", { name: "Copy key" });

    fireEvent.click(copyButton);
    await screen.findByText("Copied API key");
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "mq_live_3c10secretvalue1234567890"
    );

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect({
      dialog: screen.queryByRole("alertdialog"),
      token: screen.queryByText("mq_live_3c10secretvalue1234567890"),
    }).toStrictEqual({ dialog: null, token: null });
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
    expect(screen.getByText("ada@example.com, 203.0.113.42")).toBeDefined();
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

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete organization",
    });

    const input = within(dialog).getByLabelText("Organization name");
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

    await expect(
      screen.findByText(`Deleted ${BOLT.name}`)
    ).resolves.toBeDefined();
    expect(deleted).toBeTruthy();
  });

  it("shows recent sign-in disclosure and Confirm sign-in in DeleteOrganizationDialog on RecentSignInRequired", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.delete(`*/api/organizations/${BOLT.id}`, () =>
        HttpResponse.json({ _tag: "RecentSignInRequired" }, { status: 403 })
      )
    );

    renderWithOrganizations(<Page initialTab="general" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete organization" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete organization",
    });

    expect(
      within(dialog).getByText(
        "Deleting an organization requires a sign-in within the last 10 minutes."
      )
    ).toBeDefined();

    fireEvent.change(within(dialog).getByLabelText("Organization name"), {
      target: { value: BOLT.name },
    });

    const confirmButton = within(dialog).getByRole("button", {
      name: "Delete organization",
    });

    fireEvent.click(confirmButton);

    await expect(
      within(dialog).findByRole("button", { name: "Confirm sign-in" })
    ).resolves.toBeDefined();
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

    expect({
      alertText: alert.textContent,
      deleteCalled,
      hasConfirmButton:
        within(alert).queryByRole("button", {
          name: "Confirm sign-in",
        }) !== null,
      inviteStillVisible: screen.queryByText("invitee@example.com") !== null,
      resendCalled,
    }).toMatchObject({
      alertText: expect.stringContaining("last 10 minutes"),
      deleteCalled: false,
      hasConfirmButton: true,
      inviteStillVisible: true,
      resendCalled: true,
    });
  });

  it("clears a prior revoke error when resend succeeds and moves focus to Pending invitations when revoking succeeds", async () => {
    const invitationId = "inv_01h455vb4pex5vsknk084sn02q";
    let shouldFailRevoke = true;

    let invitations = [
      {
        createdAt: "2026-12-01T00:00:00.000Z",
        email: "invitee@example.com",
        expiresAt: "2026-12-08T00:00:00.000Z",
        id: invitationId,
        role: "member",
      },
    ];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json(invitations)
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/invitations/${invitationId}`,
        () => {
          if (shouldFailRevoke) {
            return HttpResponse.error();
          }

          invitations = [];

          return new HttpResponse(null, { status: 204 });
        }
      ),
      http.post(
        `*/api/organizations/${BOLT.id}/invitations/${invitationId}/resend`,
        () =>
          HttpResponse.json(
            {
              createdAt: "2026-12-02T00:00:00.000Z",
              email: "invitee@example.com",
              expiresAt: "2026-12-09T00:00:00.000Z",
              id: invitationId,
              role: "member",
            },
            { status: 201 }
          )
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    const revokeButton = await screen.findByRole("button", {
      name: "Revoke invite for invitee@example.com",
    });

    fireEvent.click(revokeButton);
    await expect(screen.findByRole("alert")).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Resend invitation to invitee@example.com",
      })
    );

    await expect(
      screen.findByText("Resent invitation to invitee@example.com")
    ).resolves.toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();

    shouldFailRevoke = false;

    const revokeAgain = screen.getByRole("button", {
      name: "Revoke invite for invitee@example.com",
    });

    revokeAgain.focus();
    fireEvent.click(revokeAgain);

    await expect(
      screen.findByText("Revoked invitation to invitee@example.com")
    ).resolves.toBeDefined();
    expect(document.activeElement?.textContent).toContain(
      "Pending invitations"
    );
  });

  it("confirms owner self-demotion, reverts on cancel, surfaces LastOwnerRequired, and moves focus on success", async () => {
    let orgRole: "admin" | "owner" = "owner";
    let failLastOwner = true;
    let roleUpdateCalls = 0;

    const members = [
      {
        createdAt: "2026-12-01T10:00:00.000Z",
        email: "ada@example.com",
        id: "mem_01h455vb4pex5vsknk084sn02q",
        name: "Ada Lovelace",
        role: "owner",
      },
      {
        createdAt: "2026-12-02T10:00:00.000Z",
        email: "grace@example.com",
        id: "mem_01h455vb4pex5vsknk084sn02r",
        name: "Grace Hopper",
        role: "owner",
      },
    ];

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...BOLT, role: orgRole }])
      ),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json(members)
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      ),
      http.put(
        `*/api/organizations/${BOLT.id}/members/:memberId/role`,
        ({ params }) => {
          roleUpdateCalls += 1;

          if (failLastOwner) {
            return HttpResponse.json(
              { _tag: "LastOwnerRequired" },
              { status: 409 }
            );
          }

          if (params.memberId === "mem_01h455vb4pex5vsknk084sn02q") {
            orgRole = "admin";
            const [first] = members;

            if (first) {
              members[0] = { ...first, role: "admin" };
            }
          }

          return HttpResponse.json(members[0]);
        }
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    const roleSelect = await screen.findByLabelText("Role for Ada Lovelace");

    const chooseRole = async (name: string) => {
      fireEvent.click(roleSelect);

      const option = await screen.findByRole("option", { name });

      // WARNING: Base UI's Select picks an option on pointer release, which happy-dom only sends when asked.
      fireEvent.pointerDown(option, { pointerType: "mouse" });
      fireEvent.pointerUp(option, { pointerType: "mouse" });
      fireEvent.click(option);
    };

    roleSelect.focus();
    await chooseRole("Admin");

    const cancelDialog = await screen.findByRole("alertdialog", {
      name: "Step down from owner?",
    });

    fireEvent.click(
      within(cancelDialog).getByRole("button", { name: "Cancel" })
    );
    await expect.poll(() => screen.queryByRole("alertdialog")).toBeNull();
    expect(roleUpdateCalls).toBe(0);
    expect(roleSelect.textContent).toContain("Owner");

    await chooseRole("Admin");

    const lastOwnerDialog = await screen.findByRole("alertdialog", {
      name: "Step down from owner?",
    });

    fireEvent.click(
      within(lastOwnerDialog).getByRole("button", {
        name: "Change to Admin",
      })
    );

    await expect(
      within(lastOwnerDialog).findByText(
        "An organization must keep at least one owner."
      )
    ).resolves.toBeDefined();

    failLastOwner = false;
    fireEvent.click(
      within(lastOwnerDialog).getByRole("button", {
        name: "Change to Admin",
      })
    );

    await expect(
      screen.findByText("Changed Ada Lovelace to Admin")
    ).resolves.toBeDefined();
    expect(document.activeElement?.textContent).toContain("Active members");
  });

  it("submits member removal and redirects home on self-leave with focus on #main", async () => {
    const removedIds: string[] = [];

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
            email: "grace@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02r",
            name: "Grace Hopper",
            role: "member",
          },
        ])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/members/:memberId`,
        ({ params }) => {
          removedIds.push(String(params.memberId));

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    const router = renderInAppRouter(
      <AccountContext value={INSTANCE_ADMIN}>
        <TestOrganizationsProvider>
          <Sidebar.Provider>
            <main id="main" tabIndex={-1}>
              <Page initialTab="members" />
            </main>
          </Sidebar.Provider>
        </TestOrganizationsProvider>
      </AccountContext>,
      { initialEntries: ["/settings?tab=members"] }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Grace Hopper" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove member" })
    );
    await expect
      .poll(() => removedIds)
      .toContain("mem_01h455vb4pex5vsknk084sn02r");

    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Leave organization" })
    );
    await expect
      .poll(() => removedIds)
      .toContain("mem_01h455vb4pex5vsknk084sn02q");
    await screen.findByText(`Left ${BOLT.name}`);
    await expect.poll(() => router.state.location.pathname).toBe("/");
    await expect
      .poll(() => document.activeElement)
      .toBe(document.querySelector("#main"));
  });

  it("renders restricted views for non-owners without firing unauthorized API key or security log requests", async () => {
    let apiKeysFetched = false;
    const memberOrg = { ...BOLT, role: "member" as const };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([memberOrg])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            email: "ada@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02q",
            name: "Ada Lovelace",
            role: "member",
          },
        ])
      ),
      http.get(`*/api/organizations/${BOLT.id}/api-keys`, () => {
        apiKeysFetched = true;

        return HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        );
      })
    );

    renderWithOrganizations(<Page initialTab="members" />);
    await expect(screen.findByText("Ada Lovelace")).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Invite member" })).toBeNull();
    expect(screen.queryByText(/Pending invitations/u)).toBeNull();

    cleanup();
    renderWithOrganizations(<Page initialTab="api-keys" />);
    await expect(
      screen.findByText("API keys are restricted")
    ).resolves.toBeDefined();
    expect(apiKeysFetched).toBeFalsy();
  });

  it("renders restricted Security log view for admins without firing an unauthorized request", async () => {
    let securityEventsFetched = false;
    const adminOrg = { ...BOLT, role: "admin" as const };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([adminOrg])),
      http.get(`*/api/organizations/${BOLT.id}/security-events`, () => {
        securityEventsFetched = true;

        return HttpResponse.json(
          { _tag: "InsufficientRole", required: "owner" },
          { status: 403 }
        );
      })
    );

    renderWithOrganizations(<Page initialTab="security" />);
    await expect(
      screen.findByText("Security log is restricted")
    ).resolves.toBeDefined();
    expect(securityEventsFetched).toBeFalsy();
  });

  it("validates zero-scope API key creation, describes Admin provider/domain access, and maps RevokeApiKeyDialog RateLimited", async () => {
    let created = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      ),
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
      http.post(`*/api/organizations/${BOLT.id}/api-keys`, () => {
        created = true;

        return HttpResponse.json({}, { status: 201 });
      }),
      http.delete(`*/api/organizations/${BOLT.id}/api-keys/:apiKeyId`, () =>
        HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 25 },
          { status: 429 }
        )
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Invite member" })
    );
    await expect(
      screen.findByText(
        "Can also manage provider connections, sending domains, API keys, postal address, and tracking domain."
      )
    ).resolves.toBeDefined();

    cleanup();
    renderWithOrganizations(<Page initialTab="api-keys" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Create API key" })
    );
    fireEvent.change(await screen.findByLabelText("Key name"), {
      target: { value: "Empty scope key" },
    });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByText("contacts:read")
    );

    const submitCreate = screen
      .getAllByRole("button", { name: "Create API key" })
      .at(-1);

    if (submitCreate) {
      fireEvent.click(submitCreate);
    }

    await expect(
      screen.findByText("Choose at least one scope for this API key.")
    ).resolves.toBeDefined();
    expect(created).toBeFalsy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Revoke Shopify sync" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Revoke API key" })
    );

    await expect(
      screen.findByText("Too many requests. Wait 25 seconds and try again.")
    ).resolves.toBeDefined();
  });

  it("treats ApiKeyNotFound as idempotent success on revoke while surfacing InsufficientRole", async () => {
    const apiKeyId = "key_01h455vb4pex5vsknk084sn02q";
    let listCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/api-keys`, () => {
        listCalls += 1;

        return HttpResponse.json(
          listCalls === 1
            ? [
                {
                  createdAt: "2026-12-01T10:00:00.000Z",
                  id: apiKeyId,
                  lastUsedAt: null,
                  name: "Shopify sync",
                  prefix: "mq_live_8f9",
                  revokedAt: null,
                  scopes: ["contacts:read"],
                },
              ]
            : []
        );
      }),
      http.delete(`*/api/organizations/${BOLT.id}/api-keys/${apiKeyId}`, () =>
        HttpResponse.json({ _tag: "ApiKeyNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(<Page initialTab="api-keys" />);

    await screen.findByText("Shopify sync");
    fireEvent.click(
      screen.getByRole("button", { name: "Revoke Shopify sync" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Revoke API key" })
    );

    await expect(
      screen.findByText("Revoked API key “Shopify sync”")
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByText("Shopify sync")).toBeNull();
    expect({
      alert: screen.queryByRole("alert"),
      dialog: screen.queryByRole("alertdialog"),
    }).toStrictEqual({ alert: null, dialog: null });

    cleanup();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/api-keys`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            id: apiKeyId,
            lastUsedAt: null,
            name: "Shopify sync",
            prefix: "mq_live_8f9",
            revokedAt: null,
            scopes: ["contacts:read"],
          },
        ])
      ),
      http.delete(`*/api/organizations/${BOLT.id}/api-keys/${apiKeyId}`, () =>
        HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        )
      )
    );

    renderWithOrganizations(<Page initialTab="api-keys" />);

    await screen.findByText("Shopify sync");
    fireEvent.click(
      screen.getByRole("button", { name: "Revoke Shopify sync" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Revoke API key" })
    );

    await expect(
      screen.findByText(
        "Only an organization owner or admin can revoke API keys."
      )
    ).resolves.toBeDefined();
    expect(screen.getByRole("alertdialog")).toBeDefined();
  });

  it("treats MemberNotFound as idempotent success on remove while surfacing LastOwnerRequired", async () => {
    const targetMemberId = "mem_01h455vb4pex5vsknk084sn02r";

    const ownerMember = {
      createdAt: "2026-12-01T10:00:00.000Z",
      email: "ada@example.com",
      id: "mem_01h455vb4pex5vsknk084sn02q",
      name: "Ada Lovelace",
      role: "owner",
    };

    const otherMember = {
      createdAt: "2026-12-02T10:00:00.000Z",
      email: "grace@example.com",
      id: targetMemberId,
      name: "Grace Hopper",
      role: "member",
    };

    let memberListCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () => {
        memberListCalls += 1;

        return HttpResponse.json(
          memberListCalls === 1 ? [ownerMember, otherMember] : [ownerMember]
        );
      }),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/members/${targetMemberId}`,
        () => HttpResponse.json({ _tag: "MemberNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Grace Hopper" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove member" })
    );

    await expect(
      screen.findByText("Removed Grace Hopper")
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByText("Grace Hopper")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    cleanup();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([ownerMember, otherMember])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/members/${targetMemberId}`,
        () => HttpResponse.json({ _tag: "LastOwnerRequired" }, { status: 409 })
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Grace Hopper" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove member" })
    );

    await expect(
      screen.findByText("An organization must keep at least one owner.")
    ).resolves.toBeDefined();
    expect(screen.getByRole("alertdialog")).toBeDefined();
  });

  it("treats InvitationNotFound as idempotent success on revoke while surfacing InsufficientRole", async () => {
    const invitationId = "inv_01h455vb4pex5vsknk084sn02q";

    const pendingInvite = {
      createdAt: "2026-12-01T00:00:00.000Z",
      email: "invitee@example.com",
      expiresAt: "2026-12-08T00:00:00.000Z",
      id: invitationId,
      role: "member",
    };

    let listCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () => {
        listCalls += 1;

        return HttpResponse.json(listCalls === 1 ? [pendingInvite] : []);
      }),
      http.delete(
        `*/api/organizations/${BOLT.id}/invitations/${invitationId}`,
        () => HttpResponse.json({ _tag: "InvitationNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Revoke invite for invitee@example.com",
      })
    );

    await expect(
      screen.findByText("Revoked invitation to invitee@example.com")
    ).resolves.toBeDefined();
    await expect
      .poll(() => screen.queryByText("invitee@example.com"))
      .toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    cleanup();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([pendingInvite])
      ),
      http.delete(
        `*/api/organizations/${BOLT.id}/invitations/${invitationId}`,
        () =>
          HttpResponse.json(
            { _tag: "InsufficientRole", required: "owner" },
            { status: 403 }
          )
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Revoke invite for invitee@example.com",
      })
    );

    await expect(
      screen.findByText("Only an organization owner can manage members.")
    ).resolves.toBeDefined();
  });

  it("keeps LoadFailed mounted and focused without flashing stale rows when retrying a failed Security log page", async () => {
    let pageTwoCalls = 0;
    const releaseRetry = Effect.runSync(Deferred.make<undefined>());

    const pageOneEvent = {
      actorEmail: "ada@example.com",
      actorUserId: "usr_01J00000000000000000000001",
      id: "sec_01h455vb4pex5vsknk084sn02q",
      ipAddress: "203.0.113.42",
      kind: "api_key_created",
      occurredAt: "2026-12-01T10:00:00.000Z",
      summary: "Created API key “First page key”.",
    };

    const pageTwoEvent = {
      ...pageOneEvent,
      id: "sec_01h455vb4pex5vsknk084sn02r",
      kind: "api_key_revoked",
      occurredAt: "2026-12-01T09:00:00.000Z",
      summary: "Revoked API key “Second page key”.",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(
        `*/api/organizations/${BOLT.id}/security-events`,
        async ({ request }) => {
          const after = new URL(request.url).searchParams.get("after");

          if (after === null) {
            return HttpResponse.json({
              events: [pageOneEvent],
              next: pageOneEvent.id,
              previous: null,
              start: 0,
              total: 2,
            });
          }

          pageTwoCalls += 1;

          if (pageTwoCalls === 1) {
            return new HttpResponse(null, { status: 503 });
          }

          await Effect.runPromise(Deferred.await(releaseRetry));

          return HttpResponse.json({
            events: [pageTwoEvent],
            next: null,
            previous: pageTwoEvent.id,
            start: 1,
            total: 2,
          });
        }
      )
    );

    renderWithOrganizations(<Page initialTab="security" />);

    await expect(
      screen.findByText("Created API key “First page key”.")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    const retry = await screen.findByRole("button", { name: "Try again" });

    expect(screen.queryByText("Created API key “First page key”.")).toBeNull();

    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        label: retry.textContent,
        staleRow: screen.queryByText("Created API key “First page key”."),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        label: "Trying again…",
        staleRow: null,
      });

    Effect.runSync(Deferred.succeed(releaseRetry, undefined));

    await expect(
      screen.findByText("Revoked API key “Second page key”.")
    ).resolves.toBeDefined();
  });

  it("warns instance admins, links to /instance, and gates sending and resending invitations when account emails are unconfigured", async () => {
    const invitationId = "inv_01h455vb4pex5vsknk084sn02q";
    let resendCalls = 0;

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        })
      ),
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
            id: invitationId,
            role: "member",
          },
        ])
      ),
      http.post(
        `*/api/organizations/${BOLT.id}/invitations/${invitationId}/resend`,
        () => {
          resendCalls += 1;

          return HttpResponse.json({}, { status: 201 });
        }
      )
    );

    renderInAppRouter(
      <AccountContext value={INSTANCE_ADMIN}>
        <TestOrganizationsProvider>
          <Sidebar.Provider>
            <div id="main" tabIndex={-1}>
              <Page initialTab="members" />
            </div>
          </Sidebar.Provider>
        </TestOrganizationsProvider>
      </AccountContext>
    );

    await expect(
      screen.findByText(
        "Account emails aren’t configured, so invitation emails can’t be delivered yet"
      )
    ).resolves.toBeDefined();

    const configureLink = screen.getByRole("link", {
      name: "Configure account emails",
    });

    const resendButton = await screen.findByRole("button", {
      name: "Resend invitation to alex@fernhillcoffee.com",
    });

    fireEvent.click(resendButton);

    const revokeButton = screen.getByRole("button", {
      name: "Revoke invite for alex@fernhillcoffee.com",
    });

    expect({
      configureHref: configureLink.getAttribute("href"),
      resendCalls,
      resendDisabled: resendButton.hasAttribute("disabled"),
      revokeDisabled: revokeButton.hasAttribute("disabled"),
    }).toStrictEqual({
      configureHref: "/instance",
      resendCalls: 0,
      resendDisabled: true,
      revokeDisabled: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "Invite member" }));

    const dialog = within(await screen.findByRole("dialog"));

    const dialogConfigureLink = dialog.getByRole("link", {
      name: "Configure account emails",
    });

    expect({
      bannerShown:
        dialog.queryByText(
          "Account emails aren’t configured, so invitation emails can’t be delivered yet"
        ) !== null,
      closeShown: dialog.queryByRole("button", { name: "Close" }) !== null,
      configureHref: dialogConfigureLink.getAttribute("href"),
      sendButton: dialog.queryByRole("button", { name: "Send invitation" }),
    }).toStrictEqual({
      bannerShown: true,
      closeShown: true,
      configureHref: "/instance",
      sendButton: null,
    });

    fireEvent.click(dialogConfigureLink, { button: 0, ctrlKey: true });
    expect(screen.queryByRole("dialog")).not.toBeNull();

    fireEvent.click(dialogConfigureLink, { button: 0 });
    await expect.poll(() => screen.queryByRole("dialog")).toBeNull();
    await expect
      .poll(() => document.activeElement)
      .toBe(document.querySelector("#main"));
  });

  it("holds back the owner members view until instance status resolves, then warns non-admin owners", async () => {
    const releaseStatus = Effect.runSync(Deferred.make<undefined>());

    try {
      server.use(
        http.get("*/api/instance", async () => {
          await Effect.runPromise(Deferred.await(releaseStatus));

          return HttpResponse.json({
            hosted: false,
            imageUploadsEnabled: false,
            magicLinkEnabled: false,
            setUp: true,
            signUp: "invite-only",
            socialProviders: { github: false, google: false },
            publicPagesOrigin: null,
            telemetryEnvDisabled: false,
            trackingCnameTarget: null,
            turnstileSiteKey: null,
          });
        }),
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
        )
      );

      renderWithOrganizations(<Page initialTab="members" />);

      await expect(
        screen.findByRole("status", { name: "Loading members" })
      ).resolves.toBeDefined();

      expect({
        inviteButton: screen.queryByRole("button", { name: "Invite member" }),
        memberRow: screen.queryByText("Ada Lovelace"),
        resendButton: screen.queryByRole("button", {
          name: "Resend invitation to alex@fernhillcoffee.com",
        }),
      }).toStrictEqual({
        inviteButton: null,
        memberRow: null,
        resendButton: null,
      });

      Effect.runSync(Deferred.succeed(releaseStatus, undefined));

      await expect(
        screen.findByText(
          "Account emails aren’t configured, so invitation emails can’t be delivered yet"
        )
      ).resolves.toBeDefined();

      const resendButton = await screen.findByRole("button", {
        name: "Resend invitation to alex@fernhillcoffee.com",
      });

      expect({
        askAdminShown:
          screen.queryByText(
            "Ask an instance administrator to configure Account emails before sending or resending invitations."
          ) !== null,
        configureLink: screen.queryByRole("link", {
          name: "Configure account emails",
        }),
        resendDisabled: resendButton.hasAttribute("disabled"),
      }).toStrictEqual({
        askAdminShown: true,
        configureLink: null,
        resendDisabled: true,
      });

      fireEvent.click(screen.getByRole("button", { name: "Invite member" }));

      const dialog = within(await screen.findByRole("dialog"));

      expect({
        askAdminShown:
          dialog.queryByText(
            "Ask an instance administrator to configure Account emails before sending or resending invitations."
          ) !== null,
        configureLink: dialog.queryByRole("link", {
          name: "Configure account emails",
        }),
        sendButton: dialog.queryByRole("button", { name: "Send invitation" }),
      }).toStrictEqual({
        askAdminShown: true,
        configureLink: null,
        sendButton: null,
      });
    } finally {
      Deferred.doneUnsafe(releaseStatus, Effect.succeed(undefined));
    }
  });

  it("shows LoadFailed when instance status fails for an owner and retries only instance status", async () => {
    let failStatus = true;
    let membersCalls = 0;
    const releaseRetry = Effect.runSync(Deferred.make<undefined>());

    try {
      server.use(
        http.get("*/api/instance", async () => {
          if (failStatus) {
            return new HttpResponse(null, { status: 503 });
          }

          await Effect.runPromise(Deferred.await(releaseRetry));

          return HttpResponse.json({
            hosted: false,
            imageUploadsEnabled: false,
            magicLinkEnabled: false,
            setUp: true,
            signUp: "invite-only",
            socialProviders: { github: false, google: false },
            publicPagesOrigin: null,
            telemetryEnvDisabled: false,
            trackingCnameTarget: null,
            turnstileSiteKey: null,
          });
        }),
        http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
        http.get(`*/api/organizations/${BOLT.id}/members`, () => {
          membersCalls += 1;

          return HttpResponse.json([
            {
              createdAt: "2026-12-01T10:00:00.000Z",
              email: "ada@example.com",
              id: "mem_01h455vb4pex5vsknk084sn02q",
              name: "Ada Lovelace",
              role: "owner",
            },
          ]);
        }),
        http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
          HttpResponse.json([])
        )
      );

      renderWithOrganizations(<Page initialTab="members" />);

      await screen.findByText("Members didn’t load");

      expect({
        inviteButton: screen.queryByRole("button", { name: "Invite member" }),
        membersCalls,
      }).toStrictEqual({
        inviteButton: null,
        membersCalls: 1,
      });

      failStatus = false;

      const retry = screen.getByRole("button", { name: "Try again" });

      retry.focus();
      fireEvent.click(retry);

      await expect
        .poll(() => ({
          active: document.activeElement === retry,
          busy: retry.getAttribute("aria-busy"),
          label: retry.textContent,
        }))
        .toStrictEqual({
          active: true,
          busy: "true",
          label: "Trying again…",
        });

      Effect.runSync(Deferred.succeed(releaseRetry, undefined));

      await screen.findByText("Ada Lovelace");
      await screen.findByText(
        "Account emails aren’t configured, so invitation emails can’t be delivered yet"
      );
      expect(membersCalls).toBe(1);
    } finally {
      Deferred.doneUnsafe(releaseRetry, Effect.succeed(undefined));
    }
  });

  it("surfaces accurate invitation-suspension copy when inviting or resending on a suspended organization", async () => {
    const invitationId = "inv_01h455vb4pex5vsknk084sn02q";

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
      http.post(
        `*/api/organizations/${BOLT.id}/invitations/${invitationId}/resend`,
        () =>
          HttpResponse.json({ _tag: "OrganizationSuspended" }, { status: 403 })
      ),
      http.post(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json({ _tag: "OrganizationSuspended" }, { status: 403 })
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Resend invitation to invitee@example.com",
      })
    );

    const resendAlert = await screen.findByRole("alert");

    expect(resendAlert.textContent).toBe(
      "This organization is suspended, so invitations can’t be sent or resent. Contact your instance administrator."
    );

    fireEvent.click(screen.getByRole("button", { name: "Invite member" }));
    fireEvent.change(await screen.findByLabelText("Email address"), {
      target: { value: "new@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));

    const inviteAlert = await within(screen.getByRole("dialog")).findByRole(
      "alert"
    );

    expect(inviteAlert.textContent).toBe(
      "This organization is suspended, so invitations can’t be sent or resent. Contact your instance administrator."
    );
  });

  it("separates revoked API keys into a collapsed disclosure and notes keys do not expire", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/api-keys`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            id: "key_01h455vb4pex5vsknk084sn02q",
            lastUsedAt: null,
            name: "Active sync",
            prefix: "mq_live_act",
            revokedAt: null,
            scopes: ["contacts:read"],
          },
          {
            createdAt: "2026-11-01T10:00:00.000Z",
            id: "key_01h455vb4pex5vsknk084sn02r",
            lastUsedAt: null,
            name: "Old revoked key",
            prefix: "mq_live_old",
            revokedAt: "2026-11-15T10:00:00.000Z",
            scopes: ["contacts:read"],
          },
        ])
      )
    );

    renderWithOrganizations(<Page initialTab="api-keys" />);

    await expect(screen.findByText("Active sync")).resolves.toBeDefined();
    expect(screen.getByText(/Keys do not expire until revoked/u)).toBeDefined();

    const summary = screen.getByText("Revoked keys (1)");
    const details = summary.closest("details");

    expect({
      hasDetails: details !== null,
      initiallyOpen: details?.hasAttribute("open") ?? false,
    }).toStrictEqual({
      hasDetails: true,
      initiallyOpen: false,
    });
    fireEvent.click(summary);
    expect({
      hasRevokedKey: screen.queryByText("Old revoked key") !== null,
      openAfterClick: details?.hasAttribute("open") ?? false,
    }).toStrictEqual({
      hasRevokedKey: true,
      openAfterClick: true,
    });
  });

  it("warns on Pending invitations that resending invalidates the previous link", async () => {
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
            id: "inv_01h455vb4pex5vsknk084sn02q",
            role: "member",
          },
        ])
      )
    );

    renderWithOrganizations(<Page initialTab="members" />);

    await expect(
      screen.findByText(
        "Resending sends a new 7-day link and invalidates the previous link."
      )
    ).resolves.toBeDefined();
  });

  it("moves focus to the event type filter trigger when clearing the security log filter", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(
        `*/api/organizations/${BOLT.id}/security-events`,
        ({ request }) => {
          const kind = new URL(request.url).searchParams.get("kind");

          if (kind !== null) {
            return HttpResponse.json({
              events: [],
              next: null,
              previous: null,
              start: 0,
              total: 0,
            });
          }

          return HttpResponse.json({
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
            next: null,
            previous: null,
            start: 0,
            total: 1,
          });
        }
      )
    );

    renderWithOrganizations(<Page initialTab="security" />);

    const trigger = await screen.findByRole("combobox", {
      name: "Filter by event type",
    });

    fireEvent.click(trigger);

    const option = await screen.findByRole("option", {
      name: "API key revoked",
    });

    // WARNING: Base UI's Select picks an option on pointer release, which happy-dom only sends when asked.
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.pointerUp(option, { pointerType: "mouse" });
    fireEvent.click(option);

    const clearButton = await screen.findByRole("button", {
      name: "Clear filter",
    });

    clearButton.focus();
    fireEvent.click(clearButton);

    expect(document.activeElement).toBe(trigger);
    await expect(
      screen.findByText("Created API key “Shopify sync”.")
    ).resolves.toBeDefined();
  });

  it("omits (0) from the Pending invitations heading while loading or errored", async () => {
    const { promise: gate, resolve: release } =
      Promise.withResolvers<undefined>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T00:00:00.000Z",
            email: "ada@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02q",
            name: "Ada Lovelace",
            role: "owner",
          },
        ])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, async () => {
        await gate;

        return HttpResponse.json({ _tag: "ServerError" }, { status: 500 });
      })
    );

    renderWithOrganizations(<Page initialTab="members" />);

    await screen.findByText("Active members (1)");
    expect(screen.queryByText("Pending invitations (0)")).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Pending invitations" })
    ).toBeDefined();

    release(undefined);

    await screen.findByText("Pending invitations didn’t load");
    expect(screen.queryByText("Pending invitations (0)")).toBeNull();
  });
});
