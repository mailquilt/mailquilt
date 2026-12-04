import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { UpdateAvailableBanner } from "./update-available-banner.tsx";

const api = setupServer();

const renderBanner = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <UpdateAvailableBanner />
    </QueryClientProvider>
  );

describe("Update available banner", () => {
  beforeAll(() => api.listen({ onUnhandledFrame: "error" }));
  afterEach(() => {
    cleanup();
    api.resetHandlers();
    localStorage.clear();
  });

  afterAll(() => api.close());

  it("shows the update notice with release link and remembers dismissal per version", async () => {
    api.use(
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

    await expect(screen.findByText("Update available")).resolves.toBeDefined();
    const link = screen.getByRole("link", { name: "Release notes" });

    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("href")).toBe(
      "https://github.com/mailquilt/mailquilt/releases/v0.14.0"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Dismiss update notice for v0.14.0" })
    );

    expect(screen.queryByText("Update available")).toBeNull();
    expect(localStorage.getItem("mailquilt.dismissedUpdateVersion")).toBe(
      "v0.14.0"
    );
  });
});
