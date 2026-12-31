import { Button } from "@cloudflare/kumo";
import {
  isRtlLocale,
  MAX_LOCALE_VARIANTS,
  RECIPIENT_LOCALE_CATALOG,
  RECIPIENT_LOCALE_INFO,
  RecipientLocaleSchema,
} from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { Predicate, Schema } from "effect";
import { useRef } from "react";

import { LabeledSelect } from "../audience/labeled-select.tsx";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { GlobeHemisphereWestIcon, PlusIcon } from "../icons/icons.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";

const decodeRecipientLocale = Schema.decodeUnknownOption(RecipientLocaleSchema);

/** Safely narrows an arbitrary string to a catalog `RecipientLocale`. */
export const parseRecipientLocaleOption = (value: string) => {
  const parsed = decodeRecipientLocale(value);

  return parsed._tag === "Some" ? parsed.value : undefined;
};

/**
 * Plain-text locale label with Unicode bidi isolation around RTL native names
 * so parentheses and codes never visually reorder inside `<option>` or string labels.
 */
export const formatLocalePlainLabel = (locale: RecipientLocale) => {
  const info = RECIPIENT_LOCALE_INFO[locale];

  const isolatedNative =
    info.dir === "rtl" ? `\u2068${info.nativeName}\u2069` : info.nativeName;

  if (info.nativeName === info.englishName) {
    return `${info.englishName} (${info.code})`;
  }

  return `${info.englishName} — ${isolatedNative} (${info.code})`;
};

/** Short native name isolated with `<bdi>` whenever the locale uses an RTL script. */
export const BdiLocaleName = ({
  locale,
}: {
  readonly locale: RecipientLocale;
}) => {
  const info = RECIPIENT_LOCALE_INFO[locale];

  if (info.dir === "rtl") {
    return (
      <bdi dir="rtl" lang={locale}>
        {info.nativeName}
      </bdi>
    );
  }

  return <span lang={locale}>{info.nativeName}</span>;
};

/** Renders `<English> — <bdi>Native</bdi> (code)` safely for LTR and RTL locales. */
export const BdiLocaleFullLabel = ({
  locale,
}: {
  readonly locale: RecipientLocale;
}) => {
  const info = RECIPIENT_LOCALE_INFO[locale];

  if (info.nativeName === info.englishName) {
    return (
      <span>
        {info.englishName} ({info.code})
      </span>
    );
  }

  return (
    <span>
      {info.englishName} — <BdiLocaleName locale={locale} /> ({info.code})
    </span>
  );
};

/** Renders uppercase locale code chip plus an `RTL` chip for right-to-left locales. */
export const LocaleCodeChips = ({
  isDefault = false,
  locale,
}: {
  readonly isDefault?: boolean;
  readonly locale: RecipientLocale;
}) => (
  <span className="inline-flex shrink-0 items-center gap-1">
    <SquareChip>{locale.toUpperCase()}</SquareChip>
    {isRtlLocale(locale) ? <SquareChip tone="strong">RTL</SquareChip> : null}
    {isDefault ? <SquareChip>Default</SquareChip> : null}
  </span>
);

/** Builds `SearchablePicker` options across the 50-locale catalog, optionally excluding locales. */
export const buildLocalePickerOptions = (
  exclude?: ReadonlySet<RecipientLocale>
) =>
  RECIPIENT_LOCALE_CATALOG.filter(
    (entry) => exclude === undefined || !exclude.has(entry.code)
  ).map((entry) => ({
    detail: entry.dir === "rtl" ? `${entry.code} · RTL` : entry.code,
    id: entry.code,
    label: formatLocalePlainLabel(entry.code),
    searchText: `${entry.englishName} ${entry.nativeName} ${entry.code}${entry.dir === "rtl" ? " rtl right-to-left" : ""}`,
  }));

/** Full 50-locale picker option list for Contact Detail and Segment Builder. */
export const ALL_RECIPIENT_LOCALE_OPTIONS: readonly SearchablePickerOption[] =
  buildLocalePickerOptions();

export interface LocaleTabEntry {
  readonly hasError?: boolean;
  readonly isDefault: boolean;
  readonly locale: RecipientLocale;
  readonly ready: boolean;
}

/**
 * Shared multilingual switcher bar rendered beneath `StudioTopBar` in Campaign
 * Studio and Template Editor. Desktop renders locale tabs + `+ Add locale` +
 * compact quilt readiness indicator; phone (`<sm`) collapses to `LabeledSelect`.
 */
export const LocaleMultilingualBar = ({
  activeLocale,
  addDisabled = false,
  addDisabledReason,
  defaultLocale,
  entries,
  onAddLocale,
  onSelectLocale,
  readOnly = false,
}: {
  readonly activeLocale: RecipientLocale;
  readonly addDisabled?: boolean;
  readonly addDisabledReason?: string;
  readonly defaultLocale: RecipientLocale;
  readonly entries: readonly LocaleTabEntry[];
  readonly onAddLocale: (locale: RecipientLocale) => void;
  readonly onSelectLocale: (locale: RecipientLocale) => void;
  readonly readOnly?: boolean;
}) => {
  const tabRefs = useRef<Map<RecipientLocale, HTMLButtonElement>>(new Map());
  const existing = new Set(entries.map((entry) => entry.locale));
  const nonDefaultCount = entries.filter((entry) => !entry.isDefault).length;
  const atLimit = nonDefaultCount >= MAX_LOCALE_VARIANTS;
  const canAdd = !readOnly && !addDisabled && !atLimit;
  const addOptions = buildLocalePickerOptions(existing);
  const readyCount = entries.filter((entry) => entry.ready).length;

  const hasActiveEntry = entries.some((entry) => entry.locale === activeLocale);

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    if (entries.length === 0) {
      return;
    }

    let nextIndex: number | null = null;

    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % entries.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + entries.length) % entries.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = entries.length - 1;
    }

    if (nextIndex === null) {
      return;
    }

    event.preventDefault();
    const nextEntry = entries[nextIndex];

    if (nextEntry !== undefined) {
      onSelectLocale(nextEntry.locale);
      tabRefs.current.get(nextEntry.locale)?.focus();
    }
  };

  const selectOptions = entries.map((entry) => {
    const info = RECIPIENT_LOCALE_INFO[entry.locale];

    const native =
      info.dir === "rtl" ? `\u2068${info.nativeName}\u2069` : info.nativeName;

    let suffix = "";

    if (entry.isDefault) {
      suffix = " · Default";
    } else if (info.dir === "rtl") {
      suffix = " · RTL";
    }

    return {
      label: `${entry.locale} — ${native}${suffix}`,
      value: entry.locale,
    };
  });

  const selectItems = Object.fromEntries(
    selectOptions.map((item) => [item.value, item.label])
  );

  const handleSelectValue = (value: string) => {
    const parsed = parseRecipientLocaleOption(value);

    if (parsed !== undefined) {
      onSelectLocale(parsed);
    }
  };

  const handleAddSelect = (id: string) => {
    const parsed = parseRecipientLocaleOption(id);

    if (parsed !== undefined && !existing.has(parsed)) {
      onAddLocale(parsed);
    }
  };

  const defaultInfo = RECIPIENT_LOCALE_INFO[defaultLocale];

  return (
    <section
      aria-label="Email languages"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2 sm:px-5"
    >
      <div className="hidden min-w-0 flex-1 flex-wrap items-center gap-1.5 sm:flex">
        <span
          aria-hidden="true"
          className="inline-flex size-7 shrink-0 items-center justify-center text-kumo-subtle"
        >
          <GlobeHemisphereWestIcon className="size-4" />
        </span>

        <div
          aria-label="Language variants"
          aria-orientation="horizontal"
          className="flex min-w-0 flex-wrap items-center gap-1"
          role="tablist"
        >
          {entries.map((entry, index) => {
            const isActive = entry.locale === activeLocale;
            const isFocusable = hasActiveEntry ? isActive : index === 0;
            const info = RECIPIENT_LOCALE_INFO[entry.locale];

            let statusTone: "danger" | "ok" | "warn" = "warn";

            if (entry.hasError) {
              statusTone = "danger";
            } else if (entry.ready) {
              statusTone = "ok";
            }

            return (
              <button
                aria-selected={isActive}
                className={`mq-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-kumo-focus ${
                  isActive
                    ? "border-kumo-line bg-kumo-base text-kumo-strong shadow-xs"
                    : "border-transparent bg-transparent text-kumo-subtle hover:border-kumo-hairline hover:bg-kumo-base/70 hover:text-kumo-strong"
                }`}
                key={entry.locale}
                onClick={() => onSelectLocale(entry.locale)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                ref={(node) => {
                  if (node === null) {
                    tabRefs.current.delete(entry.locale);
                  } else {
                    tabRefs.current.set(entry.locale, node);
                  }
                }}
                role="tab"
                tabIndex={isFocusable ? 0 : -1}
                type="button"
              >
                <QuiltStatusBlock className="size-2!" tone={statusTone} />
                <span className="font-mono text-xs uppercase">
                  {entry.locale}
                </span>
                <BdiLocaleName locale={entry.locale} />
                {entry.isDefault ? <SquareChip>Default</SquareChip> : null}
                {!entry.isDefault && info.dir === "rtl" ? (
                  <SquareChip tone="strong">RTL</SquareChip>
                ) : null}
              </button>
            );
          })}
        </div>

        {!readOnly && addOptions.length > 0 ? (
          <SearchablePicker
            align="start"
            disabled={!canAdd}
            emptyMessage="No matching language"
            label="Add language"
            mode="single"
            onSelect={handleAddSelect}
            options={addOptions}
            searchPlaceholder="Search 50 languages…"
            trigger={
              <Button
                aria-label="Add locale"
                className="h-8"
                disabled={!canAdd}
                size="sm"
                title={
                  addDisabledReason ??
                  (atLimit
                    ? `Maximum ${MAX_LOCALE_VARIANTS} extra languages reached`
                    : undefined)
                }
                type="button"
                variant="ghost"
              >
                <PlusIcon aria-hidden="true" className="size-3.5" />
                <span>Add locale</span>
              </Button>
            }
          />
        ) : null}
      </div>

      <div className="flex w-full items-end gap-2 sm:hidden">
        <div className="min-w-0 flex-1">
          <LabeledSelect
            className="w-full"
            items={selectItems}
            label="Editing language"
            onValueChange={(value) => {
              if (Predicate.isString(value)) {
                handleSelectValue(value);
              }
            }}
            touchTall
            value={activeLocale}
          >
            {selectOptions.map((option) => (
              <LabeledSelect.Option key={option.value} value={option.value}>
                {option.label}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
        {!readOnly && addOptions.length > 0 ? (
          <SearchablePicker
            align="end"
            disabled={!canAdd}
            emptyMessage="No matching language"
            label="Add language"
            mode="single"
            onSelect={handleAddSelect}
            options={addOptions}
            searchPlaceholder="Search 50 languages…"
            trigger={
              <Button
                aria-label="Add locale"
                className="h-11 shrink-0"
                disabled={!canAdd}
                title={addDisabledReason}
                type="button"
                variant="secondary"
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                <span>Add</span>
              </Button>
            }
          />
        ) : null}
      </div>

      <div
        className="hidden shrink-0 items-center gap-2 text-xs text-kumo-subtle md:flex"
        title={`Fallback language: ${defaultInfo.englishName} (${defaultLocale})`}
      >
        <span className="inline-flex items-center gap-1" aria-hidden="true">
          {entries.map((entry) => {
            let tone: "danger" | "ok" | "slot-warn" = "slot-warn";

            if (entry.hasError) {
              tone = "danger";
            } else if (entry.ready) {
              tone = "ok";
            }

            return (
              <QuiltStatusBlock
                className="size-2.5!"
                key={entry.locale}
                tone={tone}
              />
            );
          })}
        </span>
        <span className="tabular-nums">
          {readyCount}/{entries.length} ready
        </span>
      </div>
    </section>
  );
};
