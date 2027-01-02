import { useBlocker } from "@tanstack/react-router";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { ActionDialog } from "./action-dialog.tsx";
import { registerLeaveGuard } from "./leave-guard-registry.ts";

const ALWAYS_ALLOWED_PATHNAMES = new Set(["/sign-in"]);

export interface UnsavedChangesGuard {
  /** Lets the next programmatic route change skip the unsaved-changes prompt. */
  readonly allowNextNavigation: () => void;
  readonly isBlocked: boolean;
  readonly proceed: () => void;
  readonly reset: () => void;
  readonly returnFocus: React.RefObject<HTMLElement | null>;
}

interface PendingAction {
  readonly allowNavigation: boolean;
  readonly onCancel?: () => void;
  readonly onProceed: () => void;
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
  const pendingActionRef = useRef<PendingAction | null>(null);
  const [pendingActionOpen, setPendingActionOpen] = useState(false);

  useLayoutEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const allowNextNavigation = useCallback(() => {
    bypassRef.current = true;
  }, []);

  const captureReturnFocus = useCallback(() => {
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement ? active : null;
  }, []);

  useEffect(
    () =>
      registerLeaveGuard({
        allowNextNavigation,
        requestLeave: (onProceed, options) => {
          if (bypassRef.current || !isDirtyRef.current) {
            return false;
          }

          captureReturnFocus();
          pendingActionRef.current = {
            allowNavigation: options?.allowNavigation ?? true,
            onCancel: options?.onCancel,
            onProceed,
          };
          setPendingActionOpen(true);

          return true;
        },
      }),
    [allowNextNavigation, captureReturnFocus]
  );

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

  const proceed = useCallback(() => {
    const action = pendingActionRef.current;

    if (action !== null) {
      pendingActionRef.current = null;
      setPendingActionOpen(false);

      if (action.allowNavigation) {
        allowNextNavigation();
      }

      action.onProceed();

      return;
    }

    blocker.proceed?.();
  }, [allowNextNavigation, blocker]);

  const reset = useCallback(() => {
    const action = pendingActionRef.current;

    if (action !== null) {
      pendingActionRef.current = null;
      setPendingActionOpen(false);
      action.onCancel?.();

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
  const t = useT("homeAuth");
  const formId = useId();
  const dialogId = useId();
  const [opening, setOpening] = useState(0);

  return (
    <ActionDialog
      actionLabel={t("layoutUnsavedChangesLeave")}
      busy={false}
      description={t("layoutUnsavedChangesDescription")}
      destructive
      dismissLabel={t("layoutUnsavedChangesStay")}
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
      title={t("layoutUnsavedChangesTitle")}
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
