import type { HomeAuthMessages } from "../en/home-auth.ts";

export const deHomeAuth = {
  accountActiveSessionsEmptyDescription:
    "Für dein Konto wurden keine aktiven Sitzungen gefunden.",
  accountActiveSessionsEmptyTitle: "Keine aktiven Sitzungen",
  accountActiveSessionsHeading: "Aktive Sitzungen",
  accountActiveSessionsIntro: "Derzeit bei {email} angemeldete Geräte.",
  accountActiveSessionsLoadFailed:
    "Aktive Sitzungen konnten nicht geladen werden",
  accountActiveSessionsLoading: "Aktive Sitzungen werden geladen",
  accountAuthAppActive: "Authenticator-App aktiv",
  accountAuthAppQrAria: "QR-Code für Authenticator-App",
  accountAuthAppScanAbout:
    "Scanne den QR-Code mit deiner Authenticator-App und gib dann den 6-stelligen Code ein.",
  accountAuthAppTitle: "Authenticator-App",
  accountBackupCodesCopiedToast: "Backup-Codes kopiert",
  accountBackupCodesCopyButton: "Codes kopieren",
  accountBackupCodesCopyFallbackDesc: "Kopiere die Codes stattdessen manuell.",
  accountBackupCodesDownloadDone: "Codes gespeichert",
  accountBackupCodesHeading:
    "Backup-Codes. Speichere sie jetzt, sie werden nicht erneut angezeigt.",
  accountBackupCodesRegenAction: "Neue Codes erzeugen",
  accountBackupCodesRegenActionName: "Neue Backup-Codes erzeugen",
  accountBackupCodesRegenButton: "Backup-Codes erneuern",
  accountBackupCodesRegenDescription:
    "Neue Backup-Codes machen alle bisherigen ungenutzten Codes ungültig.",
  accountBackupCodesRegenTitle: "Backup-Codes erneuern",
  accountBackupCodesRegenToast: "Neue Backup-Codes erzeugt",
  accountClipboardErrorTitle: "Kein Zugriff auf die Zwischenablage",
  accountCurrentPasswordLabel: "Aktuelles Passwort",
  accountCurrentSession: "Aktuelle Sitzung",
  accountDeviceBrowserFallback: "Browser",
  accountDeviceOsUnknown: "Unbekanntes OS",
  accountDeviceUnknown: "Unbekanntes Gerät",
  accountDisableTwoFactorAction: "2FA deaktivieren",
  accountDisableTwoFactorActionName: "2FA deaktivieren",
  accountDisableTwoFactorDescription:
    "Dein Konto benötigt zur Anmeldung dann nur noch ein Passwort oder einen Magic-Link. Organisationseigentümer werden beim Deaktivieren benachrichtigt.",
  accountDisableTwoFactorTitle: "Zwei-Faktor-Authentifizierung deaktivieren",
  accountDisableTwoFactorToast: "Zwei-Faktor-Authentifizierung deaktiviert",
  accountEnableTwoFactorAbout:
    "Schütze dein Konto mit einer Authenticator-App wie 1Password, Apple Passwörter oder Google Authenticator.",
  accountEnableTwoFactorButton: "Authenticator-App einrichten",
  accountEnableTwoFactorBusy: "Einrichtung startet…",
  accountEnableTwoFactorIntro:
    "Bestätige dein aktuelles Passwort, um einen QR-Code und Backup-Codes zu erzeugen. 2FA erfordert ein Kontopasswort und ist für reine Google-, GitHub- oder Magic-Link-Konten nicht verfügbar.",
  accountEnableTwoFactorToast: "Zwei-Faktor-Authentifizierung aktiviert",
  accountLastActiveAt: "Zuletzt aktiv {when}",
  accountManualSetupKeyCopyFallbackDesc:
    "Kopiere den Schlüssel stattdessen manuell.",
  accountManualSetupKeyCopiedToast: "Einrichtungsschlüssel kopiert",
  accountManualSetupKeyLabel: "Manueller Einrichtungsschlüssel",
  accountOnboardingEmailsAbout:
    "Wähle, ob Mailquilt Cloud Willkommensmails, Einrichtungshinweise für Eigentümer und Admins sowie Testphasen-Erinnerungen sendet. Sicherheits- und Abrechnungshinweise erhältst du weiterhin.",
  accountOnboardingEmailsDescription:
    "Umfasst Willkommensmails, Hinweise nach 24–48 Stunden bei fehlendem Anbieter oder fehlender Domain sowie Erinnerungen 3–5 Tage und 1–2 Tage vor Ende der Testphase.",
  accountOnboardingEmailsLoadFailed:
    "Deine E-Mail-Einstellungen konnten nicht geladen werden",
  accountOnboardingEmailsSaveError:
    "Deine E-Mail-Einstellung konnte nicht gespeichert werden. Versuche es erneut.",
  accountOnboardingEmailsTitle: "Onboarding-E-Mails",
  accountOnboardingEmailsToggleLabel: "Onboarding-E-Mails erhalten",
  accountOnboardingEmailsTurnedOffToast: "Onboarding-E-Mails deaktiviert",
  accountOnboardingEmailsTurnedOnToast: "Onboarding-E-Mails aktiviert",
  accountReloadAndReturn: "Neu laden & zurück",
  accountReturnToOrg: "Zur Organisation",
  accountReturnToOrgBusy: "Sitzung wird bestätigt…",
  accountRevokeDeviceAria: "{device} widerrufen",
  accountRevokeOtherSessionsAction: "Andere Sitzungen beenden",
  accountRevokeOtherSessionsDescription:
    "Alle anderen bei {email} angemeldeten Geräte werden sofort abgemeldet. Deine aktuelle Sitzung bleibt aktiv.",
  accountRevokeOtherSessionsTitle: "Andere Sitzungen beenden",
  accountRevokeOtherSessionsToast: "Alle anderen Sitzungen beendet",
  accountRevokeSessionError:
    "Diese Sitzung konnte nicht beendet werden. Prüfe deine Verbindung und versuche es erneut.",
  accountRevokeSessionToast: "Sitzung beendet",
  accountRevokingBusy: "Wird beendet…",
  accountRevokingDeviceAria: "{device} wird beendet",
  accountSessionSyncFailedBanner:
    "2FA ist aktiviert, aber Mailquilt konnte deine Sitzung nicht aktualisieren.",
  accountSessionSyncRetry: "Sitzung erneut laden",
  accountSessionSyncRetryBusy: "Sitzung wird geladen…",
  accountSignedInAt: "Angemeldet {when}",
  accountTwoFactorEnabledAbout:
    "Dein Konto erfordert bei jeder Anmeldung einen 6-stelligen Authenticator- oder Backup-Code.",
  accountTwoFactorTitle: "Zwei-Faktor-Authentifizierung",
  accountUnknownIp: "Unbekannte IP",
  accountVerifyAndEnable: "Bestätigen & aktivieren",
  authAlreadyHaveAccount: "Bereits ein Konto?",
  authAlreadyVerified: "Bereits bestätigt?",
  authBackToSignIn: "Zurück zur Anmeldung",
  authBackupCodeLabel: "Backup-Code",
  authBackupCodeRequired: "Gib einen deiner Backup-Codes ein.",
  authCallbackAccessDenied:
    "Anmeldung abgebrochen. Versuche es erneut, wenn du bereit bist.",
  authCallbackAccountAlreadyLinked:
    "Dieses Konto ist bereits mit einem anderen Mailquilt-Konto verknüpft.",
  authCallbackAccountNotLinked:
    "Dieses Konto konnte nicht verknüpft werden. Bestätige zuerst deine E-Mail-Adresse oder melde dich per E-Mail an.",
  authCallbackEmailDoesNotMatch:
    "Die E-Mail-Adresse deines Anbieters stimmt nicht mit diesem Konto überein.",
  authCallbackEmailNotFound:
    "Dein Anbieter hat keine E-Mail-Adresse geteilt. Nutze eine andere Anmeldemethode.",
  authCallbackEmailNotVerified:
    "Dein Anbieterkonto benötigt eine bestätigte E-Mail-Adresse zur Anmeldung.",
  authCallbackExpiredToken:
    "Dieser Anmeldelink ist abgelaufen. Fordere einen neuen Link an.",
  authCallbackFailedTryAgain:
    "Anmeldung konnte nicht abgeschlossen werden. Versuche es erneut.",
  authCallbackFailedTrySignInAgain:
    "Anmeldung konnte nicht abgeschlossen werden. Melde dich erneut an.",
  authCallbackInternalError:
    "Bei der Anmeldung ist ein Fehler aufgetreten. Versuche es erneut.",
  authCallbackInvalidToken:
    "Dieser Anmeldelink ist ungültig oder wurde bereits genutzt. Fordere einen neuen Link an.",
  authCallbackProviderNotFound:
    "Dieser Anmeldeanbieter ist auf dieser Mailquilt-Instanz nicht verfügbar.",
  authCallbackSessionExpired:
    "Deine Anmeldesitzung ist abgelaufen. Melde dich erneut an.",
  authCallbackSignUpClosed:
    "Registrierungen sind auf dieser Mailquilt-Instanz nur auf Einladung möglich. Bitte die zuständige Person um eine Einladung.",
  authCallbackUnableToGetUserInfo:
    "Dein Profil konnte vom Anbieter nicht geladen werden. Versuche es erneut.",
  authCallbackUnableToLinkAccount:
    "Dieses Konto konnte nicht verknüpft werden. Melde dich stattdessen per E-Mail an.",
  authCaptchaLabel: "Sicherheitsprüfung",
  authCaptchaLoadFailed: "Sicherheitsprüfung konnte nicht geladen werden.",
  authCaptchaRequired:
    "Schließe die Sicherheitsprüfung ab und versuche es erneut.",
  authCheckEmailHeading: "Prüfe dein Postfach",
  authCheckEmailSpamNote:
    "Nach einer Minute nicht da? Prüfe deinen Spam- und Werbung-Ordner.",
  authCheckInboxDescriptionAfterEmail:
    " gesendet. Öffne ihn, um dein Konto fertigzustellen. Der Link ist eine Stunde gültig.",
  authCheckInboxDescriptionBeforeEmail: "Wir haben einen Link an ",
  authCheckInboxDescriptionNoEmail:
    "Öffne den gesendeten Link, um dein Konto fertigzustellen. Nichts erhalten? Gib deine E-Mail für einen neuen Link ein.",
  authCheckInboxHeading: "Prüfe dein Postfach",
  authCheckInboxSpamPrefix:
    "Nach einer Minute nicht da? Prüfe Spam und Werbung oder ",
  authCheckInboxUseDifferentAddress: "verwende eine andere Adresse",
  authCreateAccountButton: "Konto erstellen",
  authCreateAccountLink: "Konto erstellen",
  authCreatingAccountBusy: "Konto wird erstellt…",
  authEmailLabel: "E-Mail",
  authEmailSignInLinkInstead: "Stattdessen Anmeldelink senden",
  authEmailVerifiedDescription: "Deine E-Mail-Adresse ist bestätigt.",
  authEmailVerifiedTitle: "E-Mail bestätigt",
  authErrorCaptchaFailed:
    "Schließe die Sicherheitsprüfung ab und versuche es erneut.",
  authErrorExpiredToken:
    "Dieser Link ist abgelaufen. Fordere einen neuen Link an.",
  authErrorFallback: "Etwas ist schiefgelaufen. Versuche es erneut.",
  authErrorInvalidCode:
    "Dieser Bestätigungscode stimmt nicht. Prüfe ihn und versuche es erneut.",
  authErrorInvalidCredentials: "E-Mail oder Passwort ist falsch.",
  authErrorInvalidPassword: "Dein Passwort ist falsch.",
  authErrorInvalidToken:
    "Dieser Link funktioniert nicht. Fordere einen neuen Link an.",
  authErrorInvalidTwoFactorCookie:
    "Dein Bestätigungsfenster ist abgelaufen. Melde dich erneut an.",
  authErrorPasswordCompromised:
    "Dieses Passwort stammt aus einem Datenleck. Wähle ein anderes Passwort.",
  authErrorPasswordNotSet:
    "Dieses Konto hat kein Passwort, da es per Social-Login oder Magic-Link erstellt wurde. 2FA erfordert derzeit ein Passwortkonto.",
  authErrorPasswordTooLong:
    "Verwende ein Passwort mit höchstens {max} Zeichen.",
  authErrorPasswordTooShort:
    "Verwende ein Passwort mit mindestens {min} Zeichen.",
  authErrorRateLimited: "Zu viele Versuche. Versuche es später erneut.",
  authErrorRecentSignInRequired:
    "Diese Aktion erfordert eine Anmeldung innerhalb der letzten {minutes} Minuten. Bestätige deine Anmeldung, um fortzufahren.",
  authErrorSessionExpired:
    "Du wurdest abgemeldet. Melde dich erneut an, um fortzufahren.",
  authErrorSignUpClosed:
    "Registrierungen wurden auf dieser Mailquilt-Instanz gerade geschlossen. Bitte die zuständige Person um Zugang.",
  authErrorTooManyInvalidCodes:
    "Zu viele falsche Codes. Melde dich erneut an, um einen neuen anzufordern.",
  authErrorUnreachable:
    "Mailquilt ist nicht erreichbar. Prüfe deine Verbindung und versuche es erneut.",
  authForgotPasswordDescription:
    "Gib deine Konto-E-Mail ein und wir senden dir einen Link für ein neues Passwort.",
  authForgotPasswordHeading: "Passwort zurücksetzen",
  authForgotPasswordLink: "Passwort vergessen?",
  authForgotPasswordResend: "Link erneut senden",
  authForgotPasswordResendIn: "Link erneut senden in {seconds}s",
  authForgotPasswordResendStatus:
    "Falls ein Konto für {email} existiert, haben wir einen neuen Link gesendet.",
  authForgotPasswordSentAfterEmail:
    " existiert, haben wir dir einen Link zum Zurücksetzen gesendet. Er ist eine Stunde gültig.",
  authForgotPasswordSentBeforeEmail: "Falls ein Konto für ",
  authForgotPasswordSubmit: "Reset-Link senden",
  authForgotPasswordTryDifferentEmail: "Andere E-Mail testen",
  authForgotPasswordUnavailableDescription:
    "Auf dieser Mailquilt-Instanz sind noch keine Konto-E-Mails eingerichtet. Bitte deine Instanz-Administration um Hilfe.",
  authForgotPasswordUnavailableHeading: "Passwort-Reset nicht eingerichtet",
  authLinkDoesNotWorkDescription:
    "Der Link wurde vielleicht unvollständig kopiert. Gib deine E-Mail ein für einen neuen Link.",
  authLinkDoesNotWorkHeading: "Dieser Link funktioniert nicht",
  authLinkExpiredDescription:
    "Bestätigungslinks sind eine Stunde gültig. Gib deine E-Mail ein für einen neuen Link.",
  authLinkExpiredHeading: "Dieser Link ist abgelaufen",
  authMagicLinkSendAnother: "Neuen Link senden",
  authMagicLinkSendButton: "Anmeldelink senden",
  authMagicLinkSentDescription:
    "Öffne den Link in deiner E-Mail zur Anmeldung. Er läuft in 5 Minuten ab.",
  authMagicLinkSentTitle: "Wir haben einen Anmeldelink an {email} gesendet.",
  authMagicLinkUsePasswordInstead: "Mit Passwort anmelden",
  authNewPasswordLabel: "Neues Passwort",
  authNewToMailquilt: "Neu bei Mailquilt?",
  authOpenInbox: "{inbox} öffnen",
  authPasswordHint: "{min} bis {max} Zeichen.",
  authPasswordLabel: "Passwort",
  authRecentSignInConfirmAction: "Anmeldung bestätigen",
  authRecentSignInConfirmed:
    "Anmeldung bestätigt. Du kannst deine Aktion jetzt erneut ausführen.",
  authRecentSignInNeededPrefix: "Aktuelle Anmeldung nötig. {requirement}",
  authRecentSignInRequiredGeneric:
    "Erfordert eine Anmeldung in den letzten {minutes} Minuten.",
  authRecentSignInRequiredWithAction:
    "{action} erfordert eine Anmeldung in den letzten {minutes} Minuten.",
  authRememberedPassword: "Passwort doch bekannt?",
  authResetLinkExpiredAskAdmin:
    "Reset-Links sind eine Stunde gültig und nur einmal nutzbar. Bitte deine Instanz-Administration um Hilfe.",
  authResetLinkExpiredRequestNew:
    "Reset-Links sind eine Stunde gültig und nur einmal nutzbar. Fordere einen neuen Link für ein neues Passwort an.",
  authResetLinkInvalidAskAdmin:
    "Dieser Reset-Link ist abgelaufen, wurde bereits genutzt oder unvollständig kopiert. Bitte deine Instanz-Administration um Hilfe.",
  authResetLinkInvalidRequestNew:
    "Dieser Reset-Link ist abgelaufen, wurde bereits genutzt oder unvollständig kopiert. Fordere einen neuen Link für ein neues Passwort an.",
  authResetLinkRequestNewButton: "Neuen Link anfordern",
  authResetPasswordBusy: "Passwort wird gespeichert…",
  authResetPasswordButton: "Passwort zurücksetzen",
  authResetPasswordDescription:
    "Ein neues Passwort meldet alle bestehenden Sitzungen ab.",
  authResetPasswordHeading: "Neues Passwort wählen",
  authResetPasswordUpdatedDescription:
    "Dein neues Passwort wurde gespeichert und bestehende Sitzungen wurden abgemeldet. Melde dich mit dem neuen Passwort an.",
  authResetPasswordUpdatedHeading: "Passwort aktualisiert",
  authSendLinkBusy: "Link wird gesendet…",
  authSendVerificationLinkButton: "Neuen Link senden",
  authSendVerificationLinkError:
    "Der Link konnte nicht gesendet werden. Warte eine Minute und versuche es erneut.",
  authSendVerificationLinkSent:
    "Wir haben einen neuen Link an {email} gesendet.",
  authSendingBusy: "Wird gesendet…",
  authShowFieldAria: "{field} anzeigen",
  authSignInButton: "Anmelden",
  authSignInDescriptionDefault:
    "Mach bei deinen Kampagnen genau da weiter, wo du aufgehört hast.",
  authSignInDescriptionInvitation:
    "Melde dich mit der E-Mail-Adresse an, an die deine Einladung ging.",
  authSignInDescriptionJustSetUp:
    "Dein Admin-Konto ist bereit. Melde dich damit an.",
  authSignInDescriptionTwoFactor:
    "Bestätige deine Identität, um die Anmeldung abzuschließen.",
  authSignInDescriptionVerified:
    "Melde dich an, um deine Organisation einzurichten und loszulegen.",
  authSignInHeading: "Anmelden",
  authSignInTwoFactorHeading: "Zwei-Faktor-Prüfung",
  authSignUpClosedDescription:
    "Diese Mailquilt-Instanz ist nur auf Einladung zugänglich. Bitte die zuständige Person um Zugang.",
  authSignUpClosedHeading: "Registrierung geschlossen",
  authSignUpDescriptionHosted:
    "Starte deine 14-tägige Testphase. Ohne Kreditkarte, bis zu 10.000 E-Mails und 2 Organisationen.",
  authSignUpDescriptionSelfHosted:
    "Dauert eine Minute. Du bestätigst anschließend deine E-Mail-Adresse.",
  authSignUpHeading: "Konto erstellen",
  authSignUpStartTrialButton: "14 Tage kostenlos testen",
  authSigningInBusy: "Wird angemeldet…",
  authSocialContinueWith: "Weiter mit {provider}",
  authSocialContinuingBusy: "Weiter…",
  authSocialDivider: "oder per E-Mail",
  authStepUpCheckingMethods: "Anmeldemethoden werden geprüft…",
  authStepUpConfirmAction: "Anmeldung bestätigen",
  authStepUpConfirmBusy: "Wird bestätigt…",
  authStepUpConfirmPasswordTitle: "Passwort bestätigen",
  authStepUpConfirmSignInTitle: "Anmeldung bestätigen",
  authStepUpConfirmedDescription:
    "Du kannst die nächsten {minutes} Minuten fortfahren.",
  authStepUpConfirmedTitle: "Anmeldung bestätigt",
  authStepUpDefaultAction: "Diese Aktion",
  authStepUpDefaultTarget: "dieser Seite",
  authStepUpErrorFallback:
    "Dein Passwort konnte nicht bestätigt werden. Prüfe deine Verbindung und versuche es erneut.",
  authStepUpErrorInvalidPassword:
    "Falsches Passwort. Versuche es erneut oder melde dich anders an.",
  authStepUpErrorRateLimited:
    "Zu viele Versuche. Versuche es später erneut oder melde dich anders an.",
  authStepUpErrorSignInRequired:
    "Deine Sitzung ist abgelaufen. Melde dich erneut an.",
  authStepUpForgotLink: "Vergessen? Anders anmelden",
  authStepUpInOrg: " in {organization}",
  authStepUpPasswordMaxLength: "Höchstens {max} Zeichen verwenden.",
  authStepUpPasswordRequired: "Gib dein Passwort ein.",
  authStepUpPasswordlessGeneric:
    "Dein Konto meldet sich ohne Passwort an. Melde dich ab und neu an, um direkt zu {target} zurückzukehren.",
  authStepUpPasswordlessGitHub:
    "Dein Konto meldet sich über GitHub an. Melde dich ab und neu an, um direkt zu {target} zurückzukehren.",
  authStepUpPasswordlessGoogle:
    "Dein Konto meldet sich über Google an. Melde dich ab und neu an, um direkt zu {target} zurückzukehren.",
  authStepUpPasswordlessTwoFactor:
    "Dein Konto nutzt 2FA. Melde dich ab und mit deiner Authenticator-App neu an, um direkt zu {target} zurückzukehren.",
  authStepUpRetryingBusy: "Wird wiederholt…",
  authStepUpSessionRefreshError:
    "Dein Passwort wurde bestätigt, aber deine Sitzung konnte nicht aktualisiert werden. Lade die Seite neu oder versuche es erneut.",
  authStepUpSignOutAction: "Abmelden & zurückkehren",
  authStepUpSignOutBusy: "Wird abgemeldet…",
  authStepUpSignOutError:
    "Abmeldung fehlgeschlagen. Prüfe deine Verbindung und versuche es erneut.",
  authStepUpStatusError:
    "Deine Anmeldemethoden konnten nicht geprüft werden. Versuche es erneut oder melde dich ab und kehre hierher zurück.",
  authTotpCodeFormat: "Gib einen 6-stelligen Bestätigungscode ein.",
  authTotpCodeRequired: "Gib den 6-stelligen Code aus deiner App ein.",
  authTwoFactorBackupPrompt:
    "Gib einen ungenutzten Backup-Code ein, um die Anmeldung abzuschließen.",
  authTwoFactorTotpPrompt:
    "Gib den 6-stelligen Code aus deiner Authenticator-App ein, um die Anmeldung abzuschließen.",
  authTwoFactorUseAppCode: "Authenticator-Code nutzen",
  authTwoFactorUseBackupCode: "Backup-Code nutzen",
  authVerificationCodeLabel: "Bestätigungscode",
  authVerifyButton: "Bestätigen",
  authVerifyEmailFirstDescription:
    "Öffne den per E-Mail gesendeten Link, um die Registrierung abzuschließen.",
  authVerifyEmailFirstTitle: "Bestätige zuerst deine E-Mail-Adresse",
  authVerifyingBusy: "Wird geprüft…",
  authVerificationResendIn: "{label} in {seconds}s",
  authYourNameLabel: "Dein Name",
  homeActiveKeyMany: "{count} aktive Schlüssel",
  homeActiveKeyOne: "{count} aktiver Schlüssel",
  homeAddPostalAddress: "Postadresse hinzufügen",
  homeAddSendingDomain: "Domain hinzufügen",
  homeAgoDays: "vor {count} T.",
  homeAgoHours: "vor {count} Std.",
  homeAgoMinutes: "vor {count} Min.",
  homeApiAccessHeading: "API-Zugriff",
  homeApiKeysButton: "API-Schlüssel",
  homeApiKeysLoadFailed: "API-Schlüssel konnten gerade nicht geladen werden.",
  homeApiKeysNone: "Noch keine aktiven API-Schlüssel.",
  homeAudienceLabel: "Zielgruppe",
  homeAudienceWithSuppressed: "{lists}, {suppressed} gesperrt",
  homeCampaignCountMany: "{count} Kampagnen",
  homeCampaignCountOne: "{count} Kampagne",
  homeCampaignDescription: "Zielgruppe, letzte Sendungen und Versand-Setup.",
  homeCampaignRowPrepared: "vorbereitet",
  homeCampaignRowPreparing: "Wird vorbereitet…",
  homeCampaignRowSentRate: "{rate} gesendet",
  homeCampaignStatusCancelled: "Abgebrochen",
  homeCampaignStatusPaused: "Pausiert",
  homeCampaignStatusPreparing: "Wird vorbereitet",
  homeCampaignStatusSending: "Wird gesendet",
  homeCampaignSublineActive: "{status}, {when}",
  homeCampaignSublineActiveProvider: "{status}, {when}, {provider}",
  homeCampaignSublineDraft: "Entwurf, {day}",
  homeCampaignSublineDraftList: "Entwurf, {day}, {list}",
  homeCampaignSublineScheduled: "Geplant, {day} um {time}",
  homeCampaignSublineScheduledList: "Geplant, {day} um {time}, {list}",
  homeCampaignSublineSent: "Gesendet {day}",
  homeCampaignSublineSentProvider: "Gesendet {day}, {provider}",
  homeConnectProvider: "Anbieter verbinden",
  homeCreateApiKey: "API-Schlüssel erstellen",
  homeDefaultChip: "Standard",
  homeDefaultChipCampaigns: "Kampagnen-Standard",
  homeDefaultChipTransactional: "API-Standard",
  homeDeliveredAcross: "{rate} über {campaigns}",
  homeDeliveryRateLabel: "Zustellrate",
  homeDescriptionTransactional: "API-Versand, Zustellrate und Versand-Setup.",
  homeDomainAllPassing: "Alle Domains bereit",
  homeDomainBannerManyDescription:
    "Kampagnen von Domains mit fehlerhaftem DKIM oder DMARC werden pausiert, bis ihre DNS-Einträge passen.",
  homeDomainBannerManyTitle: "{count} Versanddomains brauchen DNS-Korrekturen",
  homeDomainBannerNoneDescriptionManage:
    "Füge eine Versanddomain mit gültigem DKIM und DMARC hinzu, damit Kampagnen gesendet werden können.",
  homeDomainBannerNoneDescriptionMember:
    "Bitte eine Organisation-Administration oder Eigentümerschaft, eine Versanddomain hinzuzufügen und zu prüfen.",
  homeDomainBannerNoneTitle: "Keine Versanddomain hinzugefügt",
  homeDomainBannerSingleDescriptionAfter: " gesendet werden können.",
  homeDomainBannerSingleDescriptionBefore:
    "Korrigiere {failing}, damit Kampagnen von ",
  homeDomainBannerSingleFallbackFailing: "ihre DKIM- und DMARC-Einträge",
  homeDomainBannerSingleTitleSuffix: " braucht DNS-Korrekturen",
  homeDomainNeedsFixesMany: "{count} Domains brauchen DNS-Korrekturen",
  homeDomainNeedsFixesOne: "{count} Domain braucht DNS-Korrekturen",
  homeDomainNoneAdded: "Keine Domains hinzugefügt",
  homeDomainUncheckedMany: "{count} Domains noch ungeprüft",
  homeDomainUncheckedOne: "{count} Domain noch ungeprüft",
  homeDomainsLink: "Domains",
  homeDraftsDetailEmpty: "Keine Entwürfe offen",
  homeDraftsDetailReady: "Bereit zum Bearbeiten oder Senden",
  homeDraftsLabel: "Entwürfe",
  homeEmailsSentLabel: "Gesendete E-Mails",
  homeFailedDetail: "Bounces und Abbrüche",
  homeFailedLabel: "Fehlgeschlagen",
  homeFixDnsRecords: "DNS-Einträge prüfen",
  homeImportCsv: "CSV importieren",
  homeJustNow: "Gerade eben",
  homeKeyNeverUsed: "Nie genutzt",
  homeKeyUsedAgo: "Genutzt {when}",
  homeLast30Days: "Letzte 30 Tage",
  homeLatest50In30d: "Letzte 50 in 30 T.",
  homeListCountMany: "{count} Listen",
  homeListCountOne: "{count} Liste",
  homeListsEmpty: "Noch keine Listen erstellt.",
  homeListsHeading: "Listen",
  homeLoadFailedTitle: "Deine Übersicht konnte nicht geladen werden",
  homeLoadingLabel: "Übersicht wird geladen",
  homeManageLink: "Verwalten",
  homeMissingPostalDescriptionManage:
    "Füge die Postadresse deiner Organisation hinzu. Ohne sie können keine Kampagnen gesendet werden.",
  homeMissingPostalDescriptionMember:
    "Bitte eine Organisation-Administration oder Eigentümerschaft, vor dem Versand eine Postadresse hinzuzufügen.",
  homeMissingPostalTitle: "Postadresse vor dem Versand erforderlich",
  homeMissingProviderDescriptionManage:
    "Verbinde einen Versand-Anbieter, damit Kampagnen und Test-E-Mails gesendet werden können.",
  homeMissingProviderDescriptionMember:
    "Bitte eine Organisation-Administration oder Eigentümerschaft, einen Versand-Anbieter zu verbinden.",
  homeMissingProviderTitle: "Kein Versand-Anbieter verbunden",
  homeNewCampaign: "Neue Kampagne",
  homeNextScheduledLabel: "Nächste geplante",
  homeNoCampaignsYet: "Noch keine Kampagnen.",
  homeNoSendsYet: "Noch kein Versand",
  homeNoTransactionalYet: "Noch keine Transaktions-E-Mails.",
  homeOpenDraft: "Entwurf öffnen",
  homeOverviewTitleDetail: "Übersicht",
  homeRatePerMinute: "{rate} / Min., ",
  homeRecentCampaignsHeading: "Letzte Kampagnen",
  homeRecentTransactionalHeading: "Letzte Transaktionen",
  homeSendTestEmail: "Test-E-Mail senden",
  homeSendingDomainsLabel: "Versanddomains",
  homeSendingSetupEmpty: "Noch kein Anbieter oder Domain eingerichtet.",
  homeSendingSetupHeading: "Versand-Setup",
  homeSent30dLabel: "Gesendet (30 T.)",
  homeSentRecentLabel: "Gesendet (aktuell)",
  homeTransactionalScheduledAt: "{day} um {time}",
  homeTransactionalStatusBounced: "Unzustellbar",
  homeTransactionalStatusCancelled: "Abgebrochen",
  homeTransactionalStatusDelivered: "Zugestellt",
  homeTransactionalStatusFailed: "Fehlgeschlagen",
  homeTransactionalStatusQueued: "In Warteschlange",
  homeTransactionalStatusSandbox: "Sandbox",
  homeTransactionalStatusScheduled: "Geplant",
  homeTransactionalStatusSending: "Wird gesendet",
  homeViaHttpApi: "Über HTTP-API",
  homeViewAllCount: "Alle {count} ansehen",
  homeViewAllMessages: "Alle Nachrichten",
  homeWhatsNextAutomationsDesc:
    "Sende eine Willkommensmail bei neuen Anmeldungen.",
  homeWhatsNextAutomationsTitle: "Automation einrichten",
  homeWhatsNextDismissAria: "Nächste Schritte schließen",
  homeWhatsNextHeading: "Nächste Schritte",
  homeWhatsNextMembersDesc: "Teile Entwürfe, Berichte und Domain-Setup.",
  homeWhatsNextMembersTitle: "Teammitglied einladen",
  homeWhatsNextSubheading: "Optionale Schritte nach deinem ersten Versand",
  homeWhatsNextTrackingDesc: "Miss Öffnungen und Klicks auf deiner Subdomain.",
  homeWhatsNextTrackingTitle: "Eigene Tracking-Domain",
  layoutAuthCostCaption:
    "Versand über dein eigenes Amazon SES zum Listenpreis von 0,10 $ pro 1.000 E-Mails. Mailquilt berechnet nie pro Kontakt.",
  layoutAuthCostLine1: "12.480 Kontakte.",
  layoutAuthCostLine2: "Eine Kampagne.",
  layoutAuthCostLine3: "1,25 $ für den Versand.",
  layoutAuthHostedCaption:
    "Kampagnen, Automationen und Transaktions-API über Amazon SES, Lettermint (EU), Postmark, Mailgun, SendGrid oder SMTP. Null Versandaufschlag.",
  layoutAuthHostedLine1: "Unbegrenzte Kontakte.",
  layoutAuthHostedLine2: "Ein fester Monatspreis.",
  layoutAuthHostedLine3: "19 $/Mon. im Starter-Tarif.",
  layoutAuthOpenSourcePrefix: "Mailquilt ist Open Source. ",
  layoutAuthReadCodeOnGitHub: "Code auf GitHub ansehen",
  layoutCommandPaletteAnnounceAvailable: "{count} Befehle verfügbar",
  layoutCommandPaletteAnnounceNoMatches: "Keine Treffer für {query}",
  layoutCommandPaletteAnnounceResultMany: "{count} Treffer für {query}",
  layoutCommandPaletteAnnounceResultOne: "{count} Treffer für {query}",
  layoutCommandPaletteAnnounceSearching:
    "Kampagnen, Listen, Vorlagen und Kontakte werden durchsucht",
  layoutCommandPaletteClearSearch: "Suche leeren",
  layoutCommandPaletteCloseDesktopAria: "Befehlspalette schließen",
  layoutCommandPaletteCloseMobileAria: "Suche schließen",
  layoutCommandPaletteCurrent: "Aktuell",
  layoutCommandPaletteDescription:
    "Durchsuche Kampagnen, Kontakte, Listen, Vorlagen, Navigation und Schnellaktionen.",
  layoutCommandPaletteFailedMany:
    "{leading} oder {trailing} konnten gerade nicht durchsucht werden.",
  layoutCommandPaletteFailedOne:
    "{resource} konnten gerade nicht durchsucht werden.",
  layoutCommandPaletteFooterNavigate: "Navigieren",
  layoutCommandPaletteFooterOpen: "Öffnen",
  layoutCommandPaletteFooterShortcuts: "Kurzbefehle",
  layoutCommandPaletteGroupNavigate: "Navigieren",
  layoutCommandPaletteGroupQuickActions: "Schnellaktionen",
  layoutCommandPaletteGroupSwitchOrg: "Organisation wechseln",
  layoutCommandPaletteImportContacts: "Kontakte importieren",
  layoutCommandPaletteInputAria: "Befehle und Arbeitsbereich durchsuchen",
  layoutCommandPaletteInputPlaceholder:
    "Kampagnen, Kontakte, Listen, Vorlagen oder Aktionen suchen...",
  layoutCommandPaletteListSubscribed: "{count} abonniert",
  layoutCommandPaletteNewAutomation: "Neue Automation",
  layoutCommandPaletteNewTemplate: "Neue Vorlage",
  layoutCommandPaletteNoMatchesHint:
    "Prüfe die Schreibweise oder suche nach Betreff, Listenname oder E-Mail-Adresse.",
  layoutCommandPaletteNoMatchesTitle: "Keine Treffer für „{query}“",
  layoutCommandPaletteResourceCampaigns: "Kampagnen",
  layoutCommandPaletteResourceContacts: "Kontakte",
  layoutCommandPaletteResourceLists: "Listen",
  layoutCommandPaletteResourceTemplates: "Vorlagen",
  layoutCommandPaletteResultsAria: "Suchergebnisse",
  layoutCommandPaletteSearching:
    "Kampagnen, Listen, Vorlagen und Kontakte werden durchsucht...",
  layoutCommandPaletteTitle: "Befehlspalette",
  layoutCopyableOpen: "Öffnen",
  layoutCrashAuthTitle: "Etwas ist schiefgelaufen",
  layoutCrashCopyError: "Fehler kopieren",
  layoutCrashCopyFailed: "Kopieren fehlgeschlagen. Text oben markieren.",
  layoutCrashErrorDetails: "Fehlerdetails",
  layoutCrashPageTitle: "Auf dieser Seite ist ein Fehler aufgetreten",
  layoutCrashReload: "Neu laden",
  layoutCrashReportLink: "auf GitHub melden",
  layoutCrashReportPrefix: "Falls es erneut passiert, ",
  layoutCrashWhatHappened:
    "Bei Mailquilt ist ein unerwarteter Fehler aufgetreten. Deine gespeicherten Daten sind sicher.",
  layoutDateRangeApply: "Anwenden",
  layoutDateRangeCloseAria: "Zeitraumauswahl schließen",
  layoutDateRangeCustom: "Eigener Zeitraum",
  layoutDateRangeExceeded:
    "Der Zeitraum darf höchstens {maxDays} Tage umfassen",
  layoutDateRangeLabel: "Zeitraum",
  layoutDateRangePresetLast30d: "Letzte 30 Tage",
  layoutDateRangePresetLast7d: "Letzte 7 Tage",
  layoutDateRangePresetLast90d: "Letzte 90 Tage",
  layoutDateRangePresetMtd: "Monat bis heute",
  layoutDateRangePresetQtd: "Quartal bis heute",
  layoutDateRangePresetToday: "Heute",
  layoutDateRangePresetYesterday: "Gestern",
  layoutDateRangeQuickRange: "Schnellauswahl",
  layoutDateRangeQuickRanges: "Schnellauswahl",
  layoutDateRangeSelectEnd: "Enddatum wählen ({timeZone})",
  layoutDateRangeSelectRange: "Zeitraum wählen ({timeZone})",
  layoutDateRangeSummaryMany: "{range} ({count} Tage, {timeZone})",
  layoutDateRangeSummaryOne: "{range} ({count} Tag, {timeZone})",
  layoutDismissAria: "Schließen",
  layoutGoToMailquilt: "Zu Mailquilt",
  layoutLegalAcceptableUse: "Nutzungsrichtlinie",
  layoutLegalAnd: " und ",
  layoutLegalPrefix: "Mit deiner Registrierung stimmst du unseren ",
  layoutLegalPrivacy: "Datenschutz",
  layoutLegalTerms: "AGB",
  layoutLoadFailedDefaultDescription:
    "Mailquilt konnte seinen Server nicht erreichen. Prüfe deine Verbindung und versuche es erneut.",
  layoutNotFoundDescription:
    "Der Link ist möglicherweise veraltet oder die Adresse enthält einen Tippfehler.",
  layoutNotFoundTitle: "Diese Seite gibt es nicht",
  layoutOpensInNewTabSr: " (öffnet in neuem Tab)",
  layoutPagerRange: "{from}–{to} von {total}",
  layoutPagerShowingCapped: "{shown} von {total} angezeigt",
  layoutPickerClearSearchAria: "Suche für {label} leeren",
  layoutPickerEmptyMessage: "Keine passenden Einträge",
  layoutPickerItemPlural: "Optionen",
  layoutPickerItemSingular: "Option",
  layoutPickerMatchAnnouncement: "{count} {item} gefunden",
  layoutPickerSearchAria: "{label} durchsuchen",
  layoutSelectionBarClearSr: " Auswahl",
  layoutSelectionBarCount: "{count} auf dieser Seite ausgewählt",
  layoutSessionCheckFailedDescriptionSignedIn:
    "Prüfe deine Verbindung und versuche es erneut. Du wurdest nicht abgemeldet.",
  layoutSessionCheckFailedDescriptionSignedOut:
    "Prüfe deine Verbindung und versuche es erneut.",
  layoutSessionCheckFailedTitle: "Mailquilt konnte deine Sitzung nicht prüfen",
  layoutShortcutsActionsHeading: "Aktionen",
  layoutShortcutsCloseAria: "Tastenkürzel schließen",
  layoutShortcutsCloseDialog: "Dialog oder Schublade schließen",
  layoutShortcutsDescription: "Überall in Mailquilt navigieren und erstellen.",
  layoutShortcutsFooterNote:
    "Kurzbefehle pausieren automatisch beim Tippen in Eingabefeldern.",
  layoutShortcutsGoToAutomations: "Zu Automationen",
  layoutShortcutsGoToCampaigns: "Zu Kampagnen",
  layoutShortcutsGoToContacts: "Zu Kontakten",
  layoutShortcutsGoToHome: "Zu Start",
  layoutShortcutsGoToLists: "Zu Listen",
  layoutShortcutsGoToSettings: "Zu Einstellungen",
  layoutShortcutsGoToTemplates: "Zu Vorlagen",
  layoutShortcutsNavigationHeading: "Navigation",
  layoutShortcutsNewCampaign: "Neue Kampagne",
  layoutShortcutsOpenPalette: "Befehlspalette öffnen",
  layoutShortcutsShowSheet: "Tastenkürzel anzeigen",
  layoutShortcutsTitle: "Tastenkürzel",
  layoutTryingAgainBusy: "Wird wiederholt…",
  layoutUnsavedChangesDescription:
    "Du hast ungespeicherte Änderungen. Wenn du jetzt gehst, gehen sie verloren.",
  layoutUnsavedChangesLeave: "Seite verlassen",
  layoutUnsavedChangesStay: "Bleiben",
  layoutUnsavedChangesTitle: "Ohne Speichern verlassen?",
  setupApiKeyCountMany: "{count} API-Schlüssel",
  setupApiKeyCountOne: "{count} API-Schlüssel",
  setupApiKeyCreatedSuffix: " erstellt. ",
  setupApiKeyMemberPrompt:
    "Bitte eine Organisation-Administration oder Eigentümerschaft, in den Einstellungen einen API-Schlüssel zu erstellen.",
  setupApiKeyReady: "API-Schlüssel bereit. ",
  setupCopyDesktopDnsLabel: "Link für DNS am Desktop kopieren",
  setupCopyDesktopLinkLabel: "Link für Desktop kopieren",
  setupCopyLinkErrorToast:
    "Link konnte nicht kopiert werden. Kopiere stattdessen die Seiten-URL.",
  setupCopyLinkSuccessToast: "Setup-Link kopiert",
  setupCreateCampaignButton: "Kampagne erstellen",
  setupDomainAddButton: "Domain hinzufügen",
  setupDomainAddedManage: "wurde hinzugefügt und braucht gültige DNS-Einträge.",
  setupDomainAddedMember:
    "wurde hinzugefügt und muss von einer Administration oder Eigentümerschaft per DNS bestätigt werden.",
  setupDomainManageLink: "In Domains verwalten",
  setupDomainMemberPrompt:
    "Bitte eine Organisation-Administration oder Eigentümerschaft, eine Versanddomain hinzuzufügen.",
  setupDomainReadySuffix: " ist versandbereit. ",
  setupDomainSeeDnsButton: "DNS-Einträge ansehen",
  setupDomainViewLink: "In Domains ansehen",
  setupExploreStartersLink: "Starter-Vorlagen ansehen",
  setupFirstEmailConnectProviderFirst: "Anbieter zuerst verbinden",
  setupFirstEmailDraftCreated: "Erster Entwurf erstellt. ",
  setupFirstEmailOpenStudio: "Im Campaign Studio öffnen",
  setupFirstEmailTemplateCreated: "Erste Vorlage erstellt. ",
  setupFirstEmailViewCampaigns: "In Kampagnen ansehen",
  setupFirstEmailViewTemplates: "In Vorlagen ansehen",
  setupFirstSendCampaignDone: "Deine erste Kampagne ist unterwegs. ",
  setupFirstSendTransactionalDone:
    "Deine erste Transaktions-E-Mail wurde gesendet. ",
  setupFirstSendViewTransactional: "In Transaktional ansehen",
  setupListLabelCampaigns:
    "Schritte zu deiner ersten Kampagne, {completed} von {total} erledigt",
  setupListLabelTransactional:
    "Schritte zu deiner ersten Transaktions-E-Mail, {completed} von {total} erledigt",
  setupLoadFailedTitle: "Dein Setup konnte nicht geladen werden",
  setupManageApiKeysLink: "API-Schlüssel verwalten",
  setupMigratingPrefix: "Wechselst du von einem anderen Tool? ",
  setupMigratingLink: "Sperrliste importieren",
  setupMigratingSuffix: " zuerst.",
  setupOpenTransactionalButton: "Transaktional öffnen",
  setupOrgReadyAfterName: " ist bereit, und du bist {role}.",
  setupPostalRequiredManagePrefix: "Vor dem Versand erforderlich: ",
  setupPostalRequiredMember:
    "Vor dem Versand erforderlich: Bitte eine Administration oder Eigentümerschaft, in den Einstellungen eine Postadresse anzugeben.",
  setupProviderConnectedSuffix: " ist verbunden. ",
  setupProviderManageLink: "In Anbieter verwalten",
  setupProviderMemberPrompt:
    "Bitte eine Organisation-Administration oder Eigentümerschaft, einen Versand-Anbieter zu verbinden.",
  setupProviderViewLink: "In Anbieter ansehen",
  setupRoleAdmin: "Admin",
  setupRoleMember: "Mitglied",
  setupRoleOwner: "Eigentümer",
  setupStepActivateAboutAfterScope: "-Berechtigung, während DNS propagiert.",
  setupStepActivateAboutBeforeScope: "Erstelle einen Schlüssel mit ",
  setupStepActivateTitle: "API-Schlüssel erstellen",
  setupStepActivateYoullNeed:
    "einen Schlüsselnamen und die Berechtigung transactional:send.",
  setupStepDomainAbout:
    "Gmail und Yahoo lehnen E-Mails von Domains ohne gültiges DKIM und DMARC ab, daher versendet Mailquilt nur über geprüfte Domains.",
  setupStepDomainTitle: "Versanddomain bestätigen",
  setupStepDomainYoullNeed:
    "die DKIM-Selektoren deines Anbieters und Zugriff auf das DNS deiner Domain.",
  setupStepFirstEmailAbout:
    "Öffne einen Starter-Entwurf im Stil deines Brand Kits. Prüfe Desktop, Mobil und Dunkelmodus direkt im Campaign Studio. Noch ohne Liste, Anbieter oder DNS.",
  setupStepFirstEmailAboutWithOrg:
    "Öffne einen Starter-Entwurf im Brand Kit von {organization}. Prüfe Desktop, Mobil und Dunkelmodus direkt im Campaign Studio. Noch ohne Liste, Anbieter oder DNS.",
  setupStepFirstEmailLaterNote: "Noch ohne Liste, Anbieter oder DNS.",
  setupStepFirstEmailTitle: "Erste E-Mail schreiben & prüfen",
  setupStepFirstSendApiAbout:
    "Sende deine erste Nachricht über die Transaktions-API mit deinem neuen Schlüssel.",
  setupStepFirstSendApiTitle: "Erste API-E-Mail senden",
  setupStepFirstSendApiYoullNeed:
    "einen API-Schlüssel und eine bestätigte Versanddomain.",
  setupStepFirstSendCampaignAbout: "Schreiben, Empfänger wählen und versenden.",
  setupStepFirstSendCampaignTitle: "Erste Kampagne senden",
  setupStepFirstSendCampaignYoullNeed:
    "eine Liste mit Abonnenten und eine bestätigte Versanddomain.",
  setupStepNoteDone: ", erledigt: ",
  setupStepNoteLater: ": ",
  setupStepNoteNext: ", nächster: ",
  setupStepOrgAbout:
    "Sie enthält Kontakte, Kampagnen und Versandeinstellungen einer Marke. Mehrere Marken? Weitere kannst du später anlegen.",
  setupStepOrgTitle: "Organisation benennen",
  setupStepPrefix: "Schritt {number}",
  setupStepProviderAbout:
    "Mailquilt versendet über dein eigenes Konto zum Preis deines Anbieters.",
  setupStepProviderTitle: "Versand-Anbieter verbinden",
  setupStepProviderYoullNeed:
    "Zugangsdaten deines Anbieters (Lettermint EU und Postmark funktionieren ohne Sandbox-Freigabe, neben Amazon SES, Mailgun, SendGrid oder SMTP).",
  setupTrackSwitchError:
    "Dein Setup-Pfad konnte nicht gewechselt werden. Versuche es erneut.",
  setupTrackSwitchToApiAction: "Zum API-Setup wechseln",
  setupTrackSwitchToApiPrompt: "Sendest du stattdessen API-E-Mails? ",
  setupTrackSwitchToApiToast: "Zum API-Setup gewechselt",
  setupTrackSwitchToCampaignAction: "Zum Kampagnen-Setup wechseln",
  setupTrackSwitchToCampaignPrompt: "Sendest du stattdessen Kampagnen? ",
  setupTrackSwitchToCampaignToast: "Zum Kampagnen-Setup gewechselt",
  setupYoullNeedPrefix: "Du brauchst",
  testContactActionLabel: "Testkontakt hinzufügen",
  testContactAddedToast: "{email} zu {list} hinzugefügt",
  testContactButtonLabel: "Testkontakt hinzufügen",
  testContactCreateListOption:
    "Liste „Test recipients“ erstellen (Single Opt-in)",
  testContactDescriptionAutoCreate:
    "Mailquilt erstellt oder nutzt eine Single-Opt-in-Liste „Test recipients“ und trägt diese Adresse sofort ein, damit du direkt eine Testkampagne senden kannst.",
  testContactDescriptionDefault:
    "Wähle die Liste für diese Adresse, damit du sofort eine Testkampagne senden kannst.",
  testContactDescriptionPicker:
    "Trage diese Adresse in eine bestehende Liste ein oder erstelle eine Single-Opt-in-Liste „Test recipients“ für deine erste Testkampagne.",
  testContactEmailLabel: "E-Mail-Adresse",
  testContactErrorBlocked:
    "Diese E-Mail-Adresse ist in dieser Organisation für den Empfang gesperrt.",
  testContactErrorFallback:
    "Testkontakt konnte nicht hinzugefügt werden. Prüfe deine Verbindung und versuche es erneut.",
  testContactErrorRateLimited:
    "Gerade zu viele Anfragen. Warte einen Moment und versuche es erneut.",
  testContactErrorReadOnly:
    "Diese Organisation ist schreibgeschützt. Bitte eine Eigentümerschaft oder Administration, die Abrechnung zu prüfen.",
  testContactListDoubleOptIn: "{name} (Double Opt-in)",
  testContactListLabel: "Liste",
  testContactListsFailedDescription:
    "Prüfe deine Verbindung und versuche es erneut.",
  testContactListsFailedTitle: "Deine Listen konnten nicht geladen werden",
  testContactListsLoading: "Listen werden geladen…",
  testContactTitle: "Testkontakt hinzufügen",
} as const satisfies HomeAuthMessages;
