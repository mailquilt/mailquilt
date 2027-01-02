import { Schema } from "effect";

import type { TextDirection } from "./recipient-locales.ts";

/**
 * Shipped dashboard UI BCP-47 locale codes (`#870`).
 *
 * @public
 */
export const DASHBOARD_UI_LOCALES = [
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
] as const;

/**
 * Validated dashboard UI locale code.
 *
 * @public
 */
export const DashboardUiLocaleSchema = Schema.Literals(DASHBOARD_UI_LOCALES);

/** @public */
export type DashboardUiLocale = typeof DashboardUiLocaleSchema.Type;

/**
 * Fallback dashboard UI locale when no preference or browser match applies.
 *
 * @public
 */
export const DEFAULT_DASHBOARD_UI_LOCALE: DashboardUiLocale = "en";

/**
 * Display and layout metadata for one shipped dashboard UI locale.
 *
 * @public
 */
export interface DashboardUiLocaleInfo {
  readonly code: DashboardUiLocale;
  readonly dir: TextDirection;
  readonly englishName: string;
  readonly nativeName: string;
}

/**
 * Ordered catalog of all shipped dashboard UI locales.
 *
 * @public
 */
export const DASHBOARD_UI_LOCALE_CATALOG: readonly DashboardUiLocaleInfo[] = [
  { code: "en", dir: "ltr", englishName: "English", nativeName: "English" },
  { code: "de", dir: "ltr", englishName: "German", nativeName: "Deutsch" },
  { code: "fr", dir: "ltr", englishName: "French", nativeName: "Français" },
  { code: "es", dir: "ltr", englishName: "Spanish", nativeName: "Español" },
  { code: "it", dir: "ltr", englishName: "Italian", nativeName: "Italiano" },
  {
    code: "pt",
    dir: "ltr",
    englishName: "Portuguese",
    nativeName: "Português",
  },
] as const;

/**
 * Lookup map from shipped dashboard UI locale code to its metadata.
 *
 * @public
 */
export const DASHBOARD_UI_LOCALE_INFO: Record<
  DashboardUiLocale,
  DashboardUiLocaleInfo
> = {
  de: { code: "de", dir: "ltr", englishName: "German", nativeName: "Deutsch" },
  en: { code: "en", dir: "ltr", englishName: "English", nativeName: "English" },
  es: { code: "es", dir: "ltr", englishName: "Spanish", nativeName: "Español" },
  fr: { code: "fr", dir: "ltr", englishName: "French", nativeName: "Français" },
  it: {
    code: "it",
    dir: "ltr",
    englishName: "Italian",
    nativeName: "Italiano",
  },
  pt: {
    code: "pt",
    dir: "ltr",
    englishName: "Portuguese",
    nativeName: "Português",
  },
};

const DASHBOARD_UI_LOCALE_SET = new Set<string>(DASHBOARD_UI_LOCALES);

const RTL_PRIMARY_LANGUAGE_SUBTAGS = new Set<string>([
  "ar",
  "ckb",
  "dv",
  "fa",
  "he",
  "iw",
  "ps",
  "sd",
  "ug",
  "ur",
  "yi",
]);

const primaryLanguageSubtag = (value: string | null | undefined) => {
  if (value === null || value === undefined) {
    return null;
  }

  const normalized = value.trim().replaceAll("_", "-").toLowerCase();

  if (normalized === "") {
    return null;
  }

  const separator = normalized.indexOf("-");

  return separator === -1 ? normalized : normalized.slice(0, separator);
};

/**
 * Normalizes a BCP-47 language tag (such as `"de-AT"` or `"pt-BR"`) to a
 * shipped `DashboardUiLocale`, returning `null` when unsupported.
 *
 * @public
 */
export const normalizeDashboardUiLocale = (
  value: string | null | undefined
) => {
  const primary = primaryLanguageSubtag(value);

  if (primary === null || !DASHBOARD_UI_LOCALE_SET.has(primary)) {
    return null;
  }

  // SAFETY: verified membership in DASHBOARD_UI_LOCALE_SET above.
  return primary as DashboardUiLocale;
};

/**
 * Resolves an ordered browser language preference list (`navigator.languages`)
 * to the first shipped `DashboardUiLocale`, falling back to `"en"`.
 *
 * @public
 */
export const resolveBrowserDashboardLocale = (
  languages: readonly (string | null | undefined)[] | null | undefined
) => {
  if (languages !== null && languages !== undefined) {
    for (const candidate of languages) {
      const matched = normalizeDashboardUiLocale(candidate);

      if (matched !== null) {
        return matched;
      }
    }
  }

  return DEFAULT_DASHBOARD_UI_LOCALE;
};

/**
 * Returns the HTML writing direction (`"ltr"` or `"rtl"`) for any BCP-47
 * dashboard UI locale, including future RTL locales such as Arabic (`"ar"`)
 * and Hebrew (`"he"`).
 *
 * @public
 */
export const dashboardTextDirectionOf = (locale: string | null | undefined) => {
  const primary = primaryLanguageSubtag(locale);

  if (primary !== null && RTL_PRIMARY_LANGUAGE_SUBTAGS.has(primary)) {
    return "rtl" as const;
  }

  return "ltr" as const;
};

/**
 * Signed-in user's preferred dashboard UI locale (`null` follows browser language).
 *
 * @public
 */
export class AccountUiLocalePreference extends Schema.Class<AccountUiLocalePreference>(
  "AccountUiLocalePreference"
)({
  uiLocale: Schema.NullOr(DashboardUiLocaleSchema),
}) {}

/**
 * Payload for updating the signed-in user's preferred dashboard UI locale.
 *
 * @public
 */
export const UpdateAccountUiLocaleInput = Schema.Struct({
  uiLocale: Schema.NullOr(DashboardUiLocaleSchema),
});
