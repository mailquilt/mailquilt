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
  replace = true,
  to,
}: {
  readonly replace?: boolean;
  readonly to: NonNullable<NavigateOptions["to"]>;
}) => {
  const navigate = useNavigate();

  useEffect(() => {
    void navigate({ replace, to });
  }, [navigate, replace, to]);

  return null;
};
