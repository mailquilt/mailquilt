import type { RecipientLocale } from "@repo/domain";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LocaleMultilingualBar } from "./locale-ui.tsx";
import type { LocaleTabEntry } from "./locale-ui.tsx";

const THREE_ENTRIES: readonly LocaleTabEntry[] = [
  { isDefault: true, locale: "en", ready: true },
  { isDefault: false, locale: "de", ready: true },
  { isDefault: false, locale: "ar", ready: false },
];

const ControlledBar = ({
  initialLocale = "en",
  onSelect,
}: {
  readonly initialLocale?: RecipientLocale;
  readonly onSelect?: (locale: RecipientLocale) => void;
}) => {
  const [activeLocale, setActiveLocale] =
    useState<RecipientLocale>(initialLocale);

  return (
    <LocaleMultilingualBar
      activeLocale={activeLocale}
      defaultLocale="en"
      entries={THREE_ENTRIES}
      onAddLocale={vi.fn<(locale: RecipientLocale) => void>()}
      onSelectLocale={(locale) => {
        setActiveLocale(locale);
        onSelect?.(locale);
      }}
    />
  );
};

describe(LocaleMultilingualBar, () => {
  afterEach(() => {
    cleanup();
  });

  it("applies roving tabIndex and supports ArrowRight, ArrowLeft, Home, and End keyboard navigation across locale tabs", () => {
    const selected: RecipientLocale[] = [];

    render(
      <ControlledBar
        onSelect={(locale) => {
          selected.push(locale);
        }}
      />
    );

    const tabs = screen.getAllByRole("tab");
    const [enTab, deTab, arTab] = tabs;

    if (enTab === undefined || deTab === undefined || arTab === undefined) {
      throw new Error("Expected three locale tabs");
    }

    const initialTabIndexes = tabs.map((tab) => tab.getAttribute("tabindex"));

    enTab.focus();
    fireEvent.keyDown(enTab, { key: "ArrowRight" });
    const afterRight1 = document.activeElement;

    const afterRight1TabIndexes = tabs.map((tab) =>
      tab.getAttribute("tabindex")
    );

    fireEvent.keyDown(deTab, { key: "ArrowRight" });
    const afterRight2 = document.activeElement;

    fireEvent.keyDown(arTab, { key: "ArrowRight" });
    const afterRightWrap = document.activeElement;

    fireEvent.keyDown(enTab, { key: "ArrowLeft" });
    const afterLeftWrap = document.activeElement;

    fireEvent.keyDown(arTab, { key: "Home" });
    const afterHome = document.activeElement;

    fireEvent.keyDown(enTab, { key: "End" });
    const afterEnd = document.activeElement;

    expect({
      afterEnd,
      afterHome,
      afterLeftWrap,
      afterRight1,
      afterRight1TabIndexes,
      afterRight2,
      afterRightWrap,
      initialTabIndexes,
      selected,
      tabCount: tabs.length,
    }).toStrictEqual({
      afterEnd: arTab,
      afterHome: enTab,
      afterLeftWrap: arTab,
      afterRight1: deTab,
      afterRight1TabIndexes: ["-1", "0", "-1"],
      afterRight2: arTab,
      afterRightWrap: enTab,
      initialTabIndexes: ["0", "-1", "-1"],
      selected: ["de", "ar", "en", "ar", "en", "ar"],
      tabCount: 3,
    });
  });

  it("ignores arrow and home/end keydowns when Alt, Ctrl, or Meta modifiers are pressed", () => {
    const selected: RecipientLocale[] = [];

    render(
      <ControlledBar
        onSelect={(locale) => {
          selected.push(locale);
        }}
      />
    );

    const [enTab] = screen.getAllByRole("tab");

    if (enTab === undefined) {
      throw new Error("Expected at least one locale tab");
    }

    enTab.focus();

    const altNotCancelled = fireEvent.keyDown(enTab, {
      altKey: true,
      key: "ArrowRight",
    });

    const metaNotCancelled = fireEvent.keyDown(enTab, {
      key: "ArrowLeft",
      metaKey: true,
    });

    const ctrlNotCancelled = fireEvent.keyDown(enTab, {
      ctrlKey: true,
      key: "End",
    });

    expect({
      activeElement: document.activeElement,
      altNotCancelled,
      ctrlNotCancelled,
      metaNotCancelled,
      selected,
    }).toStrictEqual({
      activeElement: enTab,
      altNotCancelled: true,
      ctrlNotCancelled: true,
      metaNotCancelled: true,
      selected: [],
    });
  });
});
