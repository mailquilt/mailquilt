import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Deferred, Effect } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { UpdateAvailableBanner } from "./update-available-banner.tsx";

const renderBanner = () =>
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <main id="main" tabIndex={-1}>
        <UpdateAvailableBanner />
      </main>
    </QueryClientProvider>
  );

const selfHostedInstance = () =>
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
  );

describe("Update available banner", () => {
  it("shows the update notice with release link and moves focus to #main on dismiss", async () => {
    server.use(
      selfHostedInstance(),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "v0.13.2",
          latestVersion: "v0.14.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.14.0",
          updateAvailable: true,
        })
      )
    );

    renderBanner();

    await expect(
      screen.findByText("Update available, v0.14.0")
    ).resolves.toBeDefined();

    const link = screen.getByRole("link", {
      name: "Release notes (opens in a new tab)",
    });

    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("href")).toBe(
      "https://github.com/mailquilt/mailquilt/releases/v0.14.0"
    );

    const dismissButton = screen.getByRole("button", {
      name: "Dismiss update notice for v0.14.0",
    });

    dismissButton.focus();
    fireEvent.click(dismissButton);

    expect(screen.queryByText("Update available, v0.14.0")).toBeNull();
    expect(document.activeElement?.id).toBe("main");
  });

  it("moves focus to the mobile drawer close button when dismissed inside the open mobile nav drawer", async () => {
    server.use(
      selfHostedInstance(),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "v0.13.2",
          latestVersion: "v0.14.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.14.0",
          updateAvailable: true,
        })
      )
    );

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <nav data-mobile="" data-sidebar="sidebar">
          <button data-sidebar="close" type="button">
            Close navigation
          </button>
          <UpdateAvailableBanner />
        </nav>
        <main id="main" tabIndex={-1} />
      </QueryClientProvider>
    );

    const dismissButton = await screen.findByRole("button", {
      name: "Dismiss update notice for v0.14.0",
    });

    dismissButton.focus();
    fireEvent.click(dismissButton);

    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Close navigation" })
    );
  });

  it("hides the update notice on hosted installs", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        })
      ),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "v0.13.2",
          latestVersion: "v0.14.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.14.0",
          updateAvailable: true,
        })
      )
    );

    renderBanner();

    await expect
      .poll(() => screen.queryByText("Update available, v0.14.0"))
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
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        });
      }),
      http.get("*/api/instance/update", () => {
        updateRequested = true;

        return HttpResponse.json({
          currentVersion: "v0.13.2",
          latestVersion: "v0.14.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.14.0",
          updateAvailable: true,
        });
      })
    );

    renderBanner();
    await Effect.runPromise(Deferred.await(statusStarted));

    expect(updateRequested).toBeFalsy();
    Effect.runSync(Deferred.succeed(releaseStatus, undefined));

    await expect
      .poll(() => screen.queryByText("Update available, v0.14.0"))
      .toBeNull();
    expect(updateRequested).toBeFalsy();
  });

  it("keeps a dismissed version hidden across remounts and reappears for a newer version", async () => {
    let latestVersion = "v0.14.0";

    server.use(
      selfHostedInstance(),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "v0.13.2",
          latestVersion,
          releaseUrl: `https://github.com/mailquilt/mailquilt/releases/${latestVersion}`,
          updateAvailable: true,
        })
      )
    );

    renderBanner();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Dismiss update notice for v0.14.0",
      })
    );

    expect(localStorage.getItem("mailquilt.dismissedUpdateVersion")).toBe(
      "v0.14.0"
    );

    cleanup();
    renderBanner();
    await expect
      .poll(() => screen.queryByText("Update available, v0.14.0"))
      .toBeNull();

    latestVersion = "v0.15.0";
    cleanup();
    renderBanner();
    await expect(
      screen.findByRole("button", {
        name: "Dismiss update notice for v0.15.0",
      })
    ).resolves.toBeDefined();
  });
});
