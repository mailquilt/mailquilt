import { Toasty } from "@cloudflare/kumo";
import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Deferred, Effect } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { HealthStatus } from "./health-status.tsx";

const API_TITLE = "Can’t reach Mailquilt";
const DATABASE_TITLE = "Mailquilt is temporarily unavailable";
const RECHECK_MS = 10_000;

const healthy = () =>
  http.get("/health", () => HttpResponse.json({ database: "connected" }));

const databaseUnreachable = () =>
  http.get("/health", () =>
    HttpResponse.json({ _tag: "DatabaseUnreachable" }, { status: 503 })
  );

const apiUnreachable = () => http.get("/health", () => HttpResponse.error());

const deferredHealth = () => {
  const started = Deferred.makeUnsafe<boolean>();
  const reply = Deferred.makeUnsafe<Response>();

  return {
    handler: http.get("/health", () => {
      Deferred.doneUnsafe(started, Effect.succeed(true));

      return Effect.runPromise(Deferred.await(reply));
    }),
    resolve: (response: Response) => {
      Deferred.doneUnsafe(reply, Effect.succeed(response));
    },
    waitUntilStarted: () => Effect.runPromise(Deferred.await(started)),
  };
};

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

  it("keeps one toast, changing its words when the problem changes, clears it on recovery, and shows it again on a later outage", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(apiUnreachable());

    const queryClient = renderHealthStatus();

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
      .poll(() => queryClient.getQueryState(["health"])?.status)
      .toBe("success");
    await expect
      .poll(() => notifications().queryByText(DATABASE_TITLE))
      .toBeNull();

    server.use(databaseUnreachable());
    await act(() => queryClient.refetchQueries({ queryKey: ["health"] }));

    await expect(
      notifications().findByText(DATABASE_TITLE)
    ).resolves.toBeDefined();
  });

  it("keeps the same outage toast mounted while a re-check is in flight and fails with the same problem", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(apiUnreachable());

    const queryClient = renderHealthStatus();

    await expect(notifications().findByText(API_TITLE)).resolves.toBeDefined();
    const initialDialog = notifications().getByRole("dialog");

    const nextCheck = deferredHealth();

    server.use(nextCheck.handler);
    await recheck();

    await nextCheck.waitUntilStarted();
    await expect
      .poll(() => queryClient.getQueryState(["health"])?.status)
      .toBe("pending");
    await expect
      .poll(() => queryClient.getQueryState(["health"])?.fetchStatus)
      .toBe("fetching");

    expect(notifications().getByRole("dialog")).toBe(initialDialog);
    expect(notifications().getByText(API_TITLE)).toBeDefined();

    nextCheck.resolve(HttpResponse.error());

    await expect
      .poll(() => queryClient.getQueryState(["health"])?.status)
      .toBe("error");
    await expect
      .poll(() => queryClient.getQueryState(["health"])?.fetchStatus)
      .toBe("idle");

    expect(notifications().getAllByRole("dialog")).toHaveLength(1);
    expect(notifications().getByRole("dialog")).toBe(initialDialog);
  });

  it("does not reopen a dismissed outage toast when a re-check fails with the same problem", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.use(apiUnreachable());

    const queryClient = renderHealthStatus();

    await expect(notifications().findByText(API_TITLE)).resolves.toBeDefined();

    fireEvent.click(notifications().getByLabelText("Close"));

    await expect.poll(() => notifications().queryByRole("dialog")).toBeNull();

    const nextCheck = deferredHealth();

    server.use(nextCheck.handler);
    await recheck();

    await nextCheck.waitUntilStarted();
    await expect
      .poll(() => queryClient.getQueryState(["health"])?.status)
      .toBe("pending");

    nextCheck.resolve(HttpResponse.error());

    await expect
      .poll(() => queryClient.getQueryState(["health"])?.status)
      .toBe("error");
    await expect
      .poll(() => queryClient.getQueryState(["health"])?.fetchStatus)
      .toBe("idle");

    expect(notifications().queryByRole("dialog")).toBeNull();
    expect(notifications().queryByText(API_TITLE)).toBeNull();
  });

  it("does not refetch healthy status on window focus and stays fresh for 60 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;

    server.use(
      http.get("/health", () => {
        calls += 1;

        return HttpResponse.json({ database: "connected" });
      })
    );

    const queryClient = renderHealthStatus();

    await expect
      .poll(() => queryClient.getQueryState(["health"])?.status)
      .toBe("success");
    expect(calls).toBe(1);

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await act(() => vi.advanceTimersByTimeAsync(25));
    expect(calls).toBe(1);
  });
});
