import { cleanup, fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "../test-setup.ts";
import { OrganizationSwitcher } from "./organization-switcher.tsx";
import { ACME, BOLT, renderWithOrganizations } from "./test-organizations.tsx";

const PENDING_BOLT_INVITATION = {
  createdAt: "2026-12-09T10:00:00.000Z",
  expiresAt: "2026-12-16T10:00:00.000Z",
  id: "inv_01h455vb4pex5vsknk084sn02r",
  organizationId: BOLT.id,
  organizationName: BOLT.name,
  role: "admin",
} as const;

const openNewOrganization = async () => {
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Organization: Acme Newsletter, Owner",
    })
  );
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "New organization" })
  );
};

describe("organization switcher", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/invitations/pending", () => HttpResponse.json([]))
    );
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    window.happyDOM?.setViewport({ height: 768, width: 1024 });
  });

  it("switches this tab to another organization and remembers it", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT]))
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Bolt Weekly/u })
    );

    await expect(
      screen.findByRole("button", { name: "Organization: Bolt Weekly, Owner" })
    ).resolves.toBeDefined();
    await expect.poll(() => screen.queryByRole("menu")).toBeNull();

    cleanup();
    renderWithOrganizations(<OrganizationSwitcher />);

    await expect(
      screen.findByRole("button", { name: "Organization: Bolt Weekly, Owner" })
    ).resolves.toBeDefined();
  });

  it("shows pending invitations in the switcher menu and joins on click", async () => {
    let organizations: readonly (typeof ACME | typeof BOLT)[] = [ACME];

    let pending: readonly (typeof PENDING_BOLT_INVITATION)[] = [
      PENDING_BOLT_INVITATION,
    ];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(organizations)),
      http.get("*/api/invitations/pending", () => HttpResponse.json(pending)),
      http.post(
        `*/api/invitations/pending/${PENDING_BOLT_INVITATION.id}/accept`,
        () => {
          organizations = [ACME, BOLT];
          pending = [];

          return HttpResponse.json(BOLT);
        }
      )
    );

    renderWithOrganizations(<OrganizationSwitcher />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner, 1 pending invitation",
      })
    );

    fireEvent.click(
      await screen.findByRole("menuitem", { name: /Bolt Weekly/u })
    );

    await expect(
      screen.findByRole("button", { name: "Organization: Bolt Weekly, Owner" })
    ).resolves.toBeDefined();
    await expect(
      screen.findByText("Joined Bolt Weekly")
    ).resolves.toBeDefined();
  });

  it("leads to the settings of the organization the tab works in", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );

    const item = await screen.findByRole("menuitem", {
      name: "Organization settings",
    });

    expect(item.closest("a")?.getAttribute("href")).toBe("/settings");
  });

  it("keeps a tab in its organization when another tab switches", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT]))
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    await screen.findByRole("button", {
      name: "Organization: Acme Newsletter, Owner",
    });

    localStorage.setItem("mailquilt.organization", BOLT.id);
    cleanup();
    renderWithOrganizations(<OrganizationSwitcher />);

    await expect(
      screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    ).resolves.toBeDefined();
  });

  it.each([
    { layout: "desktop dialog", width: 1024 },
    { layout: "phone sheet", width: 390 },
  ])(
    "creates an organization from the menu's $layout, switches to it and says so",
    async ({ width }) => {
      window.happyDOM?.setViewport({ height: 844, width });
      let organizations: readonly (typeof ACME | typeof BOLT)[] = [ACME];
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json(organizations)),
        http.post("*/api/organizations", () => {
          organizations = [ACME, BOLT];

          return HttpResponse.json(BOLT, { status: 201 });
        })
      );

      renderWithOrganizations(<OrganizationSwitcher />);
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Organization: Acme Newsletter, Owner",
        })
      );
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "New organization" })
      );
      fireEvent.change(await screen.findByLabelText("Organization name"), {
        target: { value: "Bolt Weekly" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Create organization" })
      );

      await expect(
        screen.findByRole("button", {
          name: "Organization: Bolt Weekly, Owner",
        })
      ).resolves.toBeDefined();
      await expect(
        screen.findByText("Created Bolt Weekly")
      ).resolves.toBeDefined();
    }
  );

  it("holds the dialog open, showing progress, while the organization is created", async () => {
    let answer = false;
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post("*/api/organizations", async () => {
        await vi.waitUntil(() => answer, { timeout: 5000 });

        return HttpResponse.json(BOLT, { status: 201 });
      })
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    await openNewOrganization();
    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Bolt Weekly" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    const dialog = await screen.findByRole("dialog");

    await expect
      .poll(() => screen.getByRole("button", { name: /Create organization/u }))
      .toHaveProperty("disabled", true);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBe(dialog);

    answer = true;

    await expect(
      screen.findByText("Created Bolt Weekly")
    ).resolves.toBeDefined();
  });

  it("closes the dialog once the organization exists, without waiting for the list to reload", async () => {
    let organizations: readonly (typeof ACME | typeof BOLT)[] = [ACME];
    let lists = 0;
    let reloaded = false;
    server.use(
      http.get("*/api/organizations", async () => {
        lists += 1;

        if (lists > 1) {
          await vi.waitUntil(() => reloaded, { timeout: 5000 });
        }

        return HttpResponse.json(organizations);
      }),
      http.post("*/api/organizations", () => {
        organizations = [ACME, BOLT];

        return HttpResponse.json(BOLT, { status: 201 });
      })
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    await openNewOrganization();
    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Bolt Weekly" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    await expect(
      screen.findByText("Created Bolt Weekly")
    ).resolves.toBeDefined();
    await expect
      .poll(() => screen.queryByRole("dialog", { name: "New organization" }))
      .toBeNull();

    reloaded = true;
  });

  it("keeps what was typed when the screen turns between phone and desktop widths", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    await openNewOrganization();
    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Bolt Weekly" },
    });

    window.happyDOM?.setViewport({ height: 390, width: 390 });

    await expect
      .poll(() => screen.queryByLabelText("Organization name"))
      .toHaveProperty("value", "Bolt Weekly");
  });

  it("puts the cursor in the name field when the desktop dialog opens", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New organization" })
    );
    const field = await screen.findByLabelText("Organization name");

    await expect.poll(() => document.activeElement).toBe(field);
  });

  it("returns focus to the switcher after creating from the phone sheet", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    let organizations: readonly (typeof ACME | typeof BOLT)[] = [ACME];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(organizations)),
      http.post("*/api/organizations", () => {
        organizations = [ACME, BOLT];

        return HttpResponse.json(BOLT, { status: 201 });
      })
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New organization" })
    );
    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Bolt Weekly" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    const switcher = await screen.findByRole("button", {
      name: "Organization: Bolt Weekly, Owner",
    });

    await expect.poll(() => document.activeElement).toBe(switcher);
  });
});
