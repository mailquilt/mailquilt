import type { DashboardUiLocale } from "@repo/domain";

import { EN_BASE_CATALOGS } from "./namespaces.ts";
import type { I18nNamespace, NamespaceMessagesMap } from "./namespaces.ts";

type NonEnglishLocale = Exclude<DashboardUiLocale, "en">;

const cache = new Map<string, NamespaceMessagesMap[I18nNamespace]>();

const inFlight = new Map<
  string,
  Promise<NamespaceMessagesMap[I18nNamespace]>
>();

const cacheListeners = new Set<() => void>();
let cacheVersion = 0;

const notifyCacheUpdated = () => {
  cacheVersion += 1;

  for (const listener of cacheListeners) {
    listener();
  }
};

const cacheKey = (locale: DashboardUiLocale, namespace: I18nNamespace) =>
  `${locale}:${namespace}`;

const COMMON_LOADERS: Record<
  NonEnglishLocale,
  () => Promise<NamespaceMessagesMap["common"]>
> = {
  de: async () => {
    const mod = await import("./locales/de/common.ts");

    return mod.deCommon;
  },
  es: async () => {
    const mod = await import("./locales/es/common.ts");

    return mod.esCommon;
  },
  fr: async () => {
    const mod = await import("./locales/fr/common.ts");

    return mod.frCommon;
  },
  it: async () => {
    const mod = await import("./locales/it/common.ts");

    return mod.itCommon;
  },
  pt: async () => {
    const mod = await import("./locales/pt/common.ts");

    return mod.ptCommon;
  },
};

const SHELL_LOADERS: Record<
  NonEnglishLocale,
  () => Promise<NamespaceMessagesMap["shell"]>
> = {
  de: async () => {
    const mod = await import("./locales/de/shell.ts");

    return mod.deShell;
  },
  es: async () => {
    const mod = await import("./locales/es/shell.ts");

    return mod.esShell;
  },
  fr: async () => {
    const mod = await import("./locales/fr/shell.ts");

    return mod.frShell;
  },
  it: async () => {
    const mod = await import("./locales/it/shell.ts");

    return mod.itShell;
  },
  pt: async () => {
    const mod = await import("./locales/pt/shell.ts");

    return mod.ptShell;
  },
};

const ACCOUNT_LOADERS: Record<
  NonEnglishLocale,
  () => Promise<NamespaceMessagesMap["account"]>
> = {
  de: async () => {
    const mod = await import("./locales/de/account.ts");

    return mod.deAccount;
  },
  es: async () => {
    const mod = await import("./locales/es/account.ts");

    return mod.esAccount;
  },
  fr: async () => {
    const mod = await import("./locales/fr/account.ts");

    return mod.frAccount;
  },
  it: async () => {
    const mod = await import("./locales/it/account.ts");

    return mod.itAccount;
  },
  pt: async () => {
    const mod = await import("./locales/pt/account.ts");

    return mod.ptAccount;
  },
};

const AUDIENCE_LOADERS: Record<
  NonEnglishLocale,
  () => Promise<NamespaceMessagesMap["audience"]>
> = {
  de: async () => {
    const mod = await import("./locales/de/audience.ts");

    return mod.deAudience;
  },
  es: async () => {
    const mod = await import("./locales/es/audience.ts");

    return mod.esAudience;
  },
  fr: async () => {
    const mod = await import("./locales/fr/audience.ts");

    return mod.frAudience;
  },
  it: async () => {
    const mod = await import("./locales/it/audience.ts");

    return mod.itAudience;
  },
  pt: async () => {
    const mod = await import("./locales/pt/audience.ts");

    return mod.ptAudience;
  },
};

const HOME_AUTH_LOADERS: Record<
  NonEnglishLocale,
  () => Promise<NamespaceMessagesMap["homeAuth"]>
> = {
  de: async () => {
    const mod = await import("./locales/de/home-auth.ts");

    return mod.deHomeAuth;
  },
  es: async () => {
    const mod = await import("./locales/es/home-auth.ts");

    return mod.esHomeAuth;
  },
  fr: async () => {
    const mod = await import("./locales/fr/home-auth.ts");

    return mod.frHomeAuth;
  },
  it: async () => {
    const mod = await import("./locales/it/home-auth.ts");

    return mod.itHomeAuth;
  },
  pt: async () => {
    const mod = await import("./locales/pt/home-auth.ts");

    return mod.ptHomeAuth;
  },
};

const SENDING_LOADERS: Record<
  NonEnglishLocale,
  () => Promise<NamespaceMessagesMap["sending"]>
> = {
  de: async () => {
    const mod = await import("./locales/de/sending.ts");

    return mod.deSending;
  },
  es: async () => {
    const mod = await import("./locales/es/sending.ts");

    return mod.esSending;
  },
  fr: async () => {
    const mod = await import("./locales/fr/sending.ts");

    return mod.frSending;
  },
  it: async () => {
    const mod = await import("./locales/it/sending.ts");

    return mod.itSending;
  },
  pt: async () => {
    const mod = await import("./locales/pt/sending.ts");

    return mod.ptSending;
  },
};

const SETTINGS_LOADERS: Record<
  NonEnglishLocale,
  () => Promise<NamespaceMessagesMap["settings"]>
> = {
  de: async () => {
    const mod = await import("./locales/de/settings.ts");

    return mod.deSettings;
  },
  es: async () => {
    const mod = await import("./locales/es/settings.ts");

    return mod.esSettings;
  },
  fr: async () => {
    const mod = await import("./locales/fr/settings.ts");

    return mod.frSettings;
  },
  it: async () => {
    const mod = await import("./locales/it/settings.ts");

    return mod.itSettings;
  },
  pt: async () => {
    const mod = await import("./locales/pt/settings.ts");

    return mod.ptSettings;
  },
};

const NAMESPACE_LOADERS = {
  account: ACCOUNT_LOADERS,
  audience: AUDIENCE_LOADERS,
  common: COMMON_LOADERS,
  homeAuth: HOME_AUTH_LOADERS,
  sending: SENDING_LOADERS,
  settings: SETTINGS_LOADERS,
  shell: SHELL_LOADERS,
} as const;

/** Subscribes to locale chunk cache completions and in-flight state changes. */
export const subscribeLocaleCache = (listener: () => void) => {
  cacheListeners.add(listener);

  return () => {
    cacheListeners.delete(listener);
  };
};

/** Returns a monotonically increasing snapshot version of the locale chunk cache. */
export const getLocaleCacheVersion = () => cacheVersion;

/** Whether any non-English locale namespace chunk is currently loading. */
export const isLocaleCacheLoading = () => inFlight.size > 0;

/**
 * Synchronously returns the cached message catalog for `(locale, namespace)`,
 * or `null` if the non-English chunk has not finished loading yet. English
 * (`"en"`) always returns synchronously from the bundled baseline.
 */
export const getCachedLocaleNamespace = <N extends I18nNamespace>(
  locale: DashboardUiLocale,
  namespace: N
) => {
  if (locale === "en") {
    // SAFETY: EN_BASE_CATALOGS[namespace] satisfies NamespaceMessagesMap[N] by construction.
    return EN_BASE_CATALOGS[namespace] as NamespaceMessagesMap[N];
  }

  // SAFETY: cache entries under `${locale}:${namespace}` store NamespaceMessagesMap[N].
  return (cache.get(cacheKey(locale, namespace)) ?? null) as
    | NamespaceMessagesMap[N]
    | null;
};

/**
 * Lazily loads and caches a single `(locale, namespace)` catalog chunk via
 * dynamic `import()`. Concurrent requests for the same chunk share one promise.
 */
export const loadLocaleNamespace = <N extends I18nNamespace>(
  locale: DashboardUiLocale,
  namespace: N
) => {
  if (locale === "en") {
    // SAFETY: EN_BASE_CATALOGS[namespace] satisfies NamespaceMessagesMap[N] by construction.
    return Promise.resolve(
      EN_BASE_CATALOGS[namespace] as NamespaceMessagesMap[N]
    );
  }

  const key = cacheKey(locale, namespace);
  const existing = cache.get(key);

  if (existing !== undefined) {
    // SAFETY: cache entries under key store NamespaceMessagesMap[N].
    return Promise.resolve(existing as NamespaceMessagesMap[N]);
  }

  const pending = inFlight.get(key);

  if (pending !== undefined) {
    // SAFETY: inFlight entries under key resolve to NamespaceMessagesMap[N].
    return pending as Promise<NamespaceMessagesMap[N]>;
  }

  const loader = NAMESPACE_LOADERS[namespace][locale];

  const fetchAndCache = async () => {
    try {
      const catalog = await loader();
      cache.set(key, catalog);
      inFlight.delete(key);
      notifyCacheUpdated();

      return catalog;
    } catch (error) {
      inFlight.delete(key);
      notifyCacheUpdated();
      throw error;
    }
  };

  const loading = fetchAndCache();

  inFlight.set(key, loading);
  notifyCacheUpdated();

  // SAFETY: NAMESPACE_LOADERS[namespace] always resolves to NamespaceMessagesMap[N].
  return loading as Promise<NamespaceMessagesMap[N]>;
};

/** Loads a batch of namespaces for a locale in parallel. */
export const loadLocaleNamespaces = async (
  locale: DashboardUiLocale,
  namespaces: readonly I18nNamespace[]
) => {
  if (locale === "en") {
    return;
  }

  await Promise.all(
    namespaces.map((namespace) => loadLocaleNamespace(locale, namespace))
  );
};

/** Clears the in-memory locale chunk cache (for isolated unit tests). */
export const resetLocaleLoaderCache = () => {
  cache.clear();
  inFlight.clear();
  notifyCacheUpdated();
};
