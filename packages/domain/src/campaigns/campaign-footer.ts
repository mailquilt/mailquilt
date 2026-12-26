import { RECIPIENT_EMAIL_FOOTER_COPY } from "../i18n/email-footer-copy.ts";
import {
  DEFAULT_RECIPIENT_LOCALE,
  textDirectionOf,
} from "../i18n/recipient-locales.ts";
import type { RecipientLocale } from "../i18n/recipient-locales.ts";
import {
  escapeHtml,
  findLastClosingBodyIndex,
  scanHtmlOpenTags,
} from "../shared/html-scan.ts";

/**
 * What every Campaign email ends with: the Contact's own unsubscribe and
 * preferences links, the Organization's postal address on one line, and any
 * optional statutory legal footer lines. Sending and the dashboard's preview
 * both use these, so the preview shows the footer as it's sent.
 */
export interface CampaignFooter {
  readonly unsubscribeUrl: string | null;
  readonly preferencesUrl: string | null;
  /** From `postalAddressLine`, or `null` for a Campaign that started sending before Organizations had one. */
  readonly addressLine: string | null;
  /** Optional statutory disclosure lines (for example, a German § 5 DDG Impressum). */
  readonly legalFooter?: string | null | undefined;
  /** Recipient-facing locale controlling footer wording and text direction; defaults to `"en"`. */
  readonly locale?: RecipientLocale | undefined;
}

const LINE_BREAK = /\r?\n|\r/u;

/** The Organization's name and postal address on one line, its lines joined by commas. */
export const postalAddressLine = (
  organizationName: string,
  postalAddress: string
) =>
  [organizationName, ...postalAddress.split(LINE_BREAK)]
    .flatMap((line) => {
      const trimmed = line.trim();

      return trimmed === "" ? [] : [trimmed];
    })
    .join(", ");

/**
 * Normalizes an optional legal footer into clean display lines: trims each
 * line, removes leading/trailing empty lines, collapses consecutive blank lines
 * to one, and returns `null` when nothing remains.
 */
export const normalizeLegalFooter = (
  legalFooter: string | null | undefined
) => {
  if (legalFooter === null || legalFooter === undefined) {
    return null;
  }

  const lines: string[] = [];

  for (const rawLine of legalFooter.split(LINE_BREAK)) {
    const trimmed = rawLine.trim();

    if (trimmed === "") {
      if (lines.length > 0 && lines.at(-1) !== "") {
        lines.push("");
      }

      continue;
    }

    lines.push(trimmed);
  }

  while (lines.at(-1) === "") {
    lines.pop();
  }

  return lines.length === 0 ? null : lines;
};

const FOOTER_STYLE =
  "font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:#52525b;text-align:center";

/**
 * Sets `lang` and `dir` on an HTML email's opening `<html>` tag, if present:
 * adds missing attributes for non-default locales / RTL scripts and replaces
 * editor/starter placeholder values (`lang="und"`, `lang="en"` when targeting
 * another locale, `dir="auto"`, or `dir="ltr"` for RTL locales).
 */
export const withDocumentLocaleHtml = (
  html: string,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const dir = textDirectionOf(locale);
  const [htmlTag] = scanHtmlOpenTags(html, "html");

  if (htmlTag === undefined) {
    return html;
  }

  const edits: {
    readonly end: number;
    readonly replacement: string;
    readonly start: number;
  }[] = [];

  let additions = "";

  const langAttr = htmlTag.attributes.find((attr) => attr.name === "lang");

  if (langAttr === undefined) {
    if (locale !== DEFAULT_RECIPIENT_LOCALE) {
      additions += ` lang="${locale}"`;
    }
  } else {
    const normalizedLang = (langAttr.value ?? "").trim().toLowerCase();

    if (
      normalizedLang === "" ||
      normalizedLang === "und" ||
      (normalizedLang === "en" && locale !== DEFAULT_RECIPIENT_LOCALE)
    ) {
      edits.push({
        end: langAttr.end,
        replacement: `lang="${locale}"`,
        start: langAttr.start,
      });
    }
  }

  const dirAttr = htmlTag.attributes.find((attr) => attr.name === "dir");

  if (dirAttr === undefined) {
    if (dir === "rtl") {
      additions += ' dir="rtl"';
    }
  } else {
    const normalizedDir = (dirAttr.value ?? "").trim().toLowerCase();

    if (
      normalizedDir === "" ||
      normalizedDir === "auto" ||
      (normalizedDir === "ltr" && dir === "rtl")
    ) {
      edits.push({
        end: dirAttr.end,
        replacement: `dir="${dir}"`,
        start: dirAttr.start,
      });
    }
  }

  if (additions !== "") {
    const insertAt = htmlTag.end - 1;

    edits.push({
      end: insertAt,
      replacement: additions,
      start: insertAt,
    });
  }

  if (edits.length === 0) {
    return html;
  }

  edits.sort((left, right) => left.start - right.start);

  let out = "";
  let cursor = 0;

  for (const edit of edits) {
    out += html.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }

  return out + html.slice(cursor);
};

const footerAttrsOf = (locale: RecipientLocale, dir: "ltr" | "rtl") => {
  if (locale === DEFAULT_RECIPIENT_LOCALE) {
    return "";
  }

  return dir === "rtl" ? ` lang="${locale}" dir="rtl"` : ` lang="${locale}"`;
};

const footerDirectionStyle = (dir: "ltr" | "rtl") =>
  dir === "rtl" ? ";direction:rtl" : "";

const renderFooterHtmlLine = (
  template: string,
  unsubscribeHtml: string,
  preferencesHtml: string
) =>
  escapeHtml(template)
    .replace("{unsubscribe}", () => unsubscribeHtml)
    .replace("{preferences}", () => preferencesHtml);

/**
 * The Campaign's HTML with its footer at the foot, inside `<body>` when it
 * has one, never inside a comment. The address and legal footer are the
 * Organization's own text, so they are escaped.
 */
export const withFooterHtml = (html: string, footer: CampaignFooter) => {
  const locale = footer.locale ?? DEFAULT_RECIPIENT_LOCALE;
  const dir = textDirectionOf(locale);
  const copy = RECIPIENT_EMAIL_FOOTER_COPY[locale];
  const legalLines = normalizeLegalFooter(footer.legalFooter);
  const hasAddress = footer.addressLine !== null;
  const hasLegal = legalLines !== null;

  const unsubscribeBottom = hasAddress || hasLegal ? "0" : "32px";
  const addressBottom = hasLegal ? "0" : "32px";
  const attrs = footerAttrsOf(locale, dir);
  const dirStyle = footerDirectionStyle(dir);

  const unsubscribeAction =
    footer.unsubscribeUrl === null
      ? `<span style="text-decoration:underline;color:#52525b">${escapeHtml(copy.unsubscribeLink)}</span>`
      : `<a href="${escapeHtml(footer.unsubscribeUrl)}" style="color:#52525b">${escapeHtml(copy.unsubscribeLink)}</a>`;

  const preferencesAction =
    footer.preferencesUrl === null
      ? `<span style="text-decoration:underline;color:#52525b">${escapeHtml(copy.preferencesLink)}</span>`
      : `<a href="${escapeHtml(footer.preferencesUrl)}" style="color:#52525b">${escapeHtml(copy.preferencesLink)}</a>`;

  const unsubscribe = `<p${attrs} style="margin:32px 0 ${unsubscribeBottom};${FOOTER_STYLE}${dirStyle}">${renderFooterHtmlLine(copy.htmlLine, unsubscribeAction, preferencesAction)}</p>`;

  const address =
    footer.addressLine === null
      ? ""
      : `<p${attrs} style="margin:6px 0 ${addressBottom};${FOOTER_STYLE}${dirStyle}">${escapeHtml(footer.addressLine)}</p>`;

  const legal =
    legalLines === null
      ? ""
      : `<p${attrs} style="margin:8px 0 32px;${FOOTER_STYLE}${dirStyle}">${legalLines.map(escapeHtml).join("<br>")}</p>`;

  const localizedHtml = withDocumentLocaleHtml(html, locale);
  const at = findLastClosingBodyIndex(localizedHtml);
  const block = `${unsubscribe}${address}${legal}`;

  return at === undefined
    ? `${localizedHtml}${block}`
    : `${localizedHtml.slice(0, at)}${block}${localizedHtml.slice(at)}`;
};

/** The Campaign's plain-text part with the same footer as `withFooterHtml`. */
export const withFooterText = (text: string, footer: CampaignFooter) => {
  const locale = footer.locale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = RECIPIENT_EMAIL_FOOTER_COPY[locale];
  const legalLines = normalizeLegalFooter(footer.legalFooter);

  const parts = [
    text,
    footer.unsubscribeUrl === null || footer.preferencesUrl === null
      ? copy.textPreviewLine
      : `${copy.textUnsubscribeLabel}\n${footer.unsubscribeUrl}\n${copy.textPreferencesLabel}\n${footer.preferencesUrl}`,
  ];

  if (footer.addressLine !== null) {
    parts.push(footer.addressLine);
  }

  if (legalLines !== null) {
    parts.push(legalLines.join("\n"));
  }

  return parts.join("\n\n");
};
