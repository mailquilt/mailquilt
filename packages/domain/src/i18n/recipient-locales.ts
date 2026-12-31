import { Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** All 50 supported recipient-facing BCP-47 locale codes. */
export const RECIPIENT_LOCALES = [
  "en",
  "de",
  "fr",
  "fr-CA",
  "es",
  "it",
  "nl",
  "pt",
  "pt-BR",
  "pl",
  "cs",
  "sk",
  "hu",
  "ro",
  "ca",
  "sv",
  "nb",
  "da",
  "fi",
  "is",
  "et",
  "lv",
  "lt",
  "el",
  "bg",
  "hr",
  "sl",
  "sr",
  "uk",
  "ru",
  "tr",
  "ar",
  "he",
  "fa",
  "ur",
  "ja",
  "ko",
  "zh-CN",
  "zh-TW",
  "vi",
  "th",
  "id",
  "ms",
  "fil",
  "hi",
  "bn",
  "ta",
  "te",
  "mr",
  "af",
] as const;

/** Supported recipient-facing locale code. */
export const RecipientLocaleSchema = Schema.Literals(RECIPIENT_LOCALES);

export type RecipientLocale = typeof RecipientLocaleSchema.Type;

/** Default recipient-facing locale for new Organizations and fallback paths. */
export const DEFAULT_RECIPIENT_LOCALE: RecipientLocale = "en";

/** Writing direction for a recipient locale. */
export type TextDirection = "ltr" | "rtl";

/** Display and layout metadata for one supported recipient locale. */
export interface RecipientLocaleInfo {
  readonly code: RecipientLocale;
  readonly dir: TextDirection;
  readonly englishName: string;
  readonly nativeName: string;
}

/** Ordered catalog of all 50 supported recipient locales. */
export const RECIPIENT_LOCALE_CATALOG: readonly RecipientLocaleInfo[] = [
  { code: "en", dir: "ltr", englishName: "English", nativeName: "English" },
  { code: "de", dir: "ltr", englishName: "German", nativeName: "Deutsch" },
  { code: "fr", dir: "ltr", englishName: "French", nativeName: "Français" },
  {
    code: "fr-CA",
    dir: "ltr",
    englishName: "French (Canada)",
    nativeName: "Français (Canada)",
  },
  { code: "es", dir: "ltr", englishName: "Spanish", nativeName: "Español" },
  { code: "it", dir: "ltr", englishName: "Italian", nativeName: "Italiano" },
  { code: "nl", dir: "ltr", englishName: "Dutch", nativeName: "Nederlands" },
  {
    code: "pt",
    dir: "ltr",
    englishName: "Portuguese",
    nativeName: "Português",
  },
  {
    code: "pt-BR",
    dir: "ltr",
    englishName: "Portuguese (Brazil)",
    nativeName: "Português (Brasil)",
  },
  { code: "pl", dir: "ltr", englishName: "Polish", nativeName: "Polski" },
  { code: "cs", dir: "ltr", englishName: "Czech", nativeName: "Čeština" },
  { code: "sk", dir: "ltr", englishName: "Slovak", nativeName: "Slovenčina" },
  { code: "hu", dir: "ltr", englishName: "Hungarian", nativeName: "Magyar" },
  { code: "ro", dir: "ltr", englishName: "Romanian", nativeName: "Română" },
  { code: "ca", dir: "ltr", englishName: "Catalan", nativeName: "Català" },
  { code: "sv", dir: "ltr", englishName: "Swedish", nativeName: "Svenska" },
  {
    code: "nb",
    dir: "ltr",
    englishName: "Norwegian Bokmål",
    nativeName: "Norsk bokmål",
  },
  { code: "da", dir: "ltr", englishName: "Danish", nativeName: "Dansk" },
  { code: "fi", dir: "ltr", englishName: "Finnish", nativeName: "Suomi" },
  { code: "is", dir: "ltr", englishName: "Icelandic", nativeName: "Íslenska" },
  { code: "et", dir: "ltr", englishName: "Estonian", nativeName: "Eesti" },
  { code: "lv", dir: "ltr", englishName: "Latvian", nativeName: "Latviešu" },
  {
    code: "lt",
    dir: "ltr",
    englishName: "Lithuanian",
    nativeName: "Lietuvių",
  },
  { code: "el", dir: "ltr", englishName: "Greek", nativeName: "Ελληνικά" },
  {
    code: "bg",
    dir: "ltr",
    englishName: "Bulgarian",
    nativeName: "Български",
  },
  { code: "hr", dir: "ltr", englishName: "Croatian", nativeName: "Hrvatski" },
  {
    code: "sl",
    dir: "ltr",
    englishName: "Slovenian",
    nativeName: "Slovenščina",
  },
  { code: "sr", dir: "ltr", englishName: "Serbian", nativeName: "Српски" },
  {
    code: "uk",
    dir: "ltr",
    englishName: "Ukrainian",
    nativeName: "Українська",
  },
  { code: "ru", dir: "ltr", englishName: "Russian", nativeName: "Русский" },
  { code: "tr", dir: "ltr", englishName: "Turkish", nativeName: "Türkçe" },
  { code: "ar", dir: "rtl", englishName: "Arabic", nativeName: "العربية" },
  { code: "he", dir: "rtl", englishName: "Hebrew", nativeName: "עברית" },
  { code: "fa", dir: "rtl", englishName: "Persian", nativeName: "فارسی" },
  { code: "ur", dir: "rtl", englishName: "Urdu", nativeName: "اردو" },
  { code: "ja", dir: "ltr", englishName: "Japanese", nativeName: "日本語" },
  { code: "ko", dir: "ltr", englishName: "Korean", nativeName: "한국어" },
  {
    code: "zh-CN",
    dir: "ltr",
    englishName: "Chinese (Simplified)",
    nativeName: "简体中文",
  },
  {
    code: "zh-TW",
    dir: "ltr",
    englishName: "Chinese (Traditional)",
    nativeName: "繁體中文",
  },
  {
    code: "vi",
    dir: "ltr",
    englishName: "Vietnamese",
    nativeName: "Tiếng Việt",
  },
  { code: "th", dir: "ltr", englishName: "Thai", nativeName: "ไทย" },
  {
    code: "id",
    dir: "ltr",
    englishName: "Indonesian",
    nativeName: "Bahasa Indonesia",
  },
  {
    code: "ms",
    dir: "ltr",
    englishName: "Malay",
    nativeName: "Bahasa Melayu",
  },
  { code: "fil", dir: "ltr", englishName: "Filipino", nativeName: "Filipino" },
  { code: "hi", dir: "ltr", englishName: "Hindi", nativeName: "हिन्दी" },
  { code: "bn", dir: "ltr", englishName: "Bengali", nativeName: "বাংলা" },
  { code: "ta", dir: "ltr", englishName: "Tamil", nativeName: "தமிழ்" },
  { code: "te", dir: "ltr", englishName: "Telugu", nativeName: "తెలుగు" },
  { code: "mr", dir: "ltr", englishName: "Marathi", nativeName: "मराठी" },
  {
    code: "af",
    dir: "ltr",
    englishName: "Afrikaans",
    nativeName: "Afrikaans",
  },
];

const buildLocaleInfoMap = () => {
  const map = new Map<RecipientLocale, RecipientLocaleInfo>();

  for (const entry of RECIPIENT_LOCALE_CATALOG) {
    map.set(entry.code, entry);
  }

  return map;
};

const LOCALE_INFO_MAP = buildLocaleInfoMap();

const buildLocaleInfoRecord = () =>
  // SAFETY: `RECIPIENT_LOCALE_CATALOG` contains an entry for every literal in `RECIPIENT_LOCALES`, verified by unit tests.
  Object.fromEntries(
    RECIPIENT_LOCALE_CATALOG.map((entry) => [entry.code, entry])
  ) as Record<RecipientLocale, RecipientLocaleInfo>;

/** Lookup table mapping each supported locale code to its metadata. */
export const RECIPIENT_LOCALE_INFO: Readonly<
  Record<RecipientLocale, RecipientLocaleInfo>
> = buildLocaleInfoRecord();

const isRecipientLocale = Schema.is(RecipientLocaleSchema);

const buildCanonicalLocaleLookup = () => {
  const map = new Map<string, RecipientLocale>();

  for (const code of RECIPIENT_LOCALES) {
    map.set(code.toLowerCase(), code);
  }

  return map;
};

const CANONICAL_LOCALE_LOOKUP = buildCanonicalLocaleLookup();

const BCP47_LOCALE_TAG =
  /^(?<language>[a-z]{2,3})(?:-(?<script>[a-z]{4}))?(?:-(?<region>[a-z]{2}|[0-9]{3}))?$/u;

const resolveChineseFallbackLocale = (
  script: string | undefined,
  region: string | undefined
) => {
  if (script === "hans" || region === "sg") {
    return "zh-CN" as const;
  }

  if (script === "hant" || region === "hk" || region === "mo") {
    return "zh-TW" as const;
  }

  return null;
};

/**
 * Normalizes a BCP-47 string (case-insensitive, accepting `_` or `-`
 * separators) to a canonical `RecipientLocale` in the 50-locale catalog,
 * falling back from standard regional or script subtags (for example
 * `en-US` -> `en`, `de-AT` -> `de`, `zh-Hans-CN` -> `zh-CN`) to the matching
 * catalog locale, or returning `null` when unsupported or malformed.
 */
export const normalizeRecipientLocale = (value: string | null | undefined) => {
  if (value === null || value === undefined) {
    return null;
  }

  const trimmed = value.trim();

  if (trimmed === "") {
    return null;
  }

  const normalized = trimmed.replaceAll("_", "-").toLowerCase();
  const exact = CANONICAL_LOCALE_LOOKUP.get(normalized);

  if (exact !== undefined) {
    return exact;
  }

  const match = BCP47_LOCALE_TAG.exec(normalized);
  const language = match?.groups?.language;

  if (language === undefined) {
    return null;
  }

  const { region, script } = match?.groups ?? {};

  if (region !== undefined) {
    const languageAndRegion = CANONICAL_LOCALE_LOOKUP.get(
      `${language}-${region}`
    );

    if (languageAndRegion !== undefined) {
      return languageAndRegion;
    }
  }

  if (language === "zh") {
    return resolveChineseFallbackLocale(script, region);
  }

  return CANONICAL_LOCALE_LOOKUP.get(language) ?? null;
};

/** Resolves a stored or unknown locale string to a supported `RecipientLocale`, defaulting to `"en"`. */
export const resolveRecipientLocale = (value: string | null | undefined) =>
  value !== null && value !== undefined && isRecipientLocale(value)
    ? value
    : (normalizeRecipientLocale(value) ?? DEFAULT_RECIPIENT_LOCALE);

/**
 * Resolves which configured variant locale a Contact receives:
 * 1. Exact case-insensitive BCP-47 match (`fr-CA` -> `fr-CA`)
 * 2. Progressive language-prefix match (`fr-CA` -> `fr`, `zh-Hant-TW` -> `zh-Hant` -> `zh`)
 * 3. Fallback to `defaultLocale` when unset or unmatched
 */
export const resolveRecipientLocaleVariant = (
  contactLocale: string | null | undefined,
  defaultLocale: RecipientLocale,
  availableLocales: readonly RecipientLocale[]
) => {
  const availableByLower = new Map<string, RecipientLocale>();
  availableByLower.set(defaultLocale.toLowerCase(), defaultLocale);

  for (const locale of availableLocales) {
    availableByLower.set(locale.toLowerCase(), locale);
  }

  if (contactLocale === null || contactLocale === undefined) {
    return { locale: defaultLocale, matchKind: "fallback" };
  }

  const trimmed = contactLocale.trim();

  if (trimmed === "") {
    return { locale: defaultLocale, matchKind: "fallback" };
  }

  const normalized = trimmed.replaceAll("_", "-").toLowerCase();
  const exact = availableByLower.get(normalized);

  if (exact !== undefined) {
    return { locale: exact, matchKind: "exact" };
  }

  const parts = normalized.split("-").filter((part) => part !== "");

  for (let len = parts.length - 1; len >= 1; len -= 1) {
    const prefix = parts.slice(0, len).join("-");
    const prefixMatch = availableByLower.get(prefix);

    if (prefixMatch !== undefined) {
      return { locale: prefixMatch, matchKind: "prefix" };
    }
  }

  return { locale: defaultLocale, matchKind: "fallback" };
};

/** Whether `locale` uses right-to-left script layout (`ar`, `he`, `fa`, `ur`). */
export const isRtlLocale = (locale: RecipientLocale) =>
  (LOCALE_INFO_MAP.get(locale)?.dir ?? "ltr") === "rtl";

/** Returns `"rtl"` for right-to-left recipient locales and `"ltr"` otherwise. */
export const textDirectionOf = (locale: RecipientLocale) =>
  (LOCALE_INFO_MAP.get(locale)?.dir ?? "ltr") satisfies TextDirection;

/** Maximum length in characters of an Organization's optional legal footer. */
export const MAX_LEGAL_FOOTER_LENGTH = 2000;

/**
 * Optional statutory legal disclosure text appended to an Organization's
 * marketing and double opt-in confirmation emails (for example, a German
 * § 5 DDG Impressum).
 */
export const LegalFooter = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter your legal footer text." }),
  Schema.isMaxLength(MAX_LEGAL_FOOTER_LENGTH, {
    message: `Use at most ${MAX_LEGAL_FOOTER_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * Form-input variant of `LegalFooter` allowing empty input (cleared to `null`
 * on save) while emitting clear length and NUL-byte errors directly.
 */
export const OptionalLegalFooter = Schema.Trim.check(
  Schema.isMaxLength(MAX_LEGAL_FOOTER_LENGTH, {
    message: `Use at most ${MAX_LEGAL_FOOTER_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Clean, editable starter template for a German § 5 DDG Impressum. */
export const GERMAN_IMPRESSUM_TEMPLATE = [
  "Angaben gemäß § 5 DDG",
  "Musterfirma GmbH, Musterstraße 1, 10115 Berlin",
  "Vertreten durch: Max Mustermann",
  "Registergericht: Amtsgericht Charlottenburg, HRB 123456",
  "USt-IdNr.: DE123456789",
  "Kontakt: kontakt@example.com",
].join("\n");
