import type { ContactImportId, OrganizationId } from "@repo/domain";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { isApiErrorTag } from "../../api-errors.ts";
import { callApi } from "../../api.ts";

const contactImportsPrefix = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "audience", "contact-imports"] as const;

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
