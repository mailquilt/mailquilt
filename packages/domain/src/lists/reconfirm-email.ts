import { normalizeLegalFooter } from "../campaigns/campaign-footer.ts";
import {
  DEFAULT_RECIPIENT_LOCALE,
  textDirectionOf,
} from "../i18n/recipient-locales.ts";
import type { RecipientLocale } from "../i18n/recipient-locales.ts";
import {
  grievanceOfficerHref,
  isValidPrivacyNoticeUrl,
} from "../organizations/organization.ts";
import { escapeHtml } from "../shared/html-scan.ts";

interface ReconfirmEmailCopy {
  readonly body: string;
  readonly browserLinkHint: string;
  readonly buttonLabel: string;
  readonly expiryLine: (formattedDate: string) => string;
  readonly subject: (listName: string) => string;
}

const ENGLISH_COPY: ReconfirmEmailCopy = {
  body: "You have been receiving emails from us under implied consent. Confirm below to keep receiving updates with express consent.",
  browserLinkHint:
    "If the button does not work, open this link in your browser:",
  buttonLabel: "Confirm express consent",
  expiryLine: (formattedDate) =>
    `If you do not confirm by ${formattedDate}, you will be excluded from marketing emails automatically.`,
  subject: (listName) => `Confirm you still want emails from ${listName}`,
};

const FRENCH_COPY: ReconfirmEmailCopy = {
  body: "Vous recevez nos messages sur la base d’un consentement tacite. Confirmez ci-dessous pour continuer à les recevoir avec un consentement exprès.",
  browserLinkHint:
    "Si le bouton ne fonctionne pas, ouvrez ce lien dans votre navigateur :",
  buttonLabel: "Confirmer mon consentement exprès",
  expiryLine: (formattedDate) =>
    `Sans confirmation avant le ${formattedDate}, vous serez automatiquement exclu des envois marketing.`,
  subject: (listName) =>
    `Confirmez que vous souhaitez toujours recevoir les messages de ${listName}`,
};

const FRENCH_CA_COPY: ReconfirmEmailCopy = {
  ...FRENCH_COPY,
  body: "Vous recevez nos courriels sur la base d’un consentement tacite. Confirmez ci-dessous pour continuer à les recevoir avec un consentement exprès.",
  subject: (listName) =>
    `Confirmez que vous souhaitez toujours recevoir les courriels de ${listName}`,
};

const COPY_BY_LOCALE: Readonly<
  Partial<Record<RecipientLocale, ReconfirmEmailCopy>>
> = {
  en: ENGLISH_COPY,
  fr: FRENCH_COPY,
  "fr-CA": FRENCH_CA_COPY,
};

const resolveReconfirmCopyLocale = (locale: RecipientLocale) =>
  COPY_BY_LOCALE[locale] === undefined ? DEFAULT_RECIPIENT_LOCALE : locale;

/** Returns localized copy for a CASL re-confirmation email (English fallback). */
export const reconfirmEmailCopy = (
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => COPY_BY_LOCALE[locale] ?? ENGLISH_COPY;

/** Content required to render a CASL implied-to-express re-confirmation email. */
export interface ReconfirmEmailContent {
  readonly addressLine: string | null;
  readonly expiresDateLabel: string | null;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly grievanceOfficerLabel?: string | undefined;
  readonly legalFooter?: string | null | undefined;
  readonly listName: string;
  readonly locale?: RecipientLocale | undefined;
  readonly organizationName: string;
  readonly privacyNoticeLabel?: string | undefined;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly reconfirmUrl: string;
}

const FONT = "font-family:Arial,sans-serif;";

const renderReconfirmNoticeHtml = (
  content: ReconfirmEmailContent,
  isolatedLangAttrs: string,
  isolatedDirStyle: string,
  hasPrecedingFooter: boolean
) => {
  const noticeParts: string[] = [];

  if (
    content.privacyNoticeUrl !== undefined &&
    content.privacyNoticeUrl !== null &&
    isValidPrivacyNoticeUrl(content.privacyNoticeUrl)
  ) {
    const label = escapeHtml(content.privacyNoticeLabel ?? "Privacy notice");
    const href = escapeHtml(content.privacyNoticeUrl);

    noticeParts.push(
      `<a href="${href}" style="color:#52525b;text-decoration:underline">${label}</a>`
    );
  }

  if (
    content.grievanceOfficerContact !== undefined &&
    content.grievanceOfficerContact !== null &&
    content.grievanceOfficerContact.trim() !== ""
  ) {
    const rawContact = content.grievanceOfficerContact.trim();

    const label = escapeHtml(
      content.grievanceOfficerLabel ?? "Grievance officer"
    );

    const href = grievanceOfficerHref(rawContact);

    noticeParts.push(
      href === null
        ? `${label}: ${escapeHtml(rawContact)}`
        : `${label}: <a href="${escapeHtml(href)}" style="color:#52525b;text-decoration:underline">${escapeHtml(rawContact)}</a>`
    );
  }

  if (noticeParts.length === 0) {
    return "";
  }

  return `<p${isolatedLangAttrs} style="margin:${hasPrecedingFooter ? "8px" : "24px"} 0 0;${isolatedDirStyle}${FONT}font-size:13px;line-height:1.5;color:#52525b">${noticeParts.join(" · ")}</p>`;
};

/** Renders the HTML part of a CASL re-confirmation email with all values escaped. */
export const reconfirmEmailHtml = (content: ReconfirmEmailContent) => {
  const requestedLocale = content.locale ?? DEFAULT_RECIPIENT_LOCALE;
  const copyLocale = resolveReconfirmCopyLocale(requestedLocale);
  const dir = textDirectionOf(copyLocale);
  const copy = reconfirmEmailCopy(copyLocale);
  const escapedUrl = escapeHtml(content.reconfirmUrl);
  const legalLines = normalizeLegalFooter(content.legalFooter);

  const requestedDir = textDirectionOf(requestedLocale);
  const isLocalizedNotice = requestedLocale !== copyLocale;

  const isolatedLangAttrs = isLocalizedNotice
    ? ` lang="${requestedLocale}" dir="${requestedDir}"`
    : "";

  const isolatedDirStyle =
    isLocalizedNotice && requestedDir === "rtl"
      ? "direction:rtl;text-align:right;"
      : "";

  const rtlContainerStyle =
    dir === "rtl" ? "direction:rtl;text-align:right;" : "";

  const expiryParagraph =
    content.expiresDateLabel === null
      ? ""
      : `<p style="margin:0 0 16px;${FONT}font-size:15px;line-height:1.5;color:#52525b">${escapeHtml(copy.expiryLine(content.expiresDateLabel))}</p>`;

  const address =
    content.addressLine === null
      ? ""
      : `<p style="margin:24px 0 0;${FONT}font-size:13px;line-height:1.5;color:#52525b">${escapeHtml(content.addressLine)}</p>`;

  const legal =
    legalLines === null
      ? ""
      : `<p${isolatedLangAttrs} style="margin:${content.addressLine === null ? "24px" : "8px"} 0 0;${isolatedDirStyle}${FONT}font-size:13px;line-height:1.5;color:#52525b">${legalLines.map(escapeHtml).join("<br>")}</p>`;

  const noticeHtml = renderReconfirmNoticeHtml(
    content,
    isolatedLangAttrs,
    isolatedDirStyle,
    content.addressLine !== null || legalLines !== null
  );

  return [
    `<!doctype html><html lang="${copyLocale}" dir="${dir}"><head><meta charset="utf-8"></head>`,
    `<body dir="${dir}" style="margin:0;padding:32px 16px;background:#ffffff;${FONT}color:#111113">`,
    `<div style="max-width:560px;margin:0 auto;${rtlContainerStyle}">`,
    `<p style="margin:0 0 8px;${FONT}font-size:14px;line-height:1.4;color:#52525b">${escapeHtml(content.organizationName)}</p>`,
    `<h1 style="margin:0 0 20px;${FONT}font-size:22px;line-height:1.3;color:#111113">${escapeHtml(content.listName)}</h1>`,
    `<p style="margin:0 0 16px;${FONT}font-size:16px;line-height:1.6;color:#27272a">${escapeHtml(copy.body)}</p>`,
    expiryParagraph,
    `<p style="margin:24px 0"><a href="${escapedUrl}" style="display:inline-block;padding:12px 20px;background:#111113;color:#ffffff;text-decoration:none;border-radius:6px;${FONT}font-size:15px;font-weight:600">${escapeHtml(copy.buttonLabel)}</a></p>`,
    `<p style="margin:16px 0 0;${FONT}font-size:13px;line-height:1.5;color:#52525b;word-break:break-all">${escapeHtml(copy.browserLinkHint)}<br><a href="${escapedUrl}" style="color:#52525b;direction:ltr;unicode-bidi:embed">${escapedUrl}</a></p>`,
    address,
    legal,
    noticeHtml,
    "</div></body></html>",
  ].join("");
};

/** Renders the plain-text part of a CASL re-confirmation email. */
export const reconfirmEmailText = (content: ReconfirmEmailContent) => {
  const locale = content.locale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = reconfirmEmailCopy(locale);
  const legalLines = normalizeLegalFooter(content.legalFooter);

  const parts = [
    `${content.organizationName} — ${content.listName}`,
    "",
    copy.body,
  ];

  if (content.expiresDateLabel !== null) {
    parts.push("", copy.expiryLine(content.expiresDateLabel));
  }

  parts.push("", `${copy.buttonLabel}:`, content.reconfirmUrl);

  if (content.addressLine !== null) {
    parts.push("", content.addressLine);
  }

  if (legalLines !== null) {
    parts.push("", legalLines.join("\n"));
  }

  const noticeLines: string[] = [];

  if (
    content.privacyNoticeUrl !== undefined &&
    content.privacyNoticeUrl !== null &&
    isValidPrivacyNoticeUrl(content.privacyNoticeUrl)
  ) {
    noticeLines.push(
      `${content.privacyNoticeLabel ?? "Privacy notice"}: ${content.privacyNoticeUrl}`
    );
  }

  if (
    content.grievanceOfficerContact !== undefined &&
    content.grievanceOfficerContact !== null &&
    content.grievanceOfficerContact.trim() !== ""
  ) {
    noticeLines.push(
      `${content.grievanceOfficerLabel ?? "Grievance officer"}: ${content.grievanceOfficerContact.trim()}`
    );
  }

  if (noticeLines.length > 0) {
    parts.push("", noticeLines.join("\n"));
  }

  return parts.join("\n");
};
