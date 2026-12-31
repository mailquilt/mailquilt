import { Button, Popover } from "@cloudflare/kumo";
import {
  isRtlLocale,
  MAX_LOCALE_VARIANTS,
  RECIPIENT_LOCALE_CATALOG,
  RECIPIENT_LOCALE_INFO,
  RecipientLocaleSchema,
} from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { Schema } from "effect";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import {
  CaretDownIcon,
  CheckIcon,
  GlobeHemisphereWestIcon,
  PlusIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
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

const subscribeToLocaleDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const localeStatusTone = (entry: LocaleTabEntry) => {
  if (entry.hasError) {
    return "danger" as const;
  }

  if (entry.ready) {
    return "ok" as const;
  }

  return "warn" as const;
};

const switcherSummaryTone = (entries: readonly LocaleTabEntry[]) => {
  if (entries.some((entry) => entry.hasError)) {
    return "danger" as const;
  }

  if (entries.some((entry) => !entry.ready)) {
    return "warn" as const;
  }

  return "ok" as const;
};

/**
 * Compact unified language switcher rendered inside the Subject envelope bar
 * in Template Editor and Campaign Studio. Desktop (`>=40rem`) opens an anchored
 * popover (`z-62`) scaling cleanly up to `MAX_LOCALE_VARIANTS = 20`; phone
 * (`<40rem`) delegates to the shared bottom sheet via `onOpenSheet`.
 */
export const LocaleSwitcher = ({
  activeLocale,
  addDisabled = false,
  addDisabledReason,
  align = "end",
  className = "",
  defaultLocale,
  entries,
  onAddLocale,
  onOpenSheet,
  onRemoveLocale,
  onSelectLocale,
  onSetDefaultLocale,
  readOnly = false,
  triggerRef,
}: {
  readonly activeLocale: RecipientLocale;
  readonly addDisabled?: boolean;
  readonly addDisabledReason?: string;
  readonly align?: "start" | "center" | "end";
  readonly className?: string;
  readonly defaultLocale: RecipientLocale;
  readonly entries: readonly LocaleTabEntry[];
  readonly onAddLocale: (locale: RecipientLocale) => void;
  readonly onOpenSheet?: () => void;
  readonly onRemoveLocale?: (locale: RecipientLocale) => void;
  readonly onSelectLocale: (locale: RecipientLocale) => void;
  readonly onSetDefaultLocale?: (locale: RecipientLocale) => void;
  readonly readOnly?: boolean;
  readonly triggerRef?: React.RefObject<HTMLButtonElement | null>;
}) => {
  const isDesktop = useSyncExternalStore(
    subscribeToLocaleDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const addTriggerRef = useRef<HTMLButtonElement | null>(null);

  const setDefaultRefs = useRef(new Map<RecipientLocale, HTMLButtonElement>());
  const removeRefs = useRef(new Map<RecipientLocale, HTMLButtonElement>());

  const pendingFocusRef = useRef<{
    readonly action: "remove" | "set-default";
    readonly locale: RecipientLocale | null;
  } | null>(null);

  const existing = useMemo(
    () => new Set<RecipientLocale>(entries.map((entry) => entry.locale)),
    [entries]
  );

  const addOptions = useMemo(
    () => buildLocalePickerOptions(existing),
    [existing]
  );

  useEffect(() => {
    if (!open) {
      pendingFocusRef.current = null;

      return;
    }

    const pending = pendingFocusRef.current;

    if (pending === null) {
      return;
    }

    pendingFocusRef.current = null;

    const primaryMap =
      pending.action === "remove" ? removeRefs.current : setDefaultRefs.current;

    const secondaryMap =
      pending.action === "remove" ? setDefaultRefs.current : removeRefs.current;

    const targetPresent =
      pending.locale !== null &&
      entries.some(
        (entry) => !entry.isDefault && entry.locale === pending.locale
      );

    const rowTarget =
      targetPresent && pending.locale !== null
        ? (primaryMap.get(pending.locale) ??
          secondaryMap.get(pending.locale) ??
          null)
        : null;

    if (isReachableFocusTarget(rowTarget)) {
      rowTarget.focus();

      return;
    }

    if (isReachableFocusTarget(addTriggerRef.current)) {
      addTriggerRef.current.focus();

      return;
    }

    popupRef.current?.focus();
  }, [entries, open]);

  const activeInfo = RECIPIENT_LOCALE_INFO[activeLocale];
  const nonDefaultEntries = entries.filter((entry) => !entry.isDefault);
  const nonDefaultCount = nonDefaultEntries.length;
  const atLimit = nonDefaultCount >= MAX_LOCALE_VARIANTS;
  const canAdd = !readOnly && !addDisabled && !atLimit;
  const readyCount = entries.filter((entry) => entry.ready).length;
  const isMultilingual = entries.length > 1;
  const defaultInfo = RECIPIENT_LOCALE_INFO[defaultLocale];

  const ariaLabel = isMultilingual
    ? `Language: ${activeInfo.englishName} (${entries.length} languages, ${readyCount}/${entries.length} ready)`
    : `Language: ${activeInfo.englishName}`;

  const triggerLabel = (
    <>
      <GlobeHemisphereWestIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-kumo-subtle"
      />
      {isMultilingual ? (
        <QuiltStatusBlock
          className="size-2!"
          tone={switcherSummaryTone(entries)}
        />
      ) : null}
      <span className="font-mono text-xs font-semibold text-kumo-subtle uppercase">
        {activeLocale}
      </span>
      <span className="min-w-0 truncate text-sm font-medium text-kumo-strong">
        <BdiLocaleName locale={activeLocale} />
      </span>
      {isMultilingual ? (
        <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
          {`(${entries.length})`}
        </span>
      ) : null}
      <CaretDownIcon
        aria-hidden="true"
        className="size-3.5 shrink-0 text-kumo-subtle"
      />
    </>
  );

  const triggerClasses =
    `mq-press inline-flex h-9.5 max-w-full shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-kumo-line bg-kumo-base px-2.5 text-sm shadow-xs hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:h-11 max-sm:text-base pointer-coarse:h-11 ${className}`.trim();

  const handleAddSelect = (id: string) => {
    const parsed = parseRecipientLocaleOption(id);

    if (parsed !== undefined && !existing.has(parsed)) {
      onAddLocale(parsed);
    }
  };

  const handleChangeSoleDefault = (id: string) => {
    const parsed = parseRecipientLocaleOption(id);

    if (
      parsed !== undefined &&
      parsed !== defaultLocale &&
      onSetDefaultLocale !== undefined
    ) {
      onSetDefaultLocale(parsed);
    }
  };

  const handleSetDefault = (locale: RecipientLocale, variantIndex: number) => {
    if (onSetDefaultLocale === undefined) {
      return;
    }

    const nextLocale =
      nonDefaultEntries[variantIndex + 1]?.locale ??
      nonDefaultEntries[variantIndex - 1]?.locale ??
      defaultLocale;

    pendingFocusRef.current = {
      action: "set-default",
      locale: nextLocale,
    };
    onSetDefaultLocale(locale);
  };

  const handleRemove = (locale: RecipientLocale, variantIndex: number) => {
    if (onRemoveLocale === undefined) {
      return;
    }

    const nextLocale =
      nonDefaultEntries[variantIndex + 1]?.locale ??
      nonDefaultEntries[variantIndex - 1]?.locale ??
      null;

    pendingFocusRef.current = {
      action: "remove",
      locale: nextLocale,
    };
    onRemoveLocale(locale);
  };

  if (!isDesktop && onOpenSheet !== undefined) {
    return (
      <button
        aria-haspopup="dialog"
        aria-label={ariaLabel}
        className={triggerClasses}
        onClick={onOpenSheet}
        ref={triggerRef}
        type="button"
      >
        {triggerLabel}
      </button>
    );
  }

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Popover.Trigger
        className={triggerClasses}
        render={
          <button aria-label={ariaLabel} ref={triggerRef} type="button" />
        }
      >
        {triggerLabel}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align={align} side="bottom" sideOffset={6}>
          <Popover.Popup className="z-62 w-[min(23rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-kumo-line bg-kumo-base p-0 shadow-sheet outline-none">
            <div className="outline-none" ref={popupRef} tabIndex={-1}>
              <div className="flex items-center justify-between gap-2 border-b border-kumo-hairline px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-sm font-semibold text-kumo-strong">
                    Languages
                  </span>
                  <span className="text-xs text-kumo-subtle tabular-nums">
                    {`${readyCount}/${entries.length} ready`}
                  </span>
                </div>
                <span
                  className="truncate text-xs text-kumo-subtle"
                  title={`Fallback language: ${defaultInfo.englishName} (${defaultLocale})`}
                >
                  {`Default: ${defaultLocale.toUpperCase()}`}
                </span>
              </div>

              <ul
                aria-label="Language variants"
                className="max-h-[min(19rem,52dvh)] divide-y divide-kumo-hairline overflow-y-auto overscroll-contain"
              >
                {entries.map((entry) => {
                  const info = RECIPIENT_LOCALE_INFO[entry.locale];
                  const isActive = entry.locale === activeLocale;
                  const tone = localeStatusTone(entry);

                  const variantIndex = nonDefaultEntries.findIndex(
                    (item) => item.locale === entry.locale
                  );

                  return (
                    <li
                      className={`flex items-center gap-1.5 px-2 py-1.5 ${
                        isActive ? "bg-kumo-elevated" : ""
                      }`}
                      key={entry.locale}
                    >
                      <button
                        aria-current={isActive ? "true" : undefined}
                        className="flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus"
                        onClick={() => {
                          onSelectLocale(entry.locale);
                          setOpen(false);
                        }}
                        type="button"
                      >
                        <QuiltStatusBlock className="size-2!" tone={tone} />
                        <span className="shrink-0 font-mono text-xs text-kumo-subtle uppercase">
                          {entry.locale}
                        </span>
                        <span className="min-w-0 truncate text-sm font-medium text-kumo-strong">
                          <BdiLocaleName locale={entry.locale} />
                        </span>
                        {entry.isDefault ? (
                          <SquareChip>Default</SquareChip>
                        ) : null}
                        {!entry.isDefault && info.dir === "rtl" ? (
                          <SquareChip tone="strong">RTL</SquareChip>
                        ) : null}
                        {isActive ? (
                          <CheckIcon
                            aria-hidden="true"
                            className="ml-auto size-3.5 shrink-0 text-kumo-strong"
                          />
                        ) : null}
                      </button>

                      {!readOnly &&
                      entry.isDefault &&
                      !isMultilingual &&
                      onSetDefaultLocale !== undefined &&
                      addOptions.length > 0 ? (
                        <SearchablePicker
                          align="end"
                          disabled={addDisabled}
                          emptyMessage="No matching language"
                          label="Change default language"
                          mode="single"
                          onSelect={handleChangeSoleDefault}
                          options={addOptions}
                          searchPlaceholder="Search 50 languages…"
                          trigger={
                            <Button
                              className="h-8 shrink-0 px-2 text-xs"
                              disabled={addDisabled}
                              size="xs"
                              type="button"
                              variant="ghost"
                            >
                              Change
                            </Button>
                          }
                        />
                      ) : null}

                      {!readOnly && !entry.isDefault ? (
                        <div className="flex shrink-0 items-center gap-1 border-l border-kumo-hairline pl-1.5">
                          {onSetDefaultLocale === undefined ? null : (
                            <Button
                              aria-label={`Set ${info.englishName} as default`}
                              className="h-8 shrink-0 px-2 text-xs"
                              onClick={() =>
                                handleSetDefault(entry.locale, variantIndex)
                              }
                              ref={(node) => {
                                if (node === null) {
                                  setDefaultRefs.current.delete(entry.locale);
                                } else {
                                  setDefaultRefs.current.set(
                                    entry.locale,
                                    node
                                  );
                                }
                              }}
                              size="xs"
                              type="button"
                              variant="ghost"
                            >
                              Set default
                            </Button>
                          )}
                          {onRemoveLocale === undefined ? null : (
                            <button
                              aria-label={`Remove ${info.englishName}`}
                              className="mq-press inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-kumo-subtle hover:bg-kumo-danger-tint hover:text-kumo-danger focus-visible:outline-2 focus-visible:outline-kumo-focus"
                              onClick={() =>
                                handleRemove(entry.locale, variantIndex)
                              }
                              ref={(node) => {
                                if (node === null) {
                                  removeRefs.current.delete(entry.locale);
                                } else {
                                  removeRefs.current.set(entry.locale, node);
                                }
                              }}
                              type="button"
                            >
                              <TrashIcon
                                aria-hidden="true"
                                className="size-3.5"
                              />
                            </button>
                          )}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              {!readOnly && addOptions.length > 0 ? (
                <div className="flex flex-col gap-1.5 border-t border-kumo-hairline bg-kumo-elevated/60 px-3 py-2.5">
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
                        aria-label="Add language"
                        className="h-8 w-full justify-center"
                        disabled={!canAdd}
                        ref={addTriggerRef}
                        size="sm"
                        title={
                          addDisabledReason ??
                          (atLimit
                            ? `Maximum ${MAX_LOCALE_VARIANTS} extra languages reached`
                            : undefined)
                        }
                        type="button"
                        variant="secondary"
                      >
                        <PlusIcon aria-hidden="true" className="size-3.5" />
                        <span>Add language</span>
                      </Button>
                    }
                  />
                  {addDisabled && addDisabledReason !== undefined ? (
                    <p className="text-xs text-kumo-subtle">
                      {addDisabledReason}
                    </p>
                  ) : null}
                  {!addDisabled && atLimit ? (
                    <p className="text-xs text-kumo-subtle">
                      {`Maximum ${MAX_LOCALE_VARIANTS} extra languages reached.`}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover>
  );
};
