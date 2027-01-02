import type { SettingsMessages } from "../en/settings.ts";

export const frSettings = {
  addressChecksAbout:
    "La vérification syntaxique est toujours active. Ne sonde jamais les serveurs SMTP destinataires sur le port 25.",
  addressChecksLoadFailed:
    "Impossible de charger les paramètres de vérification d’adresses",
  addressChecksLoading: "Chargement des vérifications d’adresses",
  addressChecksTitle: "Vérifications d’adresses intégrées",
  aiWritingAbout:
    "Aide à la rédaction optionnelle dans les éditeurs visuels à l’aide de la clé API de votre organisation.",
  aiWritingTitle: "Assistant de rédaction IA",
  apiKeysAbout:
    "Jetons Bearer à portée limitée (600 req/min) pour synchroniser contacts, listes et campagnes. Les clés n’expirent pas tant qu’elles ne sont pas révoquées.",
  apiKeysCopyKeyAction: "Copier la clé",
  apiKeysCreateAction: "Créer une clé API",
  apiKeysDismissAction: "Fermer",
  apiKeysEmptyActiveTitle: "Aucune clé API active",
  apiKeysEmptyDescription:
    "Créez un jeton Bearer à portée limitée pour intégrer Mailquilt à votre backend.",
  apiKeysEmptyTitle: "Aucune clé API",
  apiKeysLoadFailed: "Impossible de charger les clés API",
  apiKeysLoading: "Chargement des clés API",
  apiKeysRestrictedDescription:
    "Seuls les propriétaires et administrateurs de l’organisation peuvent consulter ou gérer les clés API.",
  apiKeysRestrictedTitle: "Accès aux clés API restreint",
  apiKeysRevokedSummary: "Clés révoquées ({count})",
  archiveAbout:
    "Publiez les campagnes envoyées de votre choix dans une archive web avec flux RSS. Désactivée par défaut ; le HTML archivé est isolé via Content-Security-Policy: sandbox.",
  archiveAboutShort:
    "Publiez les campagnes envoyées de votre choix dans une archive web avec flux RSS. Désactivée par défaut.",
  archiveDescriptionLabel: "Description de l’archive (facultatif)",
  archiveEnableHelp:
    "Seules les campagnes envoyées que vous publiez explicitement apparaissent publiquement.",
  archiveEnableLabel: "Activer l’archive web publique et le flux RSS",
  archiveEnabledAt: "Activée sur /archive/{slug}",
  archiveReadOnlyNote:
    "Seuls un propriétaire ou un administrateur peuvent modifier les paramètres de l’archive publique.",
  archiveRssUrlLabel: "URL du flux RSS 2.0",
  archiveSlugLabel: "Slug de l’archive",
  archiveTitle: "Archive web publique",
  archiveTitleLabel: "Titre de l’archive (facultatif)",
  archiveTurnedOff: "L’archive web publique est désactivée.",
  archiveUrlLabel: "URL de l’archive publique",
  billingAddOnsTitle: "Options",
  billingAllowanceReachedDesc:
    "Vous avez déjà envoyé {sent} e-mails sur cette période, ce qui atteint le quota mensuel de {allowance}. Le lancement et la planification de nouvelles campagnes sont mis en pause tandis que les e-mails transactionnels et automatisations actives continuent dans la marge de 10 % jusqu’à {buffer} e-mails.",
  billingBannerAddBurst: "Ajouter +1 M",
  billingBannerAddExtraOrgs: "Ajouter des organisations",
  billingBannerAddVolume: "Ajouter un bloc 10 M",
  billingBannerChoosePaidPlan: "Choisir un forfait payant",
  billingBannerDeletionPrefix: " et les données seront supprimées le ",
  billingBannerDismissUsage: "Fermer l’avertissement d’utilisation",
  billingBannerExtend7Days: "Prolonger de 7 jours",
  billingBannerExtendErrorFallback:
    "Mailquilt n’a pas pu prolonger votre essai. Vérifiez votre connexion puis réessayez.",
  billingBannerExtendErrorTitle: "Impossible de prolonger l’essai",
  billingBannerExtendedToastDesc: "Votre essai se termine désormais le {date}.",
  billingBannerExtendedToastTitle: "Essai prolongé de 7 jours",
  billingBannerExtending: "Prolongation…",
  billingBannerFeedbackLink: "expliquer pourquoi vous n’avez pas souscrit",
  billingBannerOrgReadOnlyDesc:
    "Cette organisation dépasse la limite du compte de facturation. Les envois et modifications restent en pause tant que le propriétaire ne met pas à jour le forfait ou ne retire pas les organisations excédentaires.",
  billingBannerOrgReadOnlyTitle: "Cette organisation est en lecture seule",
  billingBannerOverOrgLimitDesc:
    "Les envois et modifications restent en pause pour les organisations au-delà de votre limite de {limit} organisations jusqu’à l’ajout d’organisations dans Facturation ou la suppression des excédents.",
  billingBannerOverOrgLimitTitleMany:
    "{count} organisations dépassent la limite du forfait et sont en lecture seule",
  billingBannerOverOrgLimitTitleOne:
    "1 organisation dépasse la limite du forfait et est en lecture seule",
  billingBannerReviewBilling: "Vérifier la facturation",
  billingBannerTrialEndedEligibleMiddle:
    ". Vous n’avez pas encore envoyé d’e-mails ; vous pouvez prolonger une fois de 7 jours, ",
  billingBannerTrialEndedExportLink: "exporter les contacts",
  billingBannerTrialEndedMemberAsk:
    "Demandez au propriétaire du compte de facturation de choisir un forfait.",
  billingBannerTrialEndedMemberTitle:
    "L’essai gratuit de 14 jours de votre organisation est terminé",
  billingBannerTrialEndedOr: " ou ",
  billingBannerTrialEndedOwnerResumePrefix:
    "Choisissez un forfait pour conserver vos données et reprendre les envois, ou ",
  billingBannerTrialEndedOwnerTitle:
    "Votre essai gratuit de 14 jours est terminé",
  billingBannerTrialEndedSendingPaused: "Les envois sont en pause",
  billingBannerTrialEndedSharedTitle:
    "L’essai gratuit de 14 jours de ce compte de facturation est terminé ({count} organisations)",
  billingBannerTrialEndingEligibleDesc:
    "Vous n’avez pas encore envoyé d’e-mails ; vous pouvez prolonger une fois de 7 jours ou choisir un forfait pour continuer.",
  billingBannerTrialEndingMemberDesc:
    "Demandez au propriétaire du compte de facturation de choisir un forfait pour continuer à envoyer.",
  billingBannerTrialEndingOwnerDesc:
    "Choisissez un forfait pour continuer à envoyer après l’essai.",
  billingBannerTrialEndsManyDays: "Votre essai se termine dans {days} jours",
  billingBannerTrialEndsOneDay: "Votre essai se termine dans 1 jour",
  billingBannerTrialEndsToday: "Votre essai se termine aujourd’hui",
  billingBannerUpdatePayment: "Mettre à jour le paiement",
  billingBannerUpgradePro: "Passer à Pro",
  billingBetaPlanName: "Bêta (offerte)",
  billingBurstDesc:
    "Chaque pack ajoute 1 000 000 e-mails/mois à 25 $/mois (250 $/an), au prorata via Creem.",
  billingBurstErrorFallback:
    "Mailquilt n’a pas pu mettre à jour les packs d’extension. Vérifiez votre connexion puis réessayez.",
  billingBurstLabel: "Packs supplémentaires +1 M",
  billingBurstSaveAction: "Enregistrer les packs",
  billingBurstStepperDescUnverified:
    "Ajoute 1 000 000 e-mails/mois par pack (jusqu’à 10 000 000/mois en libre-service sans vérification).",
  billingBurstStepperDescVerified:
    "Nombre de packs supplémentaires de 1 M/mois au-delà de votre quota de {base}.",
  billingBurstTitle: "Volume supplémentaire (packs +1 M)",
  billingBurstUpdatedToastTitle: "Capacité d’extension mise à jour",
  billingCancelSubscriptionAction: "Résilier l’abonnement",
  billingChangePlanAction: "Changer de forfait",
  billingChoosePlanTitle: "Choisir un forfait",
  billingColOrganization: "Organisation",
  billingColPerOrgShare: "Part par org.",
  billingColPoolShare: "Part du pool",
  billingColSentThisPeriod: "Envoyés sur la période",
  billingContinueCheckoutAction: "Passer au paiement",
  billingDialogAddOnNote:
    "Les organisations supplémentaires, packs +1 M ou blocs +10 M peuvent être ajoutés après le paiement dans Options.",
  billingDialogChangeDesc:
    "Les changements s’appliquent immédiatement et au prorata via Creem.",
  billingDialogCheckoutDesc:
    "Choisissez un forfait hébergé et une périodicité. Vous finaliserez le paiement chez Creem.",
  billingDialogCheckoutErrorFallback:
    "Mailquilt n’a pas pu démarrer le paiement. Vérifiez votre connexion puis réessayez.",
  billingDialogCheckoutTotalLabel: "Total à payer",
  billingDialogDoneAction: "Terminé",
  billingDialogInvalidCheckoutLink:
    "Mailquilt a reçu un lien de paiement invalide du prestataire de facturation.",
  billingDialogNewTotalLabel: "Nouveau total",
  billingDialogOrgLimitError:
    "Ce compte de facturation compte {count} organisations, ce qui dépasse la limite de {limit} organisations pour {plan}.",
  billingDialogUpdatePlanAction: "Mettre à jour le forfait",
  billingDialogUpdatePlanErrorFallback:
    "Mailquilt n’a pas pu mettre à jour votre forfait. Vérifiez votre connexion puis réessayez.",
  billingDialogUpdatedPlanToast: "Forfait mis à jour",
  billingEmailsPerMonth: "{count} e-mails/mois",
  billingEmptyDescription:
    "Cette organisation n’est liée à aucun compte de facturation hébergé.",
  billingEmptyTitle: "Aucun compte de facturation",
  billingExportContactsAction: "Exporter les contacts",
  billingExportDataTitle: "Exporter vos données",
  billingExtraOrgsDescMany:
    "{plan} inclut {base} organisations isolées. Ajoutez ou retirez des organisations à 15 $/mois (150 $/an) chacune, au prorata via Creem.",
  billingExtraOrgsDescOne:
    "{plan} inclut {base} organisation isolée. Ajoutez ou retirez des organisations à 15 $/mois (150 $/an) chacune, au prorata via Creem.",
  billingExtraOrgsErrorFallback:
    "Mailquilt n’a pas pu mettre à jour les organisations supplémentaires. Vérifiez votre connexion puis réessayez.",
  billingExtraOrgsSaveAction: "Enregistrer les organisations",
  billingExtraOrgsStepperDescMinMany:
    "Vous avez actuellement {count} organisations, il faut donc au moins {min} organisations supplémentaires.",
  billingExtraOrgsStepperDescMinOne:
    "Vous avez actuellement {count} organisations, il faut donc au moins {min} organisation supplémentaire.",
  billingExtraOrgsStepperDescUsage:
    "Actuellement utilisé : {count} sur {limit} organisations incluses.",
  billingExtraOrgsTitle: "Organisations supplémentaires",
  billingExtraOrgsTotalLabel: "Total d’organisations",
  billingExtraOrgsTotalValue: "{total} ({base} de base + {extra} suppl.)",
  billingExtraOrgsUpdatedToastDesc: "{total} organisations incluses au total",
  billingExtraOrgsUpdatedToastTitle:
    "Organisations supplémentaires mises à jour",
  billingExtraOrgsWarnBelowMinMany:
    "Vous avez actuellement {count} organisations, ce qui dépasse la limite de {limit} organisations. Conservez au moins {min} organisations supplémentaires.",
  billingExtraOrgsWarnBelowMinOne:
    "Vous avez actuellement {count} organisations, ce qui dépasse la limite de {limit} organisations. Conservez au moins {min} organisation supplémentaire.",
  billingHeaderDescOwner:
    "Forfait, pool d’envoi partagé et santé des organisations pour votre compte {plan}.",
  billingHeaderDescSingle:
    "Forfait, quota mensuel d’envoi et factures du compte de facturation lié à cette organisation.",
  billingHealthLoadFailed: "Impossible de charger la santé des organisations",
  billingHealthLoading: "Chargement de la santé des organisations",
  billingHealthRegionLabel: "Santé des organisations",
  billingIntervalAnnual: "Annuel (2 mois offerts)",
  billingIntervalLegend: "Périodicité de facturation",
  billingIntervalMonthly: "Mensuel",
  billingLoadFailed: "Impossible de charger les détails de facturation",
  billingLoading: "Chargement de la facturation",
  billingMonthlyAllowanceLabel: "Quota mensuel",
  billingMonthlySendsAbout:
    "Envois acceptés pour les campagnes, automatisations, e-mails transactionnels et confirmations. Les envois de test ne comptent pas.",
  billingMonthlySendsTitle: "Envois mensuels",
  billingNeedsOrgDesc:
    "La facturation appartient au compte de facturation de votre organisation. Nommez d’abord une organisation sur l’accueil.",
  billingNoCardOnFile: "Aucune carte enregistrée",
  billingOpenPortalAction: "Ouvrir le portail de facturation",
  billingOpeningPortal: "Ouverture du portail…",
  billingPaymentInvoicesAbout:
    "Les moyens de paiement, coordonnées fiscales et reçus PDF sont gérés par Creem, notre marchand officiel.",
  billingPaymentInvoicesTitle: "Paiement et factures",
  billingPlanAboutBeta:
    "Ce compte de facturation bénéficie d’un accès bêta offert par l’équipe Mailquilt.",
  billingPlanAboutShared:
    "Votre forfait hébergé et votre cycle de facturation pour toutes les organisations de ce compte.",
  billingPlanAboutSingle:
    "Votre forfait hébergé et votre cycle de facturation pour cette organisation.",
  billingPlanAboutTrial:
    "Votre essai hébergé de 14 jours sans carte bancaire. Toutes les fonctions essentielles sont incluses.",
  billingPlanTitle: "Forfait",
  billingQuotaClearedToast:
    "Quotas d’envoi mensuels effacés pour {organization}.",
  billingQuotaDescription:
    "Les plafonds stricts bloquent les envois d’une organisation sans affecter les autres organisations.",
  billingQuotaHardDesc:
    "Arrête les envois de campagnes et transactionnels pour cette organisation dès que atteint. Laissez vide pour utiliser le pool partagé.",
  billingQuotaHardLabel: "Plafond mensuel strict",
  billingQuotaHardPlaceholder: "ex. 50000",
  billingQuotaPoolLabel: "pool {plan}",
  billingQuotaSaveAction: "Enregistrer le quota",
  billingQuotaSaveErrorFallback:
    "Impossible d’enregistrer le quota d’envoi mensuel. Réessayez.",
  billingQuotaSaving: "Enregistrement du quota…",
  billingQuotaSentSummary:
    "{sent} envoyés ce mois-ci ({remaining} sur {allowance} restants dans le {pool})",
  billingQuotaSoftDesc:
    "Envoie un e-mail au propriétaire du compte de facturation par période. Ne bloque pas l’envoi.",
  billingQuotaSoftLabel: "Seuil d’alerte mensuel",
  billingQuotaSoftPlaceholder: "ex. 40000",
  billingQuotaTitle: "Quota d’envoi mensuel",
  billingQuotaUpdatedToast:
    "Quota d’envoi mensuel mis à jour pour {organization}.",
  billingReactivateAction: "Réactiver le forfait",
  billingReactivateTitle: "Réactiver",
  billingRegionLabel: "Facturation",
  billingRowGracePeriod: "Période de grâce",
  billingRowOrganizations: "Organisations",
  billingRowPayment: "Paiement",
  billingRowPlan: "Forfait",
  billingRowSendAllowance: "Quota d’envoi",
  billingRowTotal: "Total",
  billingRowTrialEnds: "Fin de l’essai",
  billingSendCapUpdatedDesc:
    "Le plafond d’envoi mensuel est désormais de {count} e-mails/mois",
  billingSoftBufferReachedDesc:
    "Vous avez déjà envoyé {sent} e-mails sur cette période, ce qui atteint ou dépasse la marge de {buffer} ({allowance} de quota + 10 % de marge). Les campagnes nouvelles ou planifiées, e-mails transactionnels, automatisations actives et confirmations double opt-in seront bloqués jusqu’à la prochaine période.",
  billingStartingCheckout: "Ouverture du paiement…",
  billingStatusPastDue: "Impayé",
  billingStatusReadOnly: "Lecture seule",
  billingStepperDecreaseAria: "Diminuer {label}",
  billingStepperIncreaseAria: "Augmenter {label}",
  billingSwitchAnnualAction: "Passer à l’annuel (2 mois offerts)",
  billingTabPlanAndBilling: "Forfait et facturation",
  billingTrialPlanName: "Essai gratuit de 14 jours",
  billingTwoFactorDefaultDetail:
    "Ce compte de facturation inclut une organisation exigeant l’authentification à deux facteurs. Configurez la 2FA sur votre compte pour continuer.",
  billingTwoFactorRequiredBy: "Requis par {organization}. {detail}",
  billingUpdatedTotalLabel: "Total mis à jour",
  billingUsageByOrgTitle: "Utilisation par organisation",
  billingViewCampaignReportsAction: "Voir les rapports de campagne",
  billingViewPastInvoicesAction: "Voir les factures passées",
  billingViewSuppressionsAction: "Voir la liste de blocage",
  billingVolumeDesc:
    "Chaque bloc ajoute 10 000 000 e-mails/mois à 150 $/mois (1 500 $/an), au prorata via Creem.",
  billingVolumeErrorFallback:
    "Mailquilt n’a pas pu mettre à jour les blocs de volume. Vérifiez votre connexion puis réessayez.",
  billingVolumeLabel: "Blocs supplémentaires +10 M",
  billingVolumeSaveAction: "Enregistrer le volume",
  billingVolumeStepperDescUnverified:
    "La vérification haut volume est requise pour conserver ou ajouter des blocs +10 M. Mettez 0 pour retirer les blocs existants.",
  billingVolumeStepperDescVerified:
    "Nombre de blocs supplémentaires de 10 M/mois au-delà de votre quota de {base}.",
  billingVolumeTitle: "Volume supplémentaire (blocs +10 M)",
  billingVolumeUpdatedToastTitle: "Capacité de volume mise à jour",
  billingWhenTrialEndsTitle: "À la fin de l’essai",
  brandKitAccentColorLabel: "Couleur d’accent",
  brandKitAddLink: "Ajouter un lien",
  brandKitBackgroundColorLabel: "Couleur de fond",
  brandKitFontStackLabel: "Police des e-mails",
  brandKitFooterLineLabel: "Ligne de pied de marque (facultatif)",
  brandKitGuardrailsAbout:
    "Vérifie les e-mails visuels par rapport à vos couleurs et polices avant l’envoi, avec corrections annulables en un clic.",
  brandKitGuardrailsTitle: "Garde-fous de marque",
  brandKitIdentityAbout:
    "Appliquée par défaut dans les e-mails Markdown et modèles visuels. Couleurs hexadécimales à 6 caractères et liens en https://.",
  brandKitIdentityTitle: "Identité de marque",
  brandKitLogoUrlLabel: "URL du logo (facultatif)",
  brandKitPreviewTitle: "Aperçu en direct",
  brandKitPrimaryColorLabel: "Couleur principale",
  brandKitRemoveLink: "Retirer le lien",
  brandKitResetDefaults: "Réinitialiser",
  brandKitSocialLinksLabel: "Liens sociaux ({count}/{max})",
  brandKitTextColorLabel: "Couleur du texte",
  cloneAutomationAction: "Cloner l’automatisation",
  cloneAutomationBusy: "Clonage de l’automatisation…",
  cloneAutomationDesc:
    "Créez une copie en brouillon de cette automatisation dans une autre organisation que vous gérez.",
  cloneAutomationHelper:
    "Clonée en brouillon sans exécution active. Les listes, étiquettes et champs correspondants sont remappés automatiquement ; les images sont copiées vers la destination.",
  cloneChipAdminRequired: "Admin requis",
  cloneChipDifferentAccount: "Autre compte",
  cloneChipNotEligible: "Non éligible",
  cloneCopiedHeading: "Copié vers la destination ({count})",
  cloneDestinationCount: "{count} organisations",
  cloneDestinationFilteredCount: "{filtered} sur {total}",
  cloneDestinationLabel: "Organisation de destination",
  cloneDestinationListAria: "Organisations de destination",
  cloneDoneAutomationAttention:
    "« {name} » a été enregistrée en brouillon sans exécution active. Vérifiez les éléments ci-dessous avant de l’activer.",
  cloneDoneAutomationClean:
    "« {name} » a été enregistrée en brouillon sans exécution active. Aucune référence ne nécessite d’attention.",
  cloneDoneSegmentAttention:
    "« {name} » a été copié dans {organization}. Vérifiez les règles ci-dessous avant de l’utiliser dans une campagne.",
  cloneDoneSegmentClean:
    "« {name} » a été copié et est prêt à l’emploi. Aucune référence ne nécessite d’attention.",
  cloneDoneTemplateAttention:
    "« {name} » a été enregistré en modèle brouillon. Vérifiez les éléments ci-dessous avant publication.",
  cloneDoneTemplateClean:
    "« {name} » a été enregistré en modèle brouillon et est prêt à être modifié. Aucune référence ne nécessite d’attention.",
  cloneEmptyDescription:
    "Vous devez avoir le rôle Administrateur ou Propriétaire dans au moins une autre organisation pour cloner ici. Créez-en une autre ou demandez une mise à jour de rôle.",
  cloneEmptyTitle: "Aucune organisation de destination éligible",
  cloneErrorFallback:
    "Mailquilt n’a pas pu cloner cet élément pour le moment. Vérifiez votre connexion puis réessayez.",
  cloneErrorNotFound:
    "{target} n’est plus accessible. Choisissez une autre organisation.",
  cloneErrorReadOnly:
    "{target} est en lecture seule en raison de sa facturation. Mettez à jour la facturation avant de cloner ici.",
  cloneErrorRole:
    "Votre rôle dans {target} a changé. Un accès administrateur ou propriétaire est requis pour cloner ici.",
  cloneErrorStorage:
    "Le stockage d’images est temporairement indisponible. Réessayez dans un instant.",
  cloneErrorSuspended:
    "{target} est suspendue et ne peut pas recevoir d’éléments clonés.",
  cloneErrorTwoFactor:
    "{target} exige l’authentification à deux facteurs. Configurez la 2FA sur votre compte avant de cloner ici.",
  cloneFilterAria: "Filtrer les organisations",
  cloneFilterPlaceholder: "Filtrer les organisations…",
  cloneMatchedAutoHeading: "Associé automatiquement ({count})",
  cloneNeedsAttentionHeading: "À vérifier ({count})",
  cloneNoFilterMatches: "Aucune organisation ne correspond à votre filtre.",
  cloneOpenInOrgAction: "Ouvrir dans {organization}",
  cloneSegmentAction: "Cloner le segment",
  cloneSegmentBusy: "Clonage du segment…",
  cloneSegmentDesc:
    "Créez une copie de ce segment dans une autre organisation que vous gérez.",
  cloneSegmentHelper:
    "Les listes, étiquettes et champs personnalisés correspondants sont remappés automatiquement. Les règles sans correspondance sont réinitialisées pour vérification.",
  cloneStatusCopied: "Copié",
  cloneStatusPreserved: "Conservé",
  cloneStatusRemapped: "Remappé",
  cloneStayHereAction: "Rester ici",
  cloneTemplateAction: "Cloner le modèle",
  cloneTemplateBusy: "Clonage du modèle…",
  cloneTemplateDesc:
    "Créez une copie en brouillon de ce modèle dans une autre organisation que vous gérez.",
  cloneTemplateHelper:
    "Cloné en brouillon non publié. Les zones de marque verrouillées sont préservées et les images internes sont copiées vers la destination.",
  cloneTitleDone: "Cloné dans {organization}",
  cloneTitleFallback: "Cloner vers une autre organisation",
  cloneTitleItem: "Cloner « {name} »",
  cloneUnsavedNotice:
    "Clone la dernière version enregistrée. Enregistrez d’abord pour inclure les modifications en cours.",
  cloudflareAddCnameVerifyAction: "Ajouter le CNAME et vérifier",
  cloudflareBadgeAlreadySet: "Déjà configuré",
  cloudflareBadgeCreate: "Créer (DNS uniquement)",
  cloudflareBadgeSkip: "Ignorer",
  cloudflareCheckDnsNowAction: "Vérifier le DNS",
  cloudflareClearPreviewAction: "Effacer l’aperçu",
  cloudflareCnameAddedToastDesc:
    "CNAME ajouté dans {zone}. Mailquilt vérifiera automatiquement le DNS.",
  cloudflareCnameAddedToastTitle: "CNAME ajouté à Cloudflare",
  cloudflareCnameDialogDesc:
    "Ajoutez l’enregistrement CNAME pour {domain} avec un jeton à usage unique. Mailquilt n’enregistre jamais ce jeton, configure l’enregistrement en DNS uniquement et n’écrase jamais un conflit existant.",
  cloudflareCreateTokenLink: "Créer un jeton à usage unique dans Cloudflare",
  cloudflareDnsAddRecordMany: "Ajouter {count} enregistrements",
  cloudflareDnsAddRecordOne: "Ajouter 1 enregistrement",
  cloudflareDnsDialogDescNonSes:
    "Ajoutez l’enregistrement DMARC de Mailquilt pour {domain} dans Cloudflare avec un jeton à usage unique. Mailquilt n’enregistre jamais ce jeton, configure tout en DNS uniquement et n’écrase rien d’existant ; copiez les clés DKIM de votre fournisseur séparément.",
  cloudflareDnsDialogDescSes:
    "Ajoutez les enregistrements DNS manquants pour {domain} dans Cloudflare avec un jeton à usage unique. Mailquilt n’enregistre jamais ce jeton, configure tout en DNS uniquement et n’écrase jamais les enregistrements DMARC, SPF ou MX existants.",
  cloudflareDnsDialogTitle: "Ajouter les enregistrements à Cloudflare",
  cloudflareDnsDmarcLegend:
    "Politique DMARC (lors de la création d’un nouvel enregistrement)",
  cloudflareDnsDmarcNoneDesc:
    "v=DMARC1; p=none. Départ sûr qui ne mettra pas en quarantaine les e-mails professionnels existants.",
  cloudflareDnsDmarcNoneLabel:
    "Surveiller uniquement (recommandé pour débuter)",
  cloudflareDnsDmarcQuarantineDesc:
    "v=DMARC1; p=quarantine. Demande aux boîtes de placer en spam les e-mails non conformes.",
  cloudflareDnsDmarcQuarantineLabel:
    "Mettre en quarantaine les e-mails non conformes",
  cloudflareDnsDomainNotFound: "Ce domaine n’existe plus.",
  cloudflareDnsNoChangesToastDesc:
    "Aucun nouvel enregistrement n’était nécessaire dans {zone}.",
  cloudflareDnsNoChangesToastTitle: "Aucune modification DNS nécessaire",
  cloudflareDnsPlannedChangesZone: "Modifications prévues pour la zone {zone}",
  cloudflareDnsPriority: "Priorité {priority}",
  cloudflareDnsRecheckAction: "Revérifier le DNS",
  cloudflareDnsUpdatedToastDescMany:
    "{count} enregistrements DNS ajoutés à {zone} et {domain} revérifié.",
  cloudflareDnsUpdatedToastDescOne:
    "1 enregistrement DNS ajouté à {zone} et {domain} revérifié.",
  cloudflareDnsUpdatedToastTitle: "DNS Cloudflare mis à jour",
  cloudflareErrorFallback:
    "Mailquilt n’a pas pu joindre Cloudflare DNS. Vérifiez le jeton et réessayez.",
  cloudflareErrorInsufficientRole:
    "Seuls un propriétaire ou un administrateur peuvent mettre à jour Cloudflare DNS.",
  cloudflareErrorPublicPagesRequired:
    "Enregistrez d’abord un domaine de pages publiques puis réessayez.",
  cloudflareErrorTrackingRequired:
    "Enregistrez d’abord un domaine de suivi puis réessayez.",
  cloudflareNoChangesToastDesc:
    "Aucun nouvel enregistrement n’a été ajouté dans {zone}.",
  cloudflareNoChangesToastTitle: "Aucune modification DNS effectuée",
  cloudflareOpensNewTabSr: " (s’ouvre dans un nouvel onglet)",
  cloudflarePlannedChangeZone: "Modification prévue pour la zone {zone}",
  cloudflarePreviewChangesAction: "Prévisualiser les modifications",
  cloudflareRequestFailedTitle: "Échec de la requête Cloudflare DNS",
  cloudflareTargetPrefix: "Cible : ",
  cloudflareTokenHelp:
    "Présélectionne Zone Read et DNS Edit. Vous pourrez le révoquer dans Cloudflare juste après cette étape.",
  cloudflareTokenLabel: "Jeton API Cloudflare à usage unique",
  cloudflareTokenPlaceholder: "Coller le jeton",
  cloudflareTokenRequiredError:
    "Collez un jeton API Cloudflare à usage unique.",
  cloudflareTokenShowLabel: "Afficher le jeton",
  cloudflareTrackingVerifiedToast: "Domaine de suivi vérifié",
  consentAdminManaged: "Géré par un admin",
  consentCopiedSecretToast: "Secret de signature copié",
  consentCopiedUrlToast: "URL du point de retrait copiée",
  consentCopySecretAction: "Copier le secret",
  consentCopySecretFailed:
    "Impossible de copier le secret de signature. Sélectionnez-le manuellement.",
  consentCopyUrlFailed:
    "Impossible de copier l’URL. Sélectionnez-la manuellement.",
  consentCopyUrlLabel: "Copier l’URL",
  consentEndpointHelp:
    "Accepte les requêtes signées HMAC-SHA256 (x-mailquilt-signature et x-mailquilt-timestamp) ou une clé API avec la portée contacts:write.",
  consentEndpointLabel: "Point de terminaison de retrait Consent Manager",
  consentLoadFailedTitle: "Impossible de charger l’état du secret de signature",
  consentLoadingStatusAria: "Chargement de l’état du webhook Consent Manager",
  consentLoadingStatusText: "Chargement de l’état du secret…",
  consentNewSecretNote:
    "Copiez ce secret de signature maintenant. Mailquilt ne l’affichera plus.",
  consentNewSecretTitle: "Nouveau secret de signature Consent Manager",
  consentReadOnlyNote:
    "Seuls les propriétaires et administrateurs peuvent voir ou renouveler le secret de signature Consent Manager.",
  consentRotateAction: "Renouveler le secret",
  consentRotateDialogDesc:
    "Le renouvellement génère immédiatement un nouveau secret. Tout Consent Manager utilisant l’ancien recevra une erreur 401 jusqu’à sa mise à jour.",
  consentRotateDialogTitle:
    "Renouveler le secret de signature Consent Manager ?",
  consentRotateErrorFallback:
    "Mailquilt n’a pas pu renouveler le secret de signature. Vérifiez votre connexion puis réessayez.",
  consentRotateErrorRole:
    "Seuls un propriétaire ou un administrateur peuvent renouveler le secret de signature Consent Manager.",
  consentRotatedToast: "Secret de signature Consent Manager renouvelé",
  consentRotating: "Renouvellement…",
  consentSecretSetSr: "Secret de signature Consent Manager défini ({prefix})",
  consentSigningSecretHelp:
    "Les secrets sont chiffrés au repos et affichés une seule fois lors du renouvellement.",
  consentSigningSecretLabel: "Secret de signature",
  consentWebhookLabel: "Webhook Consent Manager",
  domainsAddAction: "Ajouter un domaine",
  domainsAddPageDescription:
    "Mailquilt affiche les enregistrements DNS requis et les vérifie dès l’ajout.",
  domainsAddPageTitle: "Ajouter un domaine",
  domainsAddSectionDkimTitle: "Sélecteurs DKIM",
  domainsAddSectionDomainTitle: "Domaine",
  domainsAdminRequiredTitle: "Accès administrateur requis",
  domainsCheckNow: "Vérifier",
  domainsChecking: "Vérification…",
  domainsColActions: "Actions",
  domainsColDomain: "Domaine",
  domainsColLastChecked: "Dernière vérification",
  domainsColStatus: "Statut",
  domainsEditAddSelectorAction: "Ajouter un autre sélecteur",
  domainsEditDescription:
    "Mettez à jour les sélecteurs DKIM ou le chemin de retour de {domain}. L’enregistrement réinitialise la vérification précédente et relance le contrôle DNS.",
  domainsEditDuplicateSelectorError:
    "Saisissez chaque sélecteur une seule fois.",
  domainsEditErrorFallback:
    "Mailquilt n’a pas pu mettre à jour {domain}. Vérifiez votre connexion puis réessayez.",
  domainsEditErrorRole:
    "Seuls un propriétaire ou un administrateur peuvent modifier un domaine.",
  domainsEditMaxSelectorsNote:
    "Un domaine peut contenir jusqu’à {max} sélecteurs.",
  domainsEditRemoveSelectorAria: "Retirer le sélecteur {index}",
  domainsEditReturnPathHelp: "Laissez vide pour retirer le chemin de retour.",
  domainsEditReturnPathLabel: "Domaine de chemin de retour (facultatif)",
  domainsEditSelectorHelp: "Uniquement la partie avant ._domainkey. {examples}",
  domainsEditSelectorLabel: "Sélecteur {index}",
  domainsEditTitle: "Modifier {domain}",
  domainsEditTooLongError:
    "Ce domaine et ses sélecteurs sont trop longs pour une résolution DNS.",
  domainsEditUpdatedRecheckedDesc:
    "Les enregistrements DNS ont été revérifiés.",
  domainsEditUpdatedRetryDesc:
    "Modifications enregistrées. Ouvrez le domaine pour relancer la vérification DNS.",
  domainsEditUpdatedToastTitle: "{domain} mis à jour",
  domainsEmptyDescriptionAdmin:
    "Ajoutez le domaine d’envoi de vos campagnes, comme celui de news@votremarque.fr. Mailquilt affiche et vérifie les enregistrements DNS requis.",
  domainsEmptyDescriptionMember:
    "Demandez à un administrateur ou propriétaire d’ajouter le domaine d’envoi de vos campagnes.",
  domainsEmptyTitle: "Aucun domaine",
  domainsGoToDomains: "Aller aux domaines",
  domainsLoadFailed: "Impossible de charger les domaines",
  domainsLoading: "Chargement des domaines",
  domainsMenuEditAction: "Modifier le domaine",
  domainsMenuMoreAria: "Plus d’options pour {domain}",
  domainsNeverChecked: "Jamais",
  domainsNotFoundError:
    "{domain} n’existe plus. Quelqu’un l’a peut-être retiré.",
  domainsPageDescription:
    "Les campagnes sont envoyées uniquement depuis les domaines ci-dessous dont DKIM et DMARC sont valides. Mailquilt revérifie avant chaque envoi.",
  domainsPageTitle: "Domaines",
  domainsReadGuide: "Lire le guide",
  domainsRemoveAction: "Retirer le domaine",
  domainsRemoveDescription:
    "Les campagnes envoyées depuis {domain} ne pourront plus partir ni démarrer comme prévu tant que le domaine ne sera pas rajouté. Ses enregistrements DNS restent intacts.",
  domainsRemoveErrorFallback:
    "Mailquilt n’a pas pu confirmer la suppression de {domain}. Réessayez.",
  domainsRemoveErrorRole:
    "Seuls un propriétaire ou un administrateur peuvent retirer un domaine.",
  domainsRemoveTitle: "Retirer {domain} ?",
  domainsRemovedToast: "{domain} retiré",
  domainsStatusBlocked: "Envoi bloqué",
  domainsStatusChecking: "Vérification des enregistrements DNS…",
  domainsStatusReady: "Prêt",
  domainsStatusUnchecked: "Non vérifié",
  domainsStatusWarningMany: "Prêt, avec {count} avertissements",
  domainsStatusWarningOne: "Prêt, avec 1 avertissement",
  incomingWebhooksAbout:
    "Recevez des webhooks JSON signés pour ajouter des contacts, les inscrire à des listes, appliquer des étiquettes ou enregistrer des événements.",
  incomingWebhooksAddAction: "Ajouter un webhook entrant",
  incomingWebhooksEmptyDescription:
    "Connectez Typeform, Tally, Cal.com, Calendly ou toute application envoyant du JSON signé pour ajouter des contacts et enregistrer des événements.",
  incomingWebhooksEmptyTitle: "Aucun webhook entrant",
  incomingWebhooksLoadFailed: "Impossible de charger les webhooks entrants",
  incomingWebhooksLoading: "Chargement des webhooks entrants",
  incomingWebhooksRestrictedDescription:
    "Seuls les propriétaires et administrateurs de l’organisation peuvent consulter ou gérer les webhooks entrants.",
  incomingWebhooksRestrictedTitle: "Accès aux webhooks entrants restreint",
  instanceAccountEmailsTitle: "E-mails de compte",
  instanceAdminReadyTitle: "Votre compte administrateur est prêt",
  instanceBillingAccountsAbout:
    "Comptes de facturation hébergés sur cette instance. Accordez un accès bêta offert, fixez des limites bêta ou approuvez les volumes au-delà de 10 M/mois.",
  instanceBillingAccountsTitle: "Comptes de facturation",
  instanceContinueToHome: "Continuer vers l’accueil",
  instanceGoToHome: "Aller à l’accueil",
  instanceLoadFailed: "Impossible de charger les paramètres d’instance",
  instanceLoading: "Chargement des paramètres d’instance",
  instanceNotAdminDescription:
    "Seule la personne qui gère cette instance Mailquilt peut voir ou modifier ses paramètres.",
  instanceOrgsClearFilters: "Effacer les filtres",
  instanceOrgsFilterStatusLabel: "Filtrer les organisations par statut",
  instanceOrgsNoMatchesDescription:
    "Aucune organisation ne correspond à votre recherche ou à votre filtre.",
  instanceOrgsNoMatchesTitle: "Aucune organisation correspondante",
  instanceOrgsSearchLabel: "Rechercher des organisations",
  instanceOrgsSearchPlaceholder: "Nom, ID org_ ou domaine de suivi",
  instanceOrgsSuspendAction: "Suspendre",
  instanceOrgsSuspendedChip: "Suspendue",
  instanceOrgsTitle: "Organisations",
  instanceOrgsUnsuspendAction: "Réactiver",
  instanceOrgsUnsuspending: "Réactivation…",
  instancePageDescription:
    "Ces paramètres s’appliquent à tous sur cette instance Mailquilt. Vous seul pouvez les voir en tant qu’administrateur.",
  instancePageTitle: "Paramètres d’instance",
  instanceReadinessAbout:
    "Vérifications opérationnelles de ce déploiement auto-hébergé.",
  instanceReadinessEnabled: "Activé",
  instanceReadinessNotSet: "Non défini",
  instanceReadinessOptional: "Facultatif",
  instanceReadinessReady: "Prêt",
  instanceReadinessReminder: "Rappel",
  instanceReadinessSyncNeeded: "Synchro requise",
  instanceReadinessTemplateUploads: "Téléversement d’images de modèles",
  instanceReadinessTitle: "État de l’instance",
  instanceSaveProvider: "Enregistrer le fournisseur",
  instanceSendTestEmail: "Envoyer un e-mail de test",
  instanceSignUpAbout:
    "Toute personne disposant d’un compte peut se connecter. Ce réglage détermine qui peut en créer un.",
  instanceSignUpInviteOnly: "Sur invitation uniquement",
  instanceSignUpInviteOnlyDesc:
    "Seules les personnes invitées par un propriétaire d’organisation peuvent créer un compte.",
  instanceSignUpOpen: "Toute personne ayant l’adresse",
  instanceSignUpOpenDesc:
    "Toute personne pouvant ouvrir {host} peut créer un compte et ses propres organisations.",
  instanceSignUpTitle: "Qui peut s’inscrire",
  instanceTelemetryAbout:
    "Des compteurs anonymes côté serveur, l’usage des fonctions et les types de fournisseurs aident à prioriser les évolutions de Mailquilt.",
  instanceTelemetrySwitchLabel: "Envoyer la télémétrie d’utilisation anonyme",
  instanceTelemetryTitle: "Télémétrie d’utilisation",
  mcpAgentsTitle: "MCP et agents",
  mcpApprovalsTitle: "Approbations humaines en attente",
  mcpClientsTitle: "Clients MCP connectés",
  mcpEndpointLabel: "Point de terminaison MCP distant",
  membersActiveHeading: "Membres actifs ({count})",
  membersInviteAction: "Inviter un membre",
  membersLoadFailed: "Impossible de charger les membres",
  membersLoading: "Chargement des membres",
  membersPendingEmptyDescription:
    "Les invitations envoyées apparaissent ici jusqu’à leur acceptation ou expiration.",
  membersPendingEmptyTitle: "Aucune invitation en attente",
  membersPendingHeading: "Invitations en attente",
  membersPendingLoadFailed: "Impossible de charger les invitations en attente",
  membersPendingLoading: "Chargement des invitations",
  orgBackToCampaign: "Retour à la campagne",
  orgCreateAction: "Créer l’organisation",
  orgCreateBillingAvailable:
    "{count} sur {limit} {orgNoun} utilisées ({remaining} restantes {scope}).",
  orgCreateBillingLimitReached:
    "Vous utilisez {count} sur {limit} {orgNoun} {scope}. {nextStep}",
  orgCreateBusy: "Création…",
  orgCreateErrorFallback:
    "Mailquilt n’a pas pu créer l’organisation. Vérifiez votre connexion puis réessayez.",
  orgCreateGoalClientBrandsDesc: "Organisations distinctes par marque.",
  orgCreateGoalClientBrandsLabel: "Marques clientes",
  orgCreateGoalLegend: "Par quoi commencez-vous ? (facultatif)",
  orgCreateGoalMigrateDesc: "Importer des contacts depuis un autre outil.",
  orgCreateGoalMigrateLabel: "Migrer une liste",
  orgCreateGoalNewsletterDesc: "Publier des numéros réguliers à vos lecteurs.",
  orgCreateGoalNewsletterLabel: "Lancer une newsletter",
  orgCreateGoalOptional: "(facultatif)",
  orgCreateGoalPrompt: "Par quoi commencez-vous ?",
  orgCreateGoalTransactionalDesc:
    "Envoyer reçus, réinitialisations et alertes par API.",
  orgCreateGoalTransactionalLabel: "API transactionnelle",
  orgCreateHeardAboutHint:
    "Facultatif. Nous aide à savoir quoi continuer à construire.",
  orgCreateHeardAboutLabel: "Comment avez-vous connu Mailquilt ?",
  orgCreateHeardAboutPlaceholder: "ChatGPT, Google, GitHub ou un proche",
  orgCreateNameHint: "Généralement le nom de la marque ou de la newsletter.",
  orgCreateNextStepOpenExtra:
    "Ouvrez Facturation pour ajouter des organisations supplémentaires.",
  orgCreateNextStepOpenPaid:
    "Ouvrez Facturation pour choisir un forfait payant et créer plus d’organisations.",
  orgCreateNextStepOpenUpgrade:
    "Ouvrez Facturation pour changer de forfait et obtenir plus d’organisations.",
  orgCreateNextStepOpenUpgradeOrExtra:
    "Ouvrez Facturation pour changer de forfait ou ajouter des organisations.",
  orgCreateNextStepSupportExtra:
    "Contactez le support pour ajouter des organisations supplémentaires.",
  orgCreateNextStepSupportUpgrade:
    "Contactez le support pour changer de forfait ou ajuster votre limite.",
  orgCreateNextStepSwitchExtra:
    "{switchPhrase} pour ajouter des organisations supplémentaires.",
  orgCreateNextStepSwitchPaid: "{switchPhrase} pour choisir un forfait payant.",
  orgCreateNextStepSwitchUpgrade:
    "{switchPhrase} pour changer de forfait et obtenir plus d’organisations.",
  orgCreateNextStepSwitchUpgradeOrExtra:
    "{switchPhrase} pour changer de forfait ou ajouter des organisations.",
  orgCreateNoticeNextStepAgencyOpen:
    "Ajoutez des organisations dans Facturation pour en créer une autre.",
  orgCreateNoticeNextStepBetaOpen:
    "Choisissez un forfait payant dans Facturation pour en créer davantage.",
  orgCreateNoticeNextStepBetaSupport:
    "Contactez le support pour ajuster la limite de votre forfait.",
  orgCreateNoticeNextStepBetaSwitch:
    "{switchPhrase} pour choisir un forfait payant.",
  orgCreateNoticeNextStepUpgradeOpen:
    "Passez à un forfait supérieur dans Facturation pour en créer davantage.",
  orgCreateOpenBillingAction: "Ouvrir la facturation",
  orgCreateReadOnlyOpenError:
    "Votre compte de facturation est en lecture seule, vous ne pouvez donc pas créer d’organisation pour le moment. Allez dans Facturation pour choisir ou réactiver un forfait.",
  orgCreateReadOnlyOpenNotice:
    "Votre compte de facturation est en lecture seule ; vous ne pouvez pas créer d’organisation tant que vous n’avez pas choisi ou réactivé un forfait.",
  orgCreateReadOnlySupport:
    "Votre compte de facturation est en lecture seule, vous ne pouvez donc pas créer d’organisation pour le moment. Contactez le support pour choisir ou réactiver un forfait.",
  orgCreateReadOnlySwitch:
    "Votre compte de facturation est en lecture seule, vous ne pouvez donc pas créer d’organisation pour le moment. {switchPhrase} pour choisir ou réactiver un forfait.",
  orgCreateScopeBetaAvail: "dans votre accès bêta",
  orgCreateScopeBetaLimit: "incluses dans votre accès bêta",
  orgCreateScopePlan: "avec votre forfait {plan}",
  orgCreateScopeTrialAvail: "dans votre essai",
  orgCreateScopeTrialLimit: "incluses dans votre essai",
  orgCreateSwitchBillingGeneric:
    "Changer d’organisation et ouvrir la facturation",
  orgCreateSwitchBillingNamed:
    "Passer à {organization} et ouvrir la facturation",
  orgCreateSwitchPhraseGeneric:
    "Passez à une organisation de votre propre compte de facturation puis ouvrez Facturation",
  orgCreateSwitchPhraseNamed: "Passez à {organization} puis ouvrez Facturation",
  orgDeleteAction: "Supprimer l’organisation",
  orgDeleteTitle: "Supprimer l’organisation",
  orgDeleteWarning:
    "Cette action est irréversible. Tous les propriétaires sont avertis par e-mail lors de la suppression.",
  orgNameAbout:
    "Affiché dans le sélecteur latéral, les pieds d’e-mails et les invitations d’équipe.",
  orgNameFieldLabel: "Nom de l’organisation",
  orgNameReadOnlyNote:
    "Seuls un propriétaire ou un administrateur peuvent renommer cette organisation.",
  orgNameTitle: "Nom de l’organisation",
  orgNewDialogDescription:
    "Créez-en une pour chaque marque ou newsletter. Ses contacts, campagnes et paramètres d’envoi restent séparés.",
  orgNewDialogTitle: "Nouvelle organisation",
  orgNounMany: "organisations",
  orgNounOne: "organisation",
  orgPageDescription:
    "Ces réglages s’appliquent à tous les membres de {organization}",
  orgPageTitle: "Paramètres",
  orgPostalAbout:
    "Les lois anti-spam exigent une adresse postale dans chaque e-mail marketing ; elle apparaît au bas de chaque campagne.",
  orgPostalDialogDescription:
    "Les lois anti-spam exigent une adresse postale dans chaque e-mail marketing. Les sauts de ligne deviennent des virgules dans le pied de page.",
  orgPostalDialogFieldHelp: "Une adresse postale ou boîte postale.",
  orgPostalDialogSaveAction: "Enregistrer l’adresse postale",
  orgPostalDialogTitle: "Ajouter une adresse postale",
  orgPostalEmpty: "Aucune adresse postale définie.",
  orgPostalFieldDescription:
    "Une adresse postale ou boîte postale. Les sauts de ligne deviennent des virgules dans l’e-mail.",
  orgPostalFieldLabel: "Adresse postale",
  orgPostalPreviewCaption: "Aperçu du bas de chaque campagne",
  orgPostalPreviewPlaceholder: "Votre adresse postale apparaîtra ici",
  orgPostalReadOnlyNote:
    "Seuls un propriétaire ou un administrateur peuvent modifier l’adresse postale.",
  orgPostalSaveErrorFallback:
    "Mailquilt n’a pas pu enregistrer l’adresse postale. Vérifiez votre connexion puis réessayez.",
  orgPostalSavedToast: "Adresse postale enregistrée",
  orgPostalTitle: "Adresse postale",
  orgRecipientAbout:
    "Définit la langue et le sens d’écriture des pieds d’e-mails, confirmations et pages publiques. Ajoutez des mentions légales régionales si nécessaire.",
  orgRecipientGrievanceLabel:
    "Contact ou URL du délégué aux réclamations (facultatif)",
  orgRecipientGrievanceReadOnly: "Contact ou URL du délégué aux réclamations",
  orgRecipientInsertImpressum: "Insérer le modèle Impressum § 5 DDG",
  orgRecipientLegalFooterLabel: "Mentions légales / Impressum",
  orgRecipientLocaleHelper:
    "S’applique aux e-mails destinataires et pages publiques. Ne change pas la langue du tableau de bord.",
  orgRecipientLocaleLabel: "Langue des destinataires",
  orgRecipientLocaleRtlHelper:
    "La mise en page de droite à gauche est activée pour les pieds d’e-mails, confirmations et pages publiques.",
  orgRecipientNoLegalFooter: "Aucune mention légale définie.",
  orgRecipientNotSet: "Non défini",
  orgRecipientPrivacyUrlLabel:
    "URL de la politique de confidentialité (facultatif)",
  orgRecipientPrivacyUrlReadOnly: "URL de la politique de confidentialité",
  orgRecipientReadOnlyNote:
    "Seuls un propriétaire ou un administrateur peuvent modifier la langue des destinataires et les mentions légales.",
  orgRecipientTitle: "Langue des destinataires et mentions légales",
  orgSaving: "Enregistrement…",
  orgTabAddressChecks: "Vérif. d’adresses",
  orgTabAiAgents: "IA et agents",
  orgTabApiKeys: "Clés API",
  orgTabBrandKit: "Kit de marque",
  orgTabGeneral: "Général",
  orgTabIncomingWebhooks: "Webhooks entrants",
  orgTabMembers: "Membres",
  orgTabOutboundWebhooks: "Webhooks sortants",
  orgTabSecurity: "Sécurité",
  orgTrackingAbout:
    "Les liens suivis et pixels d’ouverture utilisent ce domaine au lieu de l’adresse de l’application. Requis sur les instances hébergées.",
  orgTrackingActionManage: "Gérer",
  orgTrackingActionSetUp: "Configurer le domaine de suivi",
  orgTrackingActionVerifyDns: "Vérifier le DNS",
  orgTrackingActionViewDetails: "Voir les détails",
  orgTrackingAwaitingCname: "En attente du CNAME",
  orgTrackingDnsMismatch: "DNS non conforme",
  orgTrackingNotConfigured: "Non configuré",
  orgTrackingTitle: "Domaine de suivi",
  orgTrackingVerified: "Vérifié",
  orgTransactionalAbout:
    "Choisissez combien de temps Mailquilt conserve le HTML, le texte brut et les pièces jointes après livraison pour permettre la réexpédition. Les métadonnées de livraison et rebonds sont toujours conservés.",
  orgTransactionalDayMany: "{count} jours",
  orgTransactionalDayOne: "{count} jour",
  orgTransactionalDaysUnit: "jours",
  orgTransactionalImmediateRedact: "Suppression immédiate à la livraison",
  orgTransactionalReadOnlyNote:
    "Seuls un propriétaire ou un administrateur peuvent modifier la conservation du contenu transactionnel.",
  orgTransactionalRetentionLabel: "Conservation du contenu (0–365 jours)",
  orgTransactionalRetentionShort: "Conservation du contenu",
  orgTransactionalTitle: "Messages transactionnels",
  orgTwoFactorGateAccessibleNo2fa: "Toujours accessibles sans 2FA",
  orgTwoFactorGateAlsoRequire2fa: "Exigent également la 2FA",
  orgTwoFactorGateDescription:
    "Cette organisation exige l’authentification à deux facteurs via une application d’authentification pour les sessions navigateur et les autorisations MCP OAuth.",
  orgTwoFactorGateLeaveAction: "Quitter l’organisation",
  orgTwoFactorGateLeaveDesc:
    "Vous perdrez immédiatement l’accès à {organization}. Un propriétaire devra vous réinviter si vous souhaitez revenir.",
  orgTwoFactorGateLeaveErrorFallback:
    "Mailquilt n’a pas pu vous retirer de cette organisation. Vérifiez votre connexion puis réessayez.",
  orgTwoFactorGateLeaveErrorLastOwner:
    "Vous ne pouvez pas quitter car vous êtes le dernier propriétaire ou le titulaire du compte de facturation. Configurez d’abord la 2FA pour gérer la propriété ou transférer la facturation.",
  orgTwoFactorGateLeaveTitle: "Quitter {organization} ?",
  orgTwoFactorGateLeaving: "Départ…",
  orgTwoFactorGateLeftToast: "Vous avez quitté {organization}",
  orgTwoFactorGateNoOtherOrgs: "Aucune autre organisation sur ce compte",
  orgTwoFactorGateOtherOrgs: "Autres organisations",
  orgTwoFactorGateSignOut: "Se déconnecter",
  orgTwoFactorGateSignOutError:
    "Impossible de vous déconnecter. Vérifiez votre connexion puis réessayez.",
  orgTwoFactorGateSignedInAs: "Connecté en tant que",
  orgTwoFactorGateStayAction: "Rester dans l’organisation",
  orgTwoFactorGateSwitchOrg: "Changer d’organisation",
  orgTwoFactorGateYourStatus: "Votre statut 2FA",
  orgsUnavailableDescription:
    "Rien n’a changé sur votre compte. Vérifiez votre connexion puis réessayez.",
  orgsUnavailableTitle: "Impossible de charger vos organisations",
  outboundTabDeliveries: "Livraisons sortantes",
  outboundTabDeliveriesShort: "Livraisons",
  outboundTabEndpoints: "Endpoints",
  outboundTabFailed: "Tâches en échec",
  outboundTabFailedCount: "Tâches en échec ({count})",
  outboundTabFailedShort: "Échecs",
  outboundTabFailedShortCount: "Échecs ({count})",
  outboundTabProviders: "Webhooks fournisseurs",
  outboundTabProvidersShort: "Fournisseurs",
  outboundWebhooksAddAction: "Ajouter un point de terminaison",
  outboundWebhooksEmptyDescription:
    "Envoyez des événements HTTPS signés HMAC-SHA256 à votre serveur, Zapier, Make, n8n ou Activepieces lors des changements.",
  outboundWebhooksEmptyTitle: "Aucun webhook sortant",
  outboundWebhooksLoadFailed: "Impossible de charger les webhooks sortants",
  outboundWebhooksLoading: "Chargement des webhooks sortants",
  pendingInvitesAcceptAction: "Accepter l’invitation",
  pendingInvitesAcceptAria: "Accepter l’invitation à {organization}",
  pendingInvitesCreateHeading: "Ou créez votre propre organisation",
  pendingInvitesCreateSubtitle:
    "Elle regroupe les contacts, campagnes et réglages d’envoi d’une marque.",
  pendingInvitesErrorAlreadyMember:
    "Vous êtes déjà membre de cette organisation.",
  pendingInvitesErrorExpired: "Cette invitation a expiré ou a été révoquée.",
  pendingInvitesErrorFallback:
    "Mailquilt n’a pas pu accepter cette invitation. Vérifiez votre connexion puis réessayez.",
  pendingInvitesHeadingManyPrefix: "Vous avez {count} invitations ",
  pendingInvitesHeadingOnePrefix: "Vous avez une invitation ",
  pendingInvitesHeadingTone: "en attente",
  pendingInvitesJoinErrorTitle: "Impossible de rejoindre {organization}",
  pendingInvitesJoinedToast: "Vous avez rejoint {organization}",
  pendingInvitesJoining: "Connexion…",
  pendingInvitesRoleExpires: "{role}, expire le {date}",
  pendingInvitesSubtitle:
    "Acceptez pour rejoindre immédiatement, ou créez votre propre organisation ci-dessous.",
  pendingInvitesWelcome: "Bienvenue, {firstName}.",
  prefCenterAbout:
    "Contrôle les boutons de pause, les options de fréquence d’e-mails et le branding affichés sur les pages publiques.",
  prefCenterBrandLogoLabel: "Logo du kit de marque",
  prefCenterBrandLogoSwitch:
    "Afficher le logo du kit de marque sur les pages de préférences, désabonnement et confirmation",
  prefCenterFrequencyLabel: "Sélecteur de fréquence",
  prefCenterFrequencySwitch:
    "Afficher le sélecteur de fréquence (Toutes les actualités, Résumé hebdomadaire, Temps forts mensuels)",
  prefCenterHidden: "Masqué",
  prefCenterSavedToast: "Paramètres du centre de préférences enregistrés",
  prefCenterShown: "Affiché",
  prefCenterSnoozeDays: "{days} jours",
  prefCenterSnoozePresets: "Durées de pause",
  prefCenterSnoozePresetsHelp:
    "Choisissez les durées de pause temporaire affichées dans le centre de préférences.",
  prefCenterSnoozeRequiredError: "Choisissez au moins une durée de pause.",
  prefCenterTitle: "Centre de préférences",
  providersBadgeCampaignsDefault: "Défaut campagnes",
  providersBadgeDefault: "Par défaut",
  providersBadgeTransactionalDefault: "Défaut transactionnel",
  providersBadgeTransactionalOnly: "Transactionnel uniquement",
  providersColActions: "Actions",
  providersColName: "Nom",
  providersColSecurity: "Sécurité",
  providersColSendsAs: "Expéditeur",
  providersColServer: "Serveur",
  providersConnectAction: "Connecter un fournisseur",
  providersConnectBusy: "Connexion…",
  providersConnectPageDescription:
    "Vérifiez les identifiants, importez automatiquement les réglages de domaine et envoyez un e-mail de test.",
  providersConnectPageTitle: "Connecter un fournisseur",
  providersConnectedCount: "{count} connecté(s)",
  providersDeleteAction: "Supprimer la connexion",
  providersDeleteDescLettermint:
    "{organization} ne pourra plus envoyer par son intermédiaire et son jeton API Lettermint ainsi que son secret de signature webhook seront effacés. Cette action est irréversible.",
  providersDeleteDescMailgun:
    "{organization} ne pourra plus envoyer par son intermédiaire et sa clé API ainsi que sa clé de signature webhook seront effacées. Cette action est irréversible.",
  providersDeleteDescNoSecret:
    "{organization} ne pourra plus envoyer par son intermédiaire. Cette action est irréversible.",
  providersDeleteDescPostmark:
    "{organization} ne pourra plus envoyer par son intermédiaire et son jeton API serveur ainsi que son secret webhook seront effacés. Cette action est irréversible.",
  providersDeleteDescSendgrid:
    "{organization} ne pourra plus envoyer par son intermédiaire et sa clé API ainsi que sa clé de vérification Event Webhook seront effacées. Cette action est irréversible.",
  providersDeleteDescSesKey:
    "{organization} ne pourra plus envoyer par son intermédiaire et sa clé d’accès enregistrée sera effacée. Cette action est irréversible.",
  providersDeleteDescSmtpAuth:
    "{organization} ne pourra plus envoyer par son intermédiaire et son identifiant et mot de passe enregistrés seront effacés. Cette action est irréversible.",
  providersDeleteErrorFallback:
    "Mailquilt n’a pas pu confirmer la suppression de {name}. Réessayez.",
  providersDeleteErrorNotFound:
    "Cette connexion n’existe plus. Quelqu’un l’a peut-être supprimée.",
  providersDeleteErrorRole:
    "Seuls un propriétaire ou un administrateur peuvent supprimer une connexion fournisseur.",
  providersDeleteTitle: "Supprimer {name} ?",
  providersDeletedToast: "{name} supprimé",
  providersEditConnectionTitle: "Modifier {name}",
  providersEditPageTitle: "Modifier la connexion",
  providersEmptyDescriptionAdmin:
    "Connectez Amazon SES, Lettermint, Mailgun, Postmark, SendGrid ou votre serveur SMTP.",
  providersEmptyDescriptionMember:
    "Demandez à un administrateur ou propriétaire de connecter un fournisseur d’envoi.",
  providersEmptyTitle: "Aucun fournisseur connecté",
  providersGoToProviders: "Aller aux fournisseurs",
  providersLoadFailed: "Impossible de charger vos fournisseurs",
  providersLoading: "Chargement des fournisseurs",
  providersMenuBounces: "Rebonds et plaintes",
  providersMenuMakeCampaignDefault: "Définir par défaut pour les campagnes",
  providersMenuMakeTransactionalDefault:
    "Définir par défaut pour le transactionnel",
  providersPageDescription:
    "{organization} envoie via ces fournisseurs, à leur propre tarif. Mailquilt n’envoie jamais vos e-mails lui-même.",
  providersPageTitle: "Fournisseurs",
  providersSendTestAction: "Tester",
  providersTestAcceptedPrefix: "Il devrait arriver sur ",
  providersTestAcceptedSuffix:
    " d’ici une minute, avec l’objet « {subject} ». Sinon, vérifiez le dossier spam.",
  providersTestAcceptedTitle: "{name} a accepté l’e-mail",
  providersTestCopyMessageId: "Copier l’identifiant du message",
  providersTestCredsUnreadableFix:
    "Saisissez à nouveau les identifiants de la connexion puis réessayez. Aucun e-mail n’a été envoyé.",
  providersTestCredsUnreadableTitle:
    "Mailquilt n’a pas pu lire les identifiants enregistrés",
  providersTestDescription:
    "Un e-mail via {name}, depuis {email}, pour vérifier qu’il arrive bien.",
  providersTestDetailServerSaid: "Réponse du serveur",
  providersTestDetailWentWrong: "Détail de l’erreur",
  providersTestMessageIdTrigger: "ID du message",
  providersTestNotFoundFix:
    "Quelqu’un l’a supprimée. Rechargez la page pour voir vos connexions.",
  providersTestNotFoundTitle: "Cette connexion n’existe plus",
  providersTestRateLimitedFixMany: "Réessayez dans {minutes} minutes.",
  providersTestRateLimitedFixOne: "Réessayez dans 1 minute.",
  providersTestRateLimitedTitle:
    "Vous avez envoyé {max} e-mails de test au cours des {minutes} dernières minutes",
  providersTestReadOnlyFix:
    "Allez dans Facturation pour choisir ou réactiver un forfait, puis réessayez.",
  providersTestReadOnlyTitle: "Cette organisation est en lecture seule",
  providersTestRoleFix:
    "Demandez à un administrateur ou propriétaire d’envoyer des e-mails de test via ce fournisseur.",
  providersTestRoleTitle:
    "Seuls un propriétaire ou un administrateur peuvent envoyer des e-mails de test",
  providersTestSendAction: "Envoyer",
  providersTestSendAgainAction: "Renvoyer",
  providersTestSendToLabel: "Envoyer à",
  providersTestServerUnreachableFix: "Vérifiez votre connexion puis réessayez.",
  providersTestServerUnreachableTitle:
    "Mailquilt n’a pas pu joindre le serveur",
  providersTestSignedOutFix: "Reconnectez-vous puis réessayez.",
  providersTestSignedOutTitle: "Vous avez été déconnecté",
  providersTestSuspendedFix:
    "Contactez l’administrateur de votre instance pour lever la suspension avant d’envoyer des e-mails de test.",
  providersTestSuspendedTitle: "L’envoi pour cette organisation est suspendu",
  providersTestTitle: "Envoyer un e-mail de test",
  publicPagesDomainAddCloudflare: "Ajouter le CNAME à Cloudflare",
  publicPagesDomainAddCnameHelp:
    "Ajoutez cet enregistrement CNAME chez {provider}. Tant qu’il n’est pas vérifié, les liens destinataires utilisent l’URL par défaut de Mailquilt.",
  publicPagesDomainChangeAction: "Modifier",
  publicPagesDomainChangeDomainAction: "Changer de domaine",
  publicPagesDomainCheckedInline: " Vérifié {when}.",
  publicPagesDomainCheckedRecheckNote:
    "Vérifié {when}. Revérifie chaque minute tant que cette page reste ouverte.",
  publicPagesDomainCheckedSuffix: ". Vérifié {when}.",
  publicPagesDomainCheckingDns: "Vérification des enregistrements DNS…",
  publicPagesDomainCloudflareHintPrefix:
    "Vous utilisez Cloudflare ? Réglez le statut proxy sur ",
  publicPagesDomainCloudflareHintStrong: "DNS uniquement (nuage gris)",
  publicPagesDomainCloudflareHintSuffix:
    " afin que Mailquilt puisse vérifier le CNAME et activer HTTPS.",
  publicPagesDomainCnameNameLabel: "Nom CNAME",
  publicPagesDomainCnamePointsTo: "Le CNAME pointe vers ",
  publicPagesDomainCnameTargetLabel: "Cible CNAME",
  publicPagesDomainDescription:
    "Servez vos formulaires d’inscription, centres de préférences, pages de désabonnement, confirmation et archives web depuis votre propre sous-domaine.",
  publicPagesDomainDnsCheckFailedTitle: "Échec de la vérification DNS",
  publicPagesDomainExpectedCnameTarget: "Cible CNAME attendue : ",
  publicPagesDomainFieldHelpDistinct:
    "Utilisez un sous-domaine dédié distinct de votre domaine de suivi ({trackingDomain}).",
  publicPagesDomainFieldHelpNoTracking:
    "Utilisez un sous-domaine dédié comme pages.votredomaine.fr. Ne réutilisez pas votre domaine racine ni un nom d’hôte hébergeant déjà un site.",
  publicPagesDomainFieldHelpPointPrefix:
    "Pointez le nouveau sous-domaine vers ",
  publicPagesDomainFieldHelpPointSuffix: " après enregistrement.",
  publicPagesDomainFieldLabel: "Domaine des pages publiques",
  publicPagesDomainLoadFailed:
    "Impossible de charger les paramètres du domaine des pages publiques",
  publicPagesDomainLoading: "Chargement du domaine des pages publiques",
  publicPagesDomainMatchesTrackingError:
    "Le domaine des pages publiques doit être différent de votre domaine de suivi. Choisissez un autre sous-domaine.",
  publicPagesDomainMemberEmpty: "Aucun domaine de pages publiques configuré",
  publicPagesDomainMemberPendingHelp:
    "Les pages publiques continuent d’utiliser l’URL par défaut de Mailquilt jusqu’à la vérification DNS.",
  publicPagesDomainMemberReadOnly:
    "Seuls un propriétaire ou un administrateur peuvent modifier le domaine des pages publiques.",
  publicPagesDomainNotVerifiedDesc:
    "Enregistrement CNAME pas encore détecté. La propagation DNS peut prendre quelques minutes.",
  publicPagesDomainNotVerifiedToast: "DNS pas encore vérifié",
  publicPagesDomainPageTitle: "Domaine des pages publiques",
  publicPagesDomainPreviewHeading: "URL publiques hébergées sur ce domaine",
  publicPagesDomainRemoveAction: "Retirer le domaine",
  publicPagesDomainRemoveDesc:
    "Les pages publiques sur {domain} cesseront immédiatement de fonctionner et les nouveaux e-mails utiliseront l’URL par défaut de Mailquilt.",
  publicPagesDomainRemoveDialogTitle: "Retirer le domaine des pages publiques",
  publicPagesDomainRemoveErrorFallback:
    "Mailquilt n’a pas pu retirer le domaine des pages publiques. Vérifiez votre connexion puis réessayez.",
  publicPagesDomainRemoveFallbackDesc:
    "Retirer ce domaine personnalisé pour les pages publiques ?",
  publicPagesDomainRemovedToast: "Domaine des pages publiques retiré",
  publicPagesDomainRemovedToastDesc:
    "Les pages publiques utilisent désormais l’URL par défaut de Mailquilt.",
  publicPagesDomainRemoving: "Suppression…",
  publicPagesDomainResetWarningPrefix: "Quitter ",
  publicPagesDomainResetWarningSuffix:
    " réinitialise la vérification. Les nouveaux liens utilisent l’URL par défaut de Mailquilt jusqu’à vérification du nouveau sous-domaine.",
  publicPagesDomainResetWarningTitle:
    "Changer ce domaine réinitialise la vérification",
  publicPagesDomainSaveAction: "Enregistrer le domaine",
  publicPagesDomainSaveErrorFallback:
    "Mailquilt n’a pas pu enregistrer le domaine des pages publiques. Vérifiez votre connexion puis réessayez.",
  publicPagesDomainSavedToast: "Domaine des pages publiques enregistré",
  publicPagesDomainSavedToastDesc:
    "{domain} enregistré. Ajoutez l’enregistrement CNAME ci-dessous puis vérifiez le DNS.",
  publicPagesDomainShowFullHostname: "Afficher le nom d’hôte complet",
  publicPagesDomainShowHostOnly: "Afficher le préfixe seul",
  publicPagesDomainStatusNotConfigured: "Non configuré",
  publicPagesDomainStatusPending: "En attente de vérification",
  publicPagesDomainStatusVerified: "Vérifié",
  publicPagesDomainStep1Title: "Choisir un sous-domaine",
  publicPagesDomainStep2Title: "Ajouter le CNAME et vérifier le DNS",
  publicPagesDomainStep2WaitHelp:
    "Enregistrez votre sous-domaine à l’étape 1 pour obtenir l’enregistrement CNAME à ajouter chez votre hébergeur DNS.",
  publicPagesDomainStepSrDone: "Étape {number}, terminée : ",
  publicPagesDomainStepSrLater: "Étape {number} : ",
  publicPagesDomainStepSrNext: "Étape {number}, suivante : ",
  publicPagesDomainStepSrWaiting: "Étape {number}, en attente : ",
  publicPagesDomainTargetUnavailable:
    "Indisponible pour le moment. Lancez Vérifier le DNS ou contactez votre administrateur d’instance.",
  publicPagesDomainUnavailableError:
    "Ce domaine n’est pas disponible. Il est peut-être réservé ou déjà utilisé par une autre organisation.",
  publicPagesDomainVerifiedToast: "Domaine des pages publiques vérifié",
  publicPagesDomainVerifyAction: "Vérifier le DNS",
  publicPagesDomainVerifyErrorFallback:
    "Mailquilt n’a pas pu vérifier le DNS pour le moment. Vérifiez votre connexion puis réessayez.",
  publicPagesDomainVerifyRequiredError:
    "Enregistrez d’abord un domaine de pages publiques puis vérifiez le DNS.",
  publicPagesDomainVerifyRoleError:
    "Seuls un propriétaire ou un administrateur peuvent vérifier le domaine des pages publiques.",
  publicPagesDomainVerifying: "Vérification DNS…",
  publicPagesDomainWaitingCname:
    "En attente de l’enregistrement CNAME. Pas encore trouvé.",
  publicPagesDomainWrongTargetFoundPrefix: "CNAME trouvé pointant vers ",
  publicPagesDomainWrongTargetTitle: "Le CNAME pointe vers une mauvaise cible",
  publicPagesDomainWrongTargetUpdatePrefix: ". Mettez-le à jour vers ",
  publicPagesDomainYourDnsProvider: "votre fournisseur DNS",
  roleAdmin: "Administrateur",
  roleMember: "Membre",
  roleOwner: "Propriétaire",
  securityEnforced: "Obligatoire",
  securityLogClearFilter: "Effacer le filtre",
  securityLogEmptyTitle: "Aucun événement de sécurité",
  securityLogFilterLabel: "Filtrer par type d’événement",
  securityLogLoadFailed: "Impossible de charger le journal de sécurité",
  securityLogLoading: "Chargement du journal de sécurité",
  securityLogNoMatchesTitle: "Aucun événement correspondant",
  securityLogRestrictedDescription:
    "Seuls les propriétaires de l’organisation peuvent consulter le journal de sécurité sur {days} jours.",
  securityLogRestrictedTitle: "Journal de sécurité restreint",
  securityLogTitle: "Journal de sécurité",
  securityNotEnrolled: "Non configurée",
  securityOptional: "Facultatif",
  securityOrgPolicyLabel: "Politique de l’organisation",
  securityRequire2faLabel:
    "Exiger l’authentification à deux facteurs pour tous les membres",
  securitySetUp2fa: "Configurer la 2FA",
  securityTrackingPrivacyAbout:
    "Politique par défaut de mesure des ouvertures et clics lorsqu’un contact n’a pas de préférence explicite, plus webhooks de retrait Consent Manager.",
  securityTrackingPrivacyAboutShort:
    "Politique par défaut de suivi des ouvertures et clics et webhooks de retrait Consent Manager pour cette organisation.",
  securityTrackingPrivacyLegend:
    "Profil par défaut de confidentialité du suivi",
  securityTrackingPrivacyStandard: "Standard",
  securityTrackingPrivacyStrict: "Strict (désactivé par défaut)",
  securityTrackingPrivacyTitle:
    "Confidentialité du suivi et retrait du consentement",
  securityTwoFactorAbout:
    "Exige l’authentification à deux facteurs par application pour les sessions navigateur et autorisations MCP OAuth.",
  securityTwoFactorTitle: "Authentification à deux facteurs",
  securityYourTwoFactorLabel: "Votre 2FA de compte",
  trackingDomainAddCloudflare: "Ajouter le CNAME à Cloudflare",
  trackingDomainChangeAction: "Changer de domaine",
  trackingDomainClearAction: "Effacer le domaine",
  trackingDomainDnsName: "Nom",
  trackingDomainDnsOnly: "DNS uniquement",
  trackingDomainDnsProxy: "Statut proxy",
  trackingDomainDnsTarget: "Cible",
  trackingDomainDnsType: "Type",
  trackingDomainFieldLabel: "Domaine de suivi",
  trackingDomainKeepCurrentAction: "Conserver le domaine actuel",
  trackingDomainLoadFailed:
    "Impossible de charger les paramètres du domaine de suivi",
  trackingDomainLoading: "Chargement du domaine de suivi",
  trackingDomainNotConfiguredMember: "Aucun domaine de suivi configuré",
  trackingDomainPageTitle: "Domaine de suivi",
  trackingDomainSaveAction: "Enregistrer le domaine",
  trackingDomainSaveResetAction: "Enregistrer et revérifier",
  trackingDomainStep1SavedTitle: "Nom d’hôte de suivi enregistré",
  trackingDomainStep1Title: "Choisir un domaine de suivi",
  trackingDomainStep2Title: "Pointer votre enregistrement CNAME",
  transferAction: "Transférer la propriété",
  transferAwaitingAcceptance: "En attente d’acceptation",
  transferCancelAction: "Annuler le transfert",
  transferPendingTitle: "Transfert de propriété en attente",
  transferReceivingOwnerLabel: "Nouveau propriétaire",
  transferStatusLabel: "Statut",
  transferTitle: "Transférer la propriété",
  twoFactorRequiredTitle: "Authentification à deux facteurs requise",
  twoFactorSetUpAction: "Configurer l’authentification à deux facteurs",
} as const satisfies SettingsMessages;
