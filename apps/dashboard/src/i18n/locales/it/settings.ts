import type { SettingsMessages } from "../en/settings.ts";

export const itSettings = {
  addressChecksAbout:
    "Il controllo della sintassi è sempre attivo. Non interroga mai i server SMTP dei destinatari sulla porta 25.",
  addressChecksLoadFailed:
    "Impossibile caricare le impostazioni di verifica indirizzi",
  addressChecksLoading: "Caricamento verifiche indirizzi",
  addressChecksTitle: "Verifiche indirizzi integrate",
  aiWritingAbout:
    "Aiuto facoltativo alla scrittura negli editor visivi usando la chiave API della tua organizzazione.",
  aiWritingTitle: "Assistente di scrittura IA",
  apiKeysAbout:
    "Token Bearer con permessi mirati (600 req/min) per sincronizzare contatti, liste e campagne. Non scadono finché non vengono revocate.",
  apiKeysCopyKeyAction: "Copia chiave",
  apiKeysCreateAction: "Crea chiave API",
  apiKeysDismissAction: "Chiudi",
  apiKeysEmptyActiveTitle: "Nessuna chiave API attiva",
  apiKeysEmptyDescription:
    "Crea un token Bearer per integrare Mailquilt con il tuo backend.",
  apiKeysEmptyTitle: "Nessuna chiave API",
  apiKeysLoadFailed: "Impossibile caricare le chiavi API",
  apiKeysLoading: "Caricamento chiavi API",
  apiKeysRestrictedDescription:
    "Solo proprietari e admin dell’organizzazione possono vedere o gestire le chiavi API.",
  apiKeysRestrictedTitle: "Chiavi API riservate",
  apiKeysRevokedSummary: "Chiavi revocate ({count})",
  archiveAbout:
    "Pubblica le campagne inviate selezionate in un archivio web con feed RSS. Disattivato per impostazione predefinita; l’HTML archiviato è isolato con Content-Security-Policy: sandbox.",
  archiveAboutShort:
    "Pubblica le campagne inviate selezionate in un archivio web con feed RSS. Disattivato per impostazione predefinita.",
  archiveDescriptionLabel: "Descrizione archivio (facoltativa)",
  archiveEnableHelp:
    "Appaiono pubblicamente solo le campagne inviate che pubblichi esplicitamente.",
  archiveEnableLabel: "Attiva archivio web pubblico e feed RSS",
  archiveEnabledAt: "Attivo su /archive/{slug}",
  archiveReadOnlyNote:
    "Solo un proprietario o admin dell’organizzazione può modificare l’archivio pubblico.",
  archiveRssUrlLabel: "URL feed RSS 2.0",
  archiveSlugLabel: "Slug archivio",
  archiveTitle: "Archivio web pubblico",
  archiveTitleLabel: "Titolo archivio (facoltativo)",
  archiveTurnedOff: "L’archivio web pubblico è disattivato.",
  archiveUrlLabel: "URL archivio pubblico",
  billingAddOnsTitle: "Componenti aggiuntivi",
  billingAllowanceReachedDesc:
    "Hai già inviato {sent} e-mail in questo periodo di fatturazione, raggiungendo la soglia mensile di {allowance}. L’avvio e la pianificazione di nuove campagne saranno in pausa mentre e-mail transazionali e automazioni attive continuano nel margine del 10% fino a {buffer} e-mail fino al prossimo periodo.",
  billingBannerAddBurst: "Aggiungi +1M burst",
  billingBannerAddExtraOrgs: "Aggiungi organizzazioni extra",
  billingBannerAddVolume: "Aggiungi blocco 10M",
  billingBannerChoosePaidPlan: "Scegli un piano a pagamento",
  billingBannerDeletionPrefix: " e i dati verranno eliminati il ",
  billingBannerDismissUsage: "Chiudi avviso utilizzo",
  billingBannerExtend7Days: "Estendi di 7 giorni",
  billingBannerExtendErrorFallback:
    "Mailquilt non è riuscito a estendere la prova. Controlla la connessione e riprova.",
  billingBannerExtendErrorTitle: "Impossibile estendere la prova",
  billingBannerExtendedToastDesc: "La prova ora termina il {date}.",
  billingBannerExtendedToastTitle: "Prova estesa di 7 giorni",
  billingBannerExtending: "Estensione…",
  billingBannerFeedbackLink: "dicci perché non sei passato a un piano",
  billingBannerOrgReadOnlyDesc:
    "Questa organizzazione supera il limite del piano dell’account di fatturazione. Invii e modifiche restano in pausa finché il proprietario non aggiorna il piano o rimuove le organizzazioni in eccesso.",
  billingBannerOrgReadOnlyTitle: "Questa organizzazione è in sola lettura",
  billingBannerOverOrgLimitDesc:
    "Invii e modifiche restano in pausa per le organizzazioni oltre il limite di {limit} organizzazioni finché non aggiungi organizzazioni extra in Fatturazione o rimuovi quelle in eccesso.",
  billingBannerOverOrgLimitTitleMany:
    "{count} organizzazioni superano il limite del piano e sono in sola lettura",
  billingBannerOverOrgLimitTitleOne:
    "1 organizzazione supera il limite del piano ed è in sola lettura",
  billingBannerReviewBilling: "Verifica fatturazione",
  billingBannerTrialEndedEligibleMiddle:
    ". Non hai ancora inviato e-mail, quindi puoi estendere una volta di 7 giorni, ",
  billingBannerTrialEndedExportLink: "esportare i contatti",
  billingBannerTrialEndedMemberAsk:
    "Chiedi al proprietario dell’account di fatturazione di scegliere un piano.",
  billingBannerTrialEndedMemberTitle:
    "La prova gratuita di 14 giorni della tua organizzazione è terminata",
  billingBannerTrialEndedOr: " oppure ",
  billingBannerTrialEndedOwnerResumePrefix:
    "Scegli un piano per conservare i dati e riprendere gli invii, oppure ",
  billingBannerTrialEndedOwnerTitle:
    "La tua prova gratuita di 14 giorni è terminata",
  billingBannerTrialEndedSendingPaused: "Gli invii sono in pausa",
  billingBannerTrialEndedSharedTitle:
    "La prova gratuita di 14 giorni di questo account di fatturazione è terminata ({count} organizzazioni)",
  billingBannerTrialEndingEligibleDesc:
    "Non hai ancora inviato e-mail: puoi estendere una volta di 7 giorni o scegliere un piano per continuare a inviare.",
  billingBannerTrialEndingMemberDesc:
    "Chiedi al proprietario dell’account di fatturazione di scegliere un piano per continuare a inviare.",
  billingBannerTrialEndingOwnerDesc:
    "Scegli un piano per continuare a inviare dopo la prova.",
  billingBannerTrialEndsManyDays: "La prova termina tra {days} giorni",
  billingBannerTrialEndsOneDay: "La prova termina tra 1 giorno",
  billingBannerTrialEndsToday: "La prova termina oggi",
  billingBannerUpdatePayment: "Aggiorna pagamento",
  billingBannerUpgradePro: "Passa a Pro",
  billingBetaPlanName: "Beta (omaggio)",
  billingBurstDesc:
    "Ogni pacchetto burst aggiunge 1.000.000 e-mail/mese a 25 $/mese (250 $/anno), ripartito proporzionalmente tramite Creem.",
  billingBurstErrorFallback:
    "Mailquilt non è riuscito ad aggiornare i pacchetti burst. Controlla la connessione e riprova.",
  billingBurstLabel: "Pacchetti burst extra +1M",
  billingBurstSaveAction: "Salva pacchetti burst",
  billingBurstStepperDescUnverified:
    "Aggiunge 1.000.000 e-mail/mese per pacchetto (fino a 10.000.000/mese self-service senza verifica).",
  billingBurstStepperDescVerified:
    "Numero di pacchetti burst aggiuntivi da 1M/mese oltre la tua soglia di {base}.",
  billingBurstTitle: "Volume di invio extra (pacchetti +1M)",
  billingBurstUpdatedToastTitle: "Capacità burst aggiornata",
  billingCancelSubscriptionAction: "Annulla abbonamento",
  billingChangePlanAction: "Cambia piano",
  billingChoosePlanTitle: "Scegli un piano",
  billingColOrganization: "Organizzazione",
  billingColPerOrgShare: "Quota org.",
  billingColPoolShare: "Quota pool",
  billingColSentThisPeriod: "Inviate nel periodo",
  billingContinueCheckoutAction: "Vai al pagamento",
  billingDialogAddOnNote:
    "Organizzazioni extra, pacchetti burst +1M o blocchi volume +10M possono essere aggiunti dopo il pagamento in Componenti aggiuntivi.",
  billingDialogChangeDesc:
    "Le modifiche si applicano subito e vengono calcolate proporzionalmente tramite Creem.",
  billingDialogCheckoutDesc:
    "Scegli un piano ospitato e la frequenza di fatturazione. Completerai il pagamento su Creem.",
  billingDialogCheckoutErrorFallback:
    "Mailquilt non è riuscito ad avviare il pagamento. Controlla la connessione e riprova.",
  billingDialogCheckoutTotalLabel: "Totale pagamento",
  billingDialogDoneAction: "Fatto",
  billingDialogInvalidCheckoutLink:
    "Mailquilt ha ricevuto un link di pagamento non valido dal provider di fatturazione.",
  billingDialogNewTotalLabel: "Nuovo totale",
  billingDialogOrgLimitError:
    "Questo account di fatturazione ha {count} organizzazioni, oltre il limite di {limit} organizzazioni per {plan}.",
  billingDialogUpdatePlanAction: "Aggiorna piano",
  billingDialogUpdatePlanErrorFallback:
    "Mailquilt non è riuscito ad aggiornare il piano. Controlla la connessione e riprova.",
  billingDialogUpdatedPlanToast: "Piano aggiornato",
  billingEmailsPerMonth: "{count} e-mail/mese",
  billingEmptyDescription:
    "Questa organizzazione non è collegata a un account di fatturazione ospitato.",
  billingEmptyTitle: "Nessun account di fatturazione",
  billingExportContactsAction: "Esporta contatti",
  billingExportDataTitle: "Esporta i tuoi dati",
  billingExtraOrgsDescMany:
    "{plan} include {base} organizzazioni isolate. Aggiungi o rimuovi organizzazioni extra a 15 $/mese (150 $/anno) ciascuna, con prorata tramite Creem.",
  billingExtraOrgsDescOne:
    "{plan} include {base} organizzazione isolata. Aggiungi o rimuovi organizzazioni extra a 15 $/mese (150 $/anno) ciascuna, con prorata tramite Creem.",
  billingExtraOrgsErrorFallback:
    "Mailquilt non è riuscito ad aggiornare le organizzazioni extra. Controlla la connessione e riprova.",
  billingExtraOrgsSaveAction: "Salva organizzazioni",
  billingExtraOrgsStepperDescMinMany:
    "Hai attualmente {count} organizzazioni, quindi servono almeno {min} organizzazioni extra.",
  billingExtraOrgsStepperDescMinOne:
    "Hai attualmente {count} organizzazioni, quindi serve almeno {min} organizzazione extra.",
  billingExtraOrgsStepperDescUsage:
    "Attualmente in uso {count} di {limit} organizzazioni incluse.",
  billingExtraOrgsTitle: "Organizzazioni extra",
  billingExtraOrgsTotalLabel: "Organizzazioni totali",
  billingExtraOrgsTotalValue: "{total} ({base} base + {extra} extra)",
  billingExtraOrgsUpdatedToastDesc: "{total} organizzazioni incluse in totale",
  billingExtraOrgsUpdatedToastTitle: "Organizzazioni extra aggiornate",
  billingExtraOrgsWarnBelowMinMany:
    "Hai attualmente {count} organizzazioni, superando il limite di {limit} organizzazioni. Mantieni almeno {min} organizzazioni extra.",
  billingExtraOrgsWarnBelowMinOne:
    "Hai attualmente {count} organizzazioni, superando il limite di {limit} organizzazioni. Mantieni almeno {min} organizzazione extra.",
  billingHeaderDescOwner:
    "Piano, pool di invio condiviso e stato delle organizzazioni del tuo account di fatturazione {plan}.",
  billingHeaderDescSingle:
    "Piano, soglia mensile di invii e fatture dell’account di fatturazione collegato a questa organizzazione.",
  billingHealthLoadFailed: "Impossibile caricare lo stato delle organizzazioni",
  billingHealthLoading: "Caricamento stato organizzazioni",
  billingHealthRegionLabel: "Stato organizzazioni",
  billingIntervalAnnual: "Annuale (2 mesi gratis)",
  billingIntervalLegend: "Intervallo di fatturazione",
  billingIntervalMonthly: "Mensile",
  billingLoadFailed: "Impossibile caricare i dettagli di fatturazione",
  billingLoading: "Caricamento fatturazione",
  billingMonthlyAllowanceLabel: "Soglia mensile",
  billingMonthlySendsAbout:
    "Invii accettati per campagne, automazioni, e-mail transazionali e conferme. Gli invii di prova non contano.",
  billingMonthlySendsTitle: "Invii mensili",
  billingNeedsOrgDesc:
    "La fatturazione appartiene all’account di fatturazione della tua organizzazione. Crea prima un’organizzazione dalla Home.",
  billingNoCardOnFile: "Nessuna carta registrata",
  billingOpenPortalAction: "Apri portale di fatturazione",
  billingOpeningPortal: "Apertura portale…",
  billingPaymentInvoicesAbout:
    "Metodi di pagamento, dati fiscali e ricevute PDF sono gestiti da Creem, nostro merchant of record.",
  billingPaymentInvoicesTitle: "Pagamenti e fatture",
  billingPlanAboutBeta:
    "Questo account di fatturazione dispone di accesso beta gratuito gestito dal team Mailquilt.",
  billingPlanAboutShared:
    "Il tuo piano ospitato e il ciclo di fatturazione per tutte le organizzazioni in questo account.",
  billingPlanAboutSingle:
    "Il tuo piano ospitato e il ciclo di fatturazione per questa organizzazione.",
  billingPlanAboutTrial:
    "La tua prova ospitata di 14 giorni senza carta. Tutte le funzioni principali sono incluse.",
  billingPlanTitle: "Piano",
  billingQuotaClearedToast:
    "Quote mensili di invio rimosse per {organization}.",
  billingQuotaDescription:
    "I limiti rigidi fermano gli invii di una singola organizzazione senza influire sulle altre.",
  billingQuotaHardDesc:
    "Ferma gli invii di campagne e transazionali di questa organizzazione al raggiungimento. Lascia vuoto per attingere dal pool condiviso.",
  billingQuotaHardLabel: "Limite mensile rigido",
  billingQuotaHardPlaceholder: "es. 50000",
  billingQuotaPoolLabel: "pool {plan}",
  billingQuotaSaveAction: "Salva quota",
  billingQuotaSaveErrorFallback:
    "Impossibile salvare la quota mensile di invio. Riprova.",
  billingQuotaSaving: "Salvataggio quota…",
  billingQuotaSentSummary:
    "{sent} inviate questo mese ({remaining} di {allowance} rimaste nel {pool})",
  billingQuotaSoftDesc:
    "Invia un’e-mail al proprietario dell’account di fatturazione per periodo. Non blocca gli invii.",
  billingQuotaSoftLabel: "Soglia di avviso mensile",
  billingQuotaSoftPlaceholder: "es. 40000",
  billingQuotaTitle: "Quota mensile di invio",
  billingQuotaUpdatedToast:
    "Quota mensile di invio aggiornata per {organization}.",
  billingReactivateAction: "Riattiva piano",
  billingReactivateTitle: "Riattiva",
  billingRegionLabel: "Fatturazione",
  billingRowGracePeriod: "Periodo di grazia",
  billingRowOrganizations: "Organizzazioni",
  billingRowPayment: "Pagamento",
  billingRowPlan: "Piano",
  billingRowSendAllowance: "Soglia invii",
  billingRowTotal: "Totale",
  billingRowTrialEnds: "Fine prova",
  billingSendCapUpdatedDesc:
    "Il limite mensile di invio ora è {count} e-mail/mese",
  billingSoftBufferReachedDesc:
    "Hai già inviato {sent} e-mail in questo periodo di fatturazione, raggiungendo o superando il margine di {buffer} ({allowance} soglia + 10% di margine). Campagne nuove o pianificate, e-mail transazionali, automazioni attive e conferme double opt-in saranno bloccate fino al prossimo periodo.",
  billingStartingCheckout: "Avvio pagamento…",
  billingStatusPastDue: "Scaduto",
  billingStatusReadOnly: "Sola lettura",
  billingStepperDecreaseAria: "Riduci {label}",
  billingStepperIncreaseAria: "Aumenta {label}",
  billingSwitchAnnualAction: "Passa all’annuale (2 mesi gratis)",
  billingTabPlanAndBilling: "Piano e fatturazione",
  billingTrialPlanName: "Prova gratuita di 14 giorni",
  billingTwoFactorDefaultDetail:
    "Questo account di fatturazione include un’organizzazione che richiede l’autenticazione a due fattori. Configura la 2FA sul tuo account per continuare.",
  billingTwoFactorRequiredBy: "Richiesto da {organization}. {detail}",
  billingUpdatedTotalLabel: "Totale aggiornato",
  billingUsageByOrgTitle: "Utilizzo per organizzazione",
  billingViewCampaignReportsAction: "Vedi report campagne",
  billingViewPastInvoicesAction: "Vedi fatture precedenti",
  billingViewSuppressionsAction: "Vedi esclusioni",
  billingVolumeDesc:
    "Ogni blocco extra aggiunge 10.000.000 e-mail/mese a 150 $/mese (1.500 $/anno), ripartito proporzionalmente tramite Creem.",
  billingVolumeErrorFallback:
    "Mailquilt non è riuscito ad aggiornare i blocchi di volume. Controlla la connessione e riprova.",
  billingVolumeLabel: "Blocchi extra +10M",
  billingVolumeSaveAction: "Salva volume",
  billingVolumeStepperDescUnverified:
    "È richiesta la verifica per alti volumi per mantenere o aggiungere blocchi +10M. Imposta 0 per rimuovere i blocchi esistenti.",
  billingVolumeStepperDescVerified:
    "Numero di blocchi aggiuntivi da 10M/mese oltre la tua soglia di {base}.",
  billingVolumeTitle: "Volume di invio extra (blocchi +10M)",
  billingVolumeUpdatedToastTitle: "Capacità volume aggiornata",
  billingWhenTrialEndsTitle: "Al termine della prova",
  brandKitAccentColorLabel: "Colore accento",
  brandKitAddLink: "Aggiungi link",
  brandKitBackgroundColorLabel: "Colore sfondo",
  brandKitFontStackLabel: "Font e-mail",
  brandKitFooterLineLabel: "Riga piè di pagina brand (facoltativa)",
  brandKitGuardrailsAbout:
    "Verifica le e-mail visive rispetto ai tuoi colori e font prima dell’invio, con correzioni annullabili in un clic.",
  brandKitGuardrailsTitle: "Regole del brand",
  brandKitIdentityAbout:
    "Applicata automaticamente come predefinita nelle e-mail Markdown e nei modelli visivi. Colori esadecimali a 6 cifre e link https://.",
  brandKitIdentityTitle: "Identità del brand",
  brandKitLogoUrlLabel: "URL logo (facoltativo)",
  brandKitPreviewTitle: "Anteprima dal vivo",
  brandKitPrimaryColorLabel: "Colore primario",
  brandKitRemoveLink: "Rimuovi link",
  brandKitResetDefaults: "Ripristina predefiniti",
  brandKitSocialLinksLabel: "Link social ({count}/{max})",
  brandKitTextColorLabel: "Colore testo",
  cloneAutomationAction: "Clona automazione",
  cloneAutomationBusy: "Clonazione automazione…",
  cloneAutomationDesc:
    "Crea una copia in bozza di questa automazione in un’altra organizzazione che gestisci.",
  cloneAutomationHelper:
    "Viene clonata come bozza senza esecuzioni attive. Liste, tag e campi corrispondenti vengono rimappati automaticamente; le immagini vengono copiate nella destinazione.",
  cloneChipAdminRequired: "Admin richiesto",
  cloneChipDifferentAccount: "Altro account",
  cloneChipNotEligible: "Non idonea",
  cloneCopiedHeading: "Copiato nella destinazione ({count})",
  cloneDestinationCount: "{count} organizzazioni",
  cloneDestinationFilteredCount: "{filtered} di {total}",
  cloneDestinationLabel: "Organizzazione di destinazione",
  cloneDestinationListAria: "Organizzazioni di destinazione",
  cloneDoneAutomationAttention:
    "“{name}” è stata salvata come bozza senza esecuzioni attive. Rivedi gli elementi sotto prima di attivarla.",
  cloneDoneAutomationClean:
    "“{name}” è stata salvata come bozza senza esecuzioni attive. Nessun riferimento richiede attenzione.",
  cloneDoneSegmentAttention:
    "“{name}” è stato copiato in {organization}. Rivedi le regole sotto prima di usarlo in una campagna.",
  cloneDoneSegmentClean:
    "“{name}” è stato copiato ed è pronto all’uso. Nessun riferimento richiede attenzione.",
  cloneDoneTemplateAttention:
    "“{name}” è stato salvato come bozza di modello. Rivedi gli elementi sotto prima di pubblicarlo.",
  cloneDoneTemplateClean:
    "“{name}” è stato salvato come bozza di modello ed è pronto per la modifica. Nessun riferimento richiede attenzione.",
  cloneEmptyDescription:
    "Serve un ruolo di Admin o Proprietario in almeno un’altra organizzazione per clonare qui. Crea un’altra organizzazione o chiedi a un proprietario di aggiornare il tuo ruolo.",
  cloneEmptyTitle: "Nessuna organizzazione di destinazione idonea",
  cloneErrorFallback:
    "Mailquilt non è riuscito a clonare questo elemento ora. Controlla la connessione e riprova.",
  cloneErrorNotFound:
    "{target} non è più accessibile. Scegli un’altra organizzazione.",
  cloneErrorReadOnly:
    "{target} è in sola lettura per lo stato di fatturazione. Aggiorna la fatturazione prima di clonare qui.",
  cloneErrorRole:
    "Il tuo ruolo in {target} è cambiato. Serve accesso admin o proprietario per clonare qui.",
  cloneErrorStorage:
    "L’archiviazione immagini non è temporaneamente disponibile. Riprova tra poco.",
  cloneErrorSuspended:
    "{target} è sospesa e non può ricevere elementi clonati.",
  cloneErrorTwoFactor:
    "{target} richiede l’autenticazione a due fattori. Configura la 2FA sul tuo account prima di clonare qui.",
  cloneFilterAria: "Filtra organizzazioni",
  cloneFilterPlaceholder: "Filtra organizzazioni…",
  cloneMatchedAutoHeading: "Abbinato automaticamente ({count})",
  cloneNeedsAttentionHeading: "Richiede attenzione ({count})",
  cloneNoFilterMatches: "Nessuna organizzazione corrisponde al filtro.",
  cloneOpenInOrgAction: "Apri in {organization}",
  cloneSegmentAction: "Clona segmento",
  cloneSegmentBusy: "Clonazione segmento…",
  cloneSegmentDesc:
    "Crea una copia di questo segmento in un’altra organizzazione che gestisci.",
  cloneSegmentHelper:
    "Liste, tag e campi personalizzati corrispondenti vengono rimappati automaticamente. Le regole non abbinate vengono ripulite per la revisione.",
  cloneStatusCopied: "Copiato",
  cloneStatusPreserved: "Conservato",
  cloneStatusRemapped: "Rimappato",
  cloneStayHereAction: "Resta qui",
  cloneTemplateAction: "Clona modello",
  cloneTemplateBusy: "Clonazione modello…",
  cloneTemplateDesc:
    "Crea una copia in bozza di questo modello in un’altra organizzazione che gestisci.",
  cloneTemplateHelper:
    "Viene clonato come bozza non pubblicata. Le aree brand bloccate restano invariate e le immagini interne vengono copiate nella destinazione.",
  cloneTitleDone: "Clonato in {organization}",
  cloneTitleFallback: "Clona in un’altra organizzazione",
  cloneTitleItem: "Clona “{name}”",
  cloneUnsavedNotice:
    "Clona l’ultima versione salvata. Salva prima per includere le modifiche non salvate.",
  cloudflareAddCnameVerifyAction: "Aggiungi CNAME e verifica",
  cloudflareBadgeAlreadySet: "Già configurato",
  cloudflareBadgeCreate: "Crea (solo DNS)",
  cloudflareBadgeSkip: "Salta",
  cloudflareCheckDnsNowAction: "Verifica DNS ora",
  cloudflareClearPreviewAction: "Cancella anteprima",
  cloudflareCnameAddedToastDesc:
    "CNAME aggiunto in {zone}. Mailquilt ricontrollerà il DNS automaticamente.",
  cloudflareCnameAddedToastTitle: "CNAME aggiunto a Cloudflare",
  cloudflareCnameDialogDesc:
    "Aggiungi il record CNAME per {domain} con un token monouso. Mailquilt non salva mai questo token, imposta il record su Solo DNS e non sovrascrive mai conflitti esistenti.",
  cloudflareCreateTokenLink: "Crea token monouso in Cloudflare",
  cloudflareDnsAddRecordMany: "Aggiungi {count} record",
  cloudflareDnsAddRecordOne: "Aggiungi 1 record",
  cloudflareDnsDialogDescNonSes:
    "Aggiungi il record DMARC di Mailquilt per {domain} in Cloudflare con un token monouso. Mailquilt non salva mai questo token, imposta ogni record su Solo DNS e non sovrascrive record esistenti; copia separatamente le chiavi DKIM del tuo provider.",
  cloudflareDnsDialogDescSes:
    "Aggiungi i record DNS mancanti per {domain} in Cloudflare con un token monouso. Mailquilt non salva mai questo token, imposta ogni record su Solo DNS e non sovrascrive record DMARC, SPF o MX esistenti.",
  cloudflareDnsDialogTitle: "Aggiungi record a Cloudflare",
  cloudflareDnsDmarcLegend:
    "Politica DMARC (alla creazione di un nuovo record)",
  cloudflareDnsDmarcNoneDesc:
    "v=DMARC1; p=none. Avvio sicuro che non mette in quarantena la posta aziendale esistente.",
  cloudflareDnsDmarcNoneLabel: "Solo monitoraggio (avvio sicuro consigliato)",
  cloudflareDnsDmarcQuarantineDesc:
    "v=DMARC1; p=quarantine. Chiede ai client di inviare nello spam i messaggi non conformi.",
  cloudflareDnsDmarcQuarantineLabel: "Metti in quarantena le e-mail non valide",
  cloudflareDnsDomainNotFound: "Questo dominio non esiste più.",
  cloudflareDnsNoChangesToastDesc:
    "Non erano necessari nuovi record in {zone}.",
  cloudflareDnsNoChangesToastTitle: "Nessuna modifica DNS necessaria",
  cloudflareDnsPlannedChangesZone: "Modifiche previste per la zona {zone}",
  cloudflareDnsPriority: "Priorità {priority}",
  cloudflareDnsRecheckAction: "Ricontrolla DNS",
  cloudflareDnsUpdatedToastDescMany:
    "Aggiunti {count} record DNS in {zone} e ricontrollato {domain}.",
  cloudflareDnsUpdatedToastDescOne:
    "Aggiunto 1 record DNS in {zone} e ricontrollato {domain}.",
  cloudflareDnsUpdatedToastTitle: "DNS Cloudflare aggiornato",
  cloudflareErrorFallback:
    "Mailquilt non è riuscito a raggiungere Cloudflare DNS. Controlla il token e riprova.",
  cloudflareErrorInsufficientRole:
    "Solo un proprietario o admin dell’organizzazione può aggiornare Cloudflare DNS.",
  cloudflareErrorPublicPagesRequired:
    "Salva prima un dominio pagine pubbliche e riprova.",
  cloudflareErrorTrackingRequired:
    "Salva prima un dominio di tracciamento e riprova.",
  cloudflareNoChangesToastDesc: "Non è stato aggiunto alcun record in {zone}.",
  cloudflareNoChangesToastTitle: "Nessuna modifica DNS effettuata",
  cloudflareOpensNewTabSr: " (si apre in una nuova scheda)",
  cloudflarePlannedChangeZone: "Modifica prevista per la zona {zone}",
  cloudflarePreviewChangesAction: "Anteprima modifiche",
  cloudflareRequestFailedTitle: "Richiesta Cloudflare DNS non riuscita",
  cloudflareTargetPrefix: "Destinazione: ",
  cloudflareTokenHelp:
    "Preseleziona Zone Read e DNS Edit. Puoi revocarlo in Cloudflare subito dopo questo passaggio.",
  cloudflareTokenLabel: "Token API Cloudflare monouso",
  cloudflareTokenPlaceholder: "Incolla token",
  cloudflareTokenRequiredError: "Incolla un token API Cloudflare monouso.",
  cloudflareTokenShowLabel: "Mostra token",
  cloudflareTrackingVerifiedToast: "Dominio di tracciamento verificato",
  consentAdminManaged: "Gestito da admin",
  consentCopiedSecretToast: "Segreto di firma copiato",
  consentCopiedUrlToast: "URL endpoint di revoca copiato",
  consentCopySecretAction: "Copia segreto",
  consentCopySecretFailed:
    "Impossibile copiare il segreto di firma. Selezionalo manualmente.",
  consentCopyUrlFailed: "Impossibile copiare l’URL. Selezionalo manualmente.",
  consentCopyUrlLabel: "Copia URL",
  consentEndpointHelp:
    "Accetta richieste firmate HMAC-SHA256 (x-mailquilt-signature e x-mailquilt-timestamp) o una chiave API con permesso contacts:write.",
  consentEndpointLabel: "Endpoint di revoca Consent Manager",
  consentLoadFailedTitle: "Impossibile caricare lo stato del segreto di firma",
  consentLoadingStatusAria: "Caricamento stato webhook Consent Manager",
  consentLoadingStatusText: "Caricamento stato segreto di firma…",
  consentNewSecretNote:
    "Copia subito questo segreto di firma. Mailquilt non lo mostrerà più.",
  consentNewSecretTitle: "Nuovo segreto di firma Consent Manager",
  consentReadOnlyNote:
    "Solo proprietari e admin possono vedere o ruotare il segreto di firma Consent Manager.",
  consentRotateAction: "Ruota segreto",
  consentRotateDialogDesc:
    "La rotazione genera subito un nuovo segreto di firma. Qualsiasi Consent Manager che usa il vecchio segreto riceverà 401 fino all’aggiornamento.",
  consentRotateDialogTitle: "Ruotare il segreto di firma Consent Manager?",
  consentRotateErrorFallback:
    "Mailquilt non è riuscito a ruotare il segreto di firma. Controlla la connessione e riprova.",
  consentRotateErrorRole:
    "Solo un proprietario o admin può ruotare il segreto di firma Consent Manager.",
  consentRotatedToast: "Segreto di firma Consent Manager ruotato",
  consentRotating: "Rotazione…",
  consentSecretSetSr: "Segreto di firma Consent Manager impostato ({prefix})",
  consentSigningSecretHelp:
    "I segreti sono cifrati a riposo e mostrati una sola volta alla rotazione.",
  consentSigningSecretLabel: "Segreto di firma",
  consentWebhookLabel: "Webhook Consent Manager",
  domainsAddAction: "Aggiungi dominio",
  domainsAddPageDescription:
    "Mailquilt mostra i record DNS richiesti e li controlla appena il dominio viene aggiunto.",
  domainsAddPageTitle: "Aggiungi dominio",
  domainsAddSectionDkimTitle: "Selettori DKIM",
  domainsAddSectionDomainTitle: "Dominio",
  domainsAdminRequiredTitle: "Accesso admin richiesto",
  domainsCheckNow: "Verifica ora",
  domainsChecking: "Verifica in corso…",
  domainsColActions: "Azioni",
  domainsColDomain: "Dominio",
  domainsColLastChecked: "Ultima verifica",
  domainsColStatus: "Stato",
  domainsEditAddSelectorAction: "Aggiungi un altro selettore",
  domainsEditDescription:
    "Aggiorna i selettori DKIM o il return path per {domain}. Il salvataggio azzera il controllo precedente e ricontrolla il DNS.",
  domainsEditDuplicateSelectorError: "Inserisci ogni selettore una sola volta.",
  domainsEditErrorFallback:
    "Mailquilt non è riuscito ad aggiornare {domain}. Controlla la connessione e riprova.",
  domainsEditErrorRole:
    "Solo un proprietario o admin dell’organizzazione può modificare un dominio.",
  domainsEditMaxSelectorsNote: "Un dominio può avere fino a {max} selettori.",
  domainsEditRemoveSelectorAria: "Rimuovi selettore {index}",
  domainsEditReturnPathHelp: "Lascia vuoto per rimuovere il return path.",
  domainsEditReturnPathLabel: "Dominio return path (facoltativo)",
  domainsEditSelectorHelp: "Solo la parte prima di ._domainkey. {examples}",
  domainsEditSelectorLabel: "Selettore {index}",
  domainsEditTitle: "Modifica {domain}",
  domainsEditTooLongError:
    "Questo dominio e i suoi selettori sono troppo lunghi per una ricerca DNS.",
  domainsEditUpdatedRecheckedDesc: "I record DNS sono stati ricontrollati.",
  domainsEditUpdatedRetryDesc:
    "Modifiche salvate. Apri il dominio per riprovare il controllo DNS.",
  domainsEditUpdatedToastTitle: "{domain} aggiornato",
  domainsEmptyDescriptionAdmin:
    "Aggiungi il dominio da cui invii le campagne, come news@tuobrand.it. Mailquilt mostra i record DNS necessari e li verifica.",
  domainsEmptyDescriptionMember:
    "Chiedi a un admin o proprietario dell’organizzazione di aggiungere il dominio di invio.",
  domainsEmptyTitle: "Nessun dominio",
  domainsGoToDomains: "Vai ai domini",
  domainsLoadFailed: "Impossibile caricare i domini",
  domainsLoading: "Caricamento domini",
  domainsMenuEditAction: "Modifica dominio",
  domainsMenuMoreAria: "Altro per {domain}",
  domainsNeverChecked: "Mai",
  domainsNotFoundError:
    "{domain} non esiste più. Qualcuno potrebbe averlo rimosso.",
  domainsPageDescription:
    "Le campagne vengono inviate solo da domini qui con record DKIM e DMARC validi. Mailquilt ricontrolla prima di ogni invio.",
  domainsPageTitle: "Domini",
  domainsReadGuide: "Leggi la guida",
  domainsRemoveAction: "Rimuovi dominio",
  domainsRemoveDescription:
    "Le campagne da indirizzi su {domain} non potranno essere inviate né partire come pianificato finché non viene riaggiunto. I suoi record DNS restano invariati.",
  domainsRemoveErrorFallback:
    "Mailquilt non è riuscito a confermare la rimozione di {domain}. Riprova.",
  domainsRemoveErrorRole:
    "Solo un proprietario o admin dell’organizzazione può rimuovere un dominio.",
  domainsRemoveTitle: "Rimuovere {domain}?",
  domainsRemovedToast: "{domain} rimosso",
  domainsStatusBlocked: "Non può ancora inviare",
  domainsStatusChecking: "Verifica record DNS…",
  domainsStatusReady: "Pronto",
  domainsStatusUnchecked: "Non ancora verificato",
  domainsStatusWarningMany: "Pronto, con {count} avvisi",
  domainsStatusWarningOne: "Pronto, con 1 avviso",
  incomingWebhooksAbout:
    "Ricevi webhook JSON firmati per aggiungere contatti, iscriverli a liste, applicare tag o registrare eventi.",
  incomingWebhooksAddAction: "Aggiungi webhook in ingresso",
  incomingWebhooksEmptyDescription:
    "Collega Typeform, Tally, Cal.com, Calendly o qualsiasi app che invia JSON firmato per aggiungere contatti e registrare eventi.",
  incomingWebhooksEmptyTitle: "Nessun webhook in ingresso",
  incomingWebhooksLoadFailed: "Impossibile caricare i webhook in ingresso",
  incomingWebhooksLoading: "Caricamento webhook in ingresso",
  incomingWebhooksRestrictedDescription:
    "Solo proprietari e admin dell’organizzazione possono vedere o gestire i webhook in ingresso.",
  incomingWebhooksRestrictedTitle: "Webhook in ingresso riservati",
  instanceAccountEmailsTitle: "E-mail account",
  instanceAdminReadyTitle: "Il tuo account admin è pronto",
  instanceBillingAccountsAbout:
    "Account di fatturazione ospitati su questa istanza. Concedi accesso beta, imposta limiti beta o approva volumi oltre 10 M/mese.",
  instanceBillingAccountsTitle: "Account di fatturazione",
  instanceContinueToHome: "Vai alla Home",
  instanceGoToHome: "Vai alla Home",
  instanceLoadFailed: "Impossibile caricare le impostazioni istanza",
  instanceLoading: "Caricamento impostazioni istanza",
  instanceNotAdminDescription:
    "Solo chi gestisce questa istanza Mailquilt può vedere o modificare le sue impostazioni.",
  instanceOrgsClearFilters: "Cancella filtri",
  instanceOrgsFilterStatusLabel: "Filtra organizzazioni per stato",
  instanceOrgsNoMatchesDescription:
    "Nessuna organizzazione corrisponde alla ricerca o al filtro di stato.",
  instanceOrgsNoMatchesTitle: "Nessuna organizzazione trovata",
  instanceOrgsSearchLabel: "Cerca organizzazioni",
  instanceOrgsSearchPlaceholder: "Nome, ID org_ o dominio di tracciamento",
  instanceOrgsSuspendAction: "Sospendi",
  instanceOrgsSuspendedChip: "Sospesa",
  instanceOrgsTitle: "Organizzazioni",
  instanceOrgsUnsuspendAction: "Riattiva",
  instanceOrgsUnsuspending: "Riattivazione…",
  instancePageDescription:
    "Valgono per tutti su questa istanza Mailquilt. Solo tu puoi vederle come amministratore.",
  instancePageTitle: "Impostazioni istanza",
  instanceReadinessAbout: "Verifiche operative per questa istanza self-hosted.",
  instanceReadinessEnabled: "Attivo",
  instanceReadinessNotSet: "Non impostato",
  instanceReadinessOptional: "Facoltativo",
  instanceReadinessReady: "Pronto",
  instanceReadinessReminder: "Promemoria",
  instanceReadinessSyncNeeded: "Sincronizzazione richiesta",
  instanceReadinessTemplateUploads: "Caricamento immagini nei modelli",
  instanceReadinessTitle: "Stato dell’istanza",
  instanceSaveProvider: "Salva provider",
  instanceSendTestEmail: "Invia e-mail di prova",
  instanceSignUpAbout:
    "Chiunque abbia un account può accedere. Qui decidi chi può crearne uno.",
  instanceSignUpInviteOnly: "Solo su invito",
  instanceSignUpInviteOnlyDesc:
    "Solo le persone invitate dal proprietario di un’organizzazione possono creare un account.",
  instanceSignUpOpen: "Chiunque abbia l’indirizzo",
  instanceSignUpOpenDesc:
    "Chiunque possa aprire {host} può creare un account e le proprie organizzazioni.",
  instanceSignUpTitle: "Chi può registrarsi",
  instanceTelemetryAbout:
    "Conteggi anonimi lato server, utilizzo delle funzioni e tipi di provider aiutano a definire le priorità di sviluppo.",
  instanceTelemetrySwitchLabel: "Invia telemetria di utilizzo anonima",
  instanceTelemetryTitle: "Telemetria di utilizzo",
  mcpAgentsTitle: "MCP e agenti",
  mcpApprovalsTitle: "Approvazioni umane in sospeso",
  mcpClientsTitle: "Client MCP connessi",
  mcpEndpointLabel: "Endpoint MCP remoto",
  membersActiveHeading: "Membri attivi ({count})",
  membersInviteAction: "Invita membro",
  membersLoadFailed: "Impossibile caricare i membri",
  membersLoading: "Caricamento membri",
  membersPendingEmptyDescription:
    "Gli inviti inviati compaiono qui finché non vengono accettati o scadono.",
  membersPendingEmptyTitle: "Nessun invito in sospeso",
  membersPendingHeading: "Inviti in sospeso",
  membersPendingLoadFailed: "Impossibile caricare gli inviti in sospeso",
  membersPendingLoading: "Caricamento inviti",
  orgBackToCampaign: "Torna alla campagna",
  orgCreateAction: "Crea organizzazione",
  orgCreateBillingAvailable:
    "{count} di {limit} {orgNoun} in uso ({remaining} rimanenti {scope}).",
  orgCreateBillingLimitReached:
    "Stai usando {count} di {limit} {orgNoun} {scope}. {nextStep}",
  orgCreateBusy: "Creazione…",
  orgCreateErrorFallback:
    "Mailquilt non è riuscito a creare l’organizzazione. Controlla la connessione e riprova.",
  orgCreateGoalClientBrandsDesc: "Organizzazioni separate per brand.",
  orgCreateGoalClientBrandsLabel: "Brand clienti",
  orgCreateGoalLegend: "Da cosa inizi? (facoltativo)",
  orgCreateGoalMigrateDesc: "Importa contatti da un altro strumento.",
  orgCreateGoalMigrateLabel: "Migrare una lista",
  orgCreateGoalNewsletterDesc: "Pubblica uscite periodiche per i lettori.",
  orgCreateGoalNewsletterLabel: "Avviare una newsletter",
  orgCreateGoalOptional: "(facoltativo)",
  orgCreateGoalPrompt: "Da cosa inizi?",
  orgCreateGoalTransactionalDesc: "Invia ricevute, reset e avvisi tramite API.",
  orgCreateGoalTransactionalLabel: "API transazionale",
  orgCreateHeardAboutHint: "Facoltativo. Ci aiuta a capire su cosa puntare.",
  orgCreateHeardAboutLabel: "Come hai scoperto Mailquilt?",
  orgCreateHeardAboutPlaceholder: "ChatGPT, Google, GitHub o un amico",
  orgCreateNameHint: "Di solito il nome del brand o della newsletter.",
  orgCreateNextStepOpenExtra:
    "Vai su Fatturazione per aggiungere organizzazioni extra.",
  orgCreateNextStepOpenPaid:
    "Vai su Fatturazione per scegliere un piano a pagamento con più organizzazioni.",
  orgCreateNextStepOpenUpgrade:
    "Vai su Fatturazione per fare upgrade e avere più organizzazioni.",
  orgCreateNextStepOpenUpgradeOrExtra:
    "Vai su Fatturazione per fare upgrade o aggiungere organizzazioni extra.",
  orgCreateNextStepSupportExtra:
    "Contatta il supporto per aggiungere organizzazioni extra.",
  orgCreateNextStepSupportUpgrade:
    "Contatta il supporto per fare upgrade o regolare il limite del piano.",
  orgCreateNextStepSwitchExtra:
    "{switchPhrase} per aggiungere organizzazioni extra.",
  orgCreateNextStepSwitchPaid:
    "{switchPhrase} per scegliere un piano a pagamento con più organizzazioni.",
  orgCreateNextStepSwitchUpgrade:
    "{switchPhrase} per fare upgrade e avere più organizzazioni.",
  orgCreateNextStepSwitchUpgradeOrExtra:
    "{switchPhrase} per fare upgrade o aggiungere organizzazioni extra.",
  orgCreateNoticeNextStepAgencyOpen:
    "Aggiungi organizzazioni extra in Fatturazione per crearne un’altra.",
  orgCreateNoticeNextStepBetaOpen:
    "Scegli un piano a pagamento in Fatturazione per crearne di più.",
  orgCreateNoticeNextStepBetaSupport:
    "Contatta il supporto per regolare il limite del piano.",
  orgCreateNoticeNextStepBetaSwitch:
    "{switchPhrase} per scegliere un piano a pagamento.",
  orgCreateNoticeNextStepUpgradeOpen:
    "Aggiorna il piano in Fatturazione per crearne di più.",
  orgCreateOpenBillingAction: "Apri fatturazione",
  orgCreateReadOnlyOpenError:
    "Il tuo account di fatturazione è in sola lettura, quindi non puoi creare una nuova organizzazione ora. Vai su Fatturazione per scegliere o riattivare un piano.",
  orgCreateReadOnlyOpenNotice:
    "Il tuo account di fatturazione è in sola lettura, quindi non puoi creare una nuova organizzazione finché non scegli o riattivi un piano.",
  orgCreateReadOnlySupport:
    "Il tuo account di fatturazione è in sola lettura, quindi non puoi creare una nuova organizzazione ora. Contatta il supporto per scegliere o riattivare un piano.",
  orgCreateReadOnlySwitch:
    "Il tuo account di fatturazione è in sola lettura, quindi non puoi creare una nuova organizzazione ora. {switchPhrase} per scegliere o riattivare un piano.",
  orgCreateScopeBetaAvail: "nel tuo accesso beta",
  orgCreateScopeBetaLimit: "incluse nel tuo accesso beta",
  orgCreateScopePlan: "nel tuo piano {plan}",
  orgCreateScopeTrialAvail: "nella tua prova",
  orgCreateScopeTrialLimit: "incluse nella tua prova",
  orgCreateSwitchBillingGeneric: "Cambia organizzazione e apri fatturazione",
  orgCreateSwitchBillingNamed: "Passa a {organization} e apri fatturazione",
  orgCreateSwitchPhraseGeneric:
    "Passa a un’organizzazione del tuo account di fatturazione e apri Fatturazione",
  orgCreateSwitchPhraseNamed: "Passa a {organization} e apri Fatturazione",
  orgDeleteAction: "Elimina organizzazione",
  orgDeleteTitle: "Elimina organizzazione",
  orgDeleteWarning:
    "Questa azione non può essere annullata. Tutti i proprietari vengono avvisati via e-mail quando un’organizzazione viene eliminata.",
  orgNameAbout:
    "Mostrato nel selettore laterale, nei piè di pagina delle e-mail e negli inviti del team.",
  orgNameFieldLabel: "Nome organizzazione",
  orgNameReadOnlyNote:
    "Solo un proprietario o admin dell’organizzazione può rinominarla.",
  orgNameTitle: "Nome organizzazione",
  orgNewDialogDescription:
    "Creane una per ciascun brand o newsletter. Contatti, campagne e impostazioni di invio restano separati.",
  orgNewDialogTitle: "Nuova organizzazione",
  orgNounMany: "organizzazioni",
  orgNounOne: "organizzazione",
  orgPageDescription: "Valgono per tutti in {organization}",
  orgPageTitle: "Impostazioni",
  orgPostalAbout:
    "Le norme anti-spam richiedono un indirizzo postale in ogni e-mail di marketing, riportato in fondo a ciascuna campagna.",
  orgPostalDialogDescription:
    "Le norme anti-spam richiedono un indirizzo postale in ogni e-mail di marketing. Le interruzioni di riga diventano virgole nel piè di pagina.",
  orgPostalDialogFieldHelp: "Indirizzo civico o casella postale.",
  orgPostalDialogSaveAction: "Salva indirizzo postale",
  orgPostalDialogTitle: "Aggiungi indirizzo postale",
  orgPostalEmpty: "Nessun indirizzo postale impostato.",
  orgPostalFieldDescription:
    "Indirizzo civico o casella postale. Le interruzioni di riga diventano virgole nell’e-mail.",
  orgPostalFieldLabel: "Indirizzo postale",
  orgPostalPreviewCaption: "Come termina ogni campagna",
  orgPostalPreviewPlaceholder: "Il tuo indirizzo postale apparirà qui",
  orgPostalReadOnlyNote:
    "Solo un proprietario o admin dell’organizzazione può modificare l’indirizzo postale.",
  orgPostalSaveErrorFallback:
    "Mailquilt non è riuscito a salvare l’indirizzo postale. Controlla la connessione e riprova.",
  orgPostalSavedToast: "Indirizzo postale salvato",
  orgPostalTitle: "Indirizzo postale",
  orgRecipientAbout:
    "Imposta la lingua e la direzione di scrittura per piè di pagina, e-mail di conferma e pagine pubbliche. Aggiungi eventuali note legali regionali.",
  orgRecipientGrievanceLabel:
    "Contatto o URL responsabile reclami (facoltativo)",
  orgRecipientGrievanceReadOnly: "Contatto o URL responsabile reclami",
  orgRecipientInsertImpressum: "Inserisci modello Impressum § 5 DDG",
  orgRecipientLegalFooterLabel: "Note legali / Impressum",
  orgRecipientLocaleHelper:
    "Si applica a e-mail ai destinatari e pagine pubbliche. Non cambia la lingua della dashboard.",
  orgRecipientLocaleLabel: "Lingua dei destinatari",
  orgRecipientLocaleRtlHelper:
    "Il layout da destra a sinistra è attivo per piè di pagina, conferme e pagine pubbliche.",
  orgRecipientNoLegalFooter: "Nessuna nota legale impostata.",
  orgRecipientNotSet: "Non impostato",
  orgRecipientPrivacyUrlLabel: "URL informativa privacy (facoltativo)",
  orgRecipientPrivacyUrlReadOnly: "URL informativa privacy",
  orgRecipientReadOnlyNote:
    "Solo un proprietario o admin può modificare la lingua dei destinatari e le note legali.",
  orgRecipientTitle: "Lingua dei destinatari e note legali",
  orgSaving: "Salvataggio…",
  orgTabAddressChecks: "Indirizzi",
  orgTabAiAgents: "IA e agenti",
  orgTabApiKeys: "Chiavi API",
  orgTabBrandKit: "Brand kit",
  orgTabGeneral: "Generali",
  orgTabIncomingWebhooks: "Webhook in ingresso",
  orgTabMembers: "Membri",
  orgTabOutboundWebhooks: "Webhook in uscita",
  orgTabSecurity: "Sicurezza",
  orgTrackingAbout:
    "I link tracciati e i pixel di apertura usano questo dominio invece dell’indirizzo dell’app. Richiesto sulle istanze ospitate.",
  orgTrackingActionManage: "Gestisci",
  orgTrackingActionSetUp: "Configura dominio di tracciamento",
  orgTrackingActionVerifyDns: "Verifica DNS",
  orgTrackingActionViewDetails: "Vedi dettagli",
  orgTrackingAwaitingCname: "In attesa di CNAME",
  orgTrackingDnsMismatch: "DNS non corrispondente",
  orgTrackingNotConfigured: "Non configurato",
  orgTrackingTitle: "Dominio di tracciamento",
  orgTrackingVerified: "Verificato",
  orgTransactionalAbout:
    "Scegli per quanto tempo Mailquilt conserva HTML, testo semplice e allegati dopo la consegna per ripetere i messaggi falliti. Metadati e bounce restano sempre salvati.",
  orgTransactionalDayMany: "{count} giorni",
  orgTransactionalDayOne: "{count} giorno",
  orgTransactionalDaysUnit: "giorni",
  orgTransactionalImmediateRedact: "Oscuramento immediato alla consegna",
  orgTransactionalReadOnlyNote:
    "Solo un proprietario o admin può modificare la conservazione dei messaggi transazionali.",
  orgTransactionalRetentionLabel: "Conservazione contenuto (0–365 giorni)",
  orgTransactionalRetentionShort: "Conservazione contenuto",
  orgTransactionalTitle: "Messaggi transazionali",
  orgTwoFactorGateAccessibleNo2fa: "Ancora accessibili senza 2FA",
  orgTwoFactorGateAlsoRequire2fa: "Richiedono anche la 2FA",
  orgTwoFactorGateDescription:
    "Questa organizzazione richiede l’autenticazione a due fattori tramite app per sessioni browser e autorizzazioni MCP OAuth.",
  orgTwoFactorGateLeaveAction: "Lascia organizzazione",
  orgTwoFactorGateLeaveDesc:
    "Perderai subito l’accesso a {organization}. Un proprietario dovrà invitarti di nuovo se vorrai rientrare.",
  orgTwoFactorGateLeaveErrorFallback:
    "Mailquilt non è riuscito a rimuoverti da questa organizzazione. Controlla la connessione e riprova.",
  orgTwoFactorGateLeaveErrorLastOwner:
    "Non puoi uscire perché sei l’ultimo proprietario o il titolare dell’account di fatturazione. Configura prima la 2FA per gestire la proprietà o trasferire la fatturazione.",
  orgTwoFactorGateLeaveTitle: "Lasciare {organization}?",
  orgTwoFactorGateLeaving: "Uscita…",
  orgTwoFactorGateLeftToast: "Hai lasciato {organization}",
  orgTwoFactorGateNoOtherOrgs: "Nessun’altra organizzazione su questo account",
  orgTwoFactorGateOtherOrgs: "Altre organizzazioni",
  orgTwoFactorGateSignOut: "Esci",
  orgTwoFactorGateSignOutError:
    "Impossibile uscire. Controlla la connessione e riprova.",
  orgTwoFactorGateSignedInAs: "Accesso effettuato come",
  orgTwoFactorGateStayAction: "Resta nell’organizzazione",
  orgTwoFactorGateSwitchOrg: "Cambia organizzazione",
  orgTwoFactorGateYourStatus: "Il tuo stato 2FA",
  orgsUnavailableDescription:
    "Nulla nel tuo account è cambiato. Controlla la connessione e riprova.",
  orgsUnavailableTitle: "Impossibile caricare le tue organizzazioni",
  outboundTabDeliveries: "Consegne in uscita",
  outboundTabDeliveriesShort: "Consegne",
  outboundTabEndpoints: "Endpoint",
  outboundTabFailed: "Job falliti",
  outboundTabFailedCount: "Job falliti ({count})",
  outboundTabFailedShort: "Falliti",
  outboundTabFailedShortCount: "Falliti ({count})",
  outboundTabProviders: "Webhook provider",
  outboundTabProvidersShort: "Provider",
  outboundWebhooksAddAction: "Aggiungi endpoint",
  outboundWebhooksEmptyDescription:
    "Invia eventi HTTPS firmati HMAC-SHA256 al tuo server, Zapier, Make, n8n o Activepieces quando cambiano contatti, campagne o e-mail transazionali.",
  outboundWebhooksEmptyTitle: "Nessun webhook in uscita",
  outboundWebhooksLoadFailed: "Impossibile caricare i webhook in uscita",
  outboundWebhooksLoading: "Caricamento webhook in uscita",
  pendingInvitesAcceptAction: "Accetta invito",
  pendingInvitesAcceptAria: "Accetta invito a {organization}",
  pendingInvitesCreateHeading: "Oppure crea la tua organizzazione",
  pendingInvitesCreateSubtitle:
    "Contiene contatti, campagne e impostazioni di invio di un brand.",
  pendingInvitesErrorAlreadyMember: "Fai già parte di questa organizzazione.",
  pendingInvitesErrorExpired: "Questo invito è scaduto o è stato revocato.",
  pendingInvitesErrorFallback:
    "Mailquilt non è riuscito ad accettare questo invito. Controlla la connessione e riprova.",
  pendingInvitesHeadingManyPrefix: "Hai {count} inviti ",
  pendingInvitesHeadingOnePrefix: "Hai un invito ",
  pendingInvitesHeadingTone: "in attesa",
  pendingInvitesJoinErrorTitle: "Impossibile unirsi a {organization}",
  pendingInvitesJoinedToast: "Ti sei unito a {organization}",
  pendingInvitesJoining: "Accesso in corso…",
  pendingInvitesRoleExpires: "{role}, scade il {date}",
  pendingInvitesSubtitle:
    "Accetta per unirti subito oppure crea la tua organizzazione qui sotto.",
  pendingInvitesWelcome: "Benvenuto, {firstName}.",
  prefCenterAbout:
    "Controlla i pulsanti di pausa, le opzioni di frequenza e-mail e il branding sulle pagine pubbliche per i destinatari.",
  prefCenterBrandLogoLabel: "Logo Brand Kit",
  prefCenterBrandLogoSwitch:
    "Mostra il logo Brand Kit su preferenze, disiscrizione e conferma",
  prefCenterFrequencyLabel: "Selettore frequenza e-mail",
  prefCenterFrequencySwitch:
    "Mostra selettore frequenza (Tutti gli aggiornamenti, Riepilogo settimanale, Selezione mensile)",
  prefCenterHidden: "Nascosto",
  prefCenterSavedToast: "Impostazioni centro preferenze salvate",
  prefCenterShown: "Visibile",
  prefCenterSnoozeDays: "{days} giorni",
  prefCenterSnoozePresets: "Durate pausa",
  prefCenterSnoozePresetsHelp:
    "Scegli quali durate di pausa temporanea appaiono nel centro preferenze.",
  prefCenterSnoozeRequiredError: "Scegli almeno una durata di pausa.",
  prefCenterTitle: "Centro preferenze",
  providersBadgeCampaignsDefault: "Predef. campagne",
  providersBadgeDefault: "Predefinito",
  providersBadgeTransactionalDefault: "Predef. transazionale",
  providersBadgeTransactionalOnly: "Solo transazionale",
  providersColActions: "Azioni",
  providersColName: "Nome",
  providersColSecurity: "Sicurezza",
  providersColSendsAs: "Invia come",
  providersColServer: "Server",
  providersConnectAction: "Collega provider",
  providersConnectBusy: "Connessione…",
  providersConnectPageDescription:
    "Verifica le credenziali, importa automaticamente le impostazioni di dominio se disponibili e invia un’e-mail di prova.",
  providersConnectPageTitle: "Collega provider",
  providersConnectedCount: "{count} collegati",
  providersDeleteAction: "Elimina connessione",
  providersDeleteDescLettermint:
    "{organization} non potrà più inviare tramite questo provider e il token API Lettermint e il segreto webhook salvati saranno cancellati. Questa azione non può essere annullata.",
  providersDeleteDescMailgun:
    "{organization} non potrà più inviare tramite questo provider e la chiave API e la chiave webhook salvate saranno cancellate. Questa azione non può essere annullata.",
  providersDeleteDescNoSecret:
    "{organization} non potrà più inviare tramite questo provider. Questa azione non può essere annullata.",
  providersDeleteDescPostmark:
    "{organization} non potrà più inviare tramite questo provider e il token API server e il segreto webhook salvati saranno cancellati. Questa azione non può essere annullata.",
  providersDeleteDescSendgrid:
    "{organization} non potrà più inviare tramite questo provider e la chiave API e la chiave di verifica Event Webhook salvate saranno cancellate. Questa azione non può essere annullata.",
  providersDeleteDescSesKey:
    "{organization} non potrà più inviare tramite questo provider e la chiave di accesso salvata sarà cancellata. Questa azione non può essere annullata.",
  providersDeleteDescSmtpAuth:
    "{organization} non potrà più inviare tramite questo provider e nome utente e password salvati saranno cancellati. Questa azione non può essere annullata.",
  providersDeleteErrorFallback:
    "Mailquilt non è riuscito a confermare l’eliminazione di {name}. Riprova.",
  providersDeleteErrorNotFound:
    "Questa connessione non esiste più. Qualcuno potrebbe averla eliminata.",
  providersDeleteErrorRole:
    "Solo un proprietario o admin può eliminare una connessione provider.",
  providersDeleteTitle: "Eliminare {name}?",
  providersDeletedToast: "{name} eliminata",
  providersEditConnectionTitle: "Modifica {name}",
  providersEditPageTitle: "Modifica connessione",
  providersEmptyDescriptionAdmin:
    "Collega Amazon SES, Lettermint, Mailgun, Postmark, SendGrid o il tuo server SMTP.",
  providersEmptyDescriptionMember:
    "Chiedi a un admin o proprietario di collegare un provider di invio.",
  providersEmptyTitle: "Nessun provider collegato",
  providersGoToProviders: "Vai ai provider",
  providersLoadFailed: "Impossibile caricare i provider",
  providersLoading: "Caricamento provider",
  providersMenuBounces: "Bounce e reclami",
  providersMenuMakeCampaignDefault: "Imposta come predefinito per campagne",
  providersMenuMakeTransactionalDefault:
    "Imposta come predefinito per transazionali",
  providersPageDescription:
    "{organization} invia tramite questi provider alle loro tariffe. Mailquilt non invia mai le tue e-mail direttamente.",
  providersPageTitle: "Provider",
  providersSendTestAction: "Invia prova",
  providersTestAcceptedPrefix: "Dovrebbe arrivare a ",
  providersTestAcceptedSuffix:
    " entro un minuto, con oggetto “{subject}”. Se non arriva, controlla la cartella spam.",
  providersTestAcceptedTitle: "{name} ha accettato l’e-mail",
  providersTestCopyMessageId: "Copia ID messaggio",
  providersTestCredsUnreadableFix:
    "Reinserisci le credenziali della connessione e riprova. Non è stata inviata alcuna e-mail.",
  providersTestCredsUnreadableTitle:
    "Mailquilt non è riuscito a leggere le credenziali salvate",
  providersTestDescription:
    "Un’e-mail tramite {name}, da {email}, per verificare che arrivi.",
  providersTestDetailServerSaid: "Risposta del server",
  providersTestDetailWentWrong: "Cosa è andato storto",
  providersTestMessageIdTrigger: "ID messaggio",
  providersTestNotFoundFix:
    "Qualcuno l’ha eliminata. Ricarica la pagina per vedere le tue connessioni.",
  providersTestNotFoundTitle: "Questa connessione non esiste più",
  providersTestRateLimitedFixMany: "Riprova tra {minutes} minuti.",
  providersTestRateLimitedFixOne: "Riprova tra 1 minuto.",
  providersTestRateLimitedTitle:
    "Hai inviato {max} e-mail di prova negli ultimi {minutes} minuti",
  providersTestReadOnlyFix:
    "Vai su Fatturazione per scegliere o riattivare un piano, poi riprova a inviare e-mail di prova.",
  providersTestReadOnlyTitle: "Questa organizzazione è in sola lettura",
  providersTestRoleFix:
    "Chiedi a un admin o proprietario di inviare e-mail di prova tramite questo provider.",
  providersTestRoleTitle:
    "Solo un proprietario o admin può inviare e-mail di prova",
  providersTestSendAction: "Invia",
  providersTestSendAgainAction: "Invia di nuovo",
  providersTestSendToLabel: "Invia a",
  providersTestServerUnreachableFix: "Controlla la connessione e riprova.",
  providersTestServerUnreachableTitle:
    "Mailquilt non è riuscito a raggiungere il server",
  providersTestSignedOutFix: "Accedi di nuovo e riprova.",
  providersTestSignedOutTitle: "Sei stato disconnesso",
  providersTestSuspendedFix:
    "Contatta l’amministratore dell’istanza per rimuovere la sospensione prima di inviare e-mail di prova.",
  providersTestSuspendedTitle: "L’invio per questa organizzazione è sospeso",
  providersTestTitle: "Invia un’e-mail di prova",
  publicPagesDomainAddCloudflare: "Aggiungi CNAME a Cloudflare",
  publicPagesDomainAddCnameHelp:
    "Aggiungi questo record CNAME presso {provider}. Fino alla verifica, i link per i destinatari continuano a usare l’URL predefinito di Mailquilt.",
  publicPagesDomainChangeAction: "Cambia",
  publicPagesDomainChangeDomainAction: "Cambia dominio",
  publicPagesDomainCheckedInline: " Verificato {when}.",
  publicPagesDomainCheckedRecheckNote:
    "Verificato {when}. Ricontrolla ogni minuto finché questa pagina resta aperta.",
  publicPagesDomainCheckedSuffix: ". Verificato {when}.",
  publicPagesDomainCheckingDns: "Verifica record DNS…",
  publicPagesDomainCloudflareHintPrefix:
    "Usi Cloudflare? Imposta lo stato proxy su ",
  publicPagesDomainCloudflareHintStrong: "Solo DNS (nuvola grigia)",
  publicPagesDomainCloudflareHintSuffix:
    " così Mailquilt può verificare il CNAME e attivare HTTPS.",
  publicPagesDomainCnameNameLabel: "Nome CNAME",
  publicPagesDomainCnamePointsTo: "Il CNAME punta a ",
  publicPagesDomainCnameTargetLabel: "Destinazione CNAME",
  publicPagesDomainDescription:
    "Offri moduli di iscrizione, centri preferenze, disiscrizione, conferma e pagine di archivio web dal tuo sottodominio.",
  publicPagesDomainDnsCheckFailedTitle: "Verifica DNS non riuscita",
  publicPagesDomainExpectedCnameTarget: "Destinazione CNAME attesa: ",
  publicPagesDomainFieldHelpDistinct:
    "Usa un sottodominio dedicato distinto dal tuo dominio di tracciamento ({trackingDomain}).",
  publicPagesDomainFieldHelpNoTracking:
    "Usa un sottodominio dedicato come pages.tuodominio.it. Non riutilizzare il dominio principale o un hostname che serve già un sito web.",
  publicPagesDomainFieldHelpPointPrefix: "Punta il nuovo sottodominio verso ",
  publicPagesDomainFieldHelpPointSuffix: " dopo il salvataggio.",
  publicPagesDomainFieldLabel: "Dominio pagine pubbliche",
  publicPagesDomainLoadFailed:
    "Impossibile caricare le impostazioni del dominio pagine pubbliche",
  publicPagesDomainLoading: "Caricamento dominio pagine pubbliche",
  publicPagesDomainMatchesTrackingError:
    "Il dominio pagine pubbliche deve essere diverso dal dominio di tracciamento. Scegli un altro sottodominio.",
  publicPagesDomainMemberEmpty: "Nessun dominio pagine pubbliche configurato",
  publicPagesDomainMemberPendingHelp:
    "Le pagine pubbliche continuano a usare l’URL predefinito di Mailquilt finché la verifica DNS non riesce.",
  publicPagesDomainMemberReadOnly:
    "Solo un proprietario o admin può modificare il dominio pagine pubbliche.",
  publicPagesDomainNotVerifiedDesc:
    "Record CNAME non ancora corrispondente. Gli aggiornamenti DNS possono richiedere qualche minuto.",
  publicPagesDomainNotVerifiedToast: "DNS non ancora verificato",
  publicPagesDomainPageTitle: "Dominio pagine pubbliche",
  publicPagesDomainPreviewHeading: "URL pubblici ospitati su questo dominio",
  publicPagesDomainRemoveAction: "Rimuovi dominio",
  publicPagesDomainRemoveDesc:
    "Le pagine pubbliche su {domain} smetteranno subito di rispondere e le nuove e-mail useranno l’URL predefinito di Mailquilt.",
  publicPagesDomainRemoveDialogTitle: "Rimuovi dominio pagine pubbliche",
  publicPagesDomainRemoveErrorFallback:
    "Mailquilt non è riuscito a rimuovere il dominio pagine pubbliche. Controlla la connessione e riprova.",
  publicPagesDomainRemoveFallbackDesc:
    "Rimuovere questo dominio personalizzato per le pagine pubbliche?",
  publicPagesDomainRemovedToast: "Dominio pagine pubbliche rimosso",
  publicPagesDomainRemovedToastDesc:
    "Le pagine pubbliche ora usano l’URL predefinito di Mailquilt.",
  publicPagesDomainRemoving: "Rimozione…",
  publicPagesDomainResetWarningPrefix: "Abbandonare ",
  publicPagesDomainResetWarningSuffix:
    " azzera la verifica. I nuovi link tornano all’URL predefinito di Mailquilt finché il nuovo sottodominio non viene verificato.",
  publicPagesDomainResetWarningTitle:
    "Cambiare questo dominio azzera la verifica",
  publicPagesDomainSaveAction: "Salva dominio",
  publicPagesDomainSaveErrorFallback:
    "Mailquilt non è riuscito a salvare il dominio pagine pubbliche. Controlla la connessione e riprova.",
  publicPagesDomainSavedToast: "Dominio pagine pubbliche salvato",
  publicPagesDomainSavedToastDesc:
    "Salvato {domain}. Aggiungi il record CNAME qui sotto, poi verifica DNS.",
  publicPagesDomainShowFullHostname: "Mostra nome host completo",
  publicPagesDomainShowHostOnly: "Mostra solo etichetta host",
  publicPagesDomainStatusNotConfigured: "Non configurato",
  publicPagesDomainStatusPending: "Verifica in sospeso",
  publicPagesDomainStatusVerified: "Verificato",
  publicPagesDomainStep1Title: "Scegli un sottodominio",
  publicPagesDomainStep2Title: "Aggiungi il record CNAME e verifica DNS",
  publicPagesDomainStep2WaitHelp:
    "Salva il sottodominio al passaggio 1 per ottenere il record CNAME da aggiungere al tuo provider DNS.",
  publicPagesDomainStepSrDone: "Passaggio {number}, completato: ",
  publicPagesDomainStepSrLater: "Passaggio {number}: ",
  publicPagesDomainStepSrNext: "Passaggio {number}, successivo: ",
  publicPagesDomainStepSrWaiting: "Passaggio {number}, mancante: ",
  publicPagesDomainTargetUnavailable:
    "Non disponibile al momento. Esegui Verifica DNS o contatta l’amministratore dell’istanza.",
  publicPagesDomainUnavailableError:
    "Questo dominio non è disponibile. Potrebbe essere riservato o già in uso da un’altra organizzazione.",
  publicPagesDomainVerifiedToast: "Dominio pagine pubbliche verificato",
  publicPagesDomainVerifyAction: "Verifica DNS",
  publicPagesDomainVerifyErrorFallback:
    "Mailquilt non è riuscito a verificare il DNS ora. Controlla la connessione e riprova.",
  publicPagesDomainVerifyRequiredError:
    "Salva prima un dominio pagine pubbliche, poi verifica DNS.",
  publicPagesDomainVerifyRoleError:
    "Solo un proprietario o admin può verificare il dominio pagine pubbliche.",
  publicPagesDomainVerifying: "Verifica DNS…",
  publicPagesDomainWaitingCname:
    "In attesa del record CNAME. Non ancora trovato.",
  publicPagesDomainWrongTargetFoundPrefix: "Trovato CNAME che punta a ",
  publicPagesDomainWrongTargetTitle:
    "Il CNAME punta alla destinazione sbagliata",
  publicPagesDomainWrongTargetUpdatePrefix: ". Aggiornalo a ",
  publicPagesDomainYourDnsProvider: "il tuo provider DNS",
  roleAdmin: "Admin",
  roleMember: "Membro",
  roleOwner: "Proprietario",
  securityEnforced: "Obbligatoria",
  securityLogClearFilter: "Cancella filtro",
  securityLogEmptyTitle: "Nessun evento di sicurezza",
  securityLogFilterLabel: "Filtra per tipo di evento",
  securityLogLoadFailed: "Impossibile caricare il registro di sicurezza",
  securityLogLoading: "Caricamento registro di sicurezza",
  securityLogNoMatchesTitle: "Nessun evento di sicurezza corrispondente",
  securityLogRestrictedDescription:
    "Solo i proprietari dell’organizzazione possono consultare il registro di sicurezza di {days} giorni.",
  securityLogRestrictedTitle: "Registro di sicurezza riservato",
  securityLogTitle: "Registro di sicurezza",
  securityNotEnrolled: "Non configurata",
  securityOptional: "Facoltativa",
  securityOrgPolicyLabel: "Politica organizzazione",
  securityRequire2faLabel:
    "Richiedi l’autenticazione a due fattori per tutti i membri",
  securitySetUp2fa: "Configura 2FA",
  securityTrackingPrivacyAbout:
    "Politica predefinita per pixel di apertura e clic senza preferenza esplicita del contatto, più webhook idempotenti di revoca Consent Manager.",
  securityTrackingPrivacyAboutShort:
    "Politica predefinita per la privacy del tracciamento e webhook di revoca Consent Manager di questa organizzazione.",
  securityTrackingPrivacyLegend: "Profilo predefinito privacy tracciamento",
  securityTrackingPrivacyStandard: "Standard",
  securityTrackingPrivacyStrict: "Restrittivo (disattivato di default)",
  securityTrackingPrivacyTitle: "Privacy tracciamento e revoca consenso",
  securityTwoFactorAbout:
    "Richiede la 2FA tramite app di autenticazione per sessioni browser e autorizzazioni MCP OAuth.",
  securityTwoFactorTitle: "Autenticazione a due fattori",
  securityYourTwoFactorLabel: "La tua 2FA account",
  trackingDomainAddCloudflare: "Aggiungi CNAME a Cloudflare",
  trackingDomainChangeAction: "Cambia dominio",
  trackingDomainClearAction: "Rimuovi dominio",
  trackingDomainDnsName: "Nome",
  trackingDomainDnsOnly: "Solo DNS",
  trackingDomainDnsProxy: "Stato proxy",
  trackingDomainDnsTarget: "Destinazione",
  trackingDomainDnsType: "Tipo",
  trackingDomainFieldLabel: "Dominio di tracciamento",
  trackingDomainKeepCurrentAction: "Mantieni dominio attuale",
  trackingDomainLoadFailed:
    "Impossibile caricare le impostazioni del dominio di tracciamento",
  trackingDomainLoading: "Caricamento dominio di tracciamento",
  trackingDomainNotConfiguredMember:
    "Nessun dominio di tracciamento configurato",
  trackingDomainPageTitle: "Dominio di tracciamento",
  trackingDomainSaveAction: "Salva dominio",
  trackingDomainSaveResetAction: "Salva e azzera verifica",
  trackingDomainStep1SavedTitle: "Hostname di tracciamento salvato",
  trackingDomainStep1Title: "Scegli un dominio di tracciamento",
  trackingDomainStep2Title: "Punta il record CNAME",
  transferAction: "Trasferisci proprietà",
  transferAwaitingAcceptance: "In attesa di accettazione",
  transferCancelAction: "Annulla trasferimento",
  transferPendingTitle: "Trasferimento di proprietà in sospeso",
  transferReceivingOwnerLabel: "Nuovo proprietario",
  transferStatusLabel: "Stato",
  transferTitle: "Trasferisci proprietà",
  twoFactorRequiredTitle: "Autenticazione a due fattori richiesta",
  twoFactorSetUpAction: "Configura autenticazione a due fattori",
} as const satisfies SettingsMessages;
