import type { SettingsMessages } from "../en/settings.ts";

export const deSettings = {
  addressChecksAbout:
    "Syntaxprüfung ist immer aktiv. Fragt niemals SMTP-Server der Empfänger auf Port 25 ab.",
  addressChecksLoadFailed:
    "Adressprüfungseinstellungen konnten nicht geladen werden",
  addressChecksLoading: "Adressprüfung wird geladen",
  addressChecksTitle: "Integrierte Adressprüfung",
  aiWritingAbout:
    "Optionale Schreibhilfe in visuellen Editoren mit dem eigenen API-Schlüssel deiner Organisation.",
  aiWritingTitle: "KI-Schreibassistent",
  apiKeysAbout:
    "Bereichsbezogene Bearer-Tokens (600 Anfr./Min.) zum Synchronisieren von Kontakten, Listen und Kampagnen. Schlüssel laufen erst bei Widerruf ab.",
  apiKeysCopyKeyAction: "Schlüssel kopieren",
  apiKeysCreateAction: "API-Schlüssel erstellen",
  apiKeysDismissAction: "Schließen",
  apiKeysEmptyActiveTitle: "Keine aktiven API-Schlüssel",
  apiKeysEmptyDescription:
    "Erstelle ein Bearer-Token, um Mailquilt mit deinem Backend zu verbinden.",
  apiKeysEmptyTitle: "Noch keine API-Schlüssel",
  apiKeysLoadFailed: "API-Schlüssel konnten nicht geladen werden",
  apiKeysLoading: "API-Schlüssel werden geladen",
  apiKeysRestrictedDescription:
    "Nur Eigentümer und Admins der Organisation können API-Schlüssel anzeigen oder verwalten.",
  apiKeysRestrictedTitle: "API-Schlüssel eingeschränkt",
  apiKeysRevokedSummary: "Widerrufene Schlüssel ({count})",
  archiveAbout:
    "Veröffentliche ausgewählte gesendete Kampagnen in einem servergerenderten Webarchiv mit RSS-Feed. Standardmäßig aus; archiviertes E-Mail-HTML ist per Content-Security-Policy: sandbox isoliert.",
  archiveAboutShort:
    "Veröffentliche ausgewählte gesendete Kampagnen in einem servergerenderten Webarchiv mit RSS-Feed. Standardmäßig aus.",
  archiveDescriptionLabel: "Archivbeschreibung (optional)",
  archiveEnableHelp:
    "Nur explizit veröffentlichte gesendete Kampagnen erscheinen öffentlich.",
  archiveEnableLabel: "Öffentliches Webarchiv und RSS-Feed aktivieren",
  archiveEnabledAt: "Aktiv unter /archive/{slug}",
  archiveReadOnlyNote:
    "Nur Eigentümer oder Admins der Organisation können die Archiveinstellungen ändern.",
  archiveRssUrlLabel: "RSS-2.0-Feed-URL",
  archiveSlugLabel: "Archiv-Slug",
  archiveTitle: "Öffentliches Webarchiv",
  archiveTitleLabel: "Archivtitel (optional)",
  archiveTurnedOff: "Das öffentliche Webarchiv ist deaktiviert.",
  archiveUrlLabel: "Öffentliche Archiv-URL",
  billingAddOnsTitle: "Add-ons",
  billingAllowanceReachedDesc:
    "Du hast in diesem Abrechnungszeitraum bereits {sent} E-Mails gesendet und damit dein Monatskontingent von {allowance} erreicht. Neue oder geplante Kampagnen werden pausiert, während Transaktions-E-Mails und aktive Automationen über den 10 %-Puffer bis {buffer} E-Mails weiterlaufen.",
  billingBannerAddBurst: "+1 Mio. Burst hinzufügen",
  billingBannerAddExtraOrgs: "Weitere Organisationen hinzufügen",
  billingBannerAddVolume: "10-Mio.-Block hinzufügen",
  billingBannerChoosePaidPlan: "Kostenpflichtigen Tarif wählen",
  billingBannerDeletionPrefix: " und Daten werden gelöscht am ",
  billingBannerDismissUsage: "Nutzungshinweis schließen",
  billingBannerExtend7Days: "Um 7 Tage verlängern",
  billingBannerExtendErrorFallback:
    "Mailquilt konnte deine Testphase nicht verlängern. Prüfe deine Verbindung und versuche es erneut.",
  billingBannerExtendErrorTitle: "Testphase konnte nicht verlängert werden",
  billingBannerExtendedToastDesc: "Deine Testphase endet jetzt am {date}.",
  billingBannerExtendedToastTitle: "Testphase um 7 Tage verlängert",
  billingBannerExtending: "Wird verlängert…",
  billingBannerFeedbackLink: "teile mit, warum du nicht gewechselt hast",
  billingBannerOrgReadOnlyDesc:
    "Diese Organisation überschreitet das Tariflimit des Abrechnungskontos. Versand und Änderungen bleiben pausiert, bis der Kontoinhaber den Tarif anpasst oder überzählige Organisationen entfernt.",
  billingBannerOrgReadOnlyTitle: "Diese Organisation ist schreibgeschützt",
  billingBannerOverOrgLimitDesc:
    "Versand und Änderungen bleiben für Organisationen oberhalb deines Limits von {limit} Organisationen pausiert, bis du unter Abrechnung weitere Organisationen hinzufügst oder überzählige entfernst.",
  billingBannerOverOrgLimitTitleMany:
    "{count} Organisationen überschreiten dein Tariflimit und sind schreibgeschützt",
  billingBannerOverOrgLimitTitleOne:
    "1 Organisation überschreitet dein Tariflimit und ist schreibgeschützt",
  billingBannerReviewBilling: "Abrechnung prüfen",
  billingBannerTrialEndedEligibleMiddle:
    ". Du hast noch keine E-Mails versendet und kannst einmalig um 7 Tage verlängern, ",
  billingBannerTrialEndedExportLink: "Kontakte exportieren",
  billingBannerTrialEndedMemberAsk:
    "Bitte den Inhaber des Abrechnungskontos, einen Tarif zu wählen.",
  billingBannerTrialEndedMemberTitle:
    "Die 14-tägige Testphase deiner Organisation ist abgelaufen",
  billingBannerTrialEndedOr: " oder ",
  billingBannerTrialEndedOwnerResumePrefix:
    "Wähle einen Tarif, um deine Daten zu behalten und weiter zu senden, oder ",
  billingBannerTrialEndedOwnerTitle: "Deine 14-tägige Testphase ist abgelaufen",
  billingBannerTrialEndedSendingPaused: "Der Versand ist pausiert",
  billingBannerTrialEndedSharedTitle:
    "Die 14-tägige Testphase dieses Abrechnungskontos ist abgelaufen ({count} Organisationen)",
  billingBannerTrialEndingEligibleDesc:
    "Du hast noch keine E-Mails versendet – du kannst einmalig um 7 Tage verlängern oder einen Tarif wählen.",
  billingBannerTrialEndingMemberDesc:
    "Bitte den Inhaber des Abrechnungskontos, einen Tarif zu wählen, um weiter zu senden.",
  billingBannerTrialEndingOwnerDesc:
    "Wähle einen Tarif, um nach der Testphase weiter zu senden.",
  billingBannerTrialEndsManyDays: "Deine Testphase endet in {days} Tagen",
  billingBannerTrialEndsOneDay: "Deine Testphase endet in 1 Tag",
  billingBannerTrialEndsToday: "Deine Testphase endet heute",
  billingBannerUpdatePayment: "Zahlung aktualisieren",
  billingBannerUpgradePro: "Auf Pro upgraden",
  billingBetaPlanName: "Beta (kostenlos)",
  billingBurstDesc:
    "Jedes Burst-Paket ergänzt 1.000.000 E-Mails/Monat für 25 $/Monat (250 $/Jahr), anteilig über Creem berechnet.",
  billingBurstErrorFallback:
    "Mailquilt konnte die Burst-Pakete nicht aktualisieren. Prüfe deine Verbindung und versuche es erneut.",
  billingBurstLabel: "Zusätzliche 1-Mio.-Burst-Pakete",
  billingBurstSaveAction: "Burst-Pakete speichern",
  billingBurstStepperDescUnverified:
    "Ergänzt 1.000.000 E-Mails/Monat pro Paket (bis zu 10.000.000/Monat im Self-Service ohne Freigabe).",
  billingBurstStepperDescVerified:
    "Anzahl zusätzlicher 1-Mio.-Burst-Pakete über dein Kontingent von {base} hinaus.",
  billingBurstTitle: "Zusätzliches Sendevolumen (+1-Mio.-Burst-Pakete)",
  billingBurstUpdatedToastTitle: "Burst-Sendekapazität aktualisiert",
  billingCancelSubscriptionAction: "Abo kündigen",
  billingChangePlanAction: "Tarif ändern",
  billingChoosePlanTitle: "Tarif wählen",
  billingColOrganization: "Organisation",
  billingColPerOrgShare: "Org.-Anteil",
  billingColPoolShare: "Pool-Anteil",
  billingColSentThisPeriod: "In diesem Zeitraum",
  billingContinueCheckoutAction: "Zur Kasse",
  billingDialogAddOnNote:
    "Zusätzliche Organisationen, +1-Mio.-Burst-Pakete oder +10-Mio.-Volumenblöcke kannst du nach dem Checkout unter Add-ons hinzufügen.",
  billingDialogChangeDesc:
    "Änderungen gelten sofort und werden anteilig über Creem verrechnet.",
  billingDialogCheckoutDesc:
    "Wähle einen gehosteten Tarif und ein Abrechnungsintervall. Den Abschluss erledigst du bei Creem.",
  billingDialogCheckoutErrorFallback:
    "Mailquilt konnte den Checkout nicht starten. Prüfe deine Verbindung und versuche es erneut.",
  billingDialogCheckoutTotalLabel: "Checkout-Gesamtbetrag",
  billingDialogDoneAction: "Fertig",
  billingDialogInvalidCheckoutLink:
    "Mailquilt hat einen ungültigen Checkout-Link vom Zahlungsanbieter erhalten.",
  billingDialogNewTotalLabel: "Neuer Gesamtbetrag",
  billingDialogOrgLimitError:
    "Dieses Abrechnungskonto hat {count} Organisationen und überschreitet damit das Limit von {limit} Organisationen für {plan}.",
  billingDialogUpdatePlanAction: "Tarif aktualisieren",
  billingDialogUpdatePlanErrorFallback:
    "Mailquilt konnte deinen Tarif nicht aktualisieren. Prüfe deine Verbindung und versuche es erneut.",
  billingDialogUpdatedPlanToast: "Tarif aktualisiert",
  billingEmailsPerMonth: "{count} E-Mails/Monat",
  billingEmptyDescription:
    "Diese Organisation ist mit keinem gehosteten Abrechnungskonto verknüpft.",
  billingEmptyTitle: "Kein Abrechnungskonto",
  billingExportContactsAction: "Kontakte exportieren",
  billingExportDataTitle: "Daten exportieren",
  billingExtraOrgsDescMany:
    "{plan} enthält {base} isolierte Organisationen. Füge weitere Organisationen für je 15 $/Monat (150 $/Jahr) hinzu oder entferne sie – anteilig über Creem.",
  billingExtraOrgsDescOne:
    "{plan} enthält {base} isolierte Organisation. Füge weitere Organisationen für je 15 $/Monat (150 $/Jahr) hinzu oder entferne sie – anteilig über Creem.",
  billingExtraOrgsErrorFallback:
    "Mailquilt konnte zusätzliche Organisationen nicht aktualisieren. Prüfe deine Verbindung und versuche es erneut.",
  billingExtraOrgsSaveAction: "Organisationen speichern",
  billingExtraOrgsStepperDescMinMany:
    "Du hast derzeit {count} Organisationen, daher sind mindestens {min} zusätzliche Organisationen erforderlich.",
  billingExtraOrgsStepperDescMinOne:
    "Du hast derzeit {count} Organisationen, daher ist mindestens {min} zusätzliche Organisation erforderlich.",
  billingExtraOrgsStepperDescUsage:
    "Derzeit genutzt: {count} von {limit} enthaltenen Organisationen.",
  billingExtraOrgsTitle: "Zusätzliche Organisationen",
  billingExtraOrgsTotalLabel: "Organisationen gesamt",
  billingExtraOrgsTotalValue: "{total} ({base} Basis + {extra} extra)",
  billingExtraOrgsUpdatedToastDesc:
    "Insgesamt {total} Organisationen enthalten",
  billingExtraOrgsUpdatedToastTitle: "Zusätzliche Organisationen aktualisiert",
  billingExtraOrgsWarnBelowMinMany:
    "Du hast derzeit {count} Organisationen und überschreitest damit das Limit von {limit} Organisationen. Behalte mindestens {min} zusätzliche Organisationen.",
  billingExtraOrgsWarnBelowMinOne:
    "Du hast derzeit {count} Organisationen und überschreitest damit das Limit von {limit} Organisationen. Behalte mindestens {min} zusätzliche Organisation.",
  billingHeaderDescOwner:
    "Tarif, gemeinsamer Sendepool und Organisationsstatus für dein {plan}-Abrechnungskonto.",
  billingHeaderDescSingle:
    "Tarif, monatliches Sendekontingent und Rechnungen für das mit dieser Organisation verknüpfte Abrechnungskonto.",
  billingHealthLoadFailed: "Organisationsstatus konnte nicht geladen werden",
  billingHealthLoading: "Organisationsstatus wird geladen",
  billingHealthRegionLabel: "Organisationsstatus",
  billingIntervalAnnual: "Jährlich (2 Monate gratis)",
  billingIntervalLegend: "Abrechnungszeitraum",
  billingIntervalMonthly: "Monatlich",
  billingLoadFailed: "Abrechnungsdetails konnten nicht geladen werden",
  billingLoading: "Abrechnung wird geladen",
  billingMonthlyAllowanceLabel: "Monatskontingent",
  billingMonthlySendsAbout:
    "Akzeptierte Sendungen aus Kampagnen, Automationen, Transaktions-E-Mails und Bestätigungen. Test-E-Mails zählen nicht.",
  billingMonthlySendsTitle: "Monatliche Sendungen",
  billingNeedsOrgDesc:
    "Die Abrechnung gehört zum Abrechnungskonto deiner Organisation. Lege zuerst auf Start eine Organisation an.",
  billingNoCardOnFile: "Keine Karte hinterlegt",
  billingOpenPortalAction: "Abrechnungsportal öffnen",
  billingOpeningPortal: "Abrechnungsportal wird geöffnet…",
  billingPaymentInvoicesAbout:
    "Zahlungsmethoden, Steuerdaten und PDF-Belege werden über Creem, unseren Merchant of Record, verwaltet.",
  billingPaymentInvoicesTitle: "Zahlung & Rechnungen",
  billingPlanAboutBeta:
    "Dieses Abrechnungskonto hat kostenlosen Beta-Zugang vom Mailquilt-Team.",
  billingPlanAboutShared:
    "Dein gehosteter Tarif und Abrechnungszyklus für alle Organisationen in diesem Abrechnungskonto.",
  billingPlanAboutSingle:
    "Dein gehosteter Tarif und Abrechnungszyklus für diese Organisation.",
  billingPlanAboutTrial:
    "Deine 14-tägige Testphase ohne Karte. Alle Kernfunktionen sind zum Testen von Mailquilt enthalten.",
  billingPlanTitle: "Tarif",
  billingQuotaClearedToast:
    "Monatliche Sendelimits für {organization} entfernt.",
  billingQuotaDescription:
    "Harte Limits stoppen den Versand einer Organisation, ohne andere Organisationen zu beeinträchtigen.",
  billingQuotaHardDesc:
    "Stoppt Kampagnen- und Transaktions-E-Mails für diese Organisation bei Erreichen. Leer lassen, um aus dem gemeinsamen Pool zu senden.",
  billingQuotaHardLabel: "Hartes monatliches Sendelimit",
  billingQuotaHardPlaceholder: "z. B. 50000",
  billingQuotaPoolLabel: "{plan}-Pool",
  billingQuotaSaveAction: "Limit speichern",
  billingQuotaSaveErrorFallback:
    "Monatliches Sendelimit konnte nicht gespeichert werden. Versuche es erneut.",
  billingQuotaSaving: "Limit wird gespeichert…",
  billingQuotaSentSummary:
    "{sent} diesen Monat gesendet ({remaining} von {allowance} im {pool} übrig)",
  billingQuotaSoftDesc:
    "Sendet einmal pro Abrechnungszeitraum eine E-Mail an den Inhaber des Abrechnungskontos. Blockiert keinen Versand.",
  billingQuotaSoftLabel: "Monatliche Warnschwelle",
  billingQuotaSoftPlaceholder: "z. B. 40000",
  billingQuotaTitle: "Monatliches Sendelimit",
  billingQuotaUpdatedToast:
    "Monatliches Sendelimit für {organization} aktualisiert.",
  billingReactivateAction: "Tarif reaktivieren",
  billingReactivateTitle: "Reaktivieren",
  billingRegionLabel: "Abrechnung",
  billingRowGracePeriod: "Kulanzfrist",
  billingRowOrganizations: "Organisationen",
  billingRowPayment: "Zahlung",
  billingRowPlan: "Tarif",
  billingRowSendAllowance: "Sendekontingent",
  billingRowTotal: "Gesamt",
  billingRowTrialEnds: "Testende",
  billingSendCapUpdatedDesc:
    "Das monatliche Sendelimit beträgt jetzt {count} E-Mails/Monat",
  billingSoftBufferReachedDesc:
    "Du hast in diesem Abrechnungszeitraum bereits {sent} E-Mails gesendet und damit den Soft-Puffer von {buffer} ({allowance} Kontingent + 10 % Puffer) erreicht oder überschritten. Neue oder geplante Kampagnen, Transaktions-E-Mails, aktive Automationen und Double-Opt-in-Bestätigungen werden bis zum nächsten Zeitraum blockiert.",
  billingStartingCheckout: "Checkout wird gestartet…",
  billingStatusPastDue: "Überfällig",
  billingStatusReadOnly: "Nur Lesen",
  billingStepperDecreaseAria: "{label} verringern",
  billingStepperIncreaseAria: "{label} erhöhen",
  billingSwitchAnnualAction: "Auf jährlich wechseln (2 Monate gratis)",
  billingTabPlanAndBilling: "Tarif & Abrechnung",
  billingTrialPlanName: "14 Tage kostenlos testen",
  billingTwoFactorDefaultDetail:
    "Dieses Abrechnungskonto enthält eine Organisation, die Zwei-Faktor-Authentifizierung erfordert. Richte 2FA für dein Konto ein, um fortzufahren.",
  billingTwoFactorRequiredBy: "Erforderlich durch {organization}. {detail}",
  billingUpdatedTotalLabel: "Neuer Gesamtbetrag",
  billingUsageByOrgTitle: "Nutzung nach Organisation",
  billingViewCampaignReportsAction: "Kampagnenberichte",
  billingViewPastInvoicesAction: "Frühere Rechnungen",
  billingViewSuppressionsAction: "Sperrliste ansehen",
  billingVolumeDesc:
    "Jeder Zusatzblock ergänzt 10.000.000 E-Mails/Monat für 150 $/Monat (1.500 $/Jahr), anteilig über Creem berechnet.",
  billingVolumeErrorFallback:
    "Mailquilt konnte die Volumenblöcke nicht aktualisieren. Prüfe deine Verbindung und versuche es erneut.",
  billingVolumeLabel: "Zusätzliche 10-Mio.-Blöcke",
  billingVolumeSaveAction: "Sendevolumen speichern",
  billingVolumeStepperDescUnverified:
    "Für +10-Mio.-Blöcke ist eine Hochvolumen-Freigabe erforderlich. Setze den Wert auf 0, um bestehende Blöcke zu entfernen.",
  billingVolumeStepperDescVerified:
    "Anzahl zusätzlicher 10-Mio.-Blöcke über dein Kontingent von {base} hinaus.",
  billingVolumeTitle: "Zusätzliches Sendevolumen (+10-Mio.-Blöcke)",
  billingVolumeUpdatedToastTitle: "Sendevolumen aktualisiert",
  billingWhenTrialEndsTitle: "Nach der Testphase",
  brandKitAccentColorLabel: "Akzentfarbe",
  brandKitAddLink: "Link hinzufügen",
  brandKitBackgroundColorLabel: "Hintergrundfarbe",
  brandKitFontStackLabel: "E-Mail-Schriftart",
  brandKitFooterLineLabel: "Marken-Fußzeile (optional)",
  brandKitGuardrailsAbout:
    "Prüft visuelle E-Mails vor dem Versand gegen deine gespeicherten Farben und Schriftarten mit 1-Klick-Korrekturen.",
  brandKitGuardrailsTitle: "Markenrichtlinien",
  brandKitIdentityAbout:
    "Wird automatisch als Standard in Markdown-E-Mails und visuellen Vorlagen genutzt. Farben als 6-stelliger Hex-Wert, Links mit https://.",
  brandKitIdentityTitle: "Markenidentität",
  brandKitLogoUrlLabel: "Logo-URL (optional)",
  brandKitPreviewTitle: "Live-Vorschau",
  brandKitPrimaryColorLabel: "Primärfarbe",
  brandKitRemoveLink: "Link entfernen",
  brandKitResetDefaults: "Standardwerte",
  brandKitSocialLinksLabel: "Social-Links ({count}/{max})",
  brandKitTextColorLabel: "Textfarbe",
  cloneAutomationAction: "Automation klonen",
  cloneAutomationBusy: "Automation wird geklont…",
  cloneAutomationDesc:
    "Erstelle einen Entwurf dieser Automation in einer anderen Organisation, die du verwaltest.",
  cloneAutomationHelper:
    "Wird als Entwurf ohne aktive Durchläufe geklont. Passende Listen, Tags und Felder werden automatisch zugeordnet; Bilder werden in die Zielorganisation kopiert.",
  cloneChipAdminRequired: "Admin erforderlich",
  cloneChipDifferentAccount: "Anderes Konto",
  cloneChipNotEligible: "Nicht berechtigt",
  cloneCopiedHeading: "In Ziel kopiert ({count})",
  cloneDestinationCount: "{count} Organisationen",
  cloneDestinationFilteredCount: "{filtered} von {total}",
  cloneDestinationLabel: "Zielorganisation",
  cloneDestinationListAria: "Zielorganisationen",
  cloneDoneAutomationAttention:
    "„{name}“ wurde als Entwurf ohne aktive Durchläufe gespeichert. Prüfe die folgenden Punkte vor der Aktivierung.",
  cloneDoneAutomationClean:
    "„{name}“ wurde als Entwurf ohne aktive Durchläufe gespeichert. Keine Verweise erfordern Aufmerksamkeit.",
  cloneDoneSegmentAttention:
    "„{name}“ wurde nach {organization} kopiert. Prüfe die folgenden Regeln, bevor du es in einer Kampagne nutzt.",
  cloneDoneSegmentClean:
    "„{name}“ wurde kopiert und ist einsatzbereit. Keine Verweise erfordern Aufmerksamkeit.",
  cloneDoneTemplateAttention:
    "„{name}“ wurde als Vorlagen-Entwurf gespeichert. Prüfe die folgenden Punkte vor der Veröffentlichung.",
  cloneDoneTemplateClean:
    "„{name}“ wurde als Vorlagen-Entwurf gespeichert und kann bearbeitet werden. Keine Verweise erfordern Aufmerksamkeit.",
  cloneEmptyDescription:
    "Du brauchst eine Admin- oder Eigentümer-Rolle in mindestens einer weiteren Organisation, um dorthin zu klonen. Erstelle eine weitere Organisation oder bitte einen Eigentümer, deine Rolle anzupassen.",
  cloneEmptyTitle: "Keine geeigneten Zielorganisationen",
  cloneErrorFallback:
    "Mailquilt konnte diesen Eintrag gerade nicht klonen. Prüfe deine Verbindung und versuche es erneut.",
  cloneErrorNotFound:
    "{target} ist nicht mehr erreichbar. Wähle eine andere Organisation.",
  cloneErrorReadOnly:
    "{target} ist aufgrund des Abrechnungsstatus schreibgeschützt. Aktualisiere zuerst die Abrechnung.",
  cloneErrorRole:
    "Deine Rolle in {target} hat sich geändert. Zum Klonen sind Admin- oder Eigentümer-Rechte erforderlich.",
  cloneErrorStorage:
    "Der Bildspeicher ist vorübergehend nicht verfügbar. Versuche es gleich noch einmal.",
  cloneErrorSuspended:
    "{target} ist gesperrt und kann keine geklonten Elemente empfangen.",
  cloneErrorTwoFactor:
    "{target} erfordert Zwei-Faktor-Authentifizierung. Richte zuerst 2FA für dein Konto ein.",
  cloneFilterAria: "Organisationen filtern",
  cloneFilterPlaceholder: "Organisationen filtern…",
  cloneMatchedAutoHeading: "Automatisch zugeordnet ({count})",
  cloneNeedsAttentionHeading: "Prüfung erforderlich ({count})",
  cloneNoFilterMatches: "Keine Organisation entspricht deinem Filter.",
  cloneOpenInOrgAction: "In {organization} öffnen",
  cloneSegmentAction: "Segment klonen",
  cloneSegmentBusy: "Segment wird geklont…",
  cloneSegmentDesc:
    "Erstelle eine Kopie dieses Segments in einer anderen Organisation, die du verwaltest.",
  cloneSegmentHelper:
    "Passende Listen, Tags und benutzerdefinierte Felder werden automatisch zugeordnet. Nicht gefundene Regeln werden für die Prüfung zurückgesetzt.",
  cloneStatusCopied: "Kopiert",
  cloneStatusPreserved: "Beibehalten",
  cloneStatusRemapped: "Zugeordnet",
  cloneStayHereAction: "Hier bleiben",
  cloneTemplateAction: "Vorlage klonen",
  cloneTemplateBusy: "Vorlage wird geklont…",
  cloneTemplateDesc:
    "Erstelle einen Entwurf dieser Vorlage in einer anderen Organisation, die du verwaltest.",
  cloneTemplateHelper:
    "Wird als unveröffentlichter Entwurf geklont. Gesperrte Markenbereiche bleiben erhalten und interne Bilder werden in die Zielorganisation kopiert.",
  cloneTitleDone: "Nach {organization} geklont",
  cloneTitleFallback: "In andere Organisation klonen",
  cloneTitleItem: "„{name}“ klonen",
  cloneUnsavedNotice:
    "Klont die zuletzt gespeicherte Version. Speichere zuerst, um ungesicherte Änderungen einzuschließen.",
  cloudflareAddCnameVerifyAction: "CNAME hinzufügen & prüfen",
  cloudflareBadgeAlreadySet: "Bereits gesetzt",
  cloudflareBadgeCreate: "Erstellen (nur DNS)",
  cloudflareBadgeSkip: "Überspringen",
  cloudflareCheckDnsNowAction: "DNS jetzt prüfen",
  cloudflareClearPreviewAction: "Vorschau leeren",
  cloudflareCnameAddedToastDesc:
    "CNAME in {zone} hinzugefügt. Mailquilt prüft DNS automatisch erneut.",
  cloudflareCnameAddedToastTitle: "CNAME zu Cloudflare hinzugefügt",
  cloudflareCnameDialogDesc:
    "Füge den CNAME-Eintrag für {domain} mit einem Einmal-Token hinzu. Mailquilt speichert dieses Token nie, setzt den Eintrag auf Nur DNS und überschreibt keine vorhandenen Konflikte.",
  cloudflareCreateTokenLink: "Einmal-Token in Cloudflare erstellen",
  cloudflareDnsAddRecordMany: "{count} Einträge hinzufügen",
  cloudflareDnsAddRecordOne: "1 Eintrag hinzufügen",
  cloudflareDnsDialogDescNonSes:
    "Füge den DMARC-Eintrag von Mailquilt für {domain} mit einem Einmal-Token zu Cloudflare hinzu. Mailquilt speichert dieses Token nie, setzt alle Einträge auf Nur DNS und überschreibt nichts Vorhandenes; kopiere DKIM-Schlüssel deines Anbieters separat.",
  cloudflareDnsDialogDescSes:
    "Füge fehlende DNS-Einträge für {domain} mit einem Einmal-Token zu Cloudflare hinzu. Mailquilt speichert dieses Token nie, setzt alle Einträge auf Nur DNS und überschreibt keine bestehenden DMARC-, SPF- oder Apex-MX-Einträge.",
  cloudflareDnsDialogTitle: "Einträge zu Cloudflare hinzufügen",
  cloudflareDnsDmarcLegend:
    "DMARC-Richtlinie (beim Erstellen eines neuen Eintrags)",
  cloudflareDnsDmarcNoneDesc:
    "v=DMARC1; p=none. Sicherer Start, der reguläre Büro-E-Mails nicht in Quarantäne verschiebt.",
  cloudflareDnsDmarcNoneLabel: "Nur beobachten (empfohlener sicherer Start)",
  cloudflareDnsDmarcQuarantineDesc:
    "v=DMARC1; p=quarantine. Weist Postfächer an, fehlerhafte E-Mails als Spam einzuordnen.",
  cloudflareDnsDmarcQuarantineLabel: "Fehlerhafte E-Mails in Quarantäne",
  cloudflareDnsDomainNotFound: "Diese Domain existiert nicht mehr.",
  cloudflareDnsNoChangesToastDesc:
    "In {zone} waren keine neuen Einträge nötig.",
  cloudflareDnsNoChangesToastTitle: "Keine DNS-Änderungen nötig",
  cloudflareDnsPlannedChangesZone: "Geplante Änderungen für Zone {zone}",
  cloudflareDnsPriority: "Priorität {priority}",
  cloudflareDnsRecheckAction: "DNS erneut prüfen",
  cloudflareDnsUpdatedToastDescMany:
    "{count} DNS-Einträge zu {zone} hinzugefügt und {domain} erneut geprüft.",
  cloudflareDnsUpdatedToastDescOne:
    "1 DNS-Eintrag zu {zone} hinzugefügt und {domain} erneut geprüft.",
  cloudflareDnsUpdatedToastTitle: "Cloudflare-DNS aktualisiert",
  cloudflareErrorFallback:
    "Mailquilt konnte Cloudflare DNS nicht erreichen. Prüfe das Token und versuche es erneut.",
  cloudflareErrorInsufficientRole:
    "Nur Eigentümer oder Admins der Organisation können Cloudflare DNS aktualisieren.",
  cloudflareErrorPublicPagesRequired:
    "Speichere zuerst eine Domain für öffentliche Seiten und versuche es erneut.",
  cloudflareErrorTrackingRequired:
    "Speichere zuerst eine Tracking-Domain und versuche es erneut.",
  cloudflareNoChangesToastDesc:
    "In {zone} wurden keine neuen Einträge angelegt.",
  cloudflareNoChangesToastTitle: "Keine DNS-Änderungen vorgenommen",
  cloudflareOpensNewTabSr: " (öffnet in neuem Tab)",
  cloudflarePlannedChangeZone: "Geplante Änderung für Zone {zone}",
  cloudflarePreviewChangesAction: "Änderungen prüfen",
  cloudflareRequestFailedTitle: "Cloudflare-DNS-Anfrage fehlgeschlagen",
  cloudflareTargetPrefix: "Ziel: ",
  cloudflareTokenHelp:
    "Wählt Zone Read und DNS Edit vor. Du kannst das Token danach direkt in Cloudflare widerrufen.",
  cloudflareTokenLabel: "Einmaliges Cloudflare-API-Token",
  cloudflareTokenPlaceholder: "Token einfügen",
  cloudflareTokenRequiredError: "Füge ein einmaliges Cloudflare-API-Token ein.",
  cloudflareTokenShowLabel: "Token anzeigen",
  cloudflareTrackingVerifiedToast: "Tracking-Domain verifiziert",
  consentAdminManaged: "Von Admin verwaltet",
  consentCopiedSecretToast: "Signaturgeheimnis kopiert",
  consentCopiedUrlToast: "Widerrufs-Endpunkt-URL kopiert",
  consentCopySecretAction: "Geheimnis kopieren",
  consentCopySecretFailed:
    "Signaturgeheimnis konnte nicht kopiert werden. Markiere es manuell.",
  consentCopyUrlFailed:
    "URL konnte nicht kopiert werden. Markiere sie manuell.",
  consentCopyUrlLabel: "URL kopieren",
  consentEndpointHelp:
    "Akzeptiert mit HMAC-SHA256 signierte Anfragen (x-mailquilt-signature und x-mailquilt-timestamp) oder einen API-Schlüssel mit contacts:write.",
  consentEndpointLabel: "Consent-Manager-Widerrufsendpunkt",
  consentLoadFailedTitle: "Status des Signaturgeheimnisses nicht geladen",
  consentLoadingStatusAria: "Status des Consent-Manager-Webhooks wird geladen",
  consentLoadingStatusText: "Status des Signaturgeheimnisses wird geladen…",
  consentNewSecretNote:
    "Kopiere dieses Signaturgeheimnis jetzt. Mailquilt zeigt es nicht erneut an.",
  consentNewSecretTitle: "Neues Consent-Manager-Signaturgeheimnis",
  consentReadOnlyNote:
    "Nur Eigentümer und Admins der Organisation können das Consent-Manager-Signaturgeheimnis einsehen oder rotieren.",
  consentRotateAction: "Geheimnis rotieren",
  consentRotateDialogDesc:
    "Beim Rotieren wird sofort ein neues Signaturgeheimnis erzeugt. Jeder Consent Manager mit dem alten Geheimnis erhält bis zur Aktualisierung 401.",
  consentRotateDialogTitle: "Consent-Manager-Signaturgeheimnis rotieren?",
  consentRotateErrorFallback:
    "Mailquilt konnte das Signaturgeheimnis nicht rotieren. Prüfe deine Verbindung und versuche es erneut.",
  consentRotateErrorRole:
    "Nur Eigentümer oder Admins der Organisation können das Consent-Manager-Signaturgeheimnis rotieren.",
  consentRotatedToast: "Consent-Manager-Signaturgeheimnis rotiert",
  consentRotating: "Wird rotiert…",
  consentSecretSetSr: "Consent-Manager-Signaturgeheimnis gesetzt ({prefix})",
  consentSigningSecretHelp:
    "Geheimnisse werden verschlüsselt gespeichert und nur einmal beim Rotieren angezeigt.",
  consentSigningSecretLabel: "Signaturgeheimnis",
  consentWebhookLabel: "Consent-Manager-Webhook",
  domainsAddAction: "Domain hinzufügen",
  domainsAddPageDescription:
    "Mailquilt zeigt dir die benötigten DNS-Einträge und prüft sie direkt nach dem Hinzufügen.",
  domainsAddPageTitle: "Domain hinzufügen",
  domainsAddSectionDkimTitle: "DKIM-Selektoren",
  domainsAddSectionDomainTitle: "Domain",
  domainsAdminRequiredTitle: "Admin-Zugriff erforderlich",
  domainsCheckNow: "Jetzt prüfen",
  domainsChecking: "Wird geprüft…",
  domainsColActions: "Aktionen",
  domainsColDomain: "Domain",
  domainsColLastChecked: "Zuletzt geprüft",
  domainsColStatus: "Status",
  domainsEditAddSelectorAction: "Weiteren Selektor hinzufügen",
  domainsEditDescription:
    "Aktualisiere DKIM-Selektoren oder Return-Path für {domain}. Beim Speichern wird die letzte Prüfung zurückgesetzt und DNS neu geprüft.",
  domainsEditDuplicateSelectorError: "Gib jeden Selektor nur einmal ein.",
  domainsEditErrorFallback:
    "Mailquilt konnte {domain} nicht aktualisieren. Prüfe deine Verbindung und versuche es erneut.",
  domainsEditErrorRole:
    "Nur Eigentümer oder Admins der Organisation können eine Domain bearbeiten.",
  domainsEditMaxSelectorsNote:
    "Eine Domain kann bis zu {max} Selektoren haben.",
  domainsEditRemoveSelectorAria: "Selektor {index} entfernen",
  domainsEditReturnPathHelp: "Leer lassen, um den Return-Path zu entfernen.",
  domainsEditReturnPathLabel: "Return-Path-Domain (optional)",
  domainsEditSelectorHelp: "Nur der Teil vor ._domainkey. {examples}",
  domainsEditSelectorLabel: "Selektor {index}",
  domainsEditTitle: "{domain} bearbeiten",
  domainsEditTooLongError:
    "Diese Domain und ihre Selektoren sind zu lang für eine DNS-Abfrage.",
  domainsEditUpdatedRecheckedDesc: "DNS-Einträge wurden erneut geprüft.",
  domainsEditUpdatedRetryDesc:
    "Änderungen gespeichert. Öffne die Domain, um die DNS-Prüfung zu wiederholen.",
  domainsEditUpdatedToastTitle: "{domain} aktualisiert",
  domainsEmptyDescriptionAdmin:
    "Füge die Absender-Domain deiner Kampagnen hinzu, z. B. aus news@deinemarke.de. Mailquilt zeigt die benötigten DNS-Einträge und prüft sie.",
  domainsEmptyDescriptionMember:
    "Bitte einen Admin oder Eigentümer der Organisation, die Absender-Domain hinzuzufügen.",
  domainsEmptyTitle: "Noch keine Domains",
  domainsGoToDomains: "Zu den Domains",
  domainsLoadFailed: "Domains konnten nicht geladen werden",
  domainsLoading: "Domains werden geladen",
  domainsMenuEditAction: "Domain bearbeiten",
  domainsMenuMoreAria: "Mehr für {domain}",
  domainsNeverChecked: "Nie",
  domainsNotFoundError:
    "{domain} existiert nicht mehr. Möglicherweise wurde sie entfernt.",
  domainsPageDescription:
    "Kampagnen werden nur von Adressen einer Domain hier mit gültigem DKIM und DMARC gesendet. Mailquilt prüft vor jedem Versand erneut.",
  domainsPageTitle: "Domains",
  domainsReadGuide: "Anleitung lesen",
  domainsRemoveAction: "Domain entfernen",
  domainsRemoveDescription:
    "Kampagnen von Adressen unter {domain} können nicht gesendet oder planmäßig gestartet werden, bis die Domain wieder hinzugefügt wird. Ihre DNS-Einträge bleiben unverändert.",
  domainsRemoveErrorFallback:
    "Mailquilt konnte das Entfernen von {domain} nicht bestätigen. Versuche es erneut.",
  domainsRemoveErrorRole:
    "Nur Eigentümer oder Admins der Organisation können eine Domain entfernen.",
  domainsRemoveTitle: "{domain} entfernen?",
  domainsRemovedToast: "{domain} entfernt",
  domainsStatusBlocked: "Versand noch blockiert",
  domainsStatusChecking: "DNS-Einträge werden geprüft…",
  domainsStatusReady: "Bereit",
  domainsStatusUnchecked: "Noch nicht geprüft",
  domainsStatusWarningMany: "Bereit, mit {count} Hinweisen",
  domainsStatusWarningOne: "Bereit, mit 1 Hinweis",
  incomingWebhooksAbout:
    "Empfange signierte JSON-Webhooks, um Kontakte anzulegen, zu Listen hinzuzufügen, Tags zu setzen oder Events zu erfassen.",
  incomingWebhooksAddAction: "Webhook hinzufügen",
  incomingWebhooksEmptyDescription:
    "Verbinde Typeform, Tally, Cal.com, Calendly oder beliebige Apps mit signiertem JSON, um Kontakte und Events zu empfangen.",
  incomingWebhooksEmptyTitle: "Noch keine eingehenden Webhooks",
  incomingWebhooksLoadFailed:
    "Eingehende Webhooks konnten nicht geladen werden",
  incomingWebhooksLoading: "Eingehende Webhooks werden geladen",
  incomingWebhooksRestrictedDescription:
    "Nur Eigentümer und Admins der Organisation können eingehende Webhooks anzeigen oder verwalten.",
  incomingWebhooksRestrictedTitle: "Eingehende Webhooks eingeschränkt",
  instanceAccountEmailsTitle: "Konto-E-Mails",
  instanceAdminReadyTitle: "Dein Admin-Konto ist bereit",
  instanceBillingAccountsAbout:
    "Gehostete Abrechnungskonten dieser Instanz. Vergib kostenlosen Beta-Zugang, setze Beta-Limits oder gib Volumen über 10 Mio. E-Mails/Monat frei.",
  instanceBillingAccountsTitle: "Abrechnungskonten",
  instanceContinueToHome: "Weiter zu Start",
  instanceGoToHome: "Zu Start",
  instanceLoadFailed: "Instanzeinstellungen konnten nicht geladen werden",
  instanceLoading: "Instanzeinstellungen werden geladen",
  instanceNotAdminDescription:
    "Nur die Person, die diese Mailquilt-Instanz betreibt, kann diese Einstellungen sehen oder ändern.",
  instanceOrgsClearFilters: "Filter zurücksetzen",
  instanceOrgsFilterStatusLabel: "Organisationen nach Status filtern",
  instanceOrgsNoMatchesDescription:
    "Keine Organisation entspricht deiner Suche oder dem Statusfilter.",
  instanceOrgsNoMatchesTitle: "Keine passenden Organisationen",
  instanceOrgsSearchLabel: "Organisationen durchsuchen",
  instanceOrgsSearchPlaceholder: "Nach Name, org_-ID oder Tracking-Domain",
  instanceOrgsSuspendAction: "Sperren",
  instanceOrgsSuspendedChip: "Gesperrt",
  instanceOrgsTitle: "Organisationen",
  instanceOrgsUnsuspendAction: "Entsperren",
  instanceOrgsUnsuspending: "Wird entsperrt…",
  instancePageDescription:
    "Gilt für alle auf dieser Mailquilt-Instanz. Nur du als Admin kannst diese Seite sehen.",
  instancePageTitle: "Instanzeinstellungen",
  instanceReadinessAbout:
    "Betriebsprüfungen für diese selbst gehostete Instanz.",
  instanceReadinessEnabled: "Aktiv",
  instanceReadinessNotSet: "Nicht gesetzt",
  instanceReadinessOptional: "Optional",
  instanceReadinessReady: "Bereit",
  instanceReadinessReminder: "Hinweis",
  instanceReadinessSyncNeeded: "Sync nötig",
  instanceReadinessTemplateUploads: "Vorlagen-Bilduploads",
  instanceReadinessTitle: "Instanz-Bereitschaft",
  instanceSaveProvider: "Anbieter speichern",
  instanceSendTestEmail: "Test-E-Mail senden",
  instanceSignUpAbout:
    "Jeder mit Konto kann sich anmelden. Hier legst du fest, wer ein Konto erstellen darf.",
  instanceSignUpInviteOnly: "Nur per Einladung",
  instanceSignUpInviteOnlyDesc:
    "Nur von einem Organisationseigentümer eingeladene Personen können ein Konto erstellen.",
  instanceSignUpOpen: "Jeder mit der Adresse",
  instanceSignUpOpenDesc:
    "Jeder mit Zugriff auf {host} kann ein Konto und eigene Organisationen erstellen.",
  instanceSignUpTitle: "Wer darf sich registrieren",
  instanceTelemetryAbout:
    "Anonyme serverseitige Zählwerte, Funktionsnutzung und Anbietertypen helfen bei der Weiterentwicklung von Mailquilt.",
  instanceTelemetrySwitchLabel: "Anonyme Nutzungstelemetrie senden",
  instanceTelemetryTitle: "Nutzungstelemetrie",
  mcpAgentsTitle: "MCP & Agenten",
  mcpApprovalsTitle: "Ausstehende Freigaben",
  mcpClientsTitle: "Verbundene MCP-Clients",
  mcpEndpointLabel: "Remote-MCP-Endpunkt",
  membersActiveHeading: "Aktive Mitglieder ({count})",
  membersInviteAction: "Mitglied einladen",
  membersLoadFailed: "Mitglieder konnten nicht geladen werden",
  membersLoading: "Mitglieder werden geladen",
  membersPendingEmptyDescription:
    "Gesendete Einladungen erscheinen hier, bis sie angenommen werden oder ablaufen.",
  membersPendingEmptyTitle: "Keine ausstehenden Einladungen",
  membersPendingHeading: "Ausstehende Einladungen",
  membersPendingLoadFailed:
    "Ausstehende Einladungen konnten nicht geladen werden",
  membersPendingLoading: "Einladungen werden geladen",
  orgBackToCampaign: "Zurück zur Kampagne",
  orgCreateAction: "Organisation erstellen",
  orgCreateBillingAvailable:
    "{count} von {limit} {orgNoun} genutzt ({remaining} verbleibend {scope}).",
  orgCreateBillingLimitReached:
    "Du nutzt {count} von {limit} {orgNoun} {scope}. {nextStep}",
  orgCreateBusy: "Wird erstellt…",
  orgCreateErrorFallback:
    "Mailquilt konnte die Organisation nicht erstellen. Prüfe deine Verbindung und versuche es erneut.",
  orgCreateGoalClientBrandsDesc: "Eigene Organisation je Marke.",
  orgCreateGoalClientBrandsLabel: "Kundenmarken",
  orgCreateGoalLegend: "Womit möchtest du starten? (optional)",
  orgCreateGoalMigrateDesc: "Kontakte aus einem anderen Tool übernehmen.",
  orgCreateGoalMigrateLabel: "Liste migrieren",
  orgCreateGoalNewsletterDesc: "Regelmäßige Ausgaben an Leser senden.",
  orgCreateGoalNewsletterLabel: "Newsletter starten",
  orgCreateGoalOptional: "(optional)",
  orgCreateGoalPrompt: "Womit möchtest du starten?",
  orgCreateGoalTransactionalDesc:
    "Belege, Passwort-Resets und Hinweise per API senden.",
  orgCreateGoalTransactionalLabel: "Transaktions-API",
  orgCreateHeardAboutHint: "Optional. Hilft uns bei der Weiterentwicklung.",
  orgCreateHeardAboutLabel: "Wie hast du von Mailquilt erfahren?",
  orgCreateHeardAboutPlaceholder: "ChatGPT, Google, GitHub oder Empfehlung",
  orgCreateNameHint: "Meist der Name der Marke oder des Newsletters.",
  orgCreateNextStepOpenExtra:
    "Öffne Abrechnung, um weitere Organisationen hinzuzufügen.",
  orgCreateNextStepOpenPaid:
    "Öffne Abrechnung, um für weitere Organisationen einen Tarif zu wählen.",
  orgCreateNextStepOpenUpgrade:
    "Öffne Abrechnung, um für weitere Organisationen upzugraden.",
  orgCreateNextStepOpenUpgradeOrExtra:
    "Öffne Abrechnung, um upzugraden oder weitere Organisationen hinzuzufügen.",
  orgCreateNextStepSupportExtra:
    "Kontaktiere den Support, um weitere Organisationen hinzuzufügen.",
  orgCreateNextStepSupportUpgrade:
    "Kontaktiere den Support, um deinen Tarif oder dein Limit anzupassen.",
  orgCreateNextStepSwitchExtra:
    "{switchPhrase}, um weitere Organisationen hinzuzufügen.",
  orgCreateNextStepSwitchPaid:
    "{switchPhrase}, um für weitere Organisationen einen Tarif zu wählen.",
  orgCreateNextStepSwitchUpgrade:
    "{switchPhrase}, um für weitere Organisationen upzugraden.",
  orgCreateNextStepSwitchUpgradeOrExtra:
    "{switchPhrase}, um upzugraden oder weitere Organisationen hinzuzufügen.",
  orgCreateNoticeNextStepAgencyOpen:
    "Füge unter Abrechnung weitere Organisationen hinzu, um eine neue anzulegen.",
  orgCreateNoticeNextStepBetaOpen:
    "Wähle unter Abrechnung einen kostenpflichtigen Tarif, um mehr anzulegen.",
  orgCreateNoticeNextStepBetaSupport:
    "Kontaktiere den Support, um dein Tariflimit anzupassen.",
  orgCreateNoticeNextStepBetaSwitch:
    "{switchPhrase}, um einen kostenpflichtigen Tarif zu wählen.",
  orgCreateNoticeNextStepUpgradeOpen:
    "Upgrade deinen Tarif unter Abrechnung, um mehr anzulegen.",
  orgCreateOpenBillingAction: "Abrechnung öffnen",
  orgCreateReadOnlyOpenError:
    "Dein Abrechnungskonto ist schreibgeschützt, daher kannst du gerade keine neue Organisation anlegen. Öffne Abrechnung, um einen Tarif zu wählen oder zu reaktivieren.",
  orgCreateReadOnlyOpenNotice:
    "Dein Abrechnungskonto ist schreibgeschützt, daher kannst du erst wieder eine neue Organisation anlegen, wenn du einen Tarif wählst oder reaktivierst.",
  orgCreateReadOnlySupport:
    "Dein Abrechnungskonto ist schreibgeschützt, daher kannst du gerade keine neue Organisation anlegen. Kontaktiere den Support, um einen Tarif zu wählen oder zu reaktivieren.",
  orgCreateReadOnlySwitch:
    "Dein Abrechnungskonto ist schreibgeschützt, daher kannst du gerade keine neue Organisation anlegen. {switchPhrase}, um einen Tarif zu wählen oder zu reaktivieren.",
  orgCreateScopeBetaAvail: "in deinem Beta-Zugang",
  orgCreateScopeBetaLimit: "in deinem Beta-Zugang enthalten",
  orgCreateScopePlan: "in deinem {plan}-Tarif",
  orgCreateScopeTrialAvail: "in deiner Testphase",
  orgCreateScopeTrialLimit: "in deiner Testphase enthalten",
  orgCreateSwitchBillingGeneric: "Organisation wechseln & Abrechnung öffnen",
  orgCreateSwitchBillingNamed: "Zu {organization} wechseln & Abrechnung öffnen",
  orgCreateSwitchPhraseGeneric:
    "Wechsle zu einer Organisation deines eigenen Abrechnungskontos und öffne Abrechnung",
  orgCreateSwitchPhraseNamed: "Wechsle zu {organization} und öffne Abrechnung",
  orgDeleteAction: "Organisation löschen",
  orgDeleteTitle: "Organisation löschen",
  orgDeleteWarning:
    "Dies kann nicht rückgängig gemacht werden. Alle Eigentümer werden per E-Mail über die Löschung benachrichtigt.",
  orgNameAbout:
    "Wird im Organisationswechsler, in E-Mail-Fußzeilen und in Team-Einladungen angezeigt.",
  orgNameFieldLabel: "Organisationsname",
  orgNameReadOnlyNote:
    "Nur Eigentümer oder Admins der Organisation können den Namen ändern.",
  orgNameTitle: "Organisationsname",
  orgNewDialogDescription:
    "Erstelle eine Organisation je Marke oder Newsletter. Kontakte, Kampagnen und Versandeinstellungen bleiben getrennt.",
  orgNewDialogTitle: "Neue Organisation",
  orgNounMany: "Organisationen",
  orgNounOne: "Organisation",
  orgPageDescription: "Gilt für alle Mitglieder in {organization}",
  orgPageTitle: "Einstellungen",
  orgPostalAbout:
    "Anti-Spam-Gesetze verlangen eine Postanschrift in jeder Marketing-E-Mail, die am Ende jeder Kampagne erscheint.",
  orgPostalDialogDescription:
    "Anti-Spam-Gesetze verlangen eine Postanschrift in jeder Marketing-E-Mail. Zeilenumbrüche werden in der Fußzeile zu Kommas.",
  orgPostalDialogFieldHelp:
    "Straßenadresse, Postfach oder ladungsfähige Anschrift.",
  orgPostalDialogSaveAction: "Postanschrift speichern",
  orgPostalDialogTitle: "Postanschrift hinzufügen",
  orgPostalEmpty: "Noch keine Postanschrift hinterlegt.",
  orgPostalFieldDescription:
    "Straßenadresse, Postfach oder ladungsfähige Anschrift. Zeilenumbrüche werden in der E-Mail zu Kommas.",
  orgPostalFieldLabel: "Postanschrift",
  orgPostalPreviewCaption: "So endet jede Kampagne",
  orgPostalPreviewPlaceholder: "Hier erscheint deine Postanschrift",
  orgPostalReadOnlyNote:
    "Nur Eigentümer oder Admins der Organisation können die Postanschrift ändern.",
  orgPostalSaveErrorFallback:
    "Mailquilt konnte die Postanschrift nicht speichern. Prüfe deine Verbindung und versuche es erneut.",
  orgPostalSavedToast: "Postanschrift gespeichert",
  orgPostalTitle: "Postanschrift",
  orgRecipientAbout:
    "Legt Sprache und Schreibrichtung für E-Mail-Fußzeilen, Bestätigungs-E-Mails sowie öffentliche Abmelde-, Präferenz-, Bestätigungs- und Anmeldeseiten fest. Ergänze optionale Angaben wie ein § 5 DDG Impressum.",
  orgRecipientGrievanceLabel: "Beschwerdestelle / Kontakt-URL (optional)",
  orgRecipientGrievanceReadOnly: "Beschwerdestelle / Kontakt-URL",
  orgRecipientInsertImpressum: "§ 5 DDG Impressum-Vorlage einfügen",
  orgRecipientLegalFooterLabel: "Rechtliche Fußzeile / Impressum",
  orgRecipientLocaleHelper:
    "Gilt für Empfänger-E-Mails und öffentliche Seiten. Ändert nicht die Dashboard-Sprache.",
  orgRecipientLocaleLabel: "Empfängersprache",
  orgRecipientLocaleRtlHelper:
    "Rechts-nach-links-Layout ist für E-Mail-Fußzeilen, Bestätigungs-E-Mails und öffentliche Seiten aktiv.",
  orgRecipientNoLegalFooter: "Keine rechtliche Fußzeile hinterlegt.",
  orgRecipientNotSet: "Nicht festgelegt",
  orgRecipientPrivacyUrlLabel: "Datenschutz-URL (optional)",
  orgRecipientPrivacyUrlReadOnly: "Datenschutz-URL",
  orgRecipientReadOnlyNote:
    "Nur Eigentümer oder Admins der Organisation können Empfängersprache und rechtliche Fußzeile ändern.",
  orgRecipientTitle: "Empfängersprache & rechtliche Fußzeile",
  orgSaving: "Speichert…",
  orgTabAddressChecks: "Adressprüfung",
  orgTabAiAgents: "KI & Agenten",
  orgTabApiKeys: "API-Schlüssel",
  orgTabBrandKit: "Brand-Kit",
  orgTabGeneral: "Allgemein",
  orgTabIncomingWebhooks: "Eingehende Webhooks",
  orgTabMembers: "Mitglieder",
  orgTabOutboundWebhooks: "Ausgehende Webhooks",
  orgTabSecurity: "Sicherheit",
  orgTrackingAbout:
    "Getrackte Links und Öffnungspixel nutzen diese Domain statt der App-Adresse. Auf gehosteten Instanzen für Tracking erforderlich.",
  orgTrackingActionManage: "Verwalten",
  orgTrackingActionSetUp: "Tracking-Domain einrichten",
  orgTrackingActionVerifyDns: "DNS prüfen",
  orgTrackingActionViewDetails: "Details ansehen",
  orgTrackingAwaitingCname: "Wartet auf CNAME",
  orgTrackingDnsMismatch: "DNS-Abweichung",
  orgTrackingNotConfigured: "Nicht eingerichtet",
  orgTrackingTitle: "Tracking-Domain",
  orgTrackingVerified: "Verifiziert",
  orgTransactionalAbout:
    "Lege fest, wie lange Mailquilt gerendertes HTML, Text und Anhänge nach Zustellung für erneutes Senden speichert. Zustell-Metadaten und Bounce-Tracking bleiben immer erhalten.",
  orgTransactionalDayMany: "{count} Tage",
  orgTransactionalDayOne: "{count} Tag",
  orgTransactionalDaysUnit: "Tage",
  orgTransactionalImmediateRedact: "Sofortige Schwärzung bei Zustellung",
  orgTransactionalReadOnlyNote:
    "Nur Eigentümer oder Admins der Organisation können die Aufbewahrungsdauer ändern.",
  orgTransactionalRetentionLabel: "Inhalts-Aufbewahrung (0–365 Tage)",
  orgTransactionalRetentionShort: "Inhalts-Aufbewahrung",
  orgTransactionalTitle: "Transaktions-E-Mails",
  orgTwoFactorGateAccessibleNo2fa: "Weiterhin ohne 2FA zugänglich",
  orgTwoFactorGateAlsoRequire2fa: "Erfordern ebenfalls 2FA",
  orgTwoFactorGateDescription:
    "Diese Organisation erfordert Zwei-Faktor-Authentifizierung per Authenticator-App für Browser-Sitzungen und MCP-OAuth-Freigaben.",
  orgTwoFactorGateLeaveAction: "Organisation verlassen",
  orgTwoFactorGateLeaveDesc:
    "Du verlierst sofort den Zugriff auf {organization}. Ein Eigentümer muss dich erneut einladen, wenn du wieder beitreten möchtest.",
  orgTwoFactorGateLeaveErrorFallback:
    "Mailquilt konnte dich nicht aus dieser Organisation entfernen. Prüfe deine Verbindung und versuche es erneut.",
  orgTwoFactorGateLeaveErrorLastOwner:
    "Du kannst nicht austreten, weil du der letzte Eigentümer oder Inhaber des Abrechnungskontos bist. Richte zuerst 2FA ein, um Eigentum oder Abrechnung zu übertragen.",
  orgTwoFactorGateLeaveTitle: "{organization} verlassen?",
  orgTwoFactorGateLeaving: "Wird verlassen…",
  orgTwoFactorGateLeftToast: "{organization} verlassen",
  orgTwoFactorGateNoOtherOrgs: "Keine weiteren Organisationen in diesem Konto",
  orgTwoFactorGateOtherOrgs: "Weitere Organisationen",
  orgTwoFactorGateSignOut: "Abmelden",
  orgTwoFactorGateSignOutError:
    "Abmeldung fehlgeschlagen. Prüfe deine Verbindung und versuche es erneut.",
  orgTwoFactorGateSignedInAs: "Angemeldet als",
  orgTwoFactorGateStayAction: "In Organisation bleiben",
  orgTwoFactorGateSwitchOrg: "Organisation wechseln",
  orgTwoFactorGateYourStatus: "Dein 2FA-Status",
  orgsUnavailableDescription:
    "In deinem Konto hat sich nichts geändert. Prüfe deine Verbindung und versuche es erneut.",
  orgsUnavailableTitle: "Deine Organisationen konnten nicht geladen werden",
  outboundTabDeliveries: "Ausgehende Zustellungen",
  outboundTabDeliveriesShort: "Zustellungen",
  outboundTabEndpoints: "Endpunkte",
  outboundTabFailed: "Fehlgeschlagene Jobs",
  outboundTabFailedCount: "Fehlgeschlagene Jobs ({count})",
  outboundTabFailedShort: "Fehlgeschl.",
  outboundTabFailedShortCount: "Fehlgeschl. ({count})",
  outboundTabProviders: "Anbieter-Webhooks",
  outboundTabProvidersShort: "Anbieter",
  outboundWebhooksAddAction: "Endpunkt hinzufügen",
  outboundWebhooksEmptyDescription:
    "Sende HMAC-SHA256-signierte HTTPS-Events an deinen Server, Zapier, Make, n8n oder Activepieces bei Änderungen an Kontakten, Kampagnen oder Transaktions-E-Mails.",
  outboundWebhooksEmptyTitle: "Noch keine ausgehenden Webhooks",
  outboundWebhooksLoadFailed:
    "Ausgehende Webhooks konnten nicht geladen werden",
  outboundWebhooksLoading: "Ausgehende Webhooks werden geladen",
  pendingInvitesAcceptAction: "Einladung annehmen",
  pendingInvitesAcceptAria: "Einladung zu {organization} annehmen",
  pendingInvitesCreateHeading: "Oder erstelle deine eigene Organisation",
  pendingInvitesCreateSubtitle:
    "Sie enthält Kontakte, Kampagnen und Versandeinstellungen für eine Marke.",
  pendingInvitesErrorAlreadyMember:
    "Du bist bereits Mitglied dieser Organisation.",
  pendingInvitesErrorExpired:
    "Diese Einladung ist abgelaufen oder wurde widerrufen.",
  pendingInvitesErrorFallback:
    "Mailquilt konnte diese Einladung nicht annehmen. Prüfe deine Verbindung und versuche es erneut.",
  pendingInvitesHeadingManyPrefix: "Du hast {count} Einladungen ",
  pendingInvitesHeadingOnePrefix: "Du hast eine Einladung ",
  pendingInvitesHeadingTone: "offen",
  pendingInvitesJoinErrorTitle: "Beitritt zu {organization} fehlgeschlagen",
  pendingInvitesJoinedToast: "{organization} beigetreten",
  pendingInvitesJoining: "Wird beigetreten…",
  pendingInvitesRoleExpires: "{role}, läuft ab am {date}",
  pendingInvitesSubtitle:
    "Nimm direkt an, um beizutreten, oder erstelle unten deine eigene Organisation.",
  pendingInvitesWelcome: "Willkommen, {firstName}.",
  prefCenterAbout:
    "Steuert Pausieren-Buttons, E-Mail-Frequenzoptionen und Branding auf öffentlichen Empfängerseiten.",
  prefCenterBrandLogoLabel: "Brand-Kit-Logo",
  prefCenterBrandLogoSwitch:
    "Brand-Kit-Logo auf Präferenz-, Abmelde- und Bestätigungsseiten zeigen",
  prefCenterFrequencyLabel: "E-Mail-Frequenzauswahl",
  prefCenterFrequencySwitch:
    "E-Mail-Frequenzauswahl anzeigen (Alle Updates, Wochenübersicht, Monats-Highlights)",
  prefCenterHidden: "Ausgeblendet",
  prefCenterSavedToast: "Präferenzcenter-Einstellungen gespeichert",
  prefCenterShown: "Angezeigt",
  prefCenterSnoozeDays: "{days} Tage",
  prefCenterSnoozePresets: "Pause-Voreinstellungen",
  prefCenterSnoozePresetsHelp:
    "Wähle die temporären Pausenzeiten, die im Präferenzcenter erscheinen.",
  prefCenterSnoozeRequiredError: "Wähle mindestens eine Pausendauer aus.",
  prefCenterTitle: "Präferenzcenter",
  providersBadgeCampaignsDefault: "Kampagnen-Standard",
  providersBadgeDefault: "Standard",
  providersBadgeTransactionalDefault: "Transaktions-Standard",
  providersBadgeTransactionalOnly: "Nur Transaktional",
  providersColActions: "Aktionen",
  providersColName: "Name",
  providersColSecurity: "Sicherheit",
  providersColSendsAs: "Sendet als",
  providersColServer: "Server",
  providersConnectAction: "Anbieter verbinden",
  providersConnectBusy: "Verbindet…",
  providersConnectPageDescription:
    "Prüfe Zugangsdaten, übernimm Domain-Einstellungen automatisch und sende eine Test-E-Mail.",
  providersConnectPageTitle: "Anbieter verbinden",
  providersConnectedCount: "{count} verbunden",
  providersDeleteAction: "Verbindung löschen",
  providersDeleteDescLettermint:
    "{organization} kann darüber nicht mehr senden und das gespeicherte Lettermint-API-Token samt Webhook-Signaturgeheimnis wird gelöscht. Dies kann nicht rückgängig gemacht werden.",
  providersDeleteDescMailgun:
    "{organization} kann darüber nicht mehr senden und der gespeicherte API-Schlüssel samt Webhook-Signaturschlüssel wird gelöscht. Dies kann nicht rückgängig gemacht werden.",
  providersDeleteDescNoSecret:
    "{organization} kann darüber nicht mehr senden. Dies kann nicht rückgängig gemacht werden.",
  providersDeleteDescPostmark:
    "{organization} kann darüber nicht mehr senden und das gespeicherte Server-API-Token samt Webhook-Geheimnis wird gelöscht. Dies kann nicht rückgängig gemacht werden.",
  providersDeleteDescSendgrid:
    "{organization} kann darüber nicht mehr senden und der gespeicherte API-Schlüssel samt Event-Webhook-Prüfschlüssel wird gelöscht. Dies kann nicht rückgängig gemacht werden.",
  providersDeleteDescSesKey:
    "{organization} kann darüber nicht mehr senden und der gespeicherte Zugriffsschlüssel wird gelöscht. Dies kann nicht rückgängig gemacht werden.",
  providersDeleteDescSmtpAuth:
    "{organization} kann darüber nicht mehr senden und der gespeicherte Benutzername samt Passwort wird gelöscht. Dies kann nicht rückgängig gemacht werden.",
  providersDeleteErrorFallback:
    "Mailquilt konnte das Löschen von {name} nicht bestätigen. Versuche es erneut.",
  providersDeleteErrorNotFound:
    "Diese Verbindung existiert nicht mehr. Möglicherweise wurde sie gelöscht.",
  providersDeleteErrorRole:
    "Nur Eigentümer oder Admins der Organisation können eine Anbieterverbindung löschen.",
  providersDeleteTitle: "{name} löschen?",
  providersDeletedToast: "{name} gelöscht",
  providersEditConnectionTitle: "{name} bearbeiten",
  providersEditPageTitle: "Verbindung bearbeiten",
  providersEmptyDescriptionAdmin:
    "Verbinde Amazon SES, Lettermint, Mailgun, Postmark, SendGrid oder deinen SMTP-Server.",
  providersEmptyDescriptionMember:
    "Bitte einen Admin oder Eigentümer, Amazon SES, Lettermint, Mailgun, Postmark, SendGrid oder SMTP zu verbinden.",
  providersEmptyTitle: "Noch kein Anbieter verbunden",
  providersGoToProviders: "Zu den Anbietern",
  providersLoadFailed: "Anbieter konnten nicht geladen werden",
  providersLoading: "Anbieter werden geladen",
  providersMenuBounces: "Bounces & Beschwerden",
  providersMenuMakeCampaignDefault: "Als Standard für Kampagnen festlegen",
  providersMenuMakeTransactionalDefault:
    "Als Standard für Transaktional festlegen",
  providersPageDescription:
    "{organization} versendet über diese Anbieter zu deinen eigenen Konditionen. Mailquilt versendet selbst keine E-Mails.",
  providersPageTitle: "Anbieter",
  providersSendTestAction: "Test senden",
  providersTestAcceptedPrefix: "Sie sollte innerhalb einer Minute bei ",
  providersTestAcceptedSuffix:
    " mit dem Betreff „{subject}“ ankommen. Prüfe andernfalls den Spam-Ordner.",
  providersTestAcceptedTitle: "{name} hat die E-Mail angenommen",
  providersTestCopyMessageId: "Nachrichten-ID kopieren",
  providersTestCredsUnreadableFix:
    "Gib die Zugangsdaten der Verbindung erneut ein und versuche es noch einmal. Es wurde keine E-Mail gesendet.",
  providersTestCredsUnreadableTitle:
    "Mailquilt konnte die gespeicherten Zugangsdaten nicht lesen",
  providersTestDescription:
    "Eine E-Mail über {name} von {email}, damit du die Zustellung prüfen kannst.",
  providersTestDetailServerSaid: "Antwort des Servers",
  providersTestDetailWentWrong: "Was schiefgelaufen ist",
  providersTestMessageIdTrigger: "Nachrichten-ID",
  providersTestNotFoundFix:
    "Jemand hat sie gelöscht. Lade die Seite neu, um deine Verbindungen zu sehen.",
  providersTestNotFoundTitle: "Diese Verbindung existiert nicht mehr",
  providersTestRateLimitedFixMany: "Versuche es in {minutes} Minuten erneut.",
  providersTestRateLimitedFixOne: "Versuche es in 1 Minute erneut.",
  providersTestRateLimitedTitle:
    "Du hast in den letzten {minutes} Minuten bereits {max} Test-E-Mails gesendet",
  providersTestReadOnlyFix:
    "Öffne Abrechnung, um einen Tarif zu wählen oder zu reaktivieren, und sende dann erneut eine Test-E-Mail.",
  providersTestReadOnlyTitle: "Diese Organisation ist schreibgeschützt",
  providersTestRoleFix:
    "Bitte einen Admin oder Eigentümer der Organisation, Test-E-Mails über diesen Anbieter zu senden.",
  providersTestRoleTitle:
    "Nur Eigentümer oder Admins der Organisation können Test-E-Mails senden",
  providersTestSendAction: "Senden",
  providersTestSendAgainAction: "Erneut senden",
  providersTestSendToLabel: "Senden an",
  providersTestServerUnreachableFix:
    "Prüfe deine Verbindung und versuche es erneut.",
  providersTestServerUnreachableTitle:
    "Mailquilt konnte den Server nicht erreichen",
  providersTestSignedOutFix:
    "Melde dich erneut an und versuche es noch einmal.",
  providersTestSignedOutTitle: "Du wurdest abgemeldet",
  providersTestSuspendedFix:
    "Kontaktiere deinen Instanz-Administrator, um die Sperre vor dem Senden von Test-E-Mails aufzuheben.",
  providersTestSuspendedTitle: "Der Versand dieser Organisation ist gesperrt",
  providersTestTitle: "Test-E-Mail senden",
  publicPagesDomainAddCloudflare: "CNAME zu Cloudflare hinzufügen",
  publicPagesDomainAddCnameHelp:
    "Füge diesen CNAME-Eintrag bei {provider} hinzu. Bis zur Verifizierung nutzen Empfänger-Links weiterhin die Standard-URL von Mailquilt.",
  publicPagesDomainChangeAction: "Ändern",
  publicPagesDomainChangeDomainAction: "Domain ändern",
  publicPagesDomainCheckedInline: " Geprüft {when}.",
  publicPagesDomainCheckedRecheckNote:
    "Geprüft {when}. Prüft jede Minute erneut, solange diese Seite geöffnet ist.",
  publicPagesDomainCheckedSuffix: ". Geprüft {when}.",
  publicPagesDomainCheckingDns: "DNS-Einträge werden geprüft…",
  publicPagesDomainCloudflareHintPrefix:
    "Nutzt du Cloudflare? Stelle den Proxy-Status auf ",
  publicPagesDomainCloudflareHintStrong: "Nur DNS (graue Wolke)",
  publicPagesDomainCloudflareHintSuffix:
    ", damit Mailquilt den CNAME prüfen und HTTPS bereitstellen kann.",
  publicPagesDomainCnameNameLabel: "CNAME-Name",
  publicPagesDomainCnamePointsTo: "CNAME verweist auf ",
  publicPagesDomainCnameTargetLabel: "CNAME-Ziel",
  publicPagesDomainDescription:
    "Stelle Anmeldeformulare, Präferenzcenter, Abmelde-, Bestätigungs- und Webarchivseiten über deine eigene Subdomain bereit.",
  publicPagesDomainDnsCheckFailedTitle: "DNS-Prüfung fehlgeschlagen",
  publicPagesDomainExpectedCnameTarget: "Erwartetes CNAME-Ziel: ",
  publicPagesDomainFieldHelpDistinct:
    "Verwende eine eigene Subdomain, die sich von deiner Tracking-Domain ({trackingDomain}) unterscheidet.",
  publicPagesDomainFieldHelpNoTracking:
    "Verwende eine dedizierte Subdomain wie pages.deinedomain.de. Verwende nicht deine Hauptdomain oder einen Hostnamen, der bereits eine Website ausliefert.",
  publicPagesDomainFieldHelpPointPrefix:
    "Leite die neue Subdomain nach dem Speichern auf ",
  publicPagesDomainFieldHelpPointSuffix: " weiter.",
  publicPagesDomainFieldLabel: "Domain für öffentliche Seiten",
  publicPagesDomainLoadFailed:
    "Einstellungen für die Domain öffentlicher Seiten konnten nicht geladen werden",
  publicPagesDomainLoading: "Domain für öffentliche Seiten wird geladen",
  publicPagesDomainMatchesTrackingError:
    "Die Domain für öffentliche Seiten muss sich von deiner Tracking-Domain unterscheiden. Wähle eine andere Subdomain.",
  publicPagesDomainMemberEmpty:
    "Keine Domain für öffentliche Seiten eingerichtet",
  publicPagesDomainMemberPendingHelp:
    "Öffentliche Seiten laufen weiter über die Standard-URL von Mailquilt, bis die DNS-Verifizierung abgeschlossen ist.",
  publicPagesDomainMemberReadOnly:
    "Nur Eigentümer oder Admins können die Domain für öffentliche Seiten ändern.",
  publicPagesDomainNotVerifiedDesc:
    "CNAME-Eintrag noch nicht gefunden. DNS-Änderungen können einige Minuten dauern.",
  publicPagesDomainNotVerifiedToast: "DNS noch nicht verifiziert",
  publicPagesDomainPageTitle: "Domain für öffentliche Seiten",
  publicPagesDomainPreviewHeading: "Öffentliche URLs über diese Domain",
  publicPagesDomainRemoveAction: "Domain entfernen",
  publicPagesDomainRemoveDesc:
    "Öffentliche Seiten auf {domain} sind sofort nicht mehr erreichbar und neue E-Mails nutzen wieder die Standard-URL von Mailquilt.",
  publicPagesDomainRemoveDialogTitle: "Domain für öffentliche Seiten entfernen",
  publicPagesDomainRemoveErrorFallback:
    "Mailquilt konnte die Domain für öffentliche Seiten nicht entfernen. Prüfe deine Verbindung und versuche es erneut.",
  publicPagesDomainRemoveFallbackDesc:
    "Diese eigene Domain für öffentliche Seiten entfernen?",
  publicPagesDomainRemovedToast: "Domain für öffentliche Seiten entfernt",
  publicPagesDomainRemovedToastDesc:
    "Öffentliche Seiten nutzen jetzt wieder die Standard-URL von Mailquilt.",
  publicPagesDomainRemoving: "Wird entfernt…",
  publicPagesDomainResetWarningPrefix: "Der Wechsel weg von ",
  publicPagesDomainResetWarningSuffix:
    " setzt die Verifizierung zurück. Neue Links fallen auf die Standard-URL von Mailquilt zurück, bis die neue Subdomain verifiziert ist.",
  publicPagesDomainResetWarningTitle:
    "Ändern dieser Domain setzt die Verifizierung zurück",
  publicPagesDomainSaveAction: "Domain speichern",
  publicPagesDomainSaveErrorFallback:
    "Mailquilt konnte die Domain für öffentliche Seiten nicht speichern. Prüfe deine Verbindung und versuche es erneut.",
  publicPagesDomainSavedToast: "Domain für öffentliche Seiten gespeichert",
  publicPagesDomainSavedToastDesc:
    "{domain} gespeichert. Füge unten den CNAME-Eintrag hinzu und prüfe DNS.",
  publicPagesDomainShowFullHostname: "Vollständigen Hostnamen zeigen",
  publicPagesDomainShowHostOnly: "Nur Host-Label zeigen",
  publicPagesDomainStatusNotConfigured: "Nicht eingerichtet",
  publicPagesDomainStatusPending: "Verifizierung ausstehend",
  publicPagesDomainStatusVerified: "Verifiziert",
  publicPagesDomainStep1Title: "Subdomain wählen",
  publicPagesDomainStep2Title: "CNAME-Eintrag setzen und DNS prüfen",
  publicPagesDomainStep2WaitHelp:
    "Speichere deine Subdomain in Schritt 1, um den CNAME-Eintrag für deinen DNS-Anbieter zu erhalten.",
  publicPagesDomainStepSrDone: "Schritt {number}, erledigt: ",
  publicPagesDomainStepSrLater: "Schritt {number}: ",
  publicPagesDomainStepSrNext: "Schritt {number}, weiter: ",
  publicPagesDomainStepSrWaiting: "Schritt {number}, ausstehend: ",
  publicPagesDomainTargetUnavailable:
    "Derzeit nicht verfügbar. Führe DNS prüfen aus oder kontaktiere deinen Instanz-Administrator.",
  publicPagesDomainUnavailableError:
    "Diese Domain ist nicht verfügbar. Sie ist möglicherweise reserviert oder wird bereits von einer anderen Organisation genutzt.",
  publicPagesDomainVerifiedToast: "Domain für öffentliche Seiten verifiziert",
  publicPagesDomainVerifyAction: "DNS prüfen",
  publicPagesDomainVerifyErrorFallback:
    "Mailquilt konnte DNS gerade nicht prüfen. Prüfe deine Verbindung und versuche es erneut.",
  publicPagesDomainVerifyRequiredError:
    "Speichere zuerst eine Domain für öffentliche Seiten und prüfe dann DNS.",
  publicPagesDomainVerifyRoleError:
    "Nur Eigentümer oder Admins der Organisation können die Domain für öffentliche Seiten prüfen.",
  publicPagesDomainVerifying: "DNS wird geprüft…",
  publicPagesDomainWaitingCname:
    "Warte auf CNAME-Eintrag. Noch nicht gefunden.",
  publicPagesDomainWrongTargetFoundPrefix: "Gefundener CNAME verweist auf ",
  publicPagesDomainWrongTargetTitle: "CNAME verweist auf das falsche Ziel",
  publicPagesDomainWrongTargetUpdatePrefix: ". Aktualisiere ihn auf ",
  publicPagesDomainYourDnsProvider: "deinem DNS-Anbieter",
  roleAdmin: "Admin",
  roleMember: "Mitglied",
  roleOwner: "Eigentümer",
  securityEnforced: "Erzwungen",
  securityLogClearFilter: "Filter zurücksetzen",
  securityLogEmptyTitle: "Noch keine Sicherheitsereignisse",
  securityLogFilterLabel: "Nach Ereignistyp filtern",
  securityLogLoadFailed: "Sicherheitsprotokoll konnte nicht geladen werden",
  securityLogLoading: "Sicherheitsprotokoll wird geladen",
  securityLogNoMatchesTitle: "Keine passenden Sicherheitsereignisse",
  securityLogRestrictedDescription:
    "Nur Eigentümer der Organisation können das {days}-Tage-Sicherheitsprotokoll einsehen.",
  securityLogRestrictedTitle: "Sicherheitsprotokoll eingeschränkt",
  securityLogTitle: "Sicherheitsprotokoll",
  securityNotEnrolled: "Nicht eingerichtet",
  securityOptional: "Optional",
  securityOrgPolicyLabel: "Organisationsrichtlinie",
  securityRequire2faLabel:
    "Zwei-Faktor-Authentifizierung für alle Mitglieder erzwingen",
  securitySetUp2fa: "2FA einrichten",
  securityTrackingPrivacyAbout:
    "Standardrichtlinie für Öffnungspixel und Klick-Tracking ohne explizite Kontaktpräferenz sowie idempotente Consent-Manager-Widerrufs-Webhooks.",
  securityTrackingPrivacyAboutShort:
    "Standardrichtlinie für Öffnungspixel und Klick-Tracking sowie Consent-Manager-Widerrufs-Webhooks dieser Organisation.",
  securityTrackingPrivacyLegend: "Standard-Tracking-Datenschutzprofil",
  securityTrackingPrivacyStandard: "Standard",
  securityTrackingPrivacyStrict: "Strikt (standardmäßig aus)",
  securityTrackingPrivacyTitle: "Tracking-Datenschutz & Einwilligungswiderruf",
  securityTwoFactorAbout:
    "Erfordert 2FA per Authenticator-App für Browser-Sitzungen und MCP-OAuth-Freigaben in dieser Organisation.",
  securityTwoFactorTitle: "Zwei-Faktor-Authentifizierung",
  securityYourTwoFactorLabel: "Deine Konto-2FA",
  trackingDomainAddCloudflare: "CNAME zu Cloudflare hinzufügen",
  trackingDomainChangeAction: "Domain ändern",
  trackingDomainClearAction: "Domain entfernen",
  trackingDomainDnsName: "Name",
  trackingDomainDnsOnly: "Nur DNS",
  trackingDomainDnsProxy: "Proxy-Status",
  trackingDomainDnsTarget: "Ziel",
  trackingDomainDnsType: "Typ",
  trackingDomainFieldLabel: "Tracking-Domain",
  trackingDomainKeepCurrentAction: "Aktuelle Domain behalten",
  trackingDomainLoadFailed:
    "Tracking-Domain-Einstellungen konnten nicht geladen werden",
  trackingDomainLoading: "Tracking-Domain-Einstellungen werden geladen",
  trackingDomainNotConfiguredMember: "Keine Tracking-Domain eingerichtet",
  trackingDomainPageTitle: "Tracking-Domain",
  trackingDomainSaveAction: "Domain speichern",
  trackingDomainSaveResetAction: "Speichern & neu prüfen",
  trackingDomainStep1SavedTitle: "Tracking-Hostname gespeichert",
  trackingDomainStep1Title: "Tracking-Domain wählen",
  trackingDomainStep2Title: "CNAME-Eintrag setzen",
  transferAction: "Eigentum übertragen",
  transferAwaitingAcceptance: "Wartet auf Annahme",
  transferCancelAction: "Übertragung abbrechen",
  transferPendingTitle: "Eigentumsübertragung ausstehend",
  transferReceivingOwnerLabel: "Neuer Eigentümer",
  transferStatusLabel: "Status",
  transferTitle: "Eigentum übertragen",
  twoFactorRequiredTitle: "Zwei-Faktor-Authentifizierung erforderlich",
  twoFactorSetUpAction: "Zwei-Faktor-Authentifizierung einrichten",
} as const satisfies SettingsMessages;
