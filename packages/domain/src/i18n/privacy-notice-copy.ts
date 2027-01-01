import { DEFAULT_RECIPIENT_LOCALE } from "./recipient-locales.ts";
import type { RecipientLocale } from "./recipient-locales.ts";

interface PrivacyNoticeLabels {
  readonly grievanceOfficer: string;
  readonly privacyNotice: string;
}

const DEFAULT_LABELS: PrivacyNoticeLabels = {
  grievanceOfficer: "Grievance officer",
  privacyNotice: "Privacy notice",
};

const OVERRIDES: Partial<Record<RecipientLocale, PrivacyNoticeLabels>> = {
  ar: {
    grievanceOfficer: "مسؤول التظلمات",
    privacyNotice: "إشعار الخصوصية",
  },
  bn: {
    grievanceOfficer: "অভিযোগ নিষ্পত্তি কর্মকর্তা",
    privacyNotice: "গোপনীয়তা বিজ্ঞপ্তি",
  },
  de: {
    grievanceOfficer: "Beschwerdestelle",
    privacyNotice: "Datenschutzhinweis",
  },
  en: DEFAULT_LABELS,
  es: {
    grievanceOfficer: "Oficial de quejas",
    privacyNotice: "Aviso de privacidad",
  },
  fa: {
    grievanceOfficer: "مسئول رسیدگی به شکایات",
    privacyNotice: "اطلاعیه حریم خصوصی",
  },
  fr: {
    grievanceOfficer: "Responsable des réclamations",
    privacyNotice: "Avis de confidentialité",
  },
  "fr-CA": {
    grievanceOfficer: "Responsable des plaintes",
    privacyNotice: "Avis de confidentialité",
  },
  he: {
    grievanceOfficer: "ממונה על פניות הציבור",
    privacyNotice: "הודעת פרטיות",
  },
  hi: {
    grievanceOfficer: "शिकायत अधिकारी",
    privacyNotice: "गोपनीयता सूचना",
  },
  id: {
    grievanceOfficer: "Petugas pengaduan",
    privacyNotice: "Pemberitahuan privasi",
  },
  it: {
    grievanceOfficer: "Responsabile reclami",
    privacyNotice: "Informativa sulla privacy",
  },
  ja: {
    grievanceOfficer: "苦情処理担当者",
    privacyNotice: "プライバシー通知",
  },
  ko: {
    grievanceOfficer: "고충 처리 담당자",
    privacyNotice: "개인정보 처리 안내",
  },
  mr: {
    grievanceOfficer: "तक्रार अधिकारी",
    privacyNotice: "गोपनीयता सूचना",
  },
  nl: {
    grievanceOfficer: "Klachtenfunctionaris",
    privacyNotice: "Privacyverklaring",
  },
  pl: {
    grievanceOfficer: "Rzecznik ds. skarg",
    privacyNotice: "Informacja o prywatności",
  },
  pt: {
    grievanceOfficer: "Responsável por reclamações",
    privacyNotice: "Aviso de privacidade",
  },
  "pt-BR": {
    grievanceOfficer: "Responsável por reclamações",
    privacyNotice: "Aviso de privacidade",
  },
  ru: {
    grievanceOfficer: "Ответственный за жалобы",
    privacyNotice: "Уведомление о конфиденциальности",
  },
  ta: {
    grievanceOfficer: "குறைதீர்க்கும் அதிகாரி",
    privacyNotice: "தனியுரிமை அறிவிப்பு",
  },
  te: {
    grievanceOfficer: "ఫిర్యాదుల అధికారి",
    privacyNotice: "గోప్యతా ప్రకటన",
  },
  th: {
    grievanceOfficer: "เจ้าหน้าที่รับเรื่องร้องเรียน",
    privacyNotice: "ประกาศความเป็นส่วนตัว",
  },
  tr: {
    grievanceOfficer: "Şikâyet sorumlusu",
    privacyNotice: "Gizlilik bildirimi",
  },
  ur: {
    grievanceOfficer: "شکایات افسر",
    privacyNotice: "رازداری کا نوٹس",
  },
  vi: {
    grievanceOfficer: "Người phụ trách khiếu nại",
    privacyNotice: "Thông báo quyền riêng tư",
  },
  "zh-CN": {
    grievanceOfficer: "申诉专员",
    privacyNotice: "隐私通知",
  },
  "zh-TW": {
    grievanceOfficer: "申訴專員",
    privacyNotice: "隱私權通知",
  },
};

/** Returns localized `"Privacy notice"` and `"Grievance officer"` labels with clean English fallback. */
export const privacyNoticeLabelsFor = (
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => OVERRIDES[locale] ?? DEFAULT_LABELS;
