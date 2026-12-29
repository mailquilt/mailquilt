import { UNCONFIGURED_AI_WRITING_STATUS } from "@repo/domain";
import type {
  AiWritingIntegrationStatus,
  AiWritingProvider,
  OrganizationId,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect, Redacted } from "effect";

import { callApi, updateQueryData } from "../api.ts";

const aiWritingIntegrationKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "integrations", "ai-writing"] as const;

/** Reads non-secret AI writing assistant status for an Organization. */
export const useAiWritingIntegration = (
  organizationId: OrganizationId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.integrations.getAiWriting({
            params: { organizationId },
          }),
        signal
      ),
    queryKey: aiWritingIntegrationKey(organizationId),
    retry: false,
    staleTime: 60_000,
  });

interface SaveAiWritingPayload {
  apiKey?: Redacted.Redacted<string>;
  baseUrl?: string | null;
  enabled?: boolean;
  model: string;
  provider: AiWritingProvider;
  verify?: boolean;
}

/** Saves, updates, or rotates an Organization's AI writing integration (admin+). */
export const useSaveAiWritingIntegration = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const queryKey = aiWritingIntegrationKey(organizationId);

  return useMutation({
    mutationFn: ({
      apiKey,
      baseUrl,
      enabled,
      model,
      provider,
      verify,
    }: {
      readonly apiKey?: string | undefined;
      readonly baseUrl?: string | null | undefined;
      readonly enabled?: boolean | undefined;
      readonly model: string;
      readonly provider: AiWritingProvider;
      readonly verify?: boolean | undefined;
    }) => {
      const payload: SaveAiWritingPayload = { model, provider };

      if (apiKey !== undefined) {
        payload.apiKey = Redacted.make(apiKey);
      }

      if (baseUrl !== undefined) {
        payload.baseUrl = baseUrl;
      }

      if (enabled !== undefined) {
        payload.enabled = enabled;
      }

      if (verify !== undefined) {
        payload.verify = verify;
      }

      return callApi((client) =>
        client.integrations.saveAiWriting({
          params: { organizationId },
          payload,
        })
      );
    },
    onSuccess: async (saved) => {
      await updateQueryData<AiWritingIntegrationStatus>(
        queryClient,
        queryKey,
        saved
      );
    },
  });
};

interface TestAiWritingPayload {
  apiKey?: Redacted.Redacted<string>;
  baseUrl?: string | null;
  model?: string;
  provider?: AiWritingProvider;
}

/** Runs a live connectivity test against the stored or candidate AI writing config (admin+). */
export const useTestAiWritingIntegration = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const queryKey = aiWritingIntegrationKey(organizationId);

  return useMutation({
    mutationFn: ({
      apiKey,
      baseUrl,
      model,
      provider,
    }: {
      readonly apiKey?: string | undefined;
      readonly baseUrl?: string | null | undefined;
      readonly model?: string | undefined;
      readonly provider?: AiWritingProvider | undefined;
    }) => {
      const payload: TestAiWritingPayload = {};

      if (apiKey !== undefined) {
        payload.apiKey = Redacted.make(apiKey);
      }

      if (baseUrl !== undefined) {
        payload.baseUrl = baseUrl;
      }

      if (model !== undefined) {
        payload.model = model;
      }

      if (provider !== undefined) {
        payload.provider = provider;
      }

      return callApi((client) =>
        client.integrations.testAiWriting({
          params: { organizationId },
          payload,
        })
      );
    },
    onSuccess: async (result, variables) => {
      if (
        variables.apiKey === undefined &&
        variables.provider === undefined &&
        variables.model === undefined &&
        variables.baseUrl === undefined
      ) {
        await updateQueryData<AiWritingIntegrationStatus>(
          queryClient,
          queryKey,
          (previous) =>
            previous === undefined || !previous.configured
              ? previous
              : {
                  ...previous,
                  lastVerifiedAt: result.verifiedAt,
                }
        );
      }
    },
  });
};

/** Deletes the Organization's AI writing integration and sealed API key (admin+). */
export const useRemoveAiWritingIntegration = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();
  const queryKey = aiWritingIntegrationKey(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.integrations
          .removeAiWriting({
            params: { organizationId },
          })
          .pipe(Effect.catchTag("AiWritingNotConfigured", () => Effect.void))
      ),
    onSuccess: async () => {
      await updateQueryData<AiWritingIntegrationStatus>(
        queryClient,
        queryKey,
        UNCONFIGURED_AI_WRITING_STATUS
      );
    },
  });
};
