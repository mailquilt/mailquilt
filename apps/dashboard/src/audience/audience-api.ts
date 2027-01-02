import { ContactEmail, ContactTimelinePage } from "@repo/domain";
import type {
  ConfirmationEmailInput,
  ConsentLegalBasis,
  Contact,
  ContactField,
  ContactFieldId,
  ContactFieldsPatch,
  ContactFieldType,
  ContactId,
  ContactImportId,
  ContactImportMappingInput,
  ContactImportSourcePlatform,
  ContactPage,
  ContactTimelineCategory,
  EmailFrequency,
  EventId,
  List,
  ListId,
  OrganizationId,
  RecipientLocale,
  Segment,
  SegmentDefinition,
  SegmentId,
  SignupForm,
  SignupFormInput,
  SuppressionId,
  Tag,
  TagId,
} from "@repo/domain";
import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Effect, Schema, Stream } from "effect";
import type { DateTime } from "effect";

import { isApiErrorTag } from "../api-errors.ts";
import { callApi, isTerminalClientError, updateQueryData } from "../api.ts";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import { invalidateSidebarCounts } from "../organizations/sidebar-counts-api.ts";
import { withoutInspect } from "./contacts/contact-search.ts";
import type { ContactSearch } from "./contacts/contact-search.ts";
import type { SuppressionSearch } from "./suppressions/suppression-search.ts";

const audienceKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "audience"] as const;

const contactsKey = (organizationId: OrganizationId) =>
  [...audienceKey(organizationId), "contacts"] as const;

const contactKey = (organizationId: OrganizationId, contactId: ContactId) =>
  [...contactsKey(organizationId), "detail", contactId] as const;

const contactConsentEventsKey = (
  organizationId: OrganizationId,
  contactId: ContactId
) => [...contactKey(organizationId, contactId), "consent-events"] as const;

const contactEventsKey = (
  organizationId: OrganizationId,
  contactId: ContactId
) => [...contactKey(organizationId, contactId), "events"] as const;

const contactTimelineKey = (
  organizationId: OrganizationId,
  contactId: ContactId
) => [...contactKey(organizationId, contactId), "timeline"] as const;

const contactFieldsKey = (organizationId: OrganizationId) =>
  [...audienceKey(organizationId), "contact-fields"] as const;

const contactImportsKey = (organizationId: OrganizationId) =>
  [...audienceKey(organizationId), "contact-imports"] as const;

const contactImportListKey = (organizationId: OrganizationId) =>
  [...contactImportsKey(organizationId), "list"] as const;

const listsKey = (organizationId: OrganizationId) =>
  [...audienceKey(organizationId), "lists"] as const;

const listKey = (organizationId: OrganizationId, listId: ListId) =>
  [...listsKey(organizationId), listId] as const;

const signupFormKey = (organizationId: OrganizationId, listId: ListId) =>
  [...listKey(organizationId, listId), "signup-form"] as const;

const segmentsKey = (organizationId: OrganizationId) =>
  [...audienceKey(organizationId), "segments"] as const;

const segmentKey = (organizationId: OrganizationId, segmentId: SegmentId) =>
  [...segmentsKey(organizationId), segmentId] as const;

const segmentPreviewKey = (organizationId: OrganizationId) =>
  [...segmentsKey(organizationId), "preview"] as const;

const suppressionsKey = (organizationId: OrganizationId) =>
  [...audienceKey(organizationId), "suppressions"] as const;

const tagsKey = (organizationId: OrganizationId) =>
  [...audienceKey(organizationId), "tags"] as const;

/** Reason a custom field filter in the Contacts URL could not be applied. */
export interface InvalidFieldFilter {
  readonly detail?: string;
  readonly kind: "invalid-value" | "not-found";
}

/**
 * One Contacts page result, `null` when the requested List doesn't exist, an
 * empty page with `missingTag: true` when the requested Tag doesn't exist, or
 * an empty page annotated with `invalidFieldFilter` when a URL custom-field
 * filter names a missing field or invalid value.
 */
export type ContactPageResult =
  | (ContactPage & {
      readonly invalidFieldFilter?: undefined;
      readonly missingTag?: undefined;
    })
  | (ContactPage & {
      readonly invalidFieldFilter: InvalidFieldFilter;
      readonly missingTag?: undefined;
    })
  | (ContactPage & {
      readonly invalidFieldFilter?: undefined;
      readonly missingTag: true;
    })
  | null;

const emptyInvalidFieldPage = (invalidFieldFilter: InvalidFieldFilter) =>
  ({
    contacts: [],
    invalidFieldFilter,
    missingTag: undefined,
    next: null,
    previous: null,
    start: 0,
    total: 0,
  }) satisfies ContactPageResult;

const emptyMissingTagPage = () =>
  ({
    contacts: [],
    invalidFieldFilter: undefined,
    missingTag: true,
    next: null,
    previous: null,
    start: 0,
    total: 0,
  }) satisfies ContactPageResult;

/**
 * One page of the Organization's Contacts for `search`. While another page or
 * filter loads, the last page stays in place, so the table never empties and
 * refills. `null` when the Organization has no such List, and an empty page
 * annotated with `invalidFieldFilter` when a custom-field filter is invalid:
 * both are definite answers, so they aren't retried as failures would be.
 */
export const useContactPage = (
  organizationId: OrganizationId,
  search: ContactSearch,
  enabled = true,
  options?: {
    readonly refetchOnWindowFocus?: boolean;
    readonly staleTime?: number;
  }
) => {
  const listSearch = withoutInspect(search);

  return useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.contacts
            .list({ params: { organizationId }, query: listSearch })
            .pipe(
              Effect.map(
                (page) =>
                  ({
                    ...page,
                    invalidFieldFilter: undefined,
                    missingTag: undefined,
                  }) satisfies ContactPageResult
              ),
              Effect.catchTags({
                ContactFieldNotFound: () =>
                  Effect.succeed<ContactPageResult>(
                    emptyInvalidFieldPage({ kind: "not-found" })
                  ),
                InvalidContactFieldValue: (error) => {
                  const detail = error.detail.trim();

                  return Effect.succeed<ContactPageResult>(
                    emptyInvalidFieldPage({
                      detail: detail === "" ? undefined : detail,
                      kind: "invalid-value",
                    })
                  );
                },
                ListNotFound: () => Effect.succeed<ContactPageResult>(null),
                TagNotFound: () =>
                  Effect.succeed<ContactPageResult>(emptyMissingTagPage()),
              })
            ),
        signal
      ),
    queryKey: [...contactsKey(organizationId), listSearch],
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  });
};

/** Shared query options for one Contact in the Organization, or `null` when missing. */
export const contactQueryOptions = (
  organizationId: OrganizationId,
  contactId: ContactId
) =>
  queryOptions({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.contacts
            .get({ params: { contactId, organizationId } })
            .pipe(
              Effect.catchTag("ContactNotFound", () => Effect.succeed(null))
            ),
        signal
      ),
    queryKey: contactKey(organizationId, contactId),
  });

/** One Contact in the Organization, or `null` when it doesn't exist. */
export const useContact = (
  organizationId: OrganizationId,
  contactId: ContactId,
  enabled = true
) =>
  useQuery({
    ...contactQueryOptions(organizationId, contactId),
    enabled,
  });

/**
 * Append-only consent audit log for one Contact, newest first. Returns an
 * empty list on `ContactNotFound` so the parent contact query owns the
 * missing-contact state.
 */
export const useContactConsentEvents = (
  organizationId: OrganizationId,
  contactId: ContactId
) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.contacts
            .consentEvents({ params: { contactId, organizationId } })
            .pipe(Effect.catchTag("ContactNotFound", () => Effect.succeed([]))),
        signal
      ),
    queryKey: contactConsentEventsKey(organizationId, contactId),
  });

/**
 * Cursor-paged custom Events (`evt_…`) recorded for one Contact via the Events
 * API or Incoming Webhooks, newest first.
 */
export const useContactEvents = (
  organizationId: OrganizationId,
  contactId: ContactId,
  query: {
    readonly after?: EventId;
    readonly before?: EventId;
  },
  enabled = true
) =>
  useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.events
            .listForContact({
              params: { contactId, organizationId },
              query,
            })
            .pipe(
              Effect.catchTag("ContactNotFound", () =>
                Effect.succeed({
                  events: [],
                  next: null,
                  previous: null,
                  start: 0,
                  total: 0,
                })
              )
            ),
        signal
      ),
    queryKey: [...contactEventsKey(organizationId, contactId), query],
  });

const INITIAL_TIMELINE_CURSOR: string | undefined = undefined;

const nextTimelineCursor = (lastPage: ContactTimelinePage) =>
  lastPage.nextCursor ?? undefined;

/**
 * Cursor-paged chronological Activity Timeline for one Contact, uniting
 * Campaign, Automation, and Transactional sends, opens, verified clicks,
 * bounces, complaints, consent changes, and Contact Events.
 */
export const useContactTimeline = (
  organizationId: OrganizationId,
  contactId: ContactId,
  kind: ContactTimelineCategory = "all",
  enabled = true
) =>
  useInfiniteQuery({
    enabled,
    getNextPageParam: nextTimelineCursor,
    initialPageParam: INITIAL_TIMELINE_CURSOR,
    queryFn: ({ pageParam, signal }) =>
      callApi(
        (client) =>
          client.contacts
            .timeline({
              params: { contactId, organizationId },
              query:
                pageParam === undefined
                  ? { kind }
                  : { cursor: pageParam, kind },
            })
            .pipe(
              Effect.catchTag("ContactNotFound", () =>
                Effect.succeed(
                  new ContactTimelinePage({
                    items: [],
                    nextCursor: null,
                  })
                )
              )
            ),
        signal
      ),
    queryKey: [...contactTimelineKey(organizationId, contactId), kind],
  });

/** Every List in the Organization, oldest first, with its counts. */
export const useLists = (
  organizationId: OrganizationId,
  options?: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly retryWhenFailed?: boolean;
    readonly staleTime?: number;
  }
) => {
  const baseOptions = {
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) => client.lists.list({ params: { organizationId } }),
        signal
      ),
    queryKey: listsKey(organizationId),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  };

  return useQuery(
    options?.retryWhenFailed === false
      ? { ...baseOptions, retry: false }
      : baseOptions
  );
};

/** One List in the Organization, or `null` when it doesn't exist. */
export const useList = (organizationId: OrganizationId, listId: ListId) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.lists
            .get({ params: { listId, organizationId } })
            .pipe(Effect.catchTag("ListNotFound", () => Effect.succeed(null))),
        signal
      ),
    queryKey: listKey(organizationId, listId),
  });

/** Updates a List's name, double opt-in flag, and confirmation email settings. */
export const useUpdateList = (
  organizationId: OrganizationId,
  listId: ListId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: {
      readonly name: string;
      readonly doubleOptIn: boolean;
      readonly confirmationEmail?: typeof ConfirmationEmailInput.Type;
      readonly publicTopicDescription?: string | null;
      readonly publicTopicEnabled?: boolean;
    }) =>
      callApi((client) =>
        client.lists.update({
          params: { listId, organizationId },
          payload,
        })
      ),
    onSuccess: async (updated) => {
      await Promise.all([
        updateQueryData<List | null>(
          queryClient,
          listKey(organizationId, listId),
          updated
        ),
        updateQueryData<readonly List[]>(
          queryClient,
          listsKey(organizationId),
          (cached) =>
            cached === undefined
              ? cached
              : cached.map((item) => (item.id === updated.id ? updated : item))
        ),
      ]);

      void queryClient.invalidateQueries({
        queryKey: listsKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: contactsKey(organizationId),
      });
    },
  });
};

/** Renames any List in the Organization while preserving its double opt-in mode and confirmation email settings. */
export const useRenameList = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      doubleOptIn,
      listId,
      name,
    }: {
      readonly doubleOptIn: boolean;
      readonly listId: ListId;
      readonly name: string;
    }) =>
      callApi((client) =>
        client.lists.update({
          params: { listId, organizationId },
          payload: { doubleOptIn, name },
        })
      ),
    onSuccess: async (updated) => {
      await Promise.all([
        updateQueryData<List | null>(
          queryClient,
          listKey(organizationId, updated.id),
          updated
        ),
        updateQueryData<readonly List[]>(
          queryClient,
          listsKey(organizationId),
          (cached) =>
            cached === undefined
              ? cached
              : cached.map((item) => (item.id === updated.id ? updated : item))
        ),
      ]);

      void queryClient.invalidateQueries({
        queryKey: listsKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: contactsKey(organizationId),
      });
    },
  });
};

/** Hard-deletes a List unless active Campaigns still depend on it (`409 ListInUse`). */
export const useDeleteList = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (listId: ListId) =>
      callApi((client) =>
        client.lists.remove({ params: { listId, organizationId } })
      ),
    onSuccess: async (_data, listId) => {
      await updateQueryData<readonly List[]>(
        queryClient,
        listsKey(organizationId),
        (cached) => cached?.filter((item) => item.id !== listId)
      );

      queryClient.removeQueries({
        exact: true,
        queryKey: listKey(organizationId, listId),
      });

      void queryClient.invalidateQueries({
        queryKey: listsKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: contactsKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "campaigns"],
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** A List's hosted signup page and embeddable form settings, or `null` if the List doesn't exist. */
export const useSignupForm = (organizationId: OrganizationId, listId: ListId) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.lists
            .getSignupForm({ params: { listId, organizationId } })
            .pipe(Effect.catchTag("ListNotFound", () => Effect.succeed(null))),
        signal
      ),
    queryKey: signupFormKey(organizationId, listId),
  });

/** Updates a List's signup form settings. */
export const useUpdateSignupForm = (
  organizationId: OrganizationId,
  listId: ListId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: typeof SignupFormInput.Type) =>
      callApi((client) =>
        client.lists.updateSignupForm({
          params: { listId, organizationId },
          payload,
        })
      ),
    onSuccess: async (updated) => {
      await updateQueryData<SignupForm | null>(
        queryClient,
        signupFormKey(organizationId, listId),
        updated
      );

      void queryClient.invalidateQueries({
        queryKey: signupFormKey(organizationId, listId),
      });
      void queryClient.invalidateQueries({
        queryKey: listsKey(organizationId),
      });
    },
  });
};

/** Every custom field defined for the Organization. */
export const useContactFields = (
  organizationId: OrganizationId,
  options?: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly retryWhenFailed?: boolean;
    readonly staleTime?: number;
  }
) => {
  const baseOptions = {
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) => client.contactFields.list({ params: { organizationId } }),
        signal
      ),
    queryKey: contactFieldsKey(organizationId),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  };

  return useQuery(
    options?.retryWhenFailed === false
      ? { ...baseOptions, retry: false }
      : baseOptions
  );
};

const useRefreshContactFields = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return () => {
    void queryClient.invalidateQueries({
      queryKey: contactFieldsKey(organizationId),
    });
    invalidateSidebarCounts(queryClient, organizationId);
  };
};

/** Creates a custom field definition on the Organization. */
export const useCreateContactField = (organizationId: OrganizationId) => {
  const refresh = useRefreshContactFields(organizationId);

  return useMutation({
    mutationFn: (payload: {
      readonly key: string;
      readonly name: string;
      readonly type: ContactFieldType;
    }) =>
      callApi((client) =>
        client.contactFields.create({ params: { organizationId }, payload })
      ),
    onSuccess: refresh,
  });
};

/** Renames a custom field definition. */
export const useUpdateContactField = (organizationId: OrganizationId) => {
  const refresh = useRefreshContactFields(organizationId);

  return useMutation({
    mutationFn: ({
      contactFieldId,
      name,
    }: {
      readonly contactFieldId: ContactFieldId;
      readonly name: string;
    }) =>
      callApi((client) =>
        client.contactFields.update({
          params: { contactFieldId, organizationId },
          payload: { name },
        })
      ),
    onSuccess: refresh,
  });
};

/** Deletes a custom field definition and its stored values. */
export const useDeleteContactField = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (contactFieldId: ContactFieldId) =>
      callApi((client) =>
        client.contactFields
          .remove({ params: { contactFieldId, organizationId } })
          .pipe(Effect.catchTag("ContactFieldNotFound", () => Effect.void))
      ),
    onSuccess: async (_data, contactFieldId) => {
      await updateQueryData<readonly ContactField[]>(
        queryClient,
        contactFieldsKey(organizationId),
        (cached) => cached?.filter((field) => field.id !== contactFieldId)
      );

      void queryClient.invalidateQueries({
        queryKey: audienceKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

const useRefreshAudience = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return () => {
    void queryClient.invalidateQueries({
      queryKey: audienceKey(organizationId),
    });
    invalidateSidebarCounts(queryClient, organizationId);
  };
};

/** Adds a Contact, subscribed to the chosen Lists, with optional custom field values. */
export const useCreateContact = (organizationId: OrganizationId) => {
  const refresh = useRefreshAudience(organizationId);

  return useMutation({
    mutationFn: (contact: {
      readonly email: string;
      readonly fields?: ContactFieldsPatch;
      readonly listIds: readonly ListId[];
      readonly locale?: RecipientLocale | null;
    }) =>
      callApi((client) =>
        client.contacts.create({ params: { organizationId }, payload: contact })
      ),
    onSuccess: refresh,
  });
};

interface ContactUpdatePayload {
  clickProfilingAllowed?: boolean | null;
  email?: string;
  emailFrequency?: EmailFrequency;
  fields?: ContactFieldsPatch;
  locale?: RecipientLocale | null;
  openPixelAllowed?: boolean | null;
  snoozedUntil?: DateTime.Utc | null;
}

/** Updates a Contact's email address, preferred language, frequency, snooze, tracking consent, and/or custom field values. */
export const useUpdateContact = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      clickProfilingAllowed,
      contactId,
      email,
      emailFrequency,
      fields,
      locale,
      openPixelAllowed,
      snoozedUntil,
    }: {
      readonly clickProfilingAllowed?: boolean | null;
      readonly contactId: ContactId;
      readonly email?: string;
      readonly emailFrequency?: EmailFrequency;
      readonly fields?: ContactFieldsPatch;
      readonly locale?: RecipientLocale | null;
      readonly openPixelAllowed?: boolean | null;
      readonly snoozedUntil?: DateTime.Utc | null;
    }) =>
      callApi((client) => {
        const payload: ContactUpdatePayload = {};

        if (email !== undefined) {
          payload.email = email;
        }

        if (emailFrequency !== undefined) {
          payload.emailFrequency = emailFrequency;
        }

        if (fields !== undefined) {
          payload.fields = fields;
        }

        if (locale !== undefined) {
          payload.locale = locale;
        }

        if (openPixelAllowed !== undefined) {
          payload.openPixelAllowed = openPixelAllowed;
        }

        if (clickProfilingAllowed !== undefined) {
          payload.clickProfilingAllowed = clickProfilingAllowed;
        }

        if (snoozedUntil !== undefined) {
          payload.snoozedUntil = snoozedUntil;
        }

        return client.contacts.update({
          params: { contactId, organizationId },
          payload,
        });
      }),
    onSuccess: async (updated) => {
      await updateQueryData<Contact | null>(
        queryClient,
        contactKey(organizationId, updated.id),
        updated
      );

      void queryClient.invalidateQueries({
        queryKey: contactConsentEventsKey(organizationId, updated.id),
      });

      void queryClient.invalidateQueries({
        queryKey: audienceKey(organizationId),
      });
    },
  });
};

/** Manually unsubscribes a Contact from one List. */
export const useUnsubscribeContact = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      contactId,
      listId,
    }: {
      readonly contactId: ContactId;
      readonly listId: ListId;
    }) =>
      callApi((client) =>
        client.contacts.unsubscribe({
          params: { contactId, listId, organizationId },
        })
      ),
    onSuccess: async (updated) => {
      await updateQueryData<Contact | null>(
        queryClient,
        contactKey(organizationId, updated.id),
        updated
      );

      void queryClient.invalidateQueries({
        queryKey: audienceKey(organizationId),
      });
    },
  });
};

/** Permanently deletes a Contact, preserving consent Suppression when applicable. */
export const useDeleteContact = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (contactId: ContactId) =>
      callApi((client) =>
        client.contacts
          .remove({ params: { contactId, organizationId } })
          .pipe(Effect.catchTag("ContactNotFound", () => Effect.void))
      ),
    onSuccess: async (_data, contactId) => {
      queryClient.removeQueries({
        queryKey: contactKey(organizationId, contactId),
      });

      await queryClient.invalidateQueries({
        queryKey: audienceKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Uploads a CSV or Mailchimp ZIP file to start a Contact import job. */
export const useUploadContactImport = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      file,
      sourcePlatform = "csv",
    }: {
      readonly file: File;
      readonly sourcePlatform?: ContactImportSourcePlatform;
    }) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const trimmedName = file.name.trim();

      return callApi((client) =>
        client.contactImports.upload({
          params: { organizationId },
          payload: Stream.make(bytes),
          query:
            trimmedName === ""
              ? { sourcePlatform }
              : { filename: trimmedName, sourcePlatform },
        })
      );
    },
    onSuccess: (uploaded) => {
      void updateQueryData(
        queryClient,
        [...contactImportsKey(organizationId), uploaded.id],
        uploaded
      );
      void queryClient.invalidateQueries({
        queryKey: contactImportListKey(organizationId),
      });
    },
  });
};

/** One page of the Organization's recent Contact import jobs, newest first. */
export const useContactImports = (
  organizationId: OrganizationId,
  cursor: {
    readonly after?: ContactImportId;
    readonly before?: ContactImportId;
  } = {}
) =>
  useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.contactImports.list({
            params: { organizationId },
            query: cursor,
          }),
        signal
      ),
    queryKey: [...contactImportListKey(organizationId), cursor],
    refetchInterval: (query) => {
      if (
        query.state.error !== null &&
        isTerminalClientError(query.state.error)
      ) {
        return false;
      }

      const hasActive = query.state.data?.imports.some(
        (item) => item.status === "queued" || item.status === "processing"
      );

      return hasActive === true ? IMPORT_POLL_INTERVAL_MS : false;
    },
  });

interface StartImportPayloadDraft {
  listIds?: readonly ListId[];
  mapping: ContactImportMappingInput;
  optOutUnsubscribed?: boolean;
  skipAddressVerification?: boolean;
}

/** Starts a `pending_mapping` Contact import job with its column mapping, target Lists, opt-out preference, and verification override. */
export const useStartContactImport = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      importId,
      listIds,
      mapping,
      optOutUnsubscribed,
      skipAddressVerification,
    }: {
      readonly importId: ContactImportId;
      readonly listIds?: readonly ListId[];
      readonly mapping: ContactImportMappingInput;
      readonly optOutUnsubscribed?: boolean;
      readonly skipAddressVerification?: boolean;
    }) =>
      callApi((client) => {
        const payload: StartImportPayloadDraft = { mapping };

        if (listIds !== undefined && listIds.length > 0) {
          payload.listIds = listIds;
        }

        if (optOutUnsubscribed !== undefined) {
          payload.optOutUnsubscribed = optOutUnsubscribed;
        }

        if (skipAddressVerification !== undefined) {
          payload.skipAddressVerification = skipAddressVerification;
        }

        return client.contactImports.start({
          params: { importId, organizationId },
          payload,
        });
      }),
    onSuccess: (started) => {
      void queryClient.invalidateQueries({
        queryKey: contactImportListKey(organizationId),
      });

      return updateQueryData(
        queryClient,
        [...contactImportsKey(organizationId), started.id],
        started
      );
    },
  });
};

/** Pre-import billable address verification estimate for a staged CSV import. */
export const useContactImportVerificationEstimate = (
  organizationId: OrganizationId,
  importId: ContactImportId,
  emailColumn: number | undefined
) =>
  useQuery({
    enabled: emailColumn !== undefined,
    queryFn: ({ signal }) => {
      if (emailColumn === undefined) {
        return Promise.reject(new Error("Missing email column"));
      }

      return callApi(
        (client) =>
          client.contactImports.verificationEstimate({
            params: { importId, organizationId },
            query: { emailColumn },
          }),
        signal
      );
    },
    queryKey: [
      ...contactImportsKey(organizationId),
      importId,
      "verification-estimate",
      emailColumn,
    ],
  });

export const IMPORT_POLL_INTERVAL_MS = 1500;

/**
 * Fetches one Contact CSV import job and polls while it is `queued` or
 * `processing`. Refreshes audience queries once the job finishes.
 */
export const useContactImport = (
  organizationId: OrganizationId,
  importId: ContactImportId | undefined
) =>
  useQuery({
    enabled: importId !== undefined,
    queryFn: ({ signal }) => {
      if (importId === undefined) {
        return Promise.reject(new Error("Missing import ID"));
      }

      return callApi(
        (client) =>
          client.contactImports.get({
            params: { importId, organizationId },
          }),
        signal
      );
    },
    queryKey: [...contactImportsKey(organizationId), importId],
    refetchInterval: (query) => {
      if (
        query.state.error !== null &&
        isTerminalClientError(query.state.error)
      ) {
        return false;
      }

      const status = query.state.data?.status;

      return status === "queued" || status === "processing"
        ? IMPORT_POLL_INTERVAL_MS
        : false;
    },
  });

/** Query key prefix for all skipped-row pages of one Contact CSV import job. */
export const contactImportSkippedRowsKey = (
  organizationId: OrganizationId,
  importId: ContactImportId
) => [...contactImportsKey(organizationId), importId, "skipped-rows"] as const;

/** One page of skipped rows for a Contact CSV import job. */
export const useContactImportSkippedRows = (
  organizationId: OrganizationId,
  importId: ContactImportId,
  cursor: { readonly after?: number; readonly before?: number },
  { enabled = true }: { readonly enabled?: boolean } = {}
) =>
  useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.contactImports.skippedRows({
            params: { importId, organizationId },
            query: cursor,
          }),
        signal
      ),
    queryKey: [
      ...contactImportSkippedRowsKey(organizationId, importId),
      cursor,
    ],
  });

/** Creates a List. */
export const useCreateList = (organizationId: OrganizationId) => {
  const refresh = useRefreshAudience(organizationId);

  return useMutation({
    mutationFn: (name: string) =>
      callApi((client) =>
        client.lists.create({ params: { organizationId }, payload: { name } })
      ),
    onSuccess: refresh,
  });
};

const TEST_RECIPIENTS_LIST_NAME = "Test recipients";

export const TEST_CONTACT_ERROR_TAG = "TestContactNotSubscribable";

const testContactError = (message: string) =>
  Object.assign(new Error(message), { _tag: TEST_CONTACT_ERROR_TAG });

const findTestRecipientsList = (lists: readonly List[]) =>
  lists.find(
    (list) =>
      !list.doubleOptIn && list.name.trim().toLowerCase() === "test recipients"
  );

const findContactByEmail = (contacts: readonly Contact[], email: string) => {
  const target = email.trim().toLowerCase();

  return contacts.find(
    (contact) => contact.email.trim().toLowerCase() === target
  );
};

const MAX_TEST_CONTACT_LOOKUP_PAGES = 20;

const assertCreatedTestContactSubscribable = (
  created: Contact,
  targetList: List
) => {
  if (created.suppression !== null) {
    return Effect.fail(
      testContactError(
        "This email address is suppressed in this organization and can’t receive test emails. Remove the suppression or use another address."
      )
    );
  }

  if (created.optedOutAt !== null) {
    return Effect.fail(
      testContactError(
        "This contact has opted out of emails from this organization and can’t be subscribed. Use another email address."
      )
    );
  }

  const subscription = created.subscriptions.find(
    (item) => item.listId === targetList.id
  );

  if (targetList.doubleOptIn && subscription?.status === "pending") {
    return Effect.fail(
      testContactError(
        `Added ${created.email} to ${targetList.name}, but they’re pending confirmation because it’s a double opt-in list. Confirm their subscription or pick a single opt-in list.`
      )
    );
  }

  return Effect.succeed(created);
};

const addOrReuseTestContact = async (
  organizationId: OrganizationId,
  rawEmail: string,
  targetListId?: ListId
) => {
  const email = Schema.decodeSync(ContactEmail)(rawEmail);

  const lists = await callApi((client) =>
    client.lists.list({ params: { organizationId } })
  );

  let list =
    targetListId === undefined
      ? findTestRecipientsList(lists)
      : lists.find((item) => item.id === targetListId);

  if (list === undefined && targetListId !== undefined) {
    throw testContactError(
      "That list no longer exists. Choose another list and try again."
    );
  }

  if (list === undefined) {
    list = await callApi((client) =>
      client.lists.create({
        params: { organizationId },
        payload: { doubleOptIn: false, name: TEST_RECIPIENTS_LIST_NAME },
      })
    );
  }

  const targetList = list;

  const contact = await callApi((client) =>
    client.contacts
      .create({
        params: { organizationId },
        payload: { email, listIds: [targetList.id], testContact: true },
      })
      .pipe(
        Effect.flatMap((created) =>
          assertCreatedTestContactSubscribable(created, targetList)
        ),
        Effect.catchTag("ContactAlreadyExists", () =>
          Effect.gen(function* reuseExistingContact() {
            let existing: Contact | undefined;
            let after: ContactId | undefined;

            for (
              let pageIndex = 0;
              pageIndex < MAX_TEST_CONTACT_LOOKUP_PAGES;
              pageIndex += 1
            ) {
              const page = yield* client.contacts.list({
                params: { organizationId },
                query:
                  after === undefined
                    ? { search: email }
                    : { after, search: email },
              });

              const match = findContactByEmail(page.contacts, email);

              if (match !== undefined) {
                existing = match;
                break;
              }

              if (page.next === null || page.next === after) {
                break;
              }

              after = page.next;
            }

            if (existing === undefined) {
              return yield* Effect.fail(
                testContactError(
                  "That email already exists, but Mailquilt couldn’t find it to subscribe."
                )
              );
            }

            if (existing.suppression !== null) {
              return yield* Effect.fail(
                testContactError(
                  "This email address is suppressed in this organization and can’t receive test emails. Remove the suppression or use another address."
                )
              );
            }

            if (existing.optedOutAt !== null) {
              return yield* Effect.fail(
                testContactError(
                  "This contact has opted out of emails from this organization and can’t be subscribed. Use another email address."
                )
              );
            }

            const result = yield* client.lists.addContacts({
              params: { listId: targetList.id, organizationId },
              payload: { contactIds: [existing.id] },
            });

            if (result.leftUnsubscribed > 0) {
              return yield* Effect.fail(
                testContactError(
                  `This contact previously unsubscribed from ${targetList.name}. Use another email address or pick a different list.`
                )
              );
            }

            if (result.leftPending > 0) {
              return yield* Effect.fail(
                testContactError(
                  `This contact is still pending confirmation on ${targetList.name}. Confirm their subscription or use another email address.`
                )
              );
            }

            if (targetList.doubleOptIn && result.added > 0) {
              return yield* Effect.fail(
                testContactError(
                  `Added ${existing.email} to ${targetList.name}, but they’re pending confirmation because it’s a double opt-in list. Confirm their subscription or pick a single opt-in list.`
                )
              );
            }

            return existing;
          })
        )
      )
  );

  return { contact, list: targetList };
};

/**
 * Idempotently creates or reuses a single-opt-in `"Test recipients"` List,
 * creates (or reuses) the Contact for `email`, and subscribes them immediately
 * so Step 4 completes and a test campaign can be sent right away.
 */
export const useAddTestContact = (organizationId: OrganizationId) => {
  const refresh = useRefreshAudience(organizationId);

  return useMutation({
    mutationFn: (input: { readonly email: string; readonly listId?: ListId }) =>
      addOrReuseTestContact(organizationId, input.email, input.listId),
    onError: (error) => {
      if (isApiErrorTag(error, TEST_CONTACT_ERROR_TAG)) {
        refresh();
      }
    },
    onSuccess: refresh,
  });
};

/** Subscribes Contacts to a List, leaving existing Subscriptions as they are. */
export const useAddToList = (organizationId: OrganizationId) => {
  const refresh = useRefreshAudience(organizationId);

  return useMutation({
    mutationFn: ({
      contactIds,
      listId,
    }: {
      readonly listId: ListId;
      readonly contactIds: readonly [ContactId, ...ContactId[]];
    }) =>
      callApi((client) =>
        client.lists.addContacts({
          params: { listId, organizationId },
          payload: { contactIds },
        })
      ),
    onSuccess: refresh,
  });
};

/** Resends the double opt-in confirmation email for a pending List Subscription. */
export const useResendListConfirmation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      contactId,
      listId,
    }: {
      readonly contactId: ContactId;
      readonly listId: ListId;
    }) =>
      callApi((client) =>
        client.lists.resendConfirmation({
          params: { contactId, listId, organizationId },
        })
      ),
    onError: (error, { contactId }) => {
      if (isApiErrorTag(error, "SubscriptionNotPending")) {
        void queryClient.invalidateQueries({
          queryKey: contactKey(organizationId, contactId),
        });
      }
    },
  });
};

/** Updates a Subscription's legal basis and optional CASL expiry timestamp. */
export const useUpdateSubscriptionConsent = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      consentExpiresAt,
      contactId,
      legalBasis,
      listId,
    }: {
      readonly consentExpiresAt?: DateTime.Utc | null | undefined;
      readonly contactId: ContactId;
      readonly legalBasis: ConsentLegalBasis;
      readonly listId: ListId;
    }) =>
      callApi((client) =>
        client.contacts.updateSubscriptionConsent({
          params: { contactId, listId, organizationId },
          payload:
            consentExpiresAt === undefined
              ? { legalBasis }
              : { consentExpiresAt, legalBasis },
        })
      ),
    onError: (error, { contactId }) => {
      if (
        isApiErrorTag(error, "SubscriptionNotSubscribed") ||
        isApiErrorTag(error, "SubscriptionNotFound")
      ) {
        void queryClient.invalidateQueries({
          queryKey: contactKey(organizationId, contactId),
        });
      }
    },
    onSuccess: async (updated, { contactId }) => {
      await updateQueryData<Contact | null>(
        queryClient,
        contactKey(organizationId, contactId),
        updated
      );
      void queryClient.invalidateQueries({
        queryKey: audienceKey(organizationId),
      });
    },
  });
};

/** Sends a cookieless HMAC-signed CASL implied-to-express re-confirmation email. */
export const useSendReconfirmation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      contactId,
      listId,
    }: {
      readonly contactId: ContactId;
      readonly listId: ListId;
    }) =>
      callApi((client) =>
        client.contacts.sendReconfirmation({
          params: { contactId, listId, organizationId },
        })
      ),
    onError: (error, { contactId }) => {
      if (isApiErrorTag(error, "PlanVolumeLimitReached")) {
        void invalidateAllBillingQueries(queryClient);
      }

      if (isApiErrorTag(error, "SendFailed")) {
        void queryClient.invalidateQueries({
          queryKey: audienceKey(organizationId),
        });
        invalidateSidebarCounts(queryClient, organizationId);
      }

      if (
        isApiErrorTag(error, "SubscriptionNotSubscribed") ||
        isApiErrorTag(error, "SubscriptionNotFound")
      ) {
        void queryClient.invalidateQueries({
          queryKey: contactKey(organizationId, contactId),
        });
      }
    },
  });
};

/**
 * One page of the Organization's Suppressions, newest first. While another
 * page loads, the last one stays in place.
 */
export const useSuppressionPage = (
  organizationId: OrganizationId,
  search: SuppressionSearch,
  options?: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly retryWhenFailed?: boolean;
    readonly staleTime?: number;
  }
) => {
  const baseOptions = {
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) =>
          client.suppressions.list({
            params: { organizationId },
            query: search,
          }),
        signal
      ),
    queryKey: [...suppressionsKey(organizationId), search],
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  };

  return useQuery(
    options?.retryWhenFailed === false
      ? { ...baseOptions, retry: false }
      : baseOptions
  );
};

const suppressAddresses = (
  organizationId: OrganizationId,
  emails: readonly [string, ...string[]]
) =>
  callApi((client) =>
    client.suppressions.add({ params: { organizationId }, payload: { emails } })
  );

/**
 * Suppresses one import's batch of up to 250 addresses, without asking for
 * the Suppressions again after each: the import does that once at the end.
 */
export const useSuppressBatch = (organizationId: OrganizationId) =>
  useMutation({
    mutationFn: (emails: readonly [string, ...string[]]) =>
      suppressAddresses(organizationId, emails),
  });

/** Asks for the Suppressions again, after some were added. */
export const useRefreshSuppressions = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return () => {
    void queryClient.invalidateQueries({
      queryKey: suppressionsKey(organizationId),
    });
    void queryClient.invalidateQueries({
      queryKey: contactsKey(organizationId),
    });
    invalidateSidebarCounts(queryClient, organizationId);
  };
};

/** Suppresses addresses typed or pasted in, up to 250. */
export const useSuppressAddresses = (organizationId: OrganizationId) => {
  const refresh = useRefreshSuppressions(organizationId);

  return useMutation({
    mutationFn: (emails: readonly [string, ...string[]]) =>
      suppressAddresses(organizationId, emails),
    onSuccess: refresh,
  });
};

/** Every Tag in the Organization, ordered by name, with its Contact count. */
export const useTags = (
  organizationId: OrganizationId,
  options?: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly staleTime?: number;
  }
) =>
  useQuery({
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.tags.list({ params: { organizationId } }),
        signal
      ),
    queryKey: tagsKey(organizationId),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  });

/** Creates a Tag on the Organization. */
export const useCreateTag = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (name: string) =>
      callApi((client) =>
        client.tags.create({ params: { organizationId }, payload: { name } })
      ),
    onSuccess: async (created) => {
      await updateQueryData<readonly Tag[]>(
        queryClient,
        tagsKey(organizationId),
        (cached) => {
          if (cached === undefined) {
            return cached;
          }

          if (cached.some((item) => item.id === created.id)) {
            return cached;
          }

          const sorted = [...cached, created];
          sorted.sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
          );

          return sorted;
        }
      );

      void queryClient.invalidateQueries({
        queryKey: tagsKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Renames a Tag on the Organization. */
export const useUpdateTag = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      name,
      tagId,
    }: {
      readonly name: string;
      readonly tagId: TagId;
    }) =>
      callApi((client) =>
        client.tags.update({
          params: { organizationId, tagId },
          payload: { name },
        })
      ),
    onSuccess: async (updated) => {
      await updateQueryData<readonly Tag[]>(
        queryClient,
        tagsKey(organizationId),
        (cached) => {
          if (cached === undefined) {
            return cached;
          }

          const next = cached.map((item) =>
            item.id === updated.id ? updated : item
          );

          next.sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
          );

          return next;
        }
      );

      void queryClient.invalidateQueries({
        queryKey: audienceKey(organizationId),
      });
    },
  });
};

/** Deletes a Tag from the Organization and detaches it from all Contacts. */
export const useDeleteTag = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (tagId: TagId) =>
      callApi((client) =>
        client.tags
          .remove({ params: { organizationId, tagId } })
          .pipe(Effect.catchTag("TagNotFound", () => Effect.void))
      ),
    onSuccess: async (_data, tagId) => {
      await updateQueryData<readonly Tag[]>(
        queryClient,
        tagsKey(organizationId),
        (cached) => cached?.filter((item) => item.id !== tagId)
      );

      void queryClient.invalidateQueries({
        queryKey: audienceKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Attaches an existing Tag to one Contact. */
export const useAttachTag = (organizationId: OrganizationId) => {
  const refresh = useRefreshAudience(organizationId);

  return useMutation({
    mutationFn: ({
      contactId,
      tagId,
    }: {
      readonly contactId: ContactId;
      readonly tagId: TagId;
    }) =>
      callApi((client) =>
        client.contacts.addTag({
          params: { contactId, organizationId, tagId },
        })
      ),
    onSuccess: refresh,
  });
};

/** Detaches a Tag from one Contact. */
export const useDetachTag = (organizationId: OrganizationId) => {
  const refresh = useRefreshAudience(organizationId);

  return useMutation({
    mutationFn: ({
      contactId,
      tagId,
    }: {
      readonly contactId: ContactId;
      readonly tagId: TagId;
    }) =>
      callApi((client) =>
        client.contacts.removeTag({
          params: { contactId, organizationId, tagId },
        })
      ),
    onSuccess: refresh,
  });
};

/** Attaches one or more Tags to up to 50 Contacts at once. */
export const useAttachTagsBulk = (organizationId: OrganizationId) => {
  const refresh = useRefreshAudience(organizationId);

  return useMutation({
    mutationFn: ({
      contactIds,
      tagIds,
    }: {
      readonly contactIds: readonly [ContactId, ...ContactId[]];
      readonly tagIds: readonly [TagId, ...TagId[]];
    }) =>
      callApi((client) =>
        client.contacts.attachTags({
          params: { organizationId },
          payload: { contactIds, tagIds },
        })
      ),
    onSuccess: refresh,
  });
};

/** Detaches one or more Tags from up to 50 Contacts at once. */
export const useDetachTagsBulk = (organizationId: OrganizationId) => {
  const refresh = useRefreshAudience(organizationId);

  return useMutation({
    mutationFn: ({
      contactIds,
      tagIds,
    }: {
      readonly contactIds: readonly [ContactId, ...ContactId[]];
      readonly tagIds: readonly [TagId, ...TagId[]];
    }) =>
      callApi((client) =>
        client.contacts.detachTags({
          params: { organizationId },
          payload: { contactIds, tagIds },
        })
      ),
    onSuccess: refresh,
  });
};

/** Removes a Suppression added by hand. One already gone counts as removed. */
export const useRemoveSuppression = (organizationId: OrganizationId) => {
  const refresh = useRefreshSuppressions(organizationId);

  return useMutation({
    mutationFn: (suppressionId: SuppressionId) =>
      callApi((client) =>
        client.suppressions
          .remove({ params: { organizationId, suppressionId } })
          .pipe(Effect.catchTag("SuppressionNotFound", () => Effect.void))
      ),
    onSuccess: refresh,
  });
};

/** Every saved Segment in the Organization, most recently updated first. */
export const useSegments = (
  organizationId: OrganizationId,
  options?: {
    readonly refetchOnWindowFocus?: boolean;
    readonly staleTime?: number;
  }
) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.segments.list({ params: { organizationId } }),
        signal
      ),
    queryKey: segmentsKey(organizationId),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  });

/** One saved Segment in the Organization, or `null` when it doesn't exist. */
export const useSegment = (
  organizationId: OrganizationId,
  segmentId: SegmentId
) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.segments
            .get({ params: { organizationId, segmentId } })
            .pipe(
              Effect.catchTag("SegmentNotFound", () => Effect.succeed(null))
            ),
        signal
      ),
    queryKey: segmentKey(organizationId, segmentId),
  });

/** Live preview of unsaved Segment rules (total matched, emailable count, and paged Contacts). */
export const useSegmentPreview = (
  organizationId: OrganizationId,
  definition: SegmentDefinition | undefined,
  cursor: { readonly after?: ContactId; readonly before?: ContactId },
  enabled = true
) =>
  useQuery({
    enabled: enabled && definition !== undefined,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => {
      if (definition === undefined) {
        throw new Error("Missing segment definition");
      }

      return callApi(
        (client) =>
          client.segments.preview({
            params: { organizationId },
            payload: { definition },
            query: cursor,
          }),
        signal
      );
    },
    queryKey: [...segmentPreviewKey(organizationId), definition, cursor],
  });

/** Creates a saved Segment. */
export const useCreateSegment = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: {
      readonly definition: SegmentDefinition;
      readonly name: string;
    }) =>
      callApi((client) =>
        client.segments.create({ params: { organizationId }, payload })
      ),
    onSuccess: async (created) => {
      await Promise.all([
        updateQueryData<Segment | null>(
          queryClient,
          segmentKey(organizationId, created.id),
          created
        ),
        updateQueryData<readonly Segment[]>(
          queryClient,
          segmentsKey(organizationId),
          (cached) =>
            cached === undefined
              ? cached
              : [created, ...cached.filter((item) => item.id !== created.id)]
        ),
      ]);

      void queryClient.invalidateQueries({
        queryKey: segmentsKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Replaces a saved Segment's name and rule definition. */
export const useUpdateSegment = (
  organizationId: OrganizationId,
  segmentId: SegmentId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: {
      readonly definition: SegmentDefinition;
      readonly name: string;
    }) =>
      callApi((client) =>
        client.segments.update({
          params: { organizationId, segmentId },
          payload,
        })
      ),
    onSuccess: async (updated) => {
      await Promise.all([
        updateQueryData<Segment | null>(
          queryClient,
          segmentKey(organizationId, segmentId),
          updated
        ),
        updateQueryData<readonly Segment[]>(
          queryClient,
          segmentsKey(organizationId),
          (cached) =>
            cached === undefined
              ? cached
              : [updated, ...cached.filter((item) => item.id !== updated.id)]
        ),
      ]);

      void queryClient.invalidateQueries({
        queryKey: segmentsKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "campaigns"],
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Hard-deletes a Segment unless active Campaigns still target or exclude it (`409 SegmentInUse`). */
export const useDeleteSegment = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (segmentId: SegmentId) =>
      callApi((client) =>
        client.segments.remove({ params: { organizationId, segmentId } })
      ),
    onSuccess: async (_data, segmentId) => {
      await updateQueryData<readonly Segment[]>(
        queryClient,
        segmentsKey(organizationId),
        (cached) => cached?.filter((item) => item.id !== segmentId)
      );

      queryClient.removeQueries({
        exact: true,
        queryKey: segmentKey(organizationId, segmentId),
      });

      void queryClient.invalidateQueries({
        queryKey: segmentsKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "campaigns"],
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Clones a Segment into another Organization and invalidates the destination cache. */
export const useCloneSegment = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      segmentId,
      targetOrganizationId,
    }: {
      readonly segmentId: SegmentId;
      readonly targetOrganizationId: OrganizationId;
    }) =>
      callApi((client) =>
        client.segments.clone({
          params: { organizationId, segmentId },
          payload: { targetOrganizationId },
        })
      ),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: segmentsKey(result.targetOrganizationId),
      });
      invalidateSidebarCounts(queryClient, result.targetOrganizationId);
    },
  });
};
