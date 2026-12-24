import { escapeHtml, findLastClosingBodyIndex } from "../shared/html-scan.ts";

/**
 * What every Campaign email ends with: the Contact's own unsubscribe and
 * preferences links, and the Organization's postal address on one line. Sending and the dashboard's
 * preview both use these, so the preview shows the footer as it's sent.
 */
export interface CampaignFooter {
  readonly unsubscribeUrl: string | null;
  readonly preferencesUrl: string | null;
  /** From `postalAddressLine`, or `null` for a Campaign that started sending before Organizations had one. */
  readonly addressLine: string | null;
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

const FOOTER_STYLE =
  "font-family:Arial,sans-serif;font-size:13px;line-height:1.5;color:#52525b;text-align:center";

/**
 * The Campaign's HTML with its footer at the foot, inside `<body>` when it
 * has one, never inside a comment. The address is the Organization's own
 * text, so it's escaped.
 */
export const withFooterHtml = (html: string, footer: CampaignFooter) => {
  const below = footer.addressLine === null ? "32px" : "0";

  const unsubscribeAction =
    footer.unsubscribeUrl === null
      ? '<span style="text-decoration:underline;color:#52525b">Unsubscribe</span>'
      : `<a href="${escapeHtml(footer.unsubscribeUrl)}" style="color:#52525b">Unsubscribe</a>`;

  const preferencesAction =
    footer.preferencesUrl === null
      ? '<span style="text-decoration:underline;color:#52525b">manage your preferences</span>'
      : `<a href="${escapeHtml(footer.preferencesUrl)}" style="color:#52525b">manage your preferences</a>`;

  const unsubscribe = `<p style="margin:32px 0 ${below};${FOOTER_STYLE}">Don’t want these emails? ${unsubscribeAction} or ${preferencesAction}</p>`;

  const address =
    footer.addressLine === null
      ? ""
      : `<p style="margin:6px 0 32px;${FOOTER_STYLE}">${escapeHtml(footer.addressLine)}</p>`;

  const at = findLastClosingBodyIndex(html);

  return at === undefined
    ? `${html}${unsubscribe}${address}`
    : `${html.slice(0, at)}${unsubscribe}${address}${html.slice(at)}`;
};

/** The Campaign's plain-text part with the same footer as `withFooterHtml`. */
export const withFooterText = (text: string, footer: CampaignFooter) => {
  const unsubscribe =
    footer.unsubscribeUrl === null || footer.preferencesUrl === null
      ? `${text}\n\nDon’t want these emails? Unsubscribe or manage your preferences (links are active in sent campaigns)`
      : `${text}\n\nDon’t want these emails? Unsubscribe:\n${footer.unsubscribeUrl}\nManage your preferences:\n${footer.preferencesUrl}`;

  return footer.addressLine === null
    ? unsubscribe
    : `${unsubscribe}\n\n${footer.addressLine}`;
};
