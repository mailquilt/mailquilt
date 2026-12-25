import { MAX_CONTACT_SEARCH_LENGTH } from "@repo/domain";
import type { Contact, ContactId, OrganizationId } from "@repo/domain";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { callApi, failedWithoutRealData, loadingFirstTime } from "../api.ts";

export const SAMPLE_CONTACT_VALUE = "__sample__";

const SEARCH_DEBOUNCE_MS = 250;

type PageCursor =
  | { readonly direction: "after"; readonly id: ContactId }
  | { readonly direction: "before"; readonly id: ContactId };

interface ContactPickerQuery {
  after?: ContactId;
  before?: ContactId;
  search?: string;
}

const buildQuery = (search: string, cursor: PageCursor | undefined) => {
  const trimmed = search.trim().slice(0, MAX_CONTACT_SEARCH_LENGTH);

  const query: ContactPickerQuery = {};

  if (trimmed !== "") {
    query.search = trimmed;
  }

  if (cursor?.direction === "after") {
    query.after = cursor.id;
  } else if (cursor?.direction === "before") {
    query.before = cursor.id;
  }

  return query;
};

/**
 * Loads Contacts one server page at a time with optional email search and
 * cursor paging so Campaign previews and test sends can pick any Contact in
 * large Organizations without fetching the full audience.
 */
export const useContactPicker = (
  organizationId: OrganizationId,
  enabled = true
) => {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [cursor, setCursor] = useState<PageCursor>();
  const [selectedContact, setSelectedContact] = useState<Contact>();

  useEffect(() => {
    if (search === debouncedSearch) {
      return;
    }

    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setCursor(undefined);
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [debouncedSearch, search]);

  const queryParams = useMemo(
    () => buildQuery(debouncedSearch, cursor),
    [cursor, debouncedSearch]
  );

  const pageQuery = useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.contacts.list({
            params: { organizationId },
            query: queryParams,
          }),
        signal
      ),
    queryKey: [
      "organizations",
      organizationId,
      "audience",
      "contacts",
      "picker",
      queryParams,
    ],
  });

  const failed = failedWithoutRealData(pageQuery);
  const page = failed ? undefined : pageQuery.data;

  const contacts = useMemo(() => {
    const listed = page?.contacts ?? [];
    const normalizedSearch = debouncedSearch.trim().toLowerCase();

    if (
      selectedContact === undefined ||
      listed.some((contact) => contact.id === selectedContact.id) ||
      (normalizedSearch !== "" &&
        !selectedContact.email.toLowerCase().includes(normalizedSearch))
    ) {
      return listed;
    }

    return [selectedContact, ...listed];
  }, [debouncedSearch, page?.contacts, selectedContact]);

  const selectByValue = (value: string) => {
    if (value === SAMPLE_CONTACT_VALUE) {
      setSelectedContact(undefined);

      return;
    }

    const matched = contacts.find((contact) => contact.id === value);

    if (matched !== undefined) {
      setSelectedContact(matched);
    }
  };

  const updateSearch = (next: string) => {
    setSearch(next.slice(0, MAX_CONTACT_SEARCH_LENGTH));
  };

  const nextCursor = page?.next ?? null;
  const previousCursor = page?.previous ?? null;

  return {
    contacts,
    hasMoreControls:
      nextCursor !== null || previousCursor !== null || search.trim() !== "",
    hasNext: nextCursor !== null,
    hasPrevious: previousCursor !== null,
    isError: failed,
    isFetching: pageQuery.isFetching,
    isPending: loadingFirstTime(pageQuery),
    handleNextPage: () => {
      if (nextCursor !== null) {
        setCursor({ direction: "after", id: nextCursor });
      }
    },
    handlePreviousPage: () => {
      if (previousCursor !== null) {
        setCursor({ direction: "before", id: previousCursor });
      }
    },
    handleRetry: () => {
      void pageQuery.refetch();
    },
    search,
    selectByValue,
    selectedContact,
    setSearch: updateSearch,
  };
};
