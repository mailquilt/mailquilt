import type { RecipientLocale } from "@repo/domain";

interface TrackingPrivacyCopy {
  readonly allowButton: string;
  readonly heading: string;
  readonly noticeAllowed: string;
  readonly noticeTurnedOff: string;
  readonly offDescription: string;
  readonly offStatus: string;
  readonly onDescription: string;
  readonly onStatus: string;
  readonly signupCheckboxLabel: string;
  readonly turnOffButton: string;
}

const ENGLISH_COPY: TrackingPrivacyCopy = {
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

const FRENCH_COPY: TrackingPrivacyCopy = {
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

const FRENCH_CA_COPY: TrackingPrivacyCopy = {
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
  Partial<Record<RecipientLocale, TrackingPrivacyCopy>>
> = {
  en: ENGLISH_COPY,
  fr: FRENCH_COPY,
  "fr-CA": FRENCH_CA_COPY,
};

/** Returns tracking privacy copy for `locale`, defaulting to English. */
export const trackingPrivacyCopy = (locale: RecipientLocale) =>
  BY_LOCALE[locale] ?? ENGLISH_COPY;
