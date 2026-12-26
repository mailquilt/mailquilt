import {
  addressBlockedSignupMessage,
  DEFAULT_SIGNUP_CONFIRMATION_MESSAGE,
  DEFAULT_SIGNUP_SUCCESS_MESSAGE,
} from "@repo/domain";

import type { PublicPagesCopy } from "../i18n-types.ts";

export type EuropeWestNorthLocale =
  | "ca"
  | "cs"
  | "da"
  | "de"
  | "en"
  | "es"
  | "et"
  | "fi"
  | "fr"
  | "fr-CA"
  | "hu"
  | "is"
  | "it"
  | "lt"
  | "lv"
  | "nb"
  | "nl"
  | "pl"
  | "pt"
  | "pt-BR"
  | "ro"
  | "sk"
  | "sv";

export const EUROPE_WEST_NORTH_COPY: Readonly<
  Record<EuropeWestNorthLocale, PublicPagesCopy>
> = {
  ca: {
    common: {
      confirmFailed: "No s’ha pogut confirmar la subscripció",
      listAnd: "{a} i {b}",
      listMore: "{shown} i {count} més",
      managePreferences: "Gestiona les preferències",
      nothingChanged:
        "No s’ha canviat res. Torneu-ho a provar d’aquí a un moment.",
      pageDidntLoad: "No s’ha pogut carregar la pàgina",
      stopAllButton: "Atura tots els correus de màrqueting",
      stopAllPrompt:
        "No voleu rebre cap correu de màrqueting de {organization}?",
      stopMarketingFailed: "No s’han pogut aturar els correus de màrqueting",
      subscribeFailed: "No s’ha pogut completar la subscripció",
      theseEmails: "aquests correus",
      tryAgain: "Torna-ho a provar",
      unsubscribeFailed: "No s’ha pogut tramitar la baixa",
    },
    confirm: {
      brokenLinkBody:
        "Els enllaços de confirmació caduquen al cap de {days} dies, i pot ser que aquest hagi caducat o s’hagi tallat en copiar-lo. Torneu-vos a subscriure o contacteu amb el remitent si encara voleu unir-vos-hi.",
      brokenLinkTitle: "Aquest enllaç de confirmació no funciona",
      confirmBody: "{organization} enviarà {list} a {email}.",
      confirmButton: "Confirma la subscripció",
      confirmedBody: "{organization} enviarà {list} a {email}.",
      confirmedTitle: "Us heu subscrit a {list}",
      confirmOptedOutNote:
        "Anteriorment vau aturar tots els correus de màrqueting de {organization}. En confirmar, només reprendreu {list}; la resta de llistes continuaran desactivades.",
      confirmTitle: "Confirmeu la subscripció a {list}?",
      unsubscribedBody:
        "{organization} no enviarà {list} a {email}. Us hi podeu tornar a subscriure a les preferències.",
      unsubscribedTitle: "Us heu donat de baixa de {list}",
    },
    preferences: {
      brokenLinkBody:
        "Pot ser que s’hagi tallat en copiar-lo. Torneu-lo a obrir des del correu o utilitzeu l’enllaç d’un correu més recent del mateix remitent.",
      brokenLinkTitle: "Aquest enllaç de preferències no funciona",
      intro: "Les llistes que {organization} envia a {email}.",
      noListsIntro: "{organization} no envia cap llista a {email}.",
      noListsOptedOutIntro:
        "{organization} no tornarà a enviar butlletins ni ofertes a {email}.",
      noListsTitle: "No esteu en cap llista",
      noticeStopped: "Heu aturat tots els correus de màrqueting.",
      noticeSubscribed: "Us heu subscrit a {list}.",
      noticeUnsubscribed: "Us heu donat de baixa de {list}.",
      optedOutIntro:
        "{organization} no enviarà butlletins ni ofertes a {email}. Subscriviu-vos a una llista per tornar-la a rebre, i res més.",
      optedOutTitle: "Heu aturat tots els correus de màrqueting",
      rateLimitedBody:
        "S’han enviat massa canvis. Espereu un moment i torneu-ho a provar.",
      rateLimitedTitle: "Espereu un moment",
      statusPending: "Pendent de confirmació",
      statusSubscribed: "Els rebeu",
      statusSubscribedNow: "Subscrit ara mateix",
      statusUnsubscribed: "No els rebeu",
      statusUnsubscribedNow: "Donat de baixa ara mateix",
      subscribeAriaLabel: "Subscriu-me a {list}",
      subscribeButton: "Subscriu-me",
      title: "Trieu què voleu rebre",
      unsubscribeAriaLabel: "Dona’m de baixa de {list}",
      unsubscribeButton: "Dona’m de baixa",
    },
    signup: {
      blockedCatchAllError: "Introduïu una adreça electrònica personal vàlida.",
      blockedDisposableError:
        "Utilitzeu una adreça electrònica que no sigui temporal.",
      blockedInvalidError:
        "Aquesta adreça electrònica no sembla vàlida. Comproveu si hi ha cap error tipogràfic i torneu-ho a provar.",
      blockedNoMxError:
        "Aquest domini no sembla acceptar correu. Comproveu si hi ha cap error tipogràfic i torneu-ho a provar.",
      blockedRoleError:
        "No s’accepten adreces compartides o d’equip (com info@ o support@). Utilitzeu una adreça personal.",
      blockedUnknownError:
        "No s’ha pogut verificar aquesta adreça electrònica. Comproveu si hi ha cap error tipogràfic i torneu-ho a provar.",
      captchaFailedError:
        "No hem pogut verificar l’enviament. Torneu-ho a provar.",
      defaultButtonLabel: "Subscriu-me",
      defaultSuccessDouble:
        "Reviseu el correu electrònic per confirmar la subscripció.",
      defaultSuccessSingle: "Us heu subscrit.",
      emailLabel: "Adreça electrònica",
      emailPlaceholder: "nom@example.com",
      honeypotLabel: "Deixeu aquest camp buit",
      invalidEmailError:
        "Introduïu una adreça electrònica com nom@example.com.",
      notFoundBody: "Aquesta pàgina de subscripció no està disponible.",
      notFoundTitle: "No s’ha trobat la pàgina de subscripció",
      rateLimitedBody: "Massa intents. Torneu-ho a provar d’aquí a un moment.",
      rateLimitedTitle: "Aneu una mica més a poc a poc",
      spamHint:
        "No veieu el correu? Reviseu la carpeta de correu brossa. Els enllaços de confirmació caduquen al cap de {days} dies.",
      submittedTabTitle: "Enviat —",
      submittedTitleDouble: "Reviseu el correu electrònic",
      submittedTitleSingle: "Us heu subscrit",
      typoDidYouMean: "Volíeu dir {email}?",
      typoKeep: "Mantén",
      typoUpdatedTo: "Actualitzat a {email}.",
      typoUseDomain: "Usa {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Pot ser que s’hagi tallat en copiar-lo. Torneu-lo a obrir des del correu o utilitzeu l’enllaç de baixa d’un correu més recent del mateix remitent.",
      brokenLinkTitle: "Aquest enllaç de baixa no funciona",
      confirmBody: "{organization} deixarà d’enviar {lists} a {email}.",
      confirmOptOutBody:
        "{organization} deixarà d’enviar correus de màrqueting a {email}. Encara podeu rebre correus sobre una comanda o el vostre compte.",
      confirmOptOutTitle: "Us voleu donar de baixa de {organization}?",
      confirmTitle: "Us voleu donar de baixa de {lists}?",
      noActiveListsBody:
        "La llista a la qual es va enviar aquest correu ja no és activa, així que {organization} no tornarà a enviar-ne correus a {email}.",
      noActiveListsTitle:
        "No hi ha cap llista activa de la qual donar-se de baixa",
      stoppedAllBody:
        "{organization} no tornarà a enviar butlletins ni ofertes a {email}. Encara podeu rebre correus sobre una comanda o el vostre compte.",
      stoppedAllTitle: "No rebreu correus de màrqueting de {organization}",
      unsubscribeButton: "Dona’m de baixa",
      unsubscribedBody: "{organization} no tornarà a enviar {lists} a {email}.",
      unsubscribedTitle: "Us heu donat de baixa",
    },
  },
  cs: {
    common: {
      confirmFailed: "Potvrzení odběru se nezdařilo",
      listAnd: "{a} a {b}",
      listMore: "{shown} a {count} další",
      managePreferences: "Upravit předvolby",
      nothingChanged: "Nic se nezměnilo. Zkuste to za chvíli znovu.",
      pageDidntLoad: "Stránku se nepodařilo načíst",
      stopAllButton: "Zastavit všechny marketingové e-maily",
      stopAllPrompt:
        "Nechcete dostávat žádné marketingové e-maily od {organization}?",
      stopMarketingFailed: "Zastavení marketingových e-mailů se nezdařilo",
      subscribeFailed: "Přihlášení k odběru se nezdařilo",
      theseEmails: "tyto e-maily",
      tryAgain: "Zkusit znovu",
      unsubscribeFailed: "Odhlášení se nezdařilo",
    },
    confirm: {
      brokenLinkBody:
        "Platnost potvrzovacích odkazů je {days} dní a tento mohl vypršet nebo se při kopírování zkrátit. Pokud se stále chcete přihlásit, zaregistrujte se znovu nebo kontaktujte odesílatele.",
      brokenLinkTitle: "Tento potvrzovací odkaz nefunguje",
      confirmBody: "{organization} bude posílat {list} na adresu {email}.",
      confirmButton: "Potvrdit odběr",
      confirmedBody: "{organization} bude posílat {list} na adresu {email}.",
      confirmedTitle: "Jste přihlášeni k odběru {list}",
      confirmOptedOutNote:
        "Dříve jste zastavili všechny marketingové e-maily od {organization}. Potvrzením obnovíte pouze {list}; ostatní seznamy zůstanou vypnuté.",
      confirmTitle: "Potvrdit odběr {list}?",
      unsubscribedBody:
        "{organization} nebude posílat {list} na adresu {email}. K odběru se můžete znovu přihlásit v předvolbách.",
      unsubscribedTitle: "Odhlásili jste se z odběru {list}",
    },
    preferences: {
      brokenLinkBody:
        "Možná se při kopírování zkrátil. Otevřete ho znovu z e-mailu nebo použijte odkaz v novější zprávě od stejného odesílatele.",
      brokenLinkTitle: "Tento odkaz na předvolby nefunguje",
      intro: "Seznamy, které {organization} posílá na adresu {email}.",
      noListsIntro: "{organization} neposílá na adresu {email} žádné seznamy.",
      noListsOptedOutIntro:
        "{organization} již nebude posílat newslettery ani nabídky na adresu {email}.",
      noListsTitle: "Nejste v žádném seznamu",
      noticeStopped: "Zastavili jste všechny marketingové e-maily.",
      noticeSubscribed: "Přihlásili jste se k odběru {list}.",
      noticeUnsubscribed: "Odhlásili jste se z odběru {list}.",
      optedOutIntro:
        "{organization} nebude posílat newslettery ani nabídky na adresu {email}. Přihlaste se k seznamu, pokud chcete dostávat jen ten a nic jiného.",
      optedOutTitle: "Zastavili jste všechny marketingové e-maily",
      rateLimitedBody:
        "Bylo odesláno příliš mnoho změn. Chvíli počkejte a zkuste to znovu.",
      rateLimitedTitle: "Chvíli počkejte",
      statusPending: "Čeká na potvrzení",
      statusSubscribed: "Dostáváte tyto zprávy",
      statusSubscribedNow: "Právě přihlášeno",
      statusUnsubscribed: "Tyto zprávy nedostáváte",
      statusUnsubscribedNow: "Právě odhlášeno",
      subscribeAriaLabel: "Přihlásit se k {list}",
      subscribeButton: "Přihlásit se",
      title: "Vyberte si, co chcete dostávat",
      unsubscribeAriaLabel: "Odhlásit se z {list}",
      unsubscribeButton: "Odhlásit se",
    },
    signup: {
      blockedCatchAllError: "Zadejte prosím platnou osobní e-mailovou adresu.",
      blockedDisposableError:
        "Použijte prosím e-mailovou adresu, která není jednorázová.",
      blockedInvalidError:
        "Tato e-mailová adresa nevypadá jako platná. Zkontrolujte překlepy a zkuste to znovu.",
      blockedNoMxError:
        "Zdá se, že tato doména nepřijímá poštu. Zkontrolujte překlepy a zkuste to znovu.",
      blockedRoleError:
        "Sdílené nebo týmové adresy (např. info@ nebo support@) nejsou povoleny. Použijte osobní e-mailovou adresu.",
      blockedUnknownError:
        "Tuto e-mailovou adresu se nepodařilo ověřit. Zkontrolujte překlepy a zkuste to znovu.",
      captchaFailedError:
        "Nepodařilo se nám ověřit vaše odeslání. Zkuste to prosím znovu.",
      defaultButtonLabel: "Přihlásit se",
      defaultSuccessDouble: "Zkontrolujte e-mail a potvrďte svůj odběr.",
      defaultSuccessSingle: "Jste přihlášeni k odběru.",
      emailLabel: "E-mailová adresa",
      emailPlaceholder: "jmeno@example.com",
      honeypotLabel: "Toto pole nechte prázdné",
      invalidEmailError:
        "Zadejte e-mailovou adresu ve tvaru jmeno@example.com.",
      notFoundBody: "Tato přihlašovací stránka není dostupná.",
      notFoundTitle: "Přihlašovací stránka nebyla nalezena",
      rateLimitedBody: "Příliš mnoho pokusů. Zkuste to prosím za chvíli znovu.",
      rateLimitedTitle: "Zpomalte na chvíli",
      spamHint:
        "Nevidíte e-mail? Zkontrolujte složku se spamem. Platnost potvrzovacích odkazů vyprší za {days} dní.",
      submittedTabTitle: "Odesláno —",
      submittedTitleDouble: "Zkontrolujte svůj e-mail",
      submittedTitleSingle: "Jste přihlášeni k odběru",
      typoDidYouMean: "Mysleli jste {email}?",
      typoKeep: "Ponechat",
      typoUpdatedTo: "Změněno na {email}.",
      typoUseDomain: "Použít {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Možná se při kopírování zkrátil. Otevřete ho znovu z e-mailu nebo použijte odkaz pro odhlášení v novějším e-mailu od stejného odesílatele.",
      brokenLinkTitle: "Tento odkaz pro odhlášení nefunguje",
      confirmBody: "{organization} přestane posílat {lists} na adresu {email}.",
      confirmOptOutBody:
        "{organization} přestane posílat marketingové e-maily na adresu {email}. E-maily týkající se objednávky nebo vašeho účtu mohou stále chodit.",
      confirmOptOutTitle: "Odhlásit se od {organization}?",
      confirmTitle: "Odhlásit se z {lists}?",
      noActiveListsBody:
        "Seznam, na který byl tento e-mail odeslán, již není aktivní, takže {organization} z něj už nebude posílat zprávy na adresu {email}.",
      noActiveListsTitle: "Žádný aktivní seznam k odhlášení",
      stoppedAllBody:
        "{organization} již nebude posílat newslettery ani nabídky na adresu {email}. E-maily týkající se objednávky nebo vašeho účtu mohou stále chodit.",
      stoppedAllTitle:
        "Nebudete dostávat marketingové e-maily od {organization}",
      unsubscribeButton: "Odhlásit se",
      unsubscribedBody:
        "{organization} již nebude posílat {lists} na adresu {email}.",
      unsubscribedTitle: "Jste odhlášeni",
    },
  },
  da: {
    common: {
      confirmFailed: "Bekræftelse af din tilmelding mislykkedes",
      listAnd: "{a} og {b}",
      listMore: "{shown} og {count} mere",
      managePreferences: "Administrer præferencer",
      nothingChanged: "Intet blev ændret. Prøv igen om et øjeblik.",
      pageDidntLoad: "Siden kunne ikke indlæses",
      stopAllButton: "Stop alle markedsføringsmails",
      stopAllPrompt:
        "Vil du ikke modtage nogen markedsføringsmails fra {organization}?",
      stopMarketingFailed: "Det lykkedes ikke at stoppe markedsføringsmails",
      subscribeFailed: "Tilmelding mislykkedes",
      theseEmails: "disse e-mails",
      tryAgain: "Prøv igen",
      unsubscribeFailed: "Afmelding mislykkedes",
    },
    confirm: {
      brokenLinkBody:
        "Bekræftelseslinks udløber efter {days} dage, og dette link kan være udløbet eller afkortet ved kopiering. Tilmeld dig igen, eller kontakt afsenderen, hvis du stadig ønsker at være med.",
      brokenLinkTitle: "Dette bekræftelseslink virker ikke",
      confirmBody: "{organization} sender {list} til {email}.",
      confirmButton: "Bekræft tilmelding",
      confirmedBody: "{organization} sender {list} til {email}.",
      confirmedTitle: "Du er tilmeldt {list}",
      confirmOptedOutNote:
        "Du har tidligere stoppet alle markedsføringsmails fra {organization}. Bekræftelse genoptager kun {list}; andre lister forbliver slået fra.",
      confirmTitle: "Bekræft din tilmelding til {list}?",
      unsubscribedBody:
        "{organization} sender ikke {list} til {email}. Du kan tilmelde dig igen under dine præferencer.",
      unsubscribedTitle: "Du har afmeldt dig fra {list}",
    },
    preferences: {
      brokenLinkBody:
        "Det kan være blevet afkortet ved kopiering. Åbn det igen fra e-mailen, eller brug linket i en nyere e-mail fra samme afsender.",
      brokenLinkTitle: "Dette præferencelink virker ikke",
      intro: "De lister, som {organization} sender til {email}.",
      noListsIntro: "{organization} sender ingen lister til {email}.",
      noListsOptedOutIntro:
        "{organization} sender ikke nyhedsbreve eller tilbud til {email} igen.",
      noListsTitle: "Du står ikke på nogen lister",
      noticeStopped: "Du har stoppet alle markedsføringsmails.",
      noticeSubscribed: "Du er tilmeldt {list}.",
      noticeUnsubscribed: "Du er afmeldt fra {list}.",
      optedOutIntro:
        "{organization} sender ikke nyhedsbreve eller tilbud til {email}. Tilmeld dig en liste for at modtage den igen og intet andet.",
      optedOutTitle: "Du har stoppet alle markedsføringsmails",
      rateLimitedBody:
        "Der blev sendt for mange ændringer. Vent et øjeblik, og prøv igen.",
      rateLimitedTitle: "Vent et øjeblik",
      statusPending: "Afventer bekræftelse",
      statusSubscribed: "Du modtager disse",
      statusSubscribedNow: "Tilmeldt lige nu",
      statusUnsubscribed: "Du modtager ikke disse",
      statusUnsubscribedNow: "Afmeldt lige nu",
      subscribeAriaLabel: "Tilmeld {list}",
      subscribeButton: "Tilmeld",
      title: "Vælg, hvad du vil modtage",
      unsubscribeAriaLabel: "Afmeld {list}",
      unsubscribeButton: "Afmeld",
    },
    signup: {
      blockedCatchAllError:
        "Indtast venligst en gyldig personlig e-mailadresse.",
      blockedDisposableError:
        "Brug venligst en e-mailadresse, der ikke er midlertidig.",
      blockedInvalidError:
        "Denne e-mailadresse ser ikke ud til at være gyldig. Tjek for stavefejl, og prøv igen.",
      blockedNoMxError:
        "Dette e-maildomæne ser ikke ud til at modtage post. Tjek for stavefejl, og prøv igen.",
      blockedRoleError:
        "Delte eller team-e-mailadresser (som info@ eller support@) accepteres ikke. Brug venligst en personlig e-mailadresse.",
      blockedUnknownError:
        "Denne e-mailadresse kunne ikke bekræftes. Tjek for stavefejl, og prøv igen.",
      captchaFailedError:
        "Vi kunne ikke bekræfte din indsendelse. Prøv venligst igen.",
      defaultButtonLabel: "Tilmeld",
      defaultSuccessDouble: "Tjek din e-mail for at bekræfte din tilmelding.",
      defaultSuccessSingle: "Du er tilmeldt.",
      emailLabel: "E-mailadresse",
      emailPlaceholder: "dig@example.com",
      honeypotLabel: "Lad dette felt stå tomt",
      invalidEmailError: "Indtast en e-mailadresse som navn@example.com.",
      notFoundBody: "Denne tilmeldingsside er ikke tilgængelig.",
      notFoundTitle: "Tilmeldingsside blev ikke fundet",
      rateLimitedBody: "For mange forsøg. Prøv igen om et øjeblik.",
      rateLimitedTitle: "Sæt farten lidt ned",
      spamHint:
        "Kan du ikke se e-mailen? Tjek din spam- eller uønsket post-mappe. Bekræftelseslinks udløber efter {days} dage.",
      submittedTabTitle: "Sendt —",
      submittedTitleDouble: "Tjek din e-mail",
      submittedTitleSingle: "Du er tilmeldt",
      typoDidYouMean: "Mente du {email}?",
      typoKeep: "Behold",
      typoUpdatedTo: "Opdateret til {email}.",
      typoUseDomain: "Brug {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Det kan være blevet afkortet ved kopiering. Åbn det igen fra e-mailen, eller brug afmeldingslinket i en nyere e-mail fra samme afsender.",
      brokenLinkTitle: "Dette afmeldingslink virker ikke",
      confirmBody: "{organization} stopper med at sende {lists} til {email}.",
      confirmOptOutBody:
        "{organization} stopper med at sende markedsføringsmails til {email}. E-mails om en ordre eller din konto kan stadig blive sendt.",
      confirmOptOutTitle: "Afmeld fra {organization}?",
      confirmTitle: "Afmeld fra {lists}?",
      noActiveListsBody:
        "Listen, som denne e-mail blev sendt til, er ikke længere aktiv, så {organization} sender ikke e-mails fra den til {email} igen.",
      noActiveListsTitle: "Ingen aktiv liste at afmelde fra",
      stoppedAllBody:
        "{organization} sender ikke nyhedsbreve eller tilbud til {email} igen. E-mails om en ordre eller din konto kan stadig blive sendt.",
      stoppedAllTitle:
        "Du modtager ikke længere markedsføringsmails fra {organization}",
      unsubscribeButton: "Afmeld",
      unsubscribedBody: "{organization} sender ikke {lists} til {email} igen.",
      unsubscribedTitle: "Du er afmeldt",
    },
  },
  de: {
    common: {
      confirmFailed: "Ihre Anmeldung konnte nicht bestätigt werden",
      listAnd: "{a} und {b}",
      listMore: "{shown} und {count} weitere",
      managePreferences: "Einstellungen verwalten",
      nothingChanged:
        "Es wurde nichts geändert. Bitte versuchen Sie es in einem Moment erneut.",
      pageDidntLoad: "Diese Seite konnte nicht geladen werden",
      stopAllButton: "Alle Marketing-E-Mails abbestellen",
      stopAllPrompt:
        "Möchten Sie keine Marketing-E-Mails mehr von {organization} erhalten?",
      stopMarketingFailed: "Marketing-E-Mails konnten nicht abbestellt werden",
      subscribeFailed: "Anmeldung fehlgeschlagen",
      theseEmails: "diese E-Mails",
      tryAgain: "Erneut versuchen",
      unsubscribeFailed: "Abmeldung fehlgeschlagen",
    },
    confirm: {
      brokenLinkBody:
        "Bestätigungslinks laufen nach {days} Tagen ab. Dieser Link ist möglicherweise abgelaufen oder wurde beim Kopieren abgeschnitten. Melden Sie sich erneut an oder wenden Sie sich an den Absender.",
      brokenLinkTitle: "Dieser Bestätigungslink funktioniert nicht",
      confirmBody: "{organization} sendet künftig {list} an {email}.",
      confirmButton: "Anmeldung bestätigen",
      confirmedBody: "{organization} sendet künftig {list} an {email}.",
      confirmedTitle: "Sie sind für {list} angemeldet",
      confirmOptedOutNote:
        "Sie haben zuvor alle Marketing-E-Mails von {organization} abbestellt. Mit der Bestätigung erhalten Sie ausschließlich {list}; alle anderen Listen bleiben abbestellt.",
      confirmTitle: "Ihre Anmeldung für {list} bestätigen?",
      unsubscribedBody:
        "{organization} sendet {list} nicht an {email}. Sie können sich in Ihren Einstellungen jederzeit wieder anmelden.",
      unsubscribedTitle: "Sie haben sich von {list} abgemeldet",
    },
    preferences: {
      brokenLinkBody:
        "Der Link wurde beim Kopieren möglicherweise abgeschnitten. Öffnen Sie ihn erneut direkt aus der E-Mail oder verwenden Sie den Link in einer neueren E-Mail desselben Absenders.",
      brokenLinkTitle: "Dieser Einstellungslink funktioniert nicht",
      intro: "Die Listen, die {organization} an {email} sendet.",
      noListsIntro: "{organization} sendet derzeit keine Listen an {email}.",
      noListsOptedOutIntro:
        "{organization} sendet keine Newsletter oder Angebote mehr an {email}.",
      noListsTitle: "Sie sind in keiner Liste eingetragen",
      noticeStopped: "Sie haben alle Marketing-E-Mails abbestellt.",
      noticeSubscribed: "Sie sind für {list} angemeldet.",
      noticeUnsubscribed: "Sie wurden von {list} abgemeldet.",
      optedOutIntro:
        "{organization} sendet keine Newsletter oder Angebote an {email}. Melden Sie sich für eine Liste an, um ausschließlich diese Liste wieder zu erhalten.",
      optedOutTitle: "Sie haben alle Marketing-E-Mails abbestellt",
      rateLimitedBody:
        "Es wurden zu viele Änderungen übermittelt. Bitte warten Sie einen Moment und versuchen Sie es erneut.",
      rateLimitedTitle: "Bitte warten Sie einen Moment",
      statusPending: "Bestätigung ausstehend",
      statusSubscribed: "Aktiviert",
      statusSubscribedNow: "Soeben angemeldet",
      statusUnsubscribed: "Abbestellt",
      statusUnsubscribedNow: "Soeben abgemeldet",
      subscribeAriaLabel: "Für {list} anmelden",
      subscribeButton: "Anmelden",
      title: "Wählen Sie aus, was Sie erhalten möchten",
      unsubscribeAriaLabel: "Von {list} abmelden",
      unsubscribeButton: "Abmelden",
    },
    signup: {
      blockedCatchAllError:
        "Bitte geben Sie eine gültige persönliche E-Mail-Adresse ein.",
      blockedDisposableError:
        "Bitte verwenden Sie keine Wegwerf-E-Mail-Adresse.",
      blockedInvalidError:
        "Diese E-Mail-Adresse scheint nicht gültig zu sein. Bitte prüfen Sie auf Tippfehler und versuchen Sie es erneut.",
      blockedNoMxError:
        "Diese E-Mail-Domain scheint keine E-Mails zu empfangen. Bitte prüfen Sie auf Tippfehler und versuchen Sie es erneut.",
      blockedRoleError:
        "Geteilte oder Team-Adressen (wie info@ oder support@) werden nicht akzeptiert. Bitte verwenden Sie eine persönliche E-Mail-Adresse.",
      blockedUnknownError:
        "Diese E-Mail-Adresse konnte nicht überprüft werden. Bitte prüfen Sie auf Tippfehler und versuchen Sie es erneut.",
      captchaFailedError:
        "Ihre Eingabe konnte nicht überprüft werden. Bitte versuchen Sie es erneut.",
      defaultButtonLabel: "Anmelden",
      defaultSuccessDouble:
        "Bitte prüfen Sie Ihr Postfach, um Ihre Anmeldung zu bestätigen.",
      defaultSuccessSingle: "Sie sind angemeldet.",
      emailLabel: "E-Mail-Adresse",
      emailPlaceholder: "name@example.com",
      honeypotLabel: "Dieses Feld leer lassen",
      invalidEmailError:
        "Bitte geben Sie eine E-Mail-Adresse wie name@example.com ein.",
      notFoundBody: "Diese Anmeldeseite ist nicht verfügbar.",
      notFoundTitle: "Anmeldeseite nicht gefunden",
      rateLimitedBody:
        "Zu viele Versuche. Bitte versuchen Sie es in einem Moment erneut.",
      rateLimitedTitle: "Bitte warten Sie einen Moment",
      spamHint:
        "Keine E-Mail erhalten? Prüfen Sie bitte Ihren Spam- oder Junk-Ordner. Bestätigungslinks sind {days} Tage gültig.",
      submittedTabTitle: "Gesendet —",
      submittedTitleDouble: "Prüfen Sie Ihr Postfach",
      submittedTitleSingle: "Sie sind angemeldet",
      typoDidYouMean: "Meinten Sie {email}?",
      typoKeep: "Beibehalten",
      typoUpdatedTo: "Auf {email} geändert.",
      typoUseDomain: "{domain} verwenden",
    },
    unsubscribe: {
      brokenLinkBody:
        "Der Link wurde beim Kopieren möglicherweise abgeschnitten. Öffnen Sie ihn erneut direkt aus der E-Mail oder verwenden Sie den Abmeldelink in einer neueren E-Mail desselben Absenders.",
      brokenLinkTitle: "Dieser Abmeldelink funktioniert nicht",
      confirmBody:
        "{organization} sendet {lists} künftig nicht mehr an {email}.",
      confirmOptOutBody:
        "{organization} sendet künftig keine Marketing-E-Mails mehr an {email}. E-Mails zu einer Bestellung oder Ihrem Konto können Sie weiterhin erreichen.",
      confirmOptOutTitle: "Von {organization} abmelden?",
      confirmTitle: "Von {lists} abmelden?",
      noActiveListsBody:
        "Die Liste, an die diese E-Mail gesendet wurde, ist nicht mehr aktiv. {organization} sendet daher keine weiteren E-Mails dieser Liste an {email}.",
      noActiveListsTitle: "Keine aktive Liste zur Abmeldung vorhanden",
      stoppedAllBody:
        "{organization} sendet keine Newsletter oder Angebote mehr an {email}. E-Mails zu einer Bestellung oder Ihrem Konto können Sie weiterhin erreichen.",
      stoppedAllTitle:
        "Sie erhalten keine Marketing-E-Mails mehr von {organization}",
      unsubscribeButton: "Abmelden",
      unsubscribedBody:
        "{organization} sendet {lists} künftig nicht mehr an {email}.",
      unsubscribedTitle: "Sie wurden abgemeldet",
    },
  },
  en: {
    common: {
      confirmFailed: "Confirming your subscription didn’t work",
      listAnd: "{a} and {b}",
      listMore: "{shown}, and {count} more",
      managePreferences: "Manage preferences",
      nothingChanged: "Nothing changed. Try again in a moment.",
      pageDidntLoad: "This page didn’t load",
      stopAllButton: "Stop all marketing email",
      stopAllPrompt: "Don’t want any marketing email from {organization}?",
      stopMarketingFailed: "Stopping marketing email didn’t work",
      subscribeFailed: "Subscribing didn’t work",
      theseEmails: "these emails",
      tryAgain: "Try again",
      unsubscribeFailed: "Unsubscribing didn’t work",
    },
    confirm: {
      brokenLinkBody:
        "Confirmation links expire after {days} days, and this one may have expired or been cut short when it was copied. Sign up again or contact the sender if you still want to join.",
      brokenLinkTitle: "This confirmation link doesn’t work",
      confirmBody: "{organization} will send {list} to {email}.",
      confirmButton: "Confirm subscription",
      confirmedBody: "{organization} will send {list} to {email}.",
      confirmedTitle: "You’re subscribed to {list}",
      confirmOptedOutNote:
        "You previously stopped all marketing email from {organization}. Confirming resumes {list} only; other lists stay off.",
      confirmTitle: "Confirm your subscription to {list}?",
      unsubscribedBody:
        "{organization} won’t send {list} to {email}. You can subscribe again in your preferences.",
      unsubscribedTitle: "You unsubscribed from {list}",
    },
    preferences: {
      brokenLinkBody:
        "It may have been cut short when it was copied. Open it again from the email, or use the link in a newer email from the same sender.",
      brokenLinkTitle: "This preferences link doesn’t work",
      intro: "The lists {organization} sends to {email}.",
      noListsIntro: "{organization} doesn’t send any lists to {email}.",
      noListsOptedOutIntro:
        "{organization} won’t send newsletters or offers to {email} again.",
      noListsTitle: "You’re not on any lists",
      noticeStopped: "You’ve stopped all marketing email.",
      noticeSubscribed: "You’re subscribed to {list}.",
      noticeUnsubscribed: "You’re unsubscribed from {list}.",
      optedOutIntro:
        "{organization} won’t send newsletters or offers to {email}. Subscribe to a list to get that list again, and nothing else.",
      optedOutTitle: "You’ve stopped all marketing email",
      rateLimitedBody:
        "Too many changes were submitted. Wait a moment, then try again.",
      rateLimitedTitle: "Slow down for a moment",
      statusPending: "Waiting for confirmation",
      statusSubscribed: "You get these",
      statusSubscribedNow: "Subscribed just now",
      statusUnsubscribed: "You don’t get these",
      statusUnsubscribedNow: "Unsubscribed just now",
      subscribeAriaLabel: "Subscribe to {list}",
      subscribeButton: "Subscribe",
      title: "Choose what you get",
      unsubscribeAriaLabel: "Unsubscribe from {list}",
      unsubscribeButton: "Unsubscribe",
    },
    signup: {
      blockedCatchAllError: addressBlockedSignupMessage("vendor-catch-all"),
      blockedDisposableError: addressBlockedSignupMessage("disposable"),
      blockedInvalidError: addressBlockedSignupMessage("vendor-invalid"),
      blockedNoMxError: addressBlockedSignupMessage("no_mx"),
      blockedRoleError:
        "Shared or team email addresses (like info@ or support@) aren’t accepted. Please use a personal email address.",
      blockedUnknownError: addressBlockedSignupMessage("vendor-unknown"),
      captchaFailedError:
        "We couldn’t verify your submission. Please try again.",
      defaultButtonLabel: "Subscribe",
      defaultSuccessDouble: DEFAULT_SIGNUP_CONFIRMATION_MESSAGE,
      defaultSuccessSingle: DEFAULT_SIGNUP_SUCCESS_MESSAGE,
      emailLabel: "Email address",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "Leave this field empty",
      invalidEmailError: "Enter an email address like name@example.com.",
      notFoundBody: "This signup page isn’t available.",
      notFoundTitle: "Signup page not found",
      rateLimitedBody: "Too many attempts. Please try again in a moment.",
      rateLimitedTitle: "Slow down a little",
      spamHint:
        "Don’t see the email? Check your spam or junk folder. Confirmation links expire after {days} days.",
      submittedTabTitle: "Submitted —",
      submittedTitleDouble: "Check your email",
      submittedTitleSingle: "You’re subscribed",
      typoDidYouMean: "Did you mean {email}?",
      typoKeep: "Keep",
      typoUpdatedTo: "Updated to {email}.",
      typoUseDomain: "Use {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "It may have been cut short when it was copied. Open it again from the email, or use the unsubscribe link in a newer email from the same sender.",
      brokenLinkTitle: "This unsubscribe link doesn’t work",
      confirmBody: "{organization} will stop sending {lists} to {email}.",
      confirmOptOutBody:
        "{organization} will stop sending marketing email to {email}. Emails about an order or your account may still arrive.",
      confirmOptOutTitle: "Unsubscribe from {organization}?",
      confirmTitle: "Unsubscribe from {lists}?",
      noActiveListsBody:
        "The list this email was sent to is no longer active, so {organization} won’t send emails from it to {email} again.",
      noActiveListsTitle: "No active list to unsubscribe from",
      stoppedAllBody:
        "{organization} won’t send newsletters or offers to {email} again. Emails about an order or your account may still arrive.",
      stoppedAllTitle: "You won’t get marketing email from {organization}",
      unsubscribeButton: "Unsubscribe",
      unsubscribedBody: "{organization} won’t send {lists} to {email} again.",
      unsubscribedTitle: "You’re unsubscribed",
    },
  },
  es: {
    common: {
      confirmFailed: "No se pudo confirmar tu suscripción",
      listAnd: "{a} y {b}",
      listMore: "{shown} y {count} más",
      managePreferences: "Gestionar preferencias",
      nothingChanged: "No se cambió nada. Inténtalo de nuevo en un momento.",
      pageDidntLoad: "No se pudo cargar esta página",
      stopAllButton: "Dejar de recibir correos de marketing",
      stopAllPrompt:
        "¿No quieres recibir ningún correo de marketing de {organization}?",
      stopMarketingFailed: "No se pudieron detener los correos de marketing",
      subscribeFailed: "No se pudo completar la suscripción",
      theseEmails: "estos correos",
      tryAgain: "Intentar de nuevo",
      unsubscribeFailed: "No se pudo procesar la baja",
    },
    confirm: {
      brokenLinkBody:
        "Los enlaces de confirmación caducan tras {days} días, y este puede haber caducado o haberse cortado al copiarlo. Suscríbete de nuevo o contacta con el remitente si aún deseas unirte.",
      brokenLinkTitle: "Este enlace de confirmación no funciona",
      confirmBody: "{organization} enviará {list} a {email}.",
      confirmButton: "Confirmar suscripción",
      confirmedBody: "{organization} enviará {list} a {email}.",
      confirmedTitle: "Te has suscrito a {list}",
      confirmOptedOutNote:
        "Anteriormente detuviste todos los correos de marketing de {organization}. Al confirmar, solo reanudarás {list}; las demás listas seguirán desactivadas.",
      confirmTitle: "¿Confirmar tu suscripción a {list}?",
      unsubscribedBody:
        "{organization} no enviará {list} a {email}. Puedes volver a suscribirte en tus preferencias.",
      unsubscribedTitle: "Te diste de baja de {list}",
    },
    preferences: {
      brokenLinkBody:
        "Puede haberse cortado al copiarlo. Ábrelo de nuevo desde el correo o usa el enlace de un mensaje más reciente del mismo remitente.",
      brokenLinkTitle: "Este enlace de preferencias no funciona",
      intro: "Las listas que {organization} envía a {email}.",
      noListsIntro: "{organization} no envía ninguna lista a {email}.",
      noListsOptedOutIntro:
        "{organization} no volverá a enviar boletines ni ofertas a {email}.",
      noListsTitle: "No estás en ninguna lista",
      noticeStopped: "Has detenido todos los correos de marketing.",
      noticeSubscribed: "Te has suscrito a {list}.",
      noticeUnsubscribed: "Te has dado de baja de {list}.",
      optedOutIntro:
        "{organization} no enviará boletines ni ofertas a {email}. Suscríbete a una lista para recibirla de nuevo, y nada más.",
      optedOutTitle: "Has detenido todos los correos de marketing",
      rateLimitedBody:
        "Se enviaron demasiados cambios. Espera un momento e inténtalo de nuevo.",
      rateLimitedTitle: "Espera un momento",
      statusPending: "Esperando confirmación",
      statusSubscribed: "Los recibes",
      statusSubscribedNow: "Suscrito ahora mismo",
      statusUnsubscribed: "No los recibes",
      statusUnsubscribedNow: "Dado de baja ahora mismo",
      subscribeAriaLabel: "Suscribirse a {list}",
      subscribeButton: "Suscribirse",
      title: "Elige lo que quieres recibir",
      unsubscribeAriaLabel: "Darse de baja de {list}",
      unsubscribeButton: "Darse de baja",
    },
    signup: {
      blockedCatchAllError:
        "Introduce una dirección de correo personal válida.",
      blockedDisposableError:
        "Usa una dirección de correo que no sea temporal.",
      blockedInvalidError:
        "Esa dirección de correo no parece válida. Comprueba si hay errores y vuelve a intentarlo.",
      blockedNoMxError:
        "Ese dominio no parece aceptar correo. Comprueba si hay errores y vuelve a intentarlo.",
      blockedRoleError:
        "No se aceptan direcciones compartidas o de equipo (como info@ o support@). Usa una dirección personal.",
      blockedUnknownError:
        "No se pudo verificar esa dirección de correo. Comprueba si hay errores y vuelve a intentarlo.",
      captchaFailedError: "No pudimos verificar tu envío. Inténtalo de nuevo.",
      defaultButtonLabel: "Suscribirse",
      defaultSuccessDouble: "Revisa tu correo para confirmar tu suscripción.",
      defaultSuccessSingle: "Te has suscrito.",
      emailLabel: "Correo electrónico",
      emailPlaceholder: "tu@example.com",
      honeypotLabel: "Deja este campo vacío",
      invalidEmailError:
        "Introduce una dirección de correo como nombre@example.com.",
      notFoundBody: "Esta página de suscripción no está disponible.",
      notFoundTitle: "Página de suscripción no encontrada",
      rateLimitedBody: "Demasiados intentos. Inténtalo de nuevo en un momento.",
      rateLimitedTitle: "Ve un poco más despacio",
      spamHint:
        "¿No ves el correo? Revisa tu carpeta de spam o correo no deseado. Los enlaces de confirmación caducan tras {days} días.",
      submittedTabTitle: "Enviado —",
      submittedTitleDouble: "Revisa tu correo",
      submittedTitleSingle: "Te has suscrito",
      typoDidYouMean: "¿Quisiste decir {email}?",
      typoKeep: "Mantener",
      typoUpdatedTo: "Actualizado a {email}.",
      typoUseDomain: "Usar {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Puede haberse cortado al copiarlo. Ábrelo de nuevo desde el correo o usa el enlace para darte de baja de un correo más reciente del mismo remitente.",
      brokenLinkTitle: "Este enlace para darse de baja no funciona",
      confirmBody: "{organization} dejará de enviar {lists} a {email}.",
      confirmOptOutBody:
        "{organization} dejará de enviar correos de marketing a {email}. Es posible que sigas recibiendo correos sobre un pedido o tu cuenta.",
      confirmOptOutTitle: "¿Darse de baja de {organization}?",
      confirmTitle: "¿Darse de baja de {lists}?",
      noActiveListsBody:
        "La lista a la que se envió este correo ya no está activa, así que {organization} no volverá a enviar correos de ella a {email}.",
      noActiveListsTitle: "No hay ninguna lista activa de la que darse de baja",
      stoppedAllBody:
        "{organization} no volverá a enviar boletines ni ofertas a {email}. Es posible que sigas recibiendo correos sobre un pedido o tu cuenta.",
      stoppedAllTitle: "No recibirás correos de marketing de {organization}",
      unsubscribeButton: "Darse de baja",
      unsubscribedBody: "{organization} no volverá a enviar {lists} a {email}.",
      unsubscribedTitle: "Te has dado de baja",
    },
  },
  et: {
    common: {
      confirmFailed: "Tellimuse kinnitamine ebaõnnestus",
      listAnd: "{a} ja {b}",
      listMore: "{shown} ja veel {count}",
      managePreferences: "Halda eelistusi",
      nothingChanged: "Midagi ei muutunud. Proovige hetke pärast uuesti.",
      pageDidntLoad: "Seda lehte ei õnnestunud laadida",
      stopAllButton: "Peata kõik turunduskirjad",
      stopAllPrompt:
        "Kas te ei soovi saada ühtegi turunduskirja saatjalt {organization}?",
      stopMarketingFailed: "Turunduskirjade peatamine ebaõnnestus",
      subscribeFailed: "Tellimine ebaõnnestus",
      theseEmails: "neid e-kirju",
      tryAgain: "Proovi uuesti",
      unsubscribeFailed: "Tellimusest loobumine ebaõnnestus",
    },
    confirm: {
      brokenLinkBody:
        "Kinnituslingid aeguvad {days} päeva pärast ning see link võis aeguda või kopeerimisel lüheneda. Liituge uuesti või võtke saatjaga ühendust, kui soovite siiski liituda.",
      brokenLinkTitle: "See kinnituslink ei tööta",
      confirmBody:
        "{organization} saadab loendi {list} kirju aadressile {email}.",
      confirmButton: "Kinnita tellimus",
      confirmedBody:
        "{organization} saadab loendi {list} kirju aadressile {email}.",
      confirmedTitle: "Olete tellinud loendi {list}",
      confirmOptedOutNote:
        "Peatasite varem kõik saatja {organization} turunduskirjad. Kinnitamine taastab ainult loendi {list}; teised loendid jäävad välja lülitatuks.",
      confirmTitle: "Kas kinnitate loendi {list} tellimuse?",
      unsubscribedBody:
        "{organization} ei saada loendi {list} kirju aadressile {email}. Saate oma eelistustes uuesti liituda.",
      unsubscribedTitle: "Loobusite loendi {list} tellimusest",
    },
    preferences: {
      brokenLinkBody:
        "Link võis kopeerimisel lüheneda. Avage see uuesti e-kirjast või kasutage sama saatja uuemas e-kirjas olevat linki.",
      brokenLinkTitle: "See eelistuste link ei tööta",
      intro: "Loendid, mida {organization} saadab aadressile {email}.",
      noListsIntro:
        "{organization} ei saada aadressile {email} ühtegi loendit.",
      noListsOptedOutIntro:
        "{organization} ei saada aadressile {email} enam uudiskirju ega pakkumisi.",
      noListsTitle: "Te ei kuulu ühtegi loendisse",
      noticeStopped: "Olete peatanud kõik turunduskirjad.",
      noticeSubscribed: "Olete tellinud loendi {list}.",
      noticeUnsubscribed: "Loobusite loendi {list} tellimusest.",
      optedOutIntro:
        "{organization} ei saada aadressile {email} uudiskirju ega pakkumisi. Tellige loend, et saada ainult selle kirju ja mitte midagi muud.",
      optedOutTitle: "Olete peatanud kõik turunduskirjad",
      rateLimitedBody:
        "Esitati liiga palju muudatusi. Oodake hetk ja proovige uuesti.",
      rateLimitedTitle: "Oodake hetk",
      statusPending: "Ootab kinnitust",
      statusSubscribed: "Saate neid kirju",
      statusSubscribedNow: "Äsja tellitud",
      statusUnsubscribed: "Te ei saa neid kirju",
      statusUnsubscribedNow: "Äsja loobutud",
      subscribeAriaLabel: "Telli {list}",
      subscribeButton: "Telli",
      title: "Valige, mida soovite saada",
      unsubscribeAriaLabel: "Loobu loendist {list}",
      unsubscribeButton: "Loobu",
    },
    signup: {
      blockedCatchAllError: "Palun sisestage kehtiv isiklik e-posti aadress.",
      blockedDisposableError:
        "Palun kasutage püsivat, mitte ühekordset e-posti aadressi.",
      blockedInvalidError:
        "See e-posti aadress ei tundu kehtiv. Kontrollige kirjavigu ja proovige uuesti.",
      blockedNoMxError:
        "See e-posti domeen ei näi kirju vastu võtvat. Kontrollige kirjavigu ja proovige uuesti.",
      blockedRoleError:
        "Jagatud või meeskonna aadresse (nt info@ või support@) ei lubata. Palun kasutage isiklikku e-posti aadressi.",
      blockedUnknownError:
        "Seda e-posti aadressi ei õnnestunud kontrollida. Kontrollige kirjavigu ja proovige uuesti.",
      captchaFailedError:
        "Me ei saanud teie esitust kinnitada. Palun proovige uuesti.",
      defaultButtonLabel: "Telli",
      defaultSuccessDouble: "Kontrollige oma e-posti, et tellimus kinnitada.",
      defaultSuccessSingle: "Olete tellinud.",
      emailLabel: "E-posti aadress",
      emailPlaceholder: "nimi@example.com",
      honeypotLabel: "Jätke see väli tühjaks",
      invalidEmailError: "Sisestage e-posti aadress kujul nimi@example.com.",
      notFoundBody: "See liitumisleht pole saadaval.",
      notFoundTitle: "Liitumislehte ei leitud",
      rateLimitedBody: "Liiga palju katseid. Proovige hetke pärast uuesti.",
      rateLimitedTitle: "Võtke hetkeks hoog maha",
      spamHint:
        "Ei näe kirja? Kontrollige rämpsposti kausta. Kinnituslingid aeguvad {days} päeva pärast.",
      submittedTabTitle: "Saadetud —",
      submittedTitleDouble: "Kontrollige oma e-posti",
      submittedTitleSingle: "Olete tellinud",
      typoDidYouMean: "Kas mõtlesite {email}?",
      typoKeep: "Jäta alles",
      typoUpdatedTo: "Uuendatud: {email}.",
      typoUseDomain: "Kasuta {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Link võis kopeerimisel lüheneda. Avage see uuesti e-kirjast või kasutage sama saatja uuemas e-kirjas olevat loobumislinki.",
      brokenLinkTitle: "See loobumislink ei tööta",
      confirmBody:
        "{organization} lõpetab loendi {lists} saatmise aadressile {email}.",
      confirmOptOutBody:
        "{organization} lõpetab turunduskirjade saatmise aadressile {email}. Tellimuse või kontoga seotud kirjad võivad endiselt saabuda.",
      confirmOptOutTitle: "Loobuda saatja {organization} kirjadest?",
      confirmTitle: "Loobuda loendist {lists}?",
      noActiveListsBody:
        "Loend, millele see e-kiri saadeti, ei ole enam aktiivne, seega {organization} ei saada sellest enam kirju aadressile {email}.",
      noActiveListsTitle: "Aktiivset loendit loobumiseks pole",
      stoppedAllBody:
        "{organization} ei saada enam uudiskirju ega pakkumisi aadressile {email}. Tellimuse või kontoga seotud kirjad võivad endiselt saabuda.",
      stoppedAllTitle: "Te ei saa enam turunduskirju saatjalt {organization}",
      unsubscribeButton: "Loobu tellimusest",
      unsubscribedBody:
        "{organization} ei saada enam loendit {lists} aadressile {email}.",
      unsubscribedTitle: "Olete tellimusest loobunud",
    },
  },
  fi: {
    common: {
      confirmFailed: "Tilauksen vahvistaminen epäonnistui",
      listAnd: "{a} ja {b}",
      listMore: "{shown} ja {count} muuta",
      managePreferences: "Hallinnoi asetuksia",
      nothingChanged: "Mitään ei muutettu. Yritä hetken kuluttua uudelleen.",
      pageDidntLoad: "Sivua ei voitu ladata",
      stopAllButton: "Lopeta kaikki markkinointisähköpostit",
      stopAllPrompt:
        "Etkö halua mitään markkinointisähköposteja lähettäjältä {organization}?",
      stopMarketingFailed: "Markkinointisähköpostien lopettaminen epäonnistui",
      subscribeFailed: "Tilaaminen epäonnistui",
      theseEmails: "näitä sähköposteja",
      tryAgain: "Yritä uudelleen",
      unsubscribeFailed: "Tilauksen peruuttaminen epäonnistui",
    },
    confirm: {
      brokenLinkBody:
        "Vahvistuslinkit vanhenevat {days} päivässä, ja tämä linkki on saattanut vanhentua tai katketa kopioitaessa. Liity uudelleen tai ota yhteyttä lähettäjään, jos haluat yhä liittyä.",
      brokenLinkTitle: "Tämä vahvistuslinkki ei toimi",
      confirmBody:
        "{organization} lähettää listan {list} viestit osoitteeseen {email}.",
      confirmButton: "Vahvista tilaus",
      confirmedBody:
        "{organization} lähettää listan {list} viestit osoitteeseen {email}.",
      confirmedTitle: "Olet tilannut listan {list}",
      confirmOptedOutNote:
        "Olet aiemmin lopettanut kaikki lähettäjän {organization} markkinointisähköpostit. Vahvistaminen palauttaa vain listan {list}; muut listat pysyvät pois käytöstä.",
      confirmTitle: "Vahvistatko tilauksen listalle {list}?",
      unsubscribedBody:
        "{organization} ei lähetä listaa {list} osoitteeseen {email}. Voit tilata sen uudelleen asetuksistasi.",
      unsubscribedTitle: "Peruutit tilauksen listalta {list}",
    },
    preferences: {
      brokenLinkBody:
        "Linkki on saattanut katketa kopioitaessa. Avaa se uudelleen sähköpostista tai käytä saman lähettäjän uudemman viestin linkkiä.",
      brokenLinkTitle: "Tämä asetuslinkki ei toimi",
      intro: "Listat, joita {organization} lähettää osoitteeseen {email}.",
      noListsIntro: "{organization} ei lähetä listoja osoitteeseen {email}.",
      noListsOptedOutIntro:
        "{organization} ei enää lähetä uutiskirjeitä tai tarjouksia osoitteeseen {email}.",
      noListsTitle: "Et ole millään listalla",
      noticeStopped: "Olet lopettanut kaikki markkinointisähköpostit.",
      noticeSubscribed: "Olet tilannut listan {list}.",
      noticeUnsubscribed: "Olet peruuttanut tilauksen listalta {list}.",
      optedOutIntro:
        "{organization} ei lähetä uutiskirjeitä tai tarjouksia osoitteeseen {email}. Tilaa lista saadaksesi vain sen viestit, etkä muuta.",
      optedOutTitle: "Olet lopettanut kaikki markkinointisähköpostit",
      rateLimitedBody:
        "Liian monta muutosta lähetettiin. Odota hetki ja yritä uudelleen.",
      rateLimitedTitle: "Odota hetki",
      statusPending: "Odottaa vahvistusta",
      statusSubscribed: "Saat nämä",
      statusSubscribedNow: "Tilattu juuri nyt",
      statusUnsubscribed: "Et saa näitä",
      statusUnsubscribedNow: "Peruutettu juuri nyt",
      subscribeAriaLabel: "Tilaa {list}",
      subscribeButton: "Tilaa",
      title: "Valitse mitä saat",
      unsubscribeAriaLabel: "Peruuta {list}",
      unsubscribeButton: "Peruuta tilaus",
    },
    signup: {
      blockedCatchAllError:
        "Anna kelvollinen henkilökohtainen sähköpostiosoite.",
      blockedDisposableError:
        "Käytä sähköpostiosoitetta, joka ei ole kertakäyttöinen.",
      blockedInvalidError:
        "Sähköpostiosoite ei vaikuta kelvolliselta. Tarkista kirjoitusvirheet ja yritä uudelleen.",
      blockedNoMxError:
        "Tämä verkkotunnus ei näytä vastaanottavan sähköpostia. Tarkista kirjoitusvirheet ja yritä uudelleen.",
      blockedRoleError:
        "Jaettuja tai tiimin osoitteita (kuten info@ tai support@) ei hyväksytä. Käytä henkilökohtaista sähköpostiosoitetta.",
      blockedUnknownError:
        "Sähköpostiosoitetta ei voitu vahvistaa. Tarkista kirjoitusvirheet ja yritä uudelleen.",
      captchaFailedError: "Lähetystäsi ei voitu vahvistaa. Yritä uudelleen.",
      defaultButtonLabel: "Tilaa",
      defaultSuccessDouble: "Tarkista sähköpostisi vahvistaaksesi tilauksen.",
      defaultSuccessSingle: "Olet tilannut.",
      emailLabel: "Sähköpostiosoite",
      emailPlaceholder: "nimi@example.com",
      honeypotLabel: "Jätä tämä kenttä tyhjäksi",
      invalidEmailError: "Anna sähköpostiosoite muodossa nimi@example.com.",
      notFoundBody: "Tämä liittymissivu ei ole käytettävissä.",
      notFoundTitle: "Liittymissivua ei löytynyt",
      rateLimitedBody: "Liian monta yritystä. Yritä hetken kuluttua uudelleen.",
      rateLimitedTitle: "Hidasta hieman",
      spamHint:
        "Eikö sähköpostia näy? Tarkista roskapostikansiosi. Vahvistuslinkit vanhenevat {days} päivässä.",
      submittedTabTitle: "Lähetetty —",
      submittedTitleDouble: "Tarkista sähköpostisi",
      submittedTitleSingle: "Olet tilannut",
      typoDidYouMean: "Tarkoititko {email}?",
      typoKeep: "Säilytä",
      typoUpdatedTo: "Päivitetty osoitteeseen {email}.",
      typoUseDomain: "Käytä {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Linkki on saattanut katketa kopioitaessa. Avaa se uudelleen sähköpostista tai käytä saman lähettäjän uudemman viestin peruutuslinkkiä.",
      brokenLinkTitle: "Tämä peruutuslinkki ei toimi",
      confirmBody:
        "{organization} lopettaa listan {lists} lähettämisen osoitteeseen {email}.",
      confirmOptOutBody:
        "{organization} lopettaa markkinointisähköpostien lähettämisen osoitteeseen {email}. Tilausta tai tiliäsi koskevia viestejä saattaa silti saapua.",
      confirmOptOutTitle: "Peruuta tilaus lähettäjältä {organization}?",
      confirmTitle: "Peruuta tilaus listalta {lists}?",
      noActiveListsBody:
        "Lista, jolle tämä sähköposti lähetettiin, ei ole enää aktiivinen, joten {organization} ei lähetä siitä enää viestejä osoitteeseen {email}.",
      noActiveListsTitle: "Ei aktiivista listaa, jolta peruuttaa",
      stoppedAllBody:
        "{organization} ei enää lähetä uutiskirjeitä tai tarjouksia osoitteeseen {email}. Tilausta tai tiliäsi koskevia viestejä saattaa silti saapua.",
      stoppedAllTitle:
        "Et saa enää markkinointisähköposteja lähettäjältä {organization}",
      unsubscribeButton: "Peruuta tilaus",
      unsubscribedBody:
        "{organization} ei enää lähetä listaa {lists} osoitteeseen {email}.",
      unsubscribedTitle: "Tilauksesi on peruutettu",
    },
  },
  fr: {
    common: {
      confirmFailed: "La confirmation de votre inscription a échoué",
      listAnd: "{a} et {b}",
      listMore: "{shown} et {count} de plus",
      managePreferences: "Gérer les préférences",
      nothingChanged: "Rien n’a été modifié. Réessayez dans un instant.",
      pageDidntLoad: "Cette page n’a pas pu être chargée",
      stopAllButton: "Ne plus recevoir d’e-mails marketing",
      stopAllPrompt:
        "Vous ne souhaitez plus recevoir aucun e-mail marketing de {organization} ?",
      stopMarketingFailed: "Impossible d’arrêter les e-mails marketing",
      subscribeFailed: "L’inscription a échoué",
      theseEmails: "ces e-mails",
      tryAgain: "Réessayer",
      unsubscribeFailed: "La désinscription a échoué",
    },
    confirm: {
      brokenLinkBody:
        "Les liens de confirmation expirent après {days} jours, et celui-ci a peut-être expiré ou été tronqué lors de la copie. Inscrivez-vous à nouveau ou contactez l’expéditeur si vous souhaitez toujours vous abonner.",
      brokenLinkTitle: "Ce lien de confirmation ne fonctionne pas",
      confirmBody: "{organization} enverra {list} à {email}.",
      confirmButton: "Confirmer l’inscription",
      confirmedBody: "{organization} enverra {list} à {email}.",
      confirmedTitle: "Vous êtes inscrit à {list}",
      confirmOptedOutNote:
        "Vous avez précédemment arrêté tous les e-mails marketing de {organization}. Confirmer réactive uniquement {list} ; les autres listes restent désactivées.",
      confirmTitle: "Confirmer votre inscription à {list} ?",
      unsubscribedBody:
        "{organization} n’enverra pas {list} à {email}. Vous pouvez vous réinscrire depuis vos préférences.",
      unsubscribedTitle: "Vous êtes désinscrit de {list}",
    },
    preferences: {
      brokenLinkBody:
        "Il a peut-être été tronqué lors de la copie. Ouvrez-le à nouveau depuis l’e-mail ou utilisez le lien d’un message plus récent du même expéditeur.",
      brokenLinkTitle: "Ce lien de préférences ne fonctionne pas",
      intro: "Les listes que {organization} envoie à {email}.",
      noListsIntro: "{organization} n’envoie aucune liste à {email}.",
      noListsOptedOutIntro:
        "{organization} n’enverra plus de newsletters ni d’offres à {email}.",
      noListsTitle: "Vous n’êtes inscrit à aucune liste",
      noticeStopped: "Vous avez arrêté tous les e-mails marketing.",
      noticeSubscribed: "Vous êtes inscrit à {list}.",
      noticeUnsubscribed: "Vous êtes désinscrit de {list}.",
      optedOutIntro:
        "{organization} n’enverra pas de newsletters ni d’offres à {email}. Inscrivez-vous à une liste pour recevoir celle-ci uniquement, et rien d’autre.",
      optedOutTitle: "Vous avez arrêté tous les e-mails marketing",
      rateLimitedBody:
        "Trop de modifications ont été envoyées. Patientez un instant, puis réessayez.",
      rateLimitedTitle: "Patientez un instant",
      statusPending: "En attente de confirmation",
      statusSubscribed: "Vous recevez ces e-mails",
      statusSubscribedNow: "Inscrit à l’instant",
      statusUnsubscribed: "Vous ne recevez pas ces e-mails",
      statusUnsubscribedNow: "Désinscrit à l’instant",
      subscribeAriaLabel: "S’inscrire à {list}",
      subscribeButton: "S’inscrire",
      title: "Choisissez ce que vous recevez",
      unsubscribeAriaLabel: "Se désinscrire de {list}",
      unsubscribeButton: "Se désinscrire",
    },
    signup: {
      blockedCatchAllError:
        "Veuillez saisir une adresse e-mail personnelle valide.",
      blockedDisposableError:
        "Veuillez utiliser une adresse e-mail non jetable.",
      blockedInvalidError:
        "Cette adresse e-mail ne semble pas valide. Vérifiez qu’il n’y a pas de faute de frappe et réessayez.",
      blockedNoMxError:
        "Ce domaine ne semble pas recevoir d’e-mails. Vérifiez qu’il n’y a pas de faute de frappe et réessayez.",
      blockedRoleError:
        "Les adresses partagées ou d’équipe (comme info@ ou support@) ne sont pas acceptées. Veuillez utiliser une adresse personnelle.",
      blockedUnknownError:
        "Cette adresse e-mail n’a pas pu être vérifiée. Vérifiez qu’il n’y a pas de faute de frappe et réessayez.",
      captchaFailedError:
        "Nous n’avons pas pu vérifier votre envoi. Veuillez réessayer.",
      defaultButtonLabel: "S’inscrire",
      defaultSuccessDouble:
        "Consultez votre boîte de réception pour confirmer votre inscription.",
      defaultSuccessSingle: "Vous êtes inscrit.",
      emailLabel: "Adresse e-mail",
      emailPlaceholder: "vous@example.com",
      honeypotLabel: "Laissez ce champ vide",
      invalidEmailError:
        "Saisissez une adresse e-mail telle que nom@example.com.",
      notFoundBody: "Cette page d’inscription n’est pas disponible.",
      notFoundTitle: "Page d’inscription introuvable",
      rateLimitedBody:
        "Trop de tentatives. Veuillez réessayer dans un instant.",
      rateLimitedTitle: "Ralentissez un peu",
      spamHint:
        "Vous ne voyez pas l’e-mail ? Vérifiez votre dossier spam ou courrier indésirable. Les liens de confirmation expirent après {days} jours.",
      submittedTabTitle: "Envoyé —",
      submittedTitleDouble: "Consultez vos e-mails",
      submittedTitleSingle: "Vous êtes inscrit",
      typoDidYouMean: "Vouliez-vous dire {email} ?",
      typoKeep: "Conserver",
      typoUpdatedTo: "Mis à jour vers {email}.",
      typoUseDomain: "Utiliser {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Il a peut-être été tronqué lors de la copie. Ouvrez-le à nouveau depuis l’e-mail ou utilisez le lien de désinscription d’un e-mail plus récent du même expéditeur.",
      brokenLinkTitle: "Ce lien de désinscription ne fonctionne pas",
      confirmBody: "{organization} n’enverra plus {lists} à {email}.",
      confirmOptOutBody:
        "{organization} n’enverra plus d’e-mails marketing à {email}. Des e-mails concernant une commande ou votre compte peuvent encore arriver.",
      confirmOptOutTitle: "Se désinscrire de {organization} ?",
      confirmTitle: "Se désinscrire de {lists} ?",
      noActiveListsBody:
        "La liste à laquelle cet e-mail a été envoyé n’est plus active ; {organization} n’enverra donc plus d’e-mails de cette liste à {email}.",
      noActiveListsTitle: "Aucune liste active à quitter",
      stoppedAllBody:
        "{organization} n’enverra plus de newsletters ni d’offres à {email}. Des e-mails concernant une commande ou votre compte peuvent encore arriver.",
      stoppedAllTitle:
        "Vous ne recevrez plus d’e-mails marketing de {organization}",
      unsubscribeButton: "Se désinscrire",
      unsubscribedBody: "{organization} n’enverra plus {lists} à {email}.",
      unsubscribedTitle: "Vous êtes désinscrit",
    },
  },
  "fr-CA": {
    common: {
      confirmFailed: "La confirmation de votre abonnement a échoué",
      listAnd: "{a} et {b}",
      listMore: "{shown} et {count} autres",
      managePreferences: "Gérer les préférences",
      nothingChanged: "Rien n’a changé. Réessayez dans un instant.",
      pageDidntLoad: "Cette page n’a pas pu charger",
      stopAllButton: "Cesser tous les courriels marketing",
      stopAllPrompt:
        "Vous ne voulez plus recevoir de courriels marketing de {organization} ?",
      stopMarketingFailed: "Impossible de cesser les courriels marketing",
      subscribeFailed: "L’abonnement a échoué",
      theseEmails: "ces courriels",
      tryAgain: "Réessayer",
      unsubscribeFailed: "Le désabonnement a échoué",
    },
    confirm: {
      brokenLinkBody:
        "Les liens de confirmation expirent après {days} jours, et celui-ci est peut-être expiré ou tronqué. Abonnez-vous de nouveau ou contactez l’expéditeur si vous voulez toujours vous joindre à la liste.",
      brokenLinkTitle: "Ce lien de confirmation ne fonctionne pas",
      confirmBody: "{organization} enverra {list} à {email}.",
      confirmButton: "Confirmer l’abonnement",
      confirmedBody: "{organization} enverra {list} à {email}.",
      confirmedTitle: "Vous êtes abonné à {list}",
      confirmOptedOutNote:
        "Vous avez déjà cessé tous les courriels marketing de {organization}. La confirmation réactive seulement {list} ; les autres listes demeurent désactivées.",
      confirmTitle: "Confirmer votre abonnement à {list} ?",
      unsubscribedBody:
        "{organization} n’enverra pas {list} à {email}. Vous pouvez vous réabonner dans vos préférences.",
      unsubscribedTitle: "Vous êtes désabonné de {list}",
    },
    preferences: {
      brokenLinkBody:
        "Il a peut-être été tronqué lors de la copie. Ouvrez-le de nouveau à partir du courriel ou utilisez le lien d’un courriel plus récent du même expéditeur.",
      brokenLinkTitle: "Ce lien de préférences ne fonctionne pas",
      intro: "Les listes que {organization} envoie à {email}.",
      noListsIntro: "{organization} n’envoie aucune liste à {email}.",
      noListsOptedOutIntro:
        "{organization} n’enverra plus d’infolettres ni d’offres à {email}.",
      noListsTitle: "Vous n’êtes abonné à aucune liste",
      noticeStopped: "Vous avez cessé tous les courriels marketing.",
      noticeSubscribed: "Vous êtes abonné à {list}.",
      noticeUnsubscribed: "Vous êtes désabonné de {list}.",
      optedOutIntro:
        "{organization} n’enverra pas d’infolettres ni d’offres à {email}. Abonnez-vous à une liste pour la recevoir de nouveau, et rien d’autre.",
      optedOutTitle: "Vous avez cessé tous les courriels marketing",
      rateLimitedBody:
        "Trop de modifications ont été soumises. Attendez un instant et réessayez.",
      rateLimitedTitle: "Attendez un instant",
      statusPending: "En attente de confirmation",
      statusSubscribed: "Vous recevez ces courriels",
      statusSubscribedNow: "Abonné à l’instant",
      statusUnsubscribed: "Vous ne recevez pas ces courriels",
      statusUnsubscribedNow: "Désabonné à l’instant",
      subscribeAriaLabel: "S’abonner à {list}",
      subscribeButton: "S’abonner",
      title: "Choisissez ce que vous recevez",
      unsubscribeAriaLabel: "Se désabonner de {list}",
      unsubscribeButton: "Se désabonner",
    },
    signup: {
      blockedCatchAllError:
        "Veuillez entrer une adresse courriel personnelle valide.",
      blockedDisposableError:
        "Veuillez utiliser une adresse courriel non jetable.",
      blockedInvalidError:
        "Cette adresse courriel ne semble pas valide. Vérifiez les fautes de frappe et réessayez.",
      blockedNoMxError:
        "Ce domaine ne semble pas accepter de courriels. Vérifiez les fautes de frappe et réessayez.",
      blockedRoleError:
        "Les adresses partagées ou d’équipe (comme info@ ou support@) ne sont pas acceptées. Veuillez utiliser une adresse courriel personnelle.",
      blockedUnknownError:
        "Cette adresse courriel n’a pas pu être vérifiée. Vérifiez les fautes de frappe et réessayez.",
      captchaFailedError:
        "Nous n’avons pas pu vérifier votre envoi. Veuillez réessayer.",
      defaultButtonLabel: "S’abonner",
      defaultSuccessDouble:
        "Vérifiez vos courriels pour confirmer votre abonnement.",
      defaultSuccessSingle: "Vous êtes abonné.",
      emailLabel: "Adresse courriel",
      emailPlaceholder: "vous@example.com",
      honeypotLabel: "Laissez ce champ vide",
      invalidEmailError: "Entrez une adresse courriel comme nom@example.com.",
      notFoundBody: "Cette page d’abonnement n’est pas disponible.",
      notFoundTitle: "Page d’abonnement introuvable",
      rateLimitedBody:
        "Trop de tentatives. Veuillez réessayer dans un instant.",
      rateLimitedTitle: "Ralentissez un peu",
      spamHint:
        "Vous ne voyez pas le courriel ? Vérifiez votre dossier de courrier indésirable. Les liens de confirmation expirent après {days} jours.",
      submittedTabTitle: "Envoyé —",
      submittedTitleDouble: "Vérifiez vos courriels",
      submittedTitleSingle: "Vous êtes abonné",
      typoDidYouMean: "Vouliez-vous dire {email} ?",
      typoKeep: "Conserver",
      typoUpdatedTo: "Modifié pour {email}.",
      typoUseDomain: "Utiliser {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Il a peut-être été tronqué lors de la copie. Ouvrez-le de nouveau à partir du courriel ou utilisez le lien de désabonnement d’un courriel plus récent du même expéditeur.",
      brokenLinkTitle: "Ce lien de désabonnement ne fonctionne pas",
      confirmBody: "{organization} cessera d’envoyer {lists} à {email}.",
      confirmOptOutBody:
        "{organization} cessera d’envoyer des courriels marketing à {email}. Des courriels concernant une commande ou votre compte peuvent encore arriver.",
      confirmOptOutTitle: "Vous désabonner de {organization} ?",
      confirmTitle: "Vous désabonner de {lists} ?",
      noActiveListsBody:
        "La liste à laquelle ce courriel a été envoyé n’est plus active ; {organization} n’enverra donc plus de courriels de cette liste à {email}.",
      noActiveListsTitle: "Aucune liste active dont vous désabonner",
      stoppedAllBody:
        "{organization} n’enverra plus d’infolettres ni d’offres à {email}. Des courriels concernant une commande ou votre compte peuvent encore arriver.",
      stoppedAllTitle:
        "Vous ne recevrez plus de courriels marketing de {organization}",
      unsubscribeButton: "Se désabonner",
      unsubscribedBody: "{organization} n’enverra plus {lists} à {email}.",
      unsubscribedTitle: "Vous êtes désabonné",
    },
  },
  hu: {
    common: {
      confirmFailed: "A feliratkozás megerősítése nem sikerült",
      listAnd: "{a} és {b}",
      listMore: "{shown} és még {count}",
      managePreferences: "Beállítások kezelése",
      nothingChanged: "Semmi nem változott. Próbálja újra egy pillanat múlva.",
      pageDidntLoad: "Az oldal nem töltődött be",
      stopAllButton: "Összes marketing e-mail leállítása",
      stopAllPrompt:
        "Nem szeretne marketing e-maileket kapni tőle: {organization}?",
      stopMarketingFailed: "A marketing e-mailek leállítása nem sikerült",
      subscribeFailed: "A feliratkozás nem sikerült",
      theseEmails: "ezeket az e-maileket",
      tryAgain: "Próbálja újra",
      unsubscribeFailed: "A leiratkozás nem sikerült",
    },
    confirm: {
      brokenLinkBody:
        "A megerősítő linkek {days} nap után lejárnak, és ez a link lejárt vagy megsérült másolás közben. Iratkozzon fel újra, vagy vegye fel a kapcsolatot a feladóval.",
      brokenLinkTitle: "Ez a megerősítő link nem működik",
      confirmBody:
        "{organization} a(z) {list} listát a(z) {email} címre fogja küldeni.",
      confirmButton: "Feliratkozás megerősítése",
      confirmedBody:
        "{organization} a(z) {list} listát a(z) {email} címre fogja küldeni.",
      confirmedTitle: "Feliratkozott erre: {list}",
      confirmOptedOutNote:
        "Korábban leállította {organization} minden marketing e-mailjét. A megerősítés csak a(z) {list} listát indítja újra; a többi lista kikapcsolva marad.",
      confirmTitle: "Megerősíti a feliratkozást erre: {list}?",
      unsubscribedBody:
        "{organization} nem küldi a(z) {list} listát a(z) {email} címre. A beállításokban bármikor újra feliratkozhat.",
      unsubscribedTitle: "Leiratkozott erről: {list}",
    },
    preferences: {
      brokenLinkBody:
        "Lehet, hogy másoláskor megsérült. Nyissa meg újra az e-mailből, vagy használja ugyanazon feladó újabb levelében lévő linket.",
      brokenLinkTitle: "Ez a beállítási link nem működik",
      intro: "A listák, amelyeket {organization} a(z) {email} címre küld.",
      noListsIntro: "{organization} nem küld listákat a(z) {email} címre.",
      noListsOptedOutIntro:
        "{organization} nem küld többé hírleveleket vagy ajánlatokat a(z) {email} címre.",
      noListsTitle: "Nincs feliratkozva egyetlen listára sem",
      noticeStopped: "Leállította az összes marketing e-mailt.",
      noticeSubscribed: "Feliratkozott erre: {list}.",
      noticeUnsubscribed: "Leiratkozott erről: {list}.",
      optedOutIntro:
        "{organization} nem küld hírleveleket vagy ajánlatokat a(z) {email} címre. Iratkozzon fel egy listára, ha csak azt szeretné újra megkapni.",
      optedOutTitle: "Leállította az összes marketing e-mailt",
      rateLimitedBody:
        "Túl sok módosítás érkezett. Várjon egy pillanatot, majd próbálja újra.",
      rateLimitedTitle: "Várjon egy pillanatot",
      statusPending: "Megerősítésre vár",
      statusSubscribed: "Megkapja ezeket",
      statusSubscribedNow: "Most feliratkozva",
      statusUnsubscribed: "Nem kapja ezeket",
      statusUnsubscribedNow: "Most leiratkozva",
      subscribeAriaLabel: "Feliratkozás erre: {list}",
      subscribeButton: "Feliratkozás",
      title: "Válassza ki, mit szeretne kapni",
      unsubscribeAriaLabel: "Leiratkozás erről: {list}",
      unsubscribeButton: "Leiratkozás",
    },
    signup: {
      blockedCatchAllError:
        "Kérjük, adjon meg egy érvényes személyes e-mail-címet.",
      blockedDisposableError: "Kérjük, ne használjon eldobható e-mail-címet.",
      blockedInvalidError:
        "Ez az e-mail-cím nem tűnik érvényesnek. Ellenőrizze az elírásokat, és próbálja újra.",
      blockedNoMxError:
        "Úgy tűnik, ez a domain nem fogad e-maileket. Ellenőrizze az elírásokat, és próbálja újra.",
      blockedRoleError:
        "Megosztott vagy csapat e-mail-címek (pl. info@ vagy support@) nem fogadhatók el. Kérjük, használjon személyes e-mail-címet.",
      blockedUnknownError:
        "Ezt az e-mail-címet nem sikerült ellenőrizni. Ellenőrizze az elírásokat, és próbálja újra.",
      captchaFailedError:
        "Nem sikerült ellenőrizni a beküldést. Kérjük, próbálja újra.",
      defaultButtonLabel: "Feliratkozás",
      defaultSuccessDouble:
        "Ellenőrizze az e-mail-fiókját a feliratkozás megerősítéséhez.",
      defaultSuccessSingle: "Sikeresen feliratkozott.",
      emailLabel: "E-mail-cím",
      emailPlaceholder: "nev@example.com",
      honeypotLabel: "Hagyja üresen ezt a mezőt",
      invalidEmailError: "Adjon meg egy e-mail-címet, például nev@example.com.",
      notFoundBody: "Ez a feliratkozási oldal nem érhető el.",
      notFoundTitle: "A feliratkozási oldal nem található",
      rateLimitedBody:
        "Túl sok próbálkozás. Kérjük, próbálja újra egy pillanat múlva.",
      rateLimitedTitle: "Lassítson egy kicsit",
      spamHint:
        "Nem látja az e-mailt? Ellenőrizze a spam mappát. A megerősítő linkek {days} nap után lejárnak.",
      submittedTabTitle: "Elküldve —",
      submittedTitleDouble: "Ellenőrizze az e-mailjeit",
      submittedTitleSingle: "Sikeresen feliratkozott",
      typoDidYouMean: "Erre gondolt: {email}?",
      typoKeep: "Megtartás",
      typoUpdatedTo: "Frissítve erre: {email}.",
      typoUseDomain: "{domain} használata",
    },
    unsubscribe: {
      brokenLinkBody:
        "Lehet, hogy másoláskor megsérült. Nyissa meg újra az e-mailből, vagy használja ugyanazon feladó újabb e-mailjében lévő leiratkozási linket.",
      brokenLinkTitle: "Ez a leiratkozási link nem működik",
      confirmBody:
        "{organization} nem fogja többé elküldeni a(z) {lists} leveleket a(z) {email} címre.",
      confirmOptOutBody:
        "{organization} nem küld többé marketing e-maileket a(z) {email} címre. Rendeléssel vagy fiókjával kapcsolatos e-mailek továbbra is érkezhetnek.",
      confirmOptOutTitle: "Leiratkozás innen: {organization}?",
      confirmTitle: "Leiratkozás erről: {lists}?",
      noActiveListsBody:
        "A lista, amelyre ezt az e-mailt küldték, már nem aktív, így {organization} nem küld többé leveleket belőle a(z) {email} címre.",
      noActiveListsTitle: "Nincs aktív lista a leiratkozáshoz",
      stoppedAllBody:
        "{organization} nem küld többé hírleveleket vagy ajánlatokat a(z) {email} címre. Rendeléssel vagy fiókjával kapcsolatos e-mailek továbbra is érkezhetnek.",
      stoppedAllTitle:
        "Nem kap többé marketing e-maileket tőle: {organization}",
      unsubscribeButton: "Leiratkozás",
      unsubscribedBody:
        "{organization} nem küldi többé a(z) {lists} leveleket a(z) {email} címre.",
      unsubscribedTitle: "Leiratkozott",
    },
  },
  is: {
    common: {
      confirmFailed: "Ekki tókst að staðfesta áskriftina þína",
      listAnd: "{a} og {b}",
      listMore: "{shown} og {count} til viðbótar",
      managePreferences: "Stjórna stillingum",
      nothingChanged: "Ekkert breyttist. Reyndu aftur eftir augnablik.",
      pageDidntLoad: "Síðan hlóðst ekki",
      stopAllButton: "Stöðva allan markaðspóst",
      stopAllPrompt: "Viltu ekki fá neinn markaðspóst frá {organization}?",
      stopMarketingFailed: "Ekki tókst að stöðva markaðspóst",
      subscribeFailed: "Ekki tókst að gerast áskrifandi",
      theseEmails: "þessa tölvupósta",
      tryAgain: "Reyna aftur",
      unsubscribeFailed: "Afskráning mistókst",
    },
    confirm: {
      brokenLinkBody:
        "Staðfestingartenglar renna út eftir {days} daga og þessi kann að vera útrunninn eða styttur við afritun. Skráðu þig aftur eða hafðu samband við sendanda ef þú vilt enn vera með.",
      brokenLinkTitle: "Þessi staðfestingartengill virkar ekki",
      confirmBody: "{organization} mun senda {list} á {email}.",
      confirmButton: "Staðfesta áskrift",
      confirmedBody: "{organization} mun senda {list} á {email}.",
      confirmedTitle: "Þú ert skráð(ur) á {list}",
      confirmOptedOutNote:
        "Þú stöðvaðir áður allan markaðspóst frá {organization}. Staðfesting virkjar aðeins {list} aftur; aðrir listar haldast óvirkir.",
      confirmTitle: "Staðfesta áskrift að {list}?",
      unsubscribedBody:
        "{organization} sendir ekki {list} á {email}. Þú getur skráð þig aftur í stillingunum þínum.",
      unsubscribedTitle: "Þú afskráðir þig af {list}",
    },
    preferences: {
      brokenLinkBody:
        "Hann gæti hafa styst við afritun. Opnaðu hann aftur úr tölvupóstinum eða notaðu tengilinn í nýrri pósti frá sama sendanda.",
      brokenLinkTitle: "Þessi stillingatengill virkar ekki",
      intro: "Listarnir sem {organization} sendir á {email}.",
      noListsIntro: "{organization} sendir enga lista á {email}.",
      noListsOptedOutIntro:
        "{organization} sendir ekki fréttabréf eða tilboð á {email} aftur.",
      noListsTitle: "Þú ert ekki á neinum listum",
      noticeStopped: "Þú hefur stöðvað allan markaðspóst.",
      noticeSubscribed: "Þú ert nú skráð(ur) á {list}.",
      noticeUnsubscribed: "Þú hefur afskráð þig af {list}.",
      optedOutIntro:
        "{organization} sendir ekki fréttabréf eða tilboð á {email}. Skráðu þig á lista til að fá aðeins hann aftur og ekkert annað.",
      optedOutTitle: "Þú hefur stöðvað allan markaðspóst",
      rateLimitedBody:
        "Of margar breytingar voru sendar. Bíddu augnablik og reyndu aftur.",
      rateLimitedTitle: "Bíddu augnablik",
      statusPending: "Bíður staðfestingar",
      statusSubscribed: "Þú færð þessa pósta",
      statusSubscribedNow: "Skráð(ur) rétt í þessu",
      statusUnsubscribed: "Þú færð ekki þessa pósta",
      statusUnsubscribedNow: "Afskráð(ur) rétt í þessu",
      subscribeAriaLabel: "Skrá á {list}",
      subscribeButton: "Skrá",
      title: "Veldu hvað þú vilt fá",
      unsubscribeAriaLabel: "Afskrá af {list}",
      unsubscribeButton: "Afskrá",
    },
    signup: {
      blockedCatchAllError: "Vinsamlegast sláðu inn gilt persónulegt netfang.",
      blockedDisposableError:
        "Vinsamlegast notaðu netfang sem er ekki tímabundið.",
      blockedInvalidError:
        "Þetta netfang virðist ekki vera gilt. Athugaðu innsláttarvillur og reyndu aftur.",
      blockedNoMxError:
        "Þetta lén virðist ekki taka við pósti. Athugaðu innsláttarvillur og reyndu aftur.",
      blockedRoleError:
        "Sameiginleg netföng eða hópanetföng (eins og info@ eða support@) eru ekki samþykkt. Vinsamlegast notaðu persónulegt netfang.",
      blockedUnknownError:
        "Ekki tókst að staðfesta þetta netfang. Athugaðu innsláttarvillur og reyndu aftur.",
      captchaFailedError: "Ekki tókst að staðfesta sendinguna. Reyndu aftur.",
      defaultButtonLabel: "Skrá",
      defaultSuccessDouble:
        "Athugaðu tölvupóstinn þinn til að staðfesta áskriftina.",
      defaultSuccessSingle: "Þú ert skráð(ur).",
      emailLabel: "Netfang",
      emailPlaceholder: "nafn@example.com",
      honeypotLabel: "Skildu þennan reit eftir auðan",
      invalidEmailError: "Sláðu inn netfang eins og nafn@example.com.",
      notFoundBody: "Þessi skráningarsíða er ekki tiltæk.",
      notFoundTitle: "Skráningarsíða fannst ekki",
      rateLimitedBody: "Of margar tilraunir. Reyndu aftur eftir augnablik.",
      rateLimitedTitle: "Hægðu aðeins á",
      spamHint:
        "Sérðu ekki póstinn? Athugaðu ruslpóstmöppuna. Staðfestingartenglar renna út eftir {days} daga.",
      submittedTabTitle: "Sent —",
      submittedTitleDouble: "Athugaðu tölvupóstinn þinn",
      submittedTitleSingle: "Þú ert skráð(ur)",
      typoDidYouMean: "Áttirðu við {email}?",
      typoKeep: "Halda",
      typoUpdatedTo: "Uppfært í {email}.",
      typoUseDomain: "Nota {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Hann gæti hafa styst við afritun. Opnaðu hann aftur úr tölvupóstinum eða notaðu afskráningartengilinn í nýrri pósti frá sama sendanda.",
      brokenLinkTitle: "Þessi afskráningartengill virkar ekki",
      confirmBody: "{organization} hættir að senda {lists} á {email}.",
      confirmOptOutBody:
        "{organization} hættir að senda markaðspóst á {email}. Póstar um pöntun eða reikninginn þinn geta samt borist.",
      confirmOptOutTitle: "Afskrá frá {organization}?",
      confirmTitle: "Afskrá af {lists}?",
      noActiveListsBody:
        "Listinn sem þessi póstur var sendur á er ekki lengur virkur, svo {organization} sendir ekki póst af honum á {email} aftur.",
      noActiveListsTitle: "Enginn virkur listi til að afskrá af",
      stoppedAllBody:
        "{organization} sendir ekki fréttabréf eða tilboð á {email} aftur. Póstar um pöntun eða reikninginn þinn geta samt borist.",
      stoppedAllTitle: "Þú færð ekki markaðspóst frá {organization}",
      unsubscribeButton: "Afskrá",
      unsubscribedBody: "{organization} sendir ekki {lists} á {email} aftur.",
      unsubscribedTitle: "Þú ert afskráð(ur)",
    },
  },
  it: {
    common: {
      confirmFailed: "Impossibile confermare l’iscrizione",
      listAnd: "{a} e {b}",
      listMore: "{shown} e altri {count}",
      managePreferences: "Gestisci preferenze",
      nothingChanged: "Non è stato modificato nulla. Riprova tra un momento.",
      pageDidntLoad: "Impossibile caricare questa pagina",
      stopAllButton: "Interrompi tutte le email di marketing",
      stopAllPrompt:
        "Non vuoi ricevere nessuna email di marketing da {organization}?",
      stopMarketingFailed: "Impossibile interrompere le email di marketing",
      subscribeFailed: "Iscrizione non riuscita",
      theseEmails: "queste email",
      tryAgain: "Riprova",
      unsubscribeFailed: "Disiscrizione non riuscita",
    },
    confirm: {
      brokenLinkBody:
        "I link di conferma scadono dopo {days} giorni; questo potrebbe essere scaduto o troncato durante la copia. Iscriviti di nuovo o contatta il mittente se vuoi ancora iscriverti.",
      brokenLinkTitle: "Questo link di conferma non funziona",
      confirmBody: "{organization} invierà {list} a {email}.",
      confirmButton: "Conferma iscrizione",
      confirmedBody: "{organization} invierà {list} a {email}.",
      confirmedTitle: "Sei iscritto a {list}",
      confirmOptedOutNote:
        "In precedenza avevi interrotto tutte le email di marketing da {organization}. Confermando riattiverai solo {list}; le altre liste resteranno disattivate.",
      confirmTitle: "Confermi l’iscrizione a {list}?",
      unsubscribedBody:
        "{organization} non invierà {list} a {email}. Puoi iscriverti di nuovo nelle preferenze.",
      unsubscribedTitle: "Ti sei disiscritto da {list}",
    },
    preferences: {
      brokenLinkBody:
        "Potrebbe essere stato troncato durante la copia. Riaprilo dall’email o usa il link presente in un messaggio più recente dello stesso mittente.",
      brokenLinkTitle: "Questo link alle preferenze non funziona",
      intro: "Le liste che {organization} invia a {email}.",
      noListsIntro: "{organization} non invia alcuna lista a {email}.",
      noListsOptedOutIntro:
        "{organization} non invierà più newsletter o offerte a {email}.",
      noListsTitle: "Non sei iscritto ad alcuna lista",
      noticeStopped: "Hai interrotto tutte le email di marketing.",
      noticeSubscribed: "Sei iscritto a {list}.",
      noticeUnsubscribed: "Ti sei disiscritto da {list}.",
      optedOutIntro:
        "{organization} non invierà newsletter o offerte a {email}. Iscriviti a una lista per ricevere solo quella e nient’altro.",
      optedOutTitle: "Hai interrotto tutte le email di marketing",
      rateLimitedBody:
        "Sono state inviate troppe modifiche. Attendi un momento e riprova.",
      rateLimitedTitle: "Attendi un momento",
      statusPending: "In attesa di conferma",
      statusSubscribed: "Le ricevi",
      statusSubscribedNow: "Iscritto ora",
      statusUnsubscribed: "Non le ricevi",
      statusUnsubscribedNow: "Disiscritto ora",
      subscribeAriaLabel: "Iscriviti a {list}",
      subscribeButton: "Iscriviti",
      title: "Scegli cosa ricevere",
      unsubscribeAriaLabel: "Disiscriviti da {list}",
      unsubscribeButton: "Disiscriviti",
    },
    signup: {
      blockedCatchAllError: "Inserisci un indirizzo email personale valido.",
      blockedDisposableError: "Usa un indirizzo email non temporaneo.",
      blockedInvalidError:
        "Questo indirizzo email non sembra valido. Controlla eventuali errori e riprova.",
      blockedNoMxError:
        "Questo dominio non sembra accettare email. Controlla eventuali errori e riprova.",
      blockedRoleError:
        "Gli indirizzi condivisi o di team (come info@ o support@) non sono accettati. Usa un indirizzo email personale.",
      blockedUnknownError:
        "Non è stato possibile verificare questo indirizzo email. Controlla eventuali errori e riprova.",
      captchaFailedError: "Non siamo riusciti a verificare l’invio. Riprova.",
      defaultButtonLabel: "Iscriviti",
      defaultSuccessDouble:
        "Controlla la tua email per confermare l’iscrizione.",
      defaultSuccessSingle: "Sei iscritto.",
      emailLabel: "Indirizzo email",
      emailPlaceholder: "tu@example.com",
      honeypotLabel: "Lascia vuoto questo campo",
      invalidEmailError: "Inserisci un indirizzo email come nome@example.com.",
      notFoundBody: "Questa pagina di iscrizione non è disponibile.",
      notFoundTitle: "Pagina di iscrizione non trovata",
      rateLimitedBody: "Troppi tentativi. Riprova tra un momento.",
      rateLimitedTitle: "Rallenta un attimo",
      spamHint:
        "Non vedi l’email? Controlla la cartella spam o posta indesiderata. I link di conferma scadono dopo {days} giorni.",
      submittedTabTitle: "Inviato —",
      submittedTitleDouble: "Controlla la tua email",
      submittedTitleSingle: "Sei iscritto",
      typoDidYouMean: "Intendevi {email}?",
      typoKeep: "Mantieni",
      typoUpdatedTo: "Aggiornato a {email}.",
      typoUseDomain: "Usa {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Potrebbe essere stato troncato durante la copia. Riaprilo dall’email o usa il link di disiscrizione presente in un’email più recente dello stesso mittente.",
      brokenLinkTitle: "Questo link di disiscrizione non funziona",
      confirmBody: "{organization} smetterà di inviare {lists} a {email}.",
      confirmOptOutBody:
        "{organization} smetterà di inviare email di marketing a {email}. Potresti comunque ricevere email relative a un ordine o al tuo account.",
      confirmOptOutTitle: "Disiscriverti da {organization}?",
      confirmTitle: "Disiscriverti da {lists}?",
      noActiveListsBody:
        "La lista a cui è stata inviata questa email non è più attiva, quindi {organization} non invierà più email da essa a {email}.",
      noActiveListsTitle: "Nessuna lista attiva da cui disiscriversi",
      stoppedAllBody:
        "{organization} non invierà più newsletter o offerte a {email}. Potresti comunque ricevere email relative a un ordine o al tuo account.",
      stoppedAllTitle: "Non riceverai più email di marketing da {organization}",
      unsubscribeButton: "Disiscriviti",
      unsubscribedBody: "{organization} non invierà più {lists} a {email}.",
      unsubscribedTitle: "Ti sei disiscritto",
    },
  },
  lt: {
    common: {
      confirmFailed: "Nepavyko patvirtinti prenumeratos",
      listAnd: "{a} ir {b}",
      listMore: "{shown} ir dar {count}",
      managePreferences: "Tvarkyti nustatymus",
      nothingChanged: "Nieko nepakeista. Bandykite dar kartą po akimirkos.",
      pageDidntLoad: "Šio puslapio nepavyko įkelti",
      stopAllButton: "Sustabdyti visus rinkodaros laiškus",
      stopAllPrompt:
        "Nenorite gauti jokių rinkodaros laiškų iš {organization}?",
      stopMarketingFailed: "Nepavyko sustabdyti rinkodaros laiškų",
      subscribeFailed: "Prenumeruoti nepavyko",
      theseEmails: "šiuos laiškus",
      tryAgain: "Bandyti dar kartą",
      unsubscribeFailed: "Atsisakyti prenumeratos nepavyko",
    },
    confirm: {
      brokenLinkBody:
        "Patvirtinimo nuorodos galioja {days} d., todėl ši galėjo nebegalioti arba nutrūkti kopijuojant. Užsiprenumeruokite iš naujo arba susisiekite su siuntėju.",
      brokenLinkTitle: "Ši patvirtinimo nuoroda neveikia",
      confirmBody: "{organization} siųs {list} adresu {email}.",
      confirmButton: "Patvirtinti prenumeratą",
      confirmedBody: "{organization} siųs {list} adresu {email}.",
      confirmedTitle: "Užsiprenumeravote {list}",
      confirmOptedOutNote:
        "Anksčiau sustabdėte visus {organization} rinkodaros laiškus. Patvirtinus bus atnaujintas tik sąrašas {list}; kiti sąrašai liks išjungti.",
      confirmTitle: "Patvirtinti {list} prenumeratą?",
      unsubscribedBody:
        "{organization} nesiųs {list} adresu {email}. Galite vėl užsiprenumeruoti nustatymuose.",
      unsubscribedTitle: "Atsisakėte {list} prenumeratos",
    },
    preferences: {
      brokenLinkBody:
        "Ji galėjo nutrūkti kopijuojant. Atidarykite ją iš naujo iš el. laiško arba naudokite nuorodą naujesniame to paties siuntėjo laiške.",
      brokenLinkTitle: "Ši nustatymų nuoroda neveikia",
      intro: "Sąrašai, kuriuos {organization} siunčia adresu {email}.",
      noListsIntro: "{organization} nesiunčia jokių sąrašų adresu {email}.",
      noListsOptedOutIntro:
        "{organization} daugiau nesiųs naujienlaiškių ar pasiūlymų adresu {email}.",
      noListsTitle: "Nesate jokiame sąraše",
      noticeStopped: "Sustabdėte visus rinkodaros laiškus.",
      noticeSubscribed: "Užsiprenumeravote {list}.",
      noticeUnsubscribed: "Atsisakėte {list} prenumeratos.",
      optedOutIntro:
        "{organization} nesiųs naujienlaiškių ar pasiūlymų adresu {email}. Užsiprenumeruokite sąrašą, kad gautumėte tik jį ir nieko daugiau.",
      optedOutTitle: "Sustabdėte visus rinkodaros laiškus",
      rateLimitedBody:
        "Pateikta per daug pakeitimų. Šiek tiek palaukite ir bandykite dar kartą.",
      rateLimitedTitle: "Akimirką palaukite",
      statusPending: "Laukiama patvirtinimo",
      statusSubscribed: "Gaunate šiuos laiškus",
      statusSubscribedNow: "Ką tik užsiprenumeruota",
      statusUnsubscribed: "Negaunate šių laiškų",
      statusUnsubscribedNow: "Ką tik atsisakyta",
      subscribeAriaLabel: "Prenumeruoti {list}",
      subscribeButton: "Prenumeruoti",
      title: "Pasirinkite, ką norite gauti",
      unsubscribeAriaLabel: "Atsisakyti {list}",
      unsubscribeButton: "Atsisakyti",
    },
    signup: {
      blockedCatchAllError: "Įveskite galiojantį asmeninį el. pašto adresą.",
      blockedDisposableError:
        "Naudokite nuolatinį, ne laikiną el. pašto adresą.",
      blockedInvalidError:
        "Šis el. pašto adresas neatrodo galiojantis. Patikrinkite rašybą ir bandykite dar kartą.",
      blockedNoMxError:
        "Atrodo, kad šis domenas nepriima el. laiškų. Patikrinkite rašybą ir bandykite dar kartą.",
      blockedRoleError:
        "Bendri ar komandos adresai (pvz., info@ ar support@) nepriimami. Naudokite asmeninį el. pašto adresą.",
      blockedUnknownError:
        "Nepavyko patikrinti šio el. pašto adreso. Patikrinkite rašybą ir bandykite dar kartą.",
      captchaFailedError:
        "Nepavyko patvirtinti jūsų pateikimo. Bandykite dar kartą.",
      defaultButtonLabel: "Prenumeruoti",
      defaultSuccessDouble:
        "Patikrinkite el. paštą, kad patvirtintumėte prenumeratą.",
      defaultSuccessSingle: "Užsiprenumeravote.",
      emailLabel: "El. pašto adresas",
      emailPlaceholder: "vardas@example.com",
      honeypotLabel: "Palikite šį lauką tuščią",
      invalidEmailError: "Įveskite el. pašto adresą, pvz., vardas@example.com.",
      notFoundBody: "Šis registracijos puslapis nepasiekiamas.",
      notFoundTitle: "Registracijos puslapis nerastas",
      rateLimitedBody: "Per daug bandymų. Bandykite dar kartą po akimirkos.",
      rateLimitedTitle: "Šiek tiek sulėtinkite",
      spamHint:
        "Nematote laiško? Patikrinkite šlamšto aplanką. Patvirtinimo nuorodos galioja {days} d.",
      submittedTabTitle: "Pateikta —",
      submittedTitleDouble: "Patikrinkite el. paštą",
      submittedTitleSingle: "Užsiprenumeravote",
      typoDidYouMean: "Ar turėjote omenyje {email}?",
      typoKeep: "Palikti",
      typoUpdatedTo: "Atnaujinta į {email}.",
      typoUseDomain: "Naudoti {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Ji galėjo nutrūkti kopijuojant. Atidarykite ją iš naujo iš el. laiško arba naudokite atsisakymo nuorodą naujesniame to paties siuntėjo laiške.",
      brokenLinkTitle: "Ši atsisakymo nuoroda neveikia",
      confirmBody: "{organization} nebesiųs {lists} adresu {email}.",
      confirmOptOutBody:
        "{organization} nebesiųs rinkodaros laiškų adresu {email}. Laiškai apie užsakymą ar jūsų paskyrą vis tiek gali būti siunčiami.",
      confirmOptOutTitle: "Atsisakyti {organization} laiškų?",
      confirmTitle: "Atsisakyti {lists}?",
      noActiveListsBody:
        "Sąrašas, kuriam buvo išsiųstas šis laiškas, nebėra aktyvus, todėl {organization} daugiau nesiųs jo laiškų adresu {email}.",
      noActiveListsTitle: "Nėra aktyvaus sąrašo, kurio galima atsisakyti",
      stoppedAllBody:
        "{organization} daugiau nesiųs naujienlaiškių ar pasiūlymų adresu {email}. Laiškai apie užsakymą ar jūsų paskyrą vis tiek gali būti siunčiami.",
      stoppedAllTitle: "Nebegausite rinkodaros laiškų iš {organization}",
      unsubscribeButton: "Atsisakyti prenumeratos",
      unsubscribedBody: "{organization} daugiau nesiųs {lists} adresu {email}.",
      unsubscribedTitle: "Atsisakėte prenumeratos",
    },
  },
  lv: {
    common: {
      confirmFailed: "Neizdevās apstiprināt abonementu",
      listAnd: "{a} un {b}",
      listMore: "{shown} un vēl {count}",
      managePreferences: "Pārvaldīt preferences",
      nothingChanged: "Nekas netika mainīts. Mēģiniet vēlreiz pēc brīža.",
      pageDidntLoad: "Šo lapu neizdevās ielādēt",
      stopAllButton: "Apturēt visus mārketinga e-pastus",
      stopAllPrompt:
        "Nevēlaties saņemt nevienu mārketinga e-pastu no {organization}?",
      stopMarketingFailed: "Neizdevās apturēt mārketinga e-pastus",
      subscribeFailed: "Neizdevās abonēt",
      theseEmails: "šos e-pastus",
      tryAgain: "Mēģināt vēlreiz",
      unsubscribeFailed: "Neizdevās atteikties no abonementa",
    },
    confirm: {
      brokenLinkBody:
        "Apstiprinājuma saišu derīgums ir {days} dienas, un šī saite var būt beigusies vai aprauta kopējot. Pierakstieties vēlreiz vai sazinieties ar sūtītāju.",
      brokenLinkTitle: "Šī apstiprinājuma saite nedarbojas",
      confirmBody: "{organization} sūtīs {list} uz {email}.",
      confirmButton: "Apstiprināt abonementu",
      confirmedBody: "{organization} sūtīs {list} uz {email}.",
      confirmedTitle: "Esat abonējis {list}",
      confirmOptedOutNote:
        "Iepriekš apturējāt visus {organization} mārketinga e-pastus. Apstiprināšana atjaunos tikai {list}; pārējie saraksti paliks izslēgti.",
      confirmTitle: "Apstiprināt abonementu sarakstam {list}?",
      unsubscribedBody:
        "{organization} nesūtīs {list} uz {email}. Varat abonēt vēlreiz savās preferencēs.",
      unsubscribedTitle: "Atteicāties no {list}",
    },
    preferences: {
      brokenLinkBody:
        "Iespējams, tā tika aprauta kopēšanas laikā. Atveriet to vēlreiz no e-pasta vai izmantojiet saiti jaunākā tā paša sūtītāja e-pastā.",
      brokenLinkTitle: "Šī preferenču saite nedarbojas",
      intro: "Saraksti, kurus {organization} sūta uz {email}.",
      noListsIntro: "{organization} nesūta nevienu sarakstu uz {email}.",
      noListsOptedOutIntro:
        "{organization} vairs nesūtīs jaunumus vai piedāvājumus uz {email}.",
      noListsTitle: "Neesat nevienā sarakstā",
      noticeStopped: "Esat apturējis visus mārketinga e-pastus.",
      noticeSubscribed: "Esat abonējis {list}.",
      noticeUnsubscribed: "Esat atteicies no {list}.",
      optedOutIntro:
        "{organization} nesūtīs jaunumus vai piedāvājumus uz {email}. Abonējiet sarakstu, lai saņemtu tikai to un neko citu.",
      optedOutTitle: "Esat apturējis visus mārketinga e-pastus",
      rateLimitedBody:
        "Iesniegts pārāk daudz izmaiņu. Uzgaidiet brīdi un mēģiniet vēlreiz.",
      rateLimitedTitle: "Uzgaidiet brīdi",
      statusPending: "Gaida apstiprinājumu",
      statusSubscribed: "Jūs saņemat šos e-pastus",
      statusSubscribedNow: "Tikko abonēts",
      statusUnsubscribed: "Jūs nesaņemat šos e-pastus",
      statusUnsubscribedNow: "Tikko atteikts",
      subscribeAriaLabel: "Abonēt {list}",
      subscribeButton: "Abonēt",
      title: "Izvēlieties, ko vēlaties saņemt",
      unsubscribeAriaLabel: "Atteikties no {list}",
      unsubscribeButton: "Atteikties",
    },
    signup: {
      blockedCatchAllError: "Lūdzu, ievadiet derīgu personīgo e-pasta adresi.",
      blockedDisposableError:
        "Lūdzu, izmantojiet pastāvīgu, nevis vienreizēju e-pasta adresi.",
      blockedInvalidError:
        "Šī e-pasta adrese nešķiet derīga. Pārbaudiet drukas kļūdas un mēģiniet vēlreiz.",
      blockedNoMxError:
        "Šķiet, ka šis domēns nesaņem e-pastus. Pārbaudiet drukas kļūdas un mēģiniet vēlreiz.",
      blockedRoleError:
        "Koplietotas vai komandas adreses (piem., info@ vai support@) netiek pieņemtas. Lūdzu, izmantojiet personīgo e-pasta adresi.",
      blockedUnknownError:
        "Šo e-pasta adresi neizdevās pārbaudīt. Pārbaudiet drukas kļūdas un mēģiniet vēlreiz.",
      captchaFailedError:
        "Neizdevās pārbaudīt jūsu iesniegumu. Lūdzu, mēģiniet vēlreiz.",
      defaultButtonLabel: "Abonēt",
      defaultSuccessDouble:
        "Pārbaudiet savu e-pastu, lai apstiprinātu abonementu.",
      defaultSuccessSingle: "Esat abonējis.",
      emailLabel: "E-pasta adrese",
      emailPlaceholder: "vards@example.com",
      honeypotLabel: "Atstājiet šo lauku tukšu",
      invalidEmailError:
        "Ievadiet e-pasta adresi, piemēram, vards@example.com.",
      notFoundBody: "Šī pierakstīšanās lapa nav pieejama.",
      notFoundTitle: "Pierakstīšanās lapa nav atrasta",
      rateLimitedBody: "Pārāk daudz mēģinājumu. Mēģiniet vēlreiz pēc brīža.",
      rateLimitedTitle: "Nedaudz piebremzējiet",
      spamHint:
        "Neredzat e-pastu? Pārbaudiet mēstuļu mapi. Apstiprinājuma saites beidzas pēc {days} dienām.",
      submittedTabTitle: "Iesniegts —",
      submittedTitleDouble: "Pārbaudiet savu e-pastu",
      submittedTitleSingle: "Esat abonējis",
      typoDidYouMean: "Vai domājāt {email}?",
      typoKeep: "Paturēt",
      typoUpdatedTo: "Atjaunināts uz {email}.",
      typoUseDomain: "Izmantot {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Iespējams, tā tika aprauta kopēšanas laikā. Atveriet to vēlreiz no e-pasta vai izmantojiet atteikšanās saiti jaunākā tā paša sūtītāja e-pastā.",
      brokenLinkTitle: "Šī atteikšanās saite nedarbojas",
      confirmBody: "{organization} pārtrauks sūtīt {lists} uz {email}.",
      confirmOptOutBody:
        "{organization} pārtrauks sūtīt mārketinga e-pastus uz {email}. E-pasti par pasūtījumu vai jūsu kontu joprojām var pienākt.",
      confirmOptOutTitle: "Atteikties no {organization}?",
      confirmTitle: "Atteikties no {lists}?",
      noActiveListsBody:
        "Saraksts, uz kuru šis e-pasts tika nosūtīts, vairs nav aktīvs, tāpēc {organization} no tā vairs nesūtīs e-pastus uz {email}.",
      noActiveListsTitle: "Nav aktīva saraksta, no kura atteikties",
      stoppedAllBody:
        "{organization} vairs nesūtīs jaunumus vai piedāvājumus uz {email}. E-pasti par pasūtījumu vai jūsu kontu joprojām var pienākt.",
      stoppedAllTitle:
        "Jūs vairs nesaņemsiet mārketinga e-pastus no {organization}",
      unsubscribeButton: "Atteikties no abonementa",
      unsubscribedBody: "{organization} vairs nesūtīs {lists} uz {email}.",
      unsubscribedTitle: "Esat atteicies no abonementa",
    },
  },
  nb: {
    common: {
      confirmFailed: "Kunne ikke bekrefte abonnementet ditt",
      listAnd: "{a} og {b}",
      listMore: "{shown} og {count} til",
      managePreferences: "Administrer innstillinger",
      nothingChanged: "Ingenting ble endret. Prøv igjen om et øyeblikk.",
      pageDidntLoad: "Denne siden ble ikke lastet inn",
      stopAllButton: "Stopp all markedsførings-e-post",
      stopAllPrompt:
        "Vil du ikke ha noen markedsførings-e-post fra {organization}?",
      stopMarketingFailed: "Kunne ikke stoppe markedsførings-e-post",
      subscribeFailed: "Kunne ikke abonnere",
      theseEmails: "disse e-postene",
      tryAgain: "Prøv igjen",
      unsubscribeFailed: "Kunne ikke melde av",
    },
    confirm: {
      brokenLinkBody:
        "Bekreftelseslenker utløper etter {days} dager, og denne kan ha utløpt eller blitt kuttet ved kopiering. Meld deg på på nytt eller kontakt avsenderen hvis du fortsatt vil bli med.",
      brokenLinkTitle: "Denne bekreftelseslenken virker ikke",
      confirmBody: "{organization} vil sende {list} til {email}.",
      confirmButton: "Bekreft abonnement",
      confirmedBody: "{organization} vil sende {list} til {email}.",
      confirmedTitle: "Du abonnerer nå på {list}",
      confirmOptedOutNote:
        "Du har tidligere stoppet all markedsførings-e-post fra {organization}. Bekreftelse gjenopptar kun {list}; andre lister forblir avslått.",
      confirmTitle: "Bekreft abonnementet ditt på {list}?",
      unsubscribedBody:
        "{organization} vil ikke sende {list} til {email}. Du kan abonnere igjen i innstillingene dine.",
      unsubscribedTitle: "Du meldte deg av {list}",
    },
    preferences: {
      brokenLinkBody:
        "Den kan ha blitt kuttet ved kopiering. Åpne den på nytt fra e-posten, eller bruk lenken i en nyere e-post fra samme avsender.",
      brokenLinkTitle: "Denne innstillingslenken virker ikke",
      intro: "Listene som {organization} sender til {email}.",
      noListsIntro: "{organization} sender ingen lister til {email}.",
      noListsOptedOutIntro:
        "{organization} vil ikke sende nyhetsbrev eller tilbud til {email} igjen.",
      noListsTitle: "Du står ikke på noen lister",
      noticeStopped: "Du har stoppet all markedsførings-e-post.",
      noticeSubscribed: "Du abonnerer på {list}.",
      noticeUnsubscribed: "Du er meldt av {list}.",
      optedOutIntro:
        "{organization} sender ikke nyhetsbrev eller tilbud til {email}. Abonner på en liste for å få den listen igjen, og ingenting annet.",
      optedOutTitle: "Du har stoppet all markedsførings-e-post",
      rateLimitedBody:
        "For mange endringer ble sendt inn. Vent et øyeblikk og prøv igjen.",
      rateLimitedTitle: "Vent et øyeblikk",
      statusPending: "Venter på bekreftelse",
      statusSubscribed: "Du mottar disse",
      statusSubscribedNow: "Abonnert nå nettopp",
      statusUnsubscribed: "Du mottar ikke disse",
      statusUnsubscribedNow: "Meldt av nå nettopp",
      subscribeAriaLabel: "Abonner på {list}",
      subscribeButton: "Abonner",
      title: "Velg hva du vil motta",
      unsubscribeAriaLabel: "Meld av {list}",
      unsubscribeButton: "Meld av",
    },
    signup: {
      blockedCatchAllError: "Skriv inn en gyldig personlig e-postadresse.",
      blockedDisposableError: "Bruk en e-postadresse som ikke er midlertidig.",
      blockedInvalidError:
        "Den e-postadressen ser ikke ut til å være gyldig. Sjekk for skrivefeil og prøv igjen.",
      blockedNoMxError:
        "Det e-postdomenet ser ikke ut til å motta e-post. Sjekk for skrivefeil og prøv igjen.",
      blockedRoleError:
        "Delte eller team-adresser (som info@ eller support@) godtas ikke. Bruk en personlig e-postadresse.",
      blockedUnknownError:
        "Kunne ikke bekrefte den e-postadressen. Sjekk for skrivefeil og prøv igjen.",
      captchaFailedError:
        "Vi kunne ikke bekrefte innsendingen din. Prøv igjen.",
      defaultButtonLabel: "Abonner",
      defaultSuccessDouble: "Sjekk e-posten din for å bekrefte abonnementet.",
      defaultSuccessSingle: "Du er påmeldt.",
      emailLabel: "E-postadresse",
      emailPlaceholder: "deg@example.com",
      honeypotLabel: "La dette feltet stå tomt",
      invalidEmailError: "Skriv inn en e-postadresse som navn@example.com.",
      notFoundBody: "Denne påmeldingssiden er ikke tilgjengelig.",
      notFoundTitle: "Påmeldingsside ikke funnet",
      rateLimitedBody: "For mange forsøk. Prøv igjen om et øyeblikk.",
      rateLimitedTitle: "Ro ned et øyeblikk",
      spamHint:
        "Ser du ikke e-posten? Sjekk søppelpostmappen. Bekreftelseslenker utløper etter {days} dager.",
      submittedTabTitle: "Sendt —",
      submittedTitleDouble: "Sjekk e-posten din",
      submittedTitleSingle: "Du er påmeldt",
      typoDidYouMean: "Mente du {email}?",
      typoKeep: "Behold",
      typoUpdatedTo: "Oppdatert til {email}.",
      typoUseDomain: "Bruk {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Den kan ha blitt kuttet ved kopiering. Åpne den på nytt fra e-posten, eller bruk avmeldingslenken i en nyere e-post fra samme avsender.",
      brokenLinkTitle: "Denne avmeldingslenken virker ikke",
      confirmBody: "{organization} slutter å sende {lists} til {email}.",
      confirmOptOutBody:
        "{organization} slutter å sende markedsførings-e-post til {email}. E-post om en bestilling eller kontoen din kan fortsatt komme.",
      confirmOptOutTitle: "Melde av fra {organization}?",
      confirmTitle: "Melde av fra {lists}?",
      noActiveListsBody:
        "Listen denne e-posten ble sendt til er ikke lenger aktiv, så {organization} vil ikke sende e-post fra den til {email} igjen.",
      noActiveListsTitle: "Ingen aktiv liste å melde av fra",
      stoppedAllBody:
        "{organization} vil ikke sende nyhetsbrev eller tilbud til {email} igjen. E-post om en bestilling eller kontoen din kan fortsatt komme.",
      stoppedAllTitle:
        "Du vil ikke motta markedsførings-e-post fra {organization}",
      unsubscribeButton: "Meld av",
      unsubscribedBody:
        "{organization} vil ikke sende {lists} til {email} igjen.",
      unsubscribedTitle: "Du er meldt av",
    },
  },
  nl: {
    common: {
      confirmFailed: "Bevestigen van je inschrijving is niet gelukt",
      listAnd: "{a} en {b}",
      listMore: "{shown} en {count} meer",
      managePreferences: "Voorkeuren beheren",
      nothingChanged: "Er is niets gewijzigd. Probeer het zo nog eens.",
      pageDidntLoad: "Deze pagina kon niet worden geladen",
      stopAllButton: "Stop alle marketingmails",
      stopAllPrompt:
        "Wil je helemaal geen marketingmails meer van {organization}?",
      stopMarketingFailed: "Stoppen van marketingmails is niet gelukt",
      subscribeFailed: "Inschrijven is niet gelukt",
      theseEmails: "deze e-mails",
      tryAgain: "Opnieuw proberen",
      unsubscribeFailed: "Uitschrijven is niet gelukt",
    },
    confirm: {
      brokenLinkBody:
        "Bevestigingslinks verlopen na {days} dagen, en deze is mogelijk verlopen of afgebroken bij het kopiëren. Meld je opnieuw aan of neem contact op met de afzender als je nog wilt meedoen.",
      brokenLinkTitle: "Deze bevestigingslink werkt niet",
      confirmBody: "{organization} stuurt {list} naar {email}.",
      confirmButton: "Inschrijving bevestigen",
      confirmedBody: "{organization} stuurt {list} naar {email}.",
      confirmedTitle: "Je bent ingeschreven voor {list}",
      confirmOptedOutNote:
        "Je hebt eerder alle marketingmails van {organization} stopgezet. Bevestigen hervat alleen {list}; andere lijsten blijven uit.",
      confirmTitle: "Je inschrijving voor {list} bevestigen?",
      unsubscribedBody:
        "{organization} stuurt {list} niet naar {email}. Je kunt je opnieuw inschrijven via je voorkeuren.",
      unsubscribedTitle: "Je bent uitgeschreven voor {list}",
    },
    preferences: {
      brokenLinkBody:
        "De link is mogelijk afgebroken bij het kopiëren. Open de link opnieuw vanuit de e-mail of gebruik de link uit een nieuwere e-mail van dezelfde afzender.",
      brokenLinkTitle: "Deze voorkeurenlink werkt niet",
      intro: "De lijsten die {organization} naar {email} stuurt.",
      noListsIntro: "{organization} stuurt geen lijsten naar {email}.",
      noListsOptedOutIntro:
        "{organization} stuurt geen nieuwsbrieven of aanbiedingen meer naar {email}.",
      noListsTitle: "Je staat op geen enkele lijst",
      noticeStopped: "Je hebt alle marketingmails stopgezet.",
      noticeSubscribed: "Je bent ingeschreven voor {list}.",
      noticeUnsubscribed: "Je bent uitgeschreven voor {list}.",
      optedOutIntro:
        "{organization} stuurt geen nieuwsbrieven of aanbiedingen naar {email}. Schrijf je in voor een lijst om alleen die lijst weer te ontvangen.",
      optedOutTitle: "Je hebt alle marketingmails stopgezet",
      rateLimitedBody:
        "Er zijn te veel wijzigingen verstuurd. Wacht even en probeer het opnieuw.",
      rateLimitedTitle: "Wacht even een moment",
      statusPending: "Wacht op bevestiging",
      statusSubscribed: "Je ontvangt deze",
      statusSubscribedNow: "Zojuist ingeschreven",
      statusUnsubscribed: "Je ontvangt deze niet",
      statusUnsubscribedNow: "Zojuist uitgeschreven",
      subscribeAriaLabel: "Inschrijven voor {list}",
      subscribeButton: "Inschrijven",
      title: "Kies wat je wilt ontvangen",
      unsubscribeAriaLabel: "Uitschrijven voor {list}",
      unsubscribeButton: "Uitschrijven",
    },
    signup: {
      blockedCatchAllError: "Vul een geldig persoonlijk e-mailadres in.",
      blockedDisposableError: "Gebruik een e-mailadres dat niet tijdelijk is.",
      blockedInvalidError:
        "Dat e-mailadres lijkt niet geldig te zijn. Controleer op typefouten en probeer opnieuw.",
      blockedNoMxError:
        "Dat e-maildomein lijkt geen e-mail te accepteren. Controleer op typefouten en probeer opnieuw.",
      blockedRoleError:
        "Gedeelde of teamadressen (zoals info@ of support@) worden niet geaccepteerd. Gebruik een persoonlijk e-mailadres.",
      blockedUnknownError:
        "Dat e-mailadres kon niet worden geverifieerd. Controleer op typefouten en probeer opnieuw.",
      captchaFailedError:
        "We konden je inzending niet verifiëren. Probeer het opnieuw.",
      defaultButtonLabel: "Inschrijven",
      defaultSuccessDouble:
        "Controleer je e-mail om je inschrijving te bevestigen.",
      defaultSuccessSingle: "Je bent ingeschreven.",
      emailLabel: "E-mailadres",
      emailPlaceholder: "jij@example.com",
      honeypotLabel: "Laat dit veld leeg",
      invalidEmailError: "Vul een e-mailadres in zoals naam@example.com.",
      notFoundBody: "Deze inschrijfpagina is niet beschikbaar.",
      notFoundTitle: "Inschrijfpagina niet gevonden",
      rateLimitedBody: "Te veel pogingen. Probeer het zo opnieuw.",
      rateLimitedTitle: "Doe het even rustig aan",
      spamHint:
        "Zie je de e-mail niet? Controleer je spam- of ongewenste mailmap. Bevestigingslinks verlopen na {days} dagen.",
      submittedTabTitle: "Verzonden —",
      submittedTitleDouble: "Controleer je e-mail",
      submittedTitleSingle: "Je bent ingeschreven",
      typoDidYouMean: "Bedoelde je {email}?",
      typoKeep: "Behouden",
      typoUpdatedTo: "Bijgewerkt naar {email}.",
      typoUseDomain: "Gebruik {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "De link is mogelijk afgebroken bij het kopiëren. Open hem opnieuw vanuit de e-mail of gebruik de uitschrijflink in een nieuwere e-mail van dezelfde afzender.",
      brokenLinkTitle: "Deze uitschrijflink werkt niet",
      confirmBody:
        "{organization} stopt met het sturen van {lists} naar {email}.",
      confirmOptOutBody:
        "{organization} stopt met het sturen van marketingmails naar {email}. E-mails over een bestelling of je account kunnen nog wel binnenkomen.",
      confirmOptOutTitle: "Uitschrijven bij {organization}?",
      confirmTitle: "Uitschrijven voor {lists}?",
      noActiveListsBody:
        "De lijst waarnaar deze e-mail is verzonden is niet meer actief, dus {organization} stuurt er geen e-mails meer van naar {email}.",
      noActiveListsTitle: "Geen actieve lijst om voor uit te schrijven",
      stoppedAllBody:
        "{organization} stuurt geen nieuwsbrieven of aanbiedingen meer naar {email}. E-mails over een bestelling of je account kunnen nog wel binnenkomen.",
      stoppedAllTitle:
        "Je ontvangt geen marketingmails meer van {organization}",
      unsubscribeButton: "Uitschrijven",
      unsubscribedBody: "{organization} stuurt {lists} niet meer naar {email}.",
      unsubscribedTitle: "Je bent uitgeschreven",
    },
  },
  pl: {
    common: {
      confirmFailed: "Nie udało się potwierdzić subskrypcji",
      listAnd: "{a} i {b}",
      listMore: "{shown} i jeszcze {count}",
      managePreferences: "Zarządzaj preferencjami",
      nothingChanged: "Nic się nie zmieniło. Spróbuj ponownie za chwilę.",
      pageDidntLoad: "Nie udało się załadować tej strony",
      stopAllButton: "Zatrzymaj wszystkie e-maile marketingowe",
      stopAllPrompt:
        "Nie chcesz otrzymywać żadnych e-maili marketingowych od {organization}?",
      stopMarketingFailed: "Nie udało się zatrzymać e-maili marketingowych",
      subscribeFailed: "Subskrypcja nie powiodła się",
      theseEmails: "tych wiadomości",
      tryAgain: "Spróbuj ponownie",
      unsubscribeFailed: "Wypisanie się nie powiodło się",
    },
    confirm: {
      brokenLinkBody:
        "Linki potwierdzające wygasają po {days} dniach — ten mógł wygasnąć lub zostać ucięty podczas kopiowania. Zapisz się ponownie lub skontaktuj się z nadawcą.",
      brokenLinkTitle: "Ten link potwierdzający nie działa",
      confirmBody: "{organization} będzie wysyłać {list} na adres {email}.",
      confirmButton: "Potwierdź subskrypcję",
      confirmedBody: "{organization} będzie wysyłać {list} na adres {email}.",
      confirmedTitle: "Subskrybujesz {list}",
      confirmOptedOutNote:
        "Wcześniej zatrzymano wszystkie e-maile marketingowe od {organization}. Potwierdzenie wznowi tylko {list}; pozostałe listy pozostaną wyłączone.",
      confirmTitle: "Potwierdzić subskrypcję listy {list}?",
      unsubscribedBody:
        "{organization} nie będzie wysyłać {list} na adres {email}. Możesz zapisać się ponownie w preferencjach.",
      unsubscribedTitle: "Wypisano z listy {list}",
    },
    preferences: {
      brokenLinkBody:
        "Mógł zostać ucięty podczas kopiowania. Otwórz go ponownie z wiadomości e-mail lub użyj linku w nowszym e-mailu od tego samego nadawcy.",
      brokenLinkTitle: "Ten link do preferencji nie działa",
      intro: "Listy, które {organization} wysyła na adres {email}.",
      noListsIntro: "{organization} nie wysyła żadnych list na adres {email}.",
      noListsOptedOutIntro:
        "{organization} nie będzie już wysyłać newsletterów ani ofert na adres {email}.",
      noListsTitle: "Nie znajdujesz się na żadnej liście",
      noticeStopped: "Zatrzymano wszystkie e-maile marketingowe.",
      noticeSubscribed: "Zapisano na listę {list}.",
      noticeUnsubscribed: "Wypisano z listy {list}.",
      optedOutIntro:
        "{organization} nie wysyła newsletterów ani ofert na adres {email}. Zapisz się na wybraną listę, aby otrzymywać wyłącznie ją.",
      optedOutTitle: "Zatrzymano wszystkie e-maile marketingowe",
      rateLimitedBody:
        "Wysłano zbyt wiele zmian. Poczekaj chwilę i spróbuj ponownie.",
      rateLimitedTitle: "Poczekaj chwilę",
      statusPending: "Oczekuje na potwierdzenie",
      statusSubscribed: "Otrzymujesz te wiadomości",
      statusSubscribedNow: "Właśnie zapisano",
      statusUnsubscribed: "Nie otrzymujesz tych wiadomości",
      statusUnsubscribedNow: "Właśnie wypisano",
      subscribeAriaLabel: "Zapisz się na {list}",
      subscribeButton: "Zapisz się",
      title: "Wybierz, co chcesz otrzymywać",
      unsubscribeAriaLabel: "Wypisz się z {list}",
      unsubscribeButton: "Wypisz się",
    },
    signup: {
      blockedCatchAllError: "Podaj prawidłowy osobisty adres e-mail.",
      blockedDisposableError: "Użyj stałego, nie tymczasowego adresu e-mail.",
      blockedInvalidError:
        "Ten adres e-mail nie wygląda na prawidłowy. Sprawdź literówki i spróbuj ponownie.",
      blockedNoMxError:
        "Ta domena nie wydaje się odbierać poczty. Sprawdź literówki i spróbuj ponownie.",
      blockedRoleError:
        "Współdzielone lub zespołowe adresy (np. info@ lub support@) nie są akceptowane. Użyj osobistego adresu e-mail.",
      blockedUnknownError:
        "Nie udało się zweryfikować tego adresu e-mail. Sprawdź literówki i spróbuj ponownie.",
      captchaFailedError:
        "Nie udało się zweryfikować zgłoszenia. Spróbuj ponownie.",
      defaultButtonLabel: "Zapisz się",
      defaultSuccessDouble:
        "Sprawdź swoją skrzynkę, aby potwierdzić subskrypcję.",
      defaultSuccessSingle: "Zapisano na listę.",
      emailLabel: "Adres e-mail",
      emailPlaceholder: "ty@example.com",
      honeypotLabel: "Pozostaw to pole puste",
      invalidEmailError: "Wpisz adres e-mail, np. imie@example.com.",
      notFoundBody: "Ta strona zapisu jest niedostępna.",
      notFoundTitle: "Nie znaleziono strony zapisu",
      rateLimitedBody: "Zbyt wiele prób. Spróbuj ponownie za chwilę.",
      rateLimitedTitle: "Zwolnij na chwilę",
      spamHint:
        "Nie widzisz wiadomości? Sprawdź folder spam. Linki potwierdzające wygasają po {days} dniach.",
      submittedTabTitle: "Wysłano —",
      submittedTitleDouble: "Sprawdź swoją skrzynkę",
      submittedTitleSingle: "Zapisano na listę",
      typoDidYouMean: "Czy chodziło o {email}?",
      typoKeep: "Zachowaj",
      typoUpdatedTo: "Zmieniono na {email}.",
      typoUseDomain: "Użyj {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Mógł zostać ucięty podczas kopiowania. Otwórz go ponownie z wiadomości e-mail lub użyj linku wypisania w nowszym e-mailu od tego samego nadawcy.",
      brokenLinkTitle: "Ten link do wypisania się nie działa",
      confirmBody:
        "{organization} przestanie wysyłać {lists} na adres {email}.",
      confirmOptOutBody:
        "{organization} przestanie wysyłać e-maile marketingowe na adres {email}. Wiadomości dotyczące zamówienia lub konta mogą nadal docierać.",
      confirmOptOutTitle: "Wypisać się od {organization}?",
      confirmTitle: "Wypisać się z {lists}?",
      noActiveListsBody:
        "Lista, na którą wysłano tę wiadomość, nie jest już aktywna, więc {organization} nie będzie już wysyłać z niej wiadomości na adres {email}.",
      noActiveListsTitle: "Brak aktywnej listy do wypisania się",
      stoppedAllBody:
        "{organization} nie będzie już wysyłać newsletterów ani ofert na adres {email}. Wiadomości dotyczące zamówienia lub konta mogą nadal docierać.",
      stoppedAllTitle:
        "Nie będziesz otrzymywać e-maili marketingowych od {organization}",
      unsubscribeButton: "Wypisz się",
      unsubscribedBody:
        "{organization} nie będzie już wysyłać {lists} na adres {email}.",
      unsubscribedTitle: "Wypisano z listy",
    },
  },
  pt: {
    common: {
      confirmFailed: "Não foi possível confirmar a sua subscrição",
      listAnd: "{a} e {b}",
      listMore: "{shown} e mais {count}",
      managePreferences: "Gerir preferências",
      nothingChanged: "Nada foi alterado. Tente novamente dentro de momentos.",
      pageDidntLoad: "Não foi possível carregar esta página",
      stopAllButton: "Parar todos os e-mails de marketing",
      stopAllPrompt:
        "Não pretende receber quaisquer e-mails de marketing de {organization}?",
      stopMarketingFailed: "Não foi possível parar os e-mails de marketing",
      subscribeFailed: "A subscrição falhou",
      theseEmails: "estes e-mails",
      tryAgain: "Tentar novamente",
      unsubscribeFailed: "O cancelamento da subscrição falhou",
    },
    confirm: {
      brokenLinkBody:
        "As ligações de confirmação expiram após {days} dias, e esta pode ter expirado ou sido cortada ao copiar. Subscreva novamente ou contacte o remetente se ainda quiser aderir.",
      brokenLinkTitle: "Esta ligação de confirmação não funciona",
      confirmBody: "{organization} enviará {list} para {email}.",
      confirmButton: "Confirmar subscrição",
      confirmedBody: "{organization} enviará {list} para {email}.",
      confirmedTitle: "Subscreveu {list}",
      confirmOptedOutNote:
        "Anteriormente parou todos os e-mails de marketing de {organization}. Confirmar retoma apenas {list}; as outras listas continuam desativadas.",
      confirmTitle: "Confirmar a sua subscrição de {list}?",
      unsubscribedBody:
        "{organization} não enviará {list} para {email}. Pode subscrever novamente nas suas preferências.",
      unsubscribedTitle: "Cancelou a subscrição de {list}",
    },
    preferences: {
      brokenLinkBody:
        "Pode ter sido cortada ao copiar. Abra-a novamente a partir do e-mail ou utilize a ligação num e-mail mais recente do mesmo remetente.",
      brokenLinkTitle: "Esta ligação de preferências não funciona",
      intro: "As listas que {organization} envia para {email}.",
      noListsIntro: "{organization} não envia nenhuma lista para {email}.",
      noListsOptedOutIntro:
        "{organization} não voltará a enviar newsletters ou ofertas para {email}.",
      noListsTitle: "Não está em nenhuma lista",
      noticeStopped: "Parou todos os e-mails de marketing.",
      noticeSubscribed: "Subscreveu {list}.",
      noticeUnsubscribed: "Cancelou a subscrição de {list}.",
      optedOutIntro:
        "{organization} não enviará newsletters nem ofertas para {email}. Subscreva uma lista para voltar a receber apenas essa lista.",
      optedOutTitle: "Parou todos os e-mails de marketing",
      rateLimitedBody:
        "Foram submetidas demasiadas alterações. Aguarde um momento e tente novamente.",
      rateLimitedTitle: "Aguarde um momento",
      statusPending: "A aguardar confirmação",
      statusSubscribed: "Recebe estes e-mails",
      statusSubscribedNow: "Subscrito agora mesmo",
      statusUnsubscribed: "Não recebe estes e-mails",
      statusUnsubscribedNow: "Cancelado agora mesmo",
      subscribeAriaLabel: "Subscrever {list}",
      subscribeButton: "Subscrever",
      title: "Escolha o que pretende receber",
      unsubscribeAriaLabel: "Cancelar subscrição de {list}",
      unsubscribeButton: "Cancelar",
    },
    signup: {
      blockedCatchAllError: "Introduza um endereço de e-mail pessoal válido.",
      blockedDisposableError: "Utilize um endereço de e-mail não temporário.",
      blockedInvalidError:
        "Esse endereço de e-mail não parece válido. Verifique se há gralhas e tente novamente.",
      blockedNoMxError:
        "Esse domínio de e-mail não parece aceitar mensagens. Verifique se há gralhas e tente novamente.",
      blockedRoleError:
        "Endereços partilhados ou de equipa (como info@ ou support@) não são aceites. Utilize um endereço pessoal.",
      blockedUnknownError:
        "Não foi possível verificar esse endereço de e-mail. Verifique se há gralhas e tente novamente.",
      captchaFailedError:
        "Não foi possível verificar a sua submissão. Tente novamente.",
      defaultButtonLabel: "Subscrever",
      defaultSuccessDouble:
        "Verifique o seu e-mail para confirmar a subscrição.",
      defaultSuccessSingle: "A sua subscrição foi efetuada.",
      emailLabel: "Endereço de e-mail",
      emailPlaceholder: "nome@example.com",
      honeypotLabel: "Deixe este campo vazio",
      invalidEmailError:
        "Introduza um endereço de e-mail como nome@example.com.",
      notFoundBody: "Esta página de subscrição não está disponível.",
      notFoundTitle: "Página de subscrição não encontrada",
      rateLimitedBody:
        "Demasiadas tentativas. Tente novamente dentro de momentos.",
      rateLimitedTitle: "Aguarde um pouco",
      spamHint:
        "Não encontra o e-mail? Verifique a pasta de spam ou lixo eletrónico. As ligações de confirmação expiram após {days} dias.",
      submittedTabTitle: "Submetido —",
      submittedTitleDouble: "Verifique o seu e-mail",
      submittedTitleSingle: "Subscrição efetuada",
      typoDidYouMean: "Queria dizer {email}?",
      typoKeep: "Manter",
      typoUpdatedTo: "Atualizado para {email}.",
      typoUseDomain: "Usar {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Pode ter sido cortada ao copiar. Abra-a novamente a partir do e-mail ou utilize a ligação de cancelamento num e-mail mais recente do mesmo remetente.",
      brokenLinkTitle: "Esta ligação de cancelamento não funciona",
      confirmBody: "{organization} deixará de enviar {lists} para {email}.",
      confirmOptOutBody:
        "{organization} deixará de enviar e-mails de marketing para {email}. Poderá continuar a receber e-mails sobre encomendas ou sobre a sua conta.",
      confirmOptOutTitle: "Cancelar subscrição de {organization}?",
      confirmTitle: "Cancelar subscrição de {lists}?",
      noActiveListsBody:
        "A lista para a qual este e-mail foi enviado já não está ativa, pelo que {organization} não voltará a enviar e-mails dessa lista para {email}.",
      noActiveListsTitle: "Nenhuma lista ativa para cancelar",
      stoppedAllBody:
        "{organization} não voltará a enviar newsletters ou ofertas para {email}. Poderá continuar a receber e-mails sobre encomendas ou sobre a sua conta.",
      stoppedAllTitle: "Não receberá e-mails de marketing de {organization}",
      unsubscribeButton: "Cancelar subscrição",
      unsubscribedBody:
        "{organization} não voltará a enviar {lists} para {email}.",
      unsubscribedTitle: "Subscrição cancelada",
    },
  },
  "pt-BR": {
    common: {
      confirmFailed: "Não foi possível confirmar sua inscrição",
      listAnd: "{a} e {b}",
      listMore: "{shown} e mais {count}",
      managePreferences: "Gerenciar preferências",
      nothingChanged: "Nada foi alterado. Tente novamente em instantes.",
      pageDidntLoad: "Esta página não carregou",
      stopAllButton: "Parar todos os e-mails de marketing",
      stopAllPrompt:
        "Não quer receber nenhum e-mail de marketing de {organization}?",
      stopMarketingFailed: "Não foi possível parar os e-mails de marketing",
      subscribeFailed: "Não foi possível fazer a inscrição",
      theseEmails: "esses e-mails",
      tryAgain: "Tentar novamente",
      unsubscribeFailed: "Não foi possível cancelar a inscrição",
    },
    confirm: {
      brokenLinkBody:
        "Links de confirmação expiram após {days} dias, e este pode ter expirado ou sido cortado ao copiar. Inscreva-se novamente ou fale com o remetente se ainda quiser entrar.",
      brokenLinkTitle: "Este link de confirmação não funciona",
      confirmBody: "{organization} enviará {list} para {email}.",
      confirmButton: "Confirmar inscrição",
      confirmedBody: "{organization} enviará {list} para {email}.",
      confirmedTitle: "Você está inscrito em {list}",
      confirmOptedOutNote:
        "Você parou anteriormente todos os e-mails de marketing de {organization}. Confirmar reativa apenas {list}; as outras listas continuam desativadas.",
      confirmTitle: "Confirmar sua inscrição em {list}?",
      unsubscribedBody:
        "{organization} não enviará {list} para {email}. Você pode se inscrever novamente nas suas preferências.",
      unsubscribedTitle: "Você cancelou a inscrição de {list}",
    },
    preferences: {
      brokenLinkBody:
        "Ele pode ter sido cortado ao copiar. Abra-o novamente pelo e-mail ou use o link em um e-mail mais recente do mesmo remetente.",
      brokenLinkTitle: "Este link de preferências não funciona",
      intro: "As listas que {organization} envia para {email}.",
      noListsIntro: "{organization} não envia nenhuma lista para {email}.",
      noListsOptedOutIntro:
        "{organization} não enviará mais newsletters ou ofertas para {email}.",
      noListsTitle: "Você não está em nenhuma lista",
      noticeStopped: "Você parou todos os e-mails de marketing.",
      noticeSubscribed: "Você se inscreveu em {list}.",
      noticeUnsubscribed: "Você cancelou a inscrição de {list}.",
      optedOutIntro:
        "{organization} não enviará newsletters ou ofertas para {email}. Inscreva-se em uma lista para voltar a receber somente ela.",
      optedOutTitle: "Você parou todos os e-mails de marketing",
      rateLimitedBody:
        "Muitas alterações foram enviadas. Aguarde um instante e tente novamente.",
      rateLimitedTitle: "Aguarde um instante",
      statusPending: "Aguardando confirmação",
      statusSubscribed: "Você recebe estes e-mails",
      statusSubscribedNow: "Inscrito agora",
      statusUnsubscribed: "Você não recebe estes e-mails",
      statusUnsubscribedNow: "Cancelado agora",
      subscribeAriaLabel: "Inscrever-se em {list}",
      subscribeButton: "Inscrever-se",
      title: "Escolha o que você recebe",
      unsubscribeAriaLabel: "Cancelar inscrição de {list}",
      unsubscribeButton: "Cancelar",
    },
    signup: {
      blockedCatchAllError: "Digite um endereço de e-mail pessoal válido.",
      blockedDisposableError:
        "Use um endereço de e-mail que não seja temporário.",
      blockedInvalidError:
        "Esse endereço de e-mail não parece válido. Verifique erros de digitação e tente novamente.",
      blockedNoMxError:
        "Esse domínio de e-mail não parece aceitar mensagens. Verifique erros de digitação e tente novamente.",
      blockedRoleError:
        "Endereços compartilhados ou de equipe (como info@ ou support@) não são aceitos. Use um e-mail pessoal.",
      blockedUnknownError:
        "Não foi possível verificar esse endereço de e-mail. Verifique erros de digitação e tente novamente.",
      captchaFailedError:
        "Não conseguimos verificar seu envio. Tente novamente.",
      defaultButtonLabel: "Inscrever-se",
      defaultSuccessDouble: "Confira seu e-mail para confirmar sua inscrição.",
      defaultSuccessSingle: "Você está inscrito.",
      emailLabel: "Endereço de e-mail",
      emailPlaceholder: "voce@example.com",
      honeypotLabel: "Deixe este campo em branco",
      invalidEmailError: "Digite um e-mail como nome@example.com.",
      notFoundBody: "Esta página de inscrição não está disponível.",
      notFoundTitle: "Página de inscrição não encontrada",
      rateLimitedBody: "Muitas tentativas. Tente novamente em instantes.",
      rateLimitedTitle: "Vá com calma",
      spamHint:
        "Não encontrou o e-mail? Confira sua pasta de spam ou lixo eletrônico. Links de confirmação expiram em {days} dias.",
      submittedTabTitle: "Enviado —",
      submittedTitleDouble: "Confira seu e-mail",
      submittedTitleSingle: "Você está inscrito",
      typoDidYouMean: "Você quis dizer {email}?",
      typoKeep: "Manter",
      typoUpdatedTo: "Atualizado para {email}.",
      typoUseDomain: "Usar {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Ele pode ter sido cortado ao copiar. Abra-o novamente pelo e-mail ou use o link de cancelamento em um e-mail mais recente do mesmo remetente.",
      brokenLinkTitle: "Este link de cancelamento não funciona",
      confirmBody: "{organization} deixará de enviar {lists} para {email}.",
      confirmOptOutBody:
        "{organization} deixará de enviar e-mails de marketing para {email}. E-mails sobre um pedido ou sua conta ainda podem chegar.",
      confirmOptOutTitle: "Cancelar inscrição de {organization}?",
      confirmTitle: "Cancelar inscrição de {lists}?",
      noActiveListsBody:
        "A lista para a qual este e-mail foi enviado não está mais ativa, então {organization} não enviará mais e-mails dela para {email}.",
      noActiveListsTitle: "Nenhuma lista ativa para cancelar",
      stoppedAllBody:
        "{organization} não enviará mais newsletters ou ofertas para {email}. E-mails sobre um pedido ou sua conta ainda podem chegar.",
      stoppedAllTitle:
        "Você não receberá mais e-mails de marketing de {organization}",
      unsubscribeButton: "Cancelar inscrição",
      unsubscribedBody: "{organization} não enviará mais {lists} para {email}.",
      unsubscribedTitle: "Inscrição cancelada",
    },
  },
  ro: {
    common: {
      confirmFailed: "Confirmarea abonării nu a reușit",
      listAnd: "{a} și {b}",
      listMore: "{shown} și încă {count}",
      managePreferences: "Gestionați preferințele",
      nothingChanged:
        "Nimic nu s-a schimbat. Încercați din nou peste un moment.",
      pageDidntLoad: "Această pagină nu s-a putut încărca",
      stopAllButton: "Opriți toate e-mailurile de marketing",
      stopAllPrompt:
        "Nu doriți să mai primiți niciun e-mail de marketing de la {organization}?",
      stopMarketingFailed: "Oprirea e-mailurilor de marketing nu a reușit",
      subscribeFailed: "Abonarea nu a reușit",
      theseEmails: "aceste e-mailuri",
      tryAgain: "Încercați din nou",
      unsubscribeFailed: "Dezabonarea nu a reușit",
    },
    confirm: {
      brokenLinkBody:
        "Linkurile de confirmare expiră după {days} zile, iar acesta este posibil să fi expirat sau să fi fost trunchiat la copiere. Abonați-vă din nou sau contactați expeditorul.",
      brokenLinkTitle: "Acest link de confirmare nu funcționează",
      confirmBody: "{organization} va trimite {list} la adresa {email}.",
      confirmButton: "Confirmă abonarea",
      confirmedBody: "{organization} va trimite {list} la adresa {email}.",
      confirmedTitle: "Sunteți abonat la {list}",
      confirmOptedOutNote:
        "Ați oprit anterior toate e-mailurile de marketing de la {organization}. Confirmarea reia doar {list}; celelalte liste rămân dezactivate.",
      confirmTitle: "Confirmați abonarea la {list}?",
      unsubscribedBody:
        "{organization} nu va trimite {list} la {email}. Vă puteți abona din nou în preferințe.",
      unsubscribedTitle: "V-ați dezabonat de la {list}",
    },
    preferences: {
      brokenLinkBody:
        "Este posibil să fi fost trunchiat la copiere. Deschideți-l din nou din e-mail sau folosiți linkul dintr-un e-mail mai recent de la același expeditor.",
      brokenLinkTitle: "Acest link de preferințe nu funcționează",
      intro: "Listele pe care {organization} le trimite la {email}.",
      noListsIntro: "{organization} nu trimite nicio listă la {email}.",
      noListsOptedOutIntro:
        "{organization} nu va mai trimite newslettere sau oferte la {email}.",
      noListsTitle: "Nu sunteți înscris în nicio listă",
      noticeStopped: "Ați oprit toate e-mailurile de marketing.",
      noticeSubscribed: "V-ați abonat la {list}.",
      noticeUnsubscribed: "V-ați dezabonat de la {list}.",
      optedOutIntro:
        "{organization} nu va trimite newslettere sau oferte la {email}. Abonați-vă la o listă pentru a primi doar acea listă și nimic altceva.",
      optedOutTitle: "Ați oprit toate e-mailurile de marketing",
      rateLimitedBody:
        "Au fost trimise prea multe modificări. Așteptați un moment, apoi încercați din nou.",
      rateLimitedTitle: "Așteptați un moment",
      statusPending: "În așteptarea confirmării",
      statusSubscribed: "Primiți aceste e-mailuri",
      statusSubscribedNow: "Abonat chiar acum",
      statusUnsubscribed: "Nu primiți aceste e-mailuri",
      statusUnsubscribedNow: "Dezabonat chiar acum",
      subscribeAriaLabel: "Abonare la {list}",
      subscribeButton: "Abonare",
      title: "Alegeți ce doriți să primiți",
      unsubscribeAriaLabel: "Dezabonare de la {list}",
      unsubscribeButton: "Dezabonare",
    },
    signup: {
      blockedCatchAllError: "Introduceți o adresă de e-mail personală validă.",
      blockedDisposableError:
        "Folosiți o adresă de e-mail permanentă, nu una temporară.",
      blockedInvalidError:
        "Această adresă de e-mail nu pare validă. Verificați greșelile de scriere și încercați din nou.",
      blockedNoMxError:
        "Acest domeniu nu pare să accepte e-mailuri. Verificați greșelile de scriere și încercați din nou.",
      blockedRoleError:
        "Adresele comune sau de echipă (precum info@ sau support@) nu sunt acceptate. Folosiți o adresă personală.",
      blockedUnknownError:
        "Această adresă de e-mail nu a putut fi verificată. Verificați greșelile de scriere și încercați din nou.",
      captchaFailedError:
        "Nu am putut verifica trimiterea. Vă rugăm să încercați din nou.",
      defaultButtonLabel: "Abonare",
      defaultSuccessDouble:
        "Verificați-vă e-mailul pentru a confirma abonarea.",
      defaultSuccessSingle: "Sunteți abonat.",
      emailLabel: "Adresă de e-mail",
      emailPlaceholder: "nume@example.com",
      honeypotLabel: "Lăsați acest câmp gol",
      invalidEmailError: "Introduceți o adresă precum nume@example.com.",
      notFoundBody: "Această pagină de abonare nu este disponibilă.",
      notFoundTitle: "Pagina de abonare nu a fost găsită",
      rateLimitedBody:
        "Prea multe încercări. Încercați din nou peste un moment.",
      rateLimitedTitle: "Încetiniți puțin",
      spamHint:
        "Nu vedeți e-mailul? Verificați folderul Spam. Linkurile de confirmare expiră după {days} zile.",
      submittedTabTitle: "Trimis —",
      submittedTitleDouble: "Verificați-vă e-mailul",
      submittedTitleSingle: "Sunteți abonat",
      typoDidYouMean: "Ați vrut să scrieți {email}?",
      typoKeep: "Păstrați",
      typoUpdatedTo: "Actualizat la {email}.",
      typoUseDomain: "Folosiți {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Este posibil să fi fost trunchiat la copiere. Deschideți-l din nou din e-mail sau folosiți linkul de dezabonare dintr-un e-mail mai recent de la același expeditor.",
      brokenLinkTitle: "Acest link de dezabonare nu funcționează",
      confirmBody: "{organization} va înceta să trimită {lists} la {email}.",
      confirmOptOutBody:
        "{organization} va înceta să trimită e-mailuri de marketing la {email}. E-mailurile despre o comandă sau despre contul dvs. pot sosi în continuare.",
      confirmOptOutTitle: "Vă dezabonați de la {organization}?",
      confirmTitle: "Vă dezabonați de la {lists}?",
      noActiveListsBody:
        "Lista către care a fost trimis acest e-mail nu mai este activă, astfel încât {organization} nu va mai trimite e-mailuri din ea la {email}.",
      noActiveListsTitle: "Nicio listă activă de la care să vă dezabonați",
      stoppedAllBody:
        "{organization} nu va mai trimite newslettere sau oferte la {email}. E-mailurile despre o comandă sau despre contul dvs. pot sosi în continuare.",
      stoppedAllTitle:
        "Nu veți mai primi e-mailuri de marketing de la {organization}",
      unsubscribeButton: "Dezabonare",
      unsubscribedBody: "{organization} nu va mai trimite {lists} la {email}.",
      unsubscribedTitle: "V-ați dezabonat",
    },
  },
  sk: {
    common: {
      confirmFailed: "Potvrdenie odberu zlyhalo",
      listAnd: "{a} a {b}",
      listMore: "{shown} a {count} ďalšie",
      managePreferences: "Upraviť predvoľby",
      nothingChanged: "Nič sa nezmenilo. Skúste to o chvíľu znova.",
      pageDidntLoad: "Stránku sa nepodarilo načítať",
      stopAllButton: "Zastaviť všetky marketingové e-maily",
      stopAllPrompt:
        "Nechcete dostávať žiadne marketingové e-maily od {organization}?",
      stopMarketingFailed: "Zastavenie marketingových e-mailov zlyhalo",
      subscribeFailed: "Prihlásenie na odber zlyhalo",
      theseEmails: "tieto e-maily",
      tryAgain: "Skúsiť znova",
      unsubscribeFailed: "Odhlásenie zlyhalo",
    },
    confirm: {
      brokenLinkBody:
        "Platnosť potvrdzovacích odkazov je {days} dní a tento mohol vypršať alebo sa pri kopírovaní skrátiť. Prihláste sa znova alebo kontaktujte odosielateľa.",
      brokenLinkTitle: "Tento potvrdzovací odkaz nefunguje",
      confirmBody: "{organization} bude posielať {list} na adresu {email}.",
      confirmButton: "Potvrdiť odber",
      confirmedBody: "{organization} bude posielať {list} na adresu {email}.",
      confirmedTitle: "Ste prihlásení na odber {list}",
      confirmOptedOutNote:
        "Predtým ste zastavili všetky marketingové e-maily od {organization}. Potvrdením obnovíte iba {list}; ostatné zoznamy zostanú vypnuté.",
      confirmTitle: "Potvrdiť odber {list}?",
      unsubscribedBody:
        "{organization} nebude posielať {list} na adresu {email}. Na odber sa môžete znova prihlásiť vo svojich predvoľbách.",
      unsubscribedTitle: "Odhlásili ste sa z odberu {list}",
    },
    preferences: {
      brokenLinkBody:
        "Možno sa pri kopírovaní skrátil. Otvorte ho znova z e-mailu alebo použite odkaz v novšej správe od toho istého odosielateľa.",
      brokenLinkTitle: "Tento odkaz na predvoľby nefunguje",
      intro: "Zoznamy, ktoré {organization} posiela na adresu {email}.",
      noListsIntro:
        "{organization} neposiela na adresu {email} žiadne zoznamy.",
      noListsOptedOutIntro:
        "{organization} už nebude posielať newslettery ani ponuky na adresu {email}.",
      noListsTitle: "Nie ste v žiadnom zozname",
      noticeStopped: "Zastavili ste všetky marketingové e-maily.",
      noticeSubscribed: "Prihlásili ste sa na odber {list}.",
      noticeUnsubscribed: "Odhlásili ste sa z odberu {list}.",
      optedOutIntro:
        "{organization} nebude posielať newslettery ani ponuky na adresu {email}. Prihláste sa na odber zoznamu, ak chcete dostávať len ten a nič iné.",
      optedOutTitle: "Zastavili ste všetky marketingové e-maily",
      rateLimitedBody:
        "Bolo odoslaných príliš veľa zmien. Chvíľu počkajte a skúste to znova.",
      rateLimitedTitle: "Chvíľu počkajte",
      statusPending: "Čaká na potvrdenie",
      statusSubscribed: "Dostávate tieto správy",
      statusSubscribedNow: "Práve prihlásené",
      statusUnsubscribed: "Tieto správy nedostávate",
      statusUnsubscribedNow: "Práve odhlásené",
      subscribeAriaLabel: "Prihlásiť sa na {list}",
      subscribeButton: "Prihlásiť sa",
      title: "Vyberte si, čo chcete dostávať",
      unsubscribeAriaLabel: "Odhlásiť sa z {list}",
      unsubscribeButton: "Odhlásiť sa",
    },
    signup: {
      blockedCatchAllError: "Zadajte prosím platnú osobnú e-mailovú adresu.",
      blockedDisposableError:
        "Použite prosím e-mailovú adresu, ktorá nie je jednorazová.",
      blockedInvalidError:
        "Táto e-mailová adresa nevyzerá ako platná. Skontrolujte preklepy a skúste to znova.",
      blockedNoMxError:
        "Zdá sa, že táto doména neprijíma poštu. Skontrolujte preklepy a skúste to znova.",
      blockedRoleError:
        "Zdieľané alebo tímové adresy (napr. info@ alebo support@) nie sú povolené. Použite osobnú e-mailovú adresu.",
      blockedUnknownError:
        "Túto e-mailovú adresu sa nepodarilo overiť. Skontrolujte preklepy a skúste to znova.",
      captchaFailedError:
        "Nepodarilo sa overiť vaše odoslanie. Skúste to prosím znova.",
      defaultButtonLabel: "Prihlásiť sa",
      defaultSuccessDouble: "Skontrolujte e-mail a potvrďte svoj odber.",
      defaultSuccessSingle: "Ste prihlásení na odber.",
      emailLabel: "E-mailová adresa",
      emailPlaceholder: "meno@example.com",
      honeypotLabel: "Toto pole nechajte prázdne",
      invalidEmailError: "Zadajte e-mailovú adresu v tvare meno@example.com.",
      notFoundBody: "Táto prihlasovacia stránka nie je dostupná.",
      notFoundTitle: "Prihlasovacia stránka sa nenašla",
      rateLimitedBody: "Príliš veľa pokusov. Skúste to o chvíľu znova.",
      rateLimitedTitle: "Na chvíľu spomaľte",
      spamHint:
        "Nevidíte e-mail? Skontrolujte priečinok so spamom. Platnosť potvrdzovacích odkazov vyprší po {days} dňoch.",
      submittedTabTitle: "Odoslané —",
      submittedTitleDouble: "Skontrolujte svoj e-mail",
      submittedTitleSingle: "Ste prihlásení na odber",
      typoDidYouMean: "Mysleli ste {email}?",
      typoKeep: "Ponechať",
      typoUpdatedTo: "Zmenené na {email}.",
      typoUseDomain: "Použiť {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Možno sa pri kopírovaní skrátil. Otvorte ho znova z e-mailu alebo použite odkaz na odhlásenie v novšom e-mailu od toho istého odosielateľa.",
      brokenLinkTitle: "Tento odkaz na odhlásenie nefunguje",
      confirmBody:
        "{organization} prestane posielať {lists} na adresu {email}.",
      confirmOptOutBody:
        "{organization} prestane posielať marketingové e-maily na adresu {email}. E-maily týkajúce sa objednávky alebo vášho účtu môžu naďalej prichádzať.",
      confirmOptOutTitle: "Odhlásiť sa od {organization}?",
      confirmTitle: "Odhlásiť sa z {lists}?",
      noActiveListsBody:
        "Zoznam, na ktorý bol tento e-mail odoslaný, už nie je aktívny, takže {organization} z neho už nebude posielať správy na adresu {email}.",
      noActiveListsTitle: "Žiadny aktívny zoznam na odhlásenie",
      stoppedAllBody:
        "{organization} už nebude posielať newslettery ani ponuky na adresu {email}. E-maily týkajúce sa objednávky alebo vášho účtu môžu naďalej prichádzať.",
      stoppedAllTitle:
        "Nebudete dostávať marketingové e-maily od {organization}",
      unsubscribeButton: "Odhlásiť sa",
      unsubscribedBody:
        "{organization} už nebude posielať {lists} na adresu {email}.",
      unsubscribedTitle: "Ste odhlásení",
    },
  },
  sv: {
    common: {
      confirmFailed: "Det gick inte att bekräfta din prenumeration",
      listAnd: "{a} och {b}",
      listMore: "{shown} och {count} till",
      managePreferences: "Hantera inställningar",
      nothingChanged: "Inget ändrades. Försök igen om en stund.",
      pageDidntLoad: "Den här sidan kunde inte laddas",
      stopAllButton: "Stoppa all marknadsföringsmejl",
      stopAllPrompt:
        "Vill du inte ha någon marknadsföringsmejl från {organization}?",
      stopMarketingFailed: "Det gick inte att stoppa marknadsföringsmejl",
      subscribeFailed: "Det gick inte att prenumerera",
      theseEmails: "de här mejlen",
      tryAgain: "Försök igen",
      unsubscribeFailed: "Det gick inte att avprenumerera",
    },
    confirm: {
      brokenLinkBody:
        "Bekräftelselänkar upphör att gälla efter {days} dagar och den här kan ha gått ut eller kapats vid kopiering. Anmäl dig igen eller kontakta avsändaren om du fortfarande vill gå med.",
      brokenLinkTitle: "Den här bekräftelselänken fungerar inte",
      confirmBody: "{organization} kommer att skicka {list} till {email}.",
      confirmButton: "Bekräfta prenumeration",
      confirmedBody: "{organization} kommer att skicka {list} till {email}.",
      confirmedTitle: "Du prenumererar på {list}",
      confirmOptedOutNote:
        "Du har tidigare stoppat all marknadsföringsmejl från {organization}. Bekräftelse återupptar endast {list}; övriga listor förblir avstängda.",
      confirmTitle: "Bekräfta din prenumeration på {list}?",
      unsubscribedBody:
        "{organization} skickar inte {list} till {email}. Du kan börja prenumerera igen i dina inställningar.",
      unsubscribedTitle: "Du avprenumererade från {list}",
    },
    preferences: {
      brokenLinkBody:
        "Den kan ha kapats vid kopiering. Öppna den igen från mejlet eller använd länken i ett nyare mejl från samma avsändare.",
      brokenLinkTitle: "Den här inställningslänken fungerar inte",
      intro: "Listorna som {organization} skickar till {email}.",
      noListsIntro: "{organization} skickar inga listor till {email}.",
      noListsOptedOutIntro:
        "{organization} skickar inte nyhetsbrev eller erbjudanden till {email} igen.",
      noListsTitle: "Du står inte på några listor",
      noticeStopped: "Du har stoppat all marknadsföringsmejl.",
      noticeSubscribed: "Du prenumererar nu på {list}.",
      noticeUnsubscribed: "Du har avprenumererat från {list}.",
      optedOutIntro:
        "{organization} skickar inte nyhetsbrev eller erbjudanden till {email}. Prenumerera på en lista för att få bara den listan igen.",
      optedOutTitle: "Du har stoppat all marknadsföringsmejl",
      rateLimitedBody:
        "För många ändringar skickades in. Vänta en stund och försök igen.",
      rateLimitedTitle: "Vänta ett ögonblick",
      statusPending: "Väntar på bekräftelse",
      statusSubscribed: "Du får dessa",
      statusSubscribedNow: "Prenumererade nyss",
      statusUnsubscribed: "Du får inte dessa",
      statusUnsubscribedNow: "Avprenumererade nyss",
      subscribeAriaLabel: "Prenumerera på {list}",
      subscribeButton: "Prenumerera",
      title: "Välj vad du vill få",
      unsubscribeAriaLabel: "Avprenumerera från {list}",
      unsubscribeButton: "Avprenumerera",
    },
    signup: {
      blockedCatchAllError: "Ange en giltig personlig e-postadress.",
      blockedDisposableError: "Använd en e-postadress som inte är tillfällig.",
      blockedInvalidError:
        "Den e-postadressen verkar inte vara giltig. Kontrollera stavfel och försök igen.",
      blockedNoMxError:
        "Den e-postdomänen verkar inte ta emot mejl. Kontrollera stavfel och försök igen.",
      blockedRoleError:
        "Delade eller teamadresser (som info@ eller support@) accepteras inte. Använd en personlig e-postadress.",
      blockedUnknownError:
        "Det gick inte att verifiera den e-postadressen. Kontrollera stavfel och försök igen.",
      captchaFailedError: "Vi kunde inte verifiera din anmälan. Försök igen.",
      defaultButtonLabel: "Prenumerera",
      defaultSuccessDouble:
        "Kontrollera din e-post för att bekräfta din prenumeration.",
      defaultSuccessSingle: "Du prenumererar nu.",
      emailLabel: "E-postadress",
      emailPlaceholder: "du@example.com",
      honeypotLabel: "Lämna detta fält tomt",
      invalidEmailError: "Ange en e-postadress som namn@example.com.",
      notFoundBody: "Den här anmälningssidan är inte tillgänglig.",
      notFoundTitle: "Anmälningssidan hittades inte",
      rateLimitedBody: "För många försök. Försök igen om en stund.",
      rateLimitedTitle: "Sakta ner lite",
      spamHint:
        "Ser du inte mejlet? Kontrollera skräppostmappen. Bekräftelselänkar gäller i {days} dagar.",
      submittedTabTitle: "Skickat —",
      submittedTitleDouble: "Kontrollera din e-post",
      submittedTitleSingle: "Du prenumererar nu",
      typoDidYouMean: "Menade du {email}?",
      typoKeep: "Behåll",
      typoUpdatedTo: "Uppdaterat till {email}.",
      typoUseDomain: "Använd {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Den kan ha kapats vid kopiering. Öppna den igen från mejlet eller använd avprenumerationslänken i ett nyare mejl från samma avsändare.",
      brokenLinkTitle: "Den här avprenumerationslänken fungerar inte",
      confirmBody: "{organization} slutar skicka {lists} till {email}.",
      confirmOptOutBody:
        "{organization} slutar skicka marknadsföringsmejl till {email}. Mejl om en beställning eller ditt konto kan fortfarande komma.",
      confirmOptOutTitle: "Avprenumerera från {organization}?",
      confirmTitle: "Avprenumerera från {lists}?",
      noActiveListsBody:
        "Listan som det här mejlet skickades till är inte längre aktiv, så {organization} kommer inte att skicka mejl från den till {email} igen.",
      noActiveListsTitle: "Ingen aktiv lista att avprenumerera från",
      stoppedAllBody:
        "{organization} skickar inte nyhetsbrev eller erbjudanden till {email} igen. Mejl om en beställning eller ditt konto kan fortfarande komma.",
      stoppedAllTitle:
        "Du får inte längre marknadsföringsmejl från {organization}",
      unsubscribeButton: "Avprenumerera",
      unsubscribedBody:
        "{organization} skickar inte {lists} till {email} igen.",
      unsubscribedTitle: "Du är avprenumererad",
    },
  },
};
