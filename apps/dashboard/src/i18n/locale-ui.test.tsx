import type { RecipientLocale } from "@repo/domain";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LocaleSwitcher } from "./locale-ui.tsx";
import type { LocaleTabEntry } from "./locale-ui.tsx";

const THREE_ENTRIES: readonly LocaleTabEntry[] = [
  { isDefault: true, locale: "en", ready: true },
  { isDefault: false, locale: "de", ready: true },
  { isDefault: false, locale: "ar", ready: false },
];

const ControlledSwitcher = ({
  initialEntries = THREE_ENTRIES,
  initialLocale = "en",
  onOpenSheet,
  onSelect,
}: {
  readonly initialEntries?: readonly LocaleTabEntry[];
  readonly initialLocale?: RecipientLocale;
  readonly onOpenSheet?: () => void;
  readonly onSelect?: (locale: RecipientLocale) => void;
}) => {
  const [entries, setEntries] =
    useState<readonly LocaleTabEntry[]>(initialEntries);

  const [activeLocale, setActiveLocale] =
    useState<RecipientLocale>(initialLocale);

  const defaultLocale =
    entries.find((entry) => entry.isDefault)?.locale ?? "en";

  return (
    <LocaleSwitcher
      activeLocale={activeLocale}
      defaultLocale={defaultLocale}
      entries={entries}
      onAddLocale={vi.fn<(locale: RecipientLocale) => void>()}
      onOpenSheet={onOpenSheet}
      onRemoveLocale={(locale) => {
        setEntries((current) =>
          current.filter((entry) => entry.locale !== locale)
        );
      }}
      onSelectLocale={(locale) => {
        setActiveLocale(locale);
        onSelect?.(locale);
      }}
      onSetDefaultLocale={(locale) => {
        setEntries((current) =>
          current.map((entry) => ({
            ...entry,
            isDefault: entry.locale === locale,
          }))
        );
      }}
    />
  );
};

describe(LocaleSwitcher, () => {
  afterEach(() => {
    cleanup();
  });

  it("opens the desktop popover with <bdi dir='rtl'> isolation, switches locales, and moves focus on row removal", async () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    window.happyDOM?.setViewport({ height: 900, width: 1440 });

    try {
      const selected: RecipientLocale[] = [];

      render(
        <ControlledSwitcher
          onSelect={(locale) => {
            selected.push(locale);
          }}
        />
      );

      fireEvent.click(screen.getByRole("button", { name: /^Language:/iu }));

      const list = await screen.findByRole("list", {
        name: "Language variants",
      });

      const arBtn = within(list).getByRole("button", { name: /العربية/iu });
      const bdi = arBtn.querySelector("bdi");

      fireEvent.click(
        within(list).getByRole("button", { name: "Remove German" })
      );

      const focusAfterRemove =
        document.activeElement?.getAttribute("aria-label");

      fireEvent.click(arBtn);

      expect({
        bdiDir: bdi?.getAttribute("dir"),
        bdiLang: bdi?.getAttribute("lang"),
        focusAfterRemove,
        selected,
      }).toStrictEqual({
        bdiDir: "rtl",
        bdiLang: "ar",
        focusAfterRemove: "Remove Arabic",
        selected: ["ar"],
      });
    } finally {
      window.happyDOM?.setViewport({
        height: originalHeight,
        width: originalWidth,
      });
    }
  });

  it("delegates to onOpenSheet on narrow phone viewports", () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    try {
      const onOpenSheet = vi.fn<() => void>();

      render(<ControlledSwitcher onOpenSheet={onOpenSheet} />);

      fireEvent.click(screen.getByRole("button", { name: /^Language:/iu }));

      expect(onOpenSheet).toHaveBeenCalledOnce();
    } finally {
      window.happyDOM?.setViewport({
        height: originalHeight,
        width: originalWidth,
      });
    }
  });
});
