import { Input } from "@cloudflare/kumo";
import { MAX_CONTACT_SEARCH_LENGTH } from "@repo/domain";
import { useEffect, useRef, useState } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { MagnifyingGlassIcon, XIcon } from "../icons/icons.tsx";

const SEARCH_DEBOUNCE_MS = 250;

const normalizeEmailSearch = (raw: string) => {
  const cleaned = raw.replaceAll("\0", "").trim();

  if (cleaned === "") {
    return;
  }

  return cleaned.slice(0, MAX_CONTACT_SEARCH_LENGTH);
};

/**
 * Debounced email substring search input with a clear button, synced to a URL
 * search param. Shared by the Contacts page and the List detail page.
 */
export const EmailSearchInput = ({
  ariaLabel,
  onApply,
  value,
}: {
  ariaLabel?: string;
  onApply: (next: string | undefined) => void;
  value: string | undefined;
}) => {
  const t = useT("audience");
  const resolvedAriaLabel = ariaLabel ?? t("emailSearchAria");
  const [draft, setDraft] = useState(value ?? "");
  const [syncedValue, setSyncedValue] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const onApplyRef = useRef(onApply);

  useEffect(() => {
    onApplyRef.current = onApply;
  }, [onApply]);

  if (syncedValue !== value) {
    setSyncedValue(value);
    setDraft(value ?? "");
  }

  useEffect(() => {
    const normalized = normalizeEmailSearch(draft);

    if (normalized === value) {
      return;
    }

    const timer = setTimeout(
      () => onApplyRef.current(normalized),
      SEARCH_DEBOUNCE_MS
    );

    return () => clearTimeout(timer);
  }, [draft, value]);

  return (
    <search className="min-w-56 flex-1 max-sm:w-full sm:max-w-xs">
      <form
        className="relative w-full"
        onSubmit={(event) => {
          event.preventDefault();
          onApply(normalizeEmailSearch(draft));
        }}
      >
        <MagnifyingGlassIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
        />
        <Input
          aria-label={resolvedAriaLabel}
          className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
          maxLength={MAX_CONTACT_SEARCH_LENGTH}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t("emailSearchPlaceholder")}
          ref={inputRef}
          type="search"
          value={draft}
        />
        {draft === "" ? null : (
          <button
            aria-label={t("emailSearchClearAria")}
            className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
            onClick={() => {
              setDraft("");
              onApply(undefined);
              inputRef.current?.focus();
            }}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </form>
    </search>
  );
};
