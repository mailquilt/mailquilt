import type { HomeAuthMessages } from "../en/home-auth.ts";

export const frHomeAuth = {
  accountActiveSessionsEmptyDescription:
    "Aucune session active n’a été trouvée pour votre compte.",
  accountActiveSessionsEmptyTitle: "Aucune session active",
  accountActiveSessionsHeading: "Sessions actives",
  accountActiveSessionsIntro: "Appareils actuellement connectés à {email}.",
  accountActiveSessionsLoadFailed: "Impossible de charger les sessions actives",
  accountActiveSessionsLoading: "Chargement des sessions actives",
  accountAuthAppActive: "Application d’authentification active",
  accountAuthAppQrAria: "Code QR de l’application d’authentification",
  accountAuthAppScanAbout:
    "Scannez le code QR avec votre application d’authentification, puis saisissez le code à 6 chiffres.",
  accountAuthAppTitle: "Application d’authentification",
  accountBackupCodesCopiedToast: "Codes de secours copiés",
  accountBackupCodesCopyButton: "Copier les codes",
  accountBackupCodesCopyFallbackDesc: "Copiez les codes manuellement.",
  accountBackupCodesDownloadDone: "J’ai enregistré ces codes",
  accountBackupCodesHeading:
    "Codes de secours. Enregistrez-les maintenant, ils ne seront plus affichés.",
  accountBackupCodesRegenAction: "Générer de nouveaux codes",
  accountBackupCodesRegenActionName: "Régénération des codes de secours",
  accountBackupCodesRegenButton: "Régénérer les codes",
  accountBackupCodesRegenDescription:
    "La génération de nouveaux codes invalide tous les anciens codes inutilisés.",
  accountBackupCodesRegenTitle: "Régénérer les codes de secours",
  accountBackupCodesRegenToast: "Nouveaux codes de secours générés",
  accountClipboardErrorTitle: "Impossible d’accéder au presse-papiers",
  accountCurrentPasswordLabel: "Mot de passe actuel",
  accountCurrentSession: "Session actuelle",
  accountDeviceBrowserFallback: "Navigateur",
  accountDeviceOsUnknown: "OS inconnu",
  accountDeviceUnknown: "Appareil inconnu",
  accountDisableTwoFactorAction: "Désactiver la 2FA",
  accountDisableTwoFactorActionName: "Désactivation de la 2FA",
  accountDisableTwoFactorDescription:
    "Votre compte ne demandera plus qu’un mot de passe ou un lien magique pour se connecter. Les propriétaires d’organisation sont avertis lorsque la 2FA est désactivée.",
  accountDisableTwoFactorTitle: "Désactiver l’authentification à deux facteurs",
  accountDisableTwoFactorToast: "Authentification à deux facteurs désactivée",
  accountEnableTwoFactorAbout:
    "Protégez votre compte avec une application comme 1Password, Mots de passe Apple ou Google Authenticator.",
  accountEnableTwoFactorButton: "Configurer l’application",
  accountEnableTwoFactorBusy: "Démarrage…",
  accountEnableTwoFactorIntro:
    "Confirmez votre mot de passe actuel pour générer un code QR et des codes de secours. La 2FA requiert un mot de passe et n’est pas disponible pour les comptes créés uniquement avec Google, GitHub ou un lien magique.",
  accountEnableTwoFactorToast: "Authentification à deux facteurs activée",
  accountLastActiveAt: "Dernière activité {when}",
  accountManualSetupKeyCopyFallbackDesc: "Copiez la clé manuellement.",
  accountManualSetupKeyCopiedToast: "Clé de configuration copiée",
  accountManualSetupKeyLabel: "Clé de configuration manuelle",
  accountOnboardingEmailsAbout:
    "Choisissez si Mailquilt Cloud envoie des messages de bienvenue, des suivis de configuration aux propriétaires et administrateurs, et des rappels de fin d’essai. Les alertes de sécurité et avis de facturation restent envoyés.",
  accountOnboardingEmailsDescription:
    "Inclut les e-mails de bienvenue, les rappels sous 24–48 h lorsqu’un fournisseur ou un domaine n’est pas prêt, et les rappels 3–5 jours puis 1–2 jours avant la fin de votre essai.",
  accountOnboardingEmailsLoadFailed:
    "Mailquilt n’a pas pu charger vos préférences d’e-mails",
  accountOnboardingEmailsSaveError:
    "Mailquilt n’a pas pu enregistrer votre préférence d’e-mail. Réessayez.",
  accountOnboardingEmailsTitle: "E-mails d’intégration",
  accountOnboardingEmailsToggleLabel: "Recevoir les e-mails d’intégration",
  accountOnboardingEmailsTurnedOffToast: "E-mails d’intégration désactivés",
  accountOnboardingEmailsTurnedOnToast: "E-mails d’intégration activés",
  accountReloadAndReturn: "Recharger et revenir",
  accountReturnToOrg: "Revenir à l’organisation",
  accountReturnToOrgBusy: "Confirmation de la session…",
  accountRevokeDeviceAria: "Révoquer {device}",
  accountRevokeOtherSessionsAction: "Révoquer les autres sessions",
  accountRevokeOtherSessionsDescription:
    "Tous les autres appareils connectés à {email} seront déconnectés immédiatement. Votre session actuelle restera active.",
  accountRevokeOtherSessionsTitle: "Révoquer les autres sessions",
  accountRevokeOtherSessionsToast: "Toutes les autres sessions révoquées",
  accountRevokeSessionError:
    "Mailquilt n’a pas pu révoquer cette session. Vérifiez votre connexion, puis réessayez.",
  accountRevokeSessionToast: "Session révoquée",
  accountRevokingBusy: "Révocation…",
  accountRevokingDeviceAria: "Révocation de {device}",
  accountSessionSyncFailedBanner:
    "L’authentification à deux facteurs est activée, mais Mailquilt n’a pas pu actualiser votre session.",
  accountSessionSyncRetry: "Réessayer l’actualisation",
  accountSessionSyncRetryBusy: "Actualisation…",
  accountSignedInAt: "Connecté {when}",
  accountTwoFactorEnabledAbout:
    "Votre compte demande un code d’authentification à 6 chiffres ou un code de secours à chaque connexion.",
  accountTwoFactorTitle: "Authentification à deux facteurs",
  accountUnknownIp: "IP inconnue",
  accountVerifyAndEnable: "Vérifier et activer",
  authAlreadyHaveAccount: "Déjà un compte ?",
  authAlreadyVerified: "Déjà vérifié ?",
  authBackToSignIn: "Retour à la connexion",
  authBackupCodeLabel: "Code de secours",
  authBackupCodeRequired: "Saisissez l’un de vos codes de secours.",
  authCallbackAccessDenied:
    "Connexion annulée. Réessayez lorsque vous serez prêt.",
  authCallbackAccountAlreadyLinked:
    "Ce compte externe est déjà lié à un autre compte Mailquilt.",
  authCallbackAccountNotLinked:
    "Mailquilt n’a pas pu lier ce compte externe. Vérifiez votre adresse e-mail ou connectez-vous d’abord par e-mail.",
  authCallbackEmailDoesNotMatch:
    "L’adresse e-mail de votre fournisseur ne correspond pas à ce compte.",
  authCallbackEmailNotFound:
    "Votre fournisseur n’a pas partagé d’adresse e-mail. Essayez une autre méthode de connexion.",
  authCallbackEmailNotVerified:
    "Votre compte externe doit disposer d’une adresse e-mail vérifiée pour vous connecter.",
  authCallbackExpiredToken:
    "Ce lien de connexion a expiré. Demandez un nouveau lien pour vous connecter.",
  authCallbackFailedTryAgain:
    "Impossible de finaliser la connexion. Réessayez.",
  authCallbackFailedTrySignInAgain:
    "Impossible de finaliser la connexion. Essayez de vous reconnecter.",
  authCallbackInternalError:
    "Une erreur s’est produite lors de la connexion. Réessayez.",
  authCallbackInvalidToken:
    "Ce lien de connexion est invalide ou a déjà été utilisé. Demandez un nouveau lien.",
  authCallbackProviderNotFound:
    "Ce fournisseur de connexion n’est pas disponible sur cette instance Mailquilt.",
  authCallbackSessionExpired:
    "Votre session de connexion a expiré. Essayez de vous reconnecter.",
  authCallbackSignUpClosed:
    "Les inscriptions se font uniquement sur invitation sur ce Mailquilt. Demandez une invitation à l’administrateur.",
  authCallbackUnableToGetUserInfo:
    "Mailquilt n’a pas pu lire votre profil auprès du fournisseur. Réessayez.",
  authCallbackUnableToLinkAccount:
    "Mailquilt n’a pas pu lier ce compte externe. Connectez-vous plutôt par e-mail.",
  authCaptchaLabel: "Vérification humaine",
  authCaptchaLoadFailed: "Échec du chargement de la vérification humaine.",
  authCaptchaRequired: "Complétez la vérification et réessayez.",
  authCheckEmailHeading: "Vérifiez vos e-mails",
  authCheckEmailSpamNote:
    "Rien après une minute ? Vérifiez vos dossiers indésirables et promotions.",
  authCheckInboxDescriptionAfterEmail:
    ". Ouvrez-le pour finaliser la création de votre compte. Le lien est valable une heure.",
  authCheckInboxDescriptionBeforeEmail: "Nous avons envoyé un lien à ",
  authCheckInboxDescriptionNoEmail:
    "Ouvrez le lien envoyé pour finaliser votre compte. Pas reçu ? Saisissez votre e-mail pour en recevoir un nouveau.",
  authCheckInboxHeading: "Vérifiez votre boîte de réception",
  authCheckInboxSpamPrefix:
    "Rien après une minute ? Vérifiez vos spams et promotions, ou ",
  authCheckInboxUseDifferentAddress: "utilisez une autre adresse",
  authCreateAccountButton: "Créer un compte",
  authCreateAccountLink: "Créer un compte",
  authCreatingAccountBusy: "Création du compte…",
  authEmailLabel: "E-mail",
  authEmailSignInLinkInstead: "Recevoir un lien de connexion par e-mail",
  authEmailVerifiedDescription: "Votre adresse e-mail est confirmée.",
  authEmailVerifiedTitle: "E-mail vérifié",
  authErrorCaptchaFailed: "Complétez la vérification et réessayez.",
  authErrorExpiredToken:
    "Ce lien a expiré. Demandez un nouveau lien pour continuer.",
  authErrorFallback: "Une erreur est survenue. Réessayez.",
  authErrorInvalidCode:
    "Ce code de vérification ne correspond pas. Vérifiez-le et réessayez.",
  authErrorInvalidCredentials: "L’e-mail ou le mot de passe est incorrect.",
  authErrorInvalidPassword: "Votre mot de passe est incorrect.",
  authErrorInvalidToken:
    "Ce lien ne fonctionne pas. Demandez un nouveau lien pour continuer.",
  authErrorInvalidTwoFactorCookie:
    "Votre fenêtre de vérification a expiré. Reconnectez-vous pour continuer.",
  authErrorPasswordCompromised:
    "Ce mot de passe figure dans une fuite de données. Choisissez-en un autre.",
  authErrorPasswordNotSet:
    "Ce compte n’a pas de mot de passe car il a été créé via un fournisseur externe ou un lien magique. La 2FA requiert actuellement un compte avec mot de passe.",
  authErrorPasswordTooLong:
    "Utilisez un mot de passe d’au plus {max} caractères.",
  authErrorPasswordTooShort:
    "Utilisez un mot de passe d’au moins {min} caractères.",
  authErrorRateLimited: "Trop de tentatives. Réessayez plus tard.",
  authErrorRecentSignInRequired:
    "Cette action nécessite une connexion au cours des {minutes} dernières minutes. Confirmez votre connexion pour continuer.",
  authErrorSessionExpired:
    "Vous avez été déconnecté. Reconnectez-vous pour continuer.",
  authErrorSignUpClosed:
    "Les inscriptions viennent de fermer sur ce Mailquilt. Demandez l’accès à l’administrateur.",
  authErrorTooManyInvalidCodes:
    "Trop de codes incorrects. Reconnectez-vous pour en demander un nouveau.",
  authErrorUnreachable:
    "Impossible de joindre Mailquilt. Vérifiez votre connexion, puis réessayez.",
  authForgotPasswordDescription:
    "Saisissez l’e-mail de votre compte pour recevoir un lien de réinitialisation.",
  authForgotPasswordHeading: "Réinitialiser votre mot de passe",
  authForgotPasswordLink: "Mot de passe oublié ?",
  authForgotPasswordResend: "Renvoyer le lien",
  authForgotPasswordResendIn: "Renvoyer le lien dans {seconds}s",
  authForgotPasswordResendStatus:
    "Un autre lien a été envoyé si un compte existe pour {email}.",
  authForgotPasswordSentAfterEmail:
    ", nous avons envoyé un lien pour réinitialiser votre mot de passe. Il est valable une heure.",
  authForgotPasswordSentBeforeEmail: "Si un compte existe pour ",
  authForgotPasswordSubmit: "Envoyer le lien",
  authForgotPasswordTryDifferentEmail: "Essayer une autre adresse",
  authForgotPasswordUnavailableDescription:
    "Les e-mails de compte ne sont pas encore configurés sur ce Mailquilt. Demandez de l’aide à votre administrateur.",
  authForgotPasswordUnavailableHeading: "Réinitialisation non configurée",
  authLinkDoesNotWorkDescription:
    "Il a peut-être été copié partiellement. Saisissez votre e-mail pour recevoir un nouveau lien.",
  authLinkDoesNotWorkHeading: "Ce lien ne fonctionne pas",
  authLinkExpiredDescription:
    "Les liens de vérification sont valables une heure. Saisissez votre e-mail pour recevoir un nouveau lien.",
  authLinkExpiredHeading: "Ce lien a expiré",
  authMagicLinkSendAnother: "Envoyer un autre lien",
  authMagicLinkSendButton: "Envoyer un lien de connexion",
  authMagicLinkSentDescription:
    "Ouvrez le lien dans votre e-mail pour vous connecter. Il expire dans 5 minutes.",
  authMagicLinkSentTitle: "Nous avons envoyé un lien de connexion à {email}.",
  authMagicLinkUsePasswordInstead: "Se connecter avec un mot de passe",
  authNewPasswordLabel: "Nouveau mot de passe",
  authNewToMailquilt: "Nouveau sur Mailquilt ?",
  authOpenInbox: "Ouvrir {inbox}",
  authPasswordHint: "{min} à {max} caractères.",
  authPasswordLabel: "Mot de passe",
  authRecentSignInConfirmAction: "Confirmer la connexion",
  authRecentSignInConfirmed:
    "Connexion confirmée. Vous pouvez réessayer votre action.",
  authRecentSignInNeededPrefix: "Connexion récente requise. {requirement}",
  authRecentSignInRequiredGeneric:
    "Nécessite une connexion au cours des {minutes} dernières minutes.",
  authRecentSignInRequiredWithAction:
    "{action} nécessite une connexion au cours des {minutes} dernières minutes.",
  authRememberedPassword: "Mot de passe retrouvé ?",
  authResetLinkExpiredAskAdmin:
    "Les liens de réinitialisation sont valables une heure et à usage unique. Demandez de l’aide à votre administrateur.",
  authResetLinkExpiredRequestNew:
    "Les liens de réinitialisation sont valables une heure et à usage unique. Demandez un nouveau lien pour choisir un nouveau mot de passe.",
  authResetLinkInvalidAskAdmin:
    "Ce lien de réinitialisation a peut-être expiré, déjà été utilisé ou été copié partiellement. Demandez de l’aide à votre administrateur.",
  authResetLinkInvalidRequestNew:
    "Ce lien de réinitialisation a peut-être expiré, déjà été utilisé ou été copié partiellement. Demandez un nouveau lien pour choisir un nouveau mot de passe.",
  authResetLinkRequestNewButton: "Demander un nouveau lien",
  authResetPasswordBusy: "Réinitialisation…",
  authResetPasswordButton: "Réinitialiser le mot de passe",
  authResetPasswordDescription:
    "L’enregistrement d’un nouveau mot de passe déconnecte toutes vos sessions existantes.",
  authResetPasswordHeading: "Choisir un nouveau mot de passe",
  authResetPasswordUpdatedDescription:
    "Votre nouveau mot de passe est enregistré et vos sessions existantes ont été déconnectées. Connectez-vous avec votre nouveau mot de passe.",
  authResetPasswordUpdatedHeading: "Mot de passe mis à jour",
  authSendLinkBusy: "Envoi du lien…",
  authSendVerificationLinkButton: "Envoyer un nouveau lien",
  authSendVerificationLinkError:
    "Le lien n’a pas pu être envoyé. Patientez une minute, puis réessayez.",
  authSendVerificationLinkSent: "Nous avons envoyé un nouveau lien à {email}.",
  authSendingBusy: "Envoi…",
  authShowFieldAria: "Afficher {field}",
  authSignInButton: "Se connecter",
  authSignInDescriptionDefault:
    "Reprenez vos campagnes là où vous les avez laissées.",
  authSignInDescriptionInvitation:
    "Connectez-vous avec l’adresse e-mail qui a reçu votre invitation.",
  authSignInDescriptionJustSetUp:
    "Votre compte administrateur est prêt. Connectez-vous pour continuer.",
  authSignInDescriptionTwoFactor:
    "Confirmez votre identité pour terminer la connexion.",
  authSignInDescriptionVerified:
    "Connectez-vous pour configurer votre organisation et commencer à envoyer.",
  authSignInHeading: "Connexion",
  authSignInTwoFactorHeading: "Vérification en deux étapes",
  authSignUpClosedDescription:
    "Ce Mailquilt est sur invitation uniquement. Demandez un accès à l’administrateur.",
  authSignUpClosedHeading: "Inscriptions fermées",
  authSignUpDescriptionHosted:
    "Démarrez votre essai gratuit de 14 jours. Sans carte bancaire, jusqu’à 10 000 e-mails et 2 organisations.",
  authSignUpDescriptionSelfHosted:
    "Cela prend une minute. Vous confirmerez ensuite votre adresse e-mail.",
  authSignUpHeading: "Créer votre compte",
  authSignUpStartTrialButton: "Démarrer l’essai gratuit de 14 jours",
  authSigningInBusy: "Connexion…",
  authSocialContinueWith: "Continuer avec {provider}",
  authSocialContinuingBusy: "Connexion…",
  authSocialDivider: "ou par e-mail",
  authStepUpCheckingMethods: "Vérification des méthodes de connexion…",
  authStepUpConfirmAction: "Confirmer la connexion",
  authStepUpConfirmBusy: "Confirmation…",
  authStepUpConfirmPasswordTitle: "Confirmez votre mot de passe",
  authStepUpConfirmSignInTitle: "Confirmez votre connexion",
  authStepUpConfirmedDescription:
    "Vous pouvez continuer pendant les {minutes} prochaines minutes.",
  authStepUpConfirmedTitle: "Connexion confirmée",
  authStepUpDefaultAction: "Cette action",
  authStepUpDefaultTarget: "cette page",
  authStepUpErrorFallback:
    "Impossible de confirmer votre mot de passe. Vérifiez votre connexion, puis réessayez.",
  authStepUpErrorInvalidPassword:
    "Mot de passe incorrect. Réessayez ou connectez-vous autrement.",
  authStepUpErrorRateLimited:
    "Trop de tentatives. Réessayez plus tard ou connectez-vous autrement.",
  authStepUpErrorSignInRequired:
    "Votre session a expiré. Reconnectez-vous pour continuer.",
  authStepUpForgotLink: "Oublié ? Se connecter autrement",
  authStepUpInOrg: " dans {organization}",
  authStepUpPasswordMaxLength: "Utilisez au plus {max} caractères.",
  authStepUpPasswordRequired: "Saisissez votre mot de passe.",
  authStepUpPasswordlessGeneric:
    "Votre compte se connecte sans mot de passe. Déconnectez-vous puis reconnectez-vous pour revenir directement sur {target}.",
  authStepUpPasswordlessGitHub:
    "Votre compte se connecte avec GitHub. Déconnectez-vous puis reconnectez-vous pour revenir directement sur {target}.",
  authStepUpPasswordlessGoogle:
    "Votre compte se connecte avec Google. Déconnectez-vous puis reconnectez-vous pour revenir directement sur {target}.",
  authStepUpPasswordlessTwoFactor:
    "Votre compte utilise la 2FA. Déconnectez-vous puis reconnectez-vous avec votre application d’authentification pour revenir directement sur {target}.",
  authStepUpRetryingBusy: "Nouvel essai…",
  authStepUpSessionRefreshError:
    "Votre mot de passe a été confirmé, mais Mailquilt n’a pas pu actualiser votre session. Rechargez la page ou réessayez.",
  authStepUpSignOutAction: "Se déconnecter et revenir ici",
  authStepUpSignOutBusy: "Déconnexion…",
  authStepUpSignOutError:
    "Déconnexion impossible. Vérifiez votre connexion, puis réessayez.",
  authStepUpStatusError:
    "Impossible de vérifier vos méthodes de connexion. Réessayez ou déconnectez-vous et revenez ici.",
  authTotpCodeFormat: "Saisissez un code de vérification à 6 chiffres.",
  authTotpCodeRequired: "Saisissez le code à 6 chiffres de votre application.",
  authTwoFactorBackupPrompt:
    "Saisissez l’un de vos codes de secours inutilisés pour terminer la connexion.",
  authTwoFactorTotpPrompt:
    "Saisissez le code à 6 chiffres de votre application d’authentification pour terminer la connexion.",
  authTwoFactorUseAppCode: "Utiliser l’application d’authentification",
  authTwoFactorUseBackupCode: "Utiliser un code de secours",
  authVerificationCodeLabel: "Code de vérification",
  authVerifyButton: "Vérifier",
  authVerifyEmailFirstDescription:
    "Ouvrez le lien envoyé par e-mail pour finaliser votre inscription.",
  authVerifyEmailFirstTitle: "Vérifiez d’abord votre adresse e-mail",
  authVerifyingBusy: "Vérification…",
  authVerificationResendIn: "{label} dans {seconds}s",
  authYourNameLabel: "Votre nom",
  homeActiveKeyMany: "{count} clés actives",
  homeActiveKeyOne: "{count} clé active",
  homeAddPostalAddress: "Ajouter une adresse postale",
  homeAddSendingDomain: "Ajouter un domaine",
  homeAgoDays: "il y a {count} j",
  homeAgoHours: "il y a {count} h",
  homeAgoMinutes: "il y a {count} min",
  homeApiAccessHeading: "Accès API",
  homeApiKeysButton: "Clés API",
  homeApiKeysLoadFailed: "Impossible de charger les clés API pour le moment.",
  homeApiKeysNone: "Aucune clé API active.",
  homeAudienceLabel: "Audience",
  homeAudienceWithSuppressed: "{lists}, {suppressed} bloqués",
  homeCampaignCountMany: "{count} campagnes",
  homeCampaignCountOne: "{count} campagne",
  homeCampaignDescription: "Audience, envois récents et configuration d’envoi.",
  homeCampaignRowPrepared: "préparés",
  homeCampaignRowPreparing: "Préparation…",
  homeCampaignRowSentRate: "{rate} envoyés",
  homeCampaignStatusCancelled: "Annulée",
  homeCampaignStatusPaused: "En pause",
  homeCampaignStatusPreparing: "Préparation",
  homeCampaignStatusSending: "Envoi en cours",
  homeCampaignSublineActive: "{status}, {when}",
  homeCampaignSublineActiveProvider: "{status}, {when}, {provider}",
  homeCampaignSublineDraft: "Brouillon, {day}",
  homeCampaignSublineDraftList: "Brouillon, {day}, {list}",
  homeCampaignSublineScheduled: "Planifiée, {day} à {time}",
  homeCampaignSublineScheduledList: "Planifiée, {day} à {time}, {list}",
  homeCampaignSublineSent: "Envoyée {day}",
  homeCampaignSublineSentProvider: "Envoyée {day}, {provider}",
  homeConnectProvider: "Connecter un fournisseur",
  homeCreateApiKey: "Créer une clé API",
  homeDefaultChip: "Par défaut",
  homeDefaultChipCampaigns: "Défaut campagnes",
  homeDefaultChipTransactional: "Défaut transactionnel",
  homeDeliveredAcross: "{rate} sur {campaigns}",
  homeDeliveryRateLabel: "Taux de livraison",
  homeDescriptionTransactional:
    "Envois API, taux de livraison et configuration d’envoi.",
  homeDomainAllPassing: "Tous les domaines sont valides",
  homeDomainBannerManyDescription:
    "Les campagnes issues de domaines échouant aux vérifications DKIM ou DMARC restent en attente jusqu’à la correction du DNS.",
  homeDomainBannerManyTitle:
    "{count} domaines d’envoi nécessitent des corrections DNS",
  homeDomainBannerNoneDescriptionManage:
    "Ajoutez et vérifiez un domaine d’envoi avec des enregistrements DKIM et DMARC valides pour envoyer des campagnes.",
  homeDomainBannerNoneDescriptionMember:
    "Demandez à un administrateur ou propriétaire d’ajouter et vérifier un domaine d’envoi avant d’envoyer des campagnes.",
  homeDomainBannerNoneTitle: "Aucun domaine d’envoi ajouté",
  homeDomainBannerSingleDescriptionAfter: " puissent être envoyées.",
  homeDomainBannerSingleDescriptionBefore:
    "Corrigez {failing} afin que les campagnes depuis ",
  homeDomainBannerSingleFallbackFailing: "ses enregistrements DKIM et DMARC",
  homeDomainBannerSingleTitleSuffix: " nécessite des corrections DNS",
  homeDomainNeedsFixesMany: "{count} domaines à corriger (DNS)",
  homeDomainNeedsFixesOne: "{count} domaine à corriger (DNS)",
  homeDomainNoneAdded: "Aucun domaine ajouté",
  homeDomainUncheckedMany: "{count} domaines non vérifiés",
  homeDomainUncheckedOne: "{count} domaine non vérifié",
  homeDomainsLink: "Domaines",
  homeDraftsDetailEmpty: "Aucun brouillon en attente",
  homeDraftsDetailReady: "Prêt à modifier ou envoyer",
  homeDraftsLabel: "Brouillons",
  homeEmailsSentLabel: "E-mails envoyés",
  homeFailedDetail: "Rebonds et échecs",
  homeFailedLabel: "Échecs",
  homeFixDnsRecords: "Corriger le DNS",
  homeImportCsv: "Importer CSV",
  homeJustNow: "À l’instant",
  homeKeyNeverUsed: "Jamais utilisée",
  homeKeyUsedAgo: "Utilisée {when}",
  homeLast30Days: "30 derniers jours",
  homeLatest50In30d: "50 derniers sur 30 j",
  homeListCountMany: "{count} listes",
  homeListCountOne: "{count} liste",
  homeListsEmpty: "Aucune liste créée.",
  homeListsHeading: "Listes",
  homeLoadFailedTitle: "Impossible de charger votre vue d’ensemble",
  homeLoadingLabel: "Chargement de la vue d’ensemble",
  homeManageLink: "Gérer",
  homeMissingPostalDescriptionManage:
    "Ajoutez l’adresse postale de votre organisation. Les campagnes ne peuvent pas être envoyées sans elle.",
  homeMissingPostalDescriptionMember:
    "Demandez à un administrateur ou propriétaire d’ajouter une adresse postale avant d’envoyer des campagnes.",
  homeMissingPostalTitle: "Adresse postale requise avant l’envoi",
  homeMissingProviderDescriptionManage:
    "Connectez un fournisseur d’envoi pour pouvoir envoyer des campagnes et des e-mails de test.",
  homeMissingProviderDescriptionMember:
    "Demandez à un administrateur ou propriétaire de connecter un fournisseur avant d’envoyer des campagnes.",
  homeMissingProviderTitle: "Aucun fournisseur d’envoi connecté",
  homeNewCampaign: "Nouvelle campagne",
  homeNextScheduledLabel: "Prochain envoi",
  homeNoCampaignsYet: "Aucune campagne.",
  homeNoSendsYet: "Aucun envoi",
  homeNoTransactionalYet: "Aucun message transactionnel.",
  homeOpenDraft: "Ouvrir le brouillon",
  homeOverviewTitleDetail: "Vue d’ensemble",
  homeRatePerMinute: "{rate} / min, ",
  homeRecentCampaignsHeading: "Campagnes récentes",
  homeRecentTransactionalHeading: "Transactionnels récents",
  homeSendTestEmail: "Envoyer un test",
  homeSendingDomainsLabel: "Domaines d’envoi",
  homeSendingSetupEmpty: "Aucun fournisseur ou domaine configuré.",
  homeSendingSetupHeading: "Configuration d’envoi",
  homeSent30dLabel: "Envoyés (30 j)",
  homeSentRecentLabel: "Envoyés (récents)",
  homeTransactionalScheduledAt: "{day} à {time}",
  homeTransactionalStatusBounced: "Rebondi",
  homeTransactionalStatusCancelled: "Annulé",
  homeTransactionalStatusDelivered: "Livré",
  homeTransactionalStatusFailed: "Échoué",
  homeTransactionalStatusQueued: "En file",
  homeTransactionalStatusSandbox: "Bac à sable",
  homeTransactionalStatusScheduled: "Planifié",
  homeTransactionalStatusSending: "Envoi",
  homeViaHttpApi: "Via API HTTP",
  homeViewAllCount: "Voir tout ({count})",
  homeViewAllMessages: "Voir tous les messages",
  homeWhatsNextAutomationsDesc:
    "Envoyez un e-mail de bienvenue à chaque inscription.",
  homeWhatsNextAutomationsTitle: "Configurer une automatisation",
  homeWhatsNextDismissAria: "Masquer les étapes suivantes",
  homeWhatsNextHeading: "Et ensuite",
  homeWhatsNextMembersDesc:
    "Partagez brouillons, rapports et configuration des domaines.",
  homeWhatsNextMembersTitle: "Inviter un coéquipier",
  homeWhatsNextSubheading: "Étapes facultatives après votre premier envoi",
  homeWhatsNextTrackingDesc:
    "Suivez les ouvertures et clics sur votre sous-domaine.",
  homeWhatsNextTrackingTitle: "Ajouter un domaine de suivi",
  layoutAuthCostCaption:
    "Envoyé via votre propre Amazon SES au tarif de 0,10 $ pour 1 000 e-mails. Mailquilt ne facture jamais au contact.",
  layoutAuthCostLine1: "12 480 contacts.",
  layoutAuthCostLine2: "Une campagne.",
  layoutAuthCostLine3: "1,25 $ pour l’envoyer.",
  layoutAuthHostedCaption:
    "Campagnes, automatisations et API transactionnelle via Amazon SES, Lettermint (UE), Postmark, Mailgun, SendGrid ou SMTP. Zéro marge d’envoi.",
  layoutAuthHostedLine1: "Abonnés illimités.",
  layoutAuthHostedLine2: "Une facture mensuelle fixe.",
  layoutAuthHostedLine3: "19 $/mois en Starter.",
  layoutAuthOpenSourcePrefix: "Mailquilt est open source. ",
  layoutAuthReadCodeOnGitHub: "Lire le code sur GitHub",
  layoutCommandPaletteAnnounceAvailable: "{count} commandes disponibles",
  layoutCommandPaletteAnnounceNoMatches: "Aucun résultat pour {query}",
  layoutCommandPaletteAnnounceResultMany: "{count} résultats pour {query}",
  layoutCommandPaletteAnnounceResultOne: "{count} résultat pour {query}",
  layoutCommandPaletteAnnounceSearching:
    "Recherche de campagnes, listes, modèles et contacts",
  layoutCommandPaletteClearSearch: "Effacer la recherche",
  layoutCommandPaletteCloseDesktopAria: "Fermer la palette de commandes",
  layoutCommandPaletteCloseMobileAria: "Fermer la recherche",
  layoutCommandPaletteCurrent: "Actuelle",
  layoutCommandPaletteDescription:
    "Recherchez des campagnes, contacts, listes, modèles, pages et actions rapides.",
  layoutCommandPaletteFailedMany:
    "Impossible de rechercher {leading} ou {trailing} pour le moment.",
  layoutCommandPaletteFailedOne:
    "Impossible de rechercher {resource} pour le moment.",
  layoutCommandPaletteFooterNavigate: "Naviguer",
  layoutCommandPaletteFooterOpen: "Ouvrir",
  layoutCommandPaletteFooterShortcuts: "Raccourcis",
  layoutCommandPaletteGroupNavigate: "Naviguer",
  layoutCommandPaletteGroupQuickActions: "Actions rapides",
  layoutCommandPaletteGroupSwitchOrg: "Changer d’organisation",
  layoutCommandPaletteImportContacts: "Importer des contacts",
  layoutCommandPaletteInputAria: "Rechercher des commandes et contenus",
  layoutCommandPaletteInputPlaceholder:
    "Rechercher campagnes, contacts, listes, modèles ou actions...",
  layoutCommandPaletteListSubscribed: "{count} abonnés",
  layoutCommandPaletteNewAutomation: "Nouvelle automatisation",
  layoutCommandPaletteNewTemplate: "Nouveau modèle",
  layoutCommandPaletteNoMatchesHint:
    "Vérifiez l’orthographe ou recherchez par objet de campagne, nom de liste ou adresse e-mail.",
  layoutCommandPaletteNoMatchesTitle: "Aucun résultat pour « {query} »",
  layoutCommandPaletteResourceCampaigns: "les campagnes",
  layoutCommandPaletteResourceContacts: "les contacts",
  layoutCommandPaletteResourceLists: "les listes",
  layoutCommandPaletteResourceTemplates: "les modèles",
  layoutCommandPaletteResultsAria: "Résultats de recherche",
  layoutCommandPaletteSearching:
    "Recherche de campagnes, listes, modèles et contacts...",
  layoutCommandPaletteTitle: "Palette de commandes",
  layoutCopyableOpen: "Ouvrir",
  layoutCrashAuthTitle: "Une erreur est survenue",
  layoutCrashCopyError: "Copier l’erreur",
  layoutCrashCopyFailed: "Copie impossible. Sélectionnez le texte ci-dessus.",
  layoutCrashErrorDetails: "Détails de l’erreur",
  layoutCrashPageTitle: "Cette page a rencontré une erreur",
  layoutCrashReload: "Recharger",
  layoutCrashReportLink: "signalez-le sur GitHub",
  layoutCrashReportPrefix: "Si cela se reproduit, ",
  layoutCrashWhatHappened:
    "Mailquilt a rencontré une erreur inattendue. Vos modifications enregistrées sont intactes.",
  layoutDateRangeApply: "Appliquer",
  layoutDateRangeCloseAria: "Fermer le sélecteur de période",
  layoutDateRangeCustom: "Période personnalisée",
  layoutDateRangeExceeded: "La période ne peut pas dépasser {maxDays} jours",
  layoutDateRangeLabel: "Période",
  layoutDateRangePresetLast30d: "30 derniers jours",
  layoutDateRangePresetLast7d: "7 derniers jours",
  layoutDateRangePresetLast90d: "90 derniers jours",
  layoutDateRangePresetMtd: "Mois en cours",
  layoutDateRangePresetQtd: "Trimestre en cours",
  layoutDateRangePresetToday: "Aujourd’hui",
  layoutDateRangePresetYesterday: "Hier",
  layoutDateRangeQuickRange: "Période rapide",
  layoutDateRangeQuickRanges: "Périodes rapides",
  layoutDateRangeSelectEnd: "Sélectionnez une date de fin ({timeZone})",
  layoutDateRangeSelectRange: "Sélectionnez une période ({timeZone})",
  layoutDateRangeSummaryMany: "{range} ({count} jours, {timeZone})",
  layoutDateRangeSummaryOne: "{range} ({count} jour, {timeZone})",
  layoutDismissAria: "Fermer",
  layoutGoToMailquilt: "Aller sur Mailquilt",
  layoutLegalAcceptableUse: "Politique d’utilisation acceptable",
  layoutLegalAnd: " et notre ",
  layoutLegalPrefix: "En vous inscrivant, vous acceptez nos ",
  layoutLegalPrivacy: "Politique de confidentialité",
  layoutLegalTerms: "Conditions",
  layoutLoadFailedDefaultDescription:
    "Mailquilt n’a pas pu joindre son serveur. Vérifiez votre connexion, puis réessayez.",
  layoutNotFoundDescription:
    "Le lien est peut-être obsolète ou l’adresse mal saisie.",
  layoutNotFoundTitle: "Cette page n’existe pas",
  layoutOpensInNewTabSr: " (ouvre un nouvel onglet)",
  layoutPagerRange: "{from}–{to} sur {total}",
  layoutPagerShowingCapped: "Affichage de {shown} sur {total}",
  layoutPickerClearSearchAria: "Effacer la recherche {label}",
  layoutPickerEmptyMessage: "Aucun élément correspondant",
  layoutPickerItemPlural: "options",
  layoutPickerItemSingular: "option",
  layoutPickerMatchAnnouncement: "{count} {item} trouvée(s)",
  layoutPickerSearchAria: "Rechercher {label}",
  layoutSelectionBarClearSr: " la sélection",
  layoutSelectionBarCount: "{count} sélectionné(s) sur cette page",
  layoutSessionCheckFailedDescriptionSignedIn:
    "Vérifiez votre connexion, puis réessayez. Vous n’avez pas été déconnecté.",
  layoutSessionCheckFailedDescriptionSignedOut:
    "Vérifiez votre connexion, puis réessayez.",
  layoutSessionCheckFailedTitle: "Mailquilt n’a pas pu vérifier votre session",
  layoutShortcutsActionsHeading: "Actions",
  layoutShortcutsCloseAria: "Fermer les raccourcis clavier",
  layoutShortcutsCloseDialog: "Fermer le tiroir ou la fenêtre",
  layoutShortcutsDescription: "Naviguez et créez partout dans Mailquilt.",
  layoutShortcutsFooterNote:
    "Les raccourcis se mettent en pause lors de la saisie dans un champ.",
  layoutShortcutsGoToAutomations: "Aller aux Automatisations",
  layoutShortcutsGoToCampaigns: "Aller aux Campagnes",
  layoutShortcutsGoToContacts: "Aller aux Contacts",
  layoutShortcutsGoToHome: "Aller à l’Accueil",
  layoutShortcutsGoToLists: "Aller aux Listes",
  layoutShortcutsGoToSettings: "Aller aux Paramètres",
  layoutShortcutsGoToTemplates: "Aller aux Modèles",
  layoutShortcutsNavigationHeading: "Navigation",
  layoutShortcutsNewCampaign: "Nouvelle campagne",
  layoutShortcutsOpenPalette: "Ouvrir la palette de commandes",
  layoutShortcutsShowSheet: "Afficher les raccourcis clavier",
  layoutShortcutsTitle: "Raccourcis clavier",
  layoutTryingAgainBusy: "Nouvel essai…",
  layoutUnsavedChangesDescription:
    "Vous avez des modifications non enregistrées. Si vous quittez maintenant, elles seront perdues.",
  layoutUnsavedChangesLeave: "Quitter la page",
  layoutUnsavedChangesStay: "Rester",
  layoutUnsavedChangesTitle: "Quitter sans enregistrer ?",
  setupApiKeyCountMany: "{count} clés API",
  setupApiKeyCountOne: "{count} clé API",
  setupApiKeyCreatedSuffix: " créée(s). ",
  setupApiKeyMemberPrompt:
    "Demandez à un administrateur ou propriétaire de créer une clé API dans les Paramètres.",
  setupApiKeyReady: "Clé API prête. ",
  setupCopyDesktopDnsLabel: "Copier le lien pour finir le DNS sur ordinateur",
  setupCopyDesktopLinkLabel: "Copier le lien pour finir sur ordinateur",
  setupCopyLinkErrorToast:
    "Impossible de copier le lien. Copiez plutôt l’URL de la page.",
  setupCopyLinkSuccessToast: "Lien de configuration copié",
  setupCreateCampaignButton: "Créer une campagne",
  setupDomainAddButton: "Ajouter votre domaine",
  setupDomainAddedManage:
    "est ajouté et attend la validation de ses enregistrements DNS.",
  setupDomainAddedMember:
    "est ajouté et attend qu’un administrateur ou propriétaire vérifie son DNS.",
  setupDomainManageLink: "Gérer dans Domaines",
  setupDomainMemberPrompt:
    "Demandez à un administrateur ou propriétaire d’ajouter un domaine d’envoi.",
  setupDomainReadySuffix: " est prêt pour l’envoi. ",
  setupDomainSeeDnsButton: "Voir ses enregistrements DNS",
  setupDomainViewLink: "Voir dans Domaines",
  setupExploreStartersLink: "Explorer les modèles de départ",
  setupFirstEmailConnectProviderFirst: "Connecter d’abord un fournisseur",
  setupFirstEmailDraftCreated: "Premier brouillon créé. ",
  setupFirstEmailOpenStudio: "Ouvrir dans Campaign Studio",
  setupFirstEmailTemplateCreated: "Premier modèle créé. ",
  setupFirstEmailViewCampaigns: "Voir dans Campagnes",
  setupFirstEmailViewTemplates: "Voir dans Modèles",
  setupFirstSendCampaignDone: "Votre première campagne est lancée. ",
  setupFirstSendTransactionalDone:
    "Votre premier e-mail transactionnel a été envoyé. ",
  setupFirstSendViewTransactional: "Voir dans Transactionnel",
  setupListLabelCampaigns:
    "Étapes vers votre première campagne, {completed} sur {total} terminées",
  setupListLabelTransactional:
    "Étapes vers votre premier e-mail transactionnel, {completed} sur {total} terminées",
  setupLoadFailedTitle: "Impossible de charger votre configuration",
  setupManageApiKeysLink: "Gérer les clés API",
  setupMigratingPrefix: "Vous migrez depuis un autre outil ? ",
  setupMigratingLink: "Importer la liste de blocage",
  setupMigratingSuffix: " d’abord.",
  setupOpenTransactionalButton: "Ouvrir Transactionnel",
  setupOrgReadyAfterName: " est prêt, et vous êtes {role}.",
  setupPostalRequiredManagePrefix: "Requis avant l’envoi : ",
  setupPostalRequiredMember:
    "Requis avant l’envoi : demandez à un administrateur ou propriétaire d’ajouter une adresse postale dans les Paramètres.",
  setupProviderConnectedSuffix: " est connecté. ",
  setupProviderManageLink: "Gérer dans Fournisseurs",
  setupProviderMemberPrompt:
    "Demandez à un administrateur ou propriétaire de connecter un fournisseur d’envoi.",
  setupProviderViewLink: "Voir dans Fournisseurs",
  setupRoleAdmin: "administrateur",
  setupRoleMember: "membre",
  setupRoleOwner: "propriétaire",
  setupStepActivateAboutAfterScope: " pendant la propagation du DNS.",
  setupStepActivateAboutBeforeScope: "Générez une clé avec la portée ",
  setupStepActivateTitle: "Créer une clé API",
  setupStepActivateYoullNeed: "un nom de clé et la portée transactional:send.",
  setupStepDomainAbout:
    "Gmail et Yahoo rejettent les e-mails d’un domaine sans DKIM et DMARC valides ; les campagnes ne partent donc que d’un domaine vérifié.",
  setupStepDomainTitle: "Vérifier votre domaine d’envoi",
  setupStepDomainYoullNeed:
    "les sélecteurs DKIM fournis par votre prestataire et l’accès au DNS de votre domaine.",
  setupStepFirstEmailAbout:
    "Ouvrez un brouillon de départ habillé aux couleurs de votre marque. Prévisualisez ordinateur, mobile et mode sombre dans Campaign Studio. Sans liste, fournisseur ni DNS.",
  setupStepFirstEmailAboutWithOrg:
    "Ouvrez un brouillon de départ déjà habillé avec la charte de {organization}. Prévisualisez ordinateur, mobile et mode sombre dans Campaign Studio. Sans liste, fournisseur ni DNS.",
  setupStepFirstEmailLaterNote:
    "Sans liste, fournisseur ni DNS pour l’instant.",
  setupStepFirstEmailTitle: "Rédiger et prévisualiser votre premier e-mail",
  setupStepFirstSendApiAbout:
    "Envoyez votre premier message via l’API transactionnelle avec votre nouvelle clé.",
  setupStepFirstSendApiTitle: "Envoyer votre premier e-mail API",
  setupStepFirstSendApiYoullNeed: "une clé API et un domaine d’envoi vérifié.",
  setupStepFirstSendCampaignAbout:
    "Rédigez-la, choisissez vos destinataires et envoyez-la.",
  setupStepFirstSendCampaignTitle: "Envoyer votre première campagne",
  setupStepFirstSendCampaignYoullNeed:
    "une liste avec des contacts abonnés et un domaine d’envoi vérifié.",
  setupStepNoteDone: ", terminé : ",
  setupStepNoteLater: " : ",
  setupStepNoteNext: ", suivant : ",
  setupStepOrgAbout:
    "Elle regroupe les contacts, campagnes et réglages d’une marque. Plusieurs marques ? Vous pourrez ajouter les autres plus tard.",
  setupStepOrgTitle: "Nommer votre organisation",
  setupStepPrefix: "Étape {number}",
  setupStepProviderAbout:
    "Mailquilt envoie via votre propre compte, au tarif de votre fournisseur.",
  setupStepProviderTitle: "Connecter votre fournisseur d’envoi",
  setupStepProviderYoullNeed:
    "les identifiants de votre fournisseur (Lettermint UE et Postmark fonctionnent sans validation bac à sable, en plus d’Amazon SES, Mailgun, SendGrid ou SMTP).",
  setupTrackSwitchError:
    "Impossible de changer de parcours de configuration. Réessayez.",
  setupTrackSwitchToApiAction: "Passer au parcours API",
  setupTrackSwitchToApiPrompt: "Vous envoyez plutôt des e-mails API ? ",
  setupTrackSwitchToApiToast: "Parcours API activé",
  setupTrackSwitchToCampaignAction: "Passer au parcours campagnes",
  setupTrackSwitchToCampaignPrompt: "Vous envoyez plutôt des campagnes ? ",
  setupTrackSwitchToCampaignToast: "Parcours campagnes activé",
  setupYoullNeedPrefix: "Il vous faudra",
  testContactActionLabel: "Ajouter le contact test",
  testContactAddedToast: "{email} ajouté à {list}",
  testContactButtonLabel: "Ajouter un contact test",
  testContactCreateListOption:
    "Créer la liste « Test recipients » (opt-in simple)",
  testContactDescriptionAutoCreate:
    "Mailquilt créera ou réutilisera une liste « Test recipients » en opt-in simple et y inscrira immédiatement cette adresse pour envoyer une campagne test.",
  testContactDescriptionDefault:
    "Choisissez la liste qui reçoit cette adresse pour envoyer une campagne test dès maintenant.",
  testContactDescriptionPicker:
    "Inscrivez cette adresse dans une liste existante ou créez une liste « Test recipients » en opt-in simple pour envoyer une campagne test dès maintenant.",
  testContactEmailLabel: "Adresse e-mail",
  testContactErrorBlocked:
    "Cette adresse e-mail est bloquée dans cette organisation.",
  testContactErrorFallback:
    "Impossible d’ajouter ce contact test. Vérifiez votre connexion, puis réessayez.",
  testContactErrorRateLimited:
    "Trop de requêtes en ce moment. Patientez un instant et réessayez.",
  testContactErrorReadOnly:
    "Cette organisation est en lecture seule. Demandez à un propriétaire ou administrateur de vérifier la facturation.",
  testContactListDoubleOptIn: "{name} (double opt-in)",
  testContactListLabel: "Liste",
  testContactListsFailedDescription:
    "Vérifiez votre connexion, puis réessayez.",
  testContactListsFailedTitle: "Impossible de charger vos listes",
  testContactListsLoading: "Chargement des listes…",
  testContactTitle: "Ajouter un contact test",
} as const satisfies HomeAuthMessages;
