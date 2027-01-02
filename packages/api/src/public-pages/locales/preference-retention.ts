import { textDirectionOf } from "@repo/domain";
import type { EmailFrequency, RecipientLocale } from "@repo/domain";

interface PreferenceRetentionCopy {
  readonly dir: "ltr" | "rtl";
  readonly frequencyAllDesc: string;
  readonly frequencyAllLabel: string;
  readonly frequencyBody: string;
  readonly frequencyHeading: string;
  readonly frequencyMonthlyDesc: string;
  readonly frequencyMonthlyLabel: string;
  readonly frequencySaveButton: string;
  readonly frequencyWeeklyDesc: string;
  readonly frequencyWeeklyLabel: string;
  readonly isFallback: boolean;
  readonly noticeFrequencyUpdated: string;
  readonly noticeSnoozeResumed: string;
  readonly noticeSnoozed: string;
  readonly privacyAllowButton: string;
  readonly privacyHeading: string;
  readonly privacyItemTitle: string;
  readonly privacyStatusOff: string;
  readonly privacyStatusOn: string;
  readonly privacyTurnOffButton: string;
  readonly resolvedLocale: RecipientLocale;
  readonly snoozeActiveBody: string;
  readonly snoozeActiveHeading: string;
  readonly snoozeBody: string;
  readonly snoozeDaysButton: string;
  readonly snoozeExtendDaysButton: string;
  readonly snoozeExtendLabel: string;
  readonly snoozeHeading: string;
  readonly snoozeResumeButton: string;
  readonly statusNotSubscribed: string;
  readonly statusSubscribedShort: string;
  readonly topicsHeading: string;
  readonly unsubSnoozeBody: string;
  readonly unsubSnoozeButton: string;
  readonly unsubSnoozeHeading: string;
  readonly unsubSnoozedBody: string;
  readonly unsubSnoozedTitle: string;
}

type PreferenceRetentionStrings = Omit<
  PreferenceRetentionCopy,
  "dir" | "isFallback" | "resolvedLocale"
>;

const ENGLISH_COPY: PreferenceRetentionStrings = {
  frequencyAllDesc: "Receive every marketing email as soon as it’s sent.",
  frequencyAllLabel: "All updates",
  frequencyBody:
    "Choose how often you’d like to receive marketing emails from {organization}.",
  frequencyHeading: "Email frequency",
  frequencyMonthlyDesc:
    "Hear from us only for monthly roundups and major updates.",
  frequencyMonthlyLabel: "Monthly highlights",
  frequencySaveButton: "Save frequency",
  frequencyWeeklyDesc:
    "Prefer weekly summaries instead of frequent individual updates.",
  frequencyWeeklyLabel: "Weekly digest",
  noticeFrequencyUpdated: "Email frequency updated to {frequency}.",
  noticeSnoozeResumed: "Marketing emails have resumed.",
  noticeSnoozed: "Marketing emails are paused until {date}.",
  privacyAllowButton: "Allow tracking",
  privacyHeading: "Privacy",
  privacyItemTitle: "Open and link tracking",
  privacyStatusOff: "Tracking is off",
  privacyStatusOn: "Tracking is on",
  privacyTurnOffButton: "Turn off tracking",
  snoozeActiveBody:
    "Marketing emails from {organization} are paused until {date}. Essential account emails still arrive.",
  snoozeActiveHeading: "Marketing emails are paused",
  snoozeBody:
    "Pause marketing emails from {organization} without unsubscribing. Essential account messages still arrive.",
  snoozeDaysButton: "Pause {days} days",
  snoozeExtendDaysButton: "+{days} days",
  snoozeExtendLabel: "Extend pause",
  snoozeHeading: "Need a break? Pause marketing emails",
  snoozeResumeButton: "Resume emails now",
  statusNotSubscribed: "Not subscribed",
  statusSubscribedShort: "Subscribed",
  topicsHeading: "Topics",
  unsubSnoozeBody:
    "Pause marketing emails from {organization} for 30 days without losing your list subscriptions.",
  unsubSnoozeButton: "Pause emails for 30 days",
  unsubSnoozeHeading: "Need a short break instead?",
  unsubSnoozedBody:
    "{email} won’t receive marketing emails from {organization} until {date}. Your list subscriptions stay intact.",
  unsubSnoozedTitle: "Marketing emails paused",
};

const FRENCH_COPY: PreferenceRetentionStrings = {
  frequencyAllDesc: "Recevez chaque e-mail marketing dès son envoi.",
  frequencyAllLabel: "Toutes les actualités",
  frequencyBody:
    "Choisissez la fréquence à laquelle vous souhaitez recevoir les e-mails marketing de {organization}.",
  frequencyHeading: "Fréquence des e-mails",
  frequencyMonthlyDesc:
    "Recevez uniquement les récapitulatifs mensuels et annonces majeures.",
  frequencyMonthlyLabel: "Résumé mensuel",
  frequencySaveButton: "Enregistrer la fréquence",
  frequencyWeeklyDesc:
    "Recevez un condensé hebdomadaire plutôt que des envois fréquents.",
  frequencyWeeklyLabel: "Résumé hebdomadaire",
  noticeFrequencyUpdated: "Fréquence des e-mails mise à jour : {frequency}.",
  noticeSnoozeResumed: "Les e-mails marketing ont repris.",
  noticeSnoozed: "Les e-mails marketing sont mis en pause jusqu’au {date}.",
  privacyAllowButton: "Autoriser le suivi",
  privacyHeading: "Confidentialité",
  privacyItemTitle: "Suivi des ouvertures et des clics",
  privacyStatusOff: "Suivi désactivé",
  privacyStatusOn: "Suivi activé",
  privacyTurnOffButton: "Désactiver le suivi",
  snoozeActiveBody:
    "Les e-mails marketing de {organization} sont mis en pause jusqu’au {date}. Les messages essentiels restent envoyés.",
  snoozeActiveHeading: "Les e-mails marketing sont en pause",
  snoozeBody:
    "Mettez en pause les e-mails marketing de {organization} sans vous désabonner.",
  snoozeDaysButton: "Pause de {days} jours",
  snoozeExtendDaysButton: "+{days} jours",
  snoozeExtendLabel: "Prolonger la pause",
  snoozeHeading: "Besoin d’une pause ? Suspendre les e-mails marketing",
  snoozeResumeButton: "Reprendre maintenant",
  statusNotSubscribed: "Non abonné",
  statusSubscribedShort: "Abonné",
  topicsHeading: "Sujets",
  unsubSnoozeBody:
    "Mettez en pause les e-mails marketing de {organization} pendant 30 jours sans perdre vos abonnements.",
  unsubSnoozeButton: "Mettre en pause pendant 30 jours",
  unsubSnoozeHeading: "Besoin d’une courte pause plutôt ?",
  unsubSnoozedBody:
    "{email} ne recevra pas d’e-mails marketing de {organization} jusqu’au {date}. Vos abonnements sont conservés.",
  unsubSnoozedTitle: "E-mails marketing mis en pause",
};

const FRENCH_CA_COPY: PreferenceRetentionStrings = {
  ...FRENCH_COPY,
  frequencyAllDesc: "Recevez chaque courriel marketing dès son envoi.",
  frequencyBody:
    "Choisissez la fréquence à laquelle vous souhaitez recevoir les courriels marketing de {organization}.",
  frequencyHeading: "Fréquence des courriels",
  noticeFrequencyUpdated: "Fréquence des courriels mise à jour : {frequency}.",
  noticeSnoozeResumed: "Les courriels marketing ont repris.",
  noticeSnoozed: "Les courriels marketing sont mis en pause jusqu’au {date}.",
  snoozeActiveBody:
    "Les courriels marketing de {organization} sont mis en pause jusqu’au {date}. Les messages essentiels restent envoyés.",
  snoozeActiveHeading: "Les courriels marketing sont en pause",
  snoozeBody:
    "Mettez en pause les courriels marketing de {organization} sans vous désabonner.",
  snoozeHeading: "Besoin d’une pause ? Suspendre les courriels marketing",
  unsubSnoozeBody:
    "Mettez en pause les courriels marketing de {organization} pendant 30 jours sans perdre vos abonnements.",
  unsubSnoozedBody:
    "{email} ne recevra pas de courriels marketing de {organization} jusqu’au {date}. Vos abonnements sont conservés.",
  unsubSnoozedTitle: "Courriels marketing mis en pause",
};

const GERMAN_COPY: PreferenceRetentionStrings = {
  frequencyAllDesc: "Erhalten Sie jede Marketing-E-Mail direkt nach Versand.",
  frequencyAllLabel: "Alle Neuigkeiten",
  frequencyBody:
    "Wählen Sie, wie oft Sie Marketing-E-Mails von {organization} erhalten möchten.",
  frequencyHeading: "E-Mail-Häufigkeit",
  frequencyMonthlyDesc:
    "Nur monatliche Zusammenfassungen und wichtige Neuigkeiten.",
  frequencyMonthlyLabel: "Monatliche Highlights",
  frequencySaveButton: "Häufigkeit speichern",
  frequencyWeeklyDesc: "Wöchentliche Zusammenfassung statt einzelner E-Mails.",
  frequencyWeeklyLabel: "Wöchentlicher Rückblick",
  noticeFrequencyUpdated: "E-Mail-Häufigkeit aktualisiert: {frequency}.",
  noticeSnoozeResumed: "Marketing-E-Mails wurden wieder aktiviert.",
  noticeSnoozed: "Marketing-E-Mails sind bis zum {date} pausiert.",
  privacyAllowButton: "Tracking erlauben",
  privacyHeading: "Datenschutz",
  privacyItemTitle: "Öffnungs- und Link-Tracking",
  privacyStatusOff: "Tracking ist aus",
  privacyStatusOn: "Tracking ist an",
  privacyTurnOffButton: "Tracking deaktivieren",
  snoozeActiveBody:
    "Marketing-E-Mails von {organization} sind bis zum {date} pausiert. Wichtige Kontonachrichten kommen weiterhin an.",
  snoozeActiveHeading: "Marketing-E-Mails sind pausiert",
  snoozeBody:
    "Pausieren Sie Marketing-E-Mails von {organization}, ohne sich abzumelden.",
  snoozeDaysButton: "{days} Tage pausieren",
  snoozeExtendDaysButton: "+{days} Tage",
  snoozeExtendLabel: "Pause verlängern",
  snoozeHeading: "Pause gefällig? Marketing-E-Mails pausieren",
  snoozeResumeButton: "E-Mails jetzt fortsetzen",
  statusNotSubscribed: "Nicht abonniert",
  statusSubscribedShort: "Abonniert",
  topicsHeading: "Themen",
  unsubSnoozeBody:
    "Pausieren Sie Marketing-E-Mails von {organization} für 30 Tage, ohne Ihre Abonnements zu verlieren.",
  unsubSnoozeButton: "E-Mails für 30 Tage pausieren",
  unsubSnoozeHeading: "Lieber eine kurze Pause einlegen?",
  unsubSnoozedBody:
    "{email} erhält bis zum {date} keine Marketing-E-Mails von {organization}. Ihre Abonnements bleiben erhalten.",
  unsubSnoozedTitle: "Marketing-E-Mails pausiert",
};

const SPANISH_COPY: PreferenceRetentionStrings = {
  frequencyAllDesc: "Recibe cada correo de marketing en cuanto se envíe.",
  frequencyAllLabel: "Todas las novedades",
  frequencyBody:
    "Elige con qué frecuencia quieres recibir correos de marketing de {organization}.",
  frequencyHeading: "Frecuencia de correos",
  frequencyMonthlyDesc: "Solo resúmenes mensuales y novedades importantes.",
  frequencyMonthlyLabel: "Resumen mensual",
  frequencySaveButton: "Guardar frecuencia",
  frequencyWeeklyDesc: "Resúmenes semanales en lugar de envíos frecuentes.",
  frequencyWeeklyLabel: "Resumen semanal",
  noticeFrequencyUpdated: "Frecuencia actualizada a {frequency}.",
  noticeSnoozeResumed: "Se reanudaron los correos de marketing.",
  noticeSnoozed: "Los correos de marketing están pausados hasta el {date}.",
  privacyAllowButton: "Permitir seguimiento",
  privacyHeading: "Privacidad",
  privacyItemTitle: "Seguimiento de aperturas y enlaces",
  privacyStatusOff: "Seguimiento desactivado",
  privacyStatusOn: "Seguimiento activado",
  privacyTurnOffButton: "Desactivar seguimiento",
  snoozeActiveBody:
    "Los correos de marketing de {organization} están pausados hasta el {date}. Los correos esenciales seguirán llegando.",
  snoozeActiveHeading: "Correos de marketing pausados",
  snoozeBody:
    "Pausa los correos de marketing de {organization} sin cancelar tus suscripciones.",
  snoozeDaysButton: "Pausar {days} días",
  snoozeExtendDaysButton: "+{days} días",
  snoozeExtendLabel: "Ampliar pausa",
  snoozeHeading: "¿Necesitas un descanso? Pausa los correos de marketing",
  snoozeResumeButton: "Reanudar correos ahora",
  statusNotSubscribed: "No suscrito",
  statusSubscribedShort: "Suscrito",
  topicsHeading: "Temas",
  unsubSnoozeBody:
    "Pausa los correos de marketing de {organization} durante 30 días sin perder tus suscripciones.",
  unsubSnoozeButton: "Pausar correos 30 días",
  unsubSnoozeHeading: "¿Prefieres una pausa breve?",
  unsubSnoozedBody:
    "{email} no recibirá correos de marketing de {organization} hasta el {date}. Tus suscripciones siguen activas.",
  unsubSnoozedTitle: "Correos de marketing pausados",
};

const ARABIC_COPY: PreferenceRetentionStrings = {
  frequencyAllDesc: "استلم كل رسالة تسويقية فور إرسالها.",
  frequencyAllLabel: "جميع التحديثات",
  frequencyBody: "اختر عدد مرات استلام رسائل التسويق من {organization}.",
  frequencyHeading: "تكرار الرسائل",
  frequencyMonthlyDesc: "ملخصات شهرية وأهم التحديثات فقط.",
  frequencyMonthlyLabel: "ملخص شهري",
  frequencySaveButton: "حفظ التكرار",
  frequencyWeeklyDesc: "ملخص أسبوعي بدلاً من الرسائل المتكررة.",
  frequencyWeeklyLabel: "ملخص أسبوعي",
  noticeFrequencyUpdated: "تم تحديث تكرار الرسائل إلى {frequency}.",
  noticeSnoozeResumed: "تم استئناف رسائل البريد التسويقي.",
  noticeSnoozed: "تم إيقاف رسائل البريد التسويقي مؤقتاً حتى {date}.",
  privacyAllowButton: "السماح بالتتبع",
  privacyHeading: "الخصوصية",
  privacyItemTitle: "تتبع الفتح والروابط",
  privacyStatusOff: "التتبع متوقف",
  privacyStatusOn: "التتبع مفعّل",
  privacyTurnOffButton: "إيقاف التتبع",
  snoozeActiveBody:
    "تم إيقاف رسائل التسويق من {organization} مؤقتاً حتى {date}. ستستمر رسائل الحساب الأساسية في الوصول.",
  snoozeActiveHeading: "رسائل التسويق متوقفة مؤقتاً",
  snoozeBody: "أوقف رسائل التسويق من {organization} مؤقتاً دون إلغاء اشتراكاتك.",
  snoozeDaysButton: "إيقاف {days} يوماً",
  snoozeExtendDaysButton: "+{days} يوماً",
  snoozeExtendLabel: "تمديد الإيقاف المؤقت",
  snoozeHeading: "تحتاج إلى استراحة؟ أوقف رسائل التسويق مؤقتاً",
  snoozeResumeButton: "استئناف الرسائل الآن",
  statusNotSubscribed: "غير مشترك",
  statusSubscribedShort: "مشترك",
  topicsHeading: "المواضيع",
  unsubSnoozeBody:
    "أوقف رسائل التسويق من {organization} لمدة 30 يوماً دون فقدان اشتراكاتك.",
  unsubSnoozeButton: "إيقاف الرسائل لمدة 30 يوماً",
  unsubSnoozeHeading: "هل تفضل استراحة قصيرة بدلاً من ذلك؟",
  unsubSnoozedBody:
    "لن يتلقى {email} رسائل تسويقية من {organization} حتى {date}. ستبقى اشتراكاتك محفوظة.",
  unsubSnoozedTitle: "تم إيقاف رسائل التسويق مؤقتاً",
};

const HEBREW_COPY: PreferenceRetentionStrings = {
  frequencyAllDesc: "קבל כל דוא״ל שיווקי ברגע שהוא נשלח.",
  frequencyAllLabel: "כל העדכונים",
  frequencyBody: "בחר באיזו תדירות תרצה לקבל דוא״ל שיווקי מ-{organization}.",
  frequencyHeading: "תדירות דוא״ל",
  frequencyMonthlyDesc: "סיכומים חודשיים ועדכונים מרכזיים בלבד.",
  frequencyMonthlyLabel: "סיכום חודשי",
  frequencySaveButton: "שמור תדירות",
  frequencyWeeklyDesc: "סיכום שבועי במקום עדכונים תכופים.",
  frequencyWeeklyLabel: "סיכום שבועי",
  noticeFrequencyUpdated: "תדירות הדוא״ל עודכנה ל-{frequency}.",
  noticeSnoozeResumed: "הודעות הדוא״ל השיווקי חודשו.",
  noticeSnoozed: "הודעות הדוא״ל השיווקי מושהות עד {date}.",
  privacyAllowButton: "אפשר מעקב",
  privacyHeading: "פרטיות",
  privacyItemTitle: "מעקב פתיחות וקישורים",
  privacyStatusOff: "המעקב כבוי",
  privacyStatusOn: "המעקב פעיל",
  privacyTurnOffButton: "כבה מעקב",
  snoozeActiveBody:
    "הודעות הדוא״ל השיווקי מ-{organization} מושהות עד {date}. הודעות חשבון חיוניות ימשיכו להגיע.",
  snoozeActiveHeading: "דוא״ל שיווקי מושהה",
  snoozeBody: "השהה דוא״ל שיווקי מ-{organization} מבלי לבטל את המנוי.",
  snoozeDaysButton: "השהה ל-{days} ימים",
  snoozeExtendDaysButton: "+{days} ימים",
  snoozeExtendLabel: "הארך השהיה",
  snoozeHeading: "צריך הפסקה? השהה דוא״ל שיווקי",
  snoozeResumeButton: "חדש הודעות עכשיו",
  statusNotSubscribed: "לא רשום",
  statusSubscribedShort: "רשום",
  topicsHeading: "נושאים",
  unsubSnoozeBody:
    "השהה הודעות שיווקיות מ-{organization} ל-30 ימים מבלי לאבד את המנויים שלך.",
  unsubSnoozeButton: "השהה הודעות ל-30 ימים",
  unsubSnoozeHeading: "מעדיף הפסקה קצרה במקום?",
  unsubSnoozedBody:
    "{email} לא יקבל הודעות שיווקיות מ-{organization} עד {date}. המנויים שלך נשארים שמורים.",
  unsubSnoozedTitle: "הודעות שיווקיות מושהות",
};

const PERSIAN_COPY: PreferenceRetentionStrings = {
  frequencyAllDesc: "همه ایمیل‌های بازاریابی را به‌محض ارسال دریافت کنید.",
  frequencyAllLabel: "همه به‌روزرسانی‌ها",
  frequencyBody:
    "انتخاب کنید هر چند وقت یک‌بار ایمیل‌های بازاریابی {organization} را دریافت کنید.",
  frequencyHeading: "تناوب ایمیل",
  frequencyMonthlyDesc: "فقط خلاصه‌های ماهانه و خبرهای مهم.",
  frequencyMonthlyLabel: "خلاصه ماهانه",
  frequencySaveButton: "ذخیره تناوب",
  frequencyWeeklyDesc: "خلاصه هفتگی به‌جای ارسال‌های مکرر.",
  frequencyWeeklyLabel: "خلاصه هفتگی",
  noticeFrequencyUpdated: "تناوب ایمیل به {frequency} تغییر یافت.",
  noticeSnoozeResumed: "ارسال ایمیل‌های بازاریابی از سر گرفته شد.",
  noticeSnoozed: "ایمیل‌های بازاریابی تا تاریخ {date} متوقف شدند.",
  privacyAllowButton: "اجازه ردیابی",
  privacyHeading: "حریم خصوصی",
  privacyItemTitle: "ردیابی باز شدن و کلیک‌ها",
  privacyStatusOff: "ردیابی خاموش است",
  privacyStatusOn: "ردیابی روشن است",
  privacyTurnOffButton: "خاموش کردن ردیابی",
  snoozeActiveBody:
    "ایمیل‌های بازاریابی از {organization} تا {date} متوقف شده‌اند. ایمیل‌های ضروری حساب همچنان ارسال می‌شوند.",
  snoozeActiveHeading: "ایمیل‌های بازاریابی متوقف شده‌اند",
  snoozeBody:
    "ایمیل‌های بازاریابی {organization} را بدون لغو اشتراک موقتاً متوقف کنید.",
  snoozeDaysButton: "توقف {days} روزه",
  snoozeExtendDaysButton: "+{days} روز",
  snoozeExtendLabel: "تمدید توقف",
  snoozeHeading: "نیاز به استراحت دارید؟ ایمیل‌های بازاریابی را متوقف کنید",
  snoozeResumeButton: "ادامه ارسال از همین حالا",
  statusNotSubscribed: "عضو نیستید",
  statusSubscribedShort: "عضو",
  topicsHeading: "موضوعات",
  unsubSnoozeBody:
    "ایمیل‌های بازاریابی {organization} را برای ۳۰ روز بدون از دست دادن اشتراک‌ها متوقف کنید.",
  unsubSnoozeButton: "توقف ایمیل‌ها برای ۳۰ روز",
  unsubSnoozeHeading: "به‌جای آن استراحت کوتاهی ترجیح می‌دهید؟",
  unsubSnoozedBody:
    "{email} تا {date} ایمیل بازاریابی از {organization} دریافت نخواهد کرد. اشتراک‌های شما حفظ می‌شوند.",
  unsubSnoozedTitle: "ایمیل‌های بازاریابی متوقف شدند",
};

const URDU_COPY: PreferenceRetentionStrings = {
  frequencyAllDesc: "ہر مارکیٹنگ ای میل بھیجے جانے پر فوری حاصل کریں۔",
  frequencyAllLabel: "تمام اپ ڈیٹس",
  frequencyBody:
    "منتخب کریں کہ آپ {organization} سے مارکیٹنگ ای میلز کتنی بار وصول کرنا چاہتے ہیں۔",
  frequencyHeading: "ای میل کی تعداد",
  frequencyMonthlyDesc: "صرف ماہانہ خلاصہ اور اہم خبریں۔",
  frequencyMonthlyLabel: "ماہانہ خلاصہ",
  frequencySaveButton: "تعداد محفوظ کریں",
  frequencyWeeklyDesc: "بار بار ای میلز کے بجائے ہفتہ وار خلاصہ۔",
  frequencyWeeklyLabel: "ہفتہ وار خلاصہ",
  noticeFrequencyUpdated: "ای میل کی تعداد {frequency} پر اپ ڈیٹ ہو گئی۔",
  noticeSnoozeResumed: "مارکیٹنگ ای میلز دوبارہ شروع ہو گئی ہیں۔",
  noticeSnoozed: "مارکیٹنگ ای میلز {date} تک عارضی طور پر بند ہیں۔",
  privacyAllowButton: "ٹریکنگ کی اجازت دیں",
  privacyHeading: "پرائیویسی",
  privacyItemTitle: "اوپن اور لنک ٹریکنگ",
  privacyStatusOff: "ٹریکنگ بند ہے",
  privacyStatusOn: "ٹریکنگ آن ہے",
  privacyTurnOffButton: "ٹریکنگ بند کریں",
  snoozeActiveBody:
    "{organization} کی مارکیٹنگ ای میلز {date} تک عارضی طور پر بند ہیں۔ ضروری اکاؤنٹ ای میلز آتی رہیں گی۔",
  snoozeActiveHeading: "مارکیٹنگ ای میلز عارضی طور پر بند ہیں",
  snoozeBody:
    "سبسکرپشن ختم کیے بغیر {organization} کی مارکیٹنگ ای میلز عارضی طور پر روکیں۔",
  snoozeDaysButton: "{days} دن کے لیے روکیں",
  snoozeExtendDaysButton: "+{days} دن",
  snoozeExtendLabel: "وقفہ بڑھائیں",
  snoozeHeading: "وقفہ چاہیے؟ مارکیٹنگ ای میلز روکیں",
  snoozeResumeButton: "ابھی ای میلز بحال کریں",
  statusNotSubscribed: "سبسکرائب نہیں",
  statusSubscribedShort: "سبسکرائب شدہ",
  topicsHeading: "موضوعات",
  unsubSnoozeBody:
    "اپنی سبسکرپشن کھوئے بغیر {organization} کی مارکیٹنگ ای میلز 30 دن کے لیے روکیں۔",
  unsubSnoozeButton: "30 دن کے لیے ای میلز روکیں",
  unsubSnoozeHeading: "کیا اس کے بجائے مختصر وقفہ چاہتے ہیں؟",
  unsubSnoozedBody:
    "{email} کو {date} تک {organization} سے مارکیٹنگ ای میلز نہیں آئیں گی۔ آپ کی سبسکرپشنز محفوظ رہیں گی۔",
  unsubSnoozedTitle: "مارکیٹنگ ای میلز عارضی طور پر بند ہیں",
};

const BY_LOCALE: Readonly<
  Partial<Record<RecipientLocale, PreferenceRetentionStrings>>
> = {
  ar: ARABIC_COPY,
  de: GERMAN_COPY,
  en: ENGLISH_COPY,
  es: SPANISH_COPY,
  fa: PERSIAN_COPY,
  fr: FRENCH_COPY,
  "fr-CA": FRENCH_CA_COPY,
  he: HEBREW_COPY,
  ur: URDU_COPY,
};

/** Returns localized Preference Center Snooze, Topic, and Frequency copy for `locale`, with explicit fallback metadata. */
export const preferenceRetentionCopy = (locale: RecipientLocale) => {
  const localized = BY_LOCALE[locale];

  if (localized !== undefined) {
    return {
      ...localized,
      dir: textDirectionOf(locale),
      isFallback: false,
      resolvedLocale: locale,
    } satisfies PreferenceRetentionCopy;
  }

  return {
    ...ENGLISH_COPY,
    dir: "ltr" as const,
    isFallback: true,
    resolvedLocale: "en" as const,
  } satisfies PreferenceRetentionCopy;
};

/** Returns the localized display label for an `EmailFrequency` choice. */
export const emailFrequencyLabelFor = (
  frequency: EmailFrequency,
  copy: PreferenceRetentionCopy
) => {
  if (frequency === "weekly") {
    return copy.frequencyWeeklyLabel;
  }

  if (frequency === "monthly") {
    return copy.frequencyMonthlyLabel;
  }

  return copy.frequencyAllLabel;
};
