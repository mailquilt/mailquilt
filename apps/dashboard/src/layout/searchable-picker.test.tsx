/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: verifies VirtualList presentation wrappers inside ARIA table and rowgroup roles. */
import { useForm } from "@tanstack/react-form";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { submitForm } from "../forms/submit-form.ts";
import {
  SearchablePicker,
  SearchablePickerList,
} from "./searchable-picker.tsx";
import type { SearchablePickerOption } from "./searchable-picker.tsx";
import { VirtualList } from "./virtual-list.tsx";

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

const InvalidPickerForm = () => {
  const form = useForm({
    defaultValues: { connectionId: "" },
    onSubmit: () => {},
  });

  return (
    <form
      aria-label="Draft form"
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      <form.Field
        name="connectionId"
        validators={{
          onSubmit: ({ value }) =>
            value === "" ? "Choose a connection." : undefined,
        }}
      >
        {(field) => (
          <>
            <label htmlFor="draft-conn" id="draft-conn-label">
              Provider connection
            </label>
            <SearchablePicker
              aria-labelledby="draft-conn-label"
              id="draft-conn"
              invalid={field.state.meta.errors.length > 0}
              label="Provider connection"
              mode="single"
              name={field.name}
              onSelect={(value) => field.handleChange(value)}
              options={FIVE_HUNDRED_OPTIONS.slice(0, 2)}
              triggerValue="Choose a connection"
            />
          </>
        )}
      </form.Field>
      <button type="submit">Save</button>
    </form>
  );
};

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

    fireEvent.click(screen.getByRole("button", { name: "Tag All tags" }));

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

  it("exposes both field label and value/placeholder in the trigger accessible name with and without aria-labelledby", () => {
    render(
      <>
        <label htmlFor="conn-picker" id="conn-label">
          Provider connection
        </label>
        <SearchablePicker
          aria-labelledby="conn-label"
          id="conn-picker"
          label="Provider connection"
          mode="single"
          onSelect={() => {}}
          options={FIVE_HUNDRED_OPTIONS.slice(0, 2)}
          triggerValue="Postmark"
          value="tag_0000"
        />
        <SearchablePicker
          label="Attribute"
          mode="single"
          onSelect={() => {}}
          options={FIVE_HUNDRED_OPTIONS.slice(0, 2)}
          triggerValue="Event"
        />
        <SearchablePicker
          label="List"
          mode="single"
          onSelect={() => {}}
          options={FIVE_HUNDRED_OPTIONS.slice(0, 2)}
          triggerPrefix="List"
          triggerValue="All contacts"
        />
        <label htmlFor="empty-conn-picker" id="empty-conn-label">
          Fallback connection
        </label>
        <SearchablePicker
          aria-labelledby="empty-conn-label"
          id="empty-conn-picker"
          label="Fallback connection"
          mode="single"
          onSelect={() => {}}
          options={FIVE_HUNDRED_OPTIONS.slice(0, 2)}
        />
        <SearchablePicker
          label="Tags"
          mode="single"
          onSelect={() => {}}
          options={FIVE_HUNDRED_OPTIONS.slice(0, 2)}
          triggerValue=" tags "
        />
      </>
    );

    expect(
      screen.getByRole("button", { name: "Provider connection Postmark" })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Attribute Event" })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "List All contacts" })
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Fallback connection" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "tags" })).toBeTruthy();
  });

  it("forwards aria-invalid and name so submitForm focuses an invalid SearchablePicker trigger", async () => {
    render(<InvalidPickerForm />);

    const trigger = screen.getByRole("button", {
      name: "Provider connection Choose a connection",
    });

    expect(trigger.getAttribute("aria-invalid")).toBeNull();
    expect(trigger.getAttribute("name")).toBe("connectionId");

    fireEvent.submit(screen.getByRole("form", { name: "Draft form" }));

    await waitFor(() => {
      expect(trigger.getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(trigger);
    });
  });

  it("omits aria-controls when the filtered listbox is unmounted and marks VirtualList wrappers as presentation", () => {
    const { container } = render(
      <>
        <SearchablePickerList
          label="Tags"
          mode="single"
          onSelect={() => {}}
          options={FIVE_HUNDRED_OPTIONS.slice(0, 3)}
        />
        <div role="table">
          <VirtualList
            aria-label="Rows"
            estimateSize={36}
            items={[{ id: "r1", label: "Row 1" }]}
            renderItem={(item) => (
              <div role="row">
                <span role="cell">{item.label}</span>
              </div>
            )}
            role="rowgroup"
          />
        </div>
      </>
    );

    const input = screen.getByRole("combobox", { name: "Search tags" });
    const listbox = screen.getByRole("listbox", { name: "Tags" });
    const rowgroup = container.querySelector('[role="rowgroup"]');

    expect({
      ariaControlsMounted: input.getAttribute("aria-controls"),
      ariaExpandedMounted: input.getAttribute("aria-expanded"),
      listboxInnerRole: listbox
        .querySelector(".mq-vlist-inner")
        ?.getAttribute("role"),
      listboxRowRole: listbox
        .querySelector(".mq-vlist-row")
        ?.getAttribute("role"),
      rowgroupInnerRole: rowgroup
        ?.querySelector(".mq-vlist-inner")
        ?.getAttribute("role"),
      rowgroupRowRole: rowgroup
        ?.querySelector(".mq-vlist-row")
        ?.getAttribute("role"),
    }).toStrictEqual({
      ariaControlsMounted: listbox.id,
      ariaExpandedMounted: "true",
      listboxInnerRole: "presentation",
      listboxRowRole: "presentation",
      rowgroupInnerRole: "presentation",
      rowgroupRowRole: "presentation",
    });

    fireEvent.change(input, { target: { value: "does-not-match" } });

    expect({
      ariaControlsUnmounted: input.getAttribute("aria-controls"),
      ariaExpandedUnmounted: input.getAttribute("aria-expanded"),
      listboxAfterFilter: screen.queryByRole("listbox", { name: "Tags" }),
    }).toStrictEqual({
      ariaControlsUnmounted: null,
      ariaExpandedUnmounted: "false",
      listboxAfterFilter: null,
    });
  });

  it("exposes table → rowgroup → presentation → row semantics when VirtualList renders a sticky header", () => {
    render(
      <VirtualList
        aria-label="Segments"
        aria-rowcount={2}
        estimateSize={48}
        header={
          <div className="sticky top-0 z-20" role="rowgroup">
            <div className="contents" role="row">
              <div role="columnheader">Segment</div>
            </div>
          </div>
        }
        items={[{ id: "s1", label: "Active readers" }]}
        renderItem={(item) => (
          <div role="row">
            <span role="cell">{item.label}</span>
          </div>
        )}
        role="table"
      />
    );

    const table = screen.getByRole("table", { name: "Segments" });

    expect({
      bodyRowgroupRole: table
        .querySelector(".mq-vlist-inner")
        ?.getAttribute("role"),
      headerCount: table.querySelectorAll('[role="columnheader"]').length,
      rowCount: table.querySelectorAll('[role="row"]').length,
      rowWrapperRole: table
        .querySelector(".mq-vlist-row")
        ?.getAttribute("role"),
    }).toStrictEqual({
      bodyRowgroupRole: "rowgroup",
      headerCount: 1,
      rowCount: 2,
      rowWrapperRole: "presentation",
    });
  });

  it("focuses an external inputRef when autoFocusSearch is enabled and deduplicates repeated non-contiguous group headers", async () => {
    const externalInputRef = createRef<HTMLInputElement>();

    render(
      <SearchablePickerList
        autoFocusSearch
        inputRef={externalInputRef}
        label="Grouped options"
        mode="single"
        onSelect={() => {
          // WARNING: intentionally empty for focus and key rendering test.
        }}
        options={[
          { group: "Alpha", id: "a1", label: "First Alpha" },
          { group: "Beta", id: "b1", label: "Only Beta" },
          { group: "Alpha", id: "a2", label: "Second Alpha" },
        ]}
      />
    );

    await vi.waitFor(() => {
      expect(document.activeElement).toBe(externalInputRef.current);
    });

    expect(
      screen.getAllByRole("option").map((option) => option.textContent)
    ).toStrictEqual(["First Alpha", "Only Beta", "Second Alpha"]);
    expect(screen.getAllByText("Alpha")).toHaveLength(2);
  });
});
