import type { RecipientLocale } from "@repo/domain";

interface TrackingPrivacyCopy {
  readonly allowButton: string;
  readonly dir: "ltr" | "rtl";
  readonly heading: string;
  readonly isFallback: boolean;
  readonly noticeAllowed: string;
  readonly noticeTurnedOff: string;
  readonly offDescription: string;
  readonly offStatus: string;
  readonly onDescription: string;
  readonly onStatus: string;
  readonly resolvedLocale: RecipientLocale;
  readonly signupCheckboxLabel: string;
  readonly turnOffButton: string;
}

type TrackingPrivacyStrings = Omit<
  TrackingPrivacyCopy,
  "dir" | "isFallback" | "resolvedLocale"
>;

const ENGLISH_COPY: TrackingPrivacyStrings = {
  allowButton: "Allow open and click measurement",
  heading: "Email tracking privacy",
  noticeAllowed: "Open and click measurement is now on for your emails.",
  noticeTurnedOff: "Open and click measurement is now off for your emails.",
  offDescription:
    "No open-tracking pixel or personalized link redirect is added to your emails.",
  offStatus: "Off (privacy-protected)",
  onDescription:
    "Emails may include an open-tracking pixel and personalized links to measure engagement.",
  onStatus: "On",
  signupCheckboxLabel:
    "Allow email open and link click measurement so we can improve future editions (optional).",
  turnOffButton: "Turn off open and click measurement",
};

const FRENCH_COPY: TrackingPrivacyStrings = {
  allowButton: "Autoriser la mesure des ouvertures et des clics",
  heading: "Confidentialité du suivi des courriels",
  noticeAllowed:
    "La mesure des ouvertures et des clics est maintenant activée pour vos messages.",
  noticeTurnedOff:
    "La mesure des ouvertures et des clics est maintenant désactivée pour vos messages.",
  offDescription:
    "Aucun pixel de suivi d’ouverture ni lien de redirection personnalisé n’est ajouté à vos messages.",
  offStatus: "Désactivé (protégé)",
  onDescription:
    "Les messages peuvent inclure un pixel de suivi d’ouverture et des liens personnalisés afin de mesurer l’engagement.",
  onStatus: "Activé",
  signupCheckboxLabel:
    "Autoriser la mesure des ouvertures et des clics afin d’améliorer les prochaines éditions (facultatif).",
  turnOffButton: "Désactiver la mesure des ouvertures et des clics",
};

const FRENCH_CA_COPY: TrackingPrivacyStrings = {
  ...FRENCH_COPY,
  allowButton: "Autoriser la mesure des ouvertures et des clics",
  heading: "Confidentialité du suivi des courriels",
  noticeAllowed:
    "La mesure des ouvertures et des clics est maintenant activée pour vos courriels.",
  noticeTurnedOff:
    "La mesure des ouvertures et des clics est maintenant désactivée pour vos courriels.",
  offDescription:
    "Aucun pixel de suivi d’ouverture ni lien de redirection personnalisé n’est ajouté à vos courriels.",
  onDescription:
    "Vos courriels peuvent inclure un pixel de suivi d’ouverture et des liens personnalisés pour améliorer les prochaines éditions.",
  signupCheckboxLabel:
    "Autoriser la mesure des ouvertures et des clics afin que nous puissions améliorer les prochaines éditions (facultatif).",
  turnOffButton: "Désactiver la mesure des ouvertures et des clics",
};

const BY_LOCALE: Readonly<
  Partial<Record<RecipientLocale, TrackingPrivacyStrings>>
> = {
  en: ENGLISH_COPY,
  fr: FRENCH_COPY,
  "fr-CA": FRENCH_CA_COPY,
};

/** Returns tracking privacy copy for `locale`, defaulting to English with explicit locale metadata. */
export const trackingPrivacyCopy = (locale: RecipientLocale) => {
  const localized = BY_LOCALE[locale];

  if (localized !== undefined) {
    return {
      ...localized,
      dir: "ltr" as const,
      isFallback: false,
      resolvedLocale: locale,
    } satisfies TrackingPrivacyCopy;
  }

  return {
    ...ENGLISH_COPY,
    dir: "ltr" as const,
    isFallback: true,
    resolvedLocale: "en" as const,
  } satisfies TrackingPrivacyCopy;
};
