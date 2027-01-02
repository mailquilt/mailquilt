import type { AccountMessages } from "../en/account.ts";

export const deAccount = {
  languageBrowserDefault: "Browserstandard ({language})",
  languageFieldLabel: "Dashboard-Sprache",
  languageHelper:
    "Ändert nur deine persönliche Dashboard-Oberfläche. Empfänger-E-Mails und öffentliche Seiten verwenden weiterhin die Sprache der jeweiligen Organisation.",
  languageSaveError:
    "Deine Oberflächensprache konnte nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut.",
  languageSavedBrowserDefaultToast: "Browserstandard-Sprache wird verwendet",
  languageSavedToast: "Oberflächensprache aktualisiert",
  languageSectionAbout:
    "Wähle die Sprache für deine persönliche Mailquilt-Dashboard-Oberfläche.",
  languageSectionTitle: "Oberflächensprache",
  loadFailedTitle: "Kontosicherheitseinstellungen konnten nicht geladen werden",
  loadingLabel: "Kontosicherheit wird geladen",
  pageDescription:
    "Schütze dein Konto mit Zwei-Faktor-Authentifizierung und verwalte angemeldete Geräte.",
  pageDescriptionHosted:
    "Schütze dein Konto, verwalte angemeldete Geräte und steuere Onboarding-E-Mails.",
  pageTitle: "Kontosicherheit",
  tabEmails: "E-Mails",
  tabSessions: "Sitzungen",
  tabSignInTwoFactor: "Anmeldung & 2FA",
} as const satisfies AccountMessages;
