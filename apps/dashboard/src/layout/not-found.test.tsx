import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderInAppRouter } from "../organizations/test-organizations.tsx";
import { NotFound } from "./not-found.tsx";

describe(NotFound, () => {
  it("renders the not-found heading, description, and root recovery link", async () => {
    renderInAppRouter(<NotFound />);

    await expect(
      screen.findByRole("heading", {
        level: 1,
        name: "There’s no page here",
      })
    ).resolves.toBeDefined();
    expect(
      screen.getByText("The link may be out of date, or the address mistyped.")
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Go to Mailquilt" }).getAttribute("href")
    ).toBe("/");
  });
});
