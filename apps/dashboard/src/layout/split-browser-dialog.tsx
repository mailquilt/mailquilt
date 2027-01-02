import { Button } from "@cloudflare/kumo";
import { Dialog } from "@cloudflare/kumo/primitives/dialog";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { XIcon } from "../icons/icons.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "./dialog-helpers.ts";
import { MIN_LG_QUERY } from "./virtual-list.tsx";

const subscribeToMedia = (queryString: string, onChange: () => void) => {
  const query = window.matchMedia(queryString);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const subscribeToDesktop = (onChange: () => void) =>
  subscribeToMedia(DESKTOP, onChange);

const subscribeToWideDesktop = (onChange: () => void) =>
  subscribeToMedia(MIN_LG_QUERY, onChange);

const isWideDesktopNow = () => window.matchMedia(MIN_LG_QUERY).matches;
const isFalseWhilePrerendering = () => false;

const DISMISSALS_HELD_WHILE_BUSY = new Set([
  "close-press",
  "close-watcher",
  "escape-key",
  "outside-press",
  "swipe",
  "trigger-press",
]);

const SHEET_MOTION = "mq-sheet-motion";

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

/**
 * Tracks whether a scrollable container has additional content below the
 * current scroll position so split-browser rails and previews can show a
 * quiet bottom fade cue without layout shift.
 */
export const useScrollDownCue = (ref: React.RefObject<HTMLElement | null>) => {
  const [canScrollDown, setCanScrollDown] = useState(false);

  const handleScroll = useCallback(() => {
    const node = ref.current;

    if (node === null) {
      return;
    }

    setCanScrollDown(
      node.scrollHeight - node.scrollTop - node.clientHeight > 4
    );
  }, [ref]);

  useEffect(() => {
    const node = ref.current;

    if (node === null) {
      return;
    }

    const resizeObserver = new ResizeObserver(handleScroll);

    const observeChildren = () => {
      resizeObserver.disconnect();
      resizeObserver.observe(node);

      for (const child of node.children) {
        resizeObserver.observe(child);
      }

      handleScroll();
    };

    observeChildren();

    const mutationObserver = new MutationObserver(observeChildren);
    mutationObserver.observe(node, { childList: true });

    return () => {
      mutationObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, [ref, handleScroll]);

  return { canScrollDown, handleScroll };
};

interface SplitBrowserDialogProps {
  readonly busy: boolean;
  readonly closeLabel: string;
  readonly compactPicker: React.ReactNode;
  readonly compactTitleDetail?: React.ReactNode;
  readonly description: string;
  readonly desktopBody: React.ReactNode;
  readonly desktopFooterAction: React.ReactNode;
  readonly desktopFooterLeft?: React.ReactNode;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly initialFocusCompact: React.RefObject<HTMLElement | null>;
  readonly initialFocusDesktop: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly paneDescription: string;
  readonly paneHeaderActions?: React.ReactNode;
  readonly paneTitle: string;
  readonly phoneBody: React.ReactNode;
  readonly phoneDescription?: string;
  readonly phoneFooterAction: React.ReactNode;
  readonly railContent: React.ReactNode;
  readonly title: string;
  readonly titleDetail?: React.ReactNode;
}

const DesktopWideLayout = ({
  busy,
  cancelLabel,
  closeLabel,
  description,
  desktopBody,
  desktopFooterAction,
  desktopFooterLeft,
  paneDescription,
  paneHeaderActions,
  paneTitle,
  railContent,
  title,
  titleDetail,
}: Pick<
  SplitBrowserDialogProps,
  | "busy"
  | "closeLabel"
  | "description"
  | "desktopBody"
  | "desktopFooterAction"
  | "desktopFooterLeft"
  | "paneDescription"
  | "paneHeaderActions"
  | "paneTitle"
  | "railContent"
  | "title"
  | "titleDetail"
> & { readonly cancelLabel: string }) => (
  <div className="flex min-h-0 flex-1">
    <div className="flex min-h-0 w-[256px] shrink-0 flex-col border-r border-kumo-hairline bg-kumo-base">
      <div className="flex h-[60px] shrink-0 items-center justify-between gap-2 border-b border-kumo-hairline px-4">
        <Dialog.Title className="truncate font-display text-base font-semibold text-kumo-strong">
          {title}
        </Dialog.Title>
        {titleDetail === undefined ? null : (
          <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
            {titleDetail}
          </span>
        )}
      </div>
      <Dialog.Description className="sr-only">{description}</Dialog.Description>
      <div className="flex min-h-0 flex-1 flex-col">{railContent}</div>
    </div>

    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-kumo-hairline bg-kumo-base pr-4 pl-5">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-base leading-tight font-semibold text-kumo-strong">
            {paneTitle}
          </h3>
          <p className="mt-0.5 truncate text-xs text-kumo-subtle">
            {paneDescription}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {paneHeaderActions}
          {paneHeaderActions === undefined ? null : (
            <span
              aria-hidden="true"
              className="h-4.5 w-px shrink-0 bg-kumo-hairline"
            />
          )}
          <Dialog.Close
            aria-label={closeLabel}
            className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:opacity-50"
            disabled={busy}
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Dialog.Close>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col">{desktopBody}</div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-kumo-hairline bg-kumo-base px-5 py-3">
        <div className="min-w-0 flex-1">{desktopFooterLeft}</div>
        <div className="flex shrink-0 items-center gap-2">
          <Dialog.Close
            disabled={busy}
            render={
              <Button className="pointer-coarse:h-11" variant="secondary" />
            }
          >
            {cancelLabel}
          </Dialog.Close>
          {desktopFooterAction}
        </div>
      </div>
    </div>
  </div>
);

const DesktopCompactLayout = ({
  busy,
  cancelLabel,
  closeLabel,
  compactPicker,
  compactTitleDetail,
  description,
  desktopBody,
  desktopFooterAction,
  desktopFooterLeft,
  paneDescription,
  paneHeaderActions,
  paneTitle,
  title,
  titleDetail,
}: Pick<
  SplitBrowserDialogProps,
  | "busy"
  | "closeLabel"
  | "compactPicker"
  | "compactTitleDetail"
  | "description"
  | "desktopBody"
  | "desktopFooterAction"
  | "desktopFooterLeft"
  | "paneDescription"
  | "paneHeaderActions"
  | "paneTitle"
  | "title"
  | "titleDetail"
> & { readonly cancelLabel: string }) => {
  const headerDetail =
    compactTitleDetail === undefined ? titleDetail : compactTitleDetail;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-kumo-hairline bg-kumo-base pr-4 pl-5">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <Dialog.Title className="truncate font-display text-base font-semibold text-kumo-strong">
              {title}
            </Dialog.Title>
            {headerDetail === undefined ? null : (
              <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
                {headerDetail}
              </span>
            )}
          </div>
          <Dialog.Description className="truncate text-xs text-kumo-subtle">
            {description}
          </Dialog.Description>
        </div>
        <Dialog.Close
          aria-label={closeLabel}
          className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:opacity-50"
          disabled={busy}
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Dialog.Close>
      </div>

      <div className="shrink-0">{compactPicker}</div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-2.5">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-sm font-semibold text-kumo-strong">
            {paneTitle}
          </h3>
          <p className="truncate text-xs text-kumo-subtle">{paneDescription}</p>
        </div>
        {paneHeaderActions === undefined ? null : (
          <div className="flex shrink-0 items-center gap-1.5">
            {paneHeaderActions}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {desktopBody}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-kumo-hairline bg-kumo-base px-5 py-3">
        <div className="min-w-0 flex-1">{desktopFooterLeft}</div>
        <div className="flex shrink-0 items-center gap-2">
          <Dialog.Close
            disabled={busy}
            render={
              <Button className="pointer-coarse:h-11" variant="secondary" />
            }
          >
            {cancelLabel}
          </Dialog.Close>
          {desktopFooterAction}
        </div>
      </div>
    </div>
  );
};

/**
 * Shared split-pane browser modal used by Starter templates and Automation
 * blueprints. Renders a full-height 2-pane `Dialog.Root` (`256px` left rail
 * aligned with a `60px` top datum) on `>=64rem`, steps down to a grouped
 * `<select>` inside `Dialog.Root` on `40–63.999rem`, and switches to a
 * swipeable `Drawer.Root` bottom sheet on phones (`<40rem`).
 */
export const SplitBrowserDialog = ({
  busy,
  closeLabel,
  compactPicker,
  compactTitleDetail,
  description,
  desktopBody,
  desktopFooterAction,
  desktopFooterLeft,
  finalFocus,
  initialFocusCompact,
  initialFocusDesktop,
  onExited,
  onOpenChange,
  open,
  paneDescription,
  paneHeaderActions,
  paneTitle,
  phoneBody,
  phoneDescription,
  phoneFooterAction,
  railContent,
  title,
  titleDetail,
}: SplitBrowserDialogProps) => {
  const tCommon = useT("common");
  const cancelLabel = tCommon("cancel");

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const isWideDesktop = useSyncExternalStore(
    subscribeToWideDesktop,
    isWideDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;

  const finishClosing = () => {
    setOpenedOnDesktop(null);
    onExited?.();
  };

  const handleOpenChange = (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => {
    if (
      !nextOpen &&
      details.reason === "escape-key" &&
      details.event?.defaultPrevented === true
    ) {
      details.cancel();

      return;
    }

    if (!nextOpen && busy && DISMISSALS_HELD_WHILE_BUSY.has(details.reason)) {
      details.cancel();

      return;
    }

    onOpenChange(nextOpen);
  };

  const popupRef = useRef<HTMLDivElement>(null);
  const interactedWhileOpening = useRef(false);

  useEffect(() => {
    if (!open) {
      interactedWhileOpening.current = false;
    }
  }, [open]);

  const markInteractedWhileOpening = (
    event: React.SyntheticEvent<HTMLElement>
  ) => {
    if (event.target !== event.currentTarget) {
      interactedWhileOpening.current = true;
    }
  };

  if (isDesktop) {
    return (
      <Dialog.Root
        onOpenChange={handleOpenChange}
        onOpenChangeComplete={(isOpen) => {
          if (isOpen) {
            if (!interactedWhileOpening.current) {
              if (isWideDesktop) {
                initialFocusDesktop.current?.focus();
              } else {
                initialFocusCompact.current?.focus();
              }
            }

            return;
          }

          const target = resolveFinalFocus(finalFocus.current);
          target?.focus({ preventScroll: true });
          finishClosing();
        }}
        open={open}
      >
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
          <div className="fixed inset-0 z-61 flex items-center justify-center p-4 lg:p-6">
            <Dialog.Popup
              className="flex h-[min(86vh,760px)] w-full max-w-[1040px] flex-col overflow-hidden rounded-2xl border border-kumo-line bg-kumo-base shadow-sheet transition duration-150 outline-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0"
              initialFocus={popupRef}
              onFocusCapture={markInteractedWhileOpening}
              onPointerDownCapture={markInteractedWhileOpening}
              ref={popupRef}
            >
              {isWideDesktop ? (
                <DesktopWideLayout
                  busy={busy}
                  cancelLabel={cancelLabel}
                  closeLabel={closeLabel}
                  description={description}
                  desktopBody={desktopBody}
                  desktopFooterAction={desktopFooterAction}
                  desktopFooterLeft={desktopFooterLeft}
                  paneDescription={paneDescription}
                  paneHeaderActions={paneHeaderActions}
                  paneTitle={paneTitle}
                  railContent={railContent}
                  title={title}
                  titleDetail={titleDetail}
                />
              ) : (
                <DesktopCompactLayout
                  busy={busy}
                  cancelLabel={cancelLabel}
                  closeLabel={closeLabel}
                  compactPicker={compactPicker}
                  compactTitleDetail={compactTitleDetail}
                  description={description}
                  desktopBody={desktopBody}
                  desktopFooterAction={desktopFooterAction}
                  desktopFooterLeft={desktopFooterLeft}
                  paneDescription={paneDescription}
                  paneHeaderActions={paneHeaderActions}
                  paneTitle={paneTitle}
                  title={title}
                  titleDetail={titleDetail}
                />
              )}
            </Dialog.Popup>
          </div>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Drawer.Root
      disablePointerDismissal={busy}
      onOpenChange={handleOpenChange}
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
          data-base-ui-swipe-ignore={busy ? "" : undefined}
        >
          <Drawer.Popup
            className={`mq-sheet-popup flex h-[calc(100svh-1.5rem)] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`}
            finalFocus={() => resolveFinalFocus(finalFocus.current)}
          >
            {busy ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}
            <div className="shrink-0 border-b border-kumo-hairline px-4 pt-3 pb-3">
              <Drawer.Title className="font-display text-display-sm font-semibold text-kumo-strong">
                {title}
              </Drawer.Title>
              <Drawer.Description className="mt-0.5 text-sm text-kumo-subtle">
                {phoneDescription ?? description}
              </Drawer.Description>
            </div>
            <div className="shrink-0">{compactPicker}</div>
            {phoneBody}
            <div className="flex shrink-0 flex-col gap-2 border-t border-kumo-hairline bg-kumo-base px-4 pt-3 pb-sheet-bottom">
              {phoneFooterAction}
              <Drawer.Close
                disabled={busy}
                render={
                  <Button
                    className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
                    variant="secondary"
                  />
                }
              >
                {cancelLabel}
              </Drawer.Close>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
