import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { getRouter } from "../router.tsx";
import { CrashPlaceContext } from "./crash-place.ts";
import type { CrashPlace } from "./crash-place.ts";
import { Crash } from "./crash.tsx";

const MESSAGE = "Cannot read properties of undefined (reading 'lists')";

const Throws = () => {
  throw new Error(MESSAGE);
};

const renderCrashIn = (place: CrashPlace) => {
  const root = createRootRoute({
    component: () => (
      <CrashPlaceContext value={place}>
        <Outlet />
      </CrashPlaceContext>
    ),
  });

  const router = createRouter({
    defaultErrorComponent: Crash,
    history: createMemoryHistory({ initialEntries: ["/"] }),
    routeTree: root.addChildren([
      createRoute({ component: Throws, getParentRoute: () => root, path: "/" }),
    ]),
  });

  render(<RouterProvider router={router} />);
};

describe("crash", () => {
  it("keeps a page's crash inside the page block, with Reload and the error's message", async () => {
    renderCrashIn("page");

    const headings = await screen.findAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe("This page hit an error");
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Error details" }));

    await expect(screen.findByText(MESSAGE)).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Go to Mailquilt" }).getAttribute("href")
    ).toBe("/");
  });

  it("keeps interactive crash controls outside role=alert", async () => {
    renderCrashIn("page");

    const reloadButton = await screen.findByRole("button", { name: "Reload" });

    const detailsTrigger = screen.getByRole("button", {
      name: "Error details",
    });

    expect(screen.getByRole("alert").textContent).toContain(
      "This page hit an error"
    );
    expect(reloadButton.closest('[role="alert"]')).toBeNull();
    expect(detailsTrigger.closest('[role="alert"]')).toBeNull();

    fireEvent.click(detailsTrigger);

    const copyButton = await screen.findByRole("button", {
      name: "Copy error",
    });

    expect(copyButton.closest('[role="alert"]')).toBeNull();
  });

  it("copies the error and says so", async () => {
    renderCrashIn("page");

    fireEvent.click(
      await screen.findByRole("button", { name: "Error details" })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Copy error" }));

    await expect(
      screen.findByRole("button", { name: "Copied" })
    ).resolves.toBeDefined();
    await expect(navigator.clipboard.readText()).resolves.toBe(MESSAGE);
  });

  it("draws the whole page, with a way home, when no layout is left to draw in", async () => {
    renderCrashIn("bare");

    await expect(
      screen.findByRole("heading", { name: "Something went wrong" })
    ).resolves.toBeDefined();
    expect(screen.getByRole("link", { name: "Go to Mailquilt" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Mailquilt home" })).toBeTruthy();
  });

  it("is the app router's error component", () => {
    expect(getRouter().options.defaultErrorComponent).toBe(Crash);
  });
});
