import { useBlocker } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ActionDialog } from "./action-dialog.tsx";

const ALWAYS_ALLOWED_PATHNAMES = new Set(["/sign-in"]);

export interface UnsavedChangesGuard {
  /** Lets the next programmatic route change skip the unsaved-changes prompt. */
  readonly allowNextNavigation: () => void;
  readonly isBlocked: boolean;
  readonly proceed: () => void;
  readonly reset: () => void;
}

/**
 * Blocks in-app route changes (different pathname) and browser unload when
 * `isDirty` is true. Call `allowNextNavigation()` right before intentional
 * redirects after save, create, or delete so the dialog never interrupts them.
 * Same-pathname search-param updates (for example tab switches) and redirects
 * to `/sign-in` are always allowed.
 */
export const useUnsavedChangesGuard = (isDirty: boolean) => {
  const isDirtyRef = useRef(isDirty);
  const bypassRef = useRef(false);

  useLayoutEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const shouldBlockFn = useCallback(
    ({
      current,
      next,
    }: {
      readonly current: { readonly pathname: string };
      readonly next: { readonly pathname: string };
    }) => {
      if (bypassRef.current) {
        bypassRef.current = false;

        return false;
      }

      if (!isDirtyRef.current) {
        return false;
      }

      if (current.pathname === next.pathname) {
        return false;
      }

      if (ALWAYS_ALLOWED_PATHNAMES.has(next.pathname)) {
        return false;
      }

      return true;
    },
    []
  );

  const enableBeforeUnload = useCallback(
    () => isDirtyRef.current && !bypassRef.current,
    []
  );

  const blocker = useBlocker({
    enableBeforeUnload,
    shouldBlockFn,
    withResolver: true,
  });

  const allowNextNavigation = useCallback(() => {
    bypassRef.current = true;
  }, []);

  const proceed = useCallback(() => {
    blocker.proceed?.();
  }, [blocker]);

  const reset = useCallback(() => {
    blocker.reset?.();
  }, [blocker]);

  return {
    allowNextNavigation,
    isBlocked: blocker.status === "blocked",
    proceed,
    reset,
  } satisfies UnsavedChangesGuard;
};

/**
 * Confirmation alert dialog paired with `useUnsavedChangesGuard`. Kept mounted
 * unconditionally so enter/exit animations and focus restoration run cleanly.
 */
export const UnsavedChangesDialog = ({
  guard,
}: {
  readonly guard: UnsavedChangesGuard;
}) => {
  const formId = useId();
  const dialogId = useId();
  const [opening, setOpening] = useState(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  const wasBlocked = useRef(false);

  useEffect(() => {
    if (guard.isBlocked && !wasBlocked.current) {
      const active = document.activeElement;
      returnFocus.current = active instanceof HTMLElement ? active : null;
    }

    wasBlocked.current = guard.isBlocked;
  }, [guard.isBlocked]);

  return (
    <ActionDialog
      actionLabel="Leave page"
      busy={false}
      description="You have unsaved changes. If you leave now, your edits will be lost."
      destructive
      dismissLabel="Stay"
      finalFocus={returnFocus}
      formId={formId}
      key={`${dialogId}${opening}`}
      onExited={() => setOpening((current) => current + 1)}
      onOpenChange={(open) => {
        if (!open) {
          guard.reset();
        }
      }}
      open={guard.isBlocked}
      title="Leave without saving?"
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          guard.proceed();
        }}
      />
    </ActionDialog>
  );
};
