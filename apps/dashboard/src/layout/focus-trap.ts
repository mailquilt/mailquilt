import { MAX_BELOW_XL_QUERY } from "./virtual-list.tsx";

/** Selector for keyboard-focusable controls inside dialogs and mobile drawers. */
export const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab navigation inside an overlay inspector drawer below the `xl` breakpoint. */
export const trapMobileInspectorTab = (
  event: KeyboardEvent,
  container: HTMLElement | null
) => {
  if (
    event.key !== "Tab" ||
    container === null ||
    !window.matchMedia(MAX_BELOW_XL_QUERY).matches
  ) {
    return;
  }

  const focusable = [
    ...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ];

  if (focusable.length === 0) {
    return;
  }

  const [first] = focusable;
  const last = focusable.at(-1);

  if (!container.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();

    return;
  }

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
};
