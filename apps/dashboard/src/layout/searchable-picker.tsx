/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: a virtualized searchable combobox + listbox cannot use native select/option elements, so ARIA combobox, listbox, and option roles are required. */
import { Input, Popover } from "@cloudflare/kumo";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import {
  CaretUpDownIcon,
  CheckIcon,
  MagnifyingGlassIcon,
  XIcon,
} from "../icons/icons.tsx";
import { VirtualList } from "./virtual-list.tsx";
import type { VirtualListHandle } from "./virtual-list.tsx";

const DEFAULT_MAX_HEIGHT = 240;
const DEFAULT_ROW_HEIGHT = 36;
const CLEAR_OPTION_ID = "__mq_picker_clear__";
const CREATE_OPTION_ID = "__mq_picker_create__";

/** One selectable item shown inside `SearchablePicker` or `SearchablePickerList`. */
export interface SearchablePickerOption {
  readonly detail?: string;
  readonly disabled?: boolean;
  readonly group?: string;
  readonly id: string;
  readonly label: string;
  readonly searchText?: string;
}

/** Optional inline action rendered beneath matching options (for example `+ Create “…”`). */
interface SearchablePickerCreateAction {
  readonly disabled?: boolean;
  readonly hint?: string;
  readonly label: string;
  readonly onSelect: () => void;
}

type PickerRow =
  | {
      readonly id: string;
      readonly kind: "group";
      readonly label: string;
    }
  | {
      readonly detail?: string;
      readonly disabled?: boolean;
      readonly id: string;
      readonly kind: "clear";
      readonly label: string;
    }
  | {
      readonly detail?: string;
      readonly disabled?: boolean;
      readonly id: string;
      readonly kind: "option";
      readonly label: string;
    }
  | {
      readonly detail?: string;
      readonly disabled?: boolean;
      readonly id: string;
      readonly kind: "create";
      readonly label: string;
      readonly onSelect: () => void;
    };

const isSelectableRow = (row: PickerRow | undefined) =>
  row !== undefined && row.kind !== "group" && !row.disabled;

export interface SearchablePickerListProps {
  readonly autoFocusSearch?: boolean;
  readonly className?: string;
  readonly clearOption?: {
    readonly detail?: string;
    readonly label: string;
  };
  readonly createAction?: (
    query: string
  ) => SearchablePickerCreateAction | undefined;
  readonly emptyMessage?: string;
  readonly footer?: React.ReactNode;
  readonly inputName?: string;
  readonly inputRef?: React.RefObject<HTMLInputElement | null>;
  readonly invalid?: boolean;
  readonly itemPlural?: string;
  readonly itemSingular?: string;
  readonly label: string;
  readonly maxHeight?: number;
  readonly mode: "single" | "multiple";
  readonly onClear?: () => void;
  readonly onEscape?: () => void;
  readonly onSelect: (id: string) => void;
  readonly options: readonly SearchablePickerOption[];
  readonly rowHeight?: number;
  readonly searchPlaceholder?: string;
  readonly value?: string;
  readonly values?: readonly string[];
}

const matchesQuery = (option: SearchablePickerOption, normalized: string) => {
  if (normalized === "") {
    return true;
  }

  const haystack = (option.searchText ?? option.label).toLowerCase();

  return haystack.includes(normalized);
};

const findNextEnabledIndex = (
  rows: readonly PickerRow[],
  start: number,
  step: 1 | -1
) => {
  if (rows.length === 0) {
    return -1;
  }

  let index = start;

  for (const _row of rows) {
    index = (index + step + rows.length) % rows.length;

    if (isSelectableRow(rows[index])) {
      return index;
    }
  }

  return -1;
};

const firstEnabledIndex = (rows: readonly PickerRow[]) =>
  rows.findIndex((row) => isSelectableRow(row));

const lastEnabledIndex = (rows: readonly PickerRow[]) => {
  let matched = -1;

  for (const [index, row] of rows.entries()) {
    if (isSelectableRow(row)) {
      matched = index;
    }
  }

  return matched;
};

const resolveActiveIndex = (rows: readonly PickerRow[], candidate: number) => {
  if (rows.length === 0) {
    return -1;
  }

  if (
    candidate >= 0 &&
    candidate < rows.length &&
    isSelectableRow(rows[candidate])
  ) {
    return candidate;
  }

  return firstEnabledIndex(rows);
};

const formatMatchAnnouncement = (
  t: NamespaceTranslator<"homeAuth">,
  normalizedQuery: string,
  count: number,
  emptyMessage: string,
  itemSingular: string,
  itemPlural: string
) => {
  if (normalizedQuery === "") {
    return "";
  }

  if (count === 0) {
    return emptyMessage;
  }

  return t("layoutPickerMatchAnnouncement", {
    count,
    item: count === 1 ? itemSingular : itemPlural,
  });
};

const PickerOptionRow = ({
  domId,
  isActive,
  isSelected,
  mode,
  onActivate,
  onHover,
  row,
  rowHeight,
}: {
  domId: string;
  isActive: boolean;
  isSelected: boolean;
  mode: "single" | "multiple";
  onActivate: () => void;
  onHover: () => void;
  row: PickerRow;
  rowHeight: number;
}) => {
  if (row.kind === "group") {
    return (
      <div
        className="flex h-(--mq-picker-row-h) items-end px-2.5 pb-1 text-xs font-medium text-kumo-subtle select-none"
        role="presentation"
        // SAFETY: CSS custom property for dynamic picker row height.
        style={{ "--mq-picker-row-h": `${rowHeight}px` } as React.CSSProperties}
      >
        {row.label}
      </div>
    );
  }

  const rowClasses = [
    "flex h-(--mq-picker-row-h) w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left text-base",
    row.kind === "create"
      ? "border-t border-kumo-hairline font-medium text-kumo-strong"
      : "text-kumo-default",
    isActive ? "bg-kumo-tint text-kumo-strong" : "hover:bg-kumo-tint",
    row.disabled ? "cursor-not-allowed opacity-50" : "",
  ].join(" ");

  return (
    <button
      aria-disabled={row.disabled ? true : undefined}
      aria-selected={row.kind === "create" ? undefined : isSelected}
      className={rowClasses}
      data-active={isActive ? "" : undefined}
      disabled={row.disabled}
      id={domId}
      onClick={onActivate}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={onHover}
      role="option"
      // SAFETY: CSS custom property for dynamic picker row height.
      style={{ "--mq-picker-row-h": `${rowHeight}px` } as React.CSSProperties}
      tabIndex={-1}
      type="button"
    >
      {mode === "multiple" && row.kind === "option" ? (
        <span
          aria-hidden="true"
          className={
            isSelected
              ? "flex size-4 shrink-0 items-center justify-center rounded-sm bg-kumo-brand text-kumo-inverse"
              : "flex size-4 shrink-0 items-center justify-center rounded-sm border border-(--mq-control-border) bg-kumo-control"
          }
        >
          {isSelected ? <CheckIcon className="size-3" weight="bold" /> : null}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{row.label}</span>
      {row.detail === undefined ? null : (
        <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
          {row.detail}
        </span>
      )}
      {mode === "single" && row.kind !== "create" && isSelected ? (
        <CheckIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-kumo-strong"
        />
      ) : null}
    </button>
  );
};

/**
 * Searchable, windowed listbox built on `VirtualList` and Kumo tokens.
 * Supports client-side filtering, full keyboard navigation (`ArrowUp`,
 * `ArrowDown`, `Home`, `End`, `Enter`, `Escape`), `aria-activedescendant`, and
 * screen-reader match announcements. Embed it inside dialogs or compose it
 * with `SearchablePicker`.
 */
export const SearchablePickerList = ({
  autoFocusSearch = false,
  className,
  clearOption,
  createAction,
  emptyMessage,
  footer,
  inputName,
  inputRef,
  invalid = false,
  itemPlural,
  itemSingular,
  label,
  maxHeight = DEFAULT_MAX_HEIGHT,
  mode,
  onClear,
  onEscape,
  onSelect,
  options,
  rowHeight = DEFAULT_ROW_HEIGHT,
  searchPlaceholder,
  value,
  values,
}: SearchablePickerListProps) => {
  const tCommon = useT("common");
  const t = useT("homeAuth");
  const resolvedEmptyMessage = emptyMessage ?? t("layoutPickerEmptyMessage");
  const resolvedItemPlural = itemPlural ?? t("layoutPickerItemPlural");
  const resolvedItemSingular = itemSingular ?? t("layoutPickerItemSingular");
  const resolvedSearchPlaceholder = searchPlaceholder ?? tCommon("search");
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const internalInputRef = useRef<HTMLInputElement>(null);
  const virtualListRef = useRef<VirtualListHandle>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!autoFocusSearch) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      (inputRef ?? internalInputRef).current?.focus();
    });

    return () => cancelAnimationFrame(frame);
  }, [autoFocusSearch, inputRef]);

  const normalizedQuery = query.trim().toLowerCase();

  const selectedSet = useMemo(() => {
    if (mode === "multiple") {
      return new Set(values);
    }

    return value === undefined ? new Set<string>() : new Set([value]);
  }, [mode, value, values]);

  const filteredOptions = useMemo(
    () => options.filter((option) => matchesQuery(option, normalizedQuery)),
    [normalizedQuery, options]
  );

  const resolvedCreate = useMemo(
    () => createAction?.(query.trim()),
    [createAction, query]
  );

  const rows = useMemo<readonly PickerRow[]>(() => {
    const next: PickerRow[] = [];

    if (
      mode === "single" &&
      clearOption !== undefined &&
      (normalizedQuery === "" ||
        clearOption.label.toLowerCase().includes(normalizedQuery))
    ) {
      next.push({
        detail: clearOption.detail,
        id: CLEAR_OPTION_ID,
        kind: "clear",
        label: clearOption.label,
      });
    }

    let lastGroup: string | undefined;
    let groupOccurrence = 0;

    for (const option of filteredOptions) {
      if (option.group !== undefined && option.group !== lastGroup) {
        lastGroup = option.group;
        next.push({
          id: `__mq_picker_group__:${option.group}:${groupOccurrence}`,
          kind: "group",
          label: option.group,
        });
        groupOccurrence += 1;
      }

      next.push({
        detail: option.detail,
        disabled: option.disabled,
        id: option.id,
        kind: "option",
        label: option.label,
      });
    }

    if (resolvedCreate !== undefined) {
      next.push({
        detail: resolvedCreate.hint,
        disabled: resolvedCreate.disabled,
        id: CREATE_OPTION_ID,
        kind: "create",
        label: resolvedCreate.label,
        onSelect: resolvedCreate.onSelect,
      });
    }

    return next;
  }, [clearOption, filteredOptions, mode, normalizedQuery, resolvedCreate]);

  const clampedActiveIndex = resolveActiveIndex(rows, activeIndex);
  const optionDomId = (index: number) => `${baseId}-opt-${index}`;

  const activeDescendant =
    clampedActiveIndex >= 0 ? optionDomId(clampedActiveIndex) : undefined;

  const activateRow = (row: PickerRow) => {
    if (row.kind === "group" || row.disabled) {
      return;
    }

    if (row.kind === "clear") {
      onClear?.();

      return;
    }

    if (row.kind === "create") {
      row.onSelect();

      return;
    }

    onSelect(row.id);
  };

  const moveActive = (nextIndex: number) => {
    if (nextIndex < 0) {
      return;
    }

    setActiveIndex(nextIndex);
    virtualListRef.current?.scrollToIndex(nextIndex, { align: "auto" });
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(findNextEnabledIndex(rows, clampedActiveIndex, 1));

      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(
        findNextEnabledIndex(rows, Math.max(0, clampedActiveIndex), -1)
      );

      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      moveActive(firstEnabledIndex(rows));

      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      moveActive(lastEnabledIndex(rows));

      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const activeRow = rows[clampedActiveIndex];

      if (activeRow !== undefined) {
        activateRow(activeRow);
      }

      return;
    }

    if (event.key === "Escape") {
      if (query !== "") {
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopPropagation();
        setQuery("");
        setActiveIndex(0);

        return;
      }

      if (onEscape !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopPropagation();
        onEscape();
      }
    }
  };

  const matchAnnouncement = formatMatchAnnouncement(
    t,
    normalizedQuery,
    filteredOptions.length,
    resolvedEmptyMessage,
    resolvedItemSingular,
    resolvedItemPlural
  );

  return (
    <div className={`flex min-h-0 flex-col gap-2 ${className ?? ""}`}>
      <div className="relative shrink-0">
        <MagnifyingGlassIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-kumo-subtle"
        />
        <Input
          aria-activedescendant={activeDescendant}
          aria-autocomplete="list"
          aria-controls={rows.length > 0 ? listboxId : undefined}
          aria-expanded={rows.length > 0}
          aria-invalid={invalid || undefined}
          aria-label={t("layoutPickerSearchAria", {
            label: label.toLowerCase(),
          })}
          autoComplete="off"
          className="h-8.5 w-full pr-7 pl-8 text-base max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          name={inputName}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={resolvedSearchPlaceholder}
          ref={inputRef ?? internalInputRef}
          role="combobox"
          type="text"
          value={query}
        />
        {query === "" ? null : (
          <button
            aria-label={t("layoutPickerClearSearchAria", {
              label: label.toLowerCase(),
            })}
            className="mq-press absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
            onClick={() => {
              setQuery("");
              setActiveIndex(0);
              (inputRef ?? internalInputRef).current?.focus();
            }}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </div>

      <span aria-live="polite" className="sr-only">
        {matchAnnouncement}
      </span>

      {rows.length === 0 ? (
        <p className="px-2 py-4 text-center text-sm text-kumo-subtle">
          {resolvedEmptyMessage}
        </p>
      ) : (
        <VirtualList
          aria-label={label}
          aria-multiselectable={mode === "multiple" ? true : undefined}
          className="min-h-0 rounded-md"
          estimateSize={rowHeight}
          getItemKey={(row) => row.id}
          id={listboxId}
          items={rows}
          maxHeight={maxHeight}
          ref={virtualListRef}
          renderItem={(row, index) => {
            const isSelected =
              row.kind === "clear"
                ? value === undefined
                : row.kind === "option" && selectedSet.has(row.id);

            return (
              <PickerOptionRow
                domId={optionDomId(index)}
                isActive={index === clampedActiveIndex}
                isSelected={isSelected}
                mode={mode}
                onActivate={() => activateRow(row)}
                onHover={() => {
                  if (isSelectableRow(row)) {
                    setActiveIndex(index);
                  }
                }}
                row={row}
                rowHeight={rowHeight}
              />
            );
          }}
          role="listbox"
        />
      )}

      {footer === undefined ? null : (
        <div className="shrink-0 border-t border-kumo-hairline pt-2">
          {footer}
        </div>
      )}
    </div>
  );
};

export interface SearchablePickerProps extends Omit<
  SearchablePickerListProps,
  "autoFocusSearch" | "inputName" | "inputRef" | "invalid" | "onEscape"
> {
  readonly activeHighlight?: boolean;
  readonly align?: "start" | "center" | "end";
  readonly "aria-describedby"?: string;
  readonly "aria-labelledby"?: string;
  readonly closeOnSelect?: boolean;
  readonly contentClassName?: string;
  readonly disabled?: boolean;
  readonly id?: string;
  readonly invalid?: boolean;
  readonly name?: string;
  readonly onOpenChange?: (open: boolean) => void;
  readonly open?: boolean;
  readonly side?: "top" | "bottom" | "left" | "right";
  readonly trigger?: React.ReactElement;
  readonly triggerClassName?: string;
  readonly triggerDataEmpty?: boolean;
  readonly triggerPrefix?: string;
  readonly triggerRef?: React.Ref<HTMLButtonElement>;
  readonly triggerValue?: string;
}

const renderDefaultTrigger = ({
  activeHighlight,
  ariaDescribedBy,
  ariaLabelledBy,
  disabled,
  id,
  invalid,
  label,
  labelId,
  name,
  triggerClassName,
  triggerDataEmpty,
  triggerPrefix,
  triggerRef,
  triggerValue,
  valueId,
}: {
  activeHighlight: boolean;
  ariaDescribedBy: string | undefined;
  ariaLabelledBy: string | undefined;
  disabled: boolean;
  id: string | undefined;
  invalid: boolean;
  label: string;
  labelId: string;
  name: string | undefined;
  triggerClassName: string | undefined;
  triggerDataEmpty: boolean;
  triggerPrefix: string | undefined;
  triggerRef: React.Ref<HTMLButtonElement> | undefined;
  triggerValue: string | undefined;
  valueId: string;
}) => {
  const prefixMatchesLabel =
    triggerPrefix !== undefined &&
    triggerPrefix.trim().toLowerCase() === label.trim().toLowerCase();

  const valueMatchesLabel =
    triggerValue !== undefined &&
    triggerValue.trim().toLowerCase() === label.trim().toLowerCase();

  const needsHiddenLabel =
    ariaLabelledBy === undefined &&
    triggerValue !== undefined &&
    !valueMatchesLabel &&
    !prefixMatchesLabel;

  let resolvedLabelledBy: string | undefined;

  if (ariaLabelledBy !== undefined) {
    resolvedLabelledBy =
      triggerValue === undefined
        ? ariaLabelledBy
        : `${ariaLabelledBy} ${valueId}`;
  } else if (needsHiddenLabel) {
    resolvedLabelledBy = `${labelId} ${valueId}`;
  }

  return (
    <button
      aria-describedby={ariaDescribedBy}
      // oxlint-disable-next-line jsx-a11y/role-supports-aria-props -- WARNING: form-bound picker triggers expose invalid validation state alongside data-invalid so assistive tech announces field errors.
      aria-invalid={invalid || undefined}
      aria-labelledby={resolvedLabelledBy}
      className={[
        "mq-picker-button inline-flex h-9 cursor-pointer items-center justify-between gap-2 rounded-lg bg-kumo-control px-3 text-base text-kumo-strong ring ring-kumo-line hover:bg-kumo-tint disabled:cursor-not-allowed disabled:opacity-50",
        activeHighlight ? "bg-kumo-elevated font-medium" : "",
        invalid ? "!ring-kumo-danger" : "",
        triggerClassName ?? "",
      ].join(" ")}
      data-empty={triggerDataEmpty ? "" : undefined}
      data-invalid={invalid ? "" : undefined}
      disabled={disabled}
      id={id}
      name={name}
      ref={triggerRef}
      type="button"
    >
      {needsHiddenLabel ? (
        <span className="sr-only" id={labelId}>
          {label}
        </span>
      ) : null}
      <span className="min-w-0 truncate">
        {triggerPrefix === undefined ? null : (
          <span className="font-normal text-kumo-subtle">{triggerPrefix} </span>
        )}
        <span id={valueId}>{triggerValue ?? label}</span>
      </span>
      <CaretUpDownIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-kumo-subtle"
      />
    </button>
  );
};

/**
 * Floating searchable virtualized picker built on Kumo's `Popover` and
 * `SearchablePickerList`. Use it for any filter or selector that can hold
 * dozens or hundreds of options (such as Tags) without rendering all DOM nodes.
 */
export const SearchablePicker = ({
  activeHighlight = false,
  align = "start",
  "aria-describedby": ariaDescribedBy,
  "aria-labelledby": ariaLabelledBy,
  className,
  clearOption,
  closeOnSelect,
  contentClassName,
  createAction,
  disabled = false,
  emptyMessage,
  footer,
  id,
  invalid = false,
  itemPlural,
  itemSingular,
  label,
  maxHeight,
  mode,
  name,
  onClear,
  onOpenChange,
  onSelect,
  open: controlledOpen,
  options,
  rowHeight,
  searchPlaceholder,
  side = "bottom",
  trigger,
  triggerClassName,
  triggerDataEmpty = false,
  triggerPrefix,
  triggerRef,
  triggerValue,
  value,
  values,
}: SearchablePickerProps) => {
  const labelId = useId();
  const valueId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const shouldCloseOnSelect = closeOnSelect ?? mode === "single";

  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }

    onOpenChange?.(next);
  };

  const defaultTrigger = renderDefaultTrigger({
    activeHighlight,
    ariaDescribedBy,
    ariaLabelledBy,
    disabled,
    id,
    invalid,
    label,
    labelId,
    name,
    triggerClassName,
    triggerDataEmpty,
    triggerPrefix,
    triggerRef,
    triggerValue,
    valueId,
  });

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Popover.Trigger render={trigger ?? defaultTrigger} />
      <Popover.Content
        align={align}
        className={`max-h-[var(--available-height)] w-72 max-w-[calc(100vw-2rem)] px-2.5 py-2 ease-out-strong motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100 ${contentClassName ?? ""}`}
        side={side}
        sideOffset={6}
      >
        <SearchablePickerList
          autoFocusSearch
          className={className}
          clearOption={clearOption}
          createAction={
            createAction === undefined
              ? undefined
              : (query) => {
                  const action = createAction(query);

                  if (action === undefined) {
                    return;
                  }

                  return {
                    ...action,
                    onSelect: () => {
                      action.onSelect();

                      if (shouldCloseOnSelect) {
                        setOpen(false);
                      }
                    },
                  };
                }
          }
          emptyMessage={emptyMessage}
          footer={footer}
          itemPlural={itemPlural}
          itemSingular={itemSingular}
          label={label}
          maxHeight={maxHeight}
          mode={mode}
          onClear={
            onClear === undefined
              ? undefined
              : () => {
                  onClear();

                  if (shouldCloseOnSelect) {
                    setOpen(false);
                  }
                }
          }
          onEscape={() => setOpen(false)}
          onSelect={(selectedId) => {
            onSelect(selectedId);

            if (shouldCloseOnSelect) {
              setOpen(false);
            }
          }}
          options={options}
          rowHeight={rowHeight}
          searchPlaceholder={searchPlaceholder}
          value={value}
          values={values}
        />
      </Popover.Content>
    </Popover>
  );
};
