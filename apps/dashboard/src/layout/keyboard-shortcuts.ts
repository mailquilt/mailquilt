import { useEffect, useRef } from "react";

import { EN_BASE_CATALOGS } from "../i18n/namespaces.ts";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { MIN_SM_QUERY } from "./virtual-list.tsx";

const CHORD_TIMEOUT_MS = 1000;
const MAC_PLATFORM_PATTERN = /Mac|iPhone|iPad|iPod/iu;

const EDITABLE_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
const EDITABLE_ROLES = new Set(["combobox", "searchbox", "textbox"]);

const OPEN_MODAL_SELECTOR =
  'dialog[open], [role="dialog"], [role="alertdialog"]';

const OPEN_OVERLAY_SELECTOR = `${OPEN_MODAL_SELECTOR}, [role="menu"], [data-side] [role="listbox"], [data-kumo-component="Popover"][data-kumo-part="popup"]`;

/** Static route targets reachable via global keyboard shortcuts. */
export type ShortcutRoute =
  | "/"
  | "/automations"
  | "/campaigns"
  | "/campaigns/new"
  | "/contacts"
  | "/lists"
  | "/settings"
  | "/templates";

/** One shortcut row displayed in the Keyboard Shortcuts reference dialog. */
export interface ShortcutDescriptor {
  readonly keys: readonly string[];
  readonly label: string;
}

interface ChordTarget {
  readonly requiresOrganization: boolean;
  readonly to: ShortcutRoute;
}

const G_CHORD_ROUTES = new Map<string, ChordTarget>([
  ["a", { requiresOrganization: true, to: "/automations" }],
  ["c", { requiresOrganization: true, to: "/campaigns" }],
  ["h", { requiresOrganization: false, to: "/" }],
  ["l", { requiresOrganization: true, to: "/lists" }],
  ["o", { requiresOrganization: true, to: "/contacts" }],
  ["s", { requiresOrganization: true, to: "/settings" }],
  ["t", { requiresOrganization: true, to: "/templates" }],
]);

/** Returns whether the current browser runs on an Apple platform (`⌘` modifier). */
export const isMacPlatform = () =>
  MAC_PLATFORM_PATTERN.test(navigator.platform) ||
  MAC_PLATFORM_PATTERN.test(navigator.userAgent);

const isContentEditableElement = (element: Element) => {
  if (element instanceof HTMLElement && element.isContentEditable) {
    return true;
  }

  const attr = element.getAttribute("contenteditable");

  return attr === "" || attr === "true" || attr === "plaintext-only";
};

const isEditorElement = (element: Element) =>
  element.tagName === "MAILQUILT-EDITOR" || isContentEditableElement(element);

const isEditableElement = (element: Element) => {
  if (isEditorElement(element) || EDITABLE_TAGS.has(element.tagName)) {
    return true;
  }

  const role = element.getAttribute("role");

  return role !== null && EDITABLE_ROLES.has(role);
};

const collectActiveChain = () => {
  const nodes: Element[] = [];
  let current: Element | null = document.activeElement;

  while (current !== null) {
    nodes.push(current);

    let ancestor: Element | null = current.parentElement;

    while (ancestor !== null) {
      nodes.push(ancestor);
      ancestor = ancestor.parentElement;
    }

    current = current.shadowRoot?.activeElement ?? null;
  }

  return nodes;
};

const matchesEventElements = (
  event: KeyboardEvent,
  predicate: (element: Element) => boolean
) => {
  for (const node of event.composedPath?.() ?? []) {
    if (node instanceof Element && predicate(node)) {
      return true;
    }
  }

  for (const element of collectActiveChain()) {
    if (predicate(element)) {
      return true;
    }
  }

  return false;
};

const isEventInsideEditor = (event: KeyboardEvent) =>
  matchesEventElements(event, isEditorElement);

const isEventInEditableTarget = (event: KeyboardEvent) =>
  matchesEventElements(event, isEditableElement);

const isVisibleOverlay = (element: Element) =>
  !element.hasAttribute("hidden") &&
  !(
    element instanceof HTMLElement && Object.hasOwn(element.dataset, "closed")
  ) &&
  element.getAttribute("aria-hidden") !== "true" &&
  element.getAttribute("aria-modal") !== "false" &&
  element.closest('[role="region"][aria-label="Notifications"]') === null;

const hasOpenOverlayInDom = () => {
  for (const element of document.querySelectorAll(OPEN_OVERLAY_SELECTOR)) {
    if (isVisibleOverlay(element)) {
      return true;
    }
  }

  return false;
};

/** Returns whether any visible modal dialog/alertdialog (following `exclude` in DOM order when provided) is open. */
export const hasOpenModalInDom = (exclude?: Element | null) => {
  for (const element of document.querySelectorAll(OPEN_MODAL_SELECTOR)) {
    const followsExclude =
      exclude === null ||
      exclude === undefined ||
      (element !== exclude &&
        !exclude.contains(element) &&
        Math.floor(
          exclude.compareDocumentPosition(element) /
            Node.DOCUMENT_POSITION_FOLLOWING
        ) %
          2 ===
          1);

    if (
      followsExclude &&
      isVisibleOverlay(element) &&
      !(
        element instanceof HTMLElement &&
        element.dataset.kumoComponent === "Popover"
      ) &&
      element.closest("[data-side][data-align]") === null
    ) {
      return true;
    }
  }

  return false;
};

const isCommandPaletteChord = (event: KeyboardEvent, lowerKey: string) =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  !event.shiftKey &&
  lowerKey === "k";

const isPlainSingleKeyBlocked = (
  event: KeyboardEvent,
  isOverlayOpen: boolean
) =>
  event.metaKey ||
  event.ctrlKey ||
  event.altKey ||
  event.repeat ||
  isOverlayOpen ||
  hasOpenOverlayInDom() ||
  isEventInEditableTarget(event);

const resolveGChordRoute = (lowerKey: string, hasOrganization: boolean) => {
  const match = G_CHORD_ROUTES.get(lowerKey);

  if (match === undefined) {
    return null;
  }

  if (match.requiresOrganization && !hasOrganization) {
    return null;
  }

  return match.to;
};

/**
 * Returns the exact navigation and action shortcuts currently active for the
 * signed-in user, keeping the `?` reference sheet 100% consistent with live
 * handlers.
 */
export const getActiveShortcuts = ({
  canCreateCampaign,
  hasOrganization,
  isMac,
  t,
}: {
  readonly canCreateCampaign: boolean;
  readonly hasOrganization: boolean;
  readonly isMac: boolean;
  readonly t?: NamespaceTranslator<"homeAuth">;
}) => {
  const labelOf = (
    key:
      | "layoutShortcutsCloseDialog"
      | "layoutShortcutsGoToAutomations"
      | "layoutShortcutsGoToCampaigns"
      | "layoutShortcutsGoToContacts"
      | "layoutShortcutsGoToHome"
      | "layoutShortcutsGoToLists"
      | "layoutShortcutsGoToSettings"
      | "layoutShortcutsGoToTemplates"
      | "layoutShortcutsNewCampaign"
      | "layoutShortcutsOpenPalette"
      | "layoutShortcutsShowSheet"
  ) => (t ? t(key) : EN_BASE_CATALOGS.homeAuth[key]);

  const navigation: ShortcutDescriptor[] = [
    {
      keys: [isMac ? "⌘" : "Ctrl", "K"],
      label: labelOf("layoutShortcutsOpenPalette"),
    },
    { keys: ["G", "H"], label: labelOf("layoutShortcutsGoToHome") },
  ];

  if (hasOrganization) {
    navigation.push(
      { keys: ["G", "C"], label: labelOf("layoutShortcutsGoToCampaigns") },
      { keys: ["G", "A"], label: labelOf("layoutShortcutsGoToAutomations") },
      { keys: ["G", "L"], label: labelOf("layoutShortcutsGoToLists") },
      { keys: ["G", "T"], label: labelOf("layoutShortcutsGoToTemplates") },
      { keys: ["G", "O"], label: labelOf("layoutShortcutsGoToContacts") },
      { keys: ["G", "S"], label: labelOf("layoutShortcutsGoToSettings") }
    );
  }

  const actions: ShortcutDescriptor[] = [];

  if (hasOrganization && canCreateCampaign) {
    actions.push({ keys: ["C"], label: labelOf("layoutShortcutsNewCampaign") });
  }

  actions.push(
    { keys: ["?"], label: labelOf("layoutShortcutsShowSheet") },
    { keys: ["Esc"], label: labelOf("layoutShortcutsCloseDialog") }
  );

  return { actions, navigation };
};

interface UseGlobalKeyboardShortcutsOptions {
  readonly canCreateCampaign: boolean;
  readonly hasOrganization: boolean;
  readonly isOverlayOpen: boolean;
  readonly onNavigate: (to: ShortcutRoute) => void;
  readonly onToggleCommandPalette: () => void;
  readonly onToggleShortcuts: () => void;
  readonly pathname?: string;
}

/**
 * Registers Mailquilt's bubble-phase global keyboard shortcuts (`Cmd/Ctrl+K`,
 * `G` navigation chords, `C` for new campaign, and desktop-only `?` shortcuts
 * sheet), yielding to `<mailquilt-editor>`, editable fields, and open overlays.
 */
export const useGlobalKeyboardShortcuts = ({
  canCreateCampaign,
  hasOrganization,
  isOverlayOpen,
  onNavigate,
  onToggleCommandPalette,
  onToggleShortcuts,
  pathname,
}: UseGlobalKeyboardShortcutsOptions) => {
  const pendingChordTimer = useRef<number | null>(null);

  useEffect(() => {
    if (pathname === undefined || pendingChordTimer.current === null) {
      return;
    }

    window.clearTimeout(pendingChordTimer.current);
    pendingChordTimer.current = null;
  }, [pathname]);

  useEffect(() => {
    const clearPendingChord = () => {
      if (pendingChordTimer.current !== null) {
        window.clearTimeout(pendingChordTimer.current);
        pendingChordTimer.current = null;
      }
    };

    const handleUnmodifiedKey = (event: KeyboardEvent, lowerKey: string) => {
      if (event.key === "?") {
        clearPendingChord();

        if (window.matchMedia(MIN_SM_QUERY).matches) {
          event.preventDefault();
          onToggleShortcuts();
        }

        return;
      }

      if (event.shiftKey) {
        clearPendingChord();

        return;
      }

      if (pendingChordTimer.current !== null) {
        clearPendingChord();
        const route = resolveGChordRoute(lowerKey, hasOrganization);

        if (route !== null) {
          event.preventDefault();
          onNavigate(route);
        }

        return;
      }

      if (lowerKey === "g") {
        pendingChordTimer.current = window.setTimeout(() => {
          pendingChordTimer.current = null;
        }, CHORD_TIMEOUT_MS);

        return;
      }

      if (lowerKey === "c" && hasOrganization && canCreateCampaign) {
        event.preventDefault();
        onNavigate("/campaigns/new");
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.key === "Process"
      ) {
        return;
      }

      const lowerKey = event.key.toLowerCase();

      if (isCommandPaletteChord(event, lowerKey)) {
        clearPendingChord();

        if (
          !isEventInsideEditor(event) &&
          (isOverlayOpen || !hasOpenModalInDom())
        ) {
          event.preventDefault();
          onToggleCommandPalette();
        }

        return;
      }

      if (isPlainSingleKeyBlocked(event, isOverlayOpen)) {
        clearPendingChord();

        return;
      }

      handleUnmodifiedKey(event, lowerKey);
    };

    // WARNING: bubble phase (capture: false) so @mailquilt/editor inside shadow DOM handles Mod-k first and sets defaultPrevented.
    window.addEventListener("keydown", handleKeyDown, false);
    window.addEventListener("blur", clearPendingChord);

    return () => {
      clearPendingChord();
      window.removeEventListener("keydown", handleKeyDown, false);
      window.removeEventListener("blur", clearPendingChord);
    };
  }, [
    canCreateCampaign,
    hasOrganization,
    isOverlayOpen,
    onNavigate,
    onToggleCommandPalette,
    onToggleShortcuts,
  ]);
};
