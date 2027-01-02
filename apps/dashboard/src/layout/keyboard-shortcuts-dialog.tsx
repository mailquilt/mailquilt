import { Dialog } from "@cloudflare/kumo/primitives/dialog";
import { useRef } from "react";

import { useT } from "../i18n/i18n-context.tsx";
import { XIcon } from "../icons/icons.tsx";
import { isReachableFocusTarget } from "./dialog-helpers.ts";
import { getActiveShortcuts, isMacPlatform } from "./keyboard-shortcuts.ts";
import type { ShortcutDescriptor } from "./keyboard-shortcuts.ts";

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const ShortcutKeycap = ({ value }: { readonly value: string }) => (
  <kbd className="inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-kumo-line bg-kumo-base px-1.5 font-sans text-xs font-medium text-kumo-subtle shadow-2xs">
    {value}
  </kbd>
);

const ShortcutColumn = ({
  items,
  title,
}: {
  readonly items: readonly ShortcutDescriptor[];
  readonly title: string;
}) => (
  <section aria-label={title}>
    <h3 className="mb-2 text-xs font-medium text-kumo-subtle">{title}</h3>
    <dl className="divide-y divide-kumo-hairline">
      {items.map((item) => (
        <div
          className="flex items-center justify-between gap-4 py-2.5"
          key={item.label}
        >
          <dt className="text-sm text-kumo-strong">{item.label}</dt>
          <dd className="flex shrink-0 items-center gap-1">
            {item.keys.map((key, index) => (
              <ShortcutKeycap
                key={`${item.label}-${key}-${index}`}
                value={key}
              />
            ))}
          </dd>
        </div>
      ))}
    </dl>
  </section>
);

interface KeyboardShortcutsDialogProps {
  readonly canCreateCampaign: boolean;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly hasOrganization: boolean;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly skipRestoreFocusRef?: React.RefObject<boolean>;
}

/**
 * Desktop keyboard shortcuts reference modal triggered by `?` or the Command
 * Palette footer. Lists only the shortcuts currently implemented and permitted
 * for the active Organization and role.
 */
const KeyboardShortcutsDialog = ({
  canCreateCampaign,
  finalFocus,
  hasOrganization,
  onExited,
  onOpenChange,
  open,
  skipRestoreFocusRef,
}: KeyboardShortcutsDialogProps) => {
  const tCommon = useT("common");
  const t = useT("homeAuth");
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const isMac = isMacPlatform();

  const { actions, navigation } = getActiveShortcuts({
    canCreateCampaign,
    hasOrganization,
    isMac,
    t,
  });

  return (
    <Dialog.Root
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          if (skipRestoreFocusRef?.current !== true) {
            resolveFinalFocus(finalFocus.current)?.focus({
              preventScroll: true,
            });
          }

          onExited?.();
        }
      }}
      open={open}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity duration-150 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <div className="fixed inset-0 z-61 flex items-center justify-center p-4">
          <Dialog.Popup
            className="flex max-h-[min(86vh,640px)] w-full max-w-[600px] flex-col overflow-hidden rounded-xl border border-kumo-line bg-kumo-base shadow-sheet transition duration-150 outline-none data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[starting-style]:scale-[0.98] data-[starting-style]:opacity-0"
            initialFocus={closeButtonRef}
          >
            <div className="flex items-start justify-between gap-4 border-b border-kumo-hairline px-6 pt-5 pb-4">
              <div className="min-w-0">
                <Dialog.Title className="font-display text-display-sm font-semibold text-kumo-strong">
                  {t("layoutShortcutsTitle")}
                </Dialog.Title>
                <Dialog.Description className="mt-1 text-sm text-kumo-subtle">
                  {t("layoutShortcutsDescription")}
                </Dialog.Description>
              </div>
              <Dialog.Close
                aria-label={t("layoutShortcutsCloseAria")}
                className="mq-press flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-kumo-line text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                ref={closeButtonRef}
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Dialog.Close>
            </div>

            <div className="grid grid-cols-1 gap-8 overflow-y-auto px-6 py-5 sm:grid-cols-2">
              <ShortcutColumn
                items={navigation}
                title={t("layoutShortcutsNavigationHeading")}
              />
              <ShortcutColumn
                items={actions}
                title={t("layoutShortcutsActionsHeading")}
              />
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-kumo-hairline bg-kumo-elevated px-6 py-3">
              <p className="text-xs text-kumo-subtle">
                {t("layoutShortcutsFooterNote")}
              </p>
              <Dialog.Close className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md text-xs text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus">
                <ShortcutKeycap value="Esc" />
                <span>{tCommon("close")}</span>
              </Dialog.Close>
            </div>
          </Dialog.Popup>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default KeyboardShortcutsDialog;
