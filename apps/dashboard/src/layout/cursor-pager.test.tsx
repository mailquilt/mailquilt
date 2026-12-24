import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CursorPager } from "./cursor-pager.tsx";
import type { PageCursor } from "./cursor-pager.tsx";

describe(CursorPager, () => {
  afterEach(cleanup);

  it("renders exact range and total when total is not capped", () => {
    const onPage = vi.fn<(cursor: PageCursor<string>) => void>();

    render(
      <CursorPager
        label="Pages of contacts"
        loading={false}
        next="cnt_050"
        onPage={onPage}
        previous={null}
        shown={50}
        start={0}
        total={2118}
        totalCapped={false}
      />
    );

    expect(screen.getByText("1–50 of 2,118")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPage).toHaveBeenCalledWith({ after: "cnt_050" });
  });

  it("renders 10,000+ when totalCapped is true within the first 10,000 rows", () => {
    render(
      <CursorPager
        label="Pages of contacts"
        loading={false}
        next="cnt_050"
        onPage={vi.fn<(cursor: PageCursor<string>) => void>()}
        previous={null}
        shown={50}
        start={0}
        total={10_000}
        totalCapped
      />
    );

    expect(screen.getByText("1–50 of 10,000+")).toBeDefined();
  });

  it("renders Showing N of 10,000+ and keeps cursors active past row 10,000", () => {
    const onPage = vi.fn<(cursor: PageCursor<string>) => void>();

    render(
      <CursorPager
        label="Pages of contacts"
        loading={false}
        next="cnt_10050"
        onPage={onPage}
        previous="cnt_10001"
        shown={50}
        start={10_000}
        total={10_000}
        totalCapped
      />
    );

    expect(screen.getByText("Showing 50 of 10,000+")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPage).toHaveBeenCalledWith({ after: "cnt_10050" });

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(onPage).toHaveBeenCalledWith({ before: "cnt_10001" });
  });
});
