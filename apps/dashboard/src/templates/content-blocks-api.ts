import { MAX_LINK_CHECK_URL_LENGTH, MAX_LINK_CHECK_URLS } from "@repo/domain";
import type {
  ContentBlock,
  ContentBlockCategory,
  ContentBlockId,
  ContentBlockInputValue,
  LinkCheckItemResultValue,
  OrganizationId,
  SyncContentBlockInputValue,
  SyncContentBlockResult,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect } from "effect";

import { callApi } from "../api.ts";

const contentBlocksKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "content-blocks"] as const;

/** Lists an Organization's Saved Reusable Content Blocks (up to 100), newest first. */
export const useContentBlocks = (
  organizationId: OrganizationId,
  options?: {
    readonly category?: ContentBlockCategory;
    readonly enabled?: boolean;
  }
) =>
  useQuery({
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.contentBlocks.list({
            params: { organizationId },
            query:
              options?.category === undefined
                ? {}
                : { category: options.category },
          }),
        signal
      ),
    queryKey:
      options?.category === undefined
        ? contentBlocksKey(organizationId)
        : [...contentBlocksKey(organizationId), options.category],
  });

/** Creates a Saved Content Block in the Organization. */
export const useCreateContentBlock = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: ContentBlockInputValue) =>
      callApi((client) =>
        client.contentBlocks.create({ params: { organizationId }, payload })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: contentBlocksKey(organizationId),
      });
    },
  });
};

/** Updates an existing Saved Content Block in the Organization. */
export const useUpdateContentBlock = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      blockId,
      payload,
    }: {
      readonly blockId: ContentBlockId;
      readonly payload: ContentBlockInputValue;
    }) =>
      callApi((client) =>
        client.contentBlocks.update({
          params: { blockId, organizationId },
          payload,
        })
      ),
    onSuccess: (_updated: ContentBlock) => {
      void queryClient.invalidateQueries({
        queryKey: contentBlocksKey(organizationId),
      });
    },
  });
};

/** Deletes a Saved Content Block from the Organization. */
export const useDeleteContentBlock = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (blockId: ContentBlockId) =>
      callApi((client) =>
        client.contentBlocks
          .remove({ params: { blockId, organizationId } })
          .pipe(Effect.catchTag("ContentBlockNotFound", () => Effect.void))
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: contentBlocksKey(organizationId),
      });
    },
  });
};

/** Fetches draft Campaigns and draft Templates referencing a synced visual block. */
export const useSyncedBlockUsage = (
  organizationId: OrganizationId,
  blockId: ContentBlockId | null,
  options?: { readonly enabled?: boolean }
) =>
  useQuery({
    enabled: blockId !== null && (options?.enabled ?? true),
    queryFn: ({ signal }) => {
      if (blockId === null) {
        return Promise.reject(new Error("Missing content block ID."));
      }

      return callApi(
        (client) =>
          client.contentBlocks.usage({
            params: { blockId, organizationId },
          }),
        signal
      );
    },
    queryKey: [...contentBlocksKey(organizationId), "usage", blockId ?? "none"],
    staleTime: 0,
  });

/** Updates a synced visual block and propagates it across matching drafts. */
export const useSyncVisualContentBlock = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      blockId,
      payload,
    }: {
      readonly blockId: ContentBlockId;
      readonly payload: SyncContentBlockInputValue;
    }) =>
      callApi((client) =>
        client.contentBlocks.sync({
          params: { blockId, organizationId },
          payload,
        })
      ),
    onSuccess: (_result: SyncContentBlockResult) => {
      void queryClient.invalidateQueries({
        queryKey: contentBlocksKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "campaigns"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "templates"],
      });
    },
  });
};

/**
 * Verifies external `http://`/`https://` links server-side for Check Mode,
 * deduplicating and chunking requests in batches of `MAX_LINK_CHECK_URLS` (25)
 * so newsletters with more than 25 links never fail validation.
 */
export const checkOrganizationLinks = async (
  organizationId: OrganizationId,
  urls: readonly string[],
  signal?: AbortSignal
) => {
  if (urls.length === 0) {
    return [];
  }

  const results: LinkCheckItemResultValue[] = [];
  const validUnique: string[] = [];
  const seen = new Set<string>();

  for (const rawUrl of urls) {
    const trimmed = rawUrl.trim();

    if (seen.has(trimmed)) {
      continue;
    }

    seen.add(trimmed);

    if (trimmed === "" || trimmed.includes("\0")) {
      results.push({ ok: false, reason: "Invalid link URL.", url: rawUrl });
      continue;
    }

    if (trimmed.length > MAX_LINK_CHECK_URL_LENGTH) {
      results.push({
        ok: false,
        reason: `URL must stay under ${MAX_LINK_CHECK_URL_LENGTH} characters.`,
        url: rawUrl,
      });
      continue;
    }

    validUnique.push(trimmed);
  }

  const batches: readonly (readonly string[])[] = Array.from(
    { length: Math.ceil(validUnique.length / MAX_LINK_CHECK_URLS) },
    (_, idx) =>
      validUnique.slice(
        idx * MAX_LINK_CHECK_URLS,
        (idx + 1) * MAX_LINK_CHECK_URLS
      )
  );

  const batchedResults = await Effect.runPromise(
    Effect.forEach(
      batches,
      (batch) =>
        Effect.tryPromise({
          catch: (cause) =>
            cause instanceof Error ? cause : new Error(String(cause)),
          try: async () => {
            if (signal?.aborted) {
              throw new DOMException("Link check aborted", "AbortError");
            }

            const response = await callApi(
              (client) =>
                client.templates.checkLinks({
                  params: { organizationId },
                  payload: { urls: batch },
                }),
              signal
            );

            return response.results;
          },
        }),
      { concurrency: 1 }
    )
  );

  for (const batchItems of batchedResults) {
    results.push(...batchItems);
  }

  return results;
};
