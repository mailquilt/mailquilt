import type { AccountMessages } from "../en/account.ts";

export const itAccount = {
  languageBrowserDefault: "Predefinita del browser ({language})",
  languageFieldLabel: "Lingua della dashboard",
  languageHelper:
    "Cambia solo la tua interfaccia personale della dashboard. Le e-mail ai destinatari e le pagine pubbliche continuano a usare la lingua configurata per ciascuna organizzazione.",
  languageSaveError:
    "Mailquilt non ha potuto salvare la lingua dell’interfaccia. Controlla la connessione e riprova.",
  languageSavedBrowserDefaultToast: "Lingua predefinita del browser in uso",
  languageSavedToast: "Lingua dell’interfaccia aggiornata",
  languageSectionAbout:
    "Scegli la lingua per la tua interfaccia personale della dashboard Mailquilt.",
  languageSectionTitle: "Lingua dell’interfaccia",
  loadFailedTitle:
    "Impossibile caricare le impostazioni di sicurezza dell’account",
  loadingLabel: "Caricamento sicurezza account",
  pageDescription:
    "Proteggi il tuo account con l’autenticazione a due fattori e gestisci i dispositivi connessi.",
  pageDescriptionHosted:
    "Proteggi il tuo account, gestisci i dispositivi connessi e controlla le e-mail di onboarding.",
  pageTitle: "Sicurezza account",
  tabEmails: "E-mail",
  tabSessions: "Sessioni",
  tabSignInTwoFactor: "Accesso e 2FA",
} as const satisfies AccountMessages;
