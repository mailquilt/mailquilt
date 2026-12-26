import type {
  ContactImportId,
  LiveImportListsRequest,
  LiveImportPullRequest,
  OrganizationId,
} from "@repo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { isApiErrorTag } from "../../api-errors.ts";
import { callApi, updateQueryData } from "../../api.ts";

const contactImportsPrefix = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "audience", "contact-imports"] as const;

const contactImportListPrefix = (organizationId: OrganizationId) =>
  [...contactImportsPrefix(organizationId), "list"] as const;

/** Discards a `pending_mapping` Contact import job and refreshes contact import queries. */
export const useDiscardContactImport = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (importId: ContactImportId) =>
      callApi((client) =>
        client.contactImports.discard({
          params: { importId, organizationId },
        })
      ),
    onError: (error) => {
      if (isApiErrorTag(error, "ContactImportNotStartable")) {
        void queryClient.invalidateQueries({
          queryKey: contactImportsPrefix(organizationId),
        });
      }
    },
    onSuccess: (_data, importId) => {
      const prefix = contactImportsPrefix(organizationId);

      queryClient.removeQueries({
        exact: true,
        queryKey: [...prefix, importId],
      });

      void queryClient.invalidateQueries({
        queryKey: prefix,
      });
    },
  });
};

/** Discovers remote audiences, forms, tags, or lists with ephemeral credentials. */
export const useListLiveImportSources = (organizationId: OrganizationId) =>
  useMutation({
    mutationFn: (payload: LiveImportListsRequest) =>
      callApi((client) =>
        client.contactImports.liveLists({
          params: { organizationId },
          payload,
        })
      ),
  });

/** Pulls contacts from a remote Mailchimp, Kit, or listmonk source into a staged Contact import. */
export const usePullLiveContactImport = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: LiveImportPullRequest) =>
      callApi((client) =>
        client.contactImports.livePull({
          params: { organizationId },
          payload,
        })
      ),
    onSuccess: (staged) => {
      void updateQueryData(
        queryClient,
        [...contactImportsPrefix(organizationId), staged.id],
        staged
      );
      void queryClient.invalidateQueries({
        queryKey: contactImportListPrefix(organizationId),
      });
    },
  });
};
