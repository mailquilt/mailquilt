import { Button, Toast, useKumoToastManager } from "@cloudflare/kumo";
import { useEffect, useMemo, useRef } from "react";

import { WarningCircleIcon, WarningIcon } from "../icons/icons.tsx";

const DoneBlock = () => <span aria-hidden="true" className="mq-done-block" />;

const WarningMark = () => (
  <span aria-hidden="true" className="flex h-lh shrink-0 items-center">
    <WarningIcon aria-hidden="true" className="text-(--mq-warn)" size={18} />
  </span>
);

const ProblemMark = () => (
  <span aria-hidden="true" className="flex h-lh shrink-0 items-center">
    <WarningCircleIcon
      aria-hidden="true"
      className="text-kumo-danger"
      size={18}
    />
  </span>
);

const ToastBody = ({
  className,
  mark,
  showAction = false,
}: {
  className?: string;
  mark: React.ReactNode;
  showAction?: boolean;
}) => (
  <div className={`flex gap-3 ${className ?? ""}`}>
    {mark}
    <div className="flex min-w-0 flex-col gap-0.5">
      <Toast.Title className="text-base leading-5 font-semibold text-balance text-kumo-strong" />
      <Toast.Description className="text-sm leading-4.5 text-pretty text-kumo-subtle empty:hidden" />
      {showAction ? (
        <Toast.Action
          className="mt-2 self-start"
          render={<Button size="sm" type="button" variant="secondary" />}
        />
      ) : null}
    </div>
  </div>
);

const ConfirmationBody = () => <ToastBody mark={<DoneBlock />} showAction />;

const WarningBody = () => <ToastBody mark={<WarningMark />} showAction />;

const ProblemBody = () => (
  <ToastBody className="mq-lasting-toast" mark={<ProblemMark />} />
);

let confirmationToastCounter = 0;

const nextConfirmationToastId = () => {
  confirmationToastCounter += 1;

  return `confirmation-${confirmationToastCounter}`;
};

interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

interface ToastMessage {
  readonly action?: ToastAction;
  readonly description?: string;
  readonly timeout?: number;
  readonly title: string;
  readonly tone?: "confirmation" | "warning";
}

/**
 * Confirms something that's done and leaves you on the page, such as a save.
 * Kumo's toast system keeps the stacking, swipe, pause on hover and the
 * announcement to screen readers; the content is the done mark, a strong
 * title, at most one quiet line, and an optional action (such as Undo). It has
 * no close button: it leaves on its own or when `close` is called.
 */
export const useConfirmationToast = () => {
  const toasts = useKumoToastManager();
  const toastsRef = useRef(toasts);

  useEffect(() => {
    toastsRef.current = toasts;
  }, [toasts]);

  return useMemo(
    () => ({
      add: ({
        action,
        description,
        timeout,
        title,
        tone = "confirmation",
      }: ToastMessage) => {
        const toastId = nextConfirmationToastId();

        const options: Parameters<typeof toastsRef.current.add>[0] = {
          content: tone === "warning" ? <WarningBody /> : <ConfirmationBody />,
          description,
          id: toastId,
          title,
        };

        if (action !== undefined) {
          options.actionProps = {
            children: action.label,
            onClick: () => {
              toastsRef.current.close(toastId);
              action.onClick();
            },
          };
        }

        if (timeout !== undefined) {
          options.timeout = timeout;
        }

        toastsRef.current.add(options);

        return toastId;
      },
      close: (toastId: string) => {
        if (toastId !== "") {
          toastsRef.current.close(toastId);
        }
      },
    }),
    []
  );
};

/**
 * A problem that lasts until something else clears it, such as the API being
 * unreachable: the same toast with a warning mark, and no timeout. There is
 * one per `id`; showing it again changes its words in place, and `clear`
 * removes it. Pass `resetKey` to clear an active toast automatically whenever
 * the underlying entity state moves on.
 */
export const useProblemToast = (
  id: string,
  resetKey?: string | number | boolean | null
) => {
  const toasts = useKumoToastManager();
  const toastsRef = useRef(toasts);
  const activeIdRef = useRef<string | null>(null);
  const sequenceRef = useRef(0);
  const previousResetKeyRef = useRef(resetKey);

  useEffect(() => {
    toastsRef.current = toasts;
  }, [toasts]);

  useEffect(() => {
    if (Object.is(previousResetKeyRef.current, resetKey)) {
      return;
    }

    previousResetKeyRef.current = resetKey;
    const activeId = activeIdRef.current;

    if (activeId !== null) {
      activeIdRef.current = null;
      toastsRef.current.close(activeId);
    }
  }, [resetKey]);

  useEffect(() => {
    const ownedPrefix = id;

    return () => {
      const activeId = activeIdRef.current;

      if (activeId !== null && activeId.startsWith(ownedPrefix)) {
        toastsRef.current.close(activeId);
        activeIdRef.current = null;
      }
    };
  }, [id]);

  const isActive = (toastId: string | null): toastId is string =>
    toastId !== null &&
    toastsRef.current.toasts.some(
      (toast) => toast.id === toastId && toast.transitionStatus !== "ending"
    );

  return {
    clear: () => {
      const activeId = activeIdRef.current;

      if (activeId !== null) {
        activeIdRef.current = null;
        toastsRef.current.close(activeId);
      }
    },
    show: ({ description, title }: ToastMessage) => {
      if (isActive(activeIdRef.current)) {
        toastsRef.current.update(activeIdRef.current, { description, title });

        return;
      }

      const idInUse = toastsRef.current.toasts.some((toast) => toast.id === id);

      let nextId = id;

      if (idInUse) {
        sequenceRef.current += 1;
        nextId = `${id}-${sequenceRef.current}`;
      }

      activeIdRef.current = nextId;

      toastsRef.current.add({
        content: <ProblemBody />,
        description,
        id: nextId,
        timeout: 0,
        title,
      });
    },
  };
};
