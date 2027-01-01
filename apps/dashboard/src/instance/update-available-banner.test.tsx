import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Deferred, Effect } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { AppShell } from "../layout/app-shell.tsx";
import {
  EMPTY_SIDEBAR_COUNTS,
  instanceStatusHandler,
} from "../layout/app.fixture.ts";
import { AccountContext } from "../layout/session-gates.tsx";
import {
  ACME,
  organizationsHandler,
  renderInAppRouter,
  TestOrganizationsProvider,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { InstanceSettingsPage } from "./instance-settings-page.tsx";
import { UpdateAvailableBanner } from "./update-available-banner.tsx";

const renderBanner = () =>
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <main id="main" tabIndex={-1}>
        <UpdateAvailableBanner />
      </main>
    </QueryClientProvider>
  );

const ADMIN_ACCOUNT = {
  email: "ada@example.com",
  id: "u1",
  instanceAdmin: true,
  name: "Ada",
} as const;

const selfHostedInstance = () => instanceStatusHandler();

describe("Update available banner", () => {
  it("shows the unified notice banner with full patch version, release link, and moves focus to #main on dismiss", async () => {
    server.use(
      selfHostedInstance(),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: "0.10.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
          updateAvailable: true,
        })
      )
    );

    renderBanner();

    await screen.findByText("Version 0.10.0 is available");

    const link = screen.getByRole("link", {
      name: "Release notes (opens in a new tab)",
    });

    const dismissButton = screen.getByRole("button", {
      name: "Dismiss update notice for 0.10.0",
    });

    const beforeDismiss = {
      hasDescription:
        screen.queryByText(
          "Running 0.9.0. Review breaking changes and container notes before upgrading."
        ) !== null,
      href: link.getAttribute("href"),
      rel: link.getAttribute("rel"),
      target: link.getAttribute("target"),
    };

    dismissButton.focus();
    fireEvent.click(dismissButton);

    expect({
      activeElementId: document.activeElement?.id,
      beforeDismiss,
      dismissedTitle: screen.queryByText("Version 0.10.0 is available"),
    }).toStrictEqual({
      activeElementId: "main",
      beforeDismiss: {
        hasDescription: true,
        href: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
        rel: "noopener noreferrer",
        target: "_blank",
      },
      dismissedTitle: null,
    });
  });

  it("omits the running version prefix when currentVersion is null", async () => {
    server.use(
      selfHostedInstance(),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: null,
          latestVersion: "0.10.0",
          releaseUrl: null,
          updateAvailable: true,
        })
      )
    );

    renderBanner();

    await expect(
      screen.findByText("Version 0.10.0 is available")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Review breaking changes and container notes before upgrading."
      )
    ).toBeDefined();
    expect(screen.queryByRole("link", { name: /Release notes/u })).toBeNull();
  });

  it("hides the update notice on hosted installs", async () => {
    server.use(
      instanceStatusHandler({
        hosted: true,
        magicLinkEnabled: true,
        signUp: "open",
      }),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: "0.10.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
          updateAvailable: true,
        })
      )
    );

    renderBanner();

    await expect
      .poll(() => screen.queryByText("Version 0.10.0 is available"))
      .toBeNull();
  });

  it("waits for instance status to resolve before requesting updates", async () => {
    let updateRequested = false;
    const statusStarted = Effect.runSync(Deferred.make<undefined>());
    const releaseStatus = Effect.runSync(Deferred.make<undefined>());

    server.use(
      http.get("*/api/instance", async () => {
        Effect.runSync(Deferred.succeed(statusStarted, undefined));
        await Effect.runPromise(Deferred.await(releaseStatus));

        return HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          securityLogRetentionDays: 365,
          trackingCnameTarget: null,
          authCaptchaProvider: "none",
          hcaptchaSiteKey: null,
          turnstileSiteKey: null,
        });
      }),
      http.get("*/api/instance/update", () => {
        updateRequested = true;

        return HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: "0.10.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
          updateAvailable: true,
        });
      })
    );

    renderBanner();
    await Effect.runPromise(Deferred.await(statusStarted));

    expect(updateRequested).toBeFalsy();
    Effect.runSync(Deferred.succeed(releaseStatus, undefined));

    await expect
      .poll(() => screen.queryByText("Version 0.10.0 is available"))
      .toBeNull();
    expect(updateRequested).toBeFalsy();
  });

  it("keeps a dismissed version hidden across remounts and reappears for a newer version", async () => {
    let latestVersion = "0.10.0";

    server.use(
      selfHostedInstance(),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion,
          releaseUrl: `https://github.com/mailquilt/mailquilt/releases/v${latestVersion}`,
          updateAvailable: true,
        })
      )
    );

    renderBanner();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Dismiss update notice for 0.10.0",
      })
    );

    expect(localStorage.getItem("mailquilt.dismissedUpdateVersion")).toBe(
      "0.10.0"
    );

    cleanup();
    renderBanner();
    await expect
      .poll(() => screen.queryByText("Version 0.10.0 is available"))
      .toBeNull();

    latestVersion = "0.11.0";
    cleanup();
    renderBanner();
    await expect(
      screen.findByRole("button", {
        name: "Dismiss update notice for 0.11.0",
      })
    ).resolves.toBeDefined();
  });

  it("dismissing the /instance banner hides both the page banner and the account menu update indicator", async () => {
    server.use(
      selfHostedInstance(),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      organizationsHandler([ACME]),
      http.get("*/api/organizations/:organizationId/sidebar-counts", () =>
        HttpResponse.json(EMPTY_SIDEBAR_COUNTS)
      ),
      http.get("*/api/instance/settings", () =>
        HttpResponse.json({
          imageStorage: "none",
          pendingLocalStorageSync: false,
          signUp: "invite-only",
          systemMailer: null,
          telemetry: { enabled: true, source: "settings" },
        })
      ),
      http.get("*/api/instance/organizations", () => HttpResponse.json([])),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: "0.10.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
          updateAvailable: true,
        })
      )
    );

    renderInAppRouter(
      <AccountContext value={ADMIN_ACCOUNT}>
        <TestOrganizationsProvider>
          <AppShell>
            <InstanceSettingsPage />
          </AppShell>
        </TestOrganizationsProvider>
      </AccountContext>,
      {
        initialEntries: ["/instance"],
        queryClient: createTestQueryClient({ retry: false }),
      }
    );

    const accountTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com (update 0.10.0 available)",
    });

    await screen.findByText("Version 0.10.0 is available");

    const beforeDismiss = {
      hasPermanentInstanceLink:
        screen.queryByRole("link", { name: /^Instance/u }) !== null,
      hasUpdatePip: accountTrigger.querySelector("[data-update-pip]") !== null,
    };

    fireEvent.click(
      screen.getByRole("button", {
        name: "Dismiss update notice for 0.10.0",
      })
    );

    const dismissedTrigger = screen.getByRole("button", {
      name: "Account: Ada, ada@example.com",
    });

    fireEvent.click(dismissedTrigger);

    const instanceItem = await screen.findByRole("menuitem", {
      name: "Instance settings",
    });

    expect({
      bannerVisible: screen.queryByText("Version 0.10.0 is available") !== null,
      beforeDismiss,
      dismissedHasPip:
        dismissedTrigger.querySelector("[data-update-pip]") !== null,
      instanceItemText: instanceItem.textContent,
      storedDismissedVersion: localStorage.getItem(
        "mailquilt.dismissedUpdateVersion"
      ),
    }).toStrictEqual({
      bannerVisible: false,
      beforeDismiss: {
        hasPermanentInstanceLink: false,
        hasUpdatePip: true,
      },
      dismissedHasPip: false,
      instanceItemText: "Instance settings",
      storedDismissedVersion: "0.10.0",
    });
  });
});
