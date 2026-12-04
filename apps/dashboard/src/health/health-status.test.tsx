import { Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { HealthStatus } from "./health-status.tsx";

const API_TITLE = "Can’t reach the Mailquilt API";
const DATABASE_TITLE = "Mailquilt can’t reach its database";
const RECHECK_MS = 10_000;

const healthy = () =>
  http.get("/health", () => HttpResponse.json({ database: "connected" }));

const databaseUnreachable = () =>
  http.get("/health", () =>
    HttpResponse.json({ _tag: "DatabaseUnreachable" }, { status: 503 })
  );

const apiUnreachable = () => http.get("/health", () => HttpResponse.error());

const renderHealthStatus = () => {
  const queryClient = createTestQueryClient();

  render(
    <QueryClientProvider client={queryClient}>
      <Toasty>
        <HealthStatus />
      </Toasty>
    </QueryClientProvider>
  );

  return queryClient;
};

const notifications = () =>
  within(screen.getByRole("region", { name: "Notifications" }));

const recheck = () => act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));

describe("health status", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says nothing while the API and its database are healthy", async () => {
    server.use(healthy());

    const queryClient = renderHealthStatus();

    await expect
      .poll(() => queryClient.getQueryState(["health"])?.status)
      .toBe("success");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps one toast, changing its words when the problem changes, and clears it once a re-check succeeds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(apiUnreachable());

    renderHealthStatus();

    await expect(notifications().findByText(API_TITLE)).resolves.toBeDefined();

    server.use(databaseUnreachable());
    await recheck();

    await expect(
      notifications().findByText(DATABASE_TITLE)
    ).resolves.toBeDefined();
    expect(notifications().queryByText(API_TITLE)).toBeNull();
    expect(notifications().getAllByRole("dialog")).toHaveLength(1);

    server.use(healthy());
    await recheck();

    await expect
      .poll(() => notifications().queryByText(DATABASE_TITLE))
      .toBeNull();
  });
});
