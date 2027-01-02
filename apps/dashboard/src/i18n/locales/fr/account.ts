import type { AccountMessages } from "../en/account.ts";

export const frAccount = {
  languageBrowserDefault: "Langue du navigateur ({language})",
  languageFieldLabel: "Langue du tableau de bord",
  languageHelper:
    "Modifie uniquement votre interface personnelle du tableau de bord. Les e-mails destinataires et pages publiques utilisent toujours la langue configurée pour chaque organisation.",
  languageSaveError:
    "Mailquilt n’a pas pu enregistrer votre langue d’interface. Vérifiez votre connexion, puis réessayez.",
  languageSavedBrowserDefaultToast: "Langue du navigateur utilisée",
  languageSavedToast: "Langue d’interface mise à jour",
  languageSectionAbout:
    "Choisissez la langue de votre interface personnelle Mailquilt.",
  languageSectionTitle: "Langue de l’interface",
  loadFailedTitle: "Impossible de charger les paramètres de sécurité du compte",
  loadingLabel: "Chargement de la sécurité du compte",
  pageDescription:
    "Protégez votre compte avec l’authentification à deux facteurs et gérez vos appareils connectés.",
  pageDescriptionHosted:
    "Protégez votre compte, gérez vos appareils connectés et réglez les e-mails d’intégration.",
  pageTitle: "Sécurité du compte",
  tabEmails: "E-mails",
  tabSessions: "Sessions",
  tabSignInTwoFactor: "Connexion et 2FA",
} as const satisfies AccountMessages;
