import type { OrganizationId } from "@repo/domain";
import { deepEqual } from "@tanstack/react-router";
import { useEffect, useState } from "react";

/**
 * Holds back Organization-scoped URL search params on the render where the
 * active Organization changes, returning the sanitized search synchronously so
 * no cross-Organization query fires while `navigate({ replace: true, search })`
 * cleans the URL.
 */
export const useOrganizationScopedSearch = <T extends object>({
  navigate,
  organizationId,
  sanitize,
  search,
}: {
  readonly organizationId: OrganizationId | undefined;
  readonly search: T;
  readonly sanitize: (search: T) => T;
  readonly navigate: (options: {
    replace: true;
    search: T;
  }) => void | Promise<void>;
}) => {
  const [shownFor, setShownFor] = useState(organizationId);
  const organizationChanged = shownFor !== organizationId;
  const sanitized = sanitize(search);
  const isClean = deepEqual(search, sanitized);

  if (organizationChanged && isClean) {
    setShownFor(organizationId);
  }

  useEffect(() => {
    if (organizationChanged && !isClean) {
      void navigate({ replace: true, search: sanitized });
    }
  }, [isClean, navigate, organizationChanged, sanitized]);

  return organizationChanged ? sanitized : search;
};
