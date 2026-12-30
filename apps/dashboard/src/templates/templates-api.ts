import type {
  MediaItem,
  MediaListQuery,
  MediaListResult,
} from "@mailquilt/editor";
import type {
  OrganizationId,
  PublishTemplateRequest,
  RollbackTemplateVersionRequest,
  Template,
  TemplateDraft,
  TemplateId,
  TemplateImportRequest,
  TemplateImportResult,
  TemplateSummary,
  TemplateUpdateDraft,
  TemplateVersionId,
} from "@repo/domain";
import {
  ImageIdSchema,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_FILENAME_LENGTH,
  SignInRequired,
} from "@repo/domain";
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Effect, Option, Schema, Stream } from "effect";

import { matchApiError } from "../api-errors.ts";
import { callApi, updateQueryData } from "../api.ts";
import { notifySignInRequired } from "../auth/auth-client.ts";
import { invalidateSidebarCounts } from "../organizations/sidebar-counts-api.ts";
import { invalidateTemplateProofing } from "../proofing/proofing-api.ts";
import type { TemplateSearch } from "./template-search.ts";

const templatesKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "templates"] as const;

const pagesKey = (organizationId: OrganizationId) =>
  [...templatesKey(organizationId), "pages"] as const;

const allTemplatesKey = (organizationId: OrganizationId) =>
  [...templatesKey(organizationId), "all-summaries"] as const;

const templateKey = (organizationId: OrganizationId, templateId: TemplateId) =>
  [...templatesKey(organizationId), "one", templateId] as const;

const templateVersionsKey = (
  organizationId: OrganizationId,
  templateId: TemplateId
) => [...templatesKey(organizationId), "versions", templateId] as const;

const MAX_TEMPLATE_LOOKUP_PAGES = 20;

/** Fetches paginated template summaries with cycle and max-page guards. */
export const fetchAllTemplates = async (
  organizationId: OrganizationId,
  signal: AbortSignal
) => {
  const seenCursors = new Set<TemplateId>();
  const collected: TemplateSummary[] = [];
  let after: TemplateId | undefined;

  for (
    let pageIndex = 0;
    pageIndex < MAX_TEMPLATE_LOOKUP_PAGES;
    pageIndex += 1
  ) {
    if (signal.aborted) {
      return collected;
    }

    const query = after === undefined ? {} : { after };

    // oxlint-disable-next-line no-await-in-loop -- cursor pagination fetches each page sequentially using the previous cursor.
    const page = await callApi(
      (client) => client.templates.list({ params: { organizationId }, query }),
      signal
    );

    collected.push(...page.templates);

    if (
      signal.aborted ||
      page.next === null ||
      page.templates.length === 0 ||
      seenCursors.has(page.next)
    ) {
      return collected;
    }

    seenCursors.add(page.next);
    after = page.next;
  }

  return collected;
};

/** Fetches all template summaries across pages (capped for safety) for lookup maps and filters. */
export const useAllTemplates = (organizationId: OrganizationId) =>
  useQuery({
    queryFn: ({ signal }) => fetchAllTemplates(organizationId, signal),
    queryKey: allTemplatesKey(organizationId),
  });

/** One page of an Organization's Templates, newest first (ADR 0008). */
export const useTemplatePage = (
  organizationId: OrganizationId,
  search: TemplateSearch,
  options?: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly staleTime?: number;
  }
) =>
  useQuery({
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.templates.list({ params: { organizationId }, query: search }),
        signal
      ),
    queryKey: [...pagesKey(organizationId), search],
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  });

const fetchTemplate = (
  organizationId: OrganizationId,
  templateId: TemplateId,
  signal: AbortSignal
) =>
  callApi(
    (client) =>
      client.templates
        .get({ params: { organizationId, templateId } })
        .pipe(Effect.catchTag("TemplateNotFound", () => Effect.succeed(null))),
    signal
  );

/** Shared query options for one Template, or `null` when missing. */
export const templateQueryOptions = (
  organizationId: OrganizationId,
  templateId: TemplateId
) =>
  queryOptions({
    queryFn: ({ signal }) => fetchTemplate(organizationId, templateId, signal),
    queryKey: templateKey(organizationId, templateId),
  });

/** One Template, or `null` when the Organization has no such Template. */
export const useTemplate = (
  organizationId: OrganizationId,
  templateId: TemplateId | undefined
) =>
  useQuery({
    enabled: templateId !== undefined,
    queryFn: ({ signal }) =>
      templateId === undefined
        ? Promise.resolve(null)
        : fetchTemplate(organizationId, templateId, signal),
    queryKey:
      templateId === undefined
        ? [...templatesKey(organizationId), "none"]
        : templateKey(organizationId, templateId),
  });

/** Creates a Template in the Organization and updates the query cache. */
export const useCreateTemplate = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: typeof TemplateDraft.Type) =>
      callApi((client) =>
        client.templates.create({ params: { organizationId }, payload })
      ),
    onSuccess: async (created: Template) => {
      await updateQueryData(
        queryClient,
        templateKey(organizationId, created.id),
        created
      );
      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: allTemplatesKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Imports an HTML or MJML Template (dry-run or save) and updates the query cache on save. */
export const useImportTemplate = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: typeof TemplateImportRequest.Type) =>
      callApi((client) =>
        client.templates.import({ params: { organizationId }, payload })
      ),
    onSuccess: async (result: TemplateImportResult) => {
      if (result.template === null) {
        return;
      }

      await updateQueryData(
        queryClient,
        templateKey(organizationId, result.template.id),
        result.template
      );
      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: allTemplatesKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Updates a Template in the Organization and updates the query cache. */
export const useUpdateTemplate = (
  organizationId: OrganizationId,
  templateId: TemplateId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: typeof TemplateUpdateDraft.Type) =>
      callApi((client) =>
        client.templates.update({
          params: { organizationId, templateId },
          payload,
        })
      ),
    onSuccess: async (updated: Template) => {
      await updateQueryData(
        queryClient,
        templateKey(organizationId, updated.id),
        updated
      );
      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: allTemplatesKey(organizationId),
      });
      invalidateTemplateProofing(queryClient, organizationId, updated.id);
    },
  });
};

/** Lists one page of immutable published versions for a Template, newest first. */
export const useTemplateVersions = (
  organizationId: OrganizationId,
  templateId: TemplateId,
  query: {
    readonly after?: TemplateVersionId;
    readonly before?: TemplateVersionId;
  },
  options?: { readonly enabled?: boolean }
) =>
  useQuery({
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.templates.listVersions({
            params: { organizationId, templateId },
            query,
          }),
        signal
      ),
    queryKey: [...templateVersionsKey(organizationId, templateId), query],
  });

/** Publishes a Template's current draft into a new immutable version. */
export const usePublishTemplate = (
  organizationId: OrganizationId,
  templateId: TemplateId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: typeof PublishTemplateRequest.Type) =>
      callApi((client) =>
        client.templates.publish({
          params: { organizationId, templateId },
          payload,
        })
      ),
    onSuccess: async (published: Template) => {
      await updateQueryData(
        queryClient,
        templateKey(organizationId, published.id),
        published
      );
      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: allTemplatesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: templateVersionsKey(organizationId, published.id),
      });
    },
  });
};

/** Rolls a Template back to a historical immutable published version. */
export const useRollbackTemplateVersion = (
  organizationId: OrganizationId,
  templateId: TemplateId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      payload,
      versionId,
    }: {
      readonly payload: typeof RollbackTemplateVersionRequest.Type;
      readonly versionId: TemplateVersionId;
    }) =>
      callApi((client) =>
        client.templates.rollback({
          params: { organizationId, templateId, versionId },
          payload,
        })
      ),
    onSuccess: async (updated: Template) => {
      await updateQueryData(
        queryClient,
        templateKey(organizationId, updated.id),
        updated
      );
      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: allTemplatesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: templateVersionsKey(organizationId, updated.id),
      });
      invalidateTemplateProofing(queryClient, organizationId, updated.id);
    },
  });
};

/** Clones a Template into another Organization and invalidates the destination cache. */
export const useCloneTemplate = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      targetOrganizationId,
      templateId,
    }: {
      readonly targetOrganizationId: OrganizationId;
      readonly templateId: TemplateId;
    }) =>
      callApi((client) =>
        client.templates.clone({
          params: { organizationId, templateId },
          payload: { targetOrganizationId },
        })
      ),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({
        queryKey: pagesKey(result.targetOrganizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: allTemplatesKey(result.targetOrganizationId),
      });
      invalidateSidebarCounts(queryClient, result.targetOrganizationId);
    },
  });
};

/**
 * Deletes a Template in the Organization and invalidates the list cache.
 * One someone else already deleted counts as deleted.
 */
export const useDeleteTemplate = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (templateId: TemplateId) =>
      callApi((client) =>
        client.templates
          .remove({ params: { organizationId, templateId } })
          .pipe(Effect.catchTag("TemplateNotFound", () => Effect.void))
      ),
    onSuccess: (_data, templateId) => {
      queryClient.removeQueries({
        queryKey: templateKey(organizationId, templateId),
      });
      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: allTemplatesKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

const imageUploadErrorMessage = (error: Error | null) => {
  if (error === null) {
    return "Couldn’t upload that image. Try again.";
  }

  return matchApiError(error, {
    fallback: "Couldn’t upload that image. Try again.",
    overrides: {
      InvalidImageFile: (failure) => {
        const detail = "detail" in failure ? String(failure.detail) : "";

        return detail === ""
          ? "Only PNG, JPEG, GIF, and WebP images up to 5 MB are supported."
          : detail;
      },
      RateLimited: "Too many uploads right now. Wait a moment and try again.",
      SignInRequired: "Your session expired. Sign in again to upload images.",
      StorageUnavailable:
        "Image storage isn’t available right now. Ask your instance admin to check image storage settings.",
    },
  });
};

/**
 * Uploads an image from the email editor to the Organization's image store
 * and returns its hosted URL. Rejects with a human-readable `Error` so the
 * editor displays a clear message without leaking internal storage details.
 */
export const uploadEditorImage = async (
  organizationId: OrganizationId,
  file: File,
  options: { readonly signal?: AbortSignal } = {}
) => {
  if (file.size === 0) {
    throw new Error("The selected image file is empty.");
  }

  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("Image exceeds the 5 MB limit.");
  }

  const trimmedName = file.name.trim();

  const filename =
    trimmedName === ""
      ? undefined
      : trimmedName.slice(0, MAX_IMAGE_FILENAME_LENGTH);

  const buffer = await file.arrayBuffer();

  try {
    const uploaded = await callApi(
      (client) =>
        client.images.upload({
          params: { organizationId },
          payload: Stream.make(new Uint8Array(buffer)),
          query: filename === undefined ? {} : { filename },
        }),
      options.signal
    );

    return { url: uploaded.url } satisfies { readonly url: string };
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }

    if (error instanceof SignInRequired) {
      notifySignInRequired();
    }

    throw new Error(
      imageUploadErrorMessage(error instanceof Error ? error : null),
      { cause: error }
    );
  }
};

const decodeImageId = Schema.decodeUnknownOption(ImageIdSchema);

const MAX_MEDIA_SEARCH_PAGES = 20;

const mediaListErrorMessage = (error: Error | null) => {
  if (error === null) {
    return "Couldn’t load uploaded images. Try again.";
  }

  return matchApiError(error, {
    fallback: "Couldn’t load uploaded images. Try again.",
    overrides: {
      RateLimited: "Too many requests right now. Wait a moment and try again.",
      SignInRequired: "Your session expired. Sign in again to browse images.",
    },
  });
};

interface FetchEditorImagePageInput {
  readonly cursor: string | undefined;
  readonly needle: string;
  readonly organizationId: OrganizationId;
  readonly remainingPages: number;
  readonly signal: AbortSignal;
}

type FetchEditorImagePage = (
  input: FetchEditorImagePageInput
) => Promise<MediaListResult>;

const abortErrorFor = (signal: AbortSignal) =>
  signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted.", "AbortError");

const fetchEditorImagePage: FetchEditorImagePage = async ({
  cursor,
  needle,
  organizationId,
  remainingPages,
  signal,
}) => {
  if (signal.aborted) {
    throw abortErrorFor(signal);
  }

  let after: typeof ImageIdSchema.Type | undefined;

  if (cursor !== undefined) {
    const parsedCursor = decodeImageId(cursor);

    if (Option.isNone(parsedCursor)) {
      return {
        items: [],
        nextCursor: null,
      } satisfies MediaListResult;
    }

    after = parsedCursor.value;
  }

  const page = await callApi(
    (client) =>
      client.images.list({
        params: { organizationId },
        query: after === undefined ? {} : { after },
      }),
    signal
  );

  const items: MediaItem[] = [];

  for (const image of page.items) {
    if (needle === "" || image.filename.toLowerCase().includes(needle)) {
      items.push({
        id: image.id,
        mimeType: image.contentType,
        name: image.filename,
        sizeBytes: image.byteSize,
        thumbnailUrl: image.url,
        url: image.url,
      });
    }
  }

  if (
    needle !== "" &&
    items.length === 0 &&
    page.next !== null &&
    remainingPages > 1
  ) {
    return fetchEditorImagePage({
      cursor: page.next,
      needle,
      organizationId,
      remainingPages: remainingPages - 1,
      signal,
    });
  }

  return {
    items,
    nextCursor: needle !== "" && items.length === 0 ? null : page.next,
  } satisfies MediaListResult;
};

/**
 * Lists uploaded images for the email editor's built-in Media Library modal,
 * paging by cursor through the Organization's image store.
 */
export const listEditorImages = async (
  organizationId: OrganizationId,
  query: MediaListQuery
) => {
  const { cursor, query: searchText, signal } = query;
  const needle = searchText?.trim().toLowerCase() ?? "";

  try {
    return await fetchEditorImagePage({
      cursor,
      needle,
      organizationId,
      remainingPages: MAX_MEDIA_SEARCH_PAGES,
      signal,
    });
  } catch (error) {
    if (signal.aborted) {
      throw abortErrorFor(signal);
    }

    if (error instanceof SignInRequired) {
      notifySignInRequired();
    }

    throw new Error(
      mediaListErrorMessage(error instanceof Error ? error : null),
      { cause: error }
    );
  }
};
