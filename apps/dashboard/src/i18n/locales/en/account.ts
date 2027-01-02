export const enAccount = {
  languageBrowserDefault: "Browser default ({language})",
  languageFieldLabel: "Dashboard language",
  languageHelper:
    "Only changes your personal dashboard interface. Organization recipient emails and public pages still use each organization’s configured language.",
  languageSaveError:
    "Mailquilt couldn’t save your interface language. Check your connection, then try again.",
  languageSavedBrowserDefaultToast: "Using browser default language",
  languageSavedToast: "Interface language updated",
  languageSectionAbout:
    "Choose the language for your personal Mailquilt dashboard interface.",
  languageSectionTitle: "Interface language",
  loadFailedTitle: "Account security settings didn’t load",
  loadingLabel: "Loading account security",
  pageDescription:
    "Protect your account with two-factor authentication and manage signed-in devices.",
  pageDescriptionHosted:
    "Protect your account, manage signed-in devices, and control onboarding email preferences.",
  pageTitle: "Account security",
  tabEmails: "Emails",
  tabSessions: "Sessions",
  tabSignInTwoFactor: "Sign-in & 2FA",
} as const satisfies Record<string, string>;

export type AccountMessages = Record<keyof typeof enAccount, string>;
