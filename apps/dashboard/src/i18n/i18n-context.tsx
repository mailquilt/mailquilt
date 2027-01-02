import {
  dashboardTextDirectionOf,
  DEFAULT_DASHBOARD_UI_LOCALE,
  normalizeDashboardUiLocale,
  resolveBrowserDashboardLocale,
} from "@repo/domain";
import type { DashboardUiLocale } from "@repo/domain";
import { Predicate } from "effect";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  formatLocaleDate,
  formatLocaleDateTime,
  formatLocaleNumber,
  formatLocalePercent,
} from "./formatters.ts";
import type { FormattableDate } from "./formatters.ts";
import {
  getCachedLocaleNamespace,
  getLocaleCacheVersion,
  isLocaleCacheLoading,
  loadLocaleNamespace,
  loadLocaleNamespaces,
  subscribeLocaleCache,
} from "./loader.ts";
import {
  EN_BASE_CATALOGS,
  I18N_NAMESPACES,
  interpolateMessage,
} from "./namespaces.ts";
import type {
  I18nNamespace,
  NamespaceMessagesMap,
  NamespaceTranslator,
} from "./namespaces.ts";
import {
  readCachedUiLocale,
  subscribeCachedUiLocale,
  writeCachedUiLocale,
} from "./storage.ts";

const EMPTY_LANGUAGES: readonly string[] = [];

const readNavigatorLanguages = () => {
  if (globalThis.document === undefined || globalThis.navigator === undefined) {
    return EMPTY_LANGUAGES;
  }

  const { language, languages } = globalThis.navigator;

  if (Array.isArray(languages) && languages.length > 0) {
    return languages;
  }

  return Predicate.isString(language) && language !== ""
    ? [language]
    : EMPTY_LANGUAGES;
};

const detectBrowserDashboardLocale = () =>
  resolveBrowserDashboardLocale(readNavigatorLanguages());

const getServerCacheVersion = () => 0;

export interface DashboardI18nContextValue {
  readonly browserLocale: DashboardUiLocale;
  readonly catalogRevision: number;
  readonly dir: "ltr" | "rtl";
  readonly ensureNamespace: (namespace: I18nNamespace) => void;
  readonly formatDate: (
    value: FormattableDate,
    options?: Intl.DateTimeFormatOptions
  ) => string;
  readonly formatDateTime: (
    value: FormattableDate,
    options?: Intl.DateTimeFormatOptions
  ) => string;
  readonly formatNumber: (
    value: number,
    options?: Intl.NumberFormatOptions
  ) => string;
  readonly formatPercent: (
    value: number,
    options?: Intl.NumberFormatOptions
  ) => string;
  readonly isLoadingLocale: boolean;
  readonly locale: DashboardUiLocale;
  readonly setUserLocale: (locale: DashboardUiLocale | null) => Promise<void>;
  readonly syncAccountLocale: (locale: string | null | undefined) => void;
  readonly userLocale: DashboardUiLocale | null;
}

const noop = () => {
  // WARNING: intentional default no-op when hooks render in isolated unit tests outside DashboardI18nProvider.
};

const noopAsync = () => Promise.resolve();

const DEFAULT_I18N_CONTEXT: DashboardI18nContextValue = {
  browserLocale: DEFAULT_DASHBOARD_UI_LOCALE,
  catalogRevision: 0,
  dir: "ltr",
  ensureNamespace: noop,
  formatDate: (value, options) =>
    formatLocaleDate(value, DEFAULT_DASHBOARD_UI_LOCALE, options),
  formatDateTime: (value, options) =>
    formatLocaleDateTime(value, DEFAULT_DASHBOARD_UI_LOCALE, options),
  formatNumber: (value, options) =>
    formatLocaleNumber(value, DEFAULT_DASHBOARD_UI_LOCALE, options),
  formatPercent: (value, options) =>
    formatLocalePercent(value, DEFAULT_DASHBOARD_UI_LOCALE, options),
  isLoadingLocale: false,
  locale: DEFAULT_DASHBOARD_UI_LOCALE,
  setUserLocale: noopAsync,
  syncAccountLocale: noop,
  userLocale: null,
};

const DashboardI18nContext =
  createContext<DashboardI18nContextValue>(DEFAULT_I18N_CONTEXT);

/**
 * Root dashboard i18n provider. Resolves the viewer's effective locale from
 * `userLocale ?? resolveBrowserDashboardLocale(navigator.languages) ?? "en"`,
 * lazily loads non-English namespace chunks on demand, and keeps
 * `document.documentElement.lang` and `document.documentElement.dir` synced.
 */
export const DashboardI18nProvider = ({
  browserLanguages,
  children,
  initialUserLocale,
}: {
  readonly browserLanguages?: readonly string[] | undefined;
  readonly children: React.ReactNode;
  readonly initialUserLocale?: DashboardUiLocale | null | undefined;
}) => {
  const [detectedBrowserLocale, setDetectedBrowserLocale] =
    useState<DashboardUiLocale>(() => detectBrowserDashboardLocale());

  const [userLocale, setUserLocale] = useState<DashboardUiLocale | null>(() =>
    initialUserLocale === undefined ? readCachedUiLocale() : initialUserLocale
  );

  const localeChangeSeqRef = useRef(0);

  const catalogRevision = useSyncExternalStore(
    subscribeLocaleCache,
    getLocaleCacheVersion,
    getServerCacheVersion
  );

  const browserLocale =
    browserLanguages === undefined
      ? detectedBrowserLocale
      : resolveBrowserDashboardLocale(browserLanguages);

  const locale: DashboardUiLocale = userLocale ?? browserLocale;
  const dir = dashboardTextDirectionOf(locale);

  useEffect(() => {
    if (browserLanguages !== undefined) {
      return;
    }

    const handleLanguageChange = () => {
      setDetectedBrowserLocale(detectBrowserDashboardLocale());
    };

    globalThis.addEventListener("languagechange", handleLanguageChange);

    return () => {
      globalThis.removeEventListener("languagechange", handleLanguageChange);
    };
  }, [browserLanguages]);

  useEffect(() => {
    if (initialUserLocale !== undefined) {
      return;
    }

    return subscribeCachedUiLocale(() => {
      localeChangeSeqRef.current += 1;
      setUserLocale(readCachedUiLocale());
    });
  }, [initialUserLocale]);

  useEffect(() => {
    if (globalThis.document === undefined) {
      return;
    }

    globalThis.document.documentElement.lang = locale;
    globalThis.document.documentElement.dir = dir;
  }, [dir, locale]);

  useEffect(() => {
    if (locale === "en") {
      return;
    }

    const allCached = I18N_NAMESPACES.every(
      (namespace) => getCachedLocaleNamespace(locale, namespace) !== null
    );

    if (allCached) {
      return;
    }

    void loadLocaleNamespaces(locale, I18N_NAMESPACES).catch(noop);
  }, [locale]);

  const ensureNamespace = useCallback(
    (namespace: I18nNamespace) => {
      if (
        locale === "en" ||
        getCachedLocaleNamespace(locale, namespace) !== null
      ) {
        return;
      }

      void loadLocaleNamespace(locale, namespace).catch(noop);
    },
    [locale]
  );

  const setUserLocaleAsync = useCallback(
    async (nextLocale: DashboardUiLocale | null) => {
      localeChangeSeqRef.current += 1;
      const seq = localeChangeSeqRef.current;
      const nextEffective = nextLocale ?? browserLocale;

      if (nextEffective !== "en") {
        try {
          await loadLocaleNamespaces(nextEffective, I18N_NAMESPACES);
        } catch {
          // WARNING: fall back to the synchronous English baseline rather than failing a persisted preference switch on a transient chunk error.
        }
      }

      if (seq !== localeChangeSeqRef.current) {
        return;
      }

      writeCachedUiLocale(nextLocale);
      setUserLocale(nextLocale);
    },
    [browserLocale]
  );

  const syncAccountLocale = useCallback((raw: string | null | undefined) => {
    localeChangeSeqRef.current += 1;
    const normalized = normalizeDashboardUiLocale(raw);
    writeCachedUiLocale(normalized);
    setUserLocale(normalized);
  }, []);

  const isLoadingLocale = isLocaleCacheLoading();

  const value = useMemo<DashboardI18nContextValue>(
    () => ({
      browserLocale,
      catalogRevision,
      dir,
      ensureNamespace,
      formatDate: (dateValue, options) =>
        formatLocaleDate(dateValue, locale, options),
      formatDateTime: (dateValue, options) =>
        formatLocaleDateTime(dateValue, locale, options),
      formatNumber: (numberValue, options) =>
        formatLocaleNumber(numberValue, locale, options),
      formatPercent: (ratioValue, options) =>
        formatLocalePercent(ratioValue, locale, options),
      isLoadingLocale,
      locale,
      setUserLocale: setUserLocaleAsync,
      syncAccountLocale,
      userLocale,
    }),
    [
      browserLocale,
      catalogRevision,
      dir,
      ensureNamespace,
      isLoadingLocale,
      locale,
      setUserLocaleAsync,
      syncAccountLocale,
      userLocale,
    ]
  );

  return <DashboardI18nContext value={value}>{children}</DashboardI18nContext>;
};

/** Returns active dashboard UI locale, direction, preferences, and Intl formatters. */
export const useI18n = () => useContext(DashboardI18nContext);

const createNamespaceTranslator = <N extends I18nNamespace>(
  namespace: N,
  catalog: NamespaceMessagesMap[N]
) => {
  const catalogRecord: Readonly<Record<string, string>> = catalog;

  const fallbackRecord: Readonly<Record<string, string>> =
    EN_BASE_CATALOGS[namespace];

  const translate: NamespaceTranslator<N> = (key, ...args) => {
    const template = catalogRecord[key] ?? fallbackRecord[key] ?? key;

    // SAFETY: NamespaceTranslator constrains args[0] to the message's placeholder record when present.
    const params = args[0] as
      | Readonly<Record<string, number | string>>
      | undefined;

    return interpolateMessage(template, params);
  };

  return translate;
};

/**
 * Returns a typed translator function `t(key, params?)` bound to one i18n
 * namespace. English renders synchronously; non-English locales lazily load
 * their chunk and re-render automatically when ready.
 */
export const useT = <N extends I18nNamespace>(namespace: N) => {
  const { catalogRevision, ensureNamespace, locale } =
    useContext(DashboardI18nContext);

  useEffect(() => {
    ensureNamespace(namespace);
  }, [ensureNamespace, namespace]);

  const loadedCatalog =
    catalogRevision >= 0 ? getCachedLocaleNamespace(locale, namespace) : null;

  const catalog = loadedCatalog ?? EN_BASE_CATALOGS[namespace];

  return useMemo(
    () => createNamespaceTranslator(namespace, catalog),
    [catalog, namespace]
  );
};
