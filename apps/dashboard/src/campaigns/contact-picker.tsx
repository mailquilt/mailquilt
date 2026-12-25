import { Combobox } from "@cloudflare/kumo";
import { MAX_CONTACT_SEARCH_LENGTH } from "@repo/domain";
import { useEffect, useRef, useState } from "react";

import { BusyButton } from "../layout/busy-button.tsx";
import { SAMPLE_CONTACT_VALUE } from "./campaign-contact-picker.ts";
import type { useContactPicker } from "./campaign-contact-picker.ts";
import { TryAgain } from "./list-choice.tsx";

export type ContactPickerState = ReturnType<typeof useContactPicker>;

interface ContactOption {
  readonly id: string;
  readonly isSample: boolean;
  readonly label: string;
}

/**
 * Searchable Contact combobox shared between Campaign preview and Send test
 * email dialog. Combines sample-value selection, debounced server email
 * search, and cursor paging in a single control.
 */
export const ContactPickerSelect = ({
  ariaLabel,
  className,
  description,
  label,
  onSelect,
  picker,
  sampleLabel,
  searchLabel = "Find contact by email",
}: {
  ariaLabel?: string;
  className?: string;
  description?: string;
  label?: string;
  onSelect?: (value: string) => void;
  picker: ContactPickerState;
  sampleLabel: string;
  searchLabel?: string;
}) => {
  const pagerRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef(false);

  const [pagingDirection, setPagingDirection] = useState<
    "next" | "previous" | null
  >(null);

  if (!picker.isFetching && pagingDirection !== null) {
    setPagingDirection(null);
  }

  const atFirst = !picker.hasPrevious;
  const atLast = !picker.hasNext;

  // WARNING: reaching the first or last page disables the button just pressed, so move focus to the remaining enabled button before the browser drops it to body.
  useEffect(() => {
    const focused = document.activeElement;

    const lostFocus =
      focused === document.body ||
      (focused instanceof HTMLButtonElement &&
        focused.disabled &&
        pagerRef.current?.contains(focused) === true);

    if (pressedRef.current && (atFirst || atLast) && lostFocus) {
      pagerRef.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
    }

    pressedRef.current = false;
  }, [atFirst, atLast]);

  const sampleOption: ContactOption = {
    id: SAMPLE_CONTACT_VALUE,
    isSample: true,
    label: sampleLabel,
  };

  const contactOptions: ContactOption[] = picker.contacts.map((contact) => ({
    id: contact.id,
    isSample: false,
    label: contact.email,
  }));

  const options: ContactOption[] = [sampleOption, ...contactOptions];

  const selectedOption =
    picker.selectedContact === undefined
      ? sampleOption
      : (contactOptions.find(
          (option) => option.id === picker.selectedContact?.id
        ) ?? {
          id: picker.selectedContact.id,
          isSample: false,
          label: picker.selectedContact.email,
        });

  return (
    <Combobox
      description={description}
      filter={null}
      inputValue={picker.search}
      isItemEqualToValue={(item: ContactOption, value: ContactOption) =>
        item.id === value.id
      }
      items={options}
      itemToStringLabel={(item: ContactOption) => item.label}
      label={label}
      onInputValueChange={(next) => picker.setSearch(next)}
      onValueChange={(value: ContactOption | null) => {
        const next = value === null ? SAMPLE_CONTACT_VALUE : value.id;

        picker.selectByValue(next);
        onSelect?.(next);
      }}
      value={selectedOption}
    >
      <Combobox.TriggerValue aria-label={ariaLabel} className={className}>
        <span className="truncate">{selectedOption.label}</span>
      </Combobox.TriggerValue>
      <Combobox.Content align="start" className="min-w-72">
        <Combobox.Input
          aria-label={searchLabel}
          className="max-sm:text-lg pointer-coarse:text-lg"
          maxLength={MAX_CONTACT_SEARCH_LENGTH}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
            }
          }}
          placeholder="Find contact by email…"
        />
        <Combobox.List>
          {options.map((option) => (
            <Combobox.Item key={option.id} value={option}>
              <span
                className={option.isSample ? "text-kumo-subtle" : undefined}
              >
                {option.label}
              </span>
            </Combobox.Item>
          ))}
        </Combobox.List>
        {contactOptions.length === 0 && picker.search.trim() !== "" ? (
          <p className="px-3 py-2 text-xs text-kumo-subtle">
            No contacts match “{picker.search.trim()}”.
          </p>
        ) : null}
        {picker.hasPrevious || picker.hasNext ? (
          <div
            className="flex items-center justify-between gap-2 border-t border-kumo-hairline px-2 py-1.5"
            ref={pagerRef}
          >
            <BusyButton
              busy={picker.isFetching}
              busyLabel={
                pagingDirection === "previous" ? "Loading…" : undefined
              }
              disabled={!picker.hasPrevious}
              onClick={() => {
                pressedRef.current = true;
                setPagingDirection("previous");
                picker.handlePreviousPage();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Previous
            </BusyButton>
            <BusyButton
              busy={picker.isFetching}
              busyLabel={pagingDirection === "next" ? "Loading…" : undefined}
              disabled={!picker.hasNext}
              onClick={() => {
                pressedRef.current = true;
                setPagingDirection("next");
                picker.handleNextPage();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Next
            </BusyButton>
          </div>
        ) : null}
      </Combobox.Content>
    </Combobox>
  );
};

/**
 * Loading and focus-safe retry status for the Contact picker. Wrap the
 * surrounding picker block in an element with `tabIndex={-1}` so focus moves
 * there when Try again unmounts after a successful retry.
 */
export const ContactPickerStatus = ({
  inline = false,
  picker,
}: {
  inline?: boolean;
  picker: ContactPickerState;
}) => (
  <>
    {picker.isPending ? (
      <span className="text-xs text-kumo-subtle">Loading contacts…</span>
    ) : null}
    {picker.isError ? (
      <div
        className={
          inline
            ? "inline-flex items-center gap-2 text-xs text-kumo-danger"
            : "flex items-center justify-between gap-2 text-xs text-kumo-danger"
        }
        role="alert"
      >
        <span>Couldn’t load contacts.</span>
        <TryAgain
          onRetry={picker.handleRetry}
          retrying={picker.isFetching}
          size="sm"
        />
      </div>
    ) : null}
  </>
);
