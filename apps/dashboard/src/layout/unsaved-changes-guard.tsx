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

type LeaveGuardHandler = (onProceed: () => void) => boolean;

const activeLeaveGuards = new Set<LeaveGuardHandler>();

/**
 * Asks any active dirty unsaved-changes guard to confirm before running an
 * action that unmounts the current view without a route change (such as
 * switching organizations). Runs `onProceed` immediately when clean.
 */
export const requestLeaveWithUnsavedChanges = (onProceed: () => void) => {
  for (const handler of activeLeaveGuards) {
    if (handler(onProceed)) {
      return;
    }
  }

  onProceed();
};

export interface UnsavedChangesGuard {
  /** Lets the next programmatic route change skip the unsaved-changes prompt. */
  readonly allowNextNavigation: () => void;
  readonly isBlocked: boolean;
  readonly proceed: () => void;
  readonly reset: () => void;
  readonly returnFocus: React.RefObject<HTMLElement | null>;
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
  const returnFocus = useRef<HTMLElement | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const [pendingActionOpen, setPendingActionOpen] = useState(false);

  useLayoutEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const captureReturnFocus = useCallback(() => {
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement ? active : null;
  }, []);

  useEffect(() => {
    const handler: LeaveGuardHandler = (onProceed) => {
      if (bypassRef.current || !isDirtyRef.current) {
        return false;
      }

      captureReturnFocus();
      pendingActionRef.current = onProceed;
      setPendingActionOpen(true);

      return true;
    };

    activeLeaveGuards.add(handler);

    return () => {
      activeLeaveGuards.delete(handler);
    };
  }, [captureReturnFocus]);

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

      captureReturnFocus();

      return true;
    },
    [captureReturnFocus]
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
    const action = pendingActionRef.current;

    if (action !== null) {
      pendingActionRef.current = null;
      setPendingActionOpen(false);
      allowNextNavigation();
      action();

      return;
    }

    blocker.proceed?.();
  }, [allowNextNavigation, blocker]);

  const reset = useCallback(() => {
    if (pendingActionRef.current !== null) {
      pendingActionRef.current = null;
      setPendingActionOpen(false);

      return;
    }

    blocker.reset?.();
  }, [blocker]);

  return {
    allowNextNavigation,
    isBlocked: blocker.status === "blocked" || pendingActionOpen,
    proceed,
    reset,
    returnFocus,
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

  return (
    <ActionDialog
      actionLabel="Leave page"
      busy={false}
      description="You have unsaved changes. If you leave now, your edits will be lost."
      destructive
      dismissLabel="Stay"
      finalFocus={guard.returnFocus}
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
