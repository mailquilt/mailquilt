import type { HomeAuthMessages } from "../en/home-auth.ts";

export const itHomeAuth = {
  accountActiveSessionsEmptyDescription:
    "Nessuna sessione attiva trovata per il tuo account.",
  accountActiveSessionsEmptyTitle: "Nessuna sessione attiva",
  accountActiveSessionsHeading: "Sessioni attive",
  accountActiveSessionsIntro: "Dispositivi attualmente connessi a {email}.",
  accountActiveSessionsLoadFailed: "Impossibile caricare le sessioni attive",
  accountActiveSessionsLoading: "Caricamento sessioni attive",
  accountAuthAppActive: "App di autenticazione attiva",
  accountAuthAppQrAria: "Codice QR dell’app di autenticazione",
  accountAuthAppScanAbout:
    "Scansiona il codice QR con la tua app di autenticazione e inserisci il codice a 6 cifre per confermare.",
  accountAuthAppTitle: "App di autenticazione",
  accountBackupCodesCopiedToast: "Codici di backup copiati",
  accountBackupCodesCopyButton: "Copia codici",
  accountBackupCodesCopyFallbackDesc: "Copia i codici manualmente.",
  accountBackupCodesDownloadDone: "Ho salvato questi codici",
  accountBackupCodesHeading:
    "Codici di backup. Salvali ora, non verranno mostrati di nuovo.",
  accountBackupCodesRegenAction: "Genera nuovi codici",
  accountBackupCodesRegenActionName: "Rigenerazione codici di backup",
  accountBackupCodesRegenButton: "Rigenera codici",
  accountBackupCodesRegenDescription:
    "La generazione di nuovi codici invalida tutti i codici precedenti inutilizzati.",
  accountBackupCodesRegenTitle: "Rigenera codici di backup",
  accountBackupCodesRegenToast: "Nuovi codici di backup generati",
  accountClipboardErrorTitle: "Impossibile accedere agli appunti",
  accountCurrentPasswordLabel: "Password attuale",
  accountCurrentSession: "Sessione attuale",
  accountDeviceBrowserFallback: "Browser",
  accountDeviceOsUnknown: "OS sconosciuto",
  accountDeviceUnknown: "Dispositivo sconosciuto",
  accountDisableTwoFactorAction: "Disattiva 2FA",
  accountDisableTwoFactorActionName: "Disattivazione 2FA",
  accountDisableTwoFactorDescription:
    "Il tuo account richiederà solo password o link magico per accedere. I proprietari dell’organizzazione ricevono una notifica quando la 2FA viene disattivata.",
  accountDisableTwoFactorTitle: "Disattiva autenticazione a due fattori",
  accountDisableTwoFactorToast: "Autenticazione a due fattori disattivata",
  accountEnableTwoFactorAbout:
    "Proteggi il tuo account con un’app come 1Password, Password di Apple o Google Authenticator.",
  accountEnableTwoFactorButton: "Configura app",
  accountEnableTwoFactorBusy: "Avvio configurazione…",
  accountEnableTwoFactorIntro:
    "Conferma la tua password attuale per generare un codice QR e i codici di backup. La 2FA richiede una password e non è disponibile per account creati solo con Google, GitHub o link magico.",
  accountEnableTwoFactorToast: "Autenticazione a due fattori attivata",
  accountLastActiveAt: "Ultima attività {when}",
  accountManualSetupKeyCopyFallbackDesc: "Copia la chiave manualmente.",
  accountManualSetupKeyCopiedToast: "Chiave di configurazione copiata",
  accountManualSetupKeyLabel: "Chiave di configurazione manuale",
  accountOnboardingEmailsAbout:
    "Scegli se Mailquilt Cloud invia e-mail di benvenuto, promemoria di configurazione per proprietari e admin e avvisi di fine prova. Gli avvisi di sicurezza e fatturazione arrivano comunque.",
  accountOnboardingEmailsDescription:
    "Include e-mail di benvenuto, promemoria dopo 24–48 ore se manca un provider o un dominio, e avvisi 3–5 giorni e 1–2 giorni prima della fine della prova.",
  accountOnboardingEmailsLoadFailed:
    "Mailquilt non ha potuto caricare le tue preferenze e-mail",
  accountOnboardingEmailsSaveError:
    "Mailquilt non ha potuto salvare la tua preferenza e-mail. Riprova.",
  accountOnboardingEmailsTitle: "E-mail di onboarding",
  accountOnboardingEmailsToggleLabel: "Ricevi e-mail di onboarding",
  accountOnboardingEmailsTurnedOffToast: "E-mail di onboarding disattivate",
  accountOnboardingEmailsTurnedOnToast: "E-mail di onboarding attivate",
  accountReloadAndReturn: "Ricarica e torna",
  accountReturnToOrg: "Torna all’organizzazione",
  accountReturnToOrgBusy: "Conferma sessione…",
  accountRevokeDeviceAria: "Revoca {device}",
  accountRevokeOtherSessionsAction: "Revoca altre sessioni",
  accountRevokeOtherSessionsDescription:
    "Tutti gli altri dispositivi connessi a {email} verranno disconnessi subito. La tua sessione attuale resterà attiva.",
  accountRevokeOtherSessionsTitle: "Revoca altre sessioni",
  accountRevokeOtherSessionsToast: "Tutte le altre sessioni revocate",
  accountRevokeSessionError:
    "Mailquilt non ha potuto revocare la sessione. Controlla la connessione e riprova.",
  accountRevokeSessionToast: "Sessione revocata",
  accountRevokingBusy: "Revoca…",
  accountRevokingDeviceAria: "Revoca di {device}",
  accountSessionSyncFailedBanner:
    "La 2FA è attiva, ma Mailquilt non ha potuto aggiornare la tua sessione.",
  accountSessionSyncRetry: "Riprova aggiornamento",
  accountSessionSyncRetryBusy: "Aggiornamento sessione…",
  accountSignedInAt: "Accesso {when}",
  accountTwoFactorEnabledAbout:
    "Il tuo account richiede un codice a 6 cifre o un codice di backup a ogni accesso.",
  accountTwoFactorTitle: "Autenticazione a due fattori",
  accountUnknownIp: "IP sconosciuto",
  accountVerifyAndEnable: "Verifica e attiva",
  authAlreadyHaveAccount: "Hai già un account?",
  authAlreadyVerified: "Già verificato?",
  authBackToSignIn: "Torna all’accesso",
  authBackupCodeLabel: "Codice di backup",
  authBackupCodeRequired: "Inserisci uno dei tuoi codici di backup.",
  authCallbackAccessDenied: "Accesso annullato. Riprova quando sei pronto.",
  authCallbackAccountAlreadyLinked:
    "Questo account esterno è già collegato a un altro account Mailquilt.",
  authCallbackAccountNotLinked:
    "Mailquilt non ha potuto collegare questo account. Verifica prima la tua e-mail o accedi con e-mail.",
  authCallbackEmailDoesNotMatch:
    "L’e-mail del provider esterno non corrisponde a questo account.",
  authCallbackEmailNotFound:
    "Il provider esterno non ha condiviso un indirizzo e-mail. Prova un altro metodo.",
  authCallbackEmailNotVerified:
    "Il tuo account esterno deve avere un’e-mail verificata per accedere.",
  authCallbackExpiredToken:
    "Questo link di accesso è scaduto. Richiedine uno nuovo.",
  authCallbackFailedTryAgain: "Impossibile completare l’accesso. Riprova.",
  authCallbackFailedTrySignInAgain:
    "Impossibile completare l’accesso. Riprova ad accedere.",
  authCallbackInternalError:
    "Qualcosa è andato storto durante l’accesso. Riprova.",
  authCallbackInvalidToken:
    "Questo link di accesso non è valido o è già stato usato. Richiedine uno nuovo.",
  authCallbackProviderNotFound:
    "Questo provider di accesso non è disponibile su questo Mailquilt.",
  authCallbackSessionExpired:
    "La sessione di accesso è scaduta. Riprova ad accedere.",
  authCallbackSignUpClosed:
    "La registrazione è solo su invito su questo Mailquilt. Chiedi un invito a chi lo gestisce.",
  authCallbackUnableToGetUserInfo:
    "Mailquilt non ha potuto leggere il tuo profilo dal provider. Riprova.",
  authCallbackUnableToLinkAccount:
    "Mailquilt non ha potuto collegare questo account. Prova ad accedere con e-mail.",
  authCaptchaLabel: "Verifica umana",
  authCaptchaLoadFailed: "Impossibile caricare la verifica umana.",
  authCaptchaRequired: "Completa la verifica e riprova.",
  authCheckEmailHeading: "Controlla la tua e-mail",
  authCheckEmailSpamNote:
    "Non arriva dopo un minuto? Controlla spam e promozioni.",
  authCheckInboxDescriptionAfterEmail:
    ". Aprilo per completare la creazione dell’account. Il link vale un’ora.",
  authCheckInboxDescriptionBeforeEmail: "Abbiamo inviato un link a ",
  authCheckInboxDescriptionNoEmail:
    "Apri il link inviato per completare il tuo account. Non l’hai ricevuto? Inserisci la tua e-mail per riceverne uno nuovo.",
  authCheckInboxHeading: "Controlla la posta in arrivo",
  authCheckInboxSpamPrefix:
    "Non arriva dopo un minuto? Controlla spam e promozioni, oppure ",
  authCheckInboxUseDifferentAddress: "usa un altro indirizzo",
  authCreateAccountButton: "Crea account",
  authCreateAccountLink: "Crea un account",
  authCreatingAccountBusy: "Creazione account…",
  authEmailLabel: "E-mail",
  authEmailSignInLinkInstead: "Inviami un link di accesso via e-mail",
  authEmailVerifiedDescription: "Il tuo indirizzo e-mail è confermato.",
  authEmailVerifiedTitle: "E-mail verificata",
  authErrorCaptchaFailed: "Completa la verifica e riprova.",
  authErrorExpiredToken:
    "Questo link è scaduto. Richiedi un nuovo link per continuare.",
  authErrorFallback: "Qualcosa è andato storto. Riprova.",
  authErrorInvalidCode:
    "Quel codice di verifica non corrisponde. Controllalo e riprova.",
  authErrorInvalidCredentials: "E-mail o password non corretti.",
  authErrorInvalidPassword: "La tua password non è corretta.",
  authErrorInvalidToken:
    "Questo link non funziona. Richiedi un nuovo link per continuare.",
  authErrorInvalidTwoFactorCookie:
    "La finestra di verifica è scaduta. Accedi di nuovo per continuare.",
  authErrorPasswordCompromised:
    "Questa password è comparsa in una violazione di dati. Scegline un’altra.",
  authErrorPasswordNotSet:
    "Questo account non ha una password perché è stato creato con un provider esterno o link magico. La 2FA richiede attualmente un account con password.",
  authErrorPasswordTooLong: "Usa una password di al massimo {max} caratteri.",
  authErrorPasswordTooShort: "Usa una password di almeno {min} caratteri.",
  authErrorRateLimited: "Troppi tentativi. Riprova più tardi.",
  authErrorRecentSignInRequired:
    "Questa azione richiede un accesso negli ultimi {minutes} minuti. Conferma l’accesso per continuare.",
  authErrorSessionExpired:
    "Sei stato disconnesso. Accedi di nuovo per continuare.",
  authErrorSignUpClosed:
    "Le registrazioni sono appena state chiuse su questo Mailquilt. Chiedi l’accesso a chi lo gestisce.",
  authErrorTooManyInvalidCodes:
    "Troppi codici errati. Accedi di nuovo per richiederne uno nuovo.",
  authErrorUnreachable:
    "Impossibile raggiungere Mailquilt. Controlla la connessione e riprova.",
  authForgotPasswordDescription:
    "Inserisci l’e-mail del tuo account e ti invieremo un link per scegliere una nuova password.",
  authForgotPasswordHeading: "Reimposta la password",
  authForgotPasswordLink: "Password dimenticata?",
  authForgotPasswordResend: "Invia di nuovo il link",
  authForgotPasswordResendIn: "Invia di nuovo tra {seconds}s",
  authForgotPasswordResendStatus:
    "Abbiamo inviato un altro link se esiste un account per {email}.",
  authForgotPasswordSentAfterEmail:
    ", abbiamo inviato un link per reimpostare la password. Vale un’ora.",
  authForgotPasswordSentBeforeEmail: "Se esiste un account per ",
  authForgotPasswordSubmit: "Invia link di ripristino",
  authForgotPasswordTryDifferentEmail: "Prova un’altra e-mail",
  authForgotPasswordUnavailableDescription:
    "Questo Mailquilt non ha ancora configurato le e-mail di account, quindi non può inviare link di ripristino. Chiedi aiuto al tuo amministratore.",
  authForgotPasswordUnavailableHeading: "Ripristino password non configurato",
  authLinkDoesNotWorkDescription:
    "Potrebbe essere stato copiato solo in parte. Inserisci la tua e-mail per ricevere un nuovo link.",
  authLinkDoesNotWorkHeading: "Questo link non funziona",
  authLinkExpiredDescription:
    "I link di verifica valgono un’ora. Inserisci la tua e-mail per ricevere un nuovo link.",
  authLinkExpiredHeading: "Questo link è scaduto",
  authMagicLinkSendAnother: "Invia un altro link",
  authMagicLinkSendButton: "Invia link di accesso",
  authMagicLinkSentDescription:
    "Apri il link nella tua e-mail per accedere. Scade tra 5 minuti.",
  authMagicLinkSentTitle: "Abbiamo inviato un link di accesso a {email}.",
  authMagicLinkUsePasswordInstead: "Accedi con password",
  authNewPasswordLabel: "Nuova password",
  authNewToMailquilt: "Nuovo su Mailquilt?",
  authOpenInbox: "Apri {inbox}",
  authPasswordHint: "Da {min} a {max} caratteri.",
  authPasswordLabel: "Password",
  authRecentSignInConfirmAction: "Conferma accesso",
  authRecentSignInConfirmed:
    "Accesso confermato. Ora puoi riprovare la tua azione.",
  authRecentSignInNeededPrefix: "Accesso recente richiesto. {requirement}",
  authRecentSignInRequiredGeneric:
    "Richiede un accesso negli ultimi {minutes} minuti.",
  authRecentSignInRequiredWithAction:
    "{action} richiede un accesso negli ultimi {minutes} minuti.",
  authRememberedPassword: "Hai ricordato la password?",
  authResetLinkExpiredAskAdmin:
    "I link di ripristino valgono un’ora e possono essere usati una sola volta. Chiedi aiuto al tuo amministratore.",
  authResetLinkExpiredRequestNew:
    "I link di ripristino valgono un’ora e possono essere usati una sola volta. Richiedi un nuovo link per scegliere una nuova password.",
  authResetLinkInvalidAskAdmin:
    "Questo link di ripristino potrebbe essere scaduto, già usato o copiato solo in parte. Chiedi aiuto al tuo amministratore.",
  authResetLinkInvalidRequestNew:
    "Questo link di ripristino potrebbe essere scaduto, già usato o copiato solo in parte. Richiedi un nuovo link per scegliere una nuova password.",
  authResetLinkRequestNewButton: "Richiedi un nuovo link",
  authResetPasswordBusy: "Reimpostazione password…",
  authResetPasswordButton: "Reimposta password",
  authResetPasswordDescription:
    "Salvare una nuova password disconnette tutte le sessioni esistenti.",
  authResetPasswordHeading: "Scegli una nuova password",
  authResetPasswordUpdatedDescription:
    "La tua nuova password è salvata e le sessioni esistenti sono state disconnesse. Accedi con la nuova password.",
  authResetPasswordUpdatedHeading: "Password aggiornata",
  authSendLinkBusy: "Invio link…",
  authSendVerificationLinkButton: "Invia un nuovo link",
  authSendVerificationLinkError:
    "Impossibile inviare il link. Attendi un minuto e riprova.",
  authSendVerificationLinkSent: "Abbiamo inviato un nuovo link a {email}.",
  authSendingBusy: "Invio…",
  authShowFieldAria: "Mostra {field}",
  authSignInButton: "Accedi",
  authSignInDescriptionDefault:
    "Riprendi le tue campagne da dove le avevi lasciate.",
  authSignInDescriptionInvitation:
    "Accedi con l’indirizzo e-mail a cui è stato inviato il tuo invito.",
  authSignInDescriptionJustSetUp:
    "Il tuo account admin è pronto. Accedi per continuare.",
  authSignInDescriptionTwoFactor:
    "Conferma la tua identità per completare l’accesso.",
  authSignInDescriptionVerified:
    "Accedi per configurare la tua organizzazione e iniziare a inviare.",
  authSignInHeading: "Accedi",
  authSignInTwoFactorHeading: "Verifica in due passaggi",
  authSignUpClosedDescription:
    "Questo Mailquilt è solo su invito. Chiedi l’accesso a chi lo gestisce.",
  authSignUpClosedHeading: "Registrazione chiusa",
  authSignUpDescriptionHosted:
    "Inizia la prova gratuita di 14 giorni. Nessuna carta richiesta, fino a 10.000 e-mail e 2 organizzazioni.",
  authSignUpDescriptionSelfHosted:
    "Richiede un minuto. Confermerai il tuo indirizzo e-mail per completare.",
  authSignUpHeading: "Crea il tuo account",
  authSignUpStartTrialButton: "Inizia prova gratuita di 14 giorni",
  authSigningInBusy: "Accesso…",
  authSocialContinueWith: "Continua con {provider}",
  authSocialContinuingBusy: "Accesso…",
  authSocialDivider: "oppure con e-mail",
  authStepUpCheckingMethods: "Controllo metodi di accesso…",
  authStepUpConfirmAction: "Conferma accesso",
  authStepUpConfirmBusy: "Conferma…",
  authStepUpConfirmPasswordTitle: "Conferma la password",
  authStepUpConfirmSignInTitle: "Conferma il tuo accesso",
  authStepUpConfirmedDescription:
    "Puoi continuare per i prossimi {minutes} minuti.",
  authStepUpConfirmedTitle: "Accesso confermato",
  authStepUpDefaultAction: "Questa azione",
  authStepUpDefaultTarget: "questa pagina",
  authStepUpErrorFallback:
    "Impossibile confermare la password. Controlla la connessione e riprova.",
  authStepUpErrorInvalidPassword:
    "Password errata. Riprova o accedi in un altro modo.",
  authStepUpErrorRateLimited:
    "Troppi tentativi. Riprova più tardi o accedi in un altro modo.",
  authStepUpErrorSignInRequired:
    "La tua sessione è terminata. Accedi di nuovo per continuare.",
  authStepUpForgotLink: "Dimenticata? Accedi in un altro modo",
  authStepUpInOrg: " in {organization}",
  authStepUpPasswordMaxLength: "Usa al massimo {max} caratteri.",
  authStepUpPasswordRequired: "Inserisci la password.",
  authStepUpPasswordlessGeneric:
    "Il tuo account accede senza password. Esci e accedi di nuovo per tornare direttamente a {target}.",
  authStepUpPasswordlessGitHub:
    "Il tuo account accede con GitHub. Esci e accedi di nuovo per tornare direttamente a {target}.",
  authStepUpPasswordlessGoogle:
    "Il tuo account accede con Google. Esci e accedi di nuovo per tornare direttamente a {target}.",
  authStepUpPasswordlessTwoFactor:
    "Il tuo account usa la 2FA. Esci e accedi di nuovo con la tua app di autenticazione per tornare direttamente a {target}.",
  authStepUpRetryingBusy: "Nuovo tentativo…",
  authStepUpSessionRefreshError:
    "La password è stata confermata, ma Mailquilt non ha potuto aggiornare la sessione. Ricarica la pagina o riprova.",
  authStepUpSignOutAction: "Esci e torna qui",
  authStepUpSignOutBusy: "Disconnessione…",
  authStepUpSignOutError:
    "Impossibile disconnettersi. Controlla la connessione e riprova.",
  authStepUpStatusError:
    "Impossibile controllare i tuoi metodi di accesso. Riprova o esci e torna qui.",
  authTotpCodeFormat: "Inserisci un codice di verifica a 6 cifre.",
  authTotpCodeRequired: "Inserisci il codice a 6 cifre dalla tua app.",
  authTwoFactorBackupPrompt:
    "Inserisci uno dei tuoi codici di backup inutilizzati per completare l’accesso.",
  authTwoFactorTotpPrompt:
    "Inserisci il codice a 6 cifre dalla tua app di autenticazione per completare l’accesso.",
  authTwoFactorUseAppCode: "Usa codice dell’app",
  authTwoFactorUseBackupCode: "Usa codice di backup",
  authVerificationCodeLabel: "Codice di verifica",
  authVerifyButton: "Verifica",
  authVerifyEmailFirstDescription:
    "Apri il link inviato via e-mail per completare la registrazione.",
  authVerifyEmailFirstTitle: "Verifica prima il tuo indirizzo e-mail",
  authVerifyingBusy: "Verifica…",
  authVerificationResendIn: "{label} tra {seconds}s",
  authYourNameLabel: "Il tuo nome",
  homeActiveKeyMany: "{count} chiavi attive",
  homeActiveKeyOne: "{count} chiave attiva",
  homeAddPostalAddress: "Aggiungi indirizzo postale",
  homeAddSendingDomain: "Aggiungi dominio",
  homeAgoDays: "{count} g fa",
  homeAgoHours: "{count} h fa",
  homeAgoMinutes: "{count} min fa",
  homeApiAccessHeading: "Accesso API",
  homeApiKeysButton: "Chiavi API",
  homeApiKeysLoadFailed: "Impossibile caricare le chiavi API al momento.",
  homeApiKeysNone: "Nessuna chiave API attiva.",
  homeAudienceLabel: "Pubblico",
  homeAudienceWithSuppressed: "{lists}, {suppressed} soppressi",
  homeCampaignCountMany: "{count} campagne",
  homeCampaignCountOne: "{count} campagna",
  homeCampaignDescription: "Pubblico, invii recenti e configurazione di invio.",
  homeCampaignRowPrepared: "preparati",
  homeCampaignRowPreparing: "Preparazione…",
  homeCampaignRowSentRate: "{rate} inviati",
  homeCampaignStatusCancelled: "Annullata",
  homeCampaignStatusPaused: "In pausa",
  homeCampaignStatusPreparing: "Preparazione",
  homeCampaignStatusSending: "Invio in corso",
  homeCampaignSublineActive: "{status}, {when}",
  homeCampaignSublineActiveProvider: "{status}, {when}, {provider}",
  homeCampaignSublineDraft: "Bozza, {day}",
  homeCampaignSublineDraftList: "Bozza, {day}, {list}",
  homeCampaignSublineScheduled: "Programmata, {day} alle {time}",
  homeCampaignSublineScheduledList: "Programmata, {day} alle {time}, {list}",
  homeCampaignSublineSent: "Inviata {day}",
  homeCampaignSublineSentProvider: "Inviata {day}, {provider}",
  homeConnectProvider: "Collega provider",
  homeCreateApiKey: "Crea chiave API",
  homeDefaultChip: "Predefinito",
  homeDefaultChipCampaigns: "Predef. campagne",
  homeDefaultChipTransactional: "Predef. transazionale",
  homeDeliveredAcross: "{rate} su {campaigns}",
  homeDeliveryRateLabel: "Tasso di consegna",
  homeDescriptionTransactional:
    "Invii API, tasso di consegna e configurazione di invio.",
  homeDomainAllPassing: "Tutti i domini verificati",
  homeDomainBannerManyDescription:
    "Le campagne da domini con errori DKIM o DMARC sono sospese finché i record DNS non risultano validi.",
  homeDomainBannerManyTitle:
    "{count} domini di invio richiedono correzioni DNS",
  homeDomainBannerNoneDescriptionManage:
    "Aggiungi e verifica un dominio di invio con record DKIM e DMARC validi per inviare campagne.",
  homeDomainBannerNoneDescriptionMember:
    "Chiedi a un amministratore o proprietario di aggiungere e verificare un dominio prima di inviare campagne.",
  homeDomainBannerNoneTitle: "Nessun dominio di invio aggiunto",
  homeDomainBannerSingleDescriptionAfter: " possano essere inviate.",
  homeDomainBannerSingleDescriptionBefore:
    "Correggi {failing} affinché le campagne da ",
  homeDomainBannerSingleFallbackFailing: "i record DKIM e DMARC",
  homeDomainBannerSingleTitleSuffix: " richiede correzioni DNS",
  homeDomainNeedsFixesMany: "{count} domini richiedono correzioni DNS",
  homeDomainNeedsFixesOne: "{count} dominio richiede correzioni DNS",
  homeDomainNoneAdded: "Nessun dominio aggiunto",
  homeDomainUncheckedMany: "{count} domini non verificati",
  homeDomainUncheckedOne: "{count} dominio non verificato",
  homeDomainsLink: "Domini",
  homeDraftsDetailEmpty: "Nessuna bozza in attesa",
  homeDraftsDetailReady: "Pronto da modificare o inviare",
  homeDraftsLabel: "Bozze",
  homeEmailsSentLabel: "E-mail inviate",
  homeFailedDetail: "Rimbalzi e scarti",
  homeFailedLabel: "Non riuscite",
  homeFixDnsRecords: "Correggi DNS",
  homeImportCsv: "Importa CSV",
  homeJustNow: "Proprio ora",
  homeKeyNeverUsed: "Mai usata",
  homeKeyUsedAgo: "Usata {when}",
  homeLast30Days: "Ultimi 30 giorni",
  homeLatest50In30d: "Ultimi 50 in 30 g",
  homeListCountMany: "{count} liste",
  homeListCountOne: "{count} lista",
  homeListsEmpty: "Nessuna lista creata.",
  homeListsHeading: "Liste",
  homeLoadFailedTitle: "Impossibile caricare la panoramica",
  homeLoadingLabel: "Caricamento panoramica",
  homeManageLink: "Gestisci",
  homeMissingPostalDescriptionManage:
    "Aggiungi l’indirizzo postale dell’organizzazione. Senza non è possibile inviare campagne.",
  homeMissingPostalDescriptionMember:
    "Chiedi a un amministratore o proprietario di aggiungere un indirizzo postale prima di inviare campagne.",
  homeMissingPostalTitle: "Indirizzo postale richiesto prima dell’invio",
  homeMissingProviderDescriptionManage:
    "Collega un provider di invio per inviare campagne ed e-mail di prova.",
  homeMissingProviderDescriptionMember:
    "Chiedi a un amministratore o proprietario di collegare un provider prima di inviare campagne.",
  homeMissingProviderTitle: "Nessun provider di invio collegato",
  homeNewCampaign: "Nuova campagna",
  homeNextScheduledLabel: "Prossimo invio",
  homeNoCampaignsYet: "Nessuna campagna.",
  homeNoSendsYet: "Nessun invio",
  homeNoTransactionalYet: "Nessun messaggio transazionale.",
  homeOpenDraft: "Apri bozza",
  homeOverviewTitleDetail: "Panoramica",
  homeRatePerMinute: "{rate} / min, ",
  homeRecentCampaignsHeading: "Campagne recenti",
  homeRecentTransactionalHeading: "Transazionali recenti",
  homeSendTestEmail: "Invia test",
  homeSendingDomainsLabel: "Domini di invio",
  homeSendingSetupEmpty: "Nessun provider o dominio configurato.",
  homeSendingSetupHeading: "Configurazione invio",
  homeSent30dLabel: "Inviate (30 g)",
  homeSentRecentLabel: "Inviate (recenti)",
  homeTransactionalScheduledAt: "{day} alle {time}",
  homeTransactionalStatusBounced: "Respinta",
  homeTransactionalStatusCancelled: "Annullata",
  homeTransactionalStatusDelivered: "Consegnata",
  homeTransactionalStatusFailed: "Fallita",
  homeTransactionalStatusQueued: "In coda",
  homeTransactionalStatusSandbox: "Sandbox",
  homeTransactionalStatusScheduled: "Programmata",
  homeTransactionalStatusSending: "Invio",
  homeViaHttpApi: "Via API HTTP",
  homeViewAllCount: "Vedi tutto ({count})",
  homeViewAllMessages: "Tutti i messaggi",
  homeWhatsNextAutomationsDesc:
    "Invia un’e-mail di benvenuto a chi si iscrive.",
  homeWhatsNextAutomationsTitle: "Configura un’automazione",
  homeWhatsNextDismissAria: "Nascondi prossimi passi",
  homeWhatsNextHeading: "Prossimi passi",
  homeWhatsNextMembersDesc:
    "Condividi bozze, report e configurazione dei domini.",
  homeWhatsNextMembersTitle: "Invita un collega",
  homeWhatsNextSubheading: "Passaggi facoltativi dopo il primo invio",
  homeWhatsNextTrackingDesc: "Traccia aperture e clic sul tuo sottodominio.",
  homeWhatsNextTrackingTitle: "Aggiungi dominio di tracciamento",
  layoutAuthCostCaption:
    "Inviato tramite il tuo Amazon SES al prezzo di listino di 0,10 $ ogni 1.000 e-mail. Mailquilt non addebita mai per contatto.",
  layoutAuthCostLine1: "12.480 contatti.",
  layoutAuthCostLine2: "Una campagna.",
  layoutAuthCostLine3: "1,25 $ per inviarla.",
  layoutAuthHostedCaption:
    "Campagne, automazioni e API transazionale via Amazon SES, Lettermint (UE), Postmark, Mailgun, SendGrid o SMTP. Zero ricarichi di invio.",
  layoutAuthHostedLine1: "Iscritti illimitati.",
  layoutAuthHostedLine2: "Una tariffa mensile fissa.",
  layoutAuthHostedLine3: "19 $/mese su Starter.",
  layoutAuthOpenSourcePrefix: "Mailquilt è open source. ",
  layoutAuthReadCodeOnGitHub: "Leggi il codice su GitHub",
  layoutCommandPaletteAnnounceAvailable: "{count} comandi disponibili",
  layoutCommandPaletteAnnounceNoMatches: "Nessun risultato per {query}",
  layoutCommandPaletteAnnounceResultMany: "{count} risultati per {query}",
  layoutCommandPaletteAnnounceResultOne: "{count} risultato per {query}",
  layoutCommandPaletteAnnounceSearching:
    "Ricerca di campagne, liste, modelli e contatti",
  layoutCommandPaletteClearSearch: "Pulisci ricerca",
  layoutCommandPaletteCloseDesktopAria: "Chiudi tavolozza comandi",
  layoutCommandPaletteCloseMobileAria: "Chiudi ricerca",
  layoutCommandPaletteCurrent: "Attuale",
  layoutCommandPaletteDescription:
    "Cerca campagne, contatti, liste, modelli, navigazione e azioni rapide.",
  layoutCommandPaletteFailedMany:
    "Impossibile cercare in {leading} o {trailing} ora.",
  layoutCommandPaletteFailedOne: "Impossibile cercare in {resource} ora.",
  layoutCommandPaletteFooterNavigate: "Naviga",
  layoutCommandPaletteFooterOpen: "Apri",
  layoutCommandPaletteFooterShortcuts: "Scorciatoie",
  layoutCommandPaletteGroupNavigate: "Naviga",
  layoutCommandPaletteGroupQuickActions: "Azioni rapide",
  layoutCommandPaletteGroupSwitchOrg: "Cambia organizzazione",
  layoutCommandPaletteImportContacts: "Importa contatti",
  layoutCommandPaletteInputAria: "Cerca comandi e area di lavoro",
  layoutCommandPaletteInputPlaceholder:
    "Cerca campagne, contatti, liste, modelli o azioni...",
  layoutCommandPaletteListSubscribed: "{count} iscritti",
  layoutCommandPaletteNewAutomation: "Nuova automazione",
  layoutCommandPaletteNewTemplate: "Nuovo modello",
  layoutCommandPaletteNoMatchesHint:
    "Controlla l’ortografia o cerca per oggetto, nome lista o indirizzo e-mail.",
  layoutCommandPaletteNoMatchesTitle: "Nessun risultato per “{query}”",
  layoutCommandPaletteResourceCampaigns: "campagne",
  layoutCommandPaletteResourceContacts: "contatti",
  layoutCommandPaletteResourceLists: "liste",
  layoutCommandPaletteResourceTemplates: "modelli",
  layoutCommandPaletteResultsAria: "Risultati di ricerca",
  layoutCommandPaletteSearching:
    "Ricerca di campagne, liste, modelli e contatti...",
  layoutCommandPaletteTitle: "Tavolozza comandi",
  layoutCopyableOpen: "Apri",
  layoutCrashAuthTitle: "Qualcosa è andato storto",
  layoutCrashCopyError: "Copia errore",
  layoutCrashCopyFailed: "Impossibile copiare. Seleziona il testo sopra.",
  layoutCrashErrorDetails: "Dettagli errore",
  layoutCrashPageTitle: "Questa pagina ha riscontrato un errore",
  layoutCrashReload: "Ricarica",
  layoutCrashReportLink: "segnalalo su GitHub",
  layoutCrashReportPrefix: "Se accade di nuovo, ",
  layoutCrashWhatHappened:
    "Mailquilt ha riscontrato un errore imprevisto. Ciò che hai salvato è al sicuro.",
  layoutDateRangeApply: "Applica",
  layoutDateRangeCloseAria: "Chiudi selettore date",
  layoutDateRangeCustom: "Intervallo personalizzato",
  layoutDateRangeExceeded: "L’intervallo non può superare {maxDays} giorni",
  layoutDateRangeLabel: "Intervallo date",
  layoutDateRangePresetLast30d: "Ultimi 30 giorni",
  layoutDateRangePresetLast7d: "Ultimi 7 giorni",
  layoutDateRangePresetLast90d: "Ultimi 90 giorni",
  layoutDateRangePresetMtd: "Mese corrente",
  layoutDateRangePresetQtd: "Trimestre corrente",
  layoutDateRangePresetToday: "Oggi",
  layoutDateRangePresetYesterday: "Ieri",
  layoutDateRangeQuickRange: "Intervallo rapido",
  layoutDateRangeQuickRanges: "Intervalli rapidi",
  layoutDateRangeSelectEnd: "Seleziona data di fine ({timeZone})",
  layoutDateRangeSelectRange: "Seleziona un intervallo ({timeZone})",
  layoutDateRangeSummaryMany: "{range} ({count} giorni, {timeZone})",
  layoutDateRangeSummaryOne: "{range} ({count} giorno, {timeZone})",
  layoutDismissAria: "Chiudi",
  layoutGoToMailquilt: "Vai a Mailquilt",
  layoutLegalAcceptableUse: "Uso accettabile",
  layoutLegalAnd: " e ",
  layoutLegalPrefix: "Registrandoti accetti i nostri ",
  layoutLegalPrivacy: "Privacy",
  layoutLegalTerms: "Termini",
  layoutLoadFailedDefaultDescription:
    "Mailquilt non ha potuto contattare il server. Controlla la connessione e riprova.",
  layoutNotFoundDescription:
    "Il link potrebbe non essere aggiornato o l’indirizzo digitato male.",
  layoutNotFoundTitle: "Questa pagina non esiste",
  layoutOpensInNewTabSr: " (si apre in una nuova scheda)",
  layoutPagerRange: "{from}–{to} di {total}",
  layoutPagerShowingCapped: "Mostrati {shown} di {total}",
  layoutPickerClearSearchAria: "Pulisci ricerca {label}",
  layoutPickerEmptyMessage: "Nessun elemento corrispondente",
  layoutPickerItemPlural: "opzioni",
  layoutPickerItemSingular: "opzione",
  layoutPickerMatchAnnouncement: "{count} {item} trovate",
  layoutPickerSearchAria: "Cerca {label}",
  layoutSelectionBarClearSr: " selezione",
  layoutSelectionBarCount: "{count} selezionati in questa pagina",
  layoutSessionCheckFailedDescriptionSignedIn:
    "Controlla la connessione e riprova. Non sei stato disconnesso.",
  layoutSessionCheckFailedDescriptionSignedOut:
    "Controlla la connessione e riprova.",
  layoutSessionCheckFailedTitle:
    "Mailquilt non ha potuto verificare la sessione",
  layoutShortcutsActionsHeading: "Azioni",
  layoutShortcutsCloseAria: "Chiudi scorciatoie tastiera",
  layoutShortcutsCloseDialog: "Chiudi pannello o finestra",
  layoutShortcutsDescription: "Naviga e crea ovunque in Mailquilt.",
  layoutShortcutsFooterNote:
    "Le scorciatoie si sospendono automaticamente mentre scrivi in un campo.",
  layoutShortcutsGoToAutomations: "Vai ad Automazioni",
  layoutShortcutsGoToCampaigns: "Vai a Campagne",
  layoutShortcutsGoToContacts: "Vai a Contatti",
  layoutShortcutsGoToHome: "Vai a Home",
  layoutShortcutsGoToLists: "Vai a Liste",
  layoutShortcutsGoToSettings: "Vai a Impostazioni",
  layoutShortcutsGoToTemplates: "Vai a Modelli",
  layoutShortcutsNavigationHeading: "Navigazione",
  layoutShortcutsNewCampaign: "Nuova campagna",
  layoutShortcutsOpenPalette: "Apri tavolozza comandi",
  layoutShortcutsShowSheet: "Mostra scorciatoie tastiera",
  layoutShortcutsTitle: "Scorciatoie da tastiera",
  layoutTryingAgainBusy: "Nuovo tentativo…",
  layoutUnsavedChangesDescription:
    "Hai modifiche non salvate. Se esci ora, andranno perse.",
  layoutUnsavedChangesLeave: "Esci dalla pagina",
  layoutUnsavedChangesStay: "Resta",
  layoutUnsavedChangesTitle: "Uscire senza salvare?",
  setupApiKeyCountMany: "{count} chiavi API",
  setupApiKeyCountOne: "{count} chiave API",
  setupApiKeyCreatedSuffix: " create. ",
  setupApiKeyMemberPrompt:
    "Chiedi a un amministratore o proprietario di creare una chiave API nelle Impostazioni.",
  setupApiKeyReady: "Chiave API pronta. ",
  setupCopyDesktopDnsLabel: "Copia link per completare DNS su desktop",
  setupCopyDesktopLinkLabel: "Copia link per completare su desktop",
  setupCopyLinkErrorToast:
    "Impossibile copiare il link. Copia l’URL della pagina.",
  setupCopyLinkSuccessToast: "Link di configurazione copiato",
  setupCreateCampaignButton: "Crea campagna",
  setupDomainAddButton: "Aggiungi dominio",
  setupDomainAddedManage: "è stato aggiunto e richiede record DNS validi.",
  setupDomainAddedMember:
    "è stato aggiunto e richiede che un amministratore o proprietario verifichi i record DNS.",
  setupDomainManageLink: "Gestisci in Domini",
  setupDomainMemberPrompt:
    "Chiedi a un amministratore o proprietario di aggiungere un dominio di invio.",
  setupDomainReadySuffix: " è pronto per l’invio. ",
  setupDomainSeeDnsButton: "Vedi record DNS",
  setupDomainViewLink: "Vedi in Domini",
  setupExploreStartersLink: "Esplora i modelli iniziali",
  setupFirstEmailConnectProviderFirst: "Collega prima il provider",
  setupFirstEmailDraftCreated: "Prima bozza creata. ",
  setupFirstEmailOpenStudio: "Apri in Campaign Studio",
  setupFirstEmailTemplateCreated: "Primo modello creato. ",
  setupFirstEmailViewCampaigns: "Vedi in Campagne",
  setupFirstEmailViewTemplates: "Vedi in Modelli",
  setupFirstSendCampaignDone: "La tua prima campagna è in corso. ",
  setupFirstSendTransactionalDone:
    "La tua prima e-mail transazionale è stata inviata. ",
  setupFirstSendViewTransactional: "Vedi in Transazionale",
  setupListLabelCampaigns:
    "Passaggi verso la prima campagna, {completed} di {total} completati",
  setupListLabelTransactional:
    "Passaggi verso la prima e-mail transazionale, {completed} di {total} completati",
  setupLoadFailedTitle: "Impossibile caricare la configurazione",
  setupManageApiKeysLink: "Gestisci chiavi API",
  setupMigratingPrefix: "Migri da un altro strumento? ",
  setupMigratingLink: "Importa soppressioni",
  setupMigratingSuffix: " prima.",
  setupOpenTransactionalButton: "Apri Transazionale",
  setupOrgReadyAfterName: " è pronta, e sei {role}.",
  setupPostalRequiredManagePrefix: "Richiesto prima dell’invio: ",
  setupPostalRequiredMember:
    "Richiesto prima dell’invio: chiedi a un amministratore o proprietario di aggiungere un indirizzo postale nelle Impostazioni.",
  setupProviderConnectedSuffix: " è collegato. ",
  setupProviderManageLink: "Gestisci in Provider",
  setupProviderMemberPrompt:
    "Chiedi a un amministratore o proprietario di collegare un provider di invio.",
  setupProviderViewLink: "Vedi in Provider",
  setupRoleAdmin: "admin",
  setupRoleMember: "membro",
  setupRoleOwner: "proprietario",
  setupStepActivateAboutAfterScope: " mentre il DNS si propaga.",
  setupStepActivateAboutBeforeScope: "Genera una chiave con permesso ",
  setupStepActivateTitle: "Crea una chiave API",
  setupStepActivateYoullNeed:
    "un nome chiave e il permesso transactional:send.",
  setupStepDomainAbout:
    "Gmail e Yahoo rifiutano e-mail da domini senza DKIM e DMARC validi, quindi le campagne partono solo da domini verificati.",
  setupStepDomainTitle: "Verifica il dominio di invio",
  setupStepDomainYoullNeed:
    "i selettori DKIM del tuo provider e l’accesso al DNS del dominio.",
  setupStepFirstEmailAbout:
    "Apri una bozza iniziale con il tuo brand kit. Anteprima desktop, mobile e modalità scura in Campaign Studio. Nessuna lista, provider o DNS richiesti.",
  setupStepFirstEmailAboutWithOrg:
    "Apri una bozza iniziale già stilizzata con il brand kit di {organization}. Anteprima desktop, mobile e modalità scura in Campaign Studio. Nessuna lista, provider o DNS richiesti.",
  setupStepFirstEmailLaterNote: "Nessuna lista, provider o DNS richiesti.",
  setupStepFirstEmailTitle: "Scrivi e vedi l’anteprima della prima e-mail",
  setupStepFirstSendApiAbout:
    "Invia il primo messaggio tramite l’API transazionale con la tua nuova chiave.",
  setupStepFirstSendApiTitle: "Invia la prima e-mail API",
  setupStepFirstSendApiYoullNeed:
    "una chiave API e un dominio di invio verificato.",
  setupStepFirstSendCampaignAbout: "Scrivila, scegli chi la riceve e inviala.",
  setupStepFirstSendCampaignTitle: "Invia la prima campagna",
  setupStepFirstSendCampaignYoullNeed:
    "una lista con contatti iscritti e un dominio di invio verificato.",
  setupStepNoteDone: ", completato: ",
  setupStepNoteLater: ": ",
  setupStepNoteNext: ", prossimo: ",
  setupStepOrgAbout:
    "Contiene contatti, campagne e impostazioni di invio di un brand. Invii per più brand? Puoi aggiungerli dopo.",
  setupStepOrgTitle: "Dai un nome all’organizzazione",
  setupStepPrefix: "Passaggio {number}",
  setupStepProviderAbout:
    "Mailquilt invia dal tuo account, al prezzo del tuo provider.",
  setupStepProviderTitle: "Collega il provider di invio",
  setupStepProviderYoullNeed:
    "le credenziali del tuo provider (Lettermint UE e Postmark funzionano senza approvazione sandbox, insieme ad Amazon SES, Mailgun, SendGrid o SMTP).",
  setupTrackSwitchError:
    "Impossibile cambiare percorso di configurazione. Riprova.",
  setupTrackSwitchToApiAction: "Passa al setup API",
  setupTrackSwitchToApiPrompt: "Inviare e-mail API invece? ",
  setupTrackSwitchToApiToast: "Passato al setup API",
  setupTrackSwitchToCampaignAction: "Passa al setup campagne",
  setupTrackSwitchToCampaignPrompt: "Inviare campagne invece? ",
  setupTrackSwitchToCampaignToast: "Passato al setup campagne",
  setupYoullNeedPrefix: "Ti serviranno",
  testContactActionLabel: "Aggiungi contatto di prova",
  testContactAddedToast: "{email} aggiunto a {list}",
  testContactButtonLabel: "Aggiungi contatto di prova",
  testContactCreateListOption: "Crea lista “Test recipients” (opt-in singolo)",
  testContactDescriptionAutoCreate:
    "Mailquilt creerà o riutilizzerà una lista “Test recipients” a opt-in singolo e iscriverà subito questo indirizzo per inviare una campagna di prova.",
  testContactDescriptionDefault:
    "Scegli la lista per questo indirizzo così da inviare subito una campagna di prova.",
  testContactDescriptionPicker:
    "Iscrivi questo indirizzo a una lista esistente o crea una lista “Test recipients” a opt-in singolo per inviare subito una campagna di prova.",
  testContactEmailLabel: "Indirizzo e-mail",
  testContactErrorBlocked:
    "Questo indirizzo e-mail è bloccato dalla ricezione in questa organizzazione.",
  testContactErrorFallback:
    "Impossibile aggiungere il contatto di prova. Controlla la connessione e riprova.",
  testContactErrorRateLimited:
    "Troppe richieste al momento. Attendi un istante e riprova.",
  testContactErrorReadOnly:
    "Questa organizzazione è in sola lettura. Chiedi a un proprietario o amministratore di controllare la fatturazione.",
  testContactListDoubleOptIn: "{name} (doppio opt-in)",
  testContactListLabel: "Lista",
  testContactListsFailedDescription: "Controlla la connessione e riprova.",
  testContactListsFailedTitle: "Impossibile caricare le tue liste",
  testContactListsLoading: "Caricamento liste…",
  testContactTitle: "Aggiungi un contatto di prova",
} as const satisfies HomeAuthMessages;
