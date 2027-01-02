import { normalizeDashboardUiLocale } from "@repo/domain";
import type { DashboardUiLocale } from "@repo/domain";

const UI_LOCALE_STORAGE_KEY = "mailquilt-ui-locale";

const listeners = new Set<() => void>();

/**
 * Reads the cached personal dashboard UI locale preference from browser
 * `localStorage`, returning `null` when unset, invalid, or storage is blocked.
 */
export const readCachedUiLocale = () => {
  if (globalThis.document === undefined) {
    return null;
  }

  try {
    return normalizeDashboardUiLocale(
      globalThis.localStorage.getItem(UI_LOCALE_STORAGE_KEY)
    );
  } catch {
    return null;
  }
};

/**
 * Caches or clears the user's personal dashboard UI locale preference in
 * `localStorage` so initial paint matches the user's choice before the session
 * request resolves.
 */
export const writeCachedUiLocale = (locale: DashboardUiLocale | null) => {
  if (globalThis.document === undefined) {
    return;
  }

  try {
    if (locale === null) {
      globalThis.localStorage.removeItem(UI_LOCALE_STORAGE_KEY);
    } else {
      globalThis.localStorage.setItem(UI_LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    return;
  }

  for (const listener of listeners) {
    listener();
  }
};

/** Subscribes to same-tab and cross-tab updates to the cached UI locale. */
export const subscribeCachedUiLocale = (onChange: () => void) => {
  if (globalThis.document === undefined) {
    return () => {
      // WARNING: SSR/non-DOM environments have no storage events to unsubscribe.
    };
  }

  listeners.add(onChange);

  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === UI_LOCALE_STORAGE_KEY) {
      onChange();
    }
  };

  globalThis.addEventListener("storage", handleStorage);

  return () => {
    listeners.delete(onChange);
    globalThis.removeEventListener("storage", handleStorage);
  };
};
