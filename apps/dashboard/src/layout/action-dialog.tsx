import { Button, LayerDialog } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { BusyButton, BusyButtonContent } from "./busy-button.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "./dialog-helpers.ts";

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isDesktopWhilePrerendering = () => false;

const DISMISSALS_HELD_WHILE_BUSY = new Set([
  "close-press",
  "close-watcher",
  "escape-key",
  "outside-press",
  "swipe",
  "trigger-press",
]);

const actionOf = (formId: string) =>
  document.querySelector<HTMLButtonElement>(
    `button[form="${CSS.escape(formId)}"]`
  );

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const desktopActionVariant = (destructive: boolean) =>
  destructive ? "destructive" : "primary";

const SHEET_MOTION = "mq-sheet-motion";

const DesktopActionDialog = ({
  actionDisabled,
  actionLabel,
  busy,
  busyLabel,
  children,
  description,
  destructive,
  dismissLabel,
  finalFocus,
  finishClosing,
  formId,
  initialFocus,
  insideDialog,
  keepRootMounted,
  onDismissPress,
  onOpenChange,
  open,
  title,
}: {
  readonly actionDisabled: boolean;
  readonly actionLabel: string | undefined;
  readonly busy: boolean;
  readonly busyLabel: string | undefined;
  readonly children: React.ReactNode;
  readonly description: React.ReactNode;
  readonly destructive: boolean;
  readonly dismissLabel: string;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly finishClosing: () => void;
  readonly formId: string | undefined;
  readonly initialFocus: React.RefObject<HTMLElement | null> | undefined;
  readonly insideDialog: React.RefObject<HTMLDivElement | null>;
  readonly keepRootMounted: boolean;
  readonly onDismissPress: (() => void) | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly title: string;
}) => {
  const interactedWhileOpening = useRef(false);

  useEffect(() => {
    if (!open) {
      interactedWhileOpening.current = false;
    }
  }, [open]);

  const markInteractedWhileOpening = () => {
    interactedWhileOpening.current = true;
  };

  // WARNING: LayerDialog focuses its own frame as it opens and takes no initialFocus or finalFocus, so focus moves once the open or close has finished unless the user already interacted inside the dialog while it was opening.
  const settle = (isOpen: boolean) => {
    if (isOpen) {
      const dialogFrame =
        insideDialog.current?.closest<HTMLElement>(
          '[role="dialog"], [role="alertdialog"]'
        ) ?? null;

      const { activeElement } = document;

      const focusAlreadyInsideFrame =
        dialogFrame !== null &&
        activeElement !== dialogFrame &&
        dialogFrame.contains(activeElement);

      if (!interactedWhileOpening.current && !focusAlreadyInsideFrame) {
        initialFocus?.current?.focus();
      }

      return;
    }

    const target = finalFocus.current;

    if (isReachableFocusTarget(target)) {
      target.focus();
    } else {
      document
        .querySelector<HTMLElement>("#main")
        ?.focus({ preventScroll: true });
    }

    finishClosing();
  };

  const hasAction = actionLabel !== undefined;
  const buttonVariant = desktopActionVariant(destructive);

  const Root =
    destructive && hasAction && !keepRootMounted
      ? LayerDialog.Alert
      : LayerDialog.Root;

  return (
    <Root
      disablePointerDismissal={busy || destructive}
      dismissDisabled={busy}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen && details.reason === "close-press") {
          onDismissPress?.();
        }

        onOpenChange(nextOpen);
      }}
      onOpenChangeComplete={settle}
      open={open}
    >
      <LayerDialog.Content
        closeLabel={hasAction ? undefined : dismissLabel}
        verticalAlign="center"
      >
        <LayerDialog.Title>
          <span className="block font-display text-display-sm font-semibold text-balance break-words text-kumo-strong">
            {title}
          </span>
        </LayerDialog.Title>
        <LayerDialog.Description>
          <span className="block text-base text-pretty break-words">
            {description}
          </span>
        </LayerDialog.Description>
        <LayerDialog.Body>
          <div
            className="mq-dialog-body"
            onFocusCapture={markInteractedWhileOpening}
            onPointerDownCapture={markInteractedWhileOpening}
            ref={insideDialog}
          >
            {children}
          </div>
        </LayerDialog.Body>
        {hasAction ? (
          <LayerDialog.Actions dismissLabel={dismissLabel}>
            <LayerDialog.Action
              aria-busy={busy}
              disabled={actionDisabled}
              form={formId}
              onClick={(event) => {
                if (busy) {
                  event.preventDefault();
                }
              }}
              type="submit"
              variant={buttonVariant}
            >
              <BusyButtonContent busy={busy} busyLabel={busyLabel}>
                {actionLabel}
              </BusyButtonContent>
            </LayerDialog.Action>
          </LayerDialog.Actions>
        ) : null}
      </LayerDialog.Content>
    </Root>
  );
};

/**
 * A dialog's open state and the `key` to give it. The key moves on once a
 * close has finished, so the next opening is a fresh mount, with its form
 * empty, that is still closed when it mounts and so animates in. Moving the
 * key in the same render that opens it would mount the dialog already open,
 * and it would appear without its entrance; keying it by `open` would
 * unmount it as it closes, without its exit. The key is this dialog's own,
 * so dialogs side by side never share one: React can't tell siblings with
 * the same key apart, and would leave a closed one on the page, invisible
 * and catching clicks. `openOnMount` opens it by
 * itself, just after the page draws, with its entrance.
 */
export const useDialog = (openOnMount = false) => {
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(0);
  const id = useId();
  const opensItself = useRef(openOnMount);

  // WARNING: a dialog that is open when it first mounts appears without its entrance, so one that opens by itself opens just after.
  useEffect(() => {
    if (!opensItself.current) {
      return;
    }

    const frame = requestAnimationFrame(() => setOpen(true));

    return () => cancelAnimationFrame(frame);
  }, []);

  return {
    handleExited: () => setOpening((current) => current + 1),
    handleOpenChange: setOpen,
    key: `${id}${opening}`,
    open,
    setOpen,
  };
};

interface ActionDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description: React.ReactNode;
  /** The one thing the dialog does, such as "Create organization". Omit for a single-close dialog. */
  readonly actionLabel?: string;
  /** Disables the primary action button (for example when no change has been made). */
  readonly actionDisabled?: boolean;
  /** Optional label shown on the action button while `busy` is true. */
  readonly busyLabel?: string;
  /** The button that closes it without acting. @default "Cancel" */
  readonly dismissLabel?: string;
  /** The `id` of the form in `children` that the action submits. */
  readonly formId?: string;
  /** While the action runs: the button shows progress and nothing closes the dialog. */
  readonly busy: boolean;
  /** The action can't be undone, such as a delete: its button is drawn in the danger colour, and a click outside doesn't close it. */
  readonly destructive?: boolean;
  /** Keeps the desktop branch on `LayerDialog.Root` when `destructive` changes in-place (for example, confirm -> `409 InUse` blocker), while preserving pointer-dismissal blocking and destructive button styling. */
  readonly keepRootMounted?: boolean;
  /** On desktop, focused once the dialog has opened, such as its only field. */
  readonly initialFocus?: React.RefObject<HTMLElement | null>;
  /** Focused when it closes, such as the control that opened it, also when it opened by itself. */
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  /** Optional callback fired only when the explicit dismiss button is pressed (not Escape or backdrop click). */
  readonly onDismissPress?: () => void;
  /** Called once a close has finished: `useDialog`'s `handleExited`. */
  readonly onExited?: () => void;
  readonly children: React.ReactNode;
}

/**
 * A dialog with one action and a button that closes it, Cancel unless told
 * otherwise. From 640px wide, Kumo's own breakpoint, it is Kumo's
 * `LayerDialog`, centred, over the dark scrim (`styles.css`): the title and
 * the content on a card set in a frame, with Cancel at the frame's far left
 * and the action at its far right; a destructive one is `LayerDialog.Alert`.
 * On phones it is a sheet from the bottom edge, rounded at the top, with the
 * action above Cancel, both full width and clear of the home indicator, and
 * closed by swiping down. `LayerDialog`'s own phone layout keeps the desktop
 * card inside its drawer, so the sheet is built on Base UI's Drawer. On
 * phones the sheet itself takes focus as it opens, so the keyboard doesn't
 * cover it mid-slide; the person taps the field. Give it `useDialog`'s `key`
 * and `handleExited` so it animates in and out and starts fresh each time.
 */
export const ActionDialog = ({
  actionDisabled = false,
  actionLabel,
  busy,
  busyLabel,
  children,
  description,
  destructive = false,
  dismissLabel,
  finalFocus,
  formId,
  initialFocus,
  keepRootMounted = false,
  onDismissPress,
  onExited,
  onOpenChange,
  open,
  title,
}: ActionDialogProps) => {
  const tCommon = useT("common");
  const resolvedDismissLabel = dismissLabel ?? tCommon("cancel");

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isDesktopWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  // WARNING: switching between the dialog and the sheet re-creates the form, losing what was typed, so a dialog keeps the layout it opened in until it has closed, even if the screen turns.
  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;

  const finishClosing = () => {
    setOpenedOnDesktop(null);
    onExited?.();
  };

  const insideDialog = useRef<HTMLDivElement>(null);
  const wasBusy = useRef(false);

  // WARNING: park focus on the dialog frame while busy so keyboard users stay inside the dialog and don't lose focus or re-trigger while a submission is in flight, then return focus to the action if the dialog stays open after busy finishes.
  useEffect(() => {
    const previouslyBusy = wasBusy.current;
    wasBusy.current = busy;

    if (!open) {
      return;
    }

    const node = insideDialog.current?.closest<HTMLElement>(
      '[role="dialog"], [role="alertdialog"]'
    );

    if (!node) {
      return;
    }

    const action = formId === undefined ? null : actionOf(formId);

    if (
      busy &&
      (document.activeElement === action ||
        !node.contains(document.activeElement))
    ) {
      node.focus();
    }

    if (previouslyBusy && !busy && document.activeElement === node) {
      action?.focus();
    }
  }, [busy, formId, open]);

  if (isDesktop) {
    return (
      <DesktopActionDialog
        actionDisabled={actionDisabled}
        actionLabel={actionLabel}
        busy={busy}
        busyLabel={busyLabel}
        description={description}
        destructive={destructive}
        dismissLabel={resolvedDismissLabel}
        finalFocus={finalFocus}
        finishClosing={finishClosing}
        formId={formId}
        initialFocus={initialFocus}
        insideDialog={insideDialog}
        keepRootMounted={keepRootMounted}
        onDismissPress={onDismissPress}
        onOpenChange={onOpenChange}
        open={open}
        title={title}
      >
        {children}
      </DesktopActionDialog>
    );
  }

  return (
    <Drawer.Root
      disablePointerDismissal={busy || destructive}
      onOpenChange={(nextOpen, details) => {
        if (
          !nextOpen &&
          busy &&
          DISMISSALS_HELD_WHILE_BUSY.has(details.reason)
        ) {
          details.cancel();

          return;
        }

        if (!nextOpen && details.reason === "close-press") {
          onDismissPress?.();
        }

        onOpenChange(nextOpen);
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          finishClosing();
        }
      }}
      open={open}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport
          className="fixed inset-0 z-61 flex items-end"
          data-base-ui-swipe-ignore={busy || destructive ? "" : undefined}
        >
          <Drawer.Popup
            className={`mq-sheet-popup flex max-h-[calc(100svh-3rem)] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`}
            finalFocus={() => resolveFinalFocus(finalFocus.current)}
            ref={insideDialog}
            role={destructive ? "alertdialog" : "dialog"}
          >
            {busy || destructive ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}
            <Drawer.Content className="flex min-h-0 max-w-full min-w-0 flex-col overflow-y-auto px-4 pt-3.5 pb-4">
              <Drawer.Title className="font-display text-display-sm font-semibold text-balance break-words text-kumo-strong">
                {title}
              </Drawer.Title>
              <Drawer.Description className="mt-1.5 text-base text-pretty break-words text-kumo-subtle">
                {description}
              </Drawer.Description>
              <div className="mt-5 max-w-full min-w-0 empty:hidden has-[>form:empty]:hidden">
                {children}
              </div>
            </Drawer.Content>
            <div className="flex flex-col gap-2 border-t border-kumo-hairline px-4 pt-3 pb-sheet-bottom">
              {actionLabel === undefined ? null : (
                <BusyButton
                  busy={busy}
                  busyLabel={busyLabel}
                  className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
                  disabled={actionDisabled}
                  form={formId}
                  type="submit"
                  variant={destructive ? "destructive" : "primary"}
                >
                  {actionLabel}
                </BusyButton>
              )}
              <Drawer.Close
                disabled={busy}
                render={
                  <Button
                    className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
                    variant="secondary"
                  />
                }
              >
                {resolvedDismissLabel}
              </Drawer.Close>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
