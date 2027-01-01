import type { RecipientLocale } from "@repo/domain";

interface ReconfirmPageCopy {
  readonly confirmBody: string;
  readonly confirmButton: string;
  readonly confirmExpiredLine: string;
  readonly confirmExpiryLine: string;
  readonly confirmTitle: string;
  readonly confirmedBody: string;
  readonly confirmedNotice: string;
  readonly confirmedTitle: string;
  readonly rateLimitedBody: string;
  readonly rateLimitedTitle: string;
  readonly unavailableBody: string;
  readonly unavailableTitle: string;
}

const ENGLISH_COPY: ReconfirmPageCopy = {
  confirmBody:
    "You asked to receive emails from {list} sent by {organization}. Confirm below to keep receiving them with express consent for {email}.",
  confirmButton: "Confirm express consent",
  confirmExpiredLine: "Current implied consent expired on {date}.",
  confirmExpiryLine: "Current implied consent expires on {date}.",
  confirmTitle: "Confirm you still want our emails",
  confirmedBody:
    "We recorded express consent for {email} on {list}. You can change your email preferences anytime.",
  confirmedNotice:
    "Your subscription now has express consent with no automatic expiry.",
  confirmedTitle: "Express consent recorded",
  rateLimitedBody: "Please wait a moment and try opening this link again.",
  rateLimitedTitle: "Too many requests",
  unavailableBody:
    "This re-confirmation link is expired, invalid, or has already been used. No changes were made.",
  unavailableTitle: "Link unavailable",
};

const FRENCH_COPY: ReconfirmPageCopy = {
  confirmBody:
    "Vous recevez des messages de {list} envoyés par {organization}. Confirmez ci-dessous pour continuer à les recevoir avec un consentement exprès pour {email}.",
  confirmButton: "Confirmer mon consentement exprès",
  confirmExpiredLine: "Le consentement tacite actuel a expiré le {date}.",
  confirmExpiryLine: "Le consentement tacite actuel expire le {date}.",
  confirmTitle: "Confirmez que vous souhaitez toujours recevoir nos messages",
  confirmedBody:
    "Nous avons enregistré le consentement exprès de {email} pour {list}. Vous pouvez modifier vos préférences à tout moment.",
  confirmedNotice:
    "Votre abonnement dispose désormais d’un consentement exprès sans expiration automatique.",
  confirmedTitle: "Consentement exprès enregistré",
  rateLimitedBody: "Veuillez patienter un instant avant de rouvrir ce lien.",
  rateLimitedTitle: "Trop de requêtes",
  unavailableBody:
    "Ce lien de reconfirmation est expiré, invalide ou a déjà été utilisé. Aucune modification n’a été effectuée.",
  unavailableTitle: "Lien indisponible",
};

const FRENCH_CA_COPY: ReconfirmPageCopy = {
  ...FRENCH_COPY,
  confirmBody:
    "Vous recevez des courriels de {list} envoyés par {organization}. Confirmez ci-dessous pour continuer à les recevoir avec un consentement exprès pour {email}.",
  confirmTitle: "Confirmez que vous souhaitez toujours recevoir nos courriels",
};

const BY_LOCALE: Readonly<Partial<Record<RecipientLocale, ReconfirmPageCopy>>> =
  {
    en: ENGLISH_COPY,
    fr: FRENCH_COPY,
    "fr-CA": FRENCH_CA_COPY,
  };

/** Returns localized copy for `/reconfirm`, falling back to English. */
export const reconfirmPageCopy = (locale: RecipientLocale) =>
  BY_LOCALE[locale] ?? ENGLISH_COPY;
