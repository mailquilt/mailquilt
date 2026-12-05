import type {
  CampaignFromTemplateDraft,
  OrganizationId,
  Template,
  TemplateDraft,
  TemplateId,
} from "@repo/domain";
import { MAX_IMAGE_BYTES, MAX_IMAGE_FILENAME_LENGTH } from "@repo/domain";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Effect, Predicate, Stream } from "effect";

import { callApi } from "../api.ts";
import { notifySignInRequired } from "../auth/auth-client.ts";
import type { TemplateSearch } from "./template-search.ts";

const templatesKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "templates"] as const;

const pagesKey = (organizationId: OrganizationId) =>
  [...templatesKey(organizationId), "pages"] as const;

const templateKey = (organizationId: OrganizationId, templateId: TemplateId) =>
  [...templatesKey(organizationId), "one", templateId] as const;

/** One page of an Organization's Templates, newest first (ADR 0008). */
export const useTemplatePage = (
  organizationId: OrganizationId,
  search: TemplateSearch,
  options?: {
    readonly refetchOnWindowFocus?: boolean;
    readonly staleTime?: number;
  }
) =>
  useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.templates.list({ params: { organizationId }, query: search }),
        signal
      ),
    queryKey: [...pagesKey(organizationId), search],
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime ?? 0,
  });

/** One Template, or `null` when the Organization has no such Template. */
export const useTemplate = (
  organizationId: OrganizationId,
  templateId: TemplateId | undefined
) =>
  useQuery({
    enabled: templateId !== undefined,
    queryFn: ({ signal }) => {
      if (templateId === undefined) {
        return Promise.resolve(null);
      }

      return callApi(
        (client) =>
          client.templates
            .get({ params: { organizationId, templateId } })
            .pipe(
              Effect.catchTag("TemplateNotFound", () => Effect.succeed(null))
            ),
        signal
      );
    },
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
    onSuccess: (created: Template) => {
      queryClient.setQueryData(
        templateKey(organizationId, created.id),
        created
      );
      queryClient.invalidateQueries({ queryKey: pagesKey(organizationId) });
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
    mutationFn: (payload: typeof TemplateDraft.Type) =>
      callApi((client) =>
        client.templates.update({
          params: { organizationId, templateId },
          payload,
        })
      ),
    onSuccess: (updated: Template) => {
      queryClient.setQueryData(
        templateKey(organizationId, updated.id),
        updated
      );
      queryClient.invalidateQueries({ queryKey: pagesKey(organizationId) });
    },
  });
};

/** Deletes a Template in the Organization and invalidates the list cache. */
export const useDeleteTemplate = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (templateId: TemplateId) =>
      callApi((client) =>
        client.templates.remove({ params: { organizationId, templateId } })
      ),
    onSuccess: (_data, templateId) => {
      queryClient.removeQueries({
        queryKey: templateKey(organizationId, templateId),
      });
      queryClient.invalidateQueries({ queryKey: pagesKey(organizationId) });
    },
  });
};

/** Creates a draft Campaign by copying a Template's content. */
export const useCreateCampaignFromTemplate = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      payload,
      templateId,
    }: {
      readonly templateId: TemplateId;
      readonly payload: typeof CampaignFromTemplateDraft.Type;
    }) =>
      callApi((client) =>
        client.templates.createCampaign({
          params: { organizationId, templateId },
          payload,
        })
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "campaigns"],
      });
    },
  });
};

const imageUploadErrorMessage = (error: Error | null) => {
  if (error === null) {
    return "Couldn’t upload that image. Try again.";
  }

  if (Predicate.isTagged(error, "InvalidImageFile")) {
    const detail = "detail" in error ? String(error.detail) : "";

    return detail === ""
      ? "Only PNG, JPEG, GIF, and WebP images up to 5 MB are supported."
      : detail;
  }

  if (Predicate.isTagged(error, "StorageUnavailable")) {
    return "Image storage isn’t available right now. Ask your instance admin to check object storage settings.";
  }

  if (Predicate.isTagged(error, "RateLimited")) {
    return "Too many uploads right now. Wait a moment and try again.";
  }

  if (Predicate.isTagged(error, "SignInRequired")) {
    return "Your session expired. Sign in again to upload images.";
  }

  return "Couldn’t upload that image. Try again.";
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

    if (error instanceof Error && Predicate.isTagged(error, "SignInRequired")) {
      notifySignInRequired();
    }

    throw new Error(
      imageUploadErrorMessage(error instanceof Error ? error : null),
      { cause: error }
    );
  }
};
