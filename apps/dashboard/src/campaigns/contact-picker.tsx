import { Input, Select } from "@cloudflare/kumo";
import { MAX_CONTACT_SEARCH_LENGTH } from "@repo/domain";

import { BusyButton } from "../layout/busy-button.tsx";
import { SAMPLE_CONTACT_VALUE } from "./campaign-contact-picker.ts";
import type { useContactPicker } from "./campaign-contact-picker.ts";
import { TryAgain } from "./list-choice.tsx";

export type ContactPickerState = ReturnType<typeof useContactPicker>;

/**
 * Contact dropdown shared between Campaign preview and Send test email dialog.
 */
export const ContactPickerSelect = ({
  ariaLabel,
  className,
  description,
  label,
  onSelect,
  picker,
  sampleLabel,
}: {
  ariaLabel?: string;
  className?: string;
  description?: string;
  label?: string;
  onSelect?: (value: string) => void;
  picker: ContactPickerState;
  sampleLabel: string;
}) => (
  <Select
    aria-label={ariaLabel}
    className={className}
    description={description}
    label={label}
    onValueChange={(value) => {
      const next = value === null ? SAMPLE_CONTACT_VALUE : String(value);

      picker.selectByValue(next);
      onSelect?.(next);
    }}
    renderValue={() =>
      picker.selectedContact === undefined
        ? sampleLabel
        : picker.selectedContact.email
    }
    value={
      picker.selectedContact === undefined
        ? SAMPLE_CONTACT_VALUE
        : picker.selectedContact.id
    }
  >
    <Select.Option value={SAMPLE_CONTACT_VALUE}>{sampleLabel}</Select.Option>
    {picker.contacts.map((contact) => (
      <Select.Option key={contact.id} value={contact.id}>
        {contact.email}
      </Select.Option>
    ))}
  </Select>
);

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

/**
 * Email filter input and cursor pager for Organizations with more than one
 * page of Contacts. Prevents Enter from submitting an enclosing form and caps
 * input to `MAX_CONTACT_SEARCH_LENGTH`.
 */
export const ContactPickerSearchPager = ({
  inputClassName,
  picker,
  searchLabel,
}: {
  inputClassName: string;
  picker: ContactPickerState;
  searchLabel: string;
}) => {
  if (!picker.hasMoreControls) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        aria-label={searchLabel}
        className={inputClassName}
        maxLength={MAX_CONTACT_SEARCH_LENGTH}
        onChange={(event) => picker.setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
          }
        }}
        placeholder="Find contact by email…"
        type="search"
        value={picker.search}
      />
      <BusyButton
        busy={picker.isFetching}
        disabled={!picker.hasPrevious}
        onClick={picker.handlePreviousPage}
        size="sm"
        type="button"
        variant="secondary"
      >
        Previous
      </BusyButton>
      <BusyButton
        busy={picker.isFetching}
        disabled={!picker.hasNext}
        onClick={picker.handleNextPage}
        size="sm"
        type="button"
        variant="secondary"
      >
        Next
      </BusyButton>
    </div>
  );
};
