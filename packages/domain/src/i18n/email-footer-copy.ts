import type { RecipientLocale } from "./recipient-locales.ts";

/** Localized email footer strings rendered at the bottom of Campaign and Automation emails. */
export interface EmailFooterCopy {
  /** HTML sentence containing `{unsubscribe}` and `{preferences}` link placeholders. */
  readonly htmlLine: string;
  /** Anchor label for the unsubscribe link. */
  readonly unsubscribeLink: string;
  /** Anchor label for the manage-preferences link. */
  readonly preferencesLink: string;
  /** Plain-text line used in previews where links are not yet signed. */
  readonly textPreviewLine: string;
  /** Plain-text label placed directly above the unsubscribe URL. */
  readonly textUnsubscribeLabel: string;
  /** Plain-text label placed directly above the preferences URL. */
  readonly textPreferencesLabel: string;
}

/** Concise recipient-facing email footer copy for all 50 supported locales. */
export const RECIPIENT_EMAIL_FOOTER_COPY: Readonly<
  Record<RecipientLocale, EmailFooterCopy>
> = {
  af: {
    htmlLine:
      "Wil jy nie hierdie e-posse ontvang nie? {unsubscribe} of {preferences}",
    preferencesLink: "bestuur jou voorkeure",
    textPreferencesLabel: "Bestuur jou voorkeure:",
    textPreviewLine:
      "Wil jy nie hierdie e-posse ontvang nie? Teken uit of bestuur jou voorkeure (skakels is aktief in gestuurde veldtogte)",
    textUnsubscribeLabel: "Wil jy nie hierdie e-posse ontvang nie? Teken uit:",
    unsubscribeLink: "Teken uit",
  },
  ar: {
    htmlLine: "لا ترغب في تلقي هذه الرسائل؟ {unsubscribe} أو {preferences}",
    preferencesLink: "إدارة التفضيلات",
    textPreferencesLabel: "إدارة التفضيلات:",
    textPreviewLine:
      "لا ترغب في تلقي هذه الرسائل؟ إلغاء الاشتراك أو إدارة التفضيلات (تعمل الروابط في الحملات المرسلة)",
    textUnsubscribeLabel: "لا ترغب في تلقي هذه الرسائل؟ إلغاء الاشتراك:",
    unsubscribeLink: "إلغاء الاشتراك",
  },
  bg: {
    htmlLine:
      "Не желаете да получавате тези имейли? {unsubscribe} или {preferences}",
    preferencesLink: "управлявайте предпочитанията си",
    textPreferencesLabel: "Управлявайте предпочитанията си:",
    textPreviewLine:
      "Не желаете да получавате тези имейли? Отпишете се или управлявайте предпочитанията си (връзките са активни в изпратените кампании)",
    textUnsubscribeLabel: "Не желаете да получавате тези имейли? Отпишете се:",
    unsubscribeLink: "Отпишете се",
  },
  bn: {
    htmlLine: "এই ইমেইলগুলো পেতে চান না? {unsubscribe} অথবা {preferences}",
    preferencesLink: "আপনার পছন্দ পরিচালনা করুন",
    textPreferencesLabel: "আপনার পছন্দ পরিচালনা করুন:",
    textPreviewLine:
      "এই ইমেইলগুলো পেতে চান না? আনসাবস্ক্রাইব করুন অথবা আপনার পছন্দ পরিচালনা করুন (পাঠানো ক্যাম্পেইনে লিঙ্ক সক্রিয় থাকে)",
    textUnsubscribeLabel: "এই ইমেইলগুলো পেতে চান না? আনসাবস্ক্রাইব করুন:",
    unsubscribeLink: "আনসাবস্ক্রাইব করুন",
  },
  ca: {
    htmlLine: "No voleu rebre aquests correus? {unsubscribe} o {preferences}",
    preferencesLink: "gestioneu les preferències",
    textPreferencesLabel: "Gestioneu les preferències:",
    textPreviewLine:
      "No voleu rebre aquests correus? Doneu-vos de baixa o gestioneu les preferències (els enllaços són actius a les campanyes enviades)",
    textUnsubscribeLabel: "No voleu rebre aquests correus? Doneu-vos de baixa:",
    unsubscribeLink: "Doneu-vos de baixa",
  },
  cs: {
    htmlLine:
      "Nechcete tyto e-maily dostávat? {unsubscribe} nebo {preferences}",
    preferencesLink: "upravte své předvolby",
    textPreferencesLabel: "Upravte své předvolby:",
    textPreviewLine:
      "Nechcete tyto e-maily dostávat? Odhlaste se nebo upravte své předvolby (odkazy jsou aktivní v odeslaných kampaních)",
    textUnsubscribeLabel: "Nechcete tyto e-maily dostávat? Odhlaste se:",
    unsubscribeLink: "Odhlaste se",
  },
  da: {
    htmlLine: "Ønsker du ikke disse e-mails? {unsubscribe} eller {preferences}",
    preferencesLink: "administrer dine præferencer",
    textPreferencesLabel: "Administrer dine præferencer:",
    textPreviewLine:
      "Ønsker du ikke disse e-mails? Afmeld eller administrer dine præferencer (links er aktive i sendte kampagner)",
    textUnsubscribeLabel: "Ønsker du ikke disse e-mails? Afmeld:",
    unsubscribeLink: "Afmeld",
  },
  de: {
    htmlLine:
      "Möchten Sie diese E-Mails nicht mehr erhalten? {unsubscribe} oder {preferences}",
    preferencesLink: "Einstellungen verwalten",
    textPreferencesLabel: "Einstellungen verwalten:",
    textPreviewLine:
      "Möchten Sie diese E-Mails nicht mehr erhalten? Abmelden oder Einstellungen verwalten (Links sind in gesendeten Kampagnen aktiv)",
    textUnsubscribeLabel:
      "Möchten Sie diese E-Mails nicht mehr erhalten? Abmelden:",
    unsubscribeLink: "Abmelden",
  },
  el: {
    htmlLine:
      "Δεν θέλετε να λαμβάνετε αυτά τα email; {unsubscribe} ή {preferences}",
    preferencesLink: "διαχειριστείτε τις προτιμήσεις σας",
    textPreferencesLabel: "Διαχειριστείτε τις προτιμήσεις σας:",
    textPreviewLine:
      "Δεν θέλετε να λαμβάνετε αυτά τα email; Διαγραφείτε ή διαχειριστείτε τις προτιμήσεις σας (οι σύνδεσμοι είναι ενεργοί στις απεσταλμένες καμπάνιες)",
    textUnsubscribeLabel: "Δεν θέλετε να λαμβάνετε αυτά τα email; Διαγραφή:",
    unsubscribeLink: "Διαγραφή",
  },
  en: {
    htmlLine: "Don’t want these emails? {unsubscribe} or {preferences}",
    preferencesLink: "manage your preferences",
    textPreferencesLabel: "Manage your preferences:",
    textPreviewLine:
      "Don’t want these emails? Unsubscribe or manage your preferences (links are active in sent campaigns)",
    textUnsubscribeLabel: "Don’t want these emails? Unsubscribe:",
    unsubscribeLink: "Unsubscribe",
  },
  es: {
    htmlLine:
      "¿No quieres recibir estos correos? {unsubscribe} o {preferences}",
    preferencesLink: "gestiona tus preferencias",
    textPreferencesLabel: "Gestiona tus preferencias:",
    textPreviewLine:
      "¿No quieres recibir estos correos? Date de baja o gestiona tus preferencias (los enlaces están activos en las campañas enviadas)",
    textUnsubscribeLabel: "¿No quieres recibir estos correos? Date de baja:",
    unsubscribeLink: "Date de baja",
  },
  et: {
    htmlLine:
      "Kas te ei soovi neid e-kirju saada? {unsubscribe} või {preferences}",
    preferencesLink: "halda oma eelistusi",
    textPreferencesLabel: "Halda oma eelistusi:",
    textPreviewLine:
      "Kas te ei soovi neid e-kirju saada? Loobu tellimusest või halda oma eelistusi (lingid on aktiivsed saadetud kampaaniates)",
    textUnsubscribeLabel:
      "Kas te ei soovi neid e-kirju saada? Loobu tellimusest:",
    unsubscribeLink: "Loobu tellimusest",
  },
  fa: {
    htmlLine:
      "نمی‌خواهید این ایمیل‌ها را دریافت کنید؟ {unsubscribe} یا {preferences}",
    preferencesLink: "مدیریت تنظیمات",
    textPreferencesLabel: "مدیریت تنظیمات:",
    textPreviewLine:
      "نمی‌خواهید این ایمیل‌ها را دریافت کنید؟ لغو اشتراک یا مدیریت تنظیمات (پیوندها در کمپین‌های ارسال‌شده فعال هستند)",
    textUnsubscribeLabel: "نمی‌خواهید این ایمیل‌ها را دریافت کنید؟ لغو اشتراک:",
    unsubscribeLink: "لغو اشتراک",
  },
  fi: {
    htmlLine: "Etkö halua näitä sähköposteja? {unsubscribe} tai {preferences}",
    preferencesLink: "hallinnoi asetuksiasi",
    textPreferencesLabel: "Hallinnoi asetuksiasi:",
    textPreviewLine:
      "Etkö halua näitä sähköposteja? Peruuta tilaus tai hallinnoi asetuksiasi (linkit toimivat lähetetyissä kampanjoissa)",
    textUnsubscribeLabel: "Etkö halua näitä sähköposteja? Peruuta tilaus:",
    unsubscribeLink: "Peruuta tilaus",
  },
  fil: {
    htmlLine:
      "Ayaw mo na ba ng mga email na ito? {unsubscribe} o {preferences}",
    preferencesLink: "pamahalaan ang iyong mga kagustuhan",
    textPreferencesLabel: "Pamahalaan ang iyong mga kagustuhan:",
    textPreviewLine:
      "Ayaw mo na ba ng mga email na ito? Mag-unsubscribe o pamahalaan ang iyong mga kagustuhan (aktibo ang mga link sa mga naipadalang kampanya)",
    textUnsubscribeLabel: "Ayaw mo na ba ng mga email na ito? Mag-unsubscribe:",
    unsubscribeLink: "Mag-unsubscribe",
  },
  fr: {
    htmlLine:
      "Vous ne souhaitez plus recevoir ces e-mails ? {unsubscribe} ou {preferences}",
    preferencesLink: "gérer vos préférences",
    textPreferencesLabel: "Gérer vos préférences :",
    textPreviewLine:
      "Vous ne souhaitez plus recevoir ces e-mails ? Se désabonner ou gérer vos préférences (les liens sont actifs dans les campagnes envoyées)",
    textUnsubscribeLabel:
      "Vous ne souhaitez plus recevoir ces e-mails ? Se désabonner :",
    unsubscribeLink: "Se désabonner",
  },
  "fr-CA": {
    htmlLine:
      "Vous ne souhaitez plus recevoir ces courriels ? {unsubscribe} ou {preferences}",
    preferencesLink: "gérer vos préférences",
    textPreferencesLabel: "Gérer vos préférences :",
    textPreviewLine:
      "Vous ne souhaitez plus recevoir ces courriels ? Vous désabonner ou gérer vos préférences (les liens sont actifs dans les campagnes envoyées)",
    textUnsubscribeLabel:
      "Vous ne souhaitez plus recevoir ces courriels ? Vous désabonner :",
    unsubscribeLink: "Vous désabonner",
  },
  he: {
    htmlLine: "לא מעוניינים בהודעות אלה? {unsubscribe} או {preferences}",
    preferencesLink: "ניהול העדפות",
    textPreferencesLabel: "ניהול העדפות:",
    textPreviewLine:
      "לא מעוניינים בהודעות אלה? הסרה מרשימת התפוצה או ניהול העדפות (הקישורים פעילים בקמפיינים שנשלחו)",
    textUnsubscribeLabel: "לא מעוניינים בהודעות אלה? הסרה מרשימת התפוצה:",
    unsubscribeLink: "הסרה מרשימת התפוצה",
  },
  hi: {
    htmlLine: "ये ईमेल नहीं पाना चाहते? {unsubscribe} या {preferences}",
    preferencesLink: "अपनी प्राथमिकताएँ प्रबंधित करें",
    textPreferencesLabel: "अपनी प्राथमिकताएँ प्रबंधित करें:",
    textPreviewLine:
      "ये ईमेल नहीं पाना चाहते? सदस्यता समाप्त करें या अपनी प्राथमिकताएँ प्रबंधित करें (भेजे गए अभियानों में लिंक सक्रिय रहते हैं)",
    textUnsubscribeLabel: "ये ईमेल नहीं पाना चाहते? सदस्यता समाप्त करें:",
    unsubscribeLink: "सदस्यता समाप्त करें",
  },
  hr: {
    htmlLine: "Ne želite primati ove poruke? {unsubscribe} ili {preferences}",
    preferencesLink: "upravljajte postavkama",
    textPreferencesLabel: "Upravljajte postavkama:",
    textPreviewLine:
      "Ne želite primati ove poruke? Odjavite se ili upravljajte postavkama (poveznice su aktivne u poslanim kampanjama)",
    textUnsubscribeLabel: "Ne želite primati ove poruke? Odjavite se:",
    unsubscribeLink: "Odjavite se",
  },
  hu: {
    htmlLine:
      "Nem szeretné megkapni ezeket az e-maileket? {unsubscribe} vagy {preferences}",
    preferencesLink: "beállítások kezelése",
    textPreferencesLabel: "Beállítások kezelése:",
    textPreviewLine:
      "Nem szeretné megkapni ezeket az e-maileket? Leiratkozás vagy beállítások kezelése (a linkek az elküldött kampányokban aktívak)",
    textUnsubscribeLabel:
      "Nem szeretné megkapni ezeket az e-maileket? Leiratkozás:",
    unsubscribeLink: "Leiratkozás",
  },
  id: {
    htmlLine:
      "Tidak ingin menerima email ini? {unsubscribe} atau {preferences}",
    preferencesLink: "kelola preferensi Anda",
    textPreferencesLabel: "Kelola preferensi Anda:",
    textPreviewLine:
      "Tidak ingin menerima email ini? Berhenti berlangganan atau kelola preferensi Anda (tautan aktif di kampanye yang dikirim)",
    textUnsubscribeLabel:
      "Tidak ingin menerima email ini? Berhenti berlangganan:",
    unsubscribeLink: "Berhenti berlangganan",
  },
  is: {
    htmlLine: "Viltu ekki fá þessa tölvupósta? {unsubscribe} eða {preferences}",
    preferencesLink: "stjórna stillingum",
    textPreferencesLabel: "Stjórna stillingum:",
    textPreviewLine:
      "Viltu ekki fá þessa tölvupósta? Afskrá eða stjórna stillingum (tenglar eru virkir í sendum herferðum)",
    textUnsubscribeLabel: "Viltu ekki fá þessa tölvupósta? Afskrá:",
    unsubscribeLink: "Afskrá",
  },
  it: {
    htmlLine:
      "Non vuoi più ricevere queste email? {unsubscribe} o {preferences}",
    preferencesLink: "gestisci le preferenze",
    textPreferencesLabel: "Gestisci le preferenze:",
    textPreviewLine:
      "Non vuoi più ricevere queste email? Disiscriviti o gestisci le preferenze (i link sono attivi nelle campagne inviate)",
    textUnsubscribeLabel: "Non vuoi più ricevere queste email? Disiscriviti:",
    unsubscribeLink: "Disiscriviti",
  },
  ja: {
    htmlLine:
      "このメールの配信が不要な場合は、{unsubscribe}または{preferences}から変更できます。",
    preferencesLink: "配信設定の変更",
    textPreferencesLabel: "配信設定の変更:",
    textPreviewLine:
      "このメールの配信が不要な場合は、配信停止または配信設定の変更から手続きできます（リンクは送信済みのキャンペーンで有効になります）",
    textUnsubscribeLabel: "配信停止:",
    unsubscribeLink: "配信停止",
  },
  ko: {
    htmlLine:
      "이 이메일을 받고 싶지 않으신가요? {unsubscribe} 또는 {preferences}",
    preferencesLink: "수신 설정 관리",
    textPreferencesLabel: "수신 설정 관리:",
    textPreviewLine:
      "이 이메일을 받고 싶지 않으신가요? 수신 거부 또는 수신 설정 관리 (링크는 발송된 캠페인에서 활성화됩니다)",
    textUnsubscribeLabel: "이 이메일을 받고 싶지 않으신가요? 수신 거부:",
    unsubscribeLink: "수신 거부",
  },
  lt: {
    htmlLine: "Nenorite gauti šių laiškų? {unsubscribe} arba {preferences}",
    preferencesLink: "tvarkykite savo nustatymus",
    textPreferencesLabel: "Tvarkykite savo nustatymus:",
    textPreviewLine:
      "Nenorite gauti šių laiškų? Atsisakykite prenumeratos arba tvarkykite savo nustatymus (nuorodos veikia išsiųstose kampanijose)",
    textUnsubscribeLabel:
      "Nenorite gauti šių laiškų? Atsisakykite prenumeratos:",
    unsubscribeLink: "Atsisakyti prenumeratos",
  },
  lv: {
    htmlLine: "Nevēlaties saņemt šos e-pastus? {unsubscribe} vai {preferences}",
    preferencesLink: "pārvaldiet savas preferences",
    textPreferencesLabel: "Pārvaldiet savas preferences:",
    textPreviewLine:
      "Nevēlaties saņemt šos e-pastus? Atteikties no abonementa vai pārvaldiet savas preferences (saites ir aktīvas nosūtītajās kampaņās)",
    textUnsubscribeLabel:
      "Nevēlaties saņemt šos e-pastus? Atteikties no abonementa:",
    unsubscribeLink: "Atteikties no abonementa",
  },
  mr: {
    htmlLine: "हे ईमेल नको आहेत का? {unsubscribe} किंवा {preferences}",
    preferencesLink: "तुमची प्राधान्ये व्यवस्थापित करा",
    textPreferencesLabel: "तुमची प्राधान्ये व्यवस्थापित करा:",
    textPreviewLine:
      "हे ईमेल नको आहेत का? सदस्यता रद्द करा किंवा तुमची प्राधान्ये व्यवस्थापित करा (पाठवलेल्या मोहिमांमध्ये दुवे सक्रिय असतात)",
    textUnsubscribeLabel: "हे ईमेल नको आहेत का? सदस्यता रद्द करा:",
    unsubscribeLink: "सदस्यता रद्द करा",
  },
  ms: {
    htmlLine: "Tidak mahu e-mel ini? {unsubscribe} atau {preferences}",
    preferencesLink: "urus keutamaan anda",
    textPreferencesLabel: "Urus keutamaan anda:",
    textPreviewLine:
      "Tidak mahu e-mel ini? Nyahlanggan atau urus keutamaan anda (pautan aktif dalam kempen yang dihantar)",
    textUnsubscribeLabel: "Tidak mahu e-mel ini? Nyahlanggan:",
    unsubscribeLink: "Nyahlanggan",
  },
  nb: {
    htmlLine:
      "Ønsker du ikke disse e-postene? {unsubscribe} eller {preferences}",
    preferencesLink: "administrer innstillingene dine",
    textPreferencesLabel: "Administrer innstillingene dine:",
    textPreviewLine:
      "Ønsker du ikke disse e-postene? Meld deg av eller administrer innstillingene dine (lenker er aktive i sendte kampanjer)",
    textUnsubscribeLabel: "Ønsker du ikke disse e-postene? Meld deg av:",
    unsubscribeLink: "Meld deg av",
  },
  nl: {
    htmlLine:
      "Wil je deze e-mails niet meer ontvangen? {unsubscribe} of {preferences}",
    preferencesLink: "beheer je voorkeuren",
    textPreferencesLabel: "Beheer je voorkeuren:",
    textPreviewLine:
      "Wil je deze e-mails niet meer ontvangen? Uitschrijven of beheer je voorkeuren (links zijn actief in verzonden campagnes)",
    textUnsubscribeLabel:
      "Wil je deze e-mails niet meer ontvangen? Uitschrijven:",
    unsubscribeLink: "Uitschrijven",
  },
  pl: {
    htmlLine:
      "Nie chcesz otrzymywać tych wiadomości? {unsubscribe} lub {preferences}",
    preferencesLink: "zarządzaj preferencjami",
    textPreferencesLabel: "Zarządzaj preferencjami:",
    textPreviewLine:
      "Nie chcesz otrzymywać tych wiadomości? Wypisz się lub zarządzaj preferencjami (linki są aktywne w wysłanych kampaniach)",
    textUnsubscribeLabel: "Nie chcesz otrzymywać tych wiadomości? Wypisz się:",
    unsubscribeLink: "Wypisz się",
  },
  pt: {
    htmlLine:
      "Não pretende receber estes e-mails? {unsubscribe} ou {preferences}",
    preferencesLink: "gerir as suas preferências",
    textPreferencesLabel: "Gerir as suas preferências:",
    textPreviewLine:
      "Não pretende receber estes e-mails? Cancelar subscrição ou gerir as suas preferências (as ligações estão ativas nas campanhas enviadas)",
    textUnsubscribeLabel:
      "Não pretende receber estes e-mails? Cancelar subscrição:",
    unsubscribeLink: "Cancelar subscrição",
  },
  "pt-BR": {
    htmlLine:
      "Não quer mais receber estes e-mails? {unsubscribe} ou {preferences}",
    preferencesLink: "gerenciar suas preferências",
    textPreferencesLabel: "Gerenciar suas preferências:",
    textPreviewLine:
      "Não quer mais receber estes e-mails? Cancelar inscrição ou gerenciar suas preferências (os links ficam ativos nas campanhas enviadas)",
    textUnsubscribeLabel:
      "Não quer mais receber estes e-mails? Cancelar inscrição:",
    unsubscribeLink: "Cancelar inscrição",
  },
  ro: {
    htmlLine:
      "Nu doriți să mai primiți aceste e-mailuri? {unsubscribe} sau {preferences}",
    preferencesLink: "gestionați preferințele",
    textPreferencesLabel: "Gestionați preferințele:",
    textPreviewLine:
      "Nu doriți să mai primiți aceste e-mailuri? Dezabonați-vă sau gestionați preferințele (linkurile sunt active în campaniile trimise)",
    textUnsubscribeLabel:
      "Nu doriți să mai primiți aceste e-mailuri? Dezabonați-vă:",
    unsubscribeLink: "Dezabonați-vă",
  },
  ru: {
    htmlLine: "Не хотите получать эти письма? {unsubscribe} или {preferences}",
    preferencesLink: "настроить подписку",
    textPreferencesLabel: "Настроить подписку:",
    textPreviewLine:
      "Не хотите получать эти письма? Отписаться или настроить подписку (ссылки активны в отправленных рассылках)",
    textUnsubscribeLabel: "Не хотите получать эти письма? Отписаться:",
    unsubscribeLink: "Отписаться",
  },
  sk: {
    htmlLine:
      "Nechcete tieto e-maily dostávať? {unsubscribe} alebo {preferences}",
    preferencesLink: "upravte svoje predvoľby",
    textPreferencesLabel: "Upravte svoje predvoľby:",
    textPreviewLine:
      "Nechcete tieto e-maily dostávať? Odhláste sa alebo upravte svoje predvoľby (odkazy sú aktívne v odoslaných kampaniach)",
    textUnsubscribeLabel: "Nechcete tieto e-maily dostávať? Odhláste sa:",
    unsubscribeLink: "Odhláste sa",
  },
  sl: {
    htmlLine:
      "Ne želite prejemati teh e-poštnih sporočil? {unsubscribe} ali {preferences}",
    preferencesLink: "upravljajte nastavitve",
    textPreferencesLabel: "Upravljajte nastavitve:",
    textPreviewLine:
      "Ne želite prejemati teh e-poštnih sporočil? Odjavite se ali upravljajte nastavitve (povezave so aktivne v poslanih kampanjah)",
    textUnsubscribeLabel:
      "Ne želite prejemati teh e-poštnih sporočil? Odjavite se:",
    unsubscribeLink: "Odjavite se",
  },
  sr: {
    htmlLine:
      "Не желите да примате ове имејлове? {unsubscribe} или {preferences}",
    preferencesLink: "управљајте подешавањима",
    textPreferencesLabel: "Управљајте подешавањима:",
    textPreviewLine:
      "Не желите да примате ове имејлове? Одјавите се или управљајте подешавањима (везе су активне у послатим кампањама)",
    textUnsubscribeLabel: "Не желите да примате ове имејлове? Одјавите се:",
    unsubscribeLink: "Одјавите се",
  },
  sv: {
    htmlLine:
      "Vill du inte ha de här mejlen? {unsubscribe} eller {preferences}",
    preferencesLink: "hantera dina inställningar",
    textPreferencesLabel: "Hantera dina inställningar:",
    textPreviewLine:
      "Vill du inte ha de här mejlen? Avprenumerera eller hantera dina inställningar (länkar är aktiva i skickade kampanjer)",
    textUnsubscribeLabel: "Vill du inte ha de här mejlen? Avprenumerera:",
    unsubscribeLink: "Avprenumerera",
  },
  ta: {
    htmlLine:
      "இந்த மின்னஞ்சல்களைப் பெற விரும்பவில்லையா? {unsubscribe} அல்லது {preferences}",
    preferencesLink: "உங்கள் விருப்பங்களை நிர்வகிக்கவும்",
    textPreferencesLabel: "உங்கள் விருப்பங்களை நிர்வகிக்கவும்:",
    textPreviewLine:
      "இந்த மின்னஞ்சல்களைப் பெற விரும்பவில்லையா? குழுவிலகவும் அல்லது உங்கள் விருப்பங்களை நிர்வகிக்கவும் (அனுப்பப்பட்ட பிரச்சாரங்களில் இணைப்புகள் செயல்படும்)",
    textUnsubscribeLabel: "இந்த மின்னஞ்சல்களைப் பெற விரும்பவில்லையா? குழுவிலகவும்:",
    unsubscribeLink: "குழுவிலகவும்",
  },
  te: {
    htmlLine: "ఈ ఇమెయిల్‌లు వద్దా? {unsubscribe} లేదా {preferences}",
    preferencesLink: "మీ ప్రాధాన్యతలను నిర్వహించండి",
    textPreferencesLabel: "మీ ప్రాధాన్యతలను నిర్వహించండి:",
    textPreviewLine:
      "ఈ ఇమెయిల్‌లు వద్దా? అన్‌సబ్‌స్క్రైబ్ చేయండి లేదా మీ ప్రాధాన్యతలను నిర్వహించండి (పంపిన ప్రచారాలలో లింక్‌లు పనిచేస్తాయి)",
    textUnsubscribeLabel: "ఈ ఇమెయిల్‌లు వద్దా? అన్‌సబ్‌స్క్రైబ్ చేయండి:",
    unsubscribeLink: "అన్‌సబ్‌స్క్రైబ్ చేయండి",
  },
  th: {
    htmlLine: "ไม่ต้องการรับอีเมลเหล่านี้แล้วใช่ไหม? {unsubscribe} หรือ {preferences}",
    preferencesLink: "จัดการการตั้งค่าของคุณ",
    textPreferencesLabel: "จัดการการตั้งค่าของคุณ:",
    textPreviewLine:
      "ไม่ต้องการรับอีเมลเหล่านี้แล้วใช่ไหม? ยกเลิกการรับข่าวสารหรือจัดการการตั้งค่าของคุณ (ลิงก์จะใช้งานได้ในแคมเปญที่ส่งแล้ว)",
    textUnsubscribeLabel: "ไม่ต้องการรับอีเมลเหล่านี้แล้วใช่ไหม? ยกเลิกการรับข่าวสาร:",
    unsubscribeLink: "ยกเลิกการรับข่าวสาร",
  },
  tr: {
    htmlLine:
      "Bu e-postaları almak istemiyor musunuz? {unsubscribe} veya {preferences}",
    preferencesLink: "tercihlerinizi yönetin",
    textPreferencesLabel: "Tercihlerinizi yönetin:",
    textPreviewLine:
      "Bu e-postaları almak istemiyor musunuz? Abonelikten çıkın veya tercihlerinizi yönetin (bağlantılar gönderilen kampanyalarda etkindir)",
    textUnsubscribeLabel:
      "Bu e-postaları almak istemiyor musunuz? Abonelikten çıkın:",
    unsubscribeLink: "Abonelikten çıkın",
  },
  uk: {
    htmlLine: "Не хочете отримувати ці листи? {unsubscribe} або {preferences}",
    preferencesLink: "керувати налаштуваннями",
    textPreferencesLabel: "Керувати налаштуваннями:",
    textPreviewLine:
      "Не хочете отримувати ці листи? Відписатися або керувати налаштуваннями (посилання активні у надісланих розсилках)",
    textUnsubscribeLabel: "Не хочете отримувати ці листи? Відписатися:",
    unsubscribeLink: "Відписатися",
  },
  ur: {
    htmlLine:
      "یہ ای میلز موصول نہیں کرنا چاہتے؟ {unsubscribe} یا {preferences}",
    preferencesLink: "اپنی ترجیحات کا نظم کریں",
    textPreferencesLabel: "اپنی ترجیحات کا نظم کریں:",
    textPreviewLine:
      "یہ ای میلز موصول نہیں کرنا چاہتے؟ سبسکرپشن منسوخ کریں یا اپنی ترجیحات کا نظم کریں (بھیجی گئی مہمات میں لنکس فعال ہوتے ہیں)",
    textUnsubscribeLabel:
      "یہ ای میلز موصول نہیں کرنا چاہتے؟ سبسکرپشن منسوخ کریں:",
    unsubscribeLink: "سبسکرپشن منسوخ کریں",
  },
  vi: {
    htmlLine:
      "Không muốn nhận các email này nữa? {unsubscribe} hoặc {preferences}",
    preferencesLink: "quản lý tùy chọn của bạn",
    textPreferencesLabel: "Quản lý tùy chọn của bạn:",
    textPreviewLine:
      "Không muốn nhận các email này nữa? Hủy đăng ký hoặc quản lý tùy chọn của bạn (các liên kết hoạt động trong chiến dịch đã gửi)",
    textUnsubscribeLabel: "Không muốn nhận các email này nữa? Hủy đăng ký:",
    unsubscribeLink: "Hủy đăng ký",
  },
  "zh-CN": {
    htmlLine: "不想再收到这些邮件？{unsubscribe}或{preferences}",
    preferencesLink: "管理订阅偏好",
    textPreferencesLabel: "管理订阅偏好：",
    textPreviewLine:
      "不想再收到这些邮件？退订或管理订阅偏好（链接在已发送的活动中有效）",
    textUnsubscribeLabel: "不想再收到这些邮件？退订：",
    unsubscribeLink: "退订",
  },
  "zh-TW": {
    htmlLine: "不想再收到這些郵件？{unsubscribe}或{preferences}",
    preferencesLink: "管理訂閱偏好",
    textPreferencesLabel: "管理訂閱偏好：",
    textPreviewLine:
      "不想再收到這些郵件？取消訂閱或管理訂閱偏好（連結在已發送的活動中有效）",
    textUnsubscribeLabel: "不想再收到這些郵件？取消訂閱：",
    unsubscribeLink: "取消訂閱",
  },
};
