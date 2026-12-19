import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  SearchablePicker,
  SearchablePickerList,
} from "./searchable-picker.tsx";
import type { SearchablePickerOption } from "./searchable-picker.tsx";

const FIVE_HUNDRED_OPTIONS: readonly SearchablePickerOption[] = Array.from(
  { length: 500 },
  (_, index) => ({
    detail: String(index),
    id: `tag_${String(index).padStart(4, "0")}`,
    label: `Segment tag ${String(index + 1).padStart(3, "0")}`,
  })
);

const textOfDescendant = (id: string | null) =>
  id === null
    ? undefined
    : document.querySelector(`#${CSS.escape(id)}`)?.textContent;

describe("SearchablePickerList and SearchablePicker", () => {
  it("virtualizes 500 options into a windowed DOM subset and filters cleanly", () => {
    render(
      <SearchablePickerList
        itemPlural="tags"
        itemSingular="tag"
        label="Tags"
        maxHeight={240}
        mode="single"
        onSelect={vi.fn<(id: string) => void>()}
        options={FIVE_HUNDRED_OPTIONS}
        searchPlaceholder="Search tags"
      />
    );

    const mountedOptions = screen.getAllByRole("option");

    expect(mountedOptions.length).toBeGreaterThan(0);
    expect(mountedOptions.length).toBeLessThan(35);

    const input = screen.getByRole("combobox", { name: "Search tags" });

    fireEvent.change(input, { target: { value: "499" } });

    const filtered = screen.getAllByRole("option");

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.textContent).toContain("Segment tag 499");
    expect(screen.getByText("1 tag match")).toBeTruthy();
  });

  it("moves active descendant with ArrowDown, Home, End, and selects on Enter", () => {
    const onSelect = vi.fn<(id: string) => void>();

    render(
      <SearchablePickerList
        label="Tags"
        mode="single"
        onSelect={onSelect}
        options={FIVE_HUNDRED_OPTIONS.slice(0, 5)}
      />
    );

    const input = screen.getByRole("combobox", { name: "Search tags" });
    const firstId = input.getAttribute("aria-activedescendant");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      textOfDescendant(input.getAttribute("aria-activedescendant"))
    ).toContain("Segment tag 002");

    fireEvent.keyDown(input, { key: "End" });
    expect(
      textOfDescendant(input.getAttribute("aria-activedescendant"))
    ).toContain("Segment tag 005");

    fireEvent.keyDown(input, { key: "Home" });
    expect(input.getAttribute("aria-activedescendant")).toBe(firstId);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("tag_0001");
  });

  it("clears the search query on first Escape and calls onEscape when already empty", () => {
    const onEscape = vi.fn<() => void>();

    render(
      <SearchablePickerList
        label="Tags"
        mode="single"
        onEscape={onEscape}
        onSelect={vi.fn<(id: string) => void>()}
        options={FIVE_HUNDRED_OPTIONS.slice(0, 5)}
      />
    );

    const input = screen.getByRole<HTMLInputElement>("combobox", {
      name: "Search tags",
    });

    fireEvent.change(input, { target: { value: "003" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(input.value).toBe("");
    expect(onEscape).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it("opens as a floating popover, selects an option, and closes in single mode", async () => {
    const onSelect = vi.fn<(id: string) => void>();

    render(
      <SearchablePicker
        clearOption={{ label: "All tags" }}
        label="Tag"
        mode="single"
        onClear={() => {}}
        onSelect={onSelect}
        options={FIVE_HUNDRED_OPTIONS.slice(0, 3)}
        triggerPrefix="Tag"
        triggerValue="All tags"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Tag" }));

    const option = await screen.findByRole("option", {
      name: /Segment tag 002/u,
    });

    fireEvent.click(option);
    expect(onSelect).toHaveBeenCalledWith("tag_0001");

    await waitFor(() => {
      expect(screen.queryByRole("listbox", { name: "Tag" })).toBeNull();
    });
  });

  it("supports inline create actions when no existing option matches", () => {
    const onCreate = vi.fn<() => void>();

    render(
      <SearchablePickerList
        createAction={(query) =>
          query === ""
            ? undefined
            : {
                hint: "Enter",
                label: `+ Create “${query}”`,
                onSelect: onCreate,
              }
        }
        label="Add tag"
        mode="single"
        onSelect={() => {}}
        options={FIVE_HUNDRED_OPTIONS.slice(0, 3)}
      />
    );

    const input = screen.getByRole("combobox", { name: "Search add tag" });

    fireEvent.change(input, { target: { value: "Roast club" } });

    expect(
      screen.getByRole("option", { name: /\+ Create “Roast club”/u })
    ).toBeTruthy();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCreate).toHaveBeenCalledOnce();
  });
});
