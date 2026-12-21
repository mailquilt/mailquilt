import { useNavigate } from "@tanstack/react-router";
import type { NavigateOptions } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * Navigates once per destination. TanStack Router's built-in `<Navigate>` compares
 * its `props` object by identity inside `useLayoutEffect`, which loops synchronously
 * if a parent subscribing to router state (such as `useLocation()`) re-renders while
 * a lazy route chunk is still loading.
 */
export const Redirect = ({
  href,
  replace = true,
  search,
  to,
}: {
  readonly href?: string;
  readonly replace?: boolean;
  readonly search?: NavigateOptions["search"];
  readonly to?: NonNullable<NavigateOptions["to"]>;
}) => {
  const navigate = useNavigate();

  useEffect(() => {
    if (href !== undefined) {
      void navigate({ href, replace });

      return;
    }

    if (to === undefined) {
      return;
    }

    if (search === undefined) {
      void navigate({ replace, to });

      return;
    }

    void navigate({ replace, search, to });
  }, [href, navigate, replace, search, to]);

  return null;
};
