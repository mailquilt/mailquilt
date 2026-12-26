import type { PublicPagesCopy } from "../i18n-types.ts";

export type EuropeEastRtlLocale =
  | "ar"
  | "bg"
  | "el"
  | "fa"
  | "he"
  | "hr"
  | "ru"
  | "sl"
  | "sr"
  | "tr"
  | "uk"
  | "ur";

export const EUROPE_EAST_RTL_COPY: Readonly<
  Record<EuropeEastRtlLocale, PublicPagesCopy>
> = {
  ar: {
    common: {
      confirmFailed: "تعذر تأكيد اشتراكك",
      listAnd: "{a} و{b}",
      listMore: "{shown} و{count} أخرى",
      managePreferences: "إدارة التفضيلات",
      nothingChanged: "لم يتغير شيء. يرجى المحاولة مرة أخرى بعد قليل.",
      pageDidntLoad: "تعذر تحميل هذه الصفحة",
      stopAllButton: "إيقاف جميع الرسائل التسويقية",
      stopAllPrompt: "لا ترغب في تلقي أي رسائل تسويقية من {organization}؟",
      stopMarketingFailed: "تعذر إيقاف الرسائل التسويقية",
      subscribeFailed: "تعذر الاشتراك",
      theseEmails: "هذه الرسائل",
      tryAgain: "حاول مرة أخرى",
      unsubscribeFailed: "تعذر إلغاء الاشتراك",
    },
    confirm: {
      brokenLinkBody:
        "تنتهي صلاحية روابط التأكيد بعد {days} أيام، وقد يكون هذا الرابط قد انتهت صلاحيته أو اقتُطع عند نسخه. يرجى التسجيل مجددًا أو التواصل مع المرسِل.",
      brokenLinkTitle: "رابط التأكيد هذا لا يعمل",
      confirmBody: "سترسل {organization} رسائل {list} إلى {email}.",
      confirmButton: "تأكيد الاشتراك",
      confirmedBody: "سترسل {organization} رسائل {list} إلى {email}.",
      confirmedTitle: "تم اشتراكك في {list}",
      confirmOptedOutNote:
        "لقد أوقفت سابقًا جميع الرسائل التسويقية من {organization}. سيؤدي التأكيد إلى استئناف {list} فقط؛ وستبقى القوائم الأخرى متوقفة.",
      confirmTitle: "هل تؤكد اشتراكك في {list}؟",
      unsubscribedBody:
        "لن ترسل {organization} رسائل {list} إلى {email}. يمكنك إعادة الاشتراك من صفحة التفضيلات.",
      unsubscribedTitle: "تم إلغاء اشتراكك في {list}",
    },
    preferences: {
      brokenLinkBody:
        "ربما اقتُطع الرابط عند نسخه. افتحه مجددًا من رسالة البريد الإلكتروني أو استخدم الرابط الموجود في رسالة أحدث من نفس المرسِل.",
      brokenLinkTitle: "رابط التفضيلات هذا لا يعمل",
      intro: "القوائم التي ترسلها {organization} إلى {email}.",
      noListsIntro: "لا ترسل {organization} أي قوائم إلى {email}.",
      noListsOptedOutIntro:
        "لن ترسل {organization} نشرات أو عروضًا إلى {email} مرة أخرى.",
      noListsTitle: "لست مشتركًا في أي قائمة",
      noticeStopped: "لقد أوقفت جميع الرسائل التسويقية.",
      noticeSubscribed: "تم اشتراكك في {list}.",
      noticeUnsubscribed: "تم إلغاء اشتراكك من {list}.",
      optedOutIntro:
        "لن ترسل {organization} نشرات أو عروضًا إلى {email}. اشترك في أي قائمة لتلقي رسائلها فقط دون غيرها.",
      optedOutTitle: "لقد أوقفت جميع الرسائل التسويقية",
      rateLimitedBody:
        "تم إرسال عدد كبير جدًا من التغييرات. انتظر قليلًا ثم حاول مرة أخرى.",
      rateLimitedTitle: "يرجى الانتظار قليلًا",
      statusPending: "بانتظار التأكيد",
      statusSubscribed: "تصلك هذه الرسائل",
      statusSubscribedNow: "تم الاشتراك للتو",
      statusUnsubscribed: "لا تصلك هذه الرسائل",
      statusUnsubscribedNow: "تم إلغاء الاشتراك للتو",
      subscribeAriaLabel: "الاشتراك في {list}",
      subscribeButton: "اشتراك",
      title: "اختر الرسائل التي تود استلامها",
      unsubscribeAriaLabel: "إلغاء الاشتراك من {list}",
      unsubscribeButton: "إلغاء الاشتراك",
    },
    signup: {
      blockedCatchAllError: "يرجى إدخال عنوان بريد إلكتروني شخصي صالح.",
      blockedDisposableError: "يرجى استخدام عنوان بريد إلكتروني غير مؤقت.",
      blockedInvalidError:
        "لا يبدو أن عنوان البريد الإلكتروني هذا صالح. تحقق من وجود أخطاء إملائية وحاول مرة أخرى.",
      blockedNoMxError:
        "لا يبدو أن نطاق البريد الإلكتروني هذا يستقبل الرسائل. تحقق من الأخطاء وحاول مرة أخرى.",
      blockedRoleError:
        "لا تُقبل عناوين البريد المشتركة أو عناوين الفرق (مثل info@ أو support@). يرجى استخدام بريد إلكتروني شخصي.",
      blockedUnknownError:
        "تعذر التحقق من عنوان البريد الإلكتروني هذا. تحقق من الأخطاء وحاول مرة أخرى.",
      captchaFailedError: "تعذر التحقق من إرسالك. يرجى المحاولة مرة أخرى.",
      defaultButtonLabel: "اشتراك",
      defaultSuccessDouble: "تحقق من بريدك الإلكتروني لتأكيد اشتراكك.",
      defaultSuccessSingle: "تم اشتراكك بنجاح.",
      emailLabel: "البريد الإلكتروني",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "اترك هذا الحقل فارغًا",
      invalidEmailError: "أدخل عنوان بريد إلكتروني صالح مثل name@example.com.",
      notFoundBody: "صفحة الاشتراك هذه غير متوفرة.",
      notFoundTitle: "صفحة الاشتراك غير موجودة",
      rateLimitedBody: "محاولات كثيرة جدًا. يرجى المحاولة بعد قليل.",
      rateLimitedTitle: "يرجى التمهل قليلًا",
      spamHint:
        "لا تجد الرسالة؟ تحقق من مجلد الرسائل غير المرغوب فيها. تنتهي صلاحية روابط التأكيد بعد {days} أيام.",
      submittedTabTitle: "تم الإرسال —",
      submittedTitleDouble: "تحقق من بريدك الإلكتروني",
      submittedTitleSingle: "تم اشتراكك بنجاح",
      typoDidYouMean: "هل قصدت {email}؟",
      typoKeep: "الإبقاء",
      typoUpdatedTo: "تم التحديث إلى {email}.",
      typoUseDomain: "استخدام {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "ربما اقتُطع الرابط عند نسخه. افتحه مجددًا من رسالة البريد الإلكتروني أو استخدم رابط إلغاء الاشتراك في رسالة أحدث من نفس المرسِل.",
      brokenLinkTitle: "رابط إلغاء الاشتراك هذا لا يعمل",
      confirmBody: "ستتوقف {organization} عن إرسال {lists} إلى {email}.",
      confirmOptOutBody:
        "ستتوقف {organization} عن إرسال الرسائل التسويقية إلى {email}. قد تستمر في تلقي رسائل حول الطلبات أو حسابك.",
      confirmOptOutTitle: "إلغاء الاشتراك من {organization}؟",
      confirmTitle: "إلغاء الاشتراك من {lists}؟",
      noActiveListsBody:
        "القائمة التي أُرسلت إليها هذه الرسالة لم تعد نشطة، لذا لن ترسل {organization} رسائل منها إلى {email} مرة أخرى.",
      noActiveListsTitle: "لا توجد قائمة نشطة لإلغاء الاشتراك منها",
      stoppedAllBody:
        "لن ترسل {organization} نشرات أو عروضًا إلى {email} مرة أخرى. قد تستمر في تلقي رسائل حول الطلبات أو حسابك.",
      stoppedAllTitle: "لن تصلك رسائل تسويقية من {organization}",
      unsubscribeButton: "إلغاء الاشتراك",
      unsubscribedBody:
        "لن ترسل {organization} رسائل {lists} إلى {email} مرة أخرى.",
      unsubscribedTitle: "تم إلغاء اشتراكك",
    },
  },
  bg: {
    common: {
      confirmFailed: "Потвърждаването на абонамента не бе успешно",
      listAnd: "{a} и {b}",
      listMore: "{shown} и още {count}",
      managePreferences: "Управление на предпочитанията",
      nothingChanged: "Нищо не бе променено. Опитайте отново след малко.",
      pageDidntLoad: "Тази страница не можа да се зареди",
      stopAllButton: "Спри всички маркетингови имейли",
      stopAllPrompt:
        "Не желаете да получавате никакви маркетингови имейли от {organization}?",
      stopMarketingFailed: "Спирането на маркетинговите имейли не бе успешно",
      subscribeFailed: "Абонирането не бе успешно",
      theseEmails: "тези имейли",
      tryAgain: "Опитайте отново",
      unsubscribeFailed: "Отписването не бе успешно",
    },
    confirm: {
      brokenLinkBody:
        "Връзките за потвърждение изтичат след {days} дни и тази може да е изтекла или съкратена при копиране. Абонирайте се отново или се свържете с подателя.",
      brokenLinkTitle: "Тази връзка за потвърждение не работи",
      confirmBody: "{organization} ще изпраща {list} до {email}.",
      confirmButton: "Потвърдете абонамента",
      confirmedBody: "{organization} ще изпраща {list} до {email}.",
      confirmedTitle: "Абонирани сте за {list}",
      confirmOptedOutNote:
        "Преди това спряхте всички маркетингови имейли от {organization}. Потвърждаването възобновява само {list}; останалите списъци остават изключени.",
      confirmTitle: "Да потвърдим ли абонамента ви за {list}?",
      unsubscribedBody:
        "{organization} няма да изпраща {list} до {email}. Можете да се абонирате отново в предпочитанията си.",
      unsubscribedTitle: "Отписахте се от {list}",
    },
    preferences: {
      brokenLinkBody:
        "Възможно е да е била съкратена при копиране. Отворете я отново от имейла или използвайте връзката в по-нов имейл от същия подател.",
      brokenLinkTitle: "Тази връзка за предпочитания не работи",
      intro: "Списъците, които {organization} изпраща до {email}.",
      noListsIntro: "{organization} не изпраща никакви списъци до {email}.",
      noListsOptedOutIntro:
        "{organization} няма да изпраща повече бюлетини или оферти до {email}.",
      noListsTitle: "Не сте в нито един списък",
      noticeStopped: "Спряхте всички маркетингови имейли.",
      noticeSubscribed: "Абонирани сте за {list}.",
      noticeUnsubscribed: "Отписани сте от {list}.",
      optedOutIntro:
        "{organization} няма да изпраща бюлетини или оферти до {email}. Абонирайте се за списък, за да получавате само него и нищо друго.",
      optedOutTitle: "Спряхте всички маркетингови имейли",
      rateLimitedBody:
        "Бяха изпратени твърде много промени. Изчакайте малко и опитайте отново.",
      rateLimitedTitle: "Изчакайте за момент",
      statusPending: "Изчаква потвърждение",
      statusSubscribed: "Получавате тези писма",
      statusSubscribedNow: "Току-що абониран",
      statusUnsubscribed: "Не получавате тези писма",
      statusUnsubscribedNow: "Току-що отписан",
      subscribeAriaLabel: "Абониране за {list}",
      subscribeButton: "Абониране",
      title: "Изберете какво да получавате",
      unsubscribeAriaLabel: "Отписване от {list}",
      unsubscribeButton: "Отписване",
    },
    signup: {
      blockedCatchAllError: "Моля, въведете валиден личен имейл адрес.",
      blockedDisposableError:
        "Моля, използвайте постоянен, а не временен имейл адрес.",
      blockedInvalidError:
        "Този имейл адрес не изглежда валиден. Проверете за печатни грешки и опитайте отново.",
      blockedNoMxError:
        "Този домейн не изглежда да приема имейли. Проверете за печатни грешки и опитайте отново.",
      blockedRoleError:
        "Споделени или екипни адреси (като info@ или support@) не се приемат. Моля, използвайте личен имейл адрес.",
      blockedUnknownError:
        "Този имейл адрес не можа да бъде проверен. Проверете за печатни грешки и опитайте отново.",
      captchaFailedError:
        "Не успяхме да проверим изпращането ви. Моля, опитайте отново.",
      defaultButtonLabel: "Абониране",
      defaultSuccessDouble: "Проверете имейла си, за да потвърдите абонамента.",
      defaultSuccessSingle: "Абонирани сте.",
      emailLabel: "Имейл адрес",
      emailPlaceholder: "ime@example.com",
      honeypotLabel: "Оставете това поле празно",
      invalidEmailError: "Въведете имейл адрес като ime@example.com.",
      notFoundBody: "Тази страница за абониране не е налична.",
      notFoundTitle: "Страницата за абониране не е намерена",
      rateLimitedBody: "Твърде много опити. Моля, опитайте отново след малко.",
      rateLimitedTitle: "Изчакайте малко",
      spamHint:
        "Не виждате имейла? Проверете папката за спам. Връзките за потвърждение изтичат след {days} дни.",
      submittedTabTitle: "Изпратено —",
      submittedTitleDouble: "Проверете имейла си",
      submittedTitleSingle: "Абонирани сте",
      typoDidYouMean: "Имахте предвид {email}?",
      typoKeep: "Запази",
      typoUpdatedTo: "Обновено на {email}.",
      typoUseDomain: "Използвай {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Възможно е да е била съкратена при копиране. Отворете я отново от имейла или използвайте връзката за отписване в по-нов имейл от същия подател.",
      brokenLinkTitle: "Тази връзка за отписване не работи",
      confirmBody: "{organization} ще спре да изпраща {lists} до {email}.",
      confirmOptOutBody:
        "{organization} ще спре да изпраща маркетингови имейли до {email}. Имейли за поръчка или профила ви все още може да пристигат.",
      confirmOptOutTitle: "Отписване от {organization}?",
      confirmTitle: "Отписване от {lists}?",
      noActiveListsBody:
        "Списъкът, до който е изпратен този имейл, вече не е активен, така че {organization} няма да изпраща повече писма от него до {email}.",
      noActiveListsTitle: "Няма активен списък за отписване",
      stoppedAllBody:
        "{organization} няма да изпраща повече бюлетини или оферти до {email}. Имейли за поръчка или профила ви все още може да пристигат.",
      stoppedAllTitle:
        "Няма да получавате маркетингови имейли от {organization}",
      unsubscribeButton: "Отписване",
      unsubscribedBody:
        "{organization} няма да изпраща повече {lists} до {email}.",
      unsubscribedTitle: "Отписани сте",
    },
  },
  el: {
    common: {
      confirmFailed: "Η επιβεβαίωση της εγγραφής σας απέτυχε",
      listAnd: "{a} και {b}",
      listMore: "{shown} και {count} ακόμη",
      managePreferences: "Διαχείριση προτιμήσεων",
      nothingChanged: "Δεν άλλαξε τίποτα. Δοκιμάστε ξανά σε λίγο.",
      pageDidntLoad: "Αυτή η σελίδα δεν φορτώθηκε",
      stopAllButton: "Διακοπή όλων των προωθητικών email",
      stopAllPrompt:
        "Δεν θέλετε να λαμβάνετε κανένα προωθητικό email από {organization};",
      stopMarketingFailed: "Η διακοπή των προωθητικών email απέτυχε",
      subscribeFailed: "Η εγγραφή απέτυχε",
      theseEmails: "αυτά τα email",
      tryAgain: "Δοκιμάστε ξανά",
      unsubscribeFailed: "Η διαγραφή απέτυχε",
    },
    confirm: {
      brokenLinkBody:
        "Οι σύνδεσμοι επιβεβαίωσης λήγουν μετά από {days} ημέρες και αυτός μπορεί να έχει λήξει ή να έχει κοπεί κατά την αντιγραφή. Εγγραφείτε ξανά ή επικοινωνήστε με τον αποστολέα.",
      brokenLinkTitle: "Αυτός ο σύνδεσμος επιβεβαίωσης δεν λειτουργεί",
      confirmBody:
        "Ο οργανισμός {organization} θα στέλνει το {list} στο {email}.",
      confirmButton: "Επιβεβαίωση εγγραφής",
      confirmedBody:
        "Ο οργανισμός {organization} θα στέλνει το {list} στο {email}.",
      confirmedTitle: "Εγγραφήκατε στη λίστα {list}",
      confirmOptedOutNote:
        "Προηγουμένως διακόψατε όλα τα προωθητικά email από {organization}. Η επιβεβαίωση επαναφέρει μόνο τη λίστα {list}· οι υπόλοιπες παραμένουν ανενεργές.",
      confirmTitle: "Επιβεβαίωση εγγραφής στη λίστα {list};",
      unsubscribedBody:
        "Ο οργανισμός {organization} δεν θα στέλνει το {list} στο {email}. Μπορείτε να εγγραφείτε ξανά από τις προτιμήσεις σας.",
      unsubscribedTitle: "Διαγραφήκατε από τη λίστα {list}",
    },
    preferences: {
      brokenLinkBody:
        "Μπορεί να κόπηκε κατά την αντιγραφή. Ανοίξτε τον ξανά από το email ή χρησιμοποιήστε τον σύνδεσμο σε ένα νεότερο μήνυμα από τον ίδιο αποστολέα.",
      brokenLinkTitle: "Αυτός ο σύνδεσμος προτιμήσεων δεν λειτουργεί",
      intro: "Οι λίστες που στέλνει ο οργανισμός {organization} στο {email}.",
      noListsIntro:
        "Ο οργανισμός {organization} δεν στέλνει καμία λίστα στο {email}.",
      noListsOptedOutIntro:
        "Ο οργανισμός {organization} δεν θα στείλει ξανά ενημερωτικά δελτία ή προσφορές στο {email}.",
      noListsTitle: "Δεν βρίσκεστε σε καμία λίστα",
      noticeStopped: "Διακόψατε όλα τα προωθητικά email.",
      noticeSubscribed: "Εγγραφήκατε στη λίστα {list}.",
      noticeUnsubscribed: "Διαγραφήκατε από τη λίστα {list}.",
      optedOutIntro:
        "Ο οργανισμός {organization} δεν θα στέλνει ενημερωτικά δελτία ή προσφορές στο {email}. Εγγραφείτε σε μια λίστα για να λαμβάνετε μόνο αυτήν.",
      optedOutTitle: "Διακόψατε όλα τα προωθητικά email",
      rateLimitedBody:
        "Υποβλήθηκαν πάρα πολλές αλλαγές. Περιμένετε λίγο και δοκιμάστε ξανά.",
      rateLimitedTitle: "Περιμένετε μια στιγμή",
      statusPending: "Αναμονή επιβεβαίωσης",
      statusSubscribed: "Τα λαμβάνετε",
      statusSubscribedNow: "Μόλις εγγραφήκατε",
      statusUnsubscribed: "Δεν τα λαμβάνετε",
      statusUnsubscribedNow: "Μόλις διαγραφήκατε",
      subscribeAriaLabel: "Εγγραφή σε {list}",
      subscribeButton: "Εγγραφή",
      title: "Επιλέξτε τι λαμβάνετε",
      unsubscribeAriaLabel: "Διαγραφή από {list}",
      unsubscribeButton: "Διαγραφή",
    },
    signup: {
      blockedCatchAllError: "Εισαγάγετε μια έγκυρη προσωπική διεύθυνση email.",
      blockedDisposableError:
        "Χρησιμοποιήστε μια μόνιμη και όχι προσωρινή διεύθυνση email.",
      blockedInvalidError:
        "Αυτή η διεύθυνση email δεν φαίνεται έγκυρη. Ελέγξτε για τυπογραφικά λάθη και δοκιμάστε ξανά.",
      blockedNoMxError:
        "Αυτό το domain δεν φαίνεται να δέχεται email. Ελέγξτε για τυπογραφικά λάθη και δοκιμάστε ξανά.",
      blockedRoleError:
        "Δεν γίνονται δεκτές κοινόχρηστες ή ομαδικές διευθύνσεις (όπως info@ ή support@). Χρησιμοποιήστε προσωπικό email.",
      blockedUnknownError:
        "Δεν ήταν δυνατή η επαλήθευση αυτής της διεύθυνσης email. Ελέγξτε για λάθη και δοκιμάστε ξανά.",
      captchaFailedError:
        "Δεν μπορέσαμε να επαληθεύσουμε την υποβολή σας. Δοκιμάστε ξανά.",
      defaultButtonLabel: "Εγγραφή",
      defaultSuccessDouble:
        "Ελέγξτε το email σας για να επιβεβαιώσετε την εγγραφή σας.",
      defaultSuccessSingle: "Εγγραφήκατε επιτυχώς.",
      emailLabel: "Διεύθυνση email",
      emailPlaceholder: "onoma@example.com",
      honeypotLabel: "Αφήστε αυτό το πεδίο κενό",
      invalidEmailError:
        "Εισαγάγετε μια διεύθυνση email όπως onoma@example.com.",
      notFoundBody: "Αυτή η σελίδα εγγραφής δεν είναι διαθέσιμη.",
      notFoundTitle: "Η σελίδα εγγραφής δεν βρέθηκε",
      rateLimitedBody: "Πάρα πολλές προσπάθειες. Δοκιμάστε ξανά σε λίγο.",
      rateLimitedTitle: "Περιμένετε λίγο",
      spamHint:
        "Δεν βλέπετε το email; Ελέγξτε τον φάκελο ανεπιθύμητης αλληλογραφίας. Οι σύνδεσμοι επιβεβαίωσης λήγουν μετά από {days} ημέρες.",
      submittedTabTitle: "Υποβλήθηκε —",
      submittedTitleDouble: "Ελέγξτε το email σας",
      submittedTitleSingle: "Εγγραφήκατε",
      typoDidYouMean: "Εννοούσατε {email};",
      typoKeep: "Διατήρηση",
      typoUpdatedTo: "Ενημερώθηκε σε {email}.",
      typoUseDomain: "Χρήση {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Μπορεί να κόπηκε κατά την αντιγραφή. Ανοίξτε τον ξανά από το email ή χρησιμοποιήστε τον σύνδεσμο διαγραφής σε νεότερο email από τον ίδιο αποστολέα.",
      brokenLinkTitle: "Αυτός ο σύνδεσμος διαγραφής δεν λειτουργεί",
      confirmBody:
        "Ο οργανισμός {organization} θα σταματήσει να στέλνει {lists} στο {email}.",
      confirmOptOutBody:
        "Ο οργανισμός {organization} θα σταματήσει να στέλνει προωθητικά email στο {email}. Email για παραγγελίες ή τον λογαριασμό σας ενδέχεται να συνεχίσουν να φτάνουν.",
      confirmOptOutTitle: "Διαγραφή από {organization};",
      confirmTitle: "Διαγραφή από {lists};",
      noActiveListsBody:
        "Η λίστα στην οποία στάλθηκε αυτό το email δεν είναι πλέον ενεργή, επομένως ο οργανισμός {organization} δεν θα στείλει ξανά email από αυτήν στο {email}.",
      noActiveListsTitle: "Δεν υπάρχει ενεργή λίστα για διαγραφή",
      stoppedAllBody:
        "Ο οργανισμός {organization} δεν θα στείλει ξανά ενημερωτικά δελτία ή προσφορές στο {email}. Email για παραγγελίες ή τον λογαριασμό σας ενδέχεται να συνεχίσουν να φτάνουν.",
      stoppedAllTitle:
        "Δεν θα λαμβάνετε πλέον προωθητικά email από {organization}",
      unsubscribeButton: "Διαγραφή",
      unsubscribedBody:
        "Ο οργανισμός {organization} δεν θα στείλει ξανά {lists} στο {email}.",
      unsubscribedTitle: "Διαγραφήκατε",
    },
  },
  fa: {
    common: {
      confirmFailed: "تأیید اشتراک شما انجام نشد",
      listAnd: "{a} و {b}",
      listMore: "{shown} و {count} مورد دیگر",
      managePreferences: "مدیریت تنظیمات",
      nothingChanged: "چیزی تغییر نکرد. چند لحظه دیگر دوباره تلاش کنید.",
      pageDidntLoad: "این صفحه بارگیری نشد",
      stopAllButton: "توقف همه ایمیل‌های بازاریابی",
      stopAllPrompt:
        "نمی‌خواهید هیچ ایمیل بازاریابی از {organization} دریافت کنید؟",
      stopMarketingFailed: "توقف ایمیل‌های بازاریابی انجام نشد",
      subscribeFailed: "عضویت انجام نشد",
      theseEmails: "این ایمیل‌ها",
      tryAgain: "تلاش دوباره",
      unsubscribeFailed: "لغو اشتراک انجام نشد",
    },
    confirm: {
      brokenLinkBody:
        "پیوندهای تأیید پس از {days} روز منقضی می‌شوند و ممکن است این پیوند منقضی شده یا هنگام کپی ناقص شده باشد. دوباره ثبت‌نام کنید یا با فرستنده تماس بگیرید.",
      brokenLinkTitle: "این پیوند تأیید کار نمی‌کند",
      confirmBody:
        "{organization} پیام‌های {list} را به {email} ارسال خواهد کرد.",
      confirmButton: "تأیید اشتراک",
      confirmedBody:
        "{organization} پیام‌های {list} را به {email} ارسال خواهد کرد.",
      confirmedTitle: "در {list} عضو شدید",
      confirmOptedOutNote:
        "شما پیش‌تر همه ایمیل‌های بازاریابی {organization} را متوقف کرده بودید. تأیید فقط {list} را دوباره فعال می‌کند و سایر فهرست‌ها غیرفعال می‌مانند.",
      confirmTitle: "آیا عضویت خود در {list} را تأیید می‌کنید؟",
      unsubscribedBody:
        "{organization} پیام‌های {list} را به {email} ارسال نخواهد کرد. در تنظیمات می‌توانید دوباره عضو شوید.",
      unsubscribedTitle: "اشتراک شما از {list} لغو شده است",
    },
    preferences: {
      brokenLinkBody:
        "ممکن است هنگام کپی کردن ناقص شده باشد. آن را دوباره از ایمیل باز کنید یا از پیوند ایمیل جدیدتر همان فرستنده استفاده کنید.",
      brokenLinkTitle: "این پیوند تنظیمات کار نمی‌کند",
      intro: "فهرست‌هایی که {organization} به {email} ارسال می‌کند.",
      noListsIntro: "{organization} هیچ فهرستی به {email} ارسال نمی‌کند.",
      noListsOptedOutIntro:
        "{organization} دیگر خبرنامه یا پیشنهادی به {email} ارسال نخواهد کرد.",
      noListsTitle: "در هیچ فهرستی عضو نیستید",
      noticeStopped: "همه ایمیل‌های بازاریابی را متوقف کردید.",
      noticeSubscribed: "در {list} عضو شدید.",
      noticeUnsubscribed: "اشتراک شما از {list} لغو شد.",
      optedOutIntro:
        "{organization} خبرنامه یا پیشنهادی به {email} ارسال نخواهد کرد. برای دریافت مجدد فقط یک فهرست، در آن عضو شوید.",
      optedOutTitle: "همه ایمیل‌های بازاریابی را متوقف کردید",
      rateLimitedBody:
        "تعداد تغییرات بسیار زیاد است. کمی صبر کنید و دوباره تلاش کنید.",
      rateLimitedTitle: "لطفاً کمی صبر کنید",
      statusPending: "در انتظار تأیید",
      statusSubscribed: "این ایمیل‌ها را دریافت می‌کنید",
      statusSubscribedNow: "هم‌اکنون عضو شدید",
      statusUnsubscribed: "این ایمیل‌ها را دریافت نمی‌کنید",
      statusUnsubscribedNow: "هم‌اکنون لغو شد",
      subscribeAriaLabel: "عضویت در {list}",
      subscribeButton: "عضویت",
      title: "انتخاب کنید چه ایمیل‌هایی دریافت کنید",
      unsubscribeAriaLabel: "لغو اشتراک از {list}",
      unsubscribeButton: "لغو اشتراک",
    },
    signup: {
      blockedCatchAllError: "لطفاً یک نشانی ایمیل شخصی معتبر وارد کنید.",
      blockedDisposableError: "لطفاً از نشانی ایمیل غیرموقت استفاده کنید.",
      blockedInvalidError:
        "این نشانی ایمیل معتبر به نظر نمی‌رسد. غلط املایی را بررسی کنید و دوباره تلاش کنید.",
      blockedNoMxError:
        "به نظر می‌رسد این دامنه ایمیل دریافت نمی‌کند. غلط املایی را بررسی کنید و دوباره تلاش کنید.",
      blockedRoleError:
        "نشانی‌های اشتراکی یا تیمی (مانند info@ یا support@) پذیرفته نمی‌شوند. لطفاً از ایمیل شخصی استفاده کنید.",
      blockedUnknownError:
        "امکان بررسی این نشانی ایمیل وجود نداشت. غلط املایی را بررسی کنید و دوباره تلاش کنید.",
      captchaFailedError: "تأیید ارسال شما ممکن نشد. لطفاً دوباره تلاش کنید.",
      defaultButtonLabel: "عضویت",
      defaultSuccessDouble: "برای تأیید اشتراک، ایمیل خود را بررسی کنید.",
      defaultSuccessSingle: "عضویت شما ثبت شد.",
      emailLabel: "نشانی ایمیل",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "این فیلد را خالی بگذارید",
      invalidEmailError: "یک ایمیل معتبر مانند name@example.com وارد کنید.",
      notFoundBody: "این صفحه عضویت در دسترس نیست.",
      notFoundTitle: "صفحه عضویت یافت نشد",
      rateLimitedBody: "تعداد تلاش‌ها زیاد است. چند لحظه دیگر دوباره تلاش کنید.",
      rateLimitedTitle: "کمی آهسته‌تر",
      spamHint:
        "ایمیل را نمی‌بینید؟ پوشه هرزنامه (Spam) را بررسی کنید. پیوندهای تأیید پس از {days} روز منقضی می‌شوند.",
      submittedTabTitle: "ارسال شد —",
      submittedTitleDouble: "ایمیل خود را بررسی کنید",
      submittedTitleSingle: "عضویت شما ثبت شد",
      typoDidYouMean: "آیا منظورتان {email} بود؟",
      typoKeep: "نگه دار",
      typoUpdatedTo: "به {email} تغییر یافت.",
      typoUseDomain: "استفاده از {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "ممکن است هنگام کپی کردن ناقص شده باشد. آن را دوباره از ایمیل باز کنید یا از پیوند لغو اشتراک در ایمیل جدیدتر همان فرستنده استفاده کنید.",
      brokenLinkTitle: "این پیوند لغو اشتراک کار نمی‌کند",
      confirmBody:
        "{organization} ارسال {lists} به {email} را متوقف خواهد کرد.",
      confirmOptOutBody:
        "{organization} ارسال ایمیل‌های بازاریابی به {email} را متوقف خواهد کرد. ایمیل‌های مربوط به سفارش یا حساب شما ممکن است همچنان ارسال شوند.",
      confirmOptOutTitle: "لغو اشتراک از {organization}؟",
      confirmTitle: "لغو اشتراک از {lists}؟",
      noActiveListsBody:
        "فهرستی که این ایمیل به آن ارسال شده دیگر فعال نیست، بنابراین {organization} دیگر ایمیلی از آن به {email} ارسال نخواهد کرد.",
      noActiveListsTitle: "فهرست فعالی برای لغو اشتراک وجود ندارد",
      stoppedAllBody:
        "{organization} دیگر خبرنامه یا پیشنهادی به {email} ارسال نخواهد کرد. ایمیل‌های مربوط به سفارش یا حساب شما ممکن است همچنان ارسال شوند.",
      stoppedAllTitle:
        "دیگر ایمیل بازاریابی از {organization} دریافت نخواهید کرد",
      unsubscribeButton: "لغو اشتراک",
      unsubscribedBody:
        "{organization} دیگر {lists} را به {email} ارسال نخواهد کرد.",
      unsubscribedTitle: "اشتراک شما لغو شد",
    },
  },
  he: {
    common: {
      confirmFailed: "אישור ההרשמה נכשל",
      listAnd: "{a} ו-{b}",
      listMore: "{shown} ועוד {count}",
      managePreferences: "ניהול העדפות",
      nothingChanged: "דבר לא השתנה. נסו שוב בעוד רגע.",
      pageDidntLoad: "הדף לא נטען",
      stopAllButton: "עצירת כל הודעות השיווק",
      stopAllPrompt: "לא רוצים לקבל שום הודעת שיווק מ-{organization}?",
      stopMarketingFailed: "עצירת הודעות השיווק נכשלה",
      subscribeFailed: "ההרשמה נכשלה",
      theseEmails: "הודעות אלה",
      tryAgain: "נסו שוב",
      unsubscribeFailed: "ההסרה מרשימת התפוצה נכשלה",
    },
    confirm: {
      brokenLinkBody:
        "תוקף קישורי האישור פג לאחר {days} ימים, וייתכן שקישור זה פג תוקף או נקטע בעת ההעתקה. הירשמו שוב או צרו קשר עם השולח.",
      brokenLinkTitle: "קישור האישור הזה אינו פעיל",
      confirmBody: "{organization} ישלחו את {list} אל {email}.",
      confirmButton: "אישור ההרשמה",
      confirmedBody: "{organization} ישלחו את {list} אל {email}.",
      confirmedTitle: "נרשמתם אל {list}",
      confirmOptedOutNote:
        "בעבר עצרתם את כל הודעות השיווק מ-{organization}. אישור יחדש את {list} בלבד; רשימות אחרות יישארו כבויות.",
      confirmTitle: "לאשר את ההרשמה אל {list}?",
      unsubscribedBody:
        "{organization} לא ישלחו את {list} אל {email}. ניתן להירשם שוב בהעדפות.",
      unsubscribedTitle: "הוסרתם מרשימת {list}",
    },
    preferences: {
      brokenLinkBody:
        "ייתכן שהקישור נקטע בעת ההעתקה. פתחו אותו שוב מתוך האימייל, או השתמשו בקישור מתוך אימייל חדש יותר מאותו שולח.",
      brokenLinkTitle: "קישור ההעדפות הזה אינו פעיל",
      intro: "הרשימות ש-{organization} שולחים אל {email}.",
      noListsIntro: "{organization} אינם שולחים רשימות אל {email}.",
      noListsOptedOutIntro:
        "{organization} לא ישלחו עוד ניוזלטרים או מבצעים אל {email}.",
      noListsTitle: "אינכם רשומים לאף רשימה",
      noticeStopped: "עצרתם את כל הודעות השיווק.",
      noticeSubscribed: "נרשמתם אל {list}.",
      noticeUnsubscribed: "הוסרתם מרשימת {list}.",
      optedOutIntro:
        "{organization} לא ישלחו ניוזלטרים או מבצעים אל {email}. הירשמו לרשימה כדי לקבל אותה בלבד ולא שום דבר אחר.",
      optedOutTitle: "עצרתם את כל הודעות השיווק",
      rateLimitedBody: "נשלחו יותר מדי שינויים. המתינו רגע ונסו שוב.",
      rateLimitedTitle: "המתינו רגע",
      statusPending: "ממתין לאישור",
      statusSubscribed: "מקבלים הודעות אלה",
      statusSubscribedNow: "נרשמתם כעת",
      statusUnsubscribed: "לא מקבלים הודעות אלה",
      statusUnsubscribedNow: "הוסרתם כעת",
      subscribeAriaLabel: "הרשמה אל {list}",
      subscribeButton: "הרשמה",
      title: "בחרו מה תרצו לקבל",
      unsubscribeAriaLabel: "הסרה מרשימת {list}",
      unsubscribeButton: "הסרה",
    },
    signup: {
      blockedCatchAllError: "הזינו כתובת אימייל אישית תקינה.",
      blockedDisposableError: "השתמשו בכתובת אימייל שאינה חד-פעמית.",
      blockedInvalidError:
        "כתובת האימייל הזו אינה נראית תקינה. בדקו שגיאות הקלדה ונסו שוב.",
      blockedNoMxError:
        "נראה שדומיין האימייל הזה אינו מקבל דואר. בדקו שגיאות הקלדה ונסו שוב.",
      blockedRoleError:
        "כתובות משותפות או של צוות (כמו info@ או support@) אינן מתקבלות. השתמשו בכתובת אימייל אישית.",
      blockedUnknownError:
        "לא ניתן היה לאמת את כתובת האימייל הזו. בדקו שגיאות הקלדה ונסו שוב.",
      captchaFailedError: "לא הצלחנו לאמת את השליחה שלכם. נסו שוב.",
      defaultButtonLabel: "הרשמה",
      defaultSuccessDouble: "בדקו את תיבת האימייל כדי לאשר את ההרשמה.",
      defaultSuccessSingle: "נרשמתם בהצלחה.",
      emailLabel: "כתובת אימייל",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "השאירו שדה זה ריק",
      invalidEmailError: "הזינו כתובת אימייל כמו name@example.com.",
      notFoundBody: "דף הרשמה זה אינו זמין.",
      notFoundTitle: "דף ההרשמה לא נמצא",
      rateLimitedBody: "יותר מדי ניסיונות. נסו שוב בעוד רגע.",
      rateLimitedTitle: "האטו מעט",
      spamHint:
        "לא רואים את ההודעה? בדקו את תיקיית הספאם. תוקף קישורי האישור פג לאחר {days} ימים.",
      submittedTabTitle: "נשלח —",
      submittedTitleDouble: "בדקו את האימייל שלכם",
      submittedTitleSingle: "נרשמתם בהצלחה",
      typoDidYouMean: "האם התכוונתם אל {email}?",
      typoKeep: "להשאיר",
      typoUpdatedTo: "עודכן אל {email}.",
      typoUseDomain: "להשתמש ב-{domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "ייתכן שהקישור נקטע בעת ההעתקה. פתחו אותו שוב מתוך האימייל, או השתמשו בקישור ההסרה באימייל חדש יותר מאותו שולח.",
      brokenLinkTitle: "קישור ההסרה הזה אינו פעיל",
      confirmBody: "{organization} יפסיקו לשלוח את {lists} אל {email}.",
      confirmOptOutBody:
        "{organization} יפסיקו לשלוח הודעות שיווק אל {email}. הודעות לגבי הזמנה או החשבון שלכם עדיין עשויות להגיע.",
      confirmOptOutTitle: "להסיר את ההרשמה מ-{organization}?",
      confirmTitle: "להסיר את ההרשמה מ-{lists}?",
      noActiveListsBody:
        "הרשימה שאליה נשלח אימייל זה אינה פעילה עוד, ולכן {organization} לא ישלחו ממנה הודעות אל {email} שוב.",
      noActiveListsTitle: "אין רשימה פעילה להסרה",
      stoppedAllBody:
        "{organization} לא ישלחו עוד ניוזלטרים או מבצעים אל {email}. הודעות לגבי הזמנה או החשבון שלכם עדיין עשויות להגיע.",
      stoppedAllTitle: "לא תקבלו עוד הודעות שיווק מ-{organization}",
      unsubscribeButton: "הסרה מרשימת התפוצה",
      unsubscribedBody: "{organization} לא ישלחו עוד את {lists} אל {email}.",
      unsubscribedTitle: "הוסרתם מרשימת התפוצה",
    },
  },
  hr: {
    common: {
      confirmFailed: "Potvrda pretplate nije uspjela",
      listAnd: "{a} i {b}",
      listMore: "{shown} i još {count}",
      managePreferences: "Upravljajte postavkama",
      nothingChanged: "Ništa nije promijenjeno. Pokušajte ponovno za trenutak.",
      pageDidntLoad: "Ova stranica se nije učitala",
      stopAllButton: "Zaustavi sve marketinške poruke",
      stopAllPrompt:
        "Ne želite primati nikakve marketinške poruke od {organization}?",
      stopMarketingFailed: "Zaustavljanje marketinških poruka nije uspjelo",
      subscribeFailed: "Pretplata nije uspjela",
      theseEmails: "ove poruke",
      tryAgain: "Pokušaj ponovno",
      unsubscribeFailed: "Odjava nije uspjela",
    },
    confirm: {
      brokenLinkBody:
        "Poveznice za potvrdu istječu nakon {days} dana, pa je ova možda istekla ili skraćena pri kopiranju. Prijavite se ponovno ili kontaktirajte pošiljatelja.",
      brokenLinkTitle: "Ova poveznica za potvrdu ne radi",
      confirmBody: "{organization} će slati {list} na {email}.",
      confirmButton: "Potvrdi pretplatu",
      confirmedBody: "{organization} će slati {list} na {email}.",
      confirmedTitle: "Pretplaćeni ste na {list}",
      confirmOptedOutNote:
        "Ranije ste zaustavili sve marketinške poruke od {organization}. Potvrdom nastavljate primati samo {list}; ostali popisi ostaju isključeni.",
      confirmTitle: "Potvrditi pretplatu na {list}?",
      unsubscribedBody:
        "{organization} neće slati {list} na {email}. Možete se ponovno pretplatiti u postavkama.",
      unsubscribedTitle: "Odjavili ste se s popisa {list}",
    },
    preferences: {
      brokenLinkBody:
        "Možda je skraćena pri kopiranju. Otvorite je ponovno iz poruke ili upotrijebite poveznicu iz novije poruke istog pošiljatelja.",
      brokenLinkTitle: "Ova poveznica za postavke ne radi",
      intro: "Popisi koje {organization} šalje na {email}.",
      noListsIntro: "{organization} ne šalje nikakve popise na {email}.",
      noListsOptedOutIntro:
        "{organization} više neće slati biltene ni ponude na {email}.",
      noListsTitle: "Niste ni na jednom popisu",
      noticeStopped: "Zaustavili ste sve marketinške poruke.",
      noticeSubscribed: "Pretplaćeni ste na {list}.",
      noticeUnsubscribed: "Odjavili ste se s popisa {list}.",
      optedOutIntro:
        "{organization} neće slati biltene ni ponude na {email}. Pretplatite se na popis kako biste primali samo taj popis i ništa drugo.",
      optedOutTitle: "Zaustavili ste sve marketinške poruke",
      rateLimitedBody:
        "Poslano je previše promjena. Pričekajte trenutak pa pokušajte ponovno.",
      rateLimitedTitle: "Pričekajte trenutak",
      statusPending: "Čeka potvrdu",
      statusSubscribed: "Primate ove poruke",
      statusSubscribedNow: "Upravo pretplaćeno",
      statusUnsubscribed: "Ne primate ove poruke",
      statusUnsubscribedNow: "Upravo odjavljeno",
      subscribeAriaLabel: "Pretplati se na {list}",
      subscribeButton: "Pretplati se",
      title: "Odaberite što primate",
      unsubscribeAriaLabel: "Odjavi se s {list}",
      unsubscribeButton: "Odjavi se",
    },
    signup: {
      blockedCatchAllError: "Unesite valjanu osobnu adresu e-pošte.",
      blockedDisposableError:
        "Upotrijebite adresu e-pošte koja nije jednokratna.",
      blockedInvalidError:
        "Čini se da ta adresa e-pošte nije valjana. Provjerite pogreške pri tipkanju i pokušajte ponovno.",
      blockedNoMxError:
        "Čini se da ta domena ne prima poštu. Provjerite pogreške pri tipkanju i pokušajte ponovno.",
      blockedRoleError:
        "Zajedničke ili timske adrese (npr. info@ ili support@) nisu dopuštene. Upotrijebite osobnu adresu e-pošte.",
      blockedUnknownError:
        "Tu adresu e-pošte nije bilo moguće provjeriti. Provjerite pogreške pri tipkanju i pokušajte ponovno.",
      captchaFailedError:
        "Nismo mogli provjeriti vašu prijavu. Pokušajte ponovno.",
      defaultButtonLabel: "Pretplati se",
      defaultSuccessDouble:
        "Provjerite svoju e-poštu kako biste potvrdili pretplatu.",
      defaultSuccessSingle: "Pretplaćeni ste.",
      emailLabel: "Adresa e-pošte",
      emailPlaceholder: "ime@example.com",
      honeypotLabel: "Ostavite ovo polje prazno",
      invalidEmailError: "Unesite adresu e-pošte poput ime@example.com.",
      notFoundBody: "Ova stranica za prijavu nije dostupna.",
      notFoundTitle: "Stranica za prijavu nije pronađena",
      rateLimitedBody: "Previše pokušaja. Pokušajte ponovno za trenutak.",
      rateLimitedTitle: "Malo usporite",
      spamHint:
        "Ne vidite poruku? Provjerite mapu neželjene pošte. Poveznice za potvrdu istječu nakon {days} dana.",
      submittedTabTitle: "Poslano —",
      submittedTitleDouble: "Provjerite svoju e-poštu",
      submittedTitleSingle: "Pretplaćeni ste",
      typoDidYouMean: "Jeste li mislili {email}?",
      typoKeep: "Zadrži",
      typoUpdatedTo: "Ažurirano na {email}.",
      typoUseDomain: "Koristi {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Možda je skraćena pri kopiranju. Otvorite je ponovno iz poruke ili upotrijebite poveznicu za odjavu iz novije poruke istog pošiljatelja.",
      brokenLinkTitle: "Ova poveznica za odjavu ne radi",
      confirmBody: "{organization} će prestati slati {lists} na {email}.",
      confirmOptOutBody:
        "{organization} će prestati slati marketinške poruke na {email}. Poruke o narudžbi ili vašem računu i dalje mogu stizati.",
      confirmOptOutTitle: "Odjaviti se od {organization}?",
      confirmTitle: "Odjaviti se s {lists}?",
      noActiveListsBody:
        "Popis na koji je ova poruka poslana više nije aktivan, pa {organization} više neće slati poruke s njega na {email}.",
      noActiveListsTitle: "Nema aktivnog popisa za odjavu",
      stoppedAllBody:
        "{organization} više neće slati biltene ni ponude na {email}. Poruke o narudžbi ili vašem računu i dalje mogu stizati.",
      stoppedAllTitle:
        "Nećete više primati marketinške poruke od {organization}",
      unsubscribeButton: "Odjavi se",
      unsubscribedBody: "{organization} više neće slati {lists} na {email}.",
      unsubscribedTitle: "Odjavljeni ste",
    },
  },
  ru: {
    common: {
      confirmFailed: "Не удалось подтвердить подписку",
      listAnd: "{a} и {b}",
      listMore: "{shown} и ещё {count}",
      managePreferences: "Настроить подписку",
      nothingChanged: "Ничего не изменилось. Попробуйте ещё раз чуть позже.",
      pageDidntLoad: "Не удалось загрузить страницу",
      stopAllButton: "Отписаться от всех рекламных писем",
      stopAllPrompt:
        "Не хотите получать никакие рекламные письма от {organization}?",
      stopMarketingFailed: "Не удалось остановить рекламные письма",
      subscribeFailed: "Не удалось подписаться",
      theseEmails: "эти письма",
      tryAgain: "Попробовать снова",
      unsubscribeFailed: "Не удалось отписаться",
    },
    confirm: {
      brokenLinkBody:
        "Ссылки подтверждения действуют {days} дн. Возможно, срок действия этой ссылки истёк или она была обрезана при копировании. Подпишитесь снова или свяжитесь с отправителем.",
      brokenLinkTitle: "Эта ссылка подтверждения не работает",
      confirmBody:
        "{organization} будет отправлять рассылку «{list}» на {email}.",
      confirmButton: "Подтвердить подписку",
      confirmedBody:
        "{organization} будет отправлять рассылку «{list}» на {email}.",
      confirmedTitle: "Вы подписаны на «{list}»",
      confirmOptedOutNote:
        "Ранее вы отказались от всех рекламных писем от {organization}. Подтверждение возобновит только «{list}»; остальные списки останутся отключёнными.",
      confirmTitle: "Подтвердить подписку на «{list}»?",
      unsubscribedBody:
        "{organization} не будет отправлять «{list}» на {email}. Вы можете подписаться снова в настройках.",
      unsubscribedTitle: "Вы отписались от «{list}»",
    },
    preferences: {
      brokenLinkBody:
        "Возможно, она была обрезана при копировании. Откройте её снова из письма или воспользуйтесь ссылкой из более нового письма того же отправителя.",
      brokenLinkTitle: "Эта ссылка настроек не работает",
      intro: "Списки, которые {organization} отправляет на {email}.",
      noListsIntro: "{organization} не отправляет никаких списков на {email}.",
      noListsOptedOutIntro:
        "{organization} больше не будет отправлять новости и предложения на {email}.",
      noListsTitle: "Вы не подписаны ни на один список",
      noticeStopped: "Вы отписались от всех рекламных писем.",
      noticeSubscribed: "Вы подписались на «{list}».",
      noticeUnsubscribed: "Вы отписались от «{list}».",
      optedOutIntro:
        "{organization} не отправляет новости и предложения на {email}. Подпишитесь на список, чтобы получать только его и ничего больше.",
      optedOutTitle: "Вы отписались от всех рекламных писем",
      rateLimitedBody:
        "Слишком много изменений за короткое время. Подождите немного и попробуйте снова.",
      rateLimitedTitle: "Подождите немного",
      statusPending: "Ожидает подтверждения",
      statusSubscribed: "Вы получаете эти письма",
      statusSubscribedNow: "Подписка оформлена",
      statusUnsubscribed: "Вы не получаете эти письма",
      statusUnsubscribedNow: "Вы только что отписались",
      subscribeAriaLabel: "Подписаться на {list}",
      subscribeButton: "Подписаться",
      title: "Выберите, что хотите получать",
      unsubscribeAriaLabel: "Отписаться от {list}",
      unsubscribeButton: "Отписаться",
    },
    signup: {
      blockedCatchAllError: "Введите действительный личный адрес эл. почты.",
      blockedDisposableError:
        "Используйте постоянный, а не одноразовый адрес эл. почты.",
      blockedInvalidError:
        "Этот адрес эл. почты выглядит недействительным. Проверьте опечатки и попробуйте снова.",
      blockedNoMxError:
        "Похоже, этот домен не принимает почту. Проверьте опечатки и попробуйте снова.",
      blockedRoleError:
        "Общие или командные адреса (например, info@ или support@) не принимаются. Используйте личный адрес эл. почты.",
      blockedUnknownError:
        "Не удалось проверить этот адрес эл. почты. Проверьте опечатки и попробуйте снова.",
      captchaFailedError:
        "Не удалось подтвердить отправку формы. Попробуйте снова.",
      defaultButtonLabel: "Подписаться",
      defaultSuccessDouble: "Проверьте почту, чтобы подтвердить подписку.",
      defaultSuccessSingle: "Вы подписаны.",
      emailLabel: "Адрес эл. почты",
      emailPlaceholder: "name@example.com",
      honeypotLabel: "Оставьте это поле пустым",
      invalidEmailError: "Введите адрес эл. почты, например name@example.com.",
      notFoundBody: "Эта страница подписки недоступна.",
      notFoundTitle: "Страница подписки не найдена",
      rateLimitedBody: "Слишком много попыток. Попробуйте снова чуть позже.",
      rateLimitedTitle: "Подождите немного",
      spamHint:
        "Не видите письмо? Проверьте папку «Спам». Ссылки подтверждения действуют {days} дн.",
      submittedTabTitle: "Отправлено —",
      submittedTitleDouble: "Проверьте почту",
      submittedTitleSingle: "Вы подписаны",
      typoDidYouMean: "Возможно, вы имели в виду {email}?",
      typoKeep: "Оставить",
      typoUpdatedTo: "Изменено на {email}.",
      typoUseDomain: "Использовать {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Возможно, она была обрезана при копировании. Откройте её снова из письма или воспользуйтесь ссылкой отписки в более новом письме того же отправителя.",
      brokenLinkTitle: "Эта ссылка для отписки не работает",
      confirmBody: "{organization} прекратит отправлять {lists} на {email}.",
      confirmOptOutBody:
        "{organization} прекратит отправлять рекламные письма на {email}. Письма о заказе или вашей учётной записи всё ещё могут приходить.",
      confirmOptOutTitle: "Отписаться от {organization}?",
      confirmTitle: "Отписаться от {lists}?",
      noActiveListsBody:
        "Список, по которому было отправлено это письмо, больше не активен, поэтому {organization} больше не будет отправлять письма из него на {email}.",
      noActiveListsTitle: "Нет активного списка для отписки",
      stoppedAllBody:
        "{organization} больше не будет отправлять новости и предложения на {email}. Письма о заказе или вашей учётной записи всё ещё могут приходить.",
      stoppedAllTitle:
        "Вы больше не будете получать рекламные письма от {organization}",
      unsubscribeButton: "Отписаться",
      unsubscribedBody:
        "{organization} больше не будет отправлять {lists} на {email}.",
      unsubscribedTitle: "Вы отписались",
    },
  },
  sl: {
    common: {
      confirmFailed: "Potrditev naročnine ni uspela",
      listAnd: "{a} in {b}",
      listMore: "{shown} in še {count}",
      managePreferences: "Upravljajte nastavitve",
      nothingChanged: "Nič se ni spremenilo. Poskusite znova čez trenutek.",
      pageDidntLoad: "Te strani ni bilo mogoče naložiti",
      stopAllButton: "Ustavi vsa trženjska sporočila",
      stopAllPrompt:
        "Ne želite prejemati nobenih trženjskih sporočil od {organization}?",
      stopMarketingFailed: "Ustavitev trženjskih sporočil ni uspela",
      subscribeFailed: "Naročanje ni uspelo",
      theseEmails: "teh sporočil",
      tryAgain: "Poskusi znova",
      unsubscribeFailed: "Odjava ni uspela",
    },
    confirm: {
      brokenLinkBody:
        "Povezave za potrditev potečejo po {days} dneh, zato je ta morda potekla ali bila skrajšana pri kopiranju. Prijavite se znova ali stopite v stik s pošiljateljem.",
      brokenLinkTitle: "Ta povezava za potrditev ne deluje",
      confirmBody: "{organization} bo pošiljal {list} na {email}.",
      confirmButton: "Potrdi naročnino",
      confirmedBody: "{organization} bo pošiljal {list} na {email}.",
      confirmedTitle: "Naročeni ste na {list}",
      confirmOptedOutNote:
        "Predhodno ste ustavili vsa trženjska sporočila od {organization}. Potrditev ponovno vklopi samo {list}; ostali seznami ostanejo izklopljeni.",
      confirmTitle: "Potrdite naročnino na {list}?",
      unsubscribedBody:
        "{organization} ne bo pošiljal {list} na {email}. V nastavitvah se lahko znova naročite.",
      unsubscribedTitle: "Odjavili ste se s seznama {list}",
    },
    preferences: {
      brokenLinkBody:
        "Morda je bila pri kopiranju skrajšana. Odprite jo znova iz e-pošte ali uporabite povezavo v novejšem sporočilu istega pošiljatelja.",
      brokenLinkTitle: "Ta povezava za nastavitve ne deluje",
      intro: "Seznami, ki jih {organization} pošilja na {email}.",
      noListsIntro: "{organization} ne pošilja nobenih seznamov na {email}.",
      noListsOptedOutIntro:
        "{organization} ne bo več pošiljal novic ali ponudb na {email}.",
      noListsTitle: "Niste na nobenem seznamu",
      noticeStopped: "Ustavili ste vsa trženjska sporočila.",
      noticeSubscribed: "Naročeni ste na {list}.",
      noticeUnsubscribed: "Odjavljeni ste s seznama {list}.",
      optedOutIntro:
        "{organization} ne bo pošiljal novic ali ponudb na {email}. Naročite se na seznam, če želite znova prejemati samo tega.",
      optedOutTitle: "Ustavili ste vsa trženjska sporočila",
      rateLimitedBody:
        "Poslanih je bilo preveč sprememb. Počakajte trenutek in poskusite znova.",
      rateLimitedTitle: "Počakajte trenutek",
      statusPending: "Čaka na potrditev",
      statusSubscribed: "Prejemate ta sporočila",
      statusSubscribedNow: "Pravkar naročeno",
      statusUnsubscribed: "Ne prejemate teh sporočil",
      statusUnsubscribedNow: "Pravkar odjavljeno",
      subscribeAriaLabel: "Naroči se na {list}",
      subscribeButton: "Naroči se",
      title: "Izberite, kaj želite prejemati",
      unsubscribeAriaLabel: "Odjavi se s {list}",
      unsubscribeButton: "Odjavi se",
    },
    signup: {
      blockedCatchAllError: "Vnesite veljaven osebni e-poštni naslov.",
      blockedDisposableError: "Uporabite e-poštni naslov, ki ni začasen.",
      blockedInvalidError:
        "Ta e-poštni naslov ni videti veljaven. Preverite zatipke in poskusite znova.",
      blockedNoMxError:
        "Zdi se, da ta domena ne sprejema e-pošte. Preverite zatipke in poskusite znova.",
      blockedRoleError:
        "Skupni ali ekipni naslovi (npr. info@ ali support@) niso dovoljeni. Uporabite osebni e-poštni naslov.",
      blockedUnknownError:
        "Tega e-poštnega naslova ni bilo mogoče preveriti. Preverite zatipke in poskusite znova.",
      captchaFailedError: "Vaše prijave nismo mogli potrditi. Poskusite znova.",
      defaultButtonLabel: "Naroči se",
      defaultSuccessDouble: "Preverite e-pošto za potrditev naročnine.",
      defaultSuccessSingle: "Naročeni ste.",
      emailLabel: "E-poštni naslov",
      emailPlaceholder: "ime@example.com",
      honeypotLabel: "To polje pustite prazno",
      invalidEmailError: "Vnesite e-poštni naslov, npr. ime@example.com.",
      notFoundBody: "Ta stran za prijavo ni na voljo.",
      notFoundTitle: "Stran za prijavo ni bila najdena",
      rateLimitedBody: "Preveč poskusov. Poskusite znova čez trenutek.",
      rateLimitedTitle: "Malo upočasnite",
      spamHint:
        "Ne vidite sporočila? Preverite mapo z vsiljeno pošto. Povezave za potrditev potečejo po {days} dneh.",
      submittedTabTitle: "Poslano —",
      submittedTitleDouble: "Preverite svojo e-pošto",
      submittedTitleSingle: "Naročeni ste",
      typoDidYouMean: "Ste mislili {email}?",
      typoKeep: "Obdrži",
      typoUpdatedTo: "Posodobljeno na {email}.",
      typoUseDomain: "Uporabi {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Morda je bila pri kopiranju skrajšana. Odprite jo znova iz e-pošte ali uporabite povezavo za odjavo v novejšem sporočilu istega pošiljatelja.",
      brokenLinkTitle: "Ta povezava za odjavo ne deluje",
      confirmBody: "{organization} ne bo več pošiljal {lists} na {email}.",
      confirmOptOutBody:
        "{organization} ne bo več pošiljal trženjskih sporočil na {email}. Sporočila o naročilu ali vašem računu lahko še vedno prispejo.",
      confirmOptOutTitle: "Odjava od {organization}?",
      confirmTitle: "Odjava s {lists}?",
      noActiveListsBody:
        "Seznam, na katerega je bilo to sporočilo poslano, ni več aktiven, zato {organization} z njega ne bo več pošiljal sporočil na {email}.",
      noActiveListsTitle: "Ni aktivnega seznama za odjavo",
      stoppedAllBody:
        "{organization} ne bo več pošiljal novic ali ponudb na {email}. Sporočila o naročilu ali vašem računu lahko še vedno prispejo.",
      stoppedAllTitle:
        "Ne boste več prejemali trženjskih sporočil od {organization}",
      unsubscribeButton: "Odjavi se",
      unsubscribedBody: "{organization} ne bo več pošiljal {lists} na {email}.",
      unsubscribedTitle: "Odjavljeni ste",
    },
  },
  sr: {
    common: {
      confirmFailed: "Потврда претплате није успела",
      listAnd: "{a} и {b}",
      listMore: "{shown} и још {count}",
      managePreferences: "Управљајте подешавањима",
      nothingChanged: "Ништа није промењено. Покушајте поново за тренутак.",
      pageDidntLoad: "Ова страница се није учитала",
      stopAllButton: "Заустави све маркетиншке имејлове",
      stopAllPrompt:
        "Не желите да примате никакве маркетиншке имејлове од {organization}?",
      stopMarketingFailed: "Заустављање маркетиншких имејлова није успело",
      subscribeFailed: "Пријављивање није успело",
      theseEmails: "ове имејлове",
      tryAgain: "Покушај поново",
      unsubscribeFailed: "Одјављивање није успело",
    },
    confirm: {
      brokenLinkBody:
        "Везе за потврду истичу након {days} дана, па је ова можда истекла или скраћена при копирању. Пријавите се поново или контактирајте пошиљаоца.",
      brokenLinkTitle: "Ова веза за потврду не ради",
      confirmBody: "{organization} ће слати {list} на {email}.",
      confirmButton: "Потврди претплату",
      confirmedBody: "{organization} ће слати {list} на {email}.",
      confirmedTitle: "Претплаћени сте на {list}",
      confirmOptedOutNote:
        "Раније сте зауставили све маркетиншке имејлове од {organization}. Потврдом поново активирате само {list}; остале листе остају искључене.",
      confirmTitle: "Потврдити претплату на {list}?",
      unsubscribedBody:
        "{organization} неће слати {list} на {email}. Можете се поново пријавити у подешавањима.",
      unsubscribedTitle: "Одјавили сте се са листе {list}",
    },
    preferences: {
      brokenLinkBody:
        "Можда је скраћена при копирању. Отворите је поново из имејла или употребите везу из новијег имејла истог пошиљаоца.",
      brokenLinkTitle: "Ова веза за подешавања не ради",
      intro: "Листе које {organization} шаље на {email}.",
      noListsIntro: "{organization} не шаље никакве листе на {email}.",
      noListsOptedOutIntro:
        "{organization} више неће слати билтене ни понуде на {email}.",
      noListsTitle: "Нисте ни на једној листи",
      noticeStopped: "Зауставили сте све маркетиншке имејлове.",
      noticeSubscribed: "Пријављени сте на {list}.",
      noticeUnsubscribed: "Одјављени сте са {list}.",
      optedOutIntro:
        "{organization} неће слати билтене ни понуде на {email}. Пријавите се на листу да бисте примали само њу и ништа друго.",
      optedOutTitle: "Зауставили сте све маркетиншке имејлове",
      rateLimitedBody:
        "Послато је превише промена. Сачекајте тренутак и покушајте поново.",
      rateLimitedTitle: "Сачекајте тренутак",
      statusPending: "Чека потврду",
      statusSubscribed: "Примате ове поруке",
      statusSubscribedNow: "Управо пријављено",
      statusUnsubscribed: "Не примате ове поруке",
      statusUnsubscribedNow: "Управо одјављено",
      subscribeAriaLabel: "Пријави се на {list}",
      subscribeButton: "Пријави се",
      title: "Изаберите шта примате",
      unsubscribeAriaLabel: "Одјави се са {list}",
      unsubscribeButton: "Одјави се",
    },
    signup: {
      blockedCatchAllError: "Унесите важећу личну имејл адресу.",
      blockedDisposableError: "Користите сталну, а не привремену имејл адресу.",
      blockedInvalidError:
        "Изгледа да та имејл адреса није важећа. Проверите грешке у куцању и покушајте поново.",
      blockedNoMxError:
        "Изгледа да тај домен не прима пошту. Проверите грешке у куцању и покушајте поново.",
      blockedRoleError:
        "Заједничке или тимске адресе (нпр. info@ или support@) нису прихваћене. Користите личну имејл адресу.",
      blockedUnknownError:
        "Није могуће проверити ту имејл адресу. Проверите грешке у куцању и покушајте поново.",
      captchaFailedError:
        "Нисмо могли да проверимо вашу пријаву. Покушајте поново.",
      defaultButtonLabel: "Пријави се",
      defaultSuccessDouble: "Проверите имејл да бисте потврдили претплату.",
      defaultSuccessSingle: "Пријављени сте.",
      emailLabel: "Имејл адреса",
      emailPlaceholder: "ime@example.com",
      honeypotLabel: "Оставите ово поље празно",
      invalidEmailError: "Унесите имејл адресу као ime@example.com.",
      notFoundBody: "Ова страница за пријаву није доступна.",
      notFoundTitle: "Страница за пријаву није пронађена",
      rateLimitedBody: "Превише покушаја. Покушајте поново за тренутак.",
      rateLimitedTitle: "Мало успорите",
      spamHint:
        "Не видите имејл? Проверите фасциклу са непожељном поштом. Везе за потврду истичу након {days} дана.",
      submittedTabTitle: "Послато —",
      submittedTitleDouble: "Проверите свој имејл",
      submittedTitleSingle: "Пријављени сте",
      typoDidYouMean: "Да ли сте мислили {email}?",
      typoKeep: "Задржи",
      typoUpdatedTo: "Ажурирано на {email}.",
      typoUseDomain: "Користи {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Можда је скраћена при копирању. Отворите је поново из имејла или употребите везу за одјаву из новијег имејла истог пошиљаоца.",
      brokenLinkTitle: "Ова веза за одјаву не ради",
      confirmBody: "{organization} ће престати да шаље {lists} на {email}.",
      confirmOptOutBody:
        "{organization} ће престати да шаље маркетиншке имејлове на {email}. Имејлови о поруџбини или вашем налогу и даље могу стизати.",
      confirmOptOutTitle: "Одјавити се од {organization}?",
      confirmTitle: "Одјавити се са {lists}?",
      noActiveListsBody:
        "Листа на коју је послат овај имејл више није активна, тако да {organization} неће више слати имејлове са ње на {email}.",
      noActiveListsTitle: "Нема активне листе за одјаву",
      stoppedAllBody:
        "{organization} више неће слати билтене ни понуде на {email}. Имејлови о поруџбини или вашем налогу и даље могу стизати.",
      stoppedAllTitle:
        "Нећете више примати маркетиншке имејлове од {organization}",
      unsubscribeButton: "Одјави се",
      unsubscribedBody: "{organization} више неће слати {lists} на {email}.",
      unsubscribedTitle: "Одјављени сте",
    },
  },
  tr: {
    common: {
      confirmFailed: "Aboneliğiniz onaylanamadı",
      listAnd: "{a} ve {b}",
      listMore: "{shown} ve {count} liste daha",
      managePreferences: "Tercihleri yönet",
      nothingChanged: "Hiçbir şey değişmedi. Birazdan tekrar deneyin.",
      pageDidntLoad: "Bu sayfa yüklenemedi",
      stopAllButton: "Tüm pazarlama e-postalarını durdur",
      stopAllPrompt:
        "{organization} tarafından hiçbir pazarlama e-postası almak istemiyor musunuz?",
      stopMarketingFailed: "Pazarlama e-postaları durdurulamadı",
      subscribeFailed: "Abone olunamadı",
      theseEmails: "bu e-postaları",
      tryAgain: "Tekrar dene",
      unsubscribeFailed: "Abonelikten çıkılamadı",
    },
    confirm: {
      brokenLinkBody:
        "Onay bağlantıları {days} gün sonra geçerliliğini yitirir; bu bağlantı süresi dolmuş veya kopyalanırken kesilmiş olabilir. Hâlâ katılmak istiyorsanız tekrar kaydolun veya gönderenle iletişime geçin.",
      brokenLinkTitle: "Bu onay bağlantısı çalışmıyor",
      confirmBody: "{organization}, {email} adresine {list} gönderecek.",
      confirmButton: "Aboneliği onayla",
      confirmedBody: "{organization}, {email} adresine {list} gönderecek.",
      confirmedTitle: "{list} listesine abone oldunuz",
      confirmOptedOutNote:
        "Daha önce {organization} kaynaklı tüm pazarlama e-postalarını durdurdunuz. Onaylamak yalnızca {list} listesini yeniden başlatır; diğer listeler kapalı kalır.",
      confirmTitle: "{list} aboneliğinizi onaylıyor musunuz?",
      unsubscribedBody:
        "{organization}, {email} adresine {list} göndermeyecek. Tercihlerinizden tekrar abone olabilirsiniz.",
      unsubscribedTitle: "{list} aboneliğinden çıktınız",
    },
    preferences: {
      brokenLinkBody:
        "Kopyalanırken kesilmiş olabilir. E-postadan tekrar açın veya aynı gönderenin daha yeni bir e-postasındaki bağlantıyı kullanın.",
      brokenLinkTitle: "Bu tercih bağlantısı çalışmıyor",
      intro: "{organization} tarafından {email} adresine gönderilen listeler.",
      noListsIntro:
        "{organization}, {email} adresine hiçbir liste göndermiyor.",
      noListsOptedOutIntro:
        "{organization}, {email} adresine bir daha bülten veya teklif göndermeyecek.",
      noListsTitle: "Hiçbir listede değilsiniz",
      noticeStopped: "Tüm pazarlama e-postalarını durdurdunuz.",
      noticeSubscribed: "{list} listesine abone oldunuz.",
      noticeUnsubscribed: "{list} listesinden çıktınız.",
      optedOutIntro:
        "{organization}, {email} adresine bülten veya teklif göndermeyecek. Yalnızca o listeyi almak için ilgili listeye abone olun.",
      optedOutTitle: "Tüm pazarlama e-postalarını durdurdunuz",
      rateLimitedBody:
        "Çok fazla değişiklik gönderildi. Bir süre bekleyip tekrar deneyin.",
      rateLimitedTitle: "Biraz bekleyin",
      statusPending: "Onay bekleniyor",
      statusSubscribed: "Bunları alıyorsunuz",
      statusSubscribedNow: "Az önce abone olundu",
      statusUnsubscribed: "Bunları almıyorsunuz",
      statusUnsubscribedNow: "Az önce çıkıldı",
      subscribeAriaLabel: "{list} listesine abone ol",
      subscribeButton: "Abone ol",
      title: "Ne almak istediğinizi seçin",
      unsubscribeAriaLabel: "{list} listesinden çık",
      unsubscribeButton: "Abonelikten çık",
    },
    signup: {
      blockedCatchAllError: "Lütfen geçerli bir kişisel e-posta adresi girin.",
      blockedDisposableError:
        "Lütfen tek kullanımlık olmayan bir e-posta adresi kullanın.",
      blockedInvalidError:
        "Bu e-posta adresi geçerli görünmüyor. Yazım hatalarını kontrol edip tekrar deneyin.",
      blockedNoMxError:
        "Bu e-posta alan adı posta kabul etmiyor gibi görünüyor. Yazım hatalarını kontrol edip tekrar deneyin.",
      blockedRoleError:
        "Paylaşılan veya ekip adresleri (info@ veya support@ gibi) kabul edilmez. Lütfen kişisel bir e-posta adresi kullanın.",
      blockedUnknownError:
        "Bu e-posta adresi doğrulanamadı. Yazım hatalarını kontrol edip tekrar deneyin.",
      captchaFailedError:
        "Gönderiminizi doğrulayamadık. Lütfen tekrar deneyin.",
      defaultButtonLabel: "Abone ol",
      defaultSuccessDouble:
        "Aboneliğinizi onaylamak için e-postanızı kontrol edin.",
      defaultSuccessSingle: "Abone oldunuz.",
      emailLabel: "E-posta adresi",
      emailPlaceholder: "ad@example.com",
      honeypotLabel: "Bu alanı boş bırakın",
      invalidEmailError: "ad@example.com gibi bir e-posta adresi girin.",
      notFoundBody: "Bu kayıt sayfası kullanılamıyor.",
      notFoundTitle: "Kayıt sayfası bulunamadı",
      rateLimitedBody: "Çok fazla deneme. Lütfen birazdan tekrar deneyin.",
      rateLimitedTitle: "Biraz yavaşlayın",
      spamHint:
        "E-postayı görmüyor musunuz? Spam veya gereksiz klasörünü kontrol edin. Onay bağlantıları {days} gün sonra sona erer.",
      submittedTabTitle: "Gönderildi —",
      submittedTitleDouble: "E-postanızı kontrol edin",
      submittedTitleSingle: "Abone oldunuz",
      typoDidYouMean: "Bunu mu demek istediniz: {email}?",
      typoKeep: "Koru",
      typoUpdatedTo: "{email} olarak güncellendi.",
      typoUseDomain: "{domain} kullan",
    },
    unsubscribe: {
      brokenLinkBody:
        "Kopyalanırken kesilmiş olabilir. E-postadan tekrar açın veya aynı gönderenin daha yeni bir e-postasındaki abonelikten çıkma bağlantısını kullanın.",
      brokenLinkTitle: "Bu abonelikten çıkma bağlantısı çalışmıyor",
      confirmBody:
        "{organization}, {email} adresine {lists} göndermeyi durduracak.",
      confirmOptOutBody:
        "{organization}, {email} adresine pazarlama e-postaları göndermeyi durduracak. Siparişiniz veya hesabınızla ilgili e-postalar gelmeye devam edebilir.",
      confirmOptOutTitle: "{organization} aboneliğinden çıkılsın mı?",
      confirmTitle: "{lists} aboneliğinden çıkılsın mı?",
      noActiveListsBody:
        "Bu e-postanın gönderildiği liste artık etkin değil, bu nedenle {organization} bu listeden {email} adresine tekrar e-posta göndermeyecek.",
      noActiveListsTitle: "Çıkılacak etkin bir liste yok",
      stoppedAllBody:
        "{organization}, {email} adresine bir daha bülten veya teklif göndermeyecek. Siparişiniz veya hesabınızla ilgili e-postalar gelmeye devam edebilir.",
      stoppedAllTitle:
        "{organization} kaynaklı pazarlama e-postaları almayacaksınız",
      unsubscribeButton: "Abonelikten çık",
      unsubscribedBody:
        "{organization}, {email} adresine bir daha {lists} göndermeyecek.",
      unsubscribedTitle: "Abonelikten çıktınız",
    },
  },
  uk: {
    common: {
      confirmFailed: "Не вдалося підтвердити підписку",
      listAnd: "{a} та {b}",
      listMore: "{shown} та ще {count}",
      managePreferences: "Керувати налаштуваннями",
      nothingChanged: "Нічого не змінилося. Спробуйте знову за мить.",
      pageDidntLoad: "Цю сторінку не вдалося завантажити",
      stopAllButton: "Зупинити всі маркетингові листи",
      stopAllPrompt:
        "Не хочете отримувати жодних маркетингових листів від {organization}?",
      stopMarketingFailed: "Не вдалося зупинити маркетингові листи",
      subscribeFailed: "Не вдалося підписатися",
      theseEmails: "ці листи",
      tryAgain: "Спробувати знову",
      unsubscribeFailed: "Не вдалося відписатися",
    },
    confirm: {
      brokenLinkBody:
        "Посилання для підтвердження діють {days} дн., і це посилання могло застаріти або обрізатися під час копіювання. Підпишіться знову або зверніться до відправника.",
      brokenLinkTitle: "Це посилання підтвердження не працює",
      confirmBody: "{organization} надсилатиме {list} на {email}.",
      confirmButton: "Підтвердити підписку",
      confirmedBody: "{organization} надсилатиме {list} на {email}.",
      confirmedTitle: "Ви підписалися на {list}",
      confirmOptedOutNote:
        "Раніше ви зупинили всі маркетингові листи від {organization}. Підтвердження відновить лише {list}; інші списки залишаться вимкненими.",
      confirmTitle: "Підтвердити підписку на {list}?",
      unsubscribedBody:
        "{organization} не надсилатиме {list} на {email}. Ви можете підписатися знову в налаштуваннях.",
      unsubscribedTitle: "Ви відписалися від {list}",
    },
    preferences: {
      brokenLinkBody:
        "Можливо, воно було обрізане під час копіювання. Відкрийте його знову з листа або скористайтеся посиланням із новішого листа від того ж відправника.",
      brokenLinkTitle: "Це посилання налаштувань не працює",
      intro: "Списки, які {organization} надсилає на {email}.",
      noListsIntro: "{organization} не надсилає жодних списків на {email}.",
      noListsOptedOutIntro:
        "{organization} більше не надсилатиме розсилки чи пропозиції на {email}.",
      noListsTitle: "Ви не підписані на жоден список",
      noticeStopped: "Ви зупинили всі маркетингові листи.",
      noticeSubscribed: "Ви підписалися на {list}.",
      noticeUnsubscribed: "Ви відписалися від {list}.",
      optedOutIntro:
        "{organization} не надсилатиме розсилки чи пропозиції на {email}. Підпишіться на список, щоб отримувати лише його і нічого більше.",
      optedOutTitle: "Ви зупинили всі маркетингові листи",
      rateLimitedBody:
        "Надіслано забагато змін. Зачекайте мить і спробуйте знову.",
      rateLimitedTitle: "Зачекайте мить",
      statusPending: "Очікує підтвердження",
      statusSubscribed: "Ви отримуєте ці листи",
      statusSubscribedNow: "Щойно підписано",
      statusUnsubscribed: "Ви не отримуєте ці листи",
      statusUnsubscribedNow: "Щойно відписано",
      subscribeAriaLabel: "Підписатися на {list}",
      subscribeButton: "Підписатися",
      title: "Оберіть, що хочете отримувати",
      unsubscribeAriaLabel: "Відписатися від {list}",
      unsubscribeButton: "Відписатися",
    },
    signup: {
      blockedCatchAllError: "Введіть дійсну особисту адресу ел. пошти.",
      blockedDisposableError:
        "Використовуйте постійну, а не тимчасову адресу ел. пошти.",
      blockedInvalidError:
        "Ця адреса ел. пошти виглядає недійсною. Перевірте помилки та спробуйте знову.",
      blockedNoMxError:
        "Схоже, цей домен не приймає пошту. Перевірте помилки та спробуйте знову.",
      blockedRoleError:
        "Спільні або командні адреси (як-от info@ чи support@) не приймаються. Використовуйте особисту адресу ел. пошти.",
      blockedUnknownError:
        "Не вдалося перевірити цю адресу ел. пошти. Перевірте помилки та спробуйте знову.",
      captchaFailedError: "Не вдалося перевірити вашу форму. Спробуйте знову.",
      defaultButtonLabel: "Підписатися",
      defaultSuccessDouble: "Перевірте свою пошту, щоб підтвердити підписку.",
      defaultSuccessSingle: "Ви підписалися.",
      emailLabel: "Адреса ел. пошти",
      emailPlaceholder: "name@example.com",
      honeypotLabel: "Залиште це поле порожнім",
      invalidEmailError:
        "Введіть адресу ел. пошти, наприклад name@example.com.",
      notFoundBody: "Ця сторінка підписки недоступна.",
      notFoundTitle: "Сторінку підписки не знайдено",
      rateLimitedBody: "Забагато спроб. Спробуйте знову за мить.",
      rateLimitedTitle: "Трохи зачекайте",
      spamHint:
        "Не бачите листа? Перевірте папку «Спам». Посилання для підтвердження діють {days} дн.",
      submittedTabTitle: "Надіслано —",
      submittedTitleDouble: "Перевірте свою пошту",
      submittedTitleSingle: "Ви підписалися",
      typoDidYouMean: "Можливо, ви мали на увазі {email}?",
      typoKeep: "Залишити",
      typoUpdatedTo: "Оновлено на {email}.",
      typoUseDomain: "Використати {domain}",
    },
    unsubscribe: {
      brokenLinkBody:
        "Можливо, воно було обрізане під час копіювання. Відкрийте його знову з листа або скористайтеся посиланням для відписки в новішому листі від того ж відправника.",
      brokenLinkTitle: "Це посилання для відписки не працює",
      confirmBody: "{organization} припинить надсилати {lists} на {email}.",
      confirmOptOutBody:
        "{organization} припинить надсилати маркетингові листи на {email}. Листи щодо замовлення або вашого облікового запису все ще можуть надходити.",
      confirmOptOutTitle: "Відписатися від {organization}?",
      confirmTitle: "Відписатися від {lists}?",
      noActiveListsBody:
        "Список, на який було надіслано цей лист, більше не активний, тому {organization} більше не надсилатиме листи з нього на {email}.",
      noActiveListsTitle: "Немає активного списку для відписки",
      stoppedAllBody:
        "{organization} більше не надсилатиме розсилки чи пропозиції на {email}. Листи щодо замовлення або вашого облікового запису все ще можуть надходити.",
      stoppedAllTitle:
        "Ви більше не отримуватимете маркетингові листи від {organization}",
      unsubscribeButton: "Відписатися",
      unsubscribedBody:
        "{organization} більше не надсилатиме {lists} на {email}.",
      unsubscribedTitle: "Ви відписалися",
    },
  },
  ur: {
    common: {
      confirmFailed: "آپ کی سبسکرپشن کی تصدیق نہیں ہو سکی",
      listAnd: "{a} اور {b}",
      listMore: "{shown} اور {count} مزید",
      managePreferences: "ترجیحات کا نظم کریں",
      nothingChanged: "کچھ تبدیل نہیں ہوا۔ تھوڑی دیر بعد دوبارہ کوشش کریں۔",
      pageDidntLoad: "یہ صفحہ لوڈ نہیں ہو سکا",
      stopAllButton: "تمام مارکیٹنگ ای میلز بند کریں",
      stopAllPrompt:
        "کیا آپ {organization} کی طرف سے کوئی مارکیٹنگ ای میل نہیں چاہتے؟",
      stopMarketingFailed: "مارکیٹنگ ای میلز بند نہیں ہو سکیں",
      subscribeFailed: "سبسکرائب نہیں ہو سکا",
      theseEmails: "یہ ای میلز",
      tryAgain: "دوبارہ کوشش کریں",
      unsubscribeFailed: "سبسکرپشن منسوخ نہیں ہو سکی",
    },
    confirm: {
      brokenLinkBody:
        "تصدیقی لنکس {days} دن بعد ختم ہو جاتے ہیں، اور ممکن ہے یہ لنک ختم ہو گیا ہو یا کاپی کرتے وقت کٹ گیا ہو۔ دوبارہ سائن اپ کریں یا بھیجنے والے سے رابطہ کریں۔",
      brokenLinkTitle: "یہ تصدیقی لنک کام نہیں کر رہا",
      confirmBody:
        "{organization} کی جانب سے {list} کی ای میلز {email} پر بھیجی جائیں گی۔",
      confirmButton: "سبسکرپشن کی تصدیق کریں",
      confirmedBody:
        "{organization} کی جانب سے {list} کی ای میلز {email} پر بھیجی جائیں گی۔",
      confirmedTitle: "آپ {list} کے لیے سبسکرائب ہو چکے ہیں",
      confirmOptedOutNote:
        "آپ نے پہلے {organization} کی تمام مارکیٹنگ ای میلز بند کر دی تھیں۔ تصدیق کرنے سے صرف {list} دوبارہ شروع ہو گی؛ دیگر فہرستیں بند رہیں گی۔",
      confirmTitle: "کیا آپ {list} کی سبسکرپشن کی تصدیق کرتے ہیں؟",
      unsubscribedBody:
        "{organization} کی جانب سے {list} کی ای میلز {email} پر نہیں بھیجی جائیں گی۔ آپ ترجیحات میں دوبارہ سبسکرائب کر سکتے ہیں۔",
      unsubscribedTitle: "آپ نے {list} کی سبسکرپشن منسوخ کر دی ہے",
    },
    preferences: {
      brokenLinkBody:
        "ممکن ہے کاپی کرتے وقت یہ لنک کٹ گیا ہو۔ اسے ای میل سے دوبارہ کھولیں، یا اسی بھیجنے والے کی نئی ای میل میں موجود لنک استعمال کریں۔",
      brokenLinkTitle: "یہ ترجیحات کا لنک کام نہیں کر رہا",
      intro:
        "وہ فہرستیں جو {organization} کی جانب سے {email} پر بھیجی جاتی ہیں۔",
      noListsIntro:
        "{organization} کی جانب سے {email} پر کوئی فہرست نہیں بھیجی جاتی۔",
      noListsOptedOutIntro:
        "{organization} آئندہ {email} پر نیوز لیٹرز یا آفرز نہیں بھیجے گا۔",
      noListsTitle: "آپ کسی فہرست میں شامل نہیں ہیں",
      noticeStopped: "آپ نے تمام مارکیٹنگ ای میلز بند کر دی ہیں۔",
      noticeSubscribed: "آپ {list} میں سبسکرائب ہو گئے ہیں۔",
      noticeUnsubscribed: "آپ {list} سے ان سبسکرائب ہو گئے ہیں۔",
      optedOutIntro:
        "{organization} کی جانب سے {email} پر نیوز لیٹرز یا آفرز نہیں بھیجی جائیں گی۔ صرف کسی ایک فہرست کو دوبارہ حاصل کرنے کے لیے اسے سبسکرائب کریں۔",
      optedOutTitle: "آپ نے تمام مارکیٹنگ ای میلز بند کر دی ہیں",
      rateLimitedBody:
        "بہت زیادہ تبدیلیاں جمع کرائی گئیں۔ ایک لمحہ انتظار کریں اور دوبارہ کوشش کریں۔",
      rateLimitedTitle: "ایک لمحہ انتظار کریں",
      statusPending: "تصدیق کا انتظار ہے",
      statusSubscribed: "آپ کو یہ موصول ہوتی ہیں",
      statusSubscribedNow: "ابھی سبسکرائب کیا گیا",
      statusUnsubscribed: "آپ کو یہ موصول نہیں ہوتیں",
      statusUnsubscribedNow: "ابھی منسوخ کیا گیا",
      subscribeAriaLabel: "{list} میں سبسکرائب کریں",
      subscribeButton: "سبسکرائب کریں",
      title: "منتخب کریں کہ آپ کیا وصول کرنا چاہتے ہیں",
      unsubscribeAriaLabel: "{list} سے ان سبسکرائب کریں",
      unsubscribeButton: "منسوخ کریں",
    },
    signup: {
      blockedCatchAllError: "براہ کرم ایک درست ذاتی ای میل پتہ درج کریں۔",
      blockedDisposableError:
        "براہ کرم عارضی کے بجائے مستقل ای میل پتہ استعمال کریں۔",
      blockedInvalidError:
        "یہ ای میل پتہ درست نہیں لگتا۔ املا چیک کریں اور دوبارہ کوشش کریں۔",
      blockedNoMxError:
        "ایسا لگتا ہے کہ یہ ای میل ڈومین میل قبول نہیں کرتا۔ املا چیک کریں اور دوبارہ کوشش کریں۔",
      blockedRoleError:
        "مشترکہ یا ٹیم ای میل پتے (جیسے info@ یا support@) قبول نہیں کیے جاتے۔ براہ کرم ذاتی ای میل پتہ استعمال کریں۔",
      blockedUnknownError:
        "اس ای میل پتے کی تصدیق نہیں ہو سکی۔ املا چیک کریں اور دوبارہ کوشش کریں۔",
      captchaFailedError:
        "ہم آپ کی جمع کرائی گئی درخواست کی تصدیق نہیں کر سکے۔ دوبارہ کوشش کریں۔",
      defaultButtonLabel: "سبسکرائب کریں",
      defaultSuccessDouble:
        "اپنی سبسکرپشن کی تصدیق کے لیے اپنا ای میل چیک کریں۔",
      defaultSuccessSingle: "آپ سبسکرائب ہو چکے ہیں۔",
      emailLabel: "ای میل پتہ",
      emailPlaceholder: "you@example.com",
      honeypotLabel: "اس خانے کو خالی چھوڑ دیں",
      invalidEmailError: "name@example.com جیسا ای میل پتہ درج کریں۔",
      notFoundBody: "یہ سائن اپ صفحہ دستیاب نہیں ہے۔",
      notFoundTitle: "سائن اپ صفحہ نہیں ملا",
      rateLimitedBody:
        "بہت زیادہ کوششیں کی گئیں۔ تھوڑی دیر بعد دوبارہ کوشش کریں۔",
      rateLimitedTitle: "تھوڑا انتظار کریں",
      spamHint:
        "ای میل نظر نہیں آ رہی؟ اپنا اسپام یا جنک فولڈر چیک کریں۔ تصدیقی لنکس {days} دن بعد ختم ہو جاتے ہیں۔",
      submittedTabTitle: "جمع ہو گیا —",
      submittedTitleDouble: "اپنا ای میل چیک کریں",
      submittedTitleSingle: "آپ سبسکرائب ہو چکے ہیں",
      typoDidYouMean: "کیا آپ کا مطلب {email} تھا؟",
      typoKeep: "برقرار رکھیں",
      typoUpdatedTo: "{email} پر اپ ڈیٹ کر دیا گیا۔",
      typoUseDomain: "{domain} استعمال کریں",
    },
    unsubscribe: {
      brokenLinkBody:
        "ممکن ہے کاپی کرتے وقت یہ لنک کٹ گیا ہو۔ اسے ای میل سے دوبارہ کھولیں، یا اسی بھیجنے والے کی نئی ای میل میں موجود ان سبسکرائب لنک استعمال کریں۔",
      brokenLinkTitle: "یہ ان سبسکرائب لنک کام نہیں کر رہا",
      confirmBody: "{organization} اب {email} پر {lists} نہیں بھیجے گا۔",
      confirmOptOutBody:
        "{organization} اب {email} پر مارکیٹنگ ای میلز نہیں بھیجے گا۔ آرڈر یا آپ کے اکاؤنٹ سے متعلق ای میلز پھر بھی آ سکتی ہیں۔",
      confirmOptOutTitle: "کیا {organization} سے ان سبسکرائب کریں؟",
      confirmTitle: "کیا {lists} سے ان سبسکرائب کریں؟",
      noActiveListsBody:
        "جس فہرست پر یہ ای میل بھیجی گئی تھی وہ اب فعال نہیں ہے، لہٰذا {organization} اس سے دوبارہ {email} پر ای میلز نہیں بھیجے گا۔",
      noActiveListsTitle: "منسوخ کرنے کے لیے کوئی فعال فہرست نہیں ہے",
      stoppedAllBody:
        "{organization} آئندہ {email} پر نیوز لیٹرز یا آفرز نہیں بھیجے گا۔ آرڈر یا آپ کے اکاؤنٹ سے متعلق ای میلز پھر بھی آ سکتی ہیں۔",
      stoppedAllTitle:
        "آپ کو {organization} سے مارکیٹنگ ای میلز موصول نہیں ہوں گی",
      unsubscribeButton: "سبسکرپشن منسوخ کریں",
      unsubscribedBody:
        "{organization} آئندہ {email} پر {lists} نہیں بھیجے گا۔",
      unsubscribedTitle: "آپ کی سبسکرپشن منسوخ ہو گئی ہے",
    },
  },
};
