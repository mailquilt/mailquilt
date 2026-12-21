import { Toasty } from "@cloudflare/kumo";
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "./unsaved-changes-guard.tsx";

const HarnessSearch = Schema.Struct({
  tab: Schema.optionalKey(Schema.String),
});

const decodeHarnessSearch = Schema.decodeUnknownSync(HarnessSearch);

const EditorHarness = ({
  initialDirty = false,
}: {
  readonly initialDirty?: boolean;
}) => {
  const [dirty, setDirty] = useState(initialDirty);
  const navigate = useNavigate();
  const guard = useUnsavedChangesGuard(dirty);

  return (
    <main id="main" tabIndex={-1}>
      <p>{dirty ? "Dirty" : "Clean"}</p>
      <button onClick={() => setDirty(true)} type="button">
        Make dirty
      </button>
      <button onClick={() => navigate({ to: "/lists" })} type="button">
        Go other
      </button>
      <button
        onClick={() => navigate({ search: { tab: "runs" }, to: "/" })}
        type="button"
      >
        Switch tab
      </button>
      <button onClick={() => navigate({ to: "/sign-in" })} type="button">
        Go sign in
      </button>
      <button
        onClick={() => {
          guard.allowNextNavigation();
          navigate({ to: "/lists" });
        }}
        type="button"
      >
        Save and leave
      </button>
      <UnsavedChangesDialog guard={guard} />
    </main>
  );
};

const renderHarness = (initialDirty = false, browser = false) => {
  const rootRoute = createRootRoute({
    component: Outlet,
  });

  const indexRoute = createRoute({
    component: () => <EditorHarness initialDirty={initialDirty} />,
    getParentRoute: () => rootRoute,
    path: "/",
    validateSearch: decodeHarnessSearch,
  });

  const otherRoute = createRoute({
    component: () => <p>Arrived at other</p>,
    getParentRoute: () => rootRoute,
    path: "/lists",
  });

  const signInRoute = createRoute({
    component: () => <p>Arrived at sign in</p>,
    getParentRoute: () => rootRoute,
    path: "/sign-in",
  });

  const router = createRouter({
    history: browser
      ? createBrowserHistory()
      : createMemoryHistory({ initialEntries: ["/"] }),
    routeTree: rootRoute.addChildren([indexRoute, otherRoute, signInRoute]),
  });

  render(
    <Toasty>
      <RouterProvider router={router} />
    </Toasty>
  );

  return router;
};

describe(useUnsavedChangesGuard, () => {
  it("allows navigating away when the editor is clean", async () => {
    renderHarness(false);

    fireEvent.click(await screen.findByRole("button", { name: "Go other" }));

    await expect(screen.findByText("Arrived at other")).resolves.toBeDefined();
    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();
  });

  it("blocks leaving when dirty, stays on Stay, and leaves on Leave page", async () => {
    renderHarness(true);

    fireEvent.click(await screen.findByRole("button", { name: "Go other" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Leave without saving?",
    });

    expect(dialog.textContent).toContain("You have unsaved changes.");

    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Leave without saving?" })
      ).toBeNull();
    });
    expect(screen.getByText("Dirty")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Go other" }));
    await screen.findByRole("alertdialog", { name: "Leave without saving?" });

    fireEvent.click(screen.getByRole("button", { name: "Leave page" }));

    await expect(screen.findByText("Arrived at other")).resolves.toBeDefined();
  });

  it("allows same-pathname search changes, sign-in redirects, and allowNextNavigation while dirty", async () => {
    const router = renderHarness(true);

    fireEvent.click(await screen.findByRole("button", { name: "Switch tab" }));

    await waitFor(() => {
      expect(router.state.location.searchStr).toContain("tab=runs");
    });
    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save and leave" }));

    await expect(screen.findByText("Arrived at other")).resolves.toBeDefined();
    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();
  });

  it("allows navigating to /sign-in when dirty without prompting", async () => {
    renderHarness(true);

    fireEvent.click(await screen.findByRole("button", { name: "Go sign in" }));

    await expect(
      screen.findByText("Arrived at sign in")
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("alertdialog", { name: "Leave without saving?" })
    ).toBeNull();
  });

  it("prevents beforeunload only when dirty", async () => {
    window.history.replaceState(null, "", "/");
    renderHarness(false, true);
    await screen.findByText("Clean");

    const cleanEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBeFalsy();

    fireEvent.click(screen.getByRole("button", { name: "Make dirty" }));
    await screen.findByText("Dirty");

    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBeTruthy();
  });

  it("restores keyboard focus to the navigation trigger on Stay and Escape", async () => {
    renderHarness(true);

    const goOther = await screen.findByRole("button", { name: "Go other" });
    goOther.focus();
    fireEvent.click(goOther);

    const stayDialog = await screen.findByRole("alertdialog", {
      name: "Leave without saving?",
    });

    fireEvent.click(screen.getByRole("button", { name: "Stay" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Leave without saving?" })
      ).toBeNull();
    });
    await expect.poll(() => document.activeElement).toBe(goOther);
    expect(stayDialog.isConnected).toBeFalsy();

    goOther.focus();
    fireEvent.click(goOther);

    const escapeDialog = await screen.findByRole("alertdialog", {
      name: "Leave without saving?",
    });

    fireEvent.keyDown(escapeDialog, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("alertdialog", { name: "Leave without saving?" })
      ).toBeNull();
    });
    await expect.poll(() => document.activeElement).toBe(goOther);
  });
});
