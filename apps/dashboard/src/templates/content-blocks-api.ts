import type {
  ContentBlock,
  ContentBlockCategory,
  ContentBlockId,
  ContentBlockInputValue,
  OrganizationId,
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
