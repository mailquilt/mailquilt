import type { PublicPagesCopy } from "../i18n-types.ts";

export type AsiaAfricaLocale =
  | "af"
  | "bn"
  | "fil"
  | "hi"
  | "id"
  | "ja"
  | "ko"
  | "mr"
  | "ms"
  | "ta"
  | "te"
  | "th"
  | "vi"
  | "zh-CN"
  | "zh-TW";

export const ASIA_AFRICA_COPY: Readonly<
  Record<AsiaAfricaLocale, PublicPagesCopy>
> = {
  af: {
    common: {
      confirmFailed: "Kon nie jou intekening bevestig nie",
      listAnd: "{a} en {b}",
      listMore: "{shown} en nog {count}",
      managePreferences: "Bestuur voorkeure",
      nothingChanged: "Niks het verander nie. Probeer oor ’n oomblik weer.",
      pageDidntLoad: "Hierdie bladsy kon nie laai nie",
      stopAllButton: "Stop alle bemarkings-e-posse",
      stopAllPrompt:
        "Wil jy geen bemarkings-e-posse van {organization} ontvang nie?",
      stopMarketingFailed: "Kon nie bemarkings-e-posse stop nie",
      subscribeFailed: "Intekening het misluk",
      theseEmails: "hierdie e-posse",
      tryAgain: "Probeer weer",
      unsubscribeFailed: "Uittekening het misluk",
    },
    confirm: {
      brokenLinkBody:
        "Bevestigingskakels verval ná {days} dae, en hierdie een het dalk verval of is afgesny toe dit gekopieer is. Teken weer in of kontak die sender as jy nog wil aansluit.",
      brokenLinkTitle: "Hierdie bevestigingskakel werk nie",
      confirmBody: "{organization} sal {list} na {email} stuur.",
      confirmButton: "Bevestig intekening",
      confirmedBody: "{organization} sal {list} na {email} stuur.",
      confirmedTitle: "Jy is ingeteken op {list}",
      confirmOptedOutNote:
        "Jy het vroeër alle bemarkings-e-posse van {organization} gestop. Bevestiging hervat slegs {list}; ander lyste bly af.",
      confirmTitle: "Bevestig jou intekening op {list}?",
      unsubscribedBody:
        "{organization} sal nie {list} na {email} stuur nie. Jy kan weer in jou voorkeure inteken.",
      unsubscribedTitle: "Jy het uitgeteken van {list}",
    },
    preferences: {
      brokenLinkBody:
        "Dit is dalk afgesny toe dit gekopieer is. Maak dit weer oop uit die e-pos of gebruik die skakel in ’n nuwer e-pos van dieselfde sender.",
      brokenLinkTitle: "Hierdie voorkeurskakel werk nie",
      intro: "Die lyste wat {organization} na {email} stuur.",
      noListsIntro: "{organization} stuur geen lyste na {email} nie.",
      noListsOptedOutIntro:
        "{organization} sal nie weer nuusbriewe of aanbiedinge na {email} stuur nie.",
      noListsTitle: "Jy is op geen lyste nie",
      noticeStopped: "Jy het alle bemarkings-e-posse gestop.",
      noticeSubscribed: "Jy is ingeteken op {list}.",
      noticeUnsubscribed: "Jy het uitgeteken van {list}.",
      optedOutIntro:
        "{organization} stuur nie nuusbriewe of aanbiedinge na {email} nie. Teken in op ’n lys om slegs daardie lys weer te kry.",
      optedOutTitle: "Jy het alle bemarkings-e-posse gestop",
      rateLimitedBody:
        "Te veel veranderinge is ingedien. Wag ’n oomblik en probeer weer.",
      rateLimitedTitle: "Wag ’n oomblik",
      statusPending: "Wag op bevestiging",
      statusSubscribed: "Jy ontvang hierdie",
      statusSubscribedNow: "Pas ingeteken",
      statusUnsubscribed: "Jy ontvang nie hierdie nie",
      statusUnsubscribedNow: "Pas uitgeteken",
      subscribeAriaLabel: "Teken in op {list}",
      subscribeButton: "Teken in",
      title: "Kies wat jy wil ontvang",
      unsubscribeAriaLabel: "Teken uit van {list}",
      unsubscribeButton: "Teken uit",
    },
    signup: {
      blockedCatchAllError:
        "Voer asseblief ’n geldige persoonlike e-posadres in.",
      blockedDisposableError:
        "Gebruik asseblief ’n permanente, nie-weggooibare e-posadres.",
      blockedInvalidError:
        "Daardie e-posadres lyk nie geldig nie. Kontroleer vir tikfoute en probeer weer.",
      blockedNoMxError:
        "Daardie e-posdomein lyk nie of dit pos aanvaar nie. Kontroleer vir tikfoute en probeer weer.",
      blockedRoleError:
        "Gedeelde of spanadresse (soos info@ of support@) word nie aanvaar nie. Gebruik ’n persoonlike e-posadres.",
      blockedUnknownError:
        "Daardie e-posadres kon nie geverifieer word nie. Kontroleer vir tikfoute en probeer weer.",
      captchaFailedError:
        "Ons kon nie jou indiening verifieer nie. Probeer asseblief weer.",
      defaultButtonLabel: "Teken in",
      defaultSuccessDouble:
        "Kontroleer jou e-pos om jou intekening te bevestig.",
      defaultSuccessSingle: "Jy is ingeteken.",
      emailLabel: "E-posadres",
      emailPlaceholder: "jy@example.com",
      honeypotLabel: "Laat hierdie veld leeg",
      invalidEmailError: "Voer ’n e-posadres in soos naam@example.com.",
      notFoundBody: "Hierdie intekenbladsy is nie beskikbaar nie.",
      notFoundTitle: "Intekenbladsy nie gevind nie",
      rateLimitedBody:
        "Te veel pogings. Probeer asseblief oor ’n oomblik weer.",
      rateLimitedTitle: "Stadig vir ’n oomblik",
      spamHint:
        "Sien jy nie die e-pos nie? Kyk in jou gemorspos-vouer. Bevestigingskakels verval ná {days} dae.",
      submittedTabTitle: "Ingedien —",
      submittedTitleDouble: "Kontroleer jou e-pos",
      submittedTitleSingle: "Jy is ingeteken",
      typoDidYouMean: "Het jy {email} bedoel?",
      typoKeep: "Behou",
      typoUpdatedTo: "Opgedateer na {email}.",
      typoUseDomain: "Gebruik {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Dit is dalk afgesny toe dit gekopieer is. Maak dit weer oop uit die e-pos of gebruik die uittekenslakel in ’n nuwer e-pos van dieselfde sender.",
      brokenLinkTitle: "Hierdie uittekenslakel werk nie",
      confirmBody: "{organization} sal ophou om {lists} na {email} te stuur.",
      confirmOptOutBody:
        "{organization} sal ophou om bemarkings-e-posse na {email} te stuur. E-posse oor ’n bestelling of jou rekening kan steeds aankom.",
      confirmOptOutTitle: "Teken uit van {organization}?",
      confirmTitle: "Teken uit van {lists}?",
      noActiveListsBody:
        "Die lys waarna hierdie e-pos gestuur is, is nie meer aktief nie, so {organization} sal nie weer e-posse daarvan na {email} stuur nie.",
      noActiveListsTitle: "Geen aktiewe lys om van uit te teken nie",
      stoppedAllBody:
        "{organization} sal nie weer nuusbriewe of aanbiedinge na {email} stuur nie. E-posse oor ’n bestelling of jou rekening kan steeds aankom.",
      stoppedAllTitle:
        "Jy sal nie bemarkings-e-posse van {organization} kry nie",
      unsubscribeButton: "Teken uit",
      unsubscribedBody:
        "{organization} sal nie weer {lists} na {email} stuur nie.",
      unsubscribedTitle: "Jy is uitgeteken",
    },
  },
  bn: {
    common: {
      confirmFailed: "আপনার সাবস্ক্রিপশন নিশ্চিত করা যায়নি",
      listAnd: "{a} এবং {b}",
      listMore: "{shown} এবং আরও {count}টি",
      managePreferences: "পছন্দ পরিচালনা করুন",
      nothingChanged: "কিছুই পরিবর্তন হয়নি। একটু পরে আবার চেষ্টা করুন।",
      pageDidntLoad: "এই পৃষ্ঠাটি লোড হয়নি",
      stopAllButton: "সব মার্কেটিং ইমেইল বন্ধ করুন",
      stopAllPrompt: "{organization} থেকে কোনো মার্কেটিং ইমেইল পেতে চান না?",
      stopMarketingFailed: "মার্কেটিং ইমেইল বন্ধ করা যায়নি",
      subscribeFailed: "সাবস্ক্রাইব করা যায়নি",
      theseEmails: "এই ইমেইলগুলো",
      tryAgain: "আবার চেষ্টা করুন",
      unsubscribeFailed: "আনসাবস্ক্রাইব করা যায়নি",
    },
    confirm: {
      brokenLinkBody:
        "নিশ্চিতকরণ লিঙ্ক {days} দিন পর মেয়াদোত্তীর্ণ হয়, এবং এটি মেয়াদোত্তীর্ণ হতে পারে বা কপি করার সময় কেটে যেতে পারে। আবার সাইন আপ করুন বা প্রেরকের সাথে যোগাযোগ করুন।",
      brokenLinkTitle: "এই নিশ্চিতকরণ লিঙ্কটি কাজ করছে না",
      confirmBody: "{organization} আপনার {email} ঠিকানায় {list} পাঠাবে।",
      confirmButton: "সাবস্ক্রিপশন নিশ্চিত করুন",
      confirmedBody: "{organization} আপনার {email} ঠিকানায় {list} পাঠাবে।",
      confirmedTitle: "আপনি {list}-এ সাবস্ক্রাইব করেছেন",
      confirmOptedOutNote:
        "আপনি আগে {organization}-এর সব মার্কেটিং ইমেইল বন্ধ করেছিলেন। নিশ্চিত করলে কেবল {list} পুনরায় চালু হবে; অন্য তালিকাগুলো বন্ধ থাকবে।",
      confirmTitle: "{list}-এ আপনার সাবস্ক্রিপশন নিশ্চিত করবেন?",
      unsubscribedBody:
        "{organization} আপনার {email} ঠিকানায় {list} পাঠাবে না। আপনি পছন্দ থেকে আবার সাবস্ক্রাইব করতে পারেন।",
      unsubscribedTitle: "আপনি {list} থেকে আনসাবস্ক্রাইব করেছেন",
    },
    preferences: {
      brokenLinkBody:
        "কপি করার সময় লিঙ্কটি কেটে যেতে পারে। ইমেইল থেকে আবার খুলুন অথবা একই প্রেরকের নতুন ইমেইলের লিঙ্ক ব্যবহার করুন।",
      brokenLinkTitle: "এই পছন্দের লিঙ্কটি কাজ করছে না",
      intro: "{organization} যে তালিকাগুলো {email}-এ পাঠায়।",
      noListsIntro: "{organization} কোনো তালিকা {email}-এ পাঠায় না।",
      noListsOptedOutIntro:
        "{organization} আর কখনো {email}-এ নিউজলেটার বা অফার পাঠাবে না।",
      noListsTitle: "আপনি কোনো তালিকায় নেই",
      noticeStopped: "আপনি সব মার্কেটিং ইমেইল বন্ধ করেছেন।",
      noticeSubscribed: "আপনি {list}-এ সাবস্ক্রাইব করেছেন।",
      noticeUnsubscribed: "আপনি {list} থেকে আনসাবস্ক্রাইব করেছেন।",
      optedOutIntro:
        "{organization} {email}-এ নিউজলেটার বা অফার পাঠাবে না। কেবল নির্দিষ্ট তালিকা পেতে চাইলে তাতে সাবস্ক্রাইব করুন।",
      optedOutTitle: "আপনি সব মার্কেটিং ইমেইল বন্ধ করেছেন",
      rateLimitedBody:
        "অনেক বেশি পরিবর্তন জমা দেওয়া হয়েছে। একটু অপেক্ষা করে আবার চেষ্টা করুন।",
      rateLimitedTitle: "একটু অপেক্ষা করুন",
      statusPending: "নিশ্চিতকরণের অপেক্ষায়",
      statusSubscribed: "আপনি এগুলো পাচ্ছেন",
      statusSubscribedNow: "এইমাত্র সাবস্ক্রাইব করা হয়েছে",
      statusUnsubscribed: "আপনি এগুলো পাচ্ছেন না",
      statusUnsubscribedNow: "এইমাত্র আনসাবস্ক্রাইব করা হয়েছে",
      subscribeAriaLabel: "{list}-এ সাবস্ক্রাইব করুন",
      subscribeButton: "সাবস্ক্রাইব",
      title: "আপনি কী পেতে চান তা বেছে নিন",
      unsubscribeAriaLabel: "{list} থেকে আনসাবস্ক্রাইব করুন",
      unsubscribeButton: "আনসাবস্ক্রাইব",
    },
    signup: {
      blockedCatchAllError: "একটি বৈধ ব্যক্তিগত ইমেইল ঠিকানা লিখুন।",
      blockedDisposableError: "অনুগ্রহ করে অস্থায়ী নয় এমন ইমেইল ঠিকানা ব্যবহার করুন।",
      blockedInvalidError:
        "এই ইমেইল ঠিকানাটি বৈধ মনে হচ্ছে না। বানান পরীক্ষা করে আবার চেষ্টা করুন।",
      blockedNoMxError:
        "এই ইমেইল ডোমেইনটি মেইল গ্রহণ করে বলে মনে হয় না। বানান পরীক্ষা করে আবার চেষ্টা করুন।",
      blockedRoleError:
        "শেয়ার করা বা টিম ইমেইল ঠিকানা (যেমন info@ বা support@) গ্রহণ করা হয় না। অনুগ্রহ করে ব্যক্তিগত ইমেইল ব্যবহার করুন।",
      blockedUnknownError:
        "এই ইমেইল ঠিকানাটি যাচাই করা যায়নি। বানান পরীক্ষা করে আবার চেষ্টা করুন।",
      captchaFailedError:
        "আমরা আপনার জমা দেওয়া তথ্য যাচাই করতে পারিনি। অনুগ্রহ করে আবার চেষ্টা করুন।",
      defaultButtonLabel: "সাবস্ক্রাইব করুন",
      defaultSuccessDouble: "আপনার সাবস্ক্রিপশন নিশ্চিত করতে আপনার ইমেইল চেক করুন।",
      defaultSuccessSingle: "আপনি সাবস্ক্রাইব করেছেন।",
      emailLabel: "ইমেইল ঠিকানা",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "এই ঘরটি খালি রাখুন",
      invalidEmailError: "name@example.com-এর মতো একটি ইমেইল ঠিকানা লিখুন।",
      notFoundBody: "এই সাইন আপ পৃষ্ঠাটি উপলব্ধ নয়।",
      notFoundTitle: "সাইন আপ পৃষ্ঠা পাওয়া যায়নি",
      rateLimitedBody: "অনেক বেশি চেষ্টা করা হয়েছে। একটু পরে আবার চেষ্টা করুন।",
      rateLimitedTitle: "একটু অপেক্ষা করুন",
      spamHint:
        "ইমেইল দেখতে পাচ্ছেন না? আপনার স্প্যাম ফোল্ডার চেক করুন। নিশ্চিতকরণ লিঙ্ক {days} দিন পর মেয়াদোত্তীর্ণ হয়।",
      submittedTabTitle: "জমা দেওয়া হয়েছে —",
      submittedTitleDouble: "আপনার ইমেইল চেক করুন",
      submittedTitleSingle: "আপনি সাবস্ক্রাইব করেছেন",
      typoDidYouMean: "আপনি কি {email} বোঝাতে চেয়েছেন?",
      typoKeep: "রাখুন",
      typoUpdatedTo: "{email}-এ আপডেট করা হয়েছে।",
      typoUseDomain: "{domain} ব্যবহার করুন",
    },
    unsubscribe: {
      brokenLinkBody:
        "কপি করার সময় লিঙ্কটি কেটে যেতে পারে। ইমেইল থেকে আবার খুলুন অথবা একই প্রেরকের নতুন ইমেইলের আনসাবস্ক্রাইব লিঙ্ক ব্যবহার করুন।",
      brokenLinkTitle: "এই আনসাবস্ক্রাইব লিঙ্কটি কাজ করছে না",
      confirmBody: "{organization} আর {email}-এ {lists} পাঠাবে না।",
      confirmOptOutBody:
        "{organization} আর {email}-এ মার্কেটিং ইমেইল পাঠাবে না। অর্ডার বা আপনার অ্যাকাউন্ট সংক্রান্ত ইমেইল আসতে পারে।",
      confirmOptOutTitle: "{organization} থেকে আনসাবস্ক্রাইব করবেন?",
      confirmTitle: "{lists} থেকে আনসাবস্ক্রাইব করবেন?",
      noActiveListsBody:
        "এই ইমেইলটি যে তালিকায় পাঠানো হয়েছিল তা আর সক্রিয় নয়, তাই {organization} তা থেকে আর {email}-এ ইমেইল পাঠাবে না।",
      noActiveListsTitle: "আনসাবস্ক্রাইব করার মতো কোনো সক্রিয় তালিকা নেই",
      stoppedAllBody:
        "{organization} আর কখনো {email}-এ নিউজলেটার বা অফার পাঠাবে না। অর্ডার বা আপনার অ্যাকাউন্ট সংক্রান্ত ইমেইল আসতে পারে।",
      stoppedAllTitle: "আপনি {organization} থেকে আর মার্কেটিং ইমেইল পাবেন না",
      unsubscribeButton: "আনসাবস্ক্রাইব করুন",
      unsubscribedBody: "{organization} আর কখনো {email}-এ {lists} পাঠাবে না।",
      unsubscribedTitle: "আপনি আনসাবস্ক্রাইব করেছেন",
    },
  },
  fil: {
    common: {
      confirmFailed: "Hindi nakumpirma ang iyong subscription",
      listAnd: "{a} at {b}",
      listMore: "{shown} at {count} pa",
      managePreferences: "Pamahalaan ang mga kagustuhan",
      nothingChanged: "Walang nabago. Subukan muli sa ilang sandali.",
      pageDidntLoad: "Hindi nag-load ang pahinang ito",
      stopAllButton: "Ihinto ang lahat ng marketing email",
      stopAllPrompt:
        "Ayaw mo na ba ng kahit anong marketing email mula sa {organization}?",
      stopMarketingFailed: "Hindi naihinto ang mga marketing email",
      subscribeFailed: "Hindi nagtagumpay ang pag-subscribe",
      theseEmails: "ang mga email na ito",
      tryAgain: "Subukan muli",
      unsubscribeFailed: "Hindi nagtagumpay ang pag-unsubscribe",
    },
    confirm: {
      brokenLinkBody:
        "Nag-e-expire ang mga link ng kumpirmasyon pagkatapos ng {days} araw, at maaaring nag-expire na ito o naputol nang kopyahin. Mag-sign up muli o makipag-ugnayan sa nagpadala.",
      brokenLinkTitle: "Hindi gumagana ang link ng kumpirmasyong ito",
      confirmBody: "Magpapadala ang {organization} ng {list} sa {email}.",
      confirmButton: "Kumpirmahin ang subscription",
      confirmedBody: "Magpapadala ang {organization} ng {list} sa {email}.",
      confirmedTitle: "Naka-subscribe ka na sa {list}",
      confirmOptedOutNote:
        "Dati mong inihinto ang lahat ng marketing email mula sa {organization}. Ang pagkumpirma ay magpapatuloy lamang sa {list}; mananatiling naka-off ang ibang mga listahan.",
      confirmTitle: "Kumpirmahin ang iyong subscription sa {list}?",
      unsubscribedBody:
        "Hindi magpapadala ang {organization} ng {list} sa {email}. Maaari kang mag-subscribe muli sa iyong mga kagustuhan.",
      unsubscribedTitle: "Nag-unsubscribe ka sa {list}",
    },
    preferences: {
      brokenLinkBody:
        "Maaaring naputol ito nang kopyahin. Buksan ito muli mula sa email o gamitin ang link sa mas bagong email mula sa parehong nagpadala.",
      brokenLinkTitle: "Hindi gumagana ang link ng kagustuhang ito",
      intro: "Ang mga listahang ipinapadala ng {organization} sa {email}.",
      noListsIntro:
        "Walang ipinapadalang listahan ang {organization} sa {email}.",
      noListsOptedOutIntro:
        "Hindi na magpapadala ang {organization} ng mga newsletter o alok sa {email}.",
      noListsTitle: "Wala ka sa anumang listahan",
      noticeStopped: "Inihinto mo ang lahat ng marketing email.",
      noticeSubscribed: "Naka-subscribe ka sa {list}.",
      noticeUnsubscribed: "Nag-unsubscribe ka sa {list}.",
      optedOutIntro:
        "Hindi magpapadala ang {organization} ng mga newsletter o alok sa {email}. Mag-subscribe sa isang listahan upang iyon lamang ang matanggap muli.",
      optedOutTitle: "Inihinto mo ang lahat ng marketing email",
      rateLimitedBody:
        "Masyadong maraming pagbabago ang ipinadala. Maghintay ng ilang sandali at subukan muli.",
      rateLimitedTitle: "Maghintay sandali",
      statusPending: "Naghihintay ng kumpirmasyon",
      statusSubscribed: "Natatanggap mo ang mga ito",
      statusSubscribedNow: "Kaka-subscribe lang",
      statusUnsubscribed: "Hindi mo natatanggap ang mga ito",
      statusUnsubscribedNow: "Kaka-unsubscribe lang",
      subscribeAriaLabel: "Mag-subscribe sa {list}",
      subscribeButton: "Mag-subscribe",
      title: "Piliin ang gusto mong matanggap",
      unsubscribeAriaLabel: "Mag-unsubscribe sa {list}",
      unsubscribeButton: "Mag-unsubscribe",
    },
    signup: {
      blockedCatchAllError: "Maglagay ng wastong personal na email address.",
      blockedDisposableError: "Gumamit ng hindi pansamantalang email address.",
      blockedInvalidError:
        "Mukhang hindi wasto ang email address na iyon. Suriin ang typo at subukan muli.",
      blockedNoMxError:
        "Mukhang hindi tumatanggap ng mail ang domain na iyon. Suriin ang typo at subukan muli.",
      blockedRoleError:
        "Hindi tinatanggap ang mga nakabahagi o team email (tulad ng info@ o support@). Gumamit ng personal na email address.",
      blockedUnknownError:
        "Hindi ma-verify ang email address na iyon. Suriin ang typo at subukan muli.",
      captchaFailedError:
        "Hindi namin ma-verify ang iyong pagsusumite. Pakisubukan muli.",
      defaultButtonLabel: "Mag-subscribe",
      defaultSuccessDouble:
        "Suriin ang iyong email upang kumpirmahin ang iyong subscription.",
      defaultSuccessSingle: "Naka-subscribe ka na.",
      emailLabel: "Email address",
      emailPlaceholder: "ikaw@example.com",
      honeypotLabel: "Iwang blangko ang field na ito",
      invalidEmailError:
        "Maglagay ng email address tulad ng pangalan@example.com.",
      notFoundBody: "Hindi available ang pahinang ito ng pag-sign up.",
      notFoundTitle: "Hindi nahanap ang pahina ng pag-sign up",
      rateLimitedBody:
        "Masyadong maraming pagsubok. Subukan muli sa ilang sandali.",
      rateLimitedTitle: "Maghinay-hinay muna",
      spamHint:
        "Hindi makita ang email? Tingnan ang iyong spam o junk folder. Nag-e-expire ang mga link ng kumpirmasyon pagkatapos ng {days} araw.",
      submittedTabTitle: "Isinumite —",
      submittedTitleDouble: "Suriin ang iyong email",
      submittedTitleSingle: "Naka-subscribe ka na",
      typoDidYouMean: "Ang ibig mo bang sabihin ay {email}?",
      typoKeep: "Panatilihin",
      typoUpdatedTo: "Na-update sa {email}.",
      typoUseDomain: "Gamitin ang {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Maaaring naputol ito nang kopyahin. Buksan ito muli mula sa email o gamitin ang link sa pag-unsubscribe sa mas bagong email mula sa parehong nagpadala.",
      brokenLinkTitle: "Hindi gumagana ang link sa pag-unsubscribe na ito",
      confirmBody:
        "Hihinto na ang {organization} sa pagpapadala ng {lists} sa {email}.",
      confirmOptOutBody:
        "Hihinto na ang {organization} sa pagpapadala ng mga marketing email sa {email}. Maaari ka pa ring makatanggap ng mga email tungkol sa order o sa iyong account.",
      confirmOptOutTitle: "Mag-unsubscribe mula sa {organization}?",
      confirmTitle: "Mag-unsubscribe mula sa {lists}?",
      noActiveListsBody:
        "Hindi na aktibo ang listahang pinadalhan ng email na ito, kaya hindi na magpapadala ang {organization} ng mga email mula rito sa {email}.",
      noActiveListsTitle: "Walang aktibong listahan na maaaring i-unsubscribe",
      stoppedAllBody:
        "Hindi na magpapadala ang {organization} ng mga newsletter o alok sa {email}. Maaari ka pa ring makatanggap ng mga email tungkol sa order o sa iyong account.",
      stoppedAllTitle:
        "Hindi ka na makakatanggap ng marketing email mula sa {organization}",
      unsubscribeButton: "Mag-unsubscribe",
      unsubscribedBody:
        "Hindi na magpapadala ang {organization} ng {lists} sa {email}.",
      unsubscribedTitle: "Nag-unsubscribe ka na",
    },
  },
  hi: {
    common: {
      confirmFailed: "आपकी सदस्यता की पुष्टि नहीं हो सकी",
      listAnd: "{a} और {b}",
      listMore: "{shown} और {count} अन्य",
      managePreferences: "प्राथमिकताएँ प्रबंधित करें",
      nothingChanged: "कुछ भी बदला नहीं गया। कृपया थोड़ी देर बाद फिर प्रयास करें।",
      pageDidntLoad: "यह पृष्ठ लोड नहीं हो सका",
      stopAllButton: "सभी मार्केटिंग ईमेल बंद करें",
      stopAllPrompt: "क्या आप {organization} से कोई भी मार्केटिंग ईमेल नहीं चाहते?",
      stopMarketingFailed: "मार्केटिंग ईमेल बंद नहीं हो सके",
      subscribeFailed: "सदस्यता नहीं ली जा सकी",
      theseEmails: "ये ईमेल",
      tryAgain: "पुनः प्रयास करें",
      unsubscribeFailed: "सदस्यता समाप्त नहीं हो सकी",
    },
    confirm: {
      brokenLinkBody:
        "पुष्टि लिंक {days} दिनों बाद समाप्त हो जाते हैं, और हो सकता है यह लिंक समाप्त हो गया हो या कॉपी करते समय कट गया हो। यदि आप जुड़ना चाहते हैं तो पुनः साइन अप करें या प्रेषक से संपर्क करें।",
      brokenLinkTitle: "यह पुष्टि लिंक काम नहीं कर रहा है",
      confirmBody: "{organization} आपके पते {email} पर {list} भेजेगा।",
      confirmButton: "सदस्यता की पुष्टि करें",
      confirmedBody: "{organization} आपके पते {email} पर {list} भेजेगा।",
      confirmedTitle: "आप {list} के सदस्य बन गए हैं",
      confirmOptedOutNote:
        "आपने पहले {organization} के सभी मार्केटिंग ईमेल बंद कर दिए थे। पुष्टि करने से केवल {list} फिर से शुरू होगी; अन्य सूचियाँ बंद रहेंगी।",
      confirmTitle: "क्या आप {list} की सदस्यता की पुष्टि करते हैं?",
      unsubscribedBody:
        "{organization} आपके पते {email} पर {list} नहीं भेजेगा। आप अपनी प्राथमिकताओं में पुनः सदस्यता ले सकते हैं।",
      unsubscribedTitle: "आपने {list} की सदस्यता समाप्त कर दी है",
    },
    preferences: {
      brokenLinkBody:
        "हो सकता है कॉपी करते समय यह लिंक कट गया हो। इसे ईमेल से फिर खोलें या उसी प्रेषक के किसी नए ईमेल का लिंक उपयोग करें।",
      brokenLinkTitle: "यह प्राथमिकता लिंक काम नहीं कर रहा है",
      intro: "वे सूचियाँ जो {organization} आपके पते {email} पर भेजता है।",
      noListsIntro: "{organization} आपके पते {email} पर कोई सूची नहीं भेजता।",
      noListsOptedOutIntro:
        "{organization} अब {email} पर न्यूज़लेटर या ऑफ़र नहीं भेजेगा।",
      noListsTitle: "आप किसी भी सूची में नहीं हैं",
      noticeStopped: "आपने सभी मार्केटिंग ईमेल बंद कर दिए हैं।",
      noticeSubscribed: "आपने {list} की सदस्यता ले ली है।",
      noticeUnsubscribed: "आपने {list} की सदस्यता समाप्त कर दी है।",
      optedOutIntro:
        "{organization} {email} पर न्यूज़लेटर या ऑफ़र नहीं भेजेगा। केवल किसी एक सूची को फिर पाने के लिए उसकी सदस्यता लें।",
      optedOutTitle: "आपने सभी मार्केटिंग ईमेल बंद कर दिए हैं",
      rateLimitedBody:
        "बहुत अधिक परिवर्तन सबमिट किए गए हैं। एक क्षण प्रतीक्षा करें और फिर प्रयास करें।",
      rateLimitedTitle: "कृपया थोड़ा प्रतीक्षा करें",
      statusPending: "पुष्टि की प्रतीक्षा में",
      statusSubscribed: "आपको ये ईमेल मिलते हैं",
      statusSubscribedNow: "अभी सदस्यता ली गई",
      statusUnsubscribed: "आपको ये ईमेल नहीं मिलते",
      statusUnsubscribedNow: "अभी सदस्यता समाप्त की गई",
      subscribeAriaLabel: "{list} की सदस्यता लें",
      subscribeButton: "सदस्यता लें",
      title: "चुनें कि आप क्या प्राप्त करना चाहते हैं",
      unsubscribeAriaLabel: "{list} की सदस्यता समाप्त करें",
      unsubscribeButton: "सदस्यता समाप्त करें",
    },
    signup: {
      blockedCatchAllError: "कृपया एक मान्य व्यक्तिगत ईमेल पता दर्ज करें।",
      blockedDisposableError: "कृपया अस्थायी के बजाय नियमित ईमेल पता उपयोग करें।",
      blockedInvalidError:
        "यह ईमेल पता मान्य नहीं लगता। वर्तनी जांचें और पुनः प्रयास करें।",
      blockedNoMxError:
        "यह ईमेल डोमेन मेल स्वीकार नहीं करता प्रतीत होता है। वर्तनी जांचें और पुनः प्रयास करें।",
      blockedRoleError:
        "साझा या टीम ईमेल पते (जैसे info@ या support@) स्वीकार नहीं किए जाते। कृपया व्यक्तिगत ईमेल पता उपयोग करें।",
      blockedUnknownError:
        "इस ईमेल पते का सत्यापन नहीं हो सका। वर्तनी जांचें और पुनः प्रयास करें।",
      captchaFailedError: "हम आपके सबमिशन की पुष्टि नहीं कर सके। कृपया पुनः प्रयास करें।",
      defaultButtonLabel: "सदस्यता लें",
      defaultSuccessDouble: "अपनी सदस्यता की पुष्टि करने के लिए अपना ईमेल जांचें।",
      defaultSuccessSingle: "आपकी सदस्यता शुरू हो गई है।",
      emailLabel: "ईमेल पता",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "इस फ़ील्ड को खाली छोड़ दें",
      invalidEmailError: "name@example.com जैसा मान्य ईमेल पता दर्ज करें।",
      notFoundBody: "यह साइन अप पृष्ठ उपलब्ध नहीं है।",
      notFoundTitle: "साइन अप पृष्ठ नहीं मिला",
      rateLimitedBody: "बहुत अधिक प्रयास किए गए। कृपया थोड़ी देर बाद पुनः प्रयास करें।",
      rateLimitedTitle: "कृपया थोड़ा रुकें",
      spamHint:
        "ईमेल नहीं दिख रहा? कृपया अपना स्पैम या जंक फ़ोल्डर जांचें। पुष्टि लिंक {days} दिनों में समाप्त हो जाते हैं।",
      submittedTabTitle: "सबमिट किया गया —",
      submittedTitleDouble: "अपना ईमेल जांचें",
      submittedTitleSingle: "आपकी सदस्यता शुरू हो गई है",
      typoDidYouMean: "क्या आपका आशय {email} था?",
      typoKeep: "यही रखें",
      typoUpdatedTo: "{email} पर अपडेट किया गया।",
      typoUseDomain: "{domain} उपयोग करें",
    },
    unsubscribe: {
      brokenLinkBody:
        "हो सकता है कॉपी करते समय यह लिंक कट गया हो। इसे ईमेल से फिर खोलें या उसी प्रेषक के नए ईमेल में दिए गए सदस्यता समाप्ति लिंक का उपयोग करें।",
      brokenLinkTitle: "यह सदस्यता समाप्ति लिंक काम नहीं कर रहा है",
      confirmBody: "{organization} अब {email} पर {lists} नहीं भेजेगा।",
      confirmOptOutBody:
        "{organization} अब {email} पर मार्केटिंग ईमेल नहीं भेजेगा। ऑर्डर या आपके खाते से जुड़े ईमेल फिर भी आ सकते हैं।",
      confirmOptOutTitle: "{organization} से सदस्यता समाप्त करें?",
      confirmTitle: "{lists} से सदस्यता समाप्त करें?",
      noActiveListsBody:
        "जिस सूची पर यह ईमेल भेजा गया था वह अब सक्रिय नहीं है, इसलिए {organization} उससे {email} पर फिर ईमेल नहीं भेजेगा।",
      noActiveListsTitle: "सदस्यता समाप्त करने के लिए कोई सक्रिय सूची नहीं है",
      stoppedAllBody:
        "{organization} अब {email} पर न्यूज़लेटर या ऑफ़र नहीं भेजेगा। ऑर्डर या आपके खाते से जुड़े ईमेल फिर भी आ सकते हैं।",
      stoppedAllTitle: "आपको {organization} से मार्केटिंग ईमेल नहीं मिलेंगे",
      unsubscribeButton: "सदस्यता समाप्त करें",
      unsubscribedBody: "{organization} अब {email} पर {lists} नहीं भेजेगा।",
      unsubscribedTitle: "आपकी सदस्यता समाप्त हो गई है",
    },
  },
  id: {
    common: {
      confirmFailed: "Konfirmasi langganan Anda gagal",
      listAnd: "{a} dan {b}",
      listMore: "{shown} dan {count} lainnya",
      managePreferences: "Kelola preferensi",
      nothingChanged: "Tidak ada yang berubah. Coba lagi sebentar lagi.",
      pageDidntLoad: "Halaman ini gagal dimuat",
      stopAllButton: "Hentikan semua email pemasaran",
      stopAllPrompt:
        "Tidak ingin menerima email pemasaran apa pun dari {organization}?",
      stopMarketingFailed: "Gagal menghentikan email pemasaran",
      subscribeFailed: "Gagal berlangganan",
      theseEmails: "email ini",
      tryAgain: "Coba lagi",
      unsubscribeFailed: "Gagal berhenti berlangganan",
    },
    confirm: {
      brokenLinkBody:
        "Tautan konfirmasi kedaluwarsa setelah {days} hari, dan tautan ini mungkin sudah kedaluwarsa atau terpotong saat disalin. Daftar lagi atau hubungi pengirim jika Anda masih ingin bergabung.",
      brokenLinkTitle: "Tautan konfirmasi ini tidak berfungsi",
      confirmBody: "{organization} akan mengirim {list} ke {email}.",
      confirmButton: "Konfirmasi langganan",
      confirmedBody: "{organization} akan mengirim {list} ke {email}.",
      confirmedTitle: "Anda telah berlangganan {list}",
      confirmOptedOutNote:
        "Anda sebelumnya menghentikan semua email pemasaran dari {organization}. Konfirmasi hanya mengaktifkan kembali {list}; daftar lainnya tetap nonaktif.",
      confirmTitle: "Konfirmasi langganan Anda ke {list}?",
      unsubscribedBody:
        "{organization} tidak akan mengirim {list} ke {email}. Anda dapat berlangganan lagi di preferensi Anda.",
      unsubscribedTitle: "Anda berhenti berlangganan dari {list}",
    },
    preferences: {
      brokenLinkBody:
        "Mungkin terpotong saat disalin. Buka kembali dari email atau gunakan tautan di email yang lebih baru dari pengirim yang sama.",
      brokenLinkTitle: "Tautan preferensi ini tidak berfungsi",
      intro: "Daftar yang dikirim {organization} ke {email}.",
      noListsIntro: "{organization} tidak mengirim daftar apa pun ke {email}.",
      noListsOptedOutIntro:
        "{organization} tidak akan mengirim buletin atau penawaran lagi ke {email}.",
      noListsTitle: "Anda tidak berada di daftar mana pun",
      noticeStopped: "Anda telah menghentikan semua email pemasaran.",
      noticeSubscribed: "Anda berlangganan {list}.",
      noticeUnsubscribed: "Anda berhenti berlangganan dari {list}.",
      optedOutIntro:
        "{organization} tidak akan mengirim buletin atau penawaran ke {email}. Berlangganan suatu daftar untuk menerima daftar itu saja.",
      optedOutTitle: "Anda telah menghentikan semua email pemasaran",
      rateLimitedBody:
        "Terlalu banyak perubahan dikirim. Tunggu sebentar, lalu coba lagi.",
      rateLimitedTitle: "Tunggu sebentar",
      statusPending: "Menunggu konfirmasi",
      statusSubscribed: "Anda menerima ini",
      statusSubscribedNow: "Baru saja berlangganan",
      statusUnsubscribed: "Anda tidak menerima ini",
      statusUnsubscribedNow: "Baru saja berhenti berlangganan",
      subscribeAriaLabel: "Berlangganan {list}",
      subscribeButton: "Berlangganan",
      title: "Pilih yang ingin Anda terima",
      unsubscribeAriaLabel: "Berhenti berlangganan {list}",
      unsubscribeButton: "Berhenti",
    },
    signup: {
      blockedCatchAllError: "Masukkan alamat email pribadi yang valid.",
      blockedDisposableError:
        "Gunakan alamat email permanen, bukan sekali pakai.",
      blockedInvalidError:
        "Alamat email tersebut tampaknya tidak valid. Periksa salah ketik lalu coba lagi.",
      blockedNoMxError:
        "Domain email tersebut tampaknya tidak menerima surat. Periksa salah ketik lalu coba lagi.",
      blockedRoleError:
        "Alamat email bersama atau tim (seperti info@ atau support@) tidak diterima. Gunakan alamat email pribadi.",
      blockedUnknownError:
        "Alamat email tersebut tidak dapat diverifikasi. Periksa salah ketik lalu coba lagi.",
      captchaFailedError:
        "Kami tidak dapat memverifikasi pengiriman Anda. Silakan coba lagi.",
      defaultButtonLabel: "Berlangganan",
      defaultSuccessDouble: "Periksa email Anda untuk mengonfirmasi langganan.",
      defaultSuccessSingle: "Anda telah berlangganan.",
      emailLabel: "Alamat email",
      emailPlaceholder: "anda@example.com",
      honeypotLabel: "Kosongkan kolom ini",
      invalidEmailError: "Masukkan alamat email seperti nama@example.com.",
      notFoundBody: "Halaman pendaftaran ini tidak tersedia.",
      notFoundTitle: "Halaman pendaftaran tidak ditemukan",
      rateLimitedBody:
        "Terlalu banyak percobaan. Silakan coba lagi sebentar lagi.",
      rateLimitedTitle: "Tunggu sebentar",
      spamHint:
        "Tidak melihat email? Periksa folder spam atau junk Anda. Tautan konfirmasi kedaluwarsa setelah {days} hari.",
      submittedTabTitle: "Terkirim —",
      submittedTitleDouble: "Periksa email Anda",
      submittedTitleSingle: "Anda telah berlangganan",
      typoDidYouMean: "Apakah maksud Anda {email}?",
      typoKeep: "Pertahankan",
      typoUpdatedTo: "Diperbarui ke {email}.",
      typoUseDomain: "Gunakan {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Mungkin terpotong saat disalin. Buka kembali dari email atau gunakan tautan berhenti berlangganan di email yang lebih baru dari pengirim yang sama.",
      brokenLinkTitle: "Tautan berhenti berlangganan ini tidak berfungsi",
      confirmBody: "{organization} akan berhenti mengirim {lists} ke {email}.",
      confirmOptOutBody:
        "{organization} akan berhenti mengirim email pemasaran ke {email}. Email terkait pesanan atau akun Anda mungkin tetap masuk.",
      confirmOptOutTitle: "Berhenti berlangganan dari {organization}?",
      confirmTitle: "Berhenti berlangganan dari {lists}?",
      noActiveListsBody:
        "Daftar tujuan email ini sudah tidak aktif lagi, sehingga {organization} tidak akan mengirim email darinya ke {email} lagi.",
      noActiveListsTitle: "Tidak ada daftar aktif untuk berhenti berlangganan",
      stoppedAllBody:
        "{organization} tidak akan mengirim buletin atau penawaran lagi ke {email}. Email terkait pesanan atau akun Anda mungkin tetap masuk.",
      stoppedAllTitle:
        "Anda tidak akan menerima email pemasaran dari {organization}",
      unsubscribeButton: "Berhenti berlangganan",
      unsubscribedBody:
        "{organization} tidak akan mengirim {lists} ke {email} lagi.",
      unsubscribedTitle: "Anda telah berhenti berlangganan",
    },
  },
  ja: {
    common: {
      confirmFailed: "登録の確認に失敗しました",
      listAnd: "{a}・{b}",
      listMore: "{shown}ほか{count}件",
      managePreferences: "配信設定を管理",
      nothingChanged:
        "変更は保存されませんでした。しばらくしてからもう一度お試しください。",
      pageDidntLoad: "ページを読み込めませんでした",
      stopAllButton: "すべてのマーケティングメールを停止",
      stopAllPrompt:
        "{organization}からのマーケティングメールをすべて停止しますか？",
      stopMarketingFailed: "マーケティングメールの停止に失敗しました",
      subscribeFailed: "登録に失敗しました",
      theseEmails: "これらのメール",
      tryAgain: "もう一度試す",
      unsubscribeFailed: "配信停止に失敗しました",
    },
    confirm: {
      brokenLinkBody:
        "確認リンクの有効期限は{days}日間です。期限切れか、コピー時に途切れた可能性があります。登録をご希望の場合は再度お申し込みいただくか、送信元にお問い合わせください。",
      brokenLinkTitle: "この確認リンクは無効です",
      confirmBody: "{organization}から{email}宛てに「{list}」を配信します。",
      confirmButton: "登録を確認する",
      confirmedBody: "{organization}から{email}宛てに「{list}」を配信します。",
      confirmedTitle: "「{list}」への登録が完了しました",
      confirmOptedOutNote:
        "以前、{organization}からのすべてのマーケティングメールを停止されています。確認すると「{list}」のみ配信が再開され、他のリストは停止のまま維持されます。",
      confirmTitle: "「{list}」への登録を確認しますか？",
      unsubscribedBody:
        "{organization}から{email}宛てに「{list}」は配信されません。配信設定からいつでも再登録できます。",
      unsubscribedTitle: "「{list}」の配信を停止しました",
    },
    preferences: {
      brokenLinkBody:
        "コピー時にリンクが途切れた可能性があります。メールから再度開くか、同じ送信元からの新しいメール内のリンクをご利用ください。",
      brokenLinkTitle: "この配信設定リンクは無効です",
      intro: "{organization}が{email}宛てに配信しているリスト一覧です。",
      noListsIntro:
        "{organization}から{email}宛てに配信しているリストはありません。",
      noListsOptedOutIntro:
        "{organization}から{email}宛てにニュースレターやお知らせは配信されません。",
      noListsTitle: "登録されているリストはありません",
      noticeStopped: "すべてのマーケティングメールを停止しました。",
      noticeSubscribed: "「{list}」に登録しました。",
      noticeUnsubscribed: "「{list}」の配信を停止しました。",
      optedOutIntro:
        "{organization}から{email}宛てにニュースレターやお知らせは配信されません。リストに登録すると、そのリストのみ配信が再開されます。",
      optedOutTitle: "すべてのマーケティングメールを停止しています",
      rateLimitedBody:
        "短時間に多くの変更が行われました。少し待ってからもう一度お試しください。",
      rateLimitedTitle: "しばらくお待ちください",
      statusPending: "確認待ち",
      statusSubscribed: "受信中",
      statusSubscribedNow: "今すぐ登録しました",
      statusUnsubscribed: "停止中",
      statusUnsubscribedNow: "今すぐ停止しました",
      subscribeAriaLabel: "{list}に登録",
      subscribeButton: "登録",
      title: "受信するメールを選択",
      unsubscribeAriaLabel: "{list}を配信停止",
      unsubscribeButton: "配信停止",
    },
    signup: {
      blockedCatchAllError: "有効な個人のメールアドレスを入力してください。",
      blockedDisposableError:
        "使い捨てではないメールアドレスを使用してください。",
      blockedInvalidError:
        "このメールアドレスは無効のようです。入力内容をご確認のうえもう一度お試しください。",
      blockedNoMxError:
        "このメールドメインは受信できないようです。入力内容をご確認のうえもう一度お試しください。",
      blockedRoleError:
        "共有・代表アドレス（info@やsupport@など）は利用できません。個人のメールアドレスをご入力ください。",
      blockedUnknownError:
        "このメールアドレスを確認できませんでした。入力内容をご確認のうえもう一度お試しください。",
      captchaFailedError:
        "送信を確認できませんでした。もう一度お試しください。",
      defaultButtonLabel: "登録する",
      defaultSuccessDouble:
        "確認メールを送信しました。メールをご確認のうえ登録を完了してください。",
      defaultSuccessSingle: "登録が完了しました。",
      emailLabel: "メールアドレス",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "この欄は空のままにしてください",
      invalidEmailError:
        "name@example.comの形式でメールアドレスを入力してください。",
      notFoundBody: "この登録ページは現在利用できません。",
      notFoundTitle: "登録ページが見つかりません",
      rateLimitedBody:
        "試行回数が多すぎます。しばらくしてからもう一度お試しください。",
      rateLimitedTitle: "少し時間を置いてお試しください",
      spamHint:
        "メールが届かない場合は迷惑メールフォルダをご確認ください。確認リンクの有効期限は{days}日間です。",
      submittedTabTitle: "送信完了 —",
      submittedTitleDouble: "メールをご確認ください",
      submittedTitleSingle: "登録が完了しました",
      typoDidYouMean: "もしかして {email} ですか？",
      typoKeep: "このままにする",
      typoUpdatedTo: "{email} に変更しました。",
      typoUseDomain: "{domain} を使用",
    },
    unsubscribe: {
      brokenLinkBody:
        "コピー時にリンクが途切れた可能性があります。メールから再度開くか、同じ送信元からの新しいメール内の配信停止リンクをご利用ください。",
      brokenLinkTitle: "この配信停止リンクは無効です",
      confirmBody:
        "{organization}は{email}宛ての「{lists}」の配信を停止します。",
      confirmOptOutBody:
        "{organization}は{email}宛てのマーケティングメールの配信を停止します。ご注文やアカウントに関する重要なメールは引き続き届く場合があります。",
      confirmOptOutTitle: "{organization}のメール配信を停止しますか？",
      confirmTitle: "「{lists}」の配信を停止しますか？",
      noActiveListsBody:
        "このメールが送信されたリストは現在無効になっているため、{organization}から{email}宛てにこのリストのメールが送られることはありません。",
      noActiveListsTitle: "配信停止対象の有効なリストがありません",
      stoppedAllBody:
        "{organization}から{email}宛てにニュースレターやお知らせは配信されません。ご注文やアカウントに関する重要なメールは引き続き届く場合があります。",
      stoppedAllTitle: "{organization}からのマーケティングメールを停止しました",
      unsubscribeButton: "配信停止",
      unsubscribedBody:
        "{organization}から{email}宛ての「{lists}」は今後配信されません。",
      unsubscribedTitle: "配信を停止しました",
    },
  },
  ko: {
    common: {
      confirmFailed: "구독 확인에 실패했습니다",
      listAnd: "{a} 및 {b}",
      listMore: "{shown} 외 {count}개",
      managePreferences: "수신 설정 관리",
      nothingChanged: "변경된 내용이 없습니다. 잠시 후 다시 시도해 주세요.",
      pageDidntLoad: "페이지를 불러오지 못했습니다",
      stopAllButton: "모든 마케팅 이메일 중지",
      stopAllPrompt:
        "{organization}의 모든 마케팅 이메일을 받지 않으시겠습니까?",
      stopMarketingFailed: "마케팅 이메일 중지에 실패했습니다",
      subscribeFailed: "구독에 실패했습니다",
      theseEmails: "이 이메일",
      tryAgain: "다시 시도",
      unsubscribeFailed: "수신 거부에 실패했습니다",
    },
    confirm: {
      brokenLinkBody:
        "확인 링크는 {days}일 후 만료됩니다. 링크가 만료되었거나 복사 중 잘렸을 수 있습니다. 다시 신청하거나 발신자에게 문의해 주세요.",
      brokenLinkTitle: "이 확인 링크는 사용할 수 없습니다",
      confirmBody:
        "{organization}에서 {email} 주소로 {list} 이메일을 발송합니다.",
      confirmButton: "구독 확인",
      confirmedBody:
        "{organization}에서 {email} 주소로 {list} 이메일을 발송합니다.",
      confirmedTitle: "{list} 구독이 완료되었습니다",
      confirmOptedOutNote:
        "이전에 {organization}의 모든 마케팅 이메일을 중지하셨습니다. 확인하면 {list}만 다시 수신되며 다른 목록은 꺼진 상태로 유지됩니다.",
      confirmTitle: "{list} 구독을 확인하시겠습니까?",
      unsubscribedBody:
        "{organization}에서 {email} 주소로 {list} 이메일을 보내지 않습니다. 수신 설정에서 언제든 다시 구독할 수 있습니다.",
      unsubscribedTitle: "{list} 구독이 해지되었습니다",
    },
    preferences: {
      brokenLinkBody:
        "복사하는 과정에서 링크가 잘렸을 수 있습니다. 이메일에서 다시 열거나 같은 발신자의 최근 이메일 링크를 사용해 주세요.",
      brokenLinkTitle: "이 수신 설정 링크는 사용할 수 없습니다",
      intro: "{organization}에서 {email} 주소로 발송하는 목록입니다.",
      noListsIntro:
        "{organization}에서 {email} 주소로 발송하는 목록이 없습니다.",
      noListsOptedOutIntro:
        "{organization}에서 {email} 주소로 더 이상 뉴스레터나 프로모션을 보내지 않습니다.",
      noListsTitle: "등록된 목록이 없습니다",
      noticeStopped: "모든 마케팅 이메일을 중지했습니다.",
      noticeSubscribed: "{list} 구독을 시작했습니다.",
      noticeUnsubscribed: "{list} 구독을 해지했습니다.",
      optedOutIntro:
        "{organization}에서 {email} 주소로 뉴스레터나 프로모션을 보내지 않습니다. 특정 목록을 구독하면 해당 목록만 다시 수신됩니다.",
      optedOutTitle: "모든 마케팅 이메일을 중지했습니다",
      rateLimitedBody:
        "너무 많은 변경 요청이 전송되었습니다. 잠시 기다린 후 다시 시도해 주세요.",
      rateLimitedTitle: "잠시만 기다려 주세요",
      statusPending: "확인 대기 중",
      statusSubscribed: "수신 중",
      statusSubscribedNow: "방금 구독함",
      statusUnsubscribed: "수신 안 함",
      statusUnsubscribedNow: "방금 해지함",
      subscribeAriaLabel: "{list} 구독",
      subscribeButton: "구독",
      title: "수신할 이메일 선택",
      unsubscribeAriaLabel: "{list} 구독 해지",
      unsubscribeButton: "구독 해지",
    },
    signup: {
      blockedCatchAllError: "유효한 개인 이메일 주소를 입력해 주세요.",
      blockedDisposableError: "일회용이 아닌 이메일 주소를 사용해 주세요.",
      blockedInvalidError:
        "유효하지 않은 이메일 주소로 보입니다. 오타를 확인하고 다시 시도해 주세요.",
      blockedNoMxError:
        "메일을 수신할 수 없는 도메인입니다. 오타를 확인하고 다시 시도해 주세요.",
      blockedRoleError:
        "공용 또는 팀 주소(info@, support@ 등)는 사용할 수 없습니다. 개인 이메일 주소를 입력해 주세요.",
      blockedUnknownError:
        "이메일 주소를 확인할 수 없었습니다. 오타를 확인하고 다시 시도해 주세요.",
      captchaFailedError: "제출을 확인할 수 없었습니다. 다시 시도해 주세요.",
      defaultButtonLabel: "구독하기",
      defaultSuccessDouble: "이메일을 확인하여 구독을 완료해 주세요.",
      defaultSuccessSingle: "구독이 완료되었습니다.",
      emailLabel: "이메일 주소",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "이 입력란은 비워 두세요",
      invalidEmailError: "name@example.com 형식의 이메일 주소를 입력해 주세요.",
      notFoundBody: "이 가입 페이지를 사용할 수 없습니다.",
      notFoundTitle: "가입 페이지를 찾을 수 없습니다",
      rateLimitedBody: "시도 횟수가 너무 많습니다. 잠시 후 다시 시도해 주세요.",
      rateLimitedTitle: "잠시 후 다시 시도해 주세요",
      spamHint:
        "이메일이 보이지 않나요? 스팸함을 확인해 주세요. 확인 링크는 {days}일 후 만료됩니다.",
      submittedTabTitle: "제출됨 —",
      submittedTitleDouble: "이메일을 확인해 주세요",
      submittedTitleSingle: "구독이 완료되었습니다",
      typoDidYouMean: "{email} 주소를 입력하려 하셨나요?",
      typoKeep: "유지",
      typoUpdatedTo: "{email}(으)로 변경되었습니다.",
      typoUseDomain: "{domain} 사용",
    },
    unsubscribe: {
      brokenLinkBody:
        "복사하는 과정에서 링크가 잘렸을 수 있습니다. 이메일에서 다시 열거나 같은 발신자의 최근 이메일에 있는 수신 거부 링크를 사용해 주세요.",
      brokenLinkTitle: "이 수신 거부 링크는 사용할 수 없습니다",
      confirmBody:
        "{organization}에서 {email} 주소로의 {lists} 발송을 중지합니다.",
      confirmOptOutBody:
        "{organization}에서 {email} 주소로의 마케팅 이메일 발송을 중지합니다. 주문이나 계정 관련 안내 이메일은 계속 발송될 수 있습니다.",
      confirmOptOutTitle: "{organization} 수신을 거부하시겠습니까?",
      confirmTitle: "{lists} 수신을 거부하시겠습니까?",
      noActiveListsBody:
        "이 이메일이 발송된 목록은 더 이상 활성 상태가 아니므로 {organization}에서 해당 목록의 이메일을 {email} 주소로 다시 보내지 않습니다.",
      noActiveListsTitle: "수신 거부할 활성 목록이 없습니다",
      stoppedAllBody:
        "{organization}에서 {email} 주소로 더 이상 뉴스레터나 프로모션을 보내지 않습니다. 주문이나 계정 관련 안내 이메일은 계속 발송될 수 있습니다.",
      stoppedAllTitle: "{organization}의 마케팅 이메일을 더 이상 받지 않습니다",
      unsubscribeButton: "수신 거부",
      unsubscribedBody:
        "{organization}에서 {email} 주소로 더 이상 {lists} 이메일을 보내지 않습니다.",
      unsubscribedTitle: "수신 거부가 완료되었습니다",
    },
  },
  mr: {
    common: {
      confirmFailed: "तुमच्या सदस्यतेची पुष्टी होऊ शकली नाही",
      listAnd: "{a} आणि {b}",
      listMore: "{shown} आणि आणखी {count}",
      managePreferences: "प्राधान्ये व्यवस्थापित करा",
      nothingChanged: "काहीही बदलले नाही. थोड्या वेळाने पुन्हा प्रयत्न करा.",
      pageDidntLoad: "हे पृष्ठ लोड झाले नाही",
      stopAllButton: "सर्व मार्केटिंग ईमेल थांबवा",
      stopAllPrompt: "तुम्हाला {organization} कडून कोणतेही मार्केटिंग ईमेल नको आहेत का?",
      stopMarketingFailed: "मार्केटिंग ईमेल थांबवता आले नाहीत",
      subscribeFailed: "सदस्यता घेता आली नाही",
      theseEmails: "हे ईमेल",
      tryAgain: "पुन्हा प्रयत्न करा",
      unsubscribeFailed: "सदस्यता रद्द करता आली नाही",
    },
    confirm: {
      brokenLinkBody:
        "पुष्टी दुवे {days} दिवसांनंतर कालबाह्य होतात, आणि हा दुवा कालबाह्य झाला असावा किंवा कॉपी करताना कापला गेला असावा. पुन्हा साइन अप करा किंवा पाठवणाऱ्याशी संपर्क साधा.",
      brokenLinkTitle: "हा पुष्टी दुवा काम करत नाही",
      confirmBody: "{organization} तुमच्या {email} या पत्त्यावर {list} पाठवेल.",
      confirmButton: "सदस्यता निश्चित करा",
      confirmedBody: "{organization} तुमच्या {email} या पत्त्यावर {list} पाठवेल.",
      confirmedTitle: "तुम्ही {list} चे सदस्य झाला आहात",
      confirmOptedOutNote:
        "तुम्ही पूर्वी {organization} चे सर्व मार्केटिंग ईमेल थांबवले होते. पुष्टी केल्याने केवळ {list} पुन्हा सुरू होईल; इतर याद्या बंद राहतील.",
      confirmTitle: "{list} च्या सदस्यतेची पुष्टी करायची का?",
      unsubscribedBody:
        "{organization} तुमच्या {email} पत्त्यावर {list} पाठवणार नाही. तुम्ही प्राधान्यांमध्ये पुन्हा सदस्यता घेऊ शकता.",
      unsubscribedTitle: "तुम्ही {list} ची सदस्यता रद्द केली आहे",
    },
    preferences: {
      brokenLinkBody:
        "कॉपी करताना दुवा कापला गेला असावा. ईमेलमधून पुन्हा उघडा किंवा त्याच पाठवणाऱ्याच्या नवीन ईमेलमधील दुवा वापरा.",
      brokenLinkTitle: "हा प्राधान्य दुवा काम करत नाही",
      intro: "{organization} तुमच्या {email} पत्त्यावर पाठवत असलेल्या याद्या.",
      noListsIntro:
        "{organization} तुमच्या {email} पत्त्यावर कोणतीही यादी पाठवत नाही.",
      noListsOptedOutIntro:
        "{organization} यापुढे {email} वर वृत्तपत्रे किंवा ऑफर पाठवणार नाही.",
      noListsTitle: "तुम्ही कोणत्याही यादीत नाही",
      noticeStopped: "तुम्ही सर्व मार्केटिंग ईमेल थांबवले आहेत.",
      noticeSubscribed: "तुम्ही {list} चे सदस्य झाला आहात.",
      noticeUnsubscribed: "तुम्ही {list} ची सदस्यता रद्द केली आहे.",
      optedOutIntro:
        "{organization} {email} वर वृत्तपत्रे किंवा ऑफर पाठवणार नाही. केवळ तीच यादी पुन्हा मिळवण्यासाठी त्या यादीची सदस्यता घ्या.",
      optedOutTitle: "तुम्ही सर्व मार्केटिंग ईमेल थांबवले आहेत",
      rateLimitedBody:
        "खूप जास्त बदल पाठवले गेले आहेत. क्षणभर थांबा आणि पुन्हा प्रयत्न करा.",
      rateLimitedTitle: "क्षणभर थांबा",
      statusPending: "पुष्टीच्या प्रतीक्षेत",
      statusSubscribed: "तुम्हाला हे मिळतात",
      statusSubscribedNow: "आत्ताच सदस्यता घेतली",
      statusUnsubscribed: "तुम्हाला हे मिळत नाहीत",
      statusUnsubscribedNow: "आत्ताच सदस्यता रद्द केली",
      subscribeAriaLabel: "{list} ची सदस्यता घ्या",
      subscribeButton: "सदस्यता घ्या",
      title: "तुम्हाला काय मिळवायचे ते निवडा",
      unsubscribeAriaLabel: "{list} ची सदस्यता रद्द करा",
      unsubscribeButton: "रद्द करा",
    },
    signup: {
      blockedCatchAllError: "कृपया वैध वैयक्तिक ईमेल पत्ता प्रविष्ट करा.",
      blockedDisposableError: "कृपया तात्पुरता नसलेला कायमचा ईमेल पत्ता वापरा.",
      blockedInvalidError:
        "हा ईमेल पत्ता वैध वाटत नाही. टायपिंगमधील चुका तपासा आणि पुन्हा प्रयत्न करा.",
      blockedNoMxError:
        "हा ईमेल डोमेन मेल स्वीकारत नसल्याचे दिसते. टायपिंगमधील चुका तपासा आणि पुन्हा प्रयत्न करा.",
      blockedRoleError:
        "सामायिक किंवा टीम पत्ते (जसे की info@ किंवा support@) स्वीकारले जात नाहीत. कृपया वैयक्तिक ईमेल पत्ता वापरा.",
      blockedUnknownError:
        "या ईमेल पत्त्याची पडताळणी करता आली नाही. टायपिंगमधील चुका तपासा आणि पुन्हा प्रयत्न करा.",
      captchaFailedError:
        "आम्ही तुमची विनंती पडताळू शकलो नाही. कृपया पुन्हा प्रयत्न करा.",
      defaultButtonLabel: "सदस्यता घ्या",
      defaultSuccessDouble: "सदस्यतेची पुष्टी करण्यासाठी तुमचा ईमेल तपासा.",
      defaultSuccessSingle: "तुम्ही सदस्य झाला आहात.",
      emailLabel: "ईमेल पत्ता",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "हे क्षेत्र रिकामे सोडा",
      invalidEmailError: "name@example.com सारखा ईमेल पत्ता प्रविष्ट करा.",
      notFoundBody: "हे साइन अप पृष्ठ उपलब्ध नाही.",
      notFoundTitle: "साइन अप पृष्ठ सापडले नाही",
      rateLimitedBody: "खूप जास्त प्रयत्न झाले. थोड्या वेळाने पुन्हा प्रयत्न करा.",
      rateLimitedTitle: "थोडं थांबा",
      spamHint:
        "ईमेल दिसत नाही का? तुमचे स्पॅम किंवा जंक फोल्डर तपासा. पुष्टी दुवे {days} दिवसांनंतर कालबाह्य होतात.",
      submittedTabTitle: "पाठवले —",
      submittedTitleDouble: "तुमचा ईमेल तपासा",
      submittedTitleSingle: "तुम्ही सदस्य झाला आहात",
      typoDidYouMean: "तुम्हाला {email} म्हणायचे होते का?",
      typoKeep: "हेच ठेवा",
      typoUpdatedTo: "{email} वर अद्यतनित केले.",
      typoUseDomain: "{domain} वापरा",
    },
    unsubscribe: {
      brokenLinkBody:
        "कॉपी करताना दुवा कापला गेला असावा. ईमेलमधून पुन्हा उघडा किंवा त्याच पाठवणाऱ्याच्या नवीन ईमेलमधील सदस्यता रद्द करण्याचा दुवा वापरा.",
      brokenLinkTitle: "हा सदस्यता रद्द करण्याचा दुवा काम करत नाही",
      confirmBody: "{organization} यापुढे {email} वर {lists} पाठवणे थांबवेल.",
      confirmOptOutBody:
        "{organization} यापुढे {email} वर मार्केटिंग ईमेल पाठवणे थांबवेल. ऑर्डर किंवा तुमच्या खात्याबद्दलचे ईमेल अजूनही येऊ शकतात.",
      confirmOptOutTitle: "{organization} मधून सदस्यता रद्द करायची का?",
      confirmTitle: "{lists} मधून सदस्यता रद्द करायची का?",
      noActiveListsBody:
        "हा ईमेल ज्या यादीवर पाठवला गेला होता ती यादी आता सक्रिय नाही, त्यामुळे {organization} त्यातून {email} वर पुन्हा ईमेल पाठवणार नाही.",
      noActiveListsTitle: "सदस्यता रद्द करण्यासाठी कोणतीही सक्रिय यादी नाही",
      stoppedAllBody:
        "{organization} यापुढे {email} वर वृत्तपत्रे किंवा ऑफर पाठवणार नाही. ऑर्डर किंवा तुमच्या खात्याबद्दलचे ईमेल अजूनही येऊ शकतात.",
      stoppedAllTitle: "तुम्हाला {organization} कडून मार्केटिंग ईमेल मिळणार नाहीत",
      unsubscribeButton: "सदस्यता रद्द करा",
      unsubscribedBody: "{organization} यापुढे {email} वर {lists} पाठवणार नाही.",
      unsubscribedTitle: "तुमची सदस्यता रद्द झाली आहे",
    },
  },
  ms: {
    common: {
      confirmFailed: "Pengesahan langganan anda gagal",
      listAnd: "{a} dan {b}",
      listMore: "{shown} dan {count} lagi",
      managePreferences: "Urus keutamaan",
      nothingChanged: "Tiada perubahan dibuat. Cuba lagi sebentar lagi.",
      pageDidntLoad: "Halaman ini gagal dimuatkan",
      stopAllButton: "Hentikan semua e-mel pemasaran",
      stopAllPrompt:
        "Tidak mahu menerima sebarang e-mel pemasaran daripada {organization}?",
      stopMarketingFailed: "Gagal menghentikan e-mel pemasaran",
      subscribeFailed: "Gagal melanggan",
      theseEmails: "e-mel ini",
      tryAgain: "Cuba lagi",
      unsubscribeFailed: "Gagal menyahlanggan",
    },
    confirm: {
      brokenLinkBody:
        "Pautan pengesahan tamat tempoh selepas {days} hari, dan pautan ini mungkin telah tamat tempoh atau terpotong semasa disalin. Daftar semula atau hubungi pengirim jika anda masih mahu menyertai.",
      brokenLinkTitle: "Pautan pengesahan ini tidak berfungsi",
      confirmBody: "{organization} akan menghantar {list} ke {email}.",
      confirmButton: "Sahkan langganan",
      confirmedBody: "{organization} akan menghantar {list} ke {email}.",
      confirmedTitle: "Anda telah melanggan {list}",
      confirmOptedOutNote:
        "Anda sebelum ini menghentikan semua e-mel pemasaran daripada {organization}. Pengesahan hanya menyambung semula {list}; senarai lain kekal dimatikan.",
      confirmTitle: "Sahkan langganan anda untuk {list}?",
      unsubscribedBody:
        "{organization} tidak akan menghantar {list} ke {email}. Anda boleh melanggan semula dalam keutamaan anda.",
      unsubscribedTitle: "Anda telah menyahlanggan daripada {list}",
    },
    preferences: {
      brokenLinkBody:
        "Mungkin terpotong semasa disalin. Buka semula daripada e-mel atau gunakan pautan dalam e-mel yang lebih baharu daripada pengirim yang sama.",
      brokenLinkTitle: "Pautan keutamaan ini tidak berfungsi",
      intro: "Senarai yang dihantar oleh {organization} ke {email}.",
      noListsIntro:
        "{organization} tidak menghantar sebarang senarai ke {email}.",
      noListsOptedOutIntro:
        "{organization} tidak akan menghantar surat berita atau tawaran ke {email} lagi.",
      noListsTitle: "Anda tiada dalam mana-mana senarai",
      noticeStopped: "Anda telah menghentikan semua e-mel pemasaran.",
      noticeSubscribed: "Anda telah melanggan {list}.",
      noticeUnsubscribed: "Anda telah menyahlanggan daripada {list}.",
      optedOutIntro:
        "{organization} tidak akan menghantar surat berita atau tawaran ke {email}. Langgan satu senarai untuk menerima senarai itu sahaja.",
      optedOutTitle: "Anda telah menghentikan semua e-mel pemasaran",
      rateLimitedBody:
        "Terlalu banyak perubahan dihantar. Tunggu sebentar, kemudian cuba lagi.",
      rateLimitedTitle: "Tunggu sebentar",
      statusPending: "Menunggu pengesahan",
      statusSubscribed: "Anda menerima ini",
      statusSubscribedNow: "Baru dilanggan",
      statusUnsubscribed: "Anda tidak menerima ini",
      statusUnsubscribedNow: "Baru dinyahlanggan",
      subscribeAriaLabel: "Langgan {list}",
      subscribeButton: "Langgan",
      title: "Pilih apa yang anda ingin terima",
      unsubscribeAriaLabel: "Nyahlanggan {list}",
      unsubscribeButton: "Nyahlanggan",
    },
    signup: {
      blockedCatchAllError: "Sila masukkan alamat e-mel peribadi yang sah.",
      blockedDisposableError:
        "Sila gunakan alamat e-mel tetap dan bukan pakai buang.",
      blockedInvalidError:
        "Alamat e-mel itu kelihatan tidak sah. Semak kesilapan ejaan dan cuba lagi.",
      blockedNoMxError:
        "Domain e-mel itu kelihatan tidak menerima mel. Semak kesilapan ejaan dan cuba lagi.",
      blockedRoleError:
        "Alamat e-mel kongsi atau pasukan (seperti info@ atau support@) tidak diterima. Sila gunakan alamat e-mel peribadi.",
      blockedUnknownError:
        "Alamat e-mel itu tidak dapat disahkan. Semak kesilapan ejaan dan cuba lagi.",
      captchaFailedError:
        "Kami tidak dapat mengesahkan penghantaran anda. Sila cuba lagi.",
      defaultButtonLabel: "Langgan",
      defaultSuccessDouble:
        "Semak e-mel anda untuk mengesahkan langganan anda.",
      defaultSuccessSingle: "Anda telah melanggan.",
      emailLabel: "Alamat e-mel",
      emailPlaceholder: "anda@example.com",
      honeypotLabel: "Biarkan ruangan ini kosong",
      invalidEmailError: "Masukkan alamat e-mel seperti nama@example.com.",
      notFoundBody: "Halaman pendaftaran ini tidak tersedia.",
      notFoundTitle: "Halaman pendaftaran tidak ditemui",
      rateLimitedBody:
        "Terlalu banyak percubaan. Sila cuba lagi sebentar lagi.",
      rateLimitedTitle: "Perlahankan sedikit",
      spamHint:
        "Tidak nampak e-mel? Semak folder spam atau mel remeh anda. Pautan pengesahan tamat tempoh selepas {days} hari.",
      submittedTabTitle: "Dihantar —",
      submittedTitleDouble: "Semak e-mel anda",
      submittedTitleSingle: "Anda telah melanggan",
      typoDidYouMean: "Adakah anda bermaksud {email}?",
      typoKeep: "Kekalkan",
      typoUpdatedTo: "Dikemas kini kepada {email}.",
      typoUseDomain: "Guna {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Mungkin terpotong semasa disalin. Buka semula daripada e-mel atau gunakan pautan nyahlanggan dalam e-mel yang lebih baharu daripada pengirim yang sama.",
      brokenLinkTitle: "Pautan nyahlanggan ini tidak berfungsi",
      confirmBody:
        "{organization} akan berhenti menghantar {lists} ke {email}.",
      confirmOptOutBody:
        "{organization} akan berhenti menghantar e-mel pemasaran ke {email}. E-mel berkaitan pesanan atau akaun anda mungkin masih tiba.",
      confirmOptOutTitle: "Nyahlanggan daripada {organization}?",
      confirmTitle: "Nyahlanggan daripada {lists}?",
      noActiveListsBody:
        "Senarai yang menerima e-mel ini tidak lagi aktif, jadi {organization} tidak akan menghantar e-mel daripadanya ke {email} lagi.",
      noActiveListsTitle: "Tiada senarai aktif untuk dinyahlanggan",
      stoppedAllBody:
        "{organization} tidak akan menghantar surat berita atau tawaran ke {email} lagi. E-mel berkaitan pesanan atau akaun anda mungkin masih tiba.",
      stoppedAllTitle:
        "Anda tidak akan menerima e-mel pemasaran daripada {organization}",
      unsubscribeButton: "Nyahlanggan",
      unsubscribedBody:
        "{organization} tidak akan menghantar {lists} ke {email} lagi.",
      unsubscribedTitle: "Anda telah dinyahlanggan",
    },
  },
  ta: {
    common: {
      confirmFailed: "உங்கள் சந்தாவை உறுதிப்படுத்த முடியவில்லை",
      listAnd: "{a} மற்றும் {b}",
      listMore: "{shown} மற்றும் மேலும் {count}",
      managePreferences: "விருப்பங்களை நிர்வகிக்கவும்",
      nothingChanged: "எதுவும் மாறவில்லை. சற்று நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.",
      pageDidntLoad: "இந்தப் பக்கம் ஏற்றப்படவில்லை",
      stopAllButton: "அனைத்து சந்தைப்படுத்தல் மின்னஞ்சல்களையும் நிறுத்து",
      stopAllPrompt: "{organization} அனுப்பும் எந்த சந்தைப்படுத்தல் மின்னஞ்சலும் வேண்டாமா?",
      stopMarketingFailed: "சந்தைப்படுத்தல் மின்னஞ்சல்களை நிறுத்த முடியவில்லை",
      subscribeFailed: "சந்தா சேர்க்க முடியவில்லை",
      theseEmails: "இந்த மின்னஞ்சல்கள்",
      tryAgain: "மீண்டும் முயற்சிக்கவும்",
      unsubscribeFailed: "குழுவிலக முடியவில்லை",
    },
    confirm: {
      brokenLinkBody:
        "உறுதிப்படுத்தல் இணைப்புகள் {days} நாட்களில் காலாவதியாகும். இந்த இணைப்பு காலாவதியாகியிருக்கலாம் அல்லது நகலெடுக்கும்போது வெட்டப்பட்டிருக்கலாம். மீண்டும் பதிவு செய்யவும் அல்லது அனுப்புநரைத் தொடர்பு கொள்ளவும்.",
      brokenLinkTitle: "இந்த உறுதிப்படுத்தல் இணைப்பு வேலை செய்யவில்லை",
      confirmBody:
        "{organization} நிறுவனம் {list} மின்னஞ்சல்களை {email} முகவரிக்கு அனுப்பும்.",
      confirmButton: "சந்தாவை உறுதிப்படுத்தவும்",
      confirmedBody:
        "{organization} நிறுவனம் {list} மின்னஞ்சல்களை {email} முகவரிக்கு அனுப்பும்.",
      confirmedTitle: "நீங்கள் {list} பட்டியலில் இணைந்துவிட்டீர்கள்",
      confirmOptedOutNote:
        "நீங்கள் முன்பு {organization} அனுப்பும் அனைத்து சந்தைப்படுத்தல் மின்னஞ்சல்களையும் நிறுத்தியுள்ளீர்கள். உறுதிப்படுத்தினால் {list} மட்டும் மீண்டும் தொடங்கும்; மற்ற பட்டியல்கள் நிறுத்தப்பட்டே இருக்கும்.",
      confirmTitle: "{list} சந்தாவை உறுதிப்படுத்தவா?",
      unsubscribedBody:
        "{organization} நிறுவனம் {list} மின்னஞ்சல்களை {email} முகவரிக்கு அனுப்பாது. விருப்பங்களில் மீண்டும் சேரலாம்.",
      unsubscribedTitle: "நீங்கள் {list} பட்டியலிலிருந்து விலகிவிட்டீர்கள்",
    },
    preferences: {
      brokenLinkBody:
        "நகலெடுக்கும்போது இணைப்பு வெட்டப்பட்டிருக்கலாம். மின்னஞ்சலிலிருந்து மீண்டும் திறக்கவும் அல்லது அதே அனுப்புநரின் புதிய மின்னஞ்சலில் உள்ள இணைப்பைப் பயன்படுத்தவும்.",
      brokenLinkTitle: "இந்த விருப்பங்கள் இணைப்பு வேலை செய்யவில்லை",
      intro: "{organization} நிறுவனம் {email} முகவரிக்கு அனுப்பும் பட்டியல்கள்.",
      noListsIntro:
        "{organization} நிறுவனம் {email} முகவரிக்கு எந்தப் பட்டியலையும் அனுப்பவில்லை.",
      noListsOptedOutIntro:
        "{organization} இனி {email} முகவரிக்கு செய்திமடல்கள் அல்லது சலுகைகளை அனுப்பாது.",
      noListsTitle: "நீங்கள் எந்தப் பட்டியலிலும் இல்லை",
      noticeStopped: "அனைத்து சந்தைப்படுத்தல் மின்னஞ்சல்களையும் நிறுத்திவிட்டீர்கள்.",
      noticeSubscribed: "நீங்கள் {list} பட்டியலில் இணைந்துவிட்டீர்கள்.",
      noticeUnsubscribed: "நீங்கள் {list} பட்டியலிலிருந்து விலகிவிட்டீர்கள்.",
      optedOutIntro:
        "{organization} {email} முகவரிக்கு செய்திமடல்கள் அல்லது சலுகைகளை அனுப்பாது. ஒரு பட்டியலை மட்டும் மீண்டும் பெற அதில் சேரவும்.",
      optedOutTitle: "அனைத்து சந்தைப்படுத்தல் மின்னஞ்சல்களையும் நிறுத்திவிட்டீர்கள்",
      rateLimitedBody:
        "அதிக மாற்றங்கள் சமர்ப்பிக்கப்பட்டன. சிறிது நேரம் காத்திருந்து மீண்டும் முயற்சிக்கவும்.",
      rateLimitedTitle: "சிறிது நேரம் காத்திருக்கவும்",
      statusPending: "உறுதிப்படுத்தலுக்காகக் காத்திருக்கிறது",
      statusSubscribed: "இவை உங்களுக்கு வருகின்றன",
      statusSubscribedNow: "இப்போதுதான் இணைந்தீர்கள்",
      statusUnsubscribed: "இவை உங்களுக்கு வருவதில்லை",
      statusUnsubscribedNow: "இப்போதுதான் விலகினீர்கள்",
      subscribeAriaLabel: "{list} பட்டியலில் சேரவும்",
      subscribeButton: "சேரவும்",
      title: "நீங்கள் பெற விரும்புவதைத் தேர்ந்தெடுக்கவும்",
      unsubscribeAriaLabel: "{list} பட்டியலிலிருந்து விலகவும்",
      unsubscribeButton: "விலகவும்",
    },
    signup: {
      blockedCatchAllError: "சரியான தனிப்பட்ட மின்னஞ்சல் முகவரியை உள்ளிடவும்.",
      blockedDisposableError: "தற்காலிகமற்ற நிரந்தர மின்னஞ்சல் முகவரியைப் பயன்படுத்தவும்.",
      blockedInvalidError:
        "இந்த மின்னஞ்சல் முகவரி சரியானதாகத் தெரியவில்லை. எழுத்துப்பிழைகளைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.",
      blockedNoMxError:
        "இந்த மின்னஞ்சல் டொமைன் அஞ்சல்களைப் பெறுவதாகத் தெரியவில்லை. எழுத்துப்பிழைகளைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.",
      blockedRoleError:
        "பகிரப்பட்ட அல்லது குழு முகவரிகள் (info@ அல்லது support@ போன்றவை) ஏற்கப்படாது. தனிப்பட்ட மின்னஞ்சல் முகவரியைப் பயன்படுத்தவும்.",
      blockedUnknownError:
        "இந்த மின்னஞ்சல் முகவரியைச் சரிபார்க்க முடியவில்லை. எழுத்துப்பிழைகளைச் சரிபார்த்து மீண்டும் முயற்சிக்கவும்.",
      captchaFailedError:
        "உங்கள் சமர்ப்பிப்பைச் சரிபார்க்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.",
      defaultButtonLabel: "சந்தா சேரவும்",
      defaultSuccessDouble: "உங்கள் சந்தாவை உறுதிப்படுத்த உங்கள் மின்னஞ்சலைச் சரிபார்க்கவும்.",
      defaultSuccessSingle: "நீங்கள் சந்தா சேர்ந்துவிட்டீர்கள்.",
      emailLabel: "மின்னஞ்சல் முகவரி",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "இந்தப் புலத்தை காலியாக விடவும்",
      invalidEmailError: "name@example.com போன்ற மின்னஞ்சல் முகவரியை உள்ளிடவும்.",
      notFoundBody: "இந்தப் பதிவுப் பக்கம் கிடைக்கவில்லை.",
      notFoundTitle: "பதிவுப் பக்கம் கிடைக்கவில்லை",
      rateLimitedBody: "அதிக முயற்சிகள். சற்று நேரம் கழித்து மீண்டும் முயற்சிக்கவும்.",
      rateLimitedTitle: "சற்று மெதுவாக முயற்சிக்கவும்",
      spamHint:
        "மின்னஞ்சல் தெரியவில்லையா? உங்கள் ஸ்பேம் கோப்புறையைச் சரிபார்க்கவும். உறுதிப்படுத்தல் இணைப்புகள் {days} நாட்களில் காலாவதியாகும்.",
      submittedTabTitle: "சமர்ப்பிக்கப்பட்டது —",
      submittedTitleDouble: "உங்கள் மின்னஞ்சலைச் சரிபார்க்கவும்",
      submittedTitleSingle: "நீங்கள் சந்தா சேர்ந்துவிட்டீர்கள்",
      typoDidYouMean: "நீங்கள் {email} என்பதைக் குறிப்பிட்டீர்களா?",
      typoKeep: "வைத்திரு",
      typoUpdatedTo: "{email} ஆக புதுப்பிக்கப்பட்டது.",
      typoUseDomain: "{domain} பயன்படுத்து",
    },
    unsubscribe: {
      brokenLinkBody:
        "நகலெடுக்கும்போது இணைப்பு வெட்டப்பட்டிருக்கலாம். மின்னஞ்சலிலிருந்து மீண்டும் திறக்கவும் அல்லது அதே அனுப்புநரின் புதிய மின்னஞ்சலில் உள்ள குழுவிலகல் இணைப்பைப் பயன்படுத்தவும்.",
      brokenLinkTitle: "இந்த குழுவிலகல் இணைப்பு வேலை செய்யவில்லை",
      confirmBody:
        "{organization} நிறுவனம் {email} முகவரிக்கு {lists} அனுப்புவதை நிறுத்தும்.",
      confirmOptOutBody:
        "{organization} நிறுவனம் {email} முகவரிக்கு சந்தைப்படுத்தல் மின்னஞ்சல்களை அனுப்புவதை நிறுத்தும். ஆர்டர் அல்லது உங்கள் கணக்கு தொடர்பான மின்னஞ்சல்கள் தொடர்ந்து வரக்கூடும்.",
      confirmOptOutTitle: "{organization} நிறுவனத்திலிருந்து குழுவிலகவா?",
      confirmTitle: "{lists} பட்டியலிலிருந்து குழுவிலகவா?",
      noActiveListsBody:
        "இந்த மின்னஞ்சல் அனுப்பப்பட்ட பட்டியல் இப்போது செயலில் இல்லை, எனவே {organization} அதிலிருந்து {email} முகவரிக்கு மீண்டும் மின்னஞ்சல் அனுப்பாது.",
      noActiveListsTitle: "குழுவிலக செயலில் உள்ள பட்டியல் எதுவுமில்லை",
      stoppedAllBody:
        "{organization} இனி {email} முகவரிக்கு செய்திமடல்கள் அல்லது சலுகைகளை அனுப்பாது. ஆர்டர் அல்லது உங்கள் கணக்கு தொடர்பான மின்னஞ்சல்கள் தொடர்ந்து வரக்கூடும்.",
      stoppedAllTitle:
        "{organization} நிறுவனத்திலிருந்து சந்தைப்படுத்தல் மின்னஞ்சல்கள் வராது",
      unsubscribeButton: "குழுவிலகவும்",
      unsubscribedBody: "{organization} இனி {email} முகவரிக்கு {lists} அனுப்பாது.",
      unsubscribedTitle: "நீங்கள் குழுவிலகிவிட்டீர்கள்",
    },
  },
  te: {
    common: {
      confirmFailed: "మీ సభ్యత్వాన్ని నిర్ధారించడం సాధ్యం కాలేదు",
      listAnd: "{a} మరియు {b}",
      listMore: "{shown} మరియు మరో {count}",
      managePreferences: "ప్రాధాన్యతలను నిర్వహించండి",
      nothingChanged: "ఏమీ మారలేదు. కాసేపటి తర్వాత మళ్లీ ప్రయత్నించండి.",
      pageDidntLoad: "ఈ పేజీ లోడ్ కాలేదు",
      stopAllButton: "అన్ని మార్కెటింగ్ ఇమెయిల్‌లను ఆపండి",
      stopAllPrompt: "{organization} నుండి ఎలాంటి మార్కెటింగ్ ఇమెయిల్‌లు వద్దనుకుంటున్నారా?",
      stopMarketingFailed: "మార్కెటింగ్ ఇమెయిల్‌లను ఆపడం సాధ్యం కాలేదు",
      subscribeFailed: "సబ్‌స్క్రైబ్ చేయడం సాధ్యం కాలేదు",
      theseEmails: "ఈ ఇమెయిల్‌లు",
      tryAgain: "మళ్లీ ప్రయత్నించండి",
      unsubscribeFailed: "అన్‌సబ్‌స్క్రైబ్ చేయడం సాధ్యం కాలేదు",
    },
    confirm: {
      brokenLinkBody:
        "నిర్ధారణ లింక్‌లు {days} రోజుల తర్వాత గడువు ముగుస్తాయి, ఈ లింక్ గడువు ముగిసి ఉండవచ్చు లేదా కాపీ చేసేటప్పుడు తెగిపోయి ఉండవచ్చు. మళ్లీ సైన్ అప్ చేయండి లేదా పంపినవారిని సంప్రదించండి.",
      brokenLinkTitle: "ఈ నిర్ధారణ లింక్ పని చేయడం లేదు",
      confirmBody: "{organization} మీ {email} చిరునామాకు {list} పంపుతుంది.",
      confirmButton: "సభ్యత్వాన్ని నిర్ధారించండి",
      confirmedBody: "{organization} మీ {email} చిరునామాకు {list} పంపుతుంది.",
      confirmedTitle: "మీరు {list} లో సబ్‌స్క్రైబ్ అయ్యారు",
      confirmOptedOutNote:
        "మీరు గతంలో {organization} నుండి అన్ని మార్కెటింగ్ ఇమెయిల్‌లను ఆపివేశారు. నిర్ధారిస్తే కేవలం {list} మాత్రమే మళ్లీ ప్రారంభమవుతుంది; మిగతా జాబితాలు ఆఫ్‌లోనే ఉంటాయి.",
      confirmTitle: "{list} కు మీ సభ్యత్వాన్ని నిర్ధారిస్తారా?",
      unsubscribedBody:
        "{organization} మీ {email} కు {list} పంపదు. మీరు మీ ప్రాధాన్యతలలో మళ్లీ సబ్‌స్క్రైబ్ చేసుకోవచ్చు.",
      unsubscribedTitle: "మీరు {list} నుండి అన్‌సబ్‌స్క్రైబ్ అయ్యారు",
    },
    preferences: {
      brokenLinkBody:
        "కాపీ చేసేటప్పుడు లింక్ తెగిపోయి ఉండవచ్చు. ఇమెయిల్ నుండి మళ్లీ తెరవండి లేదా అదే పంపినవారి కొత్త ఇమెయిల్‌లోని లింక్ ఉపయోగించండి.",
      brokenLinkTitle: "ఈ ప్రాధాన్యతల లింక్ పని చేయడం లేదు",
      intro: "{organization} మీ {email} కు పంపే జాబితాలు.",
      noListsIntro: "{organization} మీ {email} కు ఏ జాబితాలను పంపడం లేదు.",
      noListsOptedOutIntro:
        "{organization} ఇకపై {email} కు న్యూస్‌లెటర్‌లు లేదా ఆఫర్‌లను పంపదు.",
      noListsTitle: "మీరు ఏ జాబితాలోనూ లేరు",
      noticeStopped: "మీరు అన్ని మార్కెటింగ్ ఇమెయిల్‌లను ఆపివేశారు.",
      noticeSubscribed: "మీరు {list} లో సబ్‌స్క్రైబ్ అయ్యారు.",
      noticeUnsubscribed: "మీరు {list} నుండి అన్‌సబ్‌స్క్రైబ్ అయ్యారు.",
      optedOutIntro:
        "{organization} {email} కు న్యూస్‌లెటర్‌లు లేదా ఆఫర్‌లను పంపదు. ఆ జాబితా మాత్రమే మళ్లీ పొందడానికి దానికి సబ్‌స్క్రైబ్ చేయండి.",
      optedOutTitle: "మీరు అన్ని మార్కెటింగ్ ఇమెయిల్‌లను ఆపివేశారు",
      rateLimitedBody: "చాలా మార్పులు సమర్పించబడ్డాయి. కాసేపు వేచి ఉండి మళ్లీ ప్రయత్నించండి.",
      rateLimitedTitle: "కాసేపు వేచి ఉండండి",
      statusPending: "నిర్ధారణ కోసం వేచి ఉంది",
      statusSubscribed: "మీరు వీటిని పొందుతున్నారు",
      statusSubscribedNow: "ఇప్పుడే సబ్‌స్క్రైబ్ అయ్యారు",
      statusUnsubscribed: "మీరు వీటిని పొందడం లేదు",
      statusUnsubscribedNow: "ఇప్పుడే అన్‌సబ్‌స్క్రైబ్ అయ్యారు",
      subscribeAriaLabel: "{list} కు సబ్‌స్క్రైబ్ చేయండి",
      subscribeButton: "సబ్‌స్క్రైబ్",
      title: "మీరు ఏమి పొందాలనుకుంటున్నారో ఎంచుకోండి",
      unsubscribeAriaLabel: "{list} నుండి అన్‌సబ్‌స్క్రైబ్ చేయండి",
      unsubscribeButton: "అన్‌సబ్‌స్క్రైబ్",
    },
    signup: {
      blockedCatchAllError: "దయచేసి చెల్లుబాటు అయ్యే వ్యక్తిగత ఇమెయిల్ చిరునామాను నమోదు చేయండి.",
      blockedDisposableError: "దయచేసి తాత్కాలికం కాని సాధారణ ఇమెయిల్ చిరునామాను ఉపయోగించండి.",
      blockedInvalidError:
        "ఆ ఇమెయిల్ చిరునామా చెల్లుబాటు అయ్యేదిగా కనిపించడం లేదు. అక్షర దోషాలను తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.",
      blockedNoMxError:
        "ఆ ఇమెయిల్ డొమైన్ మెయిల్ స్వీకరించనట్లు కనిపిస్తోంది. అక్షర దోషాలను తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.",
      blockedRoleError:
        "భాగస్వామ్య లేదా బృందం చిరునామాలు (info@ లేదా support@ వంటివి) ఆమోదించబడవు. దయచేసి వ్యక్తిగత ఇమెయిల్ చిరునామాను ఉపయోగించండి.",
      blockedUnknownError:
        "ఆ ఇమెయిల్ చిరునామాను ధృవీకరించలేకపోయాము. అక్షర దోషాలను తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.",
      captchaFailedError: "మీ సమర్పణను ధృవీకరించలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.",
      defaultButtonLabel: "సబ్‌స్క్రైబ్ చేయండి",
      defaultSuccessDouble: "మీ సభ్యత్వాన్ని నిర్ధారించడానికి మీ ఇమెయిల్‌ను తనిఖీ చేయండి.",
      defaultSuccessSingle: "మీరు సబ్‌స్క్రైబ్ అయ్యారు.",
      emailLabel: "ఇమెయిల్ చిరునామా",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "ఈ ఫీల్డ్‌ను ఖాళీగా ఉంచండి",
      invalidEmailError: "name@example.com వంటి ఇమెయిల్ చిరునామాను నమోదు చేయండి.",
      notFoundBody: "ఈ సైన్ అప్ పేజీ అందుబాటులో లేదు.",
      notFoundTitle: "సైన్ అప్ పేజీ కనబడలేదు",
      rateLimitedBody: "చాలా ప్రయత్నాలు జరిగాయి. కాసేపటి తర్వాత మళ్లీ ప్రయత్నించండి.",
      rateLimitedTitle: "కాస్త నెమ్మదించండి",
      spamHint:
        "ఇమెయిల్ కనిపించడం లేదా? మీ స్పామ్ ఫోల్డర్‌ను తనిఖీ చేయండి. నిర్ధారణ లింక్‌లు {days} రోజులలో గడువు ముగుస్తాయి.",
      submittedTabTitle: "సమర్పించబడింది —",
      submittedTitleDouble: "మీ ఇమెయిల్‌ను తనిఖీ చేయండి",
      submittedTitleSingle: "మీరు సబ్‌స్క్రైబ్ అయ్యారు",
      typoDidYouMean: "మీరు {email} అని ఉద్దేశించారా?",
      typoKeep: "ఉంచండి",
      typoUpdatedTo: "{email} కు నవీకరించబడింది.",
      typoUseDomain: "{domain} ఉపయోగించండి",
    },
    unsubscribe: {
      brokenLinkBody:
        "కాపీ చేసేటప్పుడు లింక్ తెగిపోయి ఉండవచ్చు. ఇమెయిల్ నుండి మళ్లీ తెరవండి లేదా అదే పంపినవారి కొత్త ఇమెయిల్‌లోని అన్‌సబ్‌స్క్రైబ్ లింక్ ఉపయోగించండి.",
      brokenLinkTitle: "ఈ అన్‌సబ్‌స్క్రైబ్ లింక్ పని చేయడం లేదు",
      confirmBody: "{organization} ఇకపై {email} కు {lists} పంపడం ఆపివేస్తుంది.",
      confirmOptOutBody:
        "{organization} ఇకపై {email} కు మార్కెటింగ్ ఇమెయిల్‌లు పంపడం ఆపివేస్తుంది. ఆర్డర్ లేదా మీ ఖాతా గురించిన ఇమెయిల్‌లు ఇప్పటికీ రావచ్చు.",
      confirmOptOutTitle: "{organization} నుండి అన్‌సబ్‌స్క్రైబ్ చేయాలా?",
      confirmTitle: "{lists} నుండి అన్‌సబ్‌స్క్రైబ్ చేయాలా?",
      noActiveListsBody:
        "ఈ ఇమెయిల్ పంపబడిన జాబితా ఇప్పుడు సక్రియంగా లేదు, కాబట్టి {organization} దాని నుండి {email} కు మళ్లీ ఇమెయిల్‌లు పంపదు.",
      noActiveListsTitle: "అన్‌సబ్‌స్క్రైబ్ చేయడానికి సక్రియ జాబితా ఏదీ లేదు",
      stoppedAllBody:
        "{organization} ఇకపై {email} కు న్యూస్‌లెటర్‌లు లేదా ఆఫర్‌లను పంపదు. ఆర్డర్ లేదా మీ ఖాతా గురించిన ఇమెయిల్‌లు ఇప్పటికీ రావచ్చు.",
      stoppedAllTitle: "మీకు {organization} నుండి మార్కెటింగ్ ఇమెయిల్‌లు రావు",
      unsubscribeButton: "అన్‌సబ్‌స్క్రైబ్ చేయండి",
      unsubscribedBody: "{organization} ఇకపై {email} కు {lists} పంపదు.",
      unsubscribedTitle: "మీరు అన్‌సబ్‌స్క్రైబ్ అయ్యారు",
    },
  },
  th: {
    common: {
      confirmFailed: "ไม่สามารถยืนยันการสมัครรับข่าวสารของคุณได้",
      listAnd: "{a} และ {b}",
      listMore: "{shown} และอีก {count} รายการ",
      managePreferences: "จัดการการตั้งค่า",
      nothingChanged: "ไม่มีการเปลี่ยนแปลงใดๆ กรุณาลองใหม่อีกครั้งในอีกสักครู่",
      pageDidntLoad: "ไม่สามารถโหลดหน้านี้ได้",
      stopAllButton: "หยุดรับอีเมลการตลาดทั้งหมด",
      stopAllPrompt: "ไม่ต้องการรับอีเมลการตลาดใดๆ จาก {organization} ใช่ไหม?",
      stopMarketingFailed: "ไม่สามารถหยุดรับอีเมลการตลาดได้",
      subscribeFailed: "ไม่สามารถสมัครรับข่าวสารได้",
      theseEmails: "อีเมลเหล่านี้",
      tryAgain: "ลองอีกครั้ง",
      unsubscribeFailed: "ไม่สามารถยกเลิกการรับข่าวสารได้",
    },
    confirm: {
      brokenLinkBody:
        "ลิงก์ยืนยันจะหมดอายุหลัง {days} วัน ลิงก์นี้อาจหมดอายุหรือขาดหายไประหว่างคัดลอก กรุณาสมัครใหม่หรือติดต่อผู้ส่งหากยังต้องการเข้าร่วม",
      brokenLinkTitle: "ลิงก์ยืนยันนี้ใช้งานไม่ได้",
      confirmBody: "{organization} จะส่ง {list} ไปยัง {email}",
      confirmButton: "ยืนยันการสมัครรับข่าวสาร",
      confirmedBody: "{organization} จะส่ง {list} ไปยัง {email}",
      confirmedTitle: "คุณสมัครรับข่าวสาร {list} แล้ว",
      confirmOptedOutNote:
        "ก่อนหน้านี้คุณได้หยุดรับอีเมลการตลาดทั้งหมดจาก {organization} การยืนยันจะเปิดรับเฉพาะ {list} เท่านั้น รายชื่ออื่นจะยังคงปิดอยู่",
      confirmTitle: "ยืนยันการสมัครรับข่าวสาร {list} หรือไม่?",
      unsubscribedBody:
        "{organization} จะไม่ส่ง {list} ไปยัง {email} คุณสามารถสมัครใหม่ได้ในการตั้งค่าของคุณ",
      unsubscribedTitle: "คุณยกเลิกการรับข่าวสาร {list} แล้ว",
    },
    preferences: {
      brokenLinkBody:
        "ลิงก์อาจขาดหายไประหว่างคัดลอก กรุณาเปิดใหม่จากอีเมล หรือใช้ลิงก์ในอีเมลที่ใหม่กว่าจากผู้ส่งรายเดียวกัน",
      brokenLinkTitle: "ลิงก์การตั้งค่านี้ใช้งานไม่ได้",
      intro: "รายชื่อที่ {organization} ส่งไปยัง {email}",
      noListsIntro: "{organization} ไม่ได้ส่งรายชื่อใดไปยัง {email}",
      noListsOptedOutIntro:
        "{organization} จะไม่ส่งจดหมายข่าวหรือข้อเสนอไปยัง {email} อีก",
      noListsTitle: "คุณไม่ได้อยู่ในรายชื่อใด",
      noticeStopped: "คุณหยุดรับอีเมลการตลาดทั้งหมดแล้ว",
      noticeSubscribed: "คุณสมัครรับข่าวสาร {list} แล้ว",
      noticeUnsubscribed: "คุณยกเลิกการรับข่าวสาร {list} แล้ว",
      optedOutIntro:
        "{organization} จะไม่ส่งจดหมายข่าวหรือข้อเสนอไปยัง {email} สมัครรับรายชื่อเพื่อรับเฉพาะรายชื่อนั้นอีกครั้ง",
      optedOutTitle: "คุณหยุดรับอีเมลการตลาดทั้งหมดแล้ว",
      rateLimitedBody: "มีการส่งการเปลี่ยนแปลงมากเกินไป กรุณารอสักครู่แล้วลองอีกครั้ง",
      rateLimitedTitle: "กรุณารอสักครู่",
      statusPending: "รอการยืนยัน",
      statusSubscribed: "คุณกำลังรับอีเมลนี้",
      statusSubscribedNow: "สมัครเมื่อสักครู่",
      statusUnsubscribed: "คุณไม่ได้รับอีเมลนี้",
      statusUnsubscribedNow: "ยกเลิกเมื่อสักครู่",
      subscribeAriaLabel: "สมัครรับ {list}",
      subscribeButton: "สมัครรับ",
      title: "เลือกสิ่งที่คุณต้องการรับ",
      unsubscribeAriaLabel: "ยกเลิกการรับ {list}",
      unsubscribeButton: "ยกเลิก",
    },
    signup: {
      blockedCatchAllError: "กรุณากรอกที่อยู่อีเมลส่วนตัวที่ถูกต้อง",
      blockedDisposableError: "กรุณาใช้ที่อยู่อีเมลถาวรที่ไม่ใช่อีเมลชั่วคราว",
      blockedInvalidError:
        "ที่อยู่อีเมลนี้ดูเหมือนจะไม่ถูกต้อง กรุณาตรวจสอบตัวสะกดแล้วลองอีกครั้ง",
      blockedNoMxError:
        "โดเมนอีเมลนี้ดูเหมือนจะไม่รับอีเมล กรุณาตรวจสอบตัวสะกดแล้วลองอีกครั้ง",
      blockedRoleError:
        "ไม่รองรับที่อยู่อีเมลที่ใช้ร่วมกันหรือของทีม (เช่น info@ หรือ support@) กรุณาใช้อีเมลส่วนตัว",
      blockedUnknownError:
        "ไม่สามารถตรวจสอบที่อยู่อีเมลนี้ได้ กรุณาตรวจสอบตัวสะกดแล้วลองอีกครั้ง",
      captchaFailedError: "เราไม่สามารถยืนยันการส่งของคุณได้ กรุณาลองอีกครั้ง",
      defaultButtonLabel: "สมัครรับข่าวสาร",
      defaultSuccessDouble: "กรุณาตรวจสอบอีเมลของคุณเพื่อยืนยันการสมัครรับข่าวสาร",
      defaultSuccessSingle: "คุณสมัครรับข่าวสารเรียบร้อยแล้ว",
      emailLabel: "ที่อยู่อีเมล",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "เว้นช่องนี้ว่างไว้",
      invalidEmailError: "กรอกที่อยู่อีเมล เช่น name@example.com",
      notFoundBody: "หน้าสมัครรับข่าวสารนี้ไม่พร้อมใช้งาน",
      notFoundTitle: "ไม่พบหน้าสมัครรับข่าวสาร",
      rateLimitedBody: "ลองหลายครั้งเกินไป กรุณาลองใหม่อีกครั้งในอีกสักครู่",
      rateLimitedTitle: "กรุณารอสักครู่",
      spamHint:
        "ไม่เห็นอีเมล? ลองตรวจสอบโฟลเดอร์สแปมหรืออีเมลขยะ ลิงก์ยืนยันจะหมดอายุหลัง {days} วัน",
      submittedTabTitle: "ส่งแล้ว —",
      submittedTitleDouble: "ตรวจสอบอีเมลของคุณ",
      submittedTitleSingle: "คุณสมัครรับข่าวสารแล้ว",
      typoDidYouMean: "คุณหมายถึง {email} หรือไม่?",
      typoKeep: "คงไว้",
      typoUpdatedTo: "อัปเดตเป็น {email} แล้ว",
      typoUseDomain: "ใช้ {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "ลิงก์อาจขาดหายไประหว่างคัดลอก กรุณาเปิดใหม่จากอีเมล หรือใช้ลิงก์ยกเลิกการรับข่าวสารในอีเมลที่ใหม่กว่าจากผู้ส่งรายเดียวกัน",
      brokenLinkTitle: "ลิงก์ยกเลิกการรับข่าวสารนี้ใช้งานไม่ได้",
      confirmBody: "{organization} จะหยุดส่ง {lists} ไปยัง {email}",
      confirmOptOutBody:
        "{organization} จะหยุดส่งอีเมลการตลาดไปยัง {email} อีเมลเกี่ยวกับคำสั่งซื้อหรือบัญชีของคุณอาจยังคงถูกส่งอยู่",
      confirmOptOutTitle: "ยกเลิกการรับข่าวสารจาก {organization} หรือไม่?",
      confirmTitle: "ยกเลิกการรับข่าวสารจาก {lists} หรือไม่?",
      noActiveListsBody:
        "รายชื่อที่ส่งอีเมลนี้ไม่ได้เปิดใช้งานแล้ว ดังนั้น {organization} จะไม่ส่งอีเมลจากรายชื่อนี้ไปยัง {email} อีก",
      noActiveListsTitle: "ไม่มีรายชื่อที่เปิดใช้งานให้ยกเลิก",
      stoppedAllBody:
        "{organization} จะไม่ส่งจดหมายข่าวหรือข้อเสนอไปยัง {email} อีก อีเมลเกี่ยวกับคำสั่งซื้อหรือบัญชีของคุณอาจยังคงถูกส่งอยู่",
      stoppedAllTitle: "คุณจะไม่ได้รับอีเมลการตลาดจาก {organization} อีก",
      unsubscribeButton: "ยกเลิกการรับข่าวสาร",
      unsubscribedBody: "{organization} จะไม่ส่ง {lists} ไปยัง {email} อีก",
      unsubscribedTitle: "คุณยกเลิกการรับข่าวสารแล้ว",
    },
  },
  vi: {
    common: {
      confirmFailed: "Không thể xác nhận đăng ký của bạn",
      listAnd: "{a} và {b}",
      listMore: "{shown} và {count} danh sách khác",
      managePreferences: "Quản lý tùy chọn",
      nothingChanged: "Chưa có gì thay đổi. Vui lòng thử lại sau giây lát.",
      pageDidntLoad: "Không thể tải trang này",
      stopAllButton: "Dừng tất cả email tiếp thị",
      stopAllPrompt:
        "Bạn không muốn nhận bất kỳ email tiếp thị nào từ {organization}?",
      stopMarketingFailed: "Không thể dừng email tiếp thị",
      subscribeFailed: "Đăng ký không thành công",
      theseEmails: "các email này",
      tryAgain: "Thử lại",
      unsubscribeFailed: "Hủy đăng ký không thành công",
    },
    confirm: {
      brokenLinkBody:
        "Liên kết xác nhận hết hạn sau {days} ngày và liên kết này có thể đã hết hạn hoặc bị cắt ngắn khi sao chép. Hãy đăng ký lại hoặc liên hệ người gửi nếu bạn vẫn muốn tham gia.",
      brokenLinkTitle: "Liên kết xác nhận này không hoạt động",
      confirmBody: "{organization} sẽ gửi {list} tới {email}.",
      confirmButton: "Xác nhận đăng ký",
      confirmedBody: "{organization} sẽ gửi {list} tới {email}.",
      confirmedTitle: "Bạn đã đăng ký nhận {list}",
      confirmOptedOutNote:
        "Trước đây bạn đã dừng tất cả email tiếp thị từ {organization}. Việc xác nhận chỉ bật lại {list}; các danh sách khác vẫn tắt.",
      confirmTitle: "Xác nhận đăng ký {list}?",
      unsubscribedBody:
        "{organization} sẽ không gửi {list} tới {email}. Bạn có thể đăng ký lại trong mục tùy chọn.",
      unsubscribedTitle: "Bạn đã hủy đăng ký {list}",
    },
    preferences: {
      brokenLinkBody:
        "Liên kết có thể đã bị cắt ngắn khi sao chép. Hãy mở lại từ email hoặc dùng liên kết trong một email mới hơn từ cùng người gửi.",
      brokenLinkTitle: "Liên kết tùy chọn này không hoạt động",
      intro: "Các danh sách mà {organization} gửi tới {email}.",
      noListsIntro: "{organization} không gửi danh sách nào tới {email}.",
      noListsOptedOutIntro:
        "{organization} sẽ không gửi bản tin hoặc ưu đãi tới {email} nữa.",
      noListsTitle: "Bạn chưa có trong danh sách nào",
      noticeStopped: "Bạn đã dừng tất cả email tiếp thị.",
      noticeSubscribed: "Bạn đã đăng ký {list}.",
      noticeUnsubscribed: "Bạn đã hủy đăng ký {list}.",
      optedOutIntro:
        "{organization} sẽ không gửi bản tin hoặc ưu đãi tới {email}. Đăng ký một danh sách để chỉ nhận lại danh sách đó.",
      optedOutTitle: "Bạn đã dừng tất cả email tiếp thị",
      rateLimitedBody:
        "Có quá nhiều thay đổi được gửi đi. Vui lòng đợi một lát rồi thử lại.",
      rateLimitedTitle: "Vui lòng đợi một lát",
      statusPending: "Đang chờ xác nhận",
      statusSubscribed: "Bạn đang nhận các email này",
      statusSubscribedNow: "Vừa đăng ký",
      statusUnsubscribed: "Bạn không nhận các email này",
      statusUnsubscribedNow: "Vừa hủy đăng ký",
      subscribeAriaLabel: "Đăng ký {list}",
      subscribeButton: "Đăng ký",
      title: "Chọn nội dung bạn muốn nhận",
      unsubscribeAriaLabel: "Hủy đăng ký {list}",
      unsubscribeButton: "Hủy đăng ký",
    },
    signup: {
      blockedCatchAllError: "Vui lòng nhập một địa chỉ email cá nhân hợp lệ.",
      blockedDisposableError:
        "Vui lòng sử dụng địa chỉ email thường dùng, không phải email tạm thời.",
      blockedInvalidError:
        "Địa chỉ email này có vẻ không hợp lệ. Kiểm tra lỗi chính tả và thử lại.",
      blockedNoMxError:
        "Tên miền email này có vẻ không nhận thư. Kiểm tra lỗi chính tả và thử lại.",
      blockedRoleError:
        "Không chấp nhận địa chỉ dùng chung hoặc nhóm (như info@ hoặc support@). Vui lòng dùng địa chỉ email cá nhân.",
      blockedUnknownError:
        "Không thể xác minh địa chỉ email này. Kiểm tra lỗi chính tả và thử lại.",
      captchaFailedError:
        "Chúng tôi không thể xác minh thông tin bạn gửi. Vui lòng thử lại.",
      defaultButtonLabel: "Đăng ký",
      defaultSuccessDouble: "Kiểm tra email của bạn để xác nhận đăng ký.",
      defaultSuccessSingle: "Bạn đã đăng ký thành công.",
      emailLabel: "Địa chỉ email",
      emailPlaceholder: "ban@example.com",
      honeypotLabel: "Để trống ô này",
      invalidEmailError: "Nhập địa chỉ email như ten@example.com.",
      notFoundBody: "Trang đăng ký này không khả dụng.",
      notFoundTitle: "Không tìm thấy trang đăng ký",
      rateLimitedBody: "Quá nhiều lần thử. Vui lòng thử lại sau giây lát.",
      rateLimitedTitle: "Hãy chậm lại một chút",
      spamHint:
        "Không thấy email? Kiểm tra thư mục thư rác (Spam). Liên kết xác nhận hết hạn sau {days} ngày.",
      submittedTabTitle: "Đã gửi —",
      submittedTitleDouble: "Kiểm tra email của bạn",
      submittedTitleSingle: "Bạn đã đăng ký",
      typoDidYouMean: "Ý bạn là {email}?",
      typoKeep: "Giữ nguyên",
      typoUpdatedTo: "Đã cập nhật thành {email}.",
      typoUseDomain: "Dùng {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Liên kết có thể đã bị cắt ngắn khi sao chép. Hãy mở lại từ email hoặc dùng liên kết hủy đăng ký trong một email mới hơn từ cùng người gửi.",
      brokenLinkTitle: "Liên kết hủy đăng ký này không hoạt động",
      confirmBody: "{organization} sẽ ngừng gửi {lists} tới {email}.",
      confirmOptOutBody:
        "{organization} sẽ ngừng gửi email tiếp thị tới {email}. Các email về đơn hàng hoặc tài khoản của bạn vẫn có thể được gửi tới.",
      confirmOptOutTitle: "Hủy đăng ký khỏi {organization}?",
      confirmTitle: "Hủy đăng ký khỏi {lists}?",
      noActiveListsBody:
        "Danh sách mà email này được gửi tới không còn hoạt động, vì vậy {organization} sẽ không gửi thêm email từ danh sách đó tới {email}.",
      noActiveListsTitle: "Không có danh sách hoạt động nào để hủy đăng ký",
      stoppedAllBody:
        "{organization} sẽ không gửi bản tin hoặc ưu đãi tới {email} nữa. Các email về đơn hàng hoặc tài khoản của bạn vẫn có thể được gửi tới.",
      stoppedAllTitle: "Bạn sẽ không nhận email tiếp thị từ {organization} nữa",
      unsubscribeButton: "Hủy đăng ký",
      unsubscribedBody: "{organization} sẽ không gửi {lists} tới {email} nữa.",
      unsubscribedTitle: "Bạn đã hủy đăng ký",
    },
  },
  "zh-CN": {
    common: {
      confirmFailed: "无法确认您的订阅",
      listAnd: "{a}和{b}",
      listMore: "{shown}以及其他{count}个列表",
      managePreferences: "管理订阅偏好",
      nothingChanged: "未做任何更改。请稍后再试。",
      pageDidntLoad: "此页面无法加载",
      stopAllButton: "退订所有营销邮件",
      stopAllPrompt: "不想再收到来自{organization}的任何营销邮件？",
      stopMarketingFailed: "无法停止营销邮件",
      subscribeFailed: "订阅失败",
      theseEmails: "这些邮件",
      tryAgain: "重试",
      unsubscribeFailed: "退订失败",
    },
    confirm: {
      brokenLinkBody:
        "确认链接将在 {days} 天后过期，此链接可能已过期或在复制时被截断。如果您仍希望订阅，请重新注册或联系发件人。",
      brokenLinkTitle: "此确认链接无效",
      confirmBody: "{organization}将向 {email} 发送「{list}」。",
      confirmButton: "确认订阅",
      confirmedBody: "{organization}将向 {email} 发送「{list}」。",
      confirmedTitle: "您已订阅「{list}」",
      confirmOptedOutNote:
        "您此前已停止接收来自{organization}的所有营销邮件。确认后仅会恢复「{list}」，其他列表仍保持关闭。",
      confirmTitle: "确认订阅「{list}」？",
      unsubscribedBody:
        "{organization}不会向 {email} 发送「{list}」。您可以在订阅偏好中重新订阅。",
      unsubscribedTitle: "您已退订「{list}」",
    },
    preferences: {
      brokenLinkBody:
        "链接可能在复制时被截断。请从邮件中重新打开，或使用同一发件人较新邮件中的链接。",
      brokenLinkTitle: "此订阅偏好链接无效",
      intro: "{organization}向 {email} 发送的邮件列表。",
      noListsIntro: "{organization}目前未向 {email} 发送任何列表。",
      noListsOptedOutIntro:
        "{organization}不会再向 {email} 发送资讯或优惠邮件。",
      noListsTitle: "您尚未加入任何列表",
      noticeStopped: "您已停止接收所有营销邮件。",
      noticeSubscribed: "您已订阅「{list}」。",
      noticeUnsubscribed: "您已退订「{list}」。",
      optedOutIntro:
        "{organization}不会向 {email} 发送资讯或优惠邮件。订阅某个列表后，您只会收到该列表的邮件。",
      optedOutTitle: "您已停止接收所有营销邮件",
      rateLimitedBody: "提交的更改过多。请稍等片刻后再试。",
      rateLimitedTitle: "请稍等片刻",
      statusPending: "等待确认",
      statusSubscribed: "已订阅",
      statusSubscribedNow: "刚刚已订阅",
      statusUnsubscribed: "未订阅",
      statusUnsubscribedNow: "刚刚已退订",
      subscribeAriaLabel: "订阅 {list}",
      subscribeButton: "订阅",
      title: "选择您想接收的邮件",
      unsubscribeAriaLabel: "退订 {list}",
      unsubscribeButton: "退订",
    },
    signup: {
      blockedCatchAllError: "请输入有效的个人电子邮箱地址。",
      blockedDisposableError: "请使用非一次性的常用电子邮箱地址。",
      blockedInvalidError: "该电子邮箱地址似乎无效。请检查拼写后重试。",
      blockedNoMxError: "该邮箱域名似乎无法接收邮件。请检查拼写后重试。",
      blockedRoleError:
        "不接受共享或团队邮箱地址（如 info@ 或 support@）。请使用个人电子邮箱地址。",
      blockedUnknownError: "无法验证该电子邮箱地址。请检查拼写后重试。",
      captchaFailedError: "我们无法验证您的提交。请重试。",
      defaultButtonLabel: "订阅",
      defaultSuccessDouble: "请查收您的电子邮件以确认订阅。",
      defaultSuccessSingle: "您已成功订阅。",
      emailLabel: "电子邮箱",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "请将此栏留空",
      invalidEmailError: "请输入如 name@example.com 格式的电子邮箱地址。",
      notFoundBody: "此订阅页面不可用。",
      notFoundTitle: "未找到订阅页面",
      rateLimitedBody: "尝试次数过多。请稍后再试。",
      rateLimitedTitle: "请稍候再试",
      spamHint:
        "没有看到邮件？请检查垃圾邮件文件夹。确认链接将在 {days} 天后过期。",
      submittedTabTitle: "已提交 —",
      submittedTitleDouble: "请查收您的邮件",
      submittedTitleSingle: "您已成功订阅",
      typoDidYouMean: "您是指 {email} 吗？",
      typoKeep: "保留",
      typoUpdatedTo: "已更新为 {email}。",
      typoUseDomain: "使用 {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "链接可能在复制时被截断。请从邮件中重新打开，或使用同一发件人较新邮件中的退订链接。",
      brokenLinkTitle: "此退订链接无效",
      confirmBody: "{organization}将停止向 {email} 发送「{lists}」。",
      confirmOptOutBody:
        "{organization}将停止向 {email} 发送营销邮件。与订单或账户相关的邮件仍可能送达。",
      confirmOptOutTitle: "退订{organization}的邮件？",
      confirmTitle: "退订「{lists}」？",
      noActiveListsBody:
        "发送此邮件的列表已不再有效，因此{organization}不会再向 {email} 发送该列表的邮件。",
      noActiveListsTitle: "没有可退订的有效列表",
      stoppedAllBody:
        "{organization}不会再向 {email} 发送资讯或优惠邮件。与订单或账户相关的邮件仍可能送达。",
      stoppedAllTitle: "您将不再收到来自{organization}的营销邮件",
      unsubscribeButton: "退订",
      unsubscribedBody: "{organization}不会再向 {email} 发送「{lists}」。",
      unsubscribedTitle: "您已退订",
    },
  },
  "zh-TW": {
    common: {
      confirmFailed: "無法確認您的訂閱",
      listAnd: "{a}與{b}",
      listMore: "{shown}以及其他{count}個清單",
      managePreferences: "管理訂閱偏好",
      nothingChanged: "未做任何變更。請稍後再試。",
      pageDidntLoad: "無法載入此頁面",
      stopAllButton: "停止接收所有行銷郵件",
      stopAllPrompt: "不想再收到來自{organization}的任何行銷郵件？",
      stopMarketingFailed: "無法停止行銷郵件",
      subscribeFailed: "訂閱失敗",
      theseEmails: "這些郵件",
      tryAgain: "重試",
      unsubscribeFailed: "取消訂閱失敗",
    },
    confirm: {
      brokenLinkBody:
        "確認連結將在 {days} 天後失效，此連結可能已過期或在複製時被截斷。如果您仍想加入，請重新註冊或聯絡寄件者。",
      brokenLinkTitle: "此確認連結無效",
      confirmBody: "{organization}將向 {email} 寄送「{list}」。",
      confirmButton: "確認訂閱",
      confirmedBody: "{organization}將向 {email} 寄送「{list}」。",
      confirmedTitle: "您已訂閱「{list}」",
      confirmOptedOutNote:
        "您先前已停止接收來自{organization}的所有行銷郵件。確認後僅會恢復「{list}」，其他清單仍維持關閉。",
      confirmTitle: "確認訂閱「{list}」？",
      unsubscribedBody:
        "{organization}不會向 {email} 寄送「{list}」。您可以在訂閱偏好中重新訂閱。",
      unsubscribedTitle: "您已取消訂閱「{list}」",
    },
    preferences: {
      brokenLinkBody:
        "連結可能在複製時被截斷。請從郵件中重新開啟，或使用同一寄件者較新郵件中的連結。",
      brokenLinkTitle: "此訂閱偏好連結無效",
      intro: "{organization}向 {email} 寄送的郵件清單。",
      noListsIntro: "{organization}目前未向 {email} 寄送任何清單。",
      noListsOptedOutIntro:
        "{organization}不會再向 {email} 寄送電子報或優惠訊息。",
      noListsTitle: "您尚未加入任何清單",
      noticeStopped: "您已停止接收所有行銷郵件。",
      noticeSubscribed: "您已訂閱「{list}」。",
      noticeUnsubscribed: "您已取消訂閱「{list}」。",
      optedOutIntro:
        "{organization}不會向 {email} 寄送電子報或優惠訊息。訂閱某個清單後，您只會收到該清單的郵件。",
      optedOutTitle: "您已停止接收所有行銷郵件",
      rateLimitedBody: "提交的變更過多。請稍候片刻再試。",
      rateLimitedTitle: "請稍候片刻",
      statusPending: "等待確認",
      statusSubscribed: "已訂閱",
      statusSubscribedNow: "剛剛已訂閱",
      statusUnsubscribed: "未訂閱",
      statusUnsubscribedNow: "剛剛已取消訂閱",
      subscribeAriaLabel: "訂閱 {list}",
      subscribeButton: "訂閱",
      title: "選擇您想接收的郵件",
      unsubscribeAriaLabel: "取消訂閱 {list}",
      unsubscribeButton: "取消訂閱",
    },
    signup: {
      blockedCatchAllError: "請輸入有效的個人電子郵件地址。",
      blockedDisposableError: "請使用非一次性的常用電子郵件地址。",
      blockedInvalidError: "該電子郵件地址似乎無效。請檢查拼字後再試。",
      blockedNoMxError: "該電子郵件網域似乎無法接收郵件。請檢查拼字後再試。",
      blockedRoleError:
        "不接受共用或團隊電子郵件地址（例如 info@ 或 support@）。請使用個人電子郵件地址。",
      blockedUnknownError: "無法驗證該電子郵件地址。請檢查拼字後再試。",
      captchaFailedError: "我們無法驗證您的提交。請再試一次。",
      defaultButtonLabel: "訂閱",
      defaultSuccessDouble: "請檢查您的電子郵件以確認訂閱。",
      defaultSuccessSingle: "您已成功訂閱。",
      emailLabel: "電子郵件地址",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "請將此欄位留空",
      invalidEmailError: "請輸入如 name@example.com 的電子郵件地址。",
      notFoundBody: "此訂閱頁面無法使用。",
      notFoundTitle: "找不到訂閱頁面",
      rateLimitedBody: "嘗試次數過多。請稍後再試。",
      rateLimitedTitle: "請稍候再試",
      spamHint:
        "沒有看到郵件？請檢查垃圾郵件資料夾。確認連結將在 {days} 天後失效。",
      submittedTabTitle: "已提交 —",
      submittedTitleDouble: "請檢查您的郵件",
      submittedTitleSingle: "您已成功訂閱",
      typoDidYouMean: "您是指 {email} 嗎？",
      typoKeep: "保留",
      typoUpdatedTo: "已更新為 {email}。",
      typoUseDomain: "使用 {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "連結可能在複製時被截斷。請從郵件中重新開啟，或使用同一寄件者較新郵件中的取消訂閱連結。",
      brokenLinkTitle: "此取消訂閱連結無效",
      confirmBody: "{organization}將停止向 {email} 寄送「{lists}」。",
      confirmOptOutBody:
        "{organization}將停止向 {email} 寄送行銷郵件。與訂單或帳號相關的郵件仍可能會送達。",
      confirmOptOutTitle: "取消訂閱{organization}的郵件？",
      confirmTitle: "取消訂閱「{lists}」？",
      noActiveListsBody:
        "寄送此郵件的清單已不再有效，因此{organization}不會再向 {email} 寄送該清單的郵件。",
      noActiveListsTitle: "沒有可取消訂閱的有效清單",
      stoppedAllBody:
        "{organization}不會再向 {email} 寄送電子報或優惠訊息。與訂單或帳號相關的郵件仍可能會送達。",
      stoppedAllTitle: "您將不再收到來自{organization}的行銷郵件",
      unsubscribeButton: "取消訂閱",
      unsubscribedBody: "{organization}不會再向 {email} 寄送「{lists}」。",
      unsubscribedTitle: "您已取消訂閱",
    },
  },
};
