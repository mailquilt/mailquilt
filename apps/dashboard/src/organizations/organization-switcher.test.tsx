import { Sidebar } from "@cloudflare/kumo";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import { server } from "../test-setup.ts";
import { OrganizationSwitcher } from "./organization-switcher.tsx";
import {
  parentRouteForOrganizationSwitch,
  useOrganizations,
} from "./organizations.tsx";
import {
  ACME,
  BOLT,
  renderInAppRouter,
  renderWithOrganizations,
  TestOrganizationsProvider,
} from "./test-organizations.tsx";

const OWNER_USER_ID = "usr_01jq8m4k9v2x7m3n5p8q1r2s3t";
const OTHER_OWNER_USER_ID = "usr_01jq8m4k9v2x7m3n5p8q1r2s3u";

const instanceStatus = (hosted: boolean) => ({
  hosted,
  imageUploadsEnabled: false,
  magicLinkEnabled: hosted,
  setUp: true,
  signUp: hosted ? "open" : "invite-only",
  socialProviders: { github: false, google: false },
  publicPagesOrigin: null,
  telemetryEnvDisabled: false,
  trackingCnameTarget: null,
  turnstileSiteKey: null,
});

const billingPayload = (
  overrides: Partial<{
    extraOrganizations: number;
    organizationCount: number;
    organizationLimit: number;
    ownerUserId: string;
    plan: "pro" | "scale" | "agency";
    status: "trialing" | "beta" | "active" | "past_due" | "read_only";
  }> = {}
) => ({
  billingAccount: {
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: "2026-12-01T00:00:00.000Z",
    deleteAfter: null,
    extraOrganizations: overrides.extraOrganizations ?? 0,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: null,
    hasProviderCustomer: true,
    hasProviderSubscription: true,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: "bac_01jq8m4k9v2x7m3n5p8q1r2s3t",
    isBillingAccountOwner:
      (overrides.ownerUserId ?? OWNER_USER_ID) === OWNER_USER_ID,
    monthlySendLimit: 1_000_000,
    organizationCount: overrides.organizationCount ?? 1,
    organizationLimit: overrides.organizationLimit ?? 1,
    organizationReadOnly: overrides.status === "read_only",
    ownerUserId: overrides.ownerUserId ?? OWNER_USER_ID,
    perOrganizationMonthlySendLimit: null,
    plan: overrides.plan ?? "pro",
    provider: "creem",
    readOnlySince: null,
    status: overrides.status ?? "active",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: "2026-12-15T00:00:00.000Z",
  },
  billingConfigured: true,
  hosted: true,
  usage: null,
});

const renderSwitcherAs = (
  userId: string,
  options?: {
    readonly children?: React.ReactNode;
    readonly initialEntries?: string[];
  }
) =>
  renderInAppRouter(
    <AccountContext
      value={{
        email: "ada@example.com",
        id: userId,
        instanceAdmin: false,
        name: "Ada",
      }}
    >
      <TestOrganizationsProvider>
        <Sidebar.Provider>
          <OrganizationSwitcher />
          <main id="main" tabIndex={-1} />
          {options?.children}
        </Sidebar.Provider>
      </TestOrganizationsProvider>
    </AccountContext>,
    options?.initialEntries === undefined
      ? undefined
      : { initialEntries: options.initialEntries }
  );

const makeTestOrg = (suffix: string, name: string) => ({
  ...ACME,
  id: `org_01h455vb4pex5vsknk084sn0${suffix}`,
  name,
});

const DirtyEditorBody = () => {
  const [draft, setDraft] = useState("");
  const guard = useUnsavedChangesGuard(draft !== "");

  return (
    <>
      <label>
        Campaign name
        <input
          onChange={(event) => setDraft(event.target.value)}
          value={draft}
        />
      </label>
      <UnsavedChangesDialog guard={guard} />
    </>
  );
};

const DirtyEditorHarness = () => {
  const { active } = useOrganizations();

  if (active === null) {
    return null;
  }

  return <DirtyEditorBody key={active.id} />;
};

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
      http.get("*/api/instance", () =>
        HttpResponse.json(instanceStatus(false))
      ),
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

    localStorage.setItem(
      "mailquilt.organization",
      JSON.stringify({
        organizationId: BOLT.id,
        userId: "usr_01h455vb4pex5vsknk084sn02q",
      })
    );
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

  it("stays inert without requesting billing on self-hosted installs", async () => {
    let billingRequests = 0;
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`*/api/organizations/${ACME.id}/billing`, () => {
        billingRequests += 1;

        return HttpResponse.json(billingPayload());
      })
    );

    renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );

    await expect(
      screen.findByRole("menuitem", { name: "New organization" })
    ).resolves.toBeDefined();
    expect(billingRequests).toBe(0);
  });

  it("surfaces hosted plan cap in the menu and dialog and closes to Billing when clicked", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`*/api/organizations/${ACME.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            plan: "pro",
          })
        )
      )
    );

    const router = renderSwitcherAs(OWNER_USER_ID);

    const switcher = await screen.findByRole("button", {
      name: "Organization: Acme Newsletter, Owner",
    });

    fireEvent.click(switcher);

    const newItem = await screen.findByRole("menuitem", {
      name: /New organization\s+1\/1\s+organizations used/u,
    });

    fireEvent.click(newItem);

    await expect(
      screen.findByText(
        "You’re using 1 of 1 organization on your Pro plan. Upgrade to Agency in Billing to create more."
      )
    ).resolves.toBeDefined();

    const billingLink = screen.getByRole("link", { name: "Open billing" });
    expect(billingLink.getAttribute("href")).toBe("/billing");

    fireEvent.click(billingLink);

    await expect
      .poll(
        () =>
          `${router.state.location.pathname}${router.state.location.searchStr}`
      )
      .toBe("/billing");
    await expect
      .poll(() => screen.queryByRole("dialog", { name: "New organization" }))
      .toBeNull();
    await expect
      .poll(() => document.activeElement)
      .toBe(document.querySelector("#main"));
  });

  it("surfaces remaining Agency organization quota and extra-org guidance when at cap", async () => {
    let payload = billingPayload({
      organizationCount: 2,
      organizationLimit: 5,
      plan: "agency",
    });

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`*/api/organizations/${ACME.id}/billing`, () =>
        HttpResponse.json(payload)
      )
    );

    renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /New organization\s+2\/5\s+organizations used/u,
      })
    );

    await expect(
      screen.findByText(
        "2 of 5 organizations used (3 remaining on your Agency plan)."
      )
    ).resolves.toBeDefined();

    cleanup();
    payload = billingPayload({
      organizationCount: 5,
      organizationLimit: 5,
      plan: "agency",
    });

    renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /New organization\s+5\/5\s+organizations used/u,
      })
    );

    await expect(
      screen.findByText(
        "You’re using 5 of 5 organizations on your Agency plan. Add extra organizations in Billing to create another."
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Open billing" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("flags read-only billing state, mounts a fresh alert on submit error, and disables Open billing while busy", async () => {
    const submitGate = Promise.withResolvers<Response>();

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`*/api/organizations/${ACME.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            plan: "pro",
            status: "read_only",
          })
        )
      ),
      http.post("*/api/organizations", () => submitGate.promise)
    );

    renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /New organization\s+Read-only\s+\(billing account\)/u,
      })
    );

    const noticeText = await screen.findByText(
      "Your billing account is read-only, so you can’t create a new organization until you pick or reactivate a plan."
    );

    const noticeBanner = noticeText.parentElement?.parentElement ?? null;
    expect(noticeBanner?.getAttribute("role")).toBeNull();

    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Bolt Weekly" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    await expect
      .poll(
        () =>
          screen
            .queryByRole("button", { name: "Open billing" })
            ?.hasAttribute("disabled") ?? false
      )
      .toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open billing" })).toBeNull();

    submitGate.resolve(
      HttpResponse.json({ _tag: "BillingAccountReadOnly" }, { status: 403 })
    );

    const alertNode = await screen.findByRole("alert");
    expect(alertNode.textContent).toContain(
      "Your billing account is read-only, so you can’t create a new organization right now. Go to Billing to pick or reactivate a plan."
    );
    expect(noticeBanner?.isConnected).toBeFalsy();
  });

  it("omits another owner's quota and Open billing link while guiding the user to switch organizations", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`*/api/organizations/${ACME.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            ownerUserId: OTHER_OWNER_USER_ID,
            plan: "pro",
          })
        )
      ),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          {
            _tag: "OrganizationLimitReached",
            limit: 1,
            plan: "scale",
            status: "active",
          },
          { status: 409 }
        )
      )
    );

    renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );

    const newItem = await screen.findByRole("menuitem", {
      name: "New organization",
    });

    fireEvent.click(newItem);
    expect(screen.queryByText(/of 1 organization/u)).toBeNull();

    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Bolt Weekly" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    await expect(
      screen.findByText(
        "Your Scale plan limit of 1 organization has been reached. Switch to an organization on your own billing account and open Billing to upgrade to Agency for more organizations."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Open billing" })).toBeNull();
    expect(screen.queryByRole("button", { name: /open billing/iu })).toBeNull();
  });

  it("offers direct switch to the user's own billing org and opens /billing", async () => {
    const otherOrg = { ...ACME, ownBillingAccount: false };
    const ownOrg = { ...BOLT, ownBillingAccount: true, role: "owner" as const };

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () =>
        HttpResponse.json([otherOrg, ownOrg])
      ),
      http.get(`*/api/organizations/${otherOrg.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            ownerUserId: OTHER_OWNER_USER_ID,
            plan: "pro",
          })
        )
      ),
      http.get(`*/api/organizations/${ownOrg.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            ownerUserId: OWNER_USER_ID,
            plan: "pro",
          })
        )
      ),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          {
            _tag: "OrganizationLimitReached",
            limit: 1,
            plan: "pro",
            status: "active",
          },
          { status: 409 }
        )
      )
    );

    const router = renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New organization" })
    );
    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Third Org" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    await expect(
      screen.findByText(
        "Your Pro plan limit of 1 organization has been reached. Switch to Bolt Weekly and open Billing to upgrade to Agency for more organizations."
      )
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Switch to Bolt Weekly & open billing",
      })
    );

    await expect.poll(() => router.state.location.pathname).toBe("/billing");
    await expect
      .poll(() => screen.queryByRole("dialog", { name: "New organization" }))
      .toBeNull();
    await expect(
      screen.findByRole("button", { name: "Organization: Bolt Weekly, Owner" })
    ).resolves.toBeDefined();
  });

  it("omits Open billing when the user is not an owner on the active organization", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "admin" }])
      ),
      http.get(`*/api/organizations/${ACME.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            plan: "pro",
          })
        )
      )
    );

    renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Admin",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /New organization\s+1\/1\s+organizations used/u,
      })
    );

    await expect(
      screen.findByText(
        "You’re using 1 of 1 organization on your Pro plan. Switch to an organization on your own billing account and open Billing to upgrade to Agency for more organizations."
      )
    ).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Open billing" })).toBeNull();
  });

  it("describes beta access cleanly instead of falling through to Pro", async () => {
    let payload = billingPayload({
      organizationCount: 1,
      organizationLimit: 3,
      plan: "pro",
      status: "beta",
    });

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`*/api/organizations/${ACME.id}/billing`, () =>
        HttpResponse.json(payload)
      )
    );

    renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /New organization\s+1\/3\s+organizations used/u,
      })
    );

    await expect(
      screen.findByText(
        "1 of 3 organizations used (2 remaining in your beta access)."
      )
    ).resolves.toBeDefined();

    cleanup();
    payload = billingPayload({
      organizationCount: 3,
      organizationLimit: 3,
      plan: "pro",
      status: "beta",
    });

    renderSwitcherAs(OWNER_USER_ID);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /New organization\s+3\/3\s+organizations used/u,
      })
    );

    await expect(
      screen.findByText(
        "You’re using 3 of 3 organizations included in your beta access. Choose a paid plan in Billing to create more."
      )
    ).resolves.toBeDefined();
  });

  it("redirects tenant-scoped detail routes to their parent list when switching organizations and keeps top-level/new routes in place", async () => {
    expect({
      automation: parentRouteForOrganizationSwitch(
        "/automations/aut_01h455vb4pex5vsknk084sn02q"
      ),
      campaign: parentRouteForOrganizationSwitch(
        "/campaigns/cmp_01h455vb4pex5vsknk084sn02q"
      ),
      campaignEdit: parentRouteForOrganizationSwitch(
        "/campaigns/cmp_01h455vb4pex5vsknk084sn02q/edit"
      ),
      campaignNew: parentRouteForOrganizationSwitch("/campaigns/new"),
      contact: parentRouteForOrganizationSwitch(
        "/contacts/cnt_01h455vb4pex5vsknk084sn02q"
      ),
      contactFields: parentRouteForOrganizationSwitch("/contacts/fields"),
      contactImport: parentRouteForOrganizationSwitch("/contacts/import"),
      domain: parentRouteForOrganizationSwitch(
        "/domains/dom_01h455vb4pex5vsknk084sn02q"
      ),
      domainNew: parentRouteForOrganizationSwitch("/domains/new"),
      home: parentRouteForOrganizationSwitch("/"),
      listSignup: parentRouteForOrganizationSwitch(
        "/lists/lst_01h455vb4pex5vsknk084sn02q/signup-form"
      ),
      providerBounces: parentRouteForOrganizationSwitch(
        "/providers/prv_01h455vb4pex5vsknk084sn02q/bounces"
      ),
      providerNew: parentRouteForOrganizationSwitch("/providers/new"),
      segment: parentRouteForOrganizationSwitch(
        "/segments/seg_01h455vb4pex5vsknk084sn02q"
      ),
      segmentNew: parentRouteForOrganizationSwitch("/segments/new"),
      settings: parentRouteForOrganizationSwitch("/settings"),
      template: parentRouteForOrganizationSwitch(
        "/templates/tpl_01h455vb4pex5vsknk084sn02q"
      ),
      templateNew: parentRouteForOrganizationSwitch("/templates/new"),
      trackingDomain: parentRouteForOrganizationSwitch(
        "/settings/tracking-domain"
      ),
      webhook: parentRouteForOrganizationSwitch(
        "/settings/webhooks/whk_01h455vb4pex5vsknk084sn02q"
      ),
    }).toStrictEqual({
      automation: { to: "/automations" },
      campaign: { to: "/campaigns" },
      campaignEdit: { to: "/campaigns" },
      campaignNew: null,
      contact: { to: "/contacts" },
      contactFields: null,
      contactImport: null,
      domain: { to: "/domains" },
      domainNew: null,
      home: null,
      listSignup: { to: "/lists" },
      providerBounces: { to: "/providers" },
      providerNew: null,
      segment: { to: "/segments" },
      segmentNew: null,
      settings: null,
      template: { to: "/templates" },
      templateNew: null,
      trackingDomain: null,
      webhook: { search: { tab: "incoming-webhooks" }, to: "/settings" },
    });

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT]))
    );

    const router = renderWithOrganizations(<OrganizationSwitcher />, {
      initialEntries: ["/campaigns/cmp_01h455vb4pex5vsknk084sn02q/edit"],
    });

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Bolt Weekly/u })
    );

    await expect.poll(() => router.state.location.pathname).toBe("/campaigns");
  });

  it("shows a search input only when there are at least 6 organizations, filters results, and handles empty matches", async () => {
    const fiveOrgs = [
      makeTestOrg("2a", "Alpha News"),
      makeTestOrg("2b", "Beta Digest"),
      makeTestOrg("2c", "Gamma Weekly"),
      makeTestOrg("2d", "Delta Dispatch"),
      makeTestOrg("2e", "Epsilon Notes"),
    ];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(fiveOrgs))
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Alpha News, Owner",
      })
    );
    await screen.findByRole("menuitemradio", { name: /Epsilon Notes/u });
    expect(
      screen.queryByRole("searchbox", { name: "Search organizations" })
    ).toBeNull();

    cleanup();
    const sixOrgs = [...fiveOrgs, makeTestOrg("2f", "Zeta Studio")];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(sixOrgs))
    );

    renderWithOrganizations(<OrganizationSwitcher />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Organization: Alpha News, Owner",
      })
    );

    const search = await screen.findByRole("searchbox", {
      name: "Search organizations",
    });

    fireEvent.change(search, { target: { value: "zeta" } });

    expect(
      screen.getByRole("menuitemradio", { name: /Zeta Studio/u })
    ).toBeDefined();
    expect(
      screen.queryByRole("menuitemradio", { name: /Beta Digest/u })
    ).toBeNull();

    fireEvent.change(search, { target: { value: "nonexistent" } });

    expect(
      screen.getByText("No organizations match “nonexistent”.")
    ).toBeDefined();
  });

  it("shows a Suspended badge next to suspended organizations in the switcher list and trigger", async () => {
    const suspendedBolt = {
      ...BOLT,
      suspendedAt: "2026-12-20T09:00:00.000Z",
      suspendedReason: "Bounce spike",
    };

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([suspendedBolt, ACME])
      )
    );

    renderWithOrganizations(<OrganizationSwitcher />);

    const trigger = await screen.findByRole("button", {
      name: "Organization: Bolt Weekly, Owner, suspended",
    });

    expect(trigger.textContent).toContain("Suspended");

    fireEvent.click(trigger);

    const suspendedItem = await screen.findByRole("menuitemradio", {
      name: /Bolt Weekly/u,
    });

    const healthyItem = screen.getByRole("menuitemradio", {
      name: /Acme Newsletter/u,
    });

    expect(suspendedItem.textContent).toContain("Suspended");
    expect(healthyItem.textContent).not.toContain("Suspended");
  });

  it("focuses search on keyboard open, ignores hover focus-stealing, navigates items with ArrowDown/ArrowUp (including 0 matches), and selects an organization", async () => {
    const sixOrgs = [
      makeTestOrg("2a", "Alpha News"),
      makeTestOrg("2b", "Beta Digest"),
      makeTestOrg("2c", "Gamma Weekly"),
      makeTestOrg("2d", "Delta Dispatch"),
      makeTestOrg("2e", "Epsilon Notes"),
      makeTestOrg("2f", "Zeta Studio"),
    ];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(sixOrgs))
    );

    renderWithOrganizations(<OrganizationSwitcher />);

    const trigger = await screen.findByRole("button", {
      name: "Organization: Alpha News, Owner",
    });

    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const search = await screen.findByRole("searchbox", {
      name: "Search organizations",
    });

    await expect.poll(() => document.activeElement).toBe(search);

    const settled = Promise.withResolvers<boolean>();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => settled.resolve(true))
    );
    await settled.promise;

    const betaItem = screen.getByRole("menuitemradio", {
      name: /Beta Digest/u,
    });

    fireEvent.mouseMove(betaItem);
    const focusedAfterFramesAndHover = document.activeElement;
    fireEvent.change(search, { target: { value: "nonexistent" } });

    const focusedAfterHoverAndType = document.activeElement;

    fireEvent.keyDown(search, { key: "ArrowDown" });

    const newOrgItem = screen.getByRole("menuitem", {
      name: "New organization",
    });

    const focusedOnEmptyArrowDown = document.activeElement;

    fireEvent.keyDown(newOrgItem, { key: "ArrowUp" });
    const focusedAfterEmptyArrowUp = document.activeElement;

    fireEvent.change(search, { target: { value: "zeta" } });
    fireEvent.keyDown(search, { key: "ArrowDown" });

    const zetaItem = screen.getByRole("menuitemradio", {
      name: /Zeta Studio/u,
    });

    const focusedOnMatchArrowDown = document.activeElement;

    fireEvent.keyDown(zetaItem, { key: "ArrowUp" });
    const focusedAfterMatchArrowUp = document.activeElement;

    expect({
      focusedAfterEmptyArrowUp: focusedAfterEmptyArrowUp === search,
      focusedAfterFramesAndHover: focusedAfterFramesAndHover === search,
      focusedAfterHoverAndType: focusedAfterHoverAndType === search,
      focusedAfterMatchArrowUp: focusedAfterMatchArrowUp === search,
      focusedOnEmptyArrowDown: focusedOnEmptyArrowDown === newOrgItem,
      focusedOnMatchArrowDown: focusedOnMatchArrowDown === zetaItem,
    }).toStrictEqual({
      focusedAfterEmptyArrowUp: true,
      focusedAfterFramesAndHover: true,
      focusedAfterHoverAndType: true,
      focusedAfterMatchArrowUp: true,
      focusedOnEmptyArrowDown: true,
      focusedOnMatchArrowDown: true,
    });

    fireEvent.keyDown(search, { key: "Enter" });

    await expect(
      screen.findByRole("button", { name: "Organization: Zeta Studio, Owner" })
    ).resolves.toBeDefined();
  });

  it("prompts before switching organizations from a dirty detail editor and redirects once confirmed", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT]))
    );

    const detailPath = "/campaigns/cmp_01h455vb4pex5vsknk084sn02q/edit";

    const router = renderWithOrganizations(
      <>
        <OrganizationSwitcher />
        <DirtyEditorHarness />
      </>,
      { initialEntries: [detailPath] }
    );

    fireEvent.change(await screen.findByLabelText("Campaign name"), {
      target: { value: "Spring Launch" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Acme Newsletter/u })
    );

    const promptedForSameOrg =
      screen.queryByRole("alertdialog", { name: "Leave without saving?" }) !==
      null;

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Bolt Weekly/u })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });

    const pathnameWhileBlocked = router.state.location.pathname;

    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Leave without saving?" })
      ).toBeNull();
    });

    expect({
      orgButtonAfterStay:
        screen.queryByRole("button", {
          name: "Organization: Acme Newsletter, Owner",
        }) !== null,
      pathnameAfterStay: router.state.location.pathname,
      pathnameWhileBlocked,
      promptedForSameOrg,
    }).toStrictEqual({
      orgButtonAfterStay: true,
      pathnameAfterStay: detailPath,
      pathnameWhileBlocked: detailPath,
      promptedForSameOrg: false,
    });
    expect(screen.getByLabelText("Campaign name")).toHaveProperty(
      "value",
      "Spring Launch"
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Bolt Weekly/u })
    );
    await screen.findByRole("alertdialog", { name: "Leave without saving?" });

    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    await expect(
      screen.findByRole("button", { name: "Organization: Bolt Weekly, Owner" })
    ).resolves.toBeDefined();
    await expect.poll(() => router.state.location.pathname).toBe("/campaigns");
  });

  it("prompts before switching organizations from a dirty new editor and keeps the route once confirmed", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT]))
    );

    const router = renderWithOrganizations(
      <>
        <OrganizationSwitcher />
        <DirtyEditorHarness />
      </>,
      { initialEntries: ["/campaigns/new"] }
    );

    fireEvent.change(await screen.findByLabelText("Campaign name"), {
      target: { value: "Draft Issue" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Bolt Weekly/u })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });

    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Leave without saving?" })
      ).toBeNull();
    });
    expect(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    ).toBeDefined();
    expect(screen.getByLabelText("Campaign name")).toHaveProperty(
      "value",
      "Draft Issue"
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Bolt Weekly/u })
    );
    await screen.findByRole("alertdialog", { name: "Leave without saving?" });

    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    await expect(
      screen.findByRole("button", { name: "Organization: Bolt Weekly, Owner" })
    ).resolves.toBeDefined();
    await expect
      .poll(() => ({
        pathname: router.state.location.pathname,
        value: screen.getByLabelText("Campaign name"),
      }))
      .toMatchObject({
        pathname: "/campaigns/new",
        value: { value: "" },
      });
  });

  it("prompts before creating an organization from a dirty detail route and navigates to the parent list once created", async () => {
    let organizations: readonly (typeof ACME | typeof BOLT)[] = [ACME];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(organizations)),
      http.post("*/api/organizations", () => {
        organizations = [ACME, BOLT];

        return HttpResponse.json(BOLT, { status: 201 });
      })
    );

    const detailPath = "/campaigns/cmp_01h455vb4pex5vsknk084sn02q";

    const router = renderWithOrganizations(
      <>
        <OrganizationSwitcher />
        <DirtyEditorHarness />
      </>,
      { initialEntries: [detailPath] }
    );

    fireEvent.change(await screen.findByLabelText("Campaign name"), {
      target: { value: "Unsaved campaign" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New organization" })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "New organization" })
      ).toBeNull();
    });
    expect(router.state.location.pathname).toBe(detailPath);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New organization" })
    );
    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Bolt Weekly" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    await expect.poll(() => router.state.location.pathname).toBe("/campaigns");
    await expect(
      screen.findByRole("button", {
        name: "Organization: Bolt Weekly, Owner",
      })
    ).resolves.toBeDefined();
  });

  it("keeps the unsaved-changes guard armed when New organization is cancelled after clicking Leave page", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    const detailPath = "/campaigns/cmp_01h455vb4pex5vsknk084sn02q";

    const router = renderWithOrganizations(
      <>
        <OrganizationSwitcher />
        <DirtyEditorHarness />
      </>,
      { initialEntries: [detailPath] }
    );

    fireEvent.change(await screen.findByLabelText("Campaign name"), {
      target: { value: "Unsaved draft" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New organization" })
    );
    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    const dialog = await screen.findByRole("dialog", {
      name: "New organization",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "New organization" })
      ).toBeNull();
    });
    expect(router.state.location.pathname).toBe(detailPath);

    act(() => {
      void router.navigate({ to: "/campaigns" });
    });

    await expect(
      screen.findByRole("alertdialog", { name: "Leave without saving?" })
    ).resolves.toBeDefined();
    expect(router.state.location.pathname).toBe(detailPath);
  });

  it("navigates via Open billing from a dirty route without double-prompting, and keeps the guard armed on modified clicks", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`*/api/organizations/${ACME.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            plan: "pro",
          })
        )
      )
    );

    const detailPath = "/campaigns/cmp_01h455vb4pex5vsknk084sn02q";

    const router = renderSwitcherAs(OWNER_USER_ID, {
      children: <DirtyEditorHarness />,
      initialEntries: [detailPath],
    });

    fireEvent.change(await screen.findByLabelText("Campaign name"), {
      target: { value: "Unsaved campaign" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /New organization\s+1\/1\s+organizations used/u,
      })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    const dialog = await screen.findByRole("dialog", {
      name: "New organization",
    });

    const billingLink = await within(dialog).findByRole("link", {
      name: "Open billing",
    });

    fireEvent.click(billingLink, { metaKey: true });

    expect(
      screen.queryByRole("dialog", { name: "New organization" })
    ).not.toBeNull();
    expect(router.state.location.pathname).toBe(detailPath);

    act(() => {
      void router.navigate({ to: "/campaigns" });
    });

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Leave without saving?" })
      ).toBeNull();
    });
    expect(router.state.location.pathname).toBe(detailPath);

    fireEvent.click(billingLink);

    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();
    await expect.poll(() => router.state.location.pathname).toBe("/billing");
    await expect
      .poll(() => screen.queryByRole("dialog", { name: "New organization" }))
      .toBeNull();
  });

  it("navigates via Switch to <Org> & open billing from a dirty route without double-prompting", async () => {
    const otherOrg = { ...ACME, ownBillingAccount: false };
    const ownOrg = { ...BOLT, ownBillingAccount: true, role: "owner" as const };

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get("*/api/organizations", () =>
        HttpResponse.json([otherOrg, ownOrg])
      ),
      http.get(`*/api/organizations/${otherOrg.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            ownerUserId: OTHER_OWNER_USER_ID,
            plan: "pro",
          })
        )
      ),
      http.get(`*/api/organizations/${ownOrg.id}/billing`, () =>
        HttpResponse.json(
          billingPayload({
            organizationCount: 1,
            organizationLimit: 1,
            ownerUserId: OWNER_USER_ID,
            plan: "pro",
          })
        )
      ),
      http.post("*/api/organizations", () =>
        HttpResponse.json(
          {
            _tag: "OrganizationLimitReached",
            limit: 1,
            plan: "pro",
            status: "active",
          },
          { status: 409 }
        )
      )
    );

    const router = renderSwitcherAs(OWNER_USER_ID, {
      children: <DirtyEditorHarness />,
      initialEntries: ["/campaigns/cmp_01h455vb4pex5vsknk084sn02q"],
    });

    fireEvent.change(await screen.findByLabelText("Campaign name"), {
      target: { value: "Unsaved campaign" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Organization: Acme Newsletter, Owner",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "New organization" })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    fireEvent.change(await screen.findByLabelText("Organization name"), {
      target: { value: "Third Org" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create organization" })
    );

    const switchButton = await screen.findByRole("button", {
      name: "Switch to Bolt Weekly & open billing",
    });

    fireEvent.click(switchButton);

    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();
    await expect.poll(() => router.state.location.pathname).toBe("/billing");
    await expect
      .poll(() => screen.queryByRole("dialog", { name: "New organization" }))
      .toBeNull();
    await expect(
      screen.findByRole("button", { name: "Organization: Bolt Weekly, Owner" })
    ).resolves.toBeDefined();
  });

  it("shows a single Joined toast after Stay on a dirty route when accepting a pending invitation", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get("*/api/invitations/pending", () =>
        HttpResponse.json([PENDING_BOLT_INVITATION])
      ),
      http.post(
        `*/api/invitations/pending/${PENDING_BOLT_INVITATION.id}/accept`,
        () => HttpResponse.json(BOLT)
      )
    );

    const detailPath = "/campaigns/cmp_01h455vb4pex5vsknk084sn02q";

    const router = renderWithOrganizations(
      <>
        <OrganizationSwitcher />
        <DirtyEditorHarness />
      </>,
      { initialEntries: [detailPath] }
    );

    fireEvent.change(await screen.findByLabelText("Campaign name"), {
      target: { value: "Keep editing" },
    });

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Organization: Acme Newsletter.*1 pending invitation/u,
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /Accept invitation to Bolt Weekly/u,
      })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(screen.queryByText(`Joined ${BOLT.name}`)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    const toasts = await screen.findAllByText(`Joined ${BOLT.name}`);

    expect(toasts).toHaveLength(1);
    expect(screen.queryByText("You’re working in it now.")).toBeNull();
    expect(router.state.location.pathname).toBe(detailPath);
  });

  it("shows a single Joined toast with switching copy after Leave page when accepting a pending invitation", async () => {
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

    const router = renderWithOrganizations(
      <>
        <OrganizationSwitcher />
        <DirtyEditorHarness />
      </>,
      { initialEntries: ["/campaigns/cmp_01h455vb4pex5vsknk084sn02q"] }
    );

    fireEvent.change(await screen.findByLabelText("Campaign name"), {
      target: { value: "Leave this draft" },
    });

    fireEvent.click(
      await screen.findByRole("button", {
        name: /Organization: Acme Newsletter.*1 pending invitation/u,
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /Accept invitation to Bolt Weekly/u,
      })
    );

    await screen.findByRole("alertdialog", { name: "Leave without saving?" });
    expect(screen.queryByText(`Joined ${BOLT.name}`)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    const toasts = await screen.findAllByText(`Joined ${BOLT.name}`);

    expect(toasts).toHaveLength(1);
    expect(screen.getByText("You’re working in it now.")).toBeDefined();
    await expect.poll(() => router.state.location.pathname).toBe("/campaigns");
    await expect(
      screen.findByRole("button", { name: "Organization: Bolt Weekly, Owner" })
    ).resolves.toBeDefined();
  });

  it("assigns role=presentation to intermediate search and scroll wrappers inside role=menu", async () => {
    const sixOrgs = [
      makeTestOrg("2a", "Org 1"),
      makeTestOrg("2b", "Org 2"),
      makeTestOrg("2c", "Org 3"),
      makeTestOrg("2d", "Org 4"),
      makeTestOrg("2e", "Org 5"),
      makeTestOrg("2f", "Org 6"),
    ];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json(sixOrgs)),
      http.get("*/api/invitations/pending", () => HttpResponse.json([]))
    );

    renderWithOrganizations(<OrganizationSwitcher />);

    fireEvent.click(
      await screen.findByRole("button", { name: /Organization: Org 1/u })
    );

    const searchInput = await screen.findByRole("searchbox", {
      name: "Search organizations",
    });

    const menu = searchInput.closest('[role="menu"]');

    expect(menu).not.toBeNull();
    expect(searchInput.parentElement?.getAttribute("role")).toBe(
      "presentation"
    );

    const scrollWrapper = menu?.querySelector(".overflow-y-auto");

    expect(scrollWrapper?.getAttribute("role")).toBe("presentation");
  });
});
