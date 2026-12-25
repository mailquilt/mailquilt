import { MIN_SM_QUERY } from "./virtual-list.tsx";

/** Media query for the desktop dialog breakpoint shared by modal and split-browser dialogs. */
export const DESKTOP = MIN_SM_QUERY;

/** Returns whether the viewport currently matches the desktop dialog breakpoint. */
export const isDesktopNow = () => window.matchMedia(DESKTOP).matches;

/** Returns whether a saved focus return target is still connected, interactive, and not inert. */
export const isReachableFocusTarget = (
  target: HTMLElement | null
): target is HTMLElement =>
  target !== null &&
  target.isConnected &&
  target.closest("[inert]") === null &&
  !target.matches(":disabled");
